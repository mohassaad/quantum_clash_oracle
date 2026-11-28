"""
service.py  --  everything the web API does, as plain functions (testable without Flask)
=========================================================================================
  parse_problem(data)   check the JSON the browser sends and turn it into a clean problem
  solve_problem(p)      rules + Grover run + timetable clashes for every plan + curve
  circuit_png(p)        Qiskit's drawing of the full Grover circuit, as PNG bytes
  saved_results(dir)    the files in results/ (real IBM run, noise sweep, ledger, cost)
  hardware_run(p, n)    submit the problem to a real IBM chip (async, see hardware_jobs.py)
"""
import csv
import io
import json
from pathlib import Path

from backend.interference import interference_table
from backend.rules import FALLBACK_5Q, classical_valid_plans

from frontend import hardware_jobs as hj
from frontend import sample_week as sw
from frontend import solver_api as api
from frontend import timetable as tt

TEXT_FIELDS = ("name", "short", "lecturer", "group", "room")
MAX_TEXT = 60


class ProblemError(ValueError):
    """The request describes a problem we cannot solve; the message is shown to the user."""


# ---------------------------------------------------------------------------
# Input
# ---------------------------------------------------------------------------
def _pair(raw, n):
    try:
        a, b = int(raw[0]), int(raw[1])
    except (TypeError, ValueError, IndexError):
        raise ProblemError(f"bad rule {raw!r}")
    if a == b or not (0 <= a < n and 0 <= b < n):
        raise ProblemError(f"rule {raw!r} refers to a course that does not exist")
    return (min(a, b), max(a, b))


def parse_problem(data):
    if not isinstance(data, dict):
        raise ProblemError("expected a JSON object")

    courses = []
    for raw in data.get("courses") or []:
        c = {k: str((raw or {}).get(k) or "").strip()[:MAX_TEXT] for k in TEXT_FIELDS}
        if not c["name"]:
            raise ProblemError("every course needs a name")
        c["short"] = tt.course_short(c)
        courses.append(c)
    n = len(courses)
    if not api.MIN_COURSES <= n <= api.MAX_COURSES:
        raise ProblemError(f"use between {api.MIN_COURSES} and {api.MAX_COURSES} courses (you have {n})")
    shorts = [c["short"].lower() for c in courses]
    if len(set(shorts)) != n:
        raise ProblemError("two courses have the same short name; give each one its own")

    options = []
    for raw in data.get("options") or sw.DEFAULT_OPTIONS:
        try:
            day, slot = str(raw[0]), int(raw[1])
        except (TypeError, ValueError, IndexError):
            raise ProblemError(f"bad slot {raw!r}")
        if day not in sw.DAYS or not 1 <= slot <= len(sw.SLOTS):
            raise ProblemError(f"unknown slot {day} {slot}")
        options.append((day, slot))
    if len(options) != 2:
        raise ProblemError("exactly two candidate slots are needed")
    if options[0] == options[1]:
        raise ProblemError("the two candidate slots must be different")

    prefs = sorted({int(q) for q in data.get("prefs") or []})
    prefs_b = sorted({int(q) for q in data.get("prefs_b") or []})
    if any(not 0 <= q < n for q in prefs + prefs_b):
        raise ProblemError("a preference refers to a course that does not exist")
    if set(prefs) & set(prefs_b):
        raise ProblemError("a course cannot prefer both slot A and slot B")

    rounds = data.get("rounds")
    if rounds is not None:
        rounds = int(rounds)
        if not 0 <= rounds <= 12:
            raise ProblemError("rounds must be between 0 and 12")
    shots = int(data.get("shots") or 1024)
    if not 64 <= shots <= 8192:
        raise ProblemError("shots must be between 64 and 8192")

    return {
        "courses": courses,
        "options": options,
        "prefs": prefs,
        "prefs_b": prefs_b,
        "disabled": sorted({_pair(p, n) for p in data.get("disabled") or []}),
        "extra": sorted({_pair(p, n) for p in data.get("extra") or []}),
        "rounds": rounds,
        "shots": shots,
        "seed": int(data.get("seed") or 7),
        "show_fixed": bool(data.get("show_fixed", False)),
    }


def active_rules(p):
    """Rules the oracle uses: detected ones the user did not switch off, plus custom ones."""
    detected = {r["pair"]: r["reasons"] for r in tt.detect_rules(p["courses"])}
    rules = []
    for pair, reasons in detected.items():
        rules.append({"pair": list(pair), "reasons": reasons, "source": "auto",
                      "on": pair not in p["disabled"]})
    for pair in p["extra"]:
        if pair not in detected:
            rules.append({"pair": list(pair), "reasons": ["your rule"], "source": "custom", "on": True})
    rules.sort(key=lambda r: r["pair"])
    return rules


