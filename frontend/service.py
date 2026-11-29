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
import hashlib
import io
import json
import threading
from collections import OrderedDict
from pathlib import Path

from itertools import product

from backend import multislot as ms
from backend.interference import interference_table
from backend.rules import FALLBACK_5Q, classical_valid_plans

from frontend import drawing
from frontend import hardware_jobs as hj
from frontend import sample_week as sw
from frontend import solver_api as api
from frontend import timetable as tt

TEXT_FIELDS = ("name", "short", "lecturer", "group", "room")
MAX_TEXT = 60


class ProblemError(ValueError):
    """The request describes a problem we cannot solve; the message is shown to the user."""


class _LRU:
    """Small thread-safe cache. Same problem -> same answer (the seed is part of the problem)."""

    def __init__(self, size):
        self.size, self.data, self.lock = size, OrderedDict(), threading.Lock()
        self.inflight = {}

    def get_or_compute(self, key, compute):
        with self.lock:
            if key in self.data:
                self.data.move_to_end(key)
                return self.data[key]
            ev = self.inflight.get(key)
            owner = ev is None
            if owner:
                ev = self.inflight[key] = threading.Event()
        if not owner:                        # the same problem is already being solved: wait for it
            ev.wait(30)
            with self.lock:
                if key in self.data:
                    return self.data[key]
        try:
            value = compute()
            with self.lock:
                self.data[key] = value
                self.data.move_to_end(key)
                while len(self.data) > self.size:
                    self.data.popitem(last=False)
            return value
        finally:
            if owner:
                with self.lock:
                    self.inflight.pop(key, None)
                ev.set()

    def peek(self, key):
        with self.lock:
            return self.data.get(key)


SOLVE_CACHE = _LRU(256)
CURVE_CACHE = _LRU(128)
STATS_CACHE = _LRU(128)


def problem_key(p):
    return hashlib.sha1(json.dumps(p, sort_keys=True, default=list).encode()).hexdigest()[:16]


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

    sections, prefs_at = _parse_sections(data, n, options, prefs, prefs_b)

    out = {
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
        "curve": bool(data.get("curve", True)),       # the page asks for the curve separately (lazy)
    }
    if sections is not None:                          # only then: the 2-slot problems keep their exact keys
        out["sections"], out["prefs_at"] = sections, prefs_at
    return out


def _parse_sections(data, n, options, prefs, prefs_b):
    """Each course's own sections (Custom timetable): [[day, slot], ...], 2 to 4 per course.
    Returns (None, None) when every course just has the two global slots: the original 2-slot
    problem, solved exactly as before. Otherwise (sections per course, {course: preferred index})."""
    raws = [(raw or {}).get("sections") for raw in (data.get("courses") or [])]
    extra = data.get("prefs_extra") or []
    if not any(raws) and not extra:
        return None, None
    sections = []
    for i, raw in enumerate(raws):
        if not raw:
            sections.append(list(options))
            continue
        if not isinstance(raw, list) or not ms.MIN_SECTIONS <= len(raw) <= ms.MAX_SECTIONS:
            raise ProblemError(f"course {i + 1} needs between {ms.MIN_SECTIONS} and {ms.MAX_SECTIONS} sections")
        secs = []
        for s in raw:
            try:
                day, slot = str(s[0]), int(s[1])
            except (TypeError, ValueError, IndexError):
                raise ProblemError(f"bad section {s!r}")
            if day not in sw.DAYS or not 1 <= slot <= len(sw.SLOTS):
                raise ProblemError(f"unknown section time {day} {slot}")
            secs.append((day, slot))
        if len(set(secs)) != len(secs):
            raise ProblemError(f"course {i + 1} lists the same day and slot twice; give each section its own time")
        sections.append(secs)
    prefs_at = {q: 0 for q in prefs}
    prefs_at.update({q: 1 for q in prefs_b})
    for raw in extra:
        try:
            q, k = int(raw[0]), int(raw[1])
        except (TypeError, ValueError, IndexError):
            raise ProblemError(f"bad preference {raw!r}")
        if not 0 <= q < n or not 0 <= k < len(sections[q]):
            raise ProblemError("a preference refers to a section that does not exist")
        if q in prefs_at:
            raise ProblemError("a course can prefer only one section")
        prefs_at[q] = k
    if all(secs == list(options) for secs in sections):
        if any(k > 1 for k in prefs_at.values()):
            raise ProblemError("a preference refers to a section that does not exist")
        return None, None                             # the two global slots everywhere: the original problem
    return sections, dict(sorted(prefs_at.items()))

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
    """Cached by a hash of the whole problem (seed included, so results are identical)."""
    return SOLVE_CACHE.get_or_compute(problem_key(p), lambda: _solve(p))


