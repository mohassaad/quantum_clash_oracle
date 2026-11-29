"""
multislot.py  --  courses with their own 2 to 4 sections (a day and a slot each)
=================================================================================
The original model (rules.py, oracle.py) gives every course the same two options and one qubit:
0 = Option A, 1 = Option B. Here each course i has its own list of K_i sections (2 <= K_i <= 4)
and is encoded with b_i = ceil(log2(K_i)) qubits, so K = 2 -> 1 qubit, K = 3 or 4 -> 2 qubits.

Qubit layout
    decision qubits: the courses one after the other; course i uses qubits offset_i .. offset_i+b_i-1
                     and its section index is that group read as a binary number, first qubit = most
                     significant bit. A plan string (course order, as backend/grover.run returns it)
                     is therefore the courses' codes side by side, e.g. "0" + "10" + "1" = "0101".
    checker qubits:  after the decision qubits, one per rule whose two courses share at least one
                     (day, slot) among their sections, then one per course with K = 3 (the unused
                     code "11" must be rejected) that has no preference pinning its code.

Valid plan
    * every course uses a real section code (code < K_i);
    * for every MUST_DIFFER rule (a, b) the two chosen sections are at different (day, slot) times;
    * every preference {course: section index} is met.

The oracle flips the sign of exactly the valid plans (checked against a classical brute force in
backend/tests/test_multislot.py). The Grover circuit itself is backend/grover.build_circuit with its
diffuser over all decision qubits; nothing in grover.py or oracle.py changes.
"""
import math
from functools import partial
from itertools import product

from backend.grover import build_circuit, optimal_rounds, run, success_probability, success_rate
from backend.oracle import _apply_mcz

MIN_SECTIONS = 2
MAX_SECTIONS = 4
MAX_QUBITS = 16            # decision + checker qubits, the same cap as the web app


# ---------------------------------------------------------------------------
# Layout and plan strings
# ---------------------------------------------------------------------------
def bits_for(k):
    """Qubits for a course with k sections: ceil(log2(k))."""
    if not MIN_SECTIONS <= k <= MAX_SECTIONS:
        raise ValueError(f"a course needs between {MIN_SECTIONS} and {MAX_SECTIONS} sections (got {k})")
    return math.ceil(math.log2(k))


def normalize_sections(sections):
    """[[(day, slot), ...] per course] with checked sizes and no repeated time inside a course."""
    out = []
    for i, secs in enumerate(sections):
        secs = [(str(d), int(s)) for d, s in secs]
        bits_for(len(secs))
        if len(set(secs)) != len(secs):
            raise ValueError(f"course {i} lists the same day and slot twice")
        out.append(secs)
    return out


def layout(sections):
    """Per course: {"k": sections, "bits": qubits, "offset": first qubit}."""
    out, offset = [], 0
    for secs in sections:
        b = bits_for(len(secs))
        out.append({"k": len(secs), "bits": b, "offset": offset})
        offset += b
    return out


def n_decision(sections):
    return sum(bits_for(len(s)) for s in sections)


def decode(plan, sections):
    """Section index chosen by each course (an index >= K means an unused code)."""
    return [int(plan[c["offset"]:c["offset"] + c["bits"]], 2) for c in layout(sections)]


def encode(choice, sections):
    """Plan string for a list of section indices."""
    return "".join(format(k, f"0{c['bits']}b") for k, c in zip(choice, layout(sections)))


def times(plan, sections):
    """(day, slot) of every course for a plan with real codes."""
    return [sections[i][k] for i, k in enumerate(decode(plan, sections))]


# ---------------------------------------------------------------------------
# Rules, checkers and the classical answer
# ---------------------------------------------------------------------------
def normalize_rules(rules):
    out = set()
    for a, b in rules:
        a, b = int(a), int(b)
        if a == b:
            raise ValueError(f"a course cannot clash with itself: ({a}, {b})")
        out.add((min(a, b), max(a, b)))
    return sorted(out)


def normalize_prefs(prefs, sections):
    """{course: section index}, checked against each course's number of sections."""
    out = {}
    for q, k in dict(prefs or {}).items():
        q, k = int(q), int(k)
        if not 0 <= q < len(sections):
            raise ValueError(f"preference for course {q}, which does not exist")
        if not 0 <= k < len(sections[q]):
            raise ValueError(f"course {q} has no section {k + 1}")
        out[q] = k
    return dict(sorted(out.items()))


def conflicts(sections, a, b):
    """Code pairs (ca, cb) that put courses a and b at the same (day, slot)."""
    return [(ca, cb) for ca, ta in enumerate(sections[a]) for cb, tb in enumerate(sections[b]) if ta == tb]


def checker_plan(sections, rules, prefs=None):
    """What each checker qubit checks, in qubit order:
    ("rule", (a, b), conflicting code pairs) and then ("valid", course, unused codes)."""
    prefs = prefs or {}
    plan = []
    for a, b in normalize_rules(rules):
        bad = conflicts(sections, a, b)
        if bad:                                   # never at the same time: the rule always holds
            plan.append(("rule", (a, b), bad))
    for i, secs in enumerate(sections):
        unused = list(range(len(secs), 2 ** bits_for(len(secs))))
        if unused and i not in prefs:             # a preference already pins a real code
            plan.append(("valid", i, unused))
    return plan