def _on_pairs(rules):
    return [tuple(r["pair"]) for r in rules if r["on"]]


def all_plans(n):
    return ["".join(str((i >> q) & 1) for q in range(n)) for i in range(2 ** n)]


# ---------------------------------------------------------------------------
# Solve
# ---------------------------------------------------------------------------
def solve_problem(p):
    courses, options, prefs, prefs_b = p["courses"], p["options"], p["prefs"], p["prefs_b"]
    n = len(courses)
    rules = active_rules(p)
    pairs = _on_pairs(rules)
    names = [c["short"] for c in courses]
    try:
        api.check_size(n, pairs, prefs, prefs_b)
    except ValueError as e:
        raise ProblemError(str(e))

    res = api.solve(n, pairs, prefs, shots=p["shots"], rounds=p["rounds"], seed=p["seed"], names=names,
                    prefs_b=prefs_b)
    counts = res["counts"]
    answer = max(counts, key=counts.get) if counts else None

    fixed = sw.FIXED_CLASSES if p["show_fixed"] else []
    suggestions = [{"level": lvl, "text": txt} for lvl, txt in res["suggestions"]]
    for c in tt.fixed_conflicts(courses, options, fixed):
        d, s = options[c["bit"]]
        suggestions.append({"level": "warning", "text":
                            f"{names[c['q']]} on {d} Slot {s} would collide with the fixed class "
                            f"{c['fixed']} ({', '.join(c['reasons'])}). The oracle only checks the "
                            "rules between the courses above, so choose another candidate slot."})

    plans = {}
    for plan in all_plans(n):
        entries = tt.place(courses, plan, options, fixed)
        plans[plan] = [[i, j, why] for i, j, why in tt.find_clashes(entries)]

    curve = None
    if res["valid"] and (pairs or prefs or prefs_b):
        oracle = api.make_oracle(n, pairs, prefs, prefs_b)
        with api.QISKIT_LOCK:
            rows = interference_table(oracle, max_rounds=max(2 * res["best_rounds"] + 2, res["rounds"]),
                                      n_decision=n, n_qubits=n + len(pairs))
        curve = [{"k": r["rounds"], "p": round(float(r["p_success"]), 4), "theory": round(float(r["p_theory"]), 4)}
                 for r in rows]

    return {
        "stage": 2 if prefs or prefs_b else 1,
        "courses": [{**c, "color": tt.COLORS[i % len(tt.COLORS)], "prefer": i in prefs,
                     "prefer_slot": "A" if i in prefs else "B" if i in prefs_b else None}
                    for i, c in enumerate(courses)],
        "options": [list(o) for o in options],
        "rules": rules,
        "prefs": prefs,
        "prefs_b": prefs_b,
        "qubits": res["qubits"],
        "n_states": res["n_states"],
        "classical_checks": res["classical_checks"],
        "valid": res["valid"],
        "counts": counts,
        "answer": answer,
        "answer_valid": answer in res["valid"] if answer else False,
        "rounds": res["rounds"],
        "best_rounds": res["best_rounds"],
        "success_rate": res["success_rate"],
        "theory": res["theory"],
        "random_guess": res["random_guess"],
        "shots": p["shots"],
        "suggestions": suggestions,
        "fixed": fixed,
        "plans": plans,
        "curve": curve,
    }


def circuit_rounds(p):
    """Rounds the full circuit is drawn with: the user's choice, else the best number (1 if no plan is valid)."""
    from backend.grover import optimal_rounds

    n = len(p["courses"])
    pairs = _on_pairs(active_rules(p))
    if p["rounds"] is not None:
        return p["rounds"]
    valid, _ = classical_valid_plans(pairs, prefer_0=p["prefs"], n_decision=n, prefer_1=p["prefs_b"])
    return optimal_rounds(len(valid), 2 ** n) if valid else 1