def _solve(p):
    if p.get("sections"):
        return _solve_multi(p)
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

    curve = curve_for(p, res) if p["curve"] else None
    circuit = None
    specs = {t: circuit_spec(p, pairs, t) for t in THEMES}
    if specs["dark"]:
        circuit = {"rounds": specs["dark"]["rounds"], "keys": {}, "one": {}}
        for t, spec in specs.items():
            key = drawing.spec_key(spec)
            drawing.register(key, spec)      # either theme can be fetched by key; drawn on request
            circuit["keys"][t] = key
            one = {**spec, "rounds": 1}      # a single round, readable at normal size
            okey = drawing.spec_key(one)
            drawing.register(okey, one)
            circuit["one"][t] = okey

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
        "circuit": circuit,
        "key": problem_key(p),
    }


def _solve_multi(p):
    """Courses with their own 2 to 4 sections (backend/multislot.py). Same result shape as _solve,
    plus "multislot", "layout" (bits, offset and sections per course) and "n_plans"."""
    courses, options, secs, prefs_at = p["courses"], p["options"], p["sections"], p["prefs_at"]
    n = len(courses)
    rules = active_rules(p)
    pairs = _on_pairs(rules)
    names = [c["short"] for c in courses]
    try:
        ms.check_size(secs, pairs, prefs_at, api.MAX_QUBITS)
    except ValueError as e:
        raise ProblemError(str(e))
    res = api.solve_multi(secs, pairs, prefs_at, shots=p["shots"], rounds=p["rounds"], seed=p["seed"], names=names)
    counts = res["counts"]
    answer = max(counts, key=counts.get) if counts else None

    plans = {}                                        # every real plan (every combination of sections)
    for choice in product(*(range(len(s)) for s in secs)):
        entries = tt.place_sections(courses, choice, secs)
        plans[ms.encode(choice, secs)] = [[i, j, why] for i, j, why in tt.find_clashes(entries)]

    circuit = None
    specs = {t: circuit_spec(p, pairs, t) for t in THEMES}
    if specs["dark"]:
        circuit = {"rounds": specs["dark"]["rounds"], "keys": {}, "one": {}}
        for t, spec in specs.items():
            key = drawing.spec_key(spec)
            drawing.register(key, spec)
            circuit["keys"][t] = key
            one = {**spec, "rounds": 1}
            okey = drawing.spec_key(one)
            drawing.register(okey, one)
            circuit["one"][t] = okey

    lay = [{**c, "sections": [list(t) for t in s]} for c, s in zip(res["layout"], secs)]
    return {
        "multislot": True,
        "layout": lay,
        "n_plans": res["n_plans"],
        "n_decision": res["n_decision"],
        "checkers": res["checkers"],
        "stage": 2 if prefs_at else 1,
        "courses": [{**c, "color": tt.COLORS[i % len(tt.COLORS)], "prefer": i in prefs_at,
                     "prefer_slot": "ABCD"[prefs_at[i]] if i in prefs_at else None}
                    for i, c in enumerate(courses)],
        "options": [list(o) for o in options],
        "rules": rules,
        "prefs": [q for q, k in prefs_at.items() if k == 0],
        "prefs_b": [q for q, k in prefs_at.items() if k == 1],
        "prefs_at": [[q, k] for q, k in prefs_at.items()],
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
        "suggestions": [{"level": lvl, "text": txt} for lvl, txt in res["suggestions"]],
        "fixed": [],
        "plans": plans,
        "curve": curve_for(p, res) if p["curve"] else None,
        "circuit": circuit,
        "key": problem_key(p),
    }


def curve_for(p, res=None):
    """Exact probability of a valid plan after k = 0.. rounds (statevector). Slow-ish, so the page
    loads it lazily (Analysis tab) and it is cached by the oracle it depends on."""
    if p.get("sections"):
        return _curve_multi(p)
    n, prefs, prefs_b = len(p["courses"]), p["prefs"], p["prefs_b"]
    pairs = _on_pairs(active_rules(p))
    if not (pairs or prefs or prefs_b):
        return None
    valid, _ = classical_valid_plans(pairs, prefer_0=prefs, n_decision=n, prefer_1=prefs_b)
    if not valid:
        return None
    from backend.grover import optimal_rounds
    best = optimal_rounds(len(valid), 2 ** n)
    k = best if p["rounds"] is None else p["rounds"]
    max_rounds = max(2 * best + 2, k)
    key = json.dumps([n, pairs, prefs, prefs_b, max_rounds])

    def compute():
        oracle = api.make_oracle(n, pairs, prefs, prefs_b)
        with api.QISKIT_LOCK:
            rows = interference_table(oracle, max_rounds=max_rounds, n_decision=n, n_qubits=n + len(pairs))
        return [{"k": r["rounds"], "p": round(float(r["p_success"]), 4), "theory": round(float(r["p_theory"]), 4)}
                for r in rows]
    return CURVE_CACHE.get_or_compute(key, compute)