def qubit_count(sections, rules, prefs=None):
    """(decision qubits, checker qubits)."""
    return n_decision(sections), len(checker_plan(sections, rules, prefs))


def check_size(sections, rules, prefs=None, max_qubits=MAX_QUBITS):
    nd, nc = qubit_count(sections, rules, prefs)
    for a, b in normalize_rules(rules):
        if not (0 <= a < len(sections) and 0 <= b < len(sections)):
            raise ValueError(f"rule ({a}, {b}) refers to a course that does not exist")
    if nd + nc > max_qubits:
        raise ValueError(f"{nd + nc} qubits needed ({nd} for the courses' sections + {nc} checkers); "
                         f"the limit is {max_qubits}. Remove a section, a rule or a course.")


def is_valid(plan, sections, rules, prefs=None):
    choice = decode(plan, sections)
    if any(k >= len(secs) for k, secs in zip(choice, sections)):
        return False
    t = [sections[i][k] for i, k in enumerate(choice)]
    if any(t[a] == t[b] for a, b in normalize_rules(rules)):
        return False
    return all(choice[q] == k for q, k in (prefs or {}).items())


def classical_valid_plans(sections, rules, prefs=None):
    """Brute force over every real plan (every combination of sections). Returns (valid plans, checks)."""
    sections = normalize_sections(sections)
    rules, prefs = normalize_rules(rules), normalize_prefs(prefs, sections)
    valid, checks = [], 0
    for choice in product(*(range(len(s)) for s in sections)):
        checks += 1
        plan = encode(choice, sections)
        if is_valid(plan, sections, rules, prefs):
            valid.append(plan)
    return sorted(valid), checks


# ---------------------------------------------------------------------------
# Oracle
# ---------------------------------------------------------------------------
def _qubits(lay, i):
    return list(range(lay[i]["offset"], lay[i]["offset"] + lay[i]["bits"]))


def _code_literals(lay, i, code):
    """(qubit, bit) pairs saying "course i has this code"."""
    return list(zip(_qubits(lay, i), format(code, f"0{lay[i]['bits']}b")))


def _flip_on_pattern(qc, literals, target):
    """X on target when every (qubit, bit) literal holds (X around the 0-controls)."""
    zeros = [q for q, bit in literals if bit == "0"]
    controls = [q for q, _ in literals]
    if zeros:
        qc.x(zeros)
    if len(controls) == 1:
        qc.cx(controls[0], target)
    else:
        qc.mcx(controls, target)
    if zeros:
        qc.x(zeros)


def _toggle_checker(qc, lay, item, target):
    """Compute (or, applied again, uncompute) one checker: 1 when its condition holds.
    Every gate here is its own inverse and they all commute, so the same sequence undoes itself."""
    kind = item[0]
    if kind == "rule":
        (a, b), bad = item[1], item[2]
        if lay[a]["bits"] == 1 and lay[b]["bits"] == 1 and sorted(bad) in ([(0, 0), (1, 1)], [(0, 1), (1, 0)]):
            qc.cx(lay[a]["offset"], target)       # the original trick (oracle._toggle_checkers): a XOR b
            qc.cx(lay[b]["offset"], target)
            if sorted(bad) == [(0, 1), (1, 0)]:
                qc.x(target)
            return
        for ca, cb in bad:                        # target = 1 on a clashing pair of codes ...
            _flip_on_pattern(qc, _code_literals(lay, a, ca) + _code_literals(lay, b, cb), target)
        qc.x(target)                              # ... so after X, 1 = the rule is obeyed
    else:                                         # "valid": 1 unless the course uses an unused code
        i, unused = item[1], item[2]
        for code in unused:
            _flip_on_pattern(qc, _code_literals(lay, i, code), target)
        qc.x(target)


def multislot_oracle(qc, sections, rules, prefs=None, barriers=False):
    """Flip the sign of every valid plan (see the module docstring)."""
    prefs = prefs or {}
    lay = layout(sections)
    nd = sum(c["bits"] for c in lay)
    items = checker_plan(sections, rules, prefs)
    checkers = list(range(nd, nd + len(items)))
    for item, c in zip(items, checkers):
        _toggle_checker(qc, lay, item, c)
    if barriers:
        qc.barrier()
    pref_literals = [lit for q, k in prefs.items() for lit in _code_literals(lay, q, k)]
    zeros = [q for q, bit in pref_literals if bit == "0"]
    if zeros:
        qc.x(zeros)                               # a preferred code becomes |1..1> on its qubits
    _apply_mcz(qc, checkers + [q for q, _ in pref_literals])
    if zeros:
        qc.x(zeros)
    if barriers:
        qc.barrier()
    for item, c in zip(items, checkers):
        _toggle_checker(qc, lay, item, c)


def has_constraints(sections, rules, prefs=None):
    """True when some plan can be invalid for a reason other than an unused code."""
    return bool(prefs) or any(kind == "rule" for kind, *_ in checker_plan(sections, rules, prefs))