def circuit_png(p):
    """The full Grover circuit (H, rounds x (oracle + diffuser), measure), drawn by Qiskit, as PNG bytes."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    n = len(p["courses"])
    pairs = _on_pairs(active_rules(p))
    if not pairs and not p["prefs"] and not p["prefs_b"]:
        raise ProblemError("no rules and no preferences: there is no oracle to draw")
    try:
        api.check_size(n, pairs, p["prefs"], p["prefs_b"])
    except ValueError as e:
        raise ProblemError(str(e))
    rounds = circuit_rounds(p)
    with api.QISKIT_LOCK:
        qc = api.build(n, pairs, p["prefs"], rounds, measure=True, barriers=True, prefs_b=p["prefs_b"])
        fig = qc.draw("mpl", fold=-1, style="bw")
        buf = io.BytesIO()
        dpi = 90 if qc.size() < 400 else 60
        fig.savefig(buf, format="png", dpi=dpi, bbox_inches="tight", transparent=True)
        plt.close(fig)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Real hardware
# ---------------------------------------------------------------------------
def hardware_run(p, shots=hj.MAX_SHOTS):
    """Submit the problem to a real IBM chip. Never blocks on IBM; poll hardware_jobs.status()."""
    from backend.grover import optimal_rounds

    n, prefs, prefs_b = len(p["courses"]), p["prefs"], p["prefs_b"]
    pairs = _on_pairs(active_rules(p))
    try:
        api.check_size(n, pairs, prefs, prefs_b)
    except ValueError as e:
        raise ProblemError(str(e))
    if not pairs and not prefs and not prefs_b:
        raise ProblemError("no rules and no preferences: there is nothing for Grover to search for")
    valid, _ = classical_valid_plans(pairs, prefer_0=prefs, n_decision=n, prefer_1=prefs_b)
    if not valid:
        raise ProblemError("no plan obeys every rule, so there is nothing to run on the chip")
    try:
        shots = int(shots)
    except (TypeError, ValueError):
        raise ProblemError("shots must be a whole number")
    avail = hj.availability()
    if not avail["available"]:
        return {"status": "unavailable", "message": avail["message"]}
    rounds = optimal_rounds(len(valid), 2 ** n)
    qc = api.build(n, pairs, prefs, rounds, measure=True, prefs_b=prefs_b)
    try:
        job = hj.submit(qc, qubits=n + len(pairs), shots=shots, valid=valid)
    except ValueError as e:
        raise ProblemError(str(e))
    except PermissionError as e:
        return {"status": "unavailable", "message": str(e)}
    return {**job, "rounds": rounds}


# ---------------------------------------------------------------------------
# Saved results
# ---------------------------------------------------------------------------
def _csv(path):
    if not path.exists():
        return []
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def saved_results(results_dir):
    d = Path(results_dir)
    out = {"hardware": None, "noise": [], "ledger": _csv(d / "ledger.csv"),
           "cost": _csv(d / "cost_comparison.csv")}
    hw = d / "hardware_counts.json"
    if hw.exists():
        data = json.loads(hw.read_text())
        valid, _ = classical_valid_plans(FALLBACK_5Q["must_differ"], prefer_0=(),
                                         n_decision=FALLBACK_5Q["n_decision"])
        out["hardware"] = {k: data.get(k) for k in ("backend", "shots", "counts", "success_rate",
                                                     "timestamp_utc", "transpiled_depth")}
        out["hardware"]["valid"] = valid
        out["hardware"]["plans"] = all_plans(FALLBACK_5Q["n_decision"])
    for row in _csv(d / "noise_sweep.csv"):
        out["noise"].append({"circuit": row["circuit"], "p": float(row["p"]),
                             "success": float(row["success_rate"]),
                             "theory": float(row["theory_noiseless"])})
    return out


def defaults():
    return {
        "days": sw.DAYS,
        "slots": [{"label": a, "time": b} for a, b in sw.SLOTS],
        "options": [list(o) for o in sw.DEFAULT_OPTIONS],
        "courses": [{**c, "prefer": i in sw.DEFAULT_PREFS, "prefer_slot": "A" if i in sw.DEFAULT_PREFS else None}
                    for i, c in enumerate(sw.DEFAULT_COURSES)],
        "limits": {"min_courses": api.MIN_COURSES, "max_courses": api.MAX_COURSES,
                   "max_qubits": api.MAX_QUBITS},
        "colors": tt.COLORS,
        "catalog": catalog(),
    }


def catalog():
    """Everything already known in the project, for autocomplete: whole courses and single values."""
    seen, courses = set(), []
    for c in sw.DEFAULT_COURSES + [dict(f, short="") for f in sw.FIXED_CLASSES]:
        k = c["name"].strip().lower()
        if k and k not in seen:
            seen.add(k)
            courses.append({f: c.get(f, "") for f in TEXT_FIELDS})
    values = lambda f: sorted({c[f] for c in courses if c.get(f)}, key=str.lower)
    return {"courses": courses, "lecturer": values("lecturer"),
            "group": values("group"), "room": values("room")}