def _curve_multi(p):
    secs, prefs_at = p["sections"], p["prefs_at"]
    pairs = _on_pairs(active_rules(p))
    if not ms.has_constraints(secs, pairs, prefs_at):
        return None
    valid, _ = ms.classical_valid_plans(secs, pairs, prefs_at)
    if not valid:
        return None
    from backend.grover import optimal_rounds
    nd, nc = ms.qubit_count(secs, pairs, prefs_at)
    best = optimal_rounds(len(valid), 2 ** nd)
    k = best if p["rounds"] is None else p["rounds"]
    max_rounds = max(2 * best + 2, k)
    key = json.dumps(["multi", secs, pairs, sorted(prefs_at.items()), max_rounds], default=list)

    def compute():
        oracle = ms.make_oracle(secs, pairs, prefs_at)
        with api.QISKIT_LOCK:
            rows = interference_table(oracle, max_rounds=max_rounds, n_decision=nd, n_qubits=nd + nc)
        return [{"k": r["rounds"], "p": round(float(r["p_success"]), 4), "theory": round(float(r["p_theory"]), 4)}
                for r in rows]
    return CURVE_CACHE.get_or_compute(key, compute)


# Qiskit drawing style per page theme: the original coloured gates in dark, Qiskit's light style on paper
THEMES = {"dark": {"style": "iqp-dark", "bg": None}, "light": {"style": "iqp", "bg": "#ffffff"}}


def circuit_spec(p, pairs=None, theme="dark"):
    """What the full-circuit drawing depends on (shots and seed do not matter; the theme does)."""
    pairs = _on_pairs(active_rules(p)) if pairs is None else pairs
    look = THEMES.get(theme, THEMES["dark"])
    if p.get("sections"):
        if not ms.has_constraints(p["sections"], pairs, p["prefs_at"]):
            return None
        return {"multi": True, "sections": [[list(t) for t in s] for s in p["sections"]],
                "pairs": [list(x) for x in pairs], "prefs_at": [[q, k] for q, k in p["prefs_at"].items()],
                "rounds": circuit_rounds(p), "style": look["style"], "bg": look["bg"], "fmt": "svg"}
    if not pairs and not p["prefs"] and not p["prefs_b"]:
        return None
    return {"n": len(p["courses"]), "pairs": [list(x) for x in pairs], "prefs": list(p["prefs"]),
            "prefs_b": list(p["prefs_b"]), "rounds": circuit_rounds(p), "style": look["style"], "bg": look["bg"],
            "fmt": "svg"}


def start_drawing(result, theme):
    """Begin drawing the circuit of a solve result for the page's theme (background)."""
    if result.get("circuit") and theme in THEMES:
        drawing.ensure_key(result["circuit"]["keys"][theme])


def circuit_rounds(p):
    """Rounds the full circuit is drawn with: the user's choice, else the best number (1 if no plan is valid)."""
    from backend.grover import optimal_rounds

    n = len(p["courses"])
    pairs = _on_pairs(active_rules(p))
    if p["rounds"] is not None:
        return p["rounds"]
    if p.get("sections"):
        return ms.best_rounds(p["sections"], pairs, p["prefs_at"])
    valid, _ = classical_valid_plans(pairs, prefer_0=p["prefs"], n_decision=n, prefer_1=p["prefs_b"])
    return optimal_rounds(len(valid), 2 ** n) if valid else 1


BASIS_GATES = ["cx", "rz", "sx", "x"]           # same compile settings as backend/ledger.py