def make_oracle(sections, rules, prefs=None):
    sections = normalize_sections(sections)
    rules, prefs = normalize_rules(rules), normalize_prefs(prefs, sections)
    if not has_constraints(sections, rules, prefs):
        raise ValueError("no rule can clash and there are no preferences: there is nothing for the oracle to mark")
    return partial(multislot_oracle, sections=sections, rules=rules, prefs=prefs)


def build(sections, rules, prefs, rounds, measure=True, barriers=False):
    """The full Grover circuit (grover.build_circuit with the multislot oracle)."""
    sections = normalize_sections(sections)
    rules, prefs = normalize_rules(rules), normalize_prefs(prefs, sections)
    nd, nc = qubit_count(sections, rules, prefs)
    oracle = partial(multislot_oracle, sections=sections, rules=rules, prefs=prefs, barriers=barriers)
    if not has_constraints(sections, rules, prefs):
        raise ValueError("no rule can clash and there are no preferences: there is nothing for the oracle to mark")
    return build_circuit(oracle, rounds, measure=measure, n_decision=nd, n_qubits=nd + nc, barriers=barriers)


def best_rounds(sections, rules, prefs=None):
    """Grover's best number of rounds (1 when no plan is valid, so a circuit can still be drawn)."""
    valid, _ = classical_valid_plans(sections, rules, prefs)
    return optimal_rounds(len(valid), 2 ** n_decision(sections)) if valid else 1


# ---------------------------------------------------------------------------
# Solve
# ---------------------------------------------------------------------------
def solve(sections, rules, prefs=None, shots=1024, rounds=None, seed=None, backend=None):
    """Classical check plus a Grover run. Returns a plain dict (no circuit).
    n_states is 2 ** decision qubits (what Grover searches); n_plans the real plans (product of K)."""
    sections = normalize_sections(sections)
    rules, prefs = normalize_rules(rules), normalize_prefs(prefs, sections)
    check_size(sections, rules, prefs)
    nd, nc = qubit_count(sections, rules, prefs)
    valid, checks = classical_valid_plans(sections, rules, prefs)
    n_states = 2 ** nd
    result = {
        "layout": layout(sections), "n_decision": nd, "checkers": nc, "qubits": nd + nc,
        "n_states": n_states, "n_plans": checks, "classical_checks": checks, "valid": valid,
        "counts": {}, "rounds": 0, "best_rounds": None, "success_rate": 0.0, "theory": 0.0,
        "random_guess": len(valid) / checks,
    }
    if valid and has_constraints(sections, rules, prefs):
        best_k = optimal_rounds(len(valid), n_states)
        k = best_k if rounds is None else int(rounds)
        counts = run(build(sections, rules, prefs, k), shots=shots, seed=seed, backend=backend)
        result.update(counts=counts, rounds=k, best_rounds=best_k, success_rate=success_rate(counts, valid),
                      theory=success_probability(k, len(valid), n_states))
    return result


def letters(plan, sections):
    """Section letters per course, e.g. "BACA" (A = first section); "?" for an unused code."""
    return "".join("ABCD"[k] if k < len(s) else "?" for k, s in zip(decode(plan, sections), sections))


def suggest(sections, rules, prefs, valid, k=None, best_k=None, names=None, qubits=None):
    """Plain-language advice for a multi-section problem. Returns [(level, text)]."""
    names = names or [f"course {i}" for i in range(len(sections))]
    show = lambda plans: ", ".join(letters(p, sections) for p in plans[:6]) + (" …" if len(plans) > 6 else "")
    if not has_constraints(sections, rules, prefs):
        return [("info", "No rule can clash with these sections and there are no preferences: every plan works, "
                         "so there is nothing to search for. Add a rule or a preference.")]
    hard, _ = classical_valid_plans(sections, rules, {})
    if not hard:
        return [("error", "No timetable can obey every clash rule with these sections. Give one of the clashing "
                          "courses a section at a time the others don't use, or switch a rule off.")]
    if not valid:
        return [("error", f"The clash rules can be met ({len(hard)} plan(s), e.g. {show(hard)}), but not together "
                          "with the preferences. Drop a preference.")]
    tips = []
    if len(valid) == 1:
        tips.append(("success", f"Exactly one plan meets every rule{' and preference' if prefs else ''}: "
                                f"{show(valid)} (sections per course, in course order)."))
    else:
        tips.append(("info", f"{len(valid)} plans are valid ({show(valid)}; sections per course). "
                             "Add a preference to make the oracle pick one."))
    if 2 * len(valid) > 2 ** n_decision(sections):
        tips.append(("warning", "More than half of all qubit patterns are valid plans, so Grover gives little "
                                "advantage here."))
    if k is not None and best_k is not None and k != best_k:
        tips.append(("warning", f"You chose {k} round(s); {best_k} gives the best chance."))
    if qubits and qubits > 7:
        tips.append(("info", f"{qubits} qubits: fine on a simulator; real hardware gets noisy on big circuits."))
    return tips