def circuit_stats(p):
    """Size of this problem's circuit: per stage as drawn, and after compiling to {cx, rz, sx, x}."""
    from qiskit import QuantumCircuit, transpile

    from backend.grover import diffuser

    if p.get("sections"):
        return _circuit_stats_multi(p)
    n = len(p["courses"])
    pairs = _on_pairs(active_rules(p))
    try:
        api.check_size(n, pairs, p["prefs"], p["prefs_b"])
    except ValueError as e:
        raise ProblemError(str(e))
    if not pairs and not p["prefs"] and not p["prefs_b"]:
        raise ProblemError("no rules and no preferences: there is no oracle to measure")
    rounds, nq = circuit_rounds(p), n + len(pairs)
    key = problem_key({"n": n, "pairs": pairs, "prefs": p["prefs"], "prefs_b": p["prefs_b"], "rounds": rounds})

    def ops(qc):
        c = qc.count_ops()
        return {"gates": sum(v for g, v in c.items() if g not in ("measure", "barrier")),
                "cx": c.get("cx", 0), "x": c.get("x", 0), "h": c.get("h", 0)}

    def compute():
        with api.QISKIT_LOCK:
            oracle = QuantumCircuit(nq)
            api.make_oracle(n, pairs, p["prefs"], p["prefs_b"])(oracle)
            diff = QuantumCircuit(nq)
            diffuser(diff, list(range(n)))
            full = api.build(n, pairs, p["prefs"], rounds, measure=True, prefs_b=p["prefs_b"])
            tqc = transpile(full, basis_gates=BASIS_GATES, optimization_level=1, seed_transpiler=7)
        compiled = tqc.count_ops()
        o = ops(oracle)
        return {
            "qubits": nq, "courses": n, "checkers": len(pairs), "rounds": rounds,
            "stages": [
                {"name": "Start", "detail": f"{n} Hadamard gates", "gates": n, "repeat": 1},
                {"name": "Oracle", "detail": f"{o['cx']} CNOTs compute and reset {len(pairs)} checkers, "
                                             f"1 multi-controlled Z flips the sign"
                                             + (f", {o['x']} X gates for preferences" if o["x"] else ""),
                 "gates": o["gates"], "repeat": rounds},
                {"name": "Diffuser", "detail": "H, X, multi-controlled Z, X, H on the course qubits",
                 "gates": ops(diff)["gates"], "repeat": rounds},
                {"name": "Measure", "detail": f"{n} measurements, one per course", "gates": n, "repeat": 1},
            ],
            "drawn_gates": ops(full)["gates"],
            "compiled": {"depth": tqc.depth(), "cx": compiled.get("cx", 0),
                         "gates": sum(v for g, v in compiled.items() if g not in ("measure", "barrier"))},
        }

    return STATS_CACHE.get_or_compute(key, compute)


def _circuit_stats_multi(p):
    from qiskit import QuantumCircuit, transpile

    from backend.grover import diffuser

    secs, prefs_at, n = p["sections"], p["prefs_at"], len(p["courses"])
    pairs = _on_pairs(active_rules(p))
    try:
        ms.check_size(secs, pairs, prefs_at, api.MAX_QUBITS)
    except ValueError as e:
        raise ProblemError(str(e))
    if not ms.has_constraints(secs, pairs, prefs_at):
        raise ProblemError("no rule can clash with these sections and there are no preferences: there is no oracle to measure")
    nd, nc = ms.qubit_count(secs, pairs, prefs_at)
    rounds, nq = circuit_rounds(p), nd + nc
    key = problem_key({"multi": secs, "pairs": pairs, "prefs": sorted(prefs_at.items()), "rounds": rounds})

    def ops(qc):
        c = qc.count_ops()
        return {"gates": sum(v for g, v in c.items() if g not in ("measure", "barrier")),
                "cx": c.get("cx", 0), "x": c.get("x", 0)}

    def compute():
        with api.QISKIT_LOCK:
            oracle = QuantumCircuit(nq)
            ms.make_oracle(secs, pairs, prefs_at)(oracle)
            diff = QuantumCircuit(nq)
            diffuser(diff, list(range(nd)))
            full = api.build_multi(secs, pairs, prefs_at, rounds, measure=True)
            tqc = transpile(full, basis_gates=BASIS_GATES, optimization_level=1, seed_transpiler=7)
        compiled = tqc.count_ops()
        n_rule = sum(1 for kind, *_ in ms.checker_plan(secs, pairs, prefs_at) if kind == "rule")
        return {
            "qubits": nq, "courses": n, "decision": nd, "checkers": nc, "rounds": rounds,
            "stages": [
                {"name": "Start", "detail": f"{nd} Hadamard gates on the courses' {nd} section qubits", "gates": nd, "repeat": 1},
                {"name": "Oracle", "detail": f"{n_rule} rule checker{'' if n_rule == 1 else 's'} compare the chosen sections' times, "
                                             + (f"{nc - n_rule} reject an unused section code, " if nc > n_rule else "")
                                             + "1 multi-controlled Z flips the sign",
                 "gates": ops(oracle)["gates"], "repeat": rounds},
                {"name": "Diffuser", "detail": "H, X, multi-controlled Z, X, H on the section qubits",
                 "gates": ops(diff)["gates"], "repeat": rounds},
                {"name": "Measure", "detail": f"{nd} measurements: each course's section code", "gates": nd, "repeat": 1},
            ],
            "drawn_gates": ops(full)["gates"],
            "compiled": {"depth": tqc.depth(), "cx": compiled.get("cx", 0),
                         "gates": sum(v for g, v in compiled.items() if g not in ("measure", "barrier"))},
        }

    return STATS_CACHE.get_or_compute(key, compute)


def circuit_png(p, theme="dark"):
    """The full Grover circuit (H, rounds x (oracle + diffuser), measure), drawn by Qiskit, as PNG bytes."""
    n = len(p["courses"])
    pairs = _on_pairs(active_rules(p))
    try:
        api.check_size(n, pairs, p["prefs"], p["prefs_b"])
    except ValueError as e:
        raise ProblemError(str(e))
    spec = circuit_spec(p, pairs, theme)
    if spec is None:
        raise ProblemError("no rules and no preferences: there is no oracle to draw")
    spec["fmt"] = "png"                          # this endpoint has always returned a PNG
    return drawing.png_now(drawing.spec_key(spec), spec)


# ---------------------------------------------------------------------------
# Real hardware
# ---------------------------------------------------------------------------
def hardware_run(p, shots=hj.MAX_SHOTS):
    """Submit the problem to a real IBM chip. Never blocks on IBM; poll hardware_jobs.status()."""
    from backend.grover import optimal_rounds

    if p.get("sections"):
        return _hardware_run_multi(p, shots)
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
    except hj.Busy as e:
        return {"status": "busy", "message": str(e), "job": hj.busy()}
    return {**job, "rounds": rounds}


def _hardware_run_multi(p, shots):
    from backend.grover import optimal_rounds

    secs, prefs_at = p["sections"], p["prefs_at"]
    pairs = _on_pairs(active_rules(p))
    try:
        ms.check_size(secs, pairs, prefs_at, api.MAX_QUBITS)
    except ValueError as e:
        raise ProblemError(str(e))
    if not ms.has_constraints(secs, pairs, prefs_at):
        raise ProblemError("no rule can clash and there are no preferences: there is nothing for Grover to search for")
    valid, _ = ms.classical_valid_plans(secs, pairs, prefs_at)
    if not valid:
        raise ProblemError("no plan obeys every rule, so there is nothing to run on the chip")
    try:
        shots = int(shots)
    except (TypeError, ValueError):
        raise ProblemError("shots must be a whole number")
    avail = hj.availability()
    if not avail["available"]:
        return {"status": "unavailable", "message": avail["message"]}
    nd, nc = ms.qubit_count(secs, pairs, prefs_at)
    rounds = optimal_rounds(len(valid), 2 ** nd)
    qc = api.build_multi(secs, pairs, prefs_at, rounds, measure=True)
    try:
        job = hj.submit(qc, qubits=nd + nc, shots=shots, valid=valid)
    except ValueError as e:
        raise ProblemError(str(e))
    except PermissionError as e:
        return {"status": "unavailable", "message": str(e)}
    except hj.Busy as e:
        return {"status": "busy", "message": str(e), "job": hj.busy()}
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
        "fixed": sw.FIXED_CLASSES,
    }


def default_payload():
    """Exactly what the page sends for the example on first load (so the cache key matches)."""
    return {"courses": [{f: c.get(f, "") for f in TEXT_FIELDS} for c in sw.DEFAULT_COURSES],
            "options": [list(o) for o in sw.DEFAULT_OPTIONS], "prefs": list(sw.DEFAULT_PREFS), "prefs_b": [],
            "disabled": [], "extra": [], "rounds": None, "shots": 1024, "seed": 7, "show_fixed": False,
            "curve": False}


def warm_up():
    """Solve the default problem and draw its circuit and curve, so the first visit is instant."""
    p = parse_problem(default_payload())
    r = solve_problem(p)
    for t in THEMES:
        start_drawing(r, t)
    curve_for(p)
    return r


def boot_result():
    """The default result if it is already computed (embedded in the page), else None."""
    return SOLVE_CACHE.peek(problem_key(parse_problem(default_payload())))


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
