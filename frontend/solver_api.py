"""
solver_api.py  --  the one link between the front end and backend/
==================================================================
  solve(n, rules, prefs, ...)   classical check + Grover run on any custom problem
  build(n, rules, prefs, k)     the Grover circuit (for drawing)
  make_oracle(n, rules, prefs)  the oracle function backend/grover.py expects
  suggest(...)                  plain-language advice, as (level, text) pairs
  solve_multi / build_multi     the same for courses with their own 2 to 4 sections (backend/multislot.py)

Rules are pairs (i, j) of course indices that must pick different slots.
Prefs are course indices that should pick slot 0; prefs_b those that should pick slot 1.
"""
import threading
from functools import partial

from backend import multislot as ms
from backend.grover import (build_circuit, optimal_rounds, run, success_probability,
                            success_rate)
from backend.oracle import oracle_hard_rules, oracle_rules_and_preference
from backend.rules import classical_valid_plans

MIN_COURSES = 2
MAX_COURSES = 6
MAX_QUBITS = 16          # decision + checker qubits; keeps the simulation fast

# Qiskit's compiled core crashed (segfault) when two web sessions built circuits at the
# same time on different threads. Every Qiskit call from the front end holds this lock.
QISKIT_LOCK = threading.RLock()

_SIM = None


def simulator():
    """One shared AerSimulator whose transpiler target is built once.
    grover.run() transpiles for the backend on every call; rebuilding Aer's target each time
    cost ~150 ms per solve. Same simulator, same counts, about 5x faster."""
    global _SIM
    if _SIM is None:
        try:
            from qiskit_aer import AerSimulator
        except ImportError:
            return None

        class _CachedTargetSim(AerSimulator):
            _cached_target = None

            @property
            def target(self):
                if _CachedTargetSim._cached_target is None:
                    _CachedTargetSim._cached_target = super().target
                return _CachedTargetSim._cached_target

        _SIM = _CachedTargetSim()
    return _SIM


def normalize_rules(rules):
    """Sorted, de-duplicated (i, j) pairs with i < j."""
    out = set()
    for a, b in rules:
        a, b = int(a), int(b)
        if a == b:
            raise ValueError(f"a course cannot clash with itself: ({a}, {b})")
        out.add((min(a, b), max(a, b)))
    return sorted(out)


def check_size(n, rules, prefs=(), prefs_b=()):
    if not MIN_COURSES <= n <= MAX_COURSES:
        raise ValueError(f"use between {MIN_COURSES} and {MAX_COURSES} courses (got {n})")
    for a, b in rules:
        if not (0 <= a < n and 0 <= b < n):
            raise ValueError(f"rule ({a}, {b}) refers to a course that does not exist")
    for q in list(prefs) + list(prefs_b):
        if not 0 <= q < n:
            raise ValueError(f"preference for course {q}, which does not exist")
    if set(prefs) & set(prefs_b):
        raise ValueError("a course cannot prefer both slots")
    qubits = n + len(rules)
    if qubits > MAX_QUBITS:
        raise ValueError(f"{qubits} qubits needed ({n} courses + {len(rules)} rules); "
                         f"the limit is {MAX_QUBITS}. Remove some rules or courses.")


def make_oracle(n, rules, prefs=(), prefs_b=()):
    prefs, prefs_b = list(prefs), list(prefs_b)
    if prefs_b:
        return partial(oracle_rules_and_preference, must_differ=list(rules), prefer_0=prefs,
                       n_decision=n, prefer_1=prefs_b)
    if prefs:
        return partial(oracle_rules_and_preference, must_differ=list(rules), prefer_0=prefs, n_decision=n)
    if not rules:
        raise ValueError("no rules and no preferences: there is nothing for the oracle to mark")
    return partial(oracle_hard_rules, must_differ=list(rules), n_decision=n)


def build(n, rules, prefs, rounds, measure=True, barriers=False, prefs_b=()):
    rules = normalize_rules(rules)
    with QISKIT_LOCK:
        return build_circuit(make_oracle(n, rules, prefs, prefs_b), rounds, measure=measure,
                         n_decision=n, n_qubits=n + len(rules), barriers=barriers)


def solve(n, rules, prefs=(), shots=1024, rounds=None, seed=None, names=None, prefs_b=()):
    """Run the classical check and Grover search. Returns a plain dict (no circuit)."""
    rules = normalize_rules(rules)
    prefs = sorted({int(q) for q in prefs})
    prefs_b = sorted({int(q) for q in prefs_b})
    check_size(n, rules, prefs, prefs_b)

    valid, checks = classical_valid_plans(rules, prefer_0=prefs, n_decision=n, prefer_1=prefs_b)
    n_states = 2 ** n
    result = {
        "n": n, "rules": rules, "prefs": prefs, "prefs_b": prefs_b, "qubits": n + len(rules),
        "n_states": n_states, "classical_checks": checks, "valid": valid,
        "counts": {}, "rounds": 0, "best_rounds": None,
        "success_rate": 0.0, "theory": 0.0, "random_guess": len(valid) / n_states,
    }
    if valid and (rules or prefs or prefs_b):
        best_k = optimal_rounds(len(valid), n_states)
        k = best_k if rounds is None else int(rounds)
        with QISKIT_LOCK:
            counts = run(build(n, rules, prefs, k, prefs_b=prefs_b), shots=shots, seed=seed, backend=simulator())
        result.update(counts=counts, rounds=k, best_rounds=best_k,
                      success_rate=success_rate(counts, valid),
                      theory=success_probability(k, len(valid), n_states))
    result["suggestions"] = suggest(n, rules, list(prefs) + list(prefs_b), valid, result["rounds"],
                                    result["best_rounds"], names)
    return result


def build_multi(sections, rules, prefs, rounds, measure=True, barriers=False):
    """Grover circuit for courses with their own sections (backend/multislot.py)."""
    with QISKIT_LOCK:
        return ms.build(sections, rules, prefs, rounds, measure=measure, barriers=barriers)


def solve_multi(sections, rules, prefs=None, shots=1024, rounds=None, seed=None, names=None):
    """Classical check and Grover run for courses with their own sections. Plain dict, no circuit."""
    with QISKIT_LOCK:
        res = ms.solve(sections, rules, prefs, shots=shots, rounds=rounds, seed=seed, backend=simulator())
    res["suggestions"] = ms.suggest(ms.normalize_sections(sections), ms.normalize_rules(rules),
                                    ms.normalize_prefs(prefs, sections), res["valid"], res["rounds"],
                                    res["best_rounds"], names, res["qubits"])
    return res


def suggest(n, rules, prefs, valid, k=None, best_k=None, names=None):
    """Advice computed from the problem itself. Returns [(level, text)]."""
    names = names or [f"course {i}" for i in range(n)]
    pair = lambda r: f"{names[r[0]]} ≠ {names[r[1]]}"
    tips = []

    if not rules and not prefs:
        return [("info", "No clash rules and no preferences: every plan works, so there is nothing to search for. "
                         "Add a rule or a preference.")]

    hard_valid, _ = classical_valid_plans(rules, prefer_0=(), n_decision=n)
    if not hard_valid:
        fixes = [r for r in rules
                 if classical_valid_plans([x for x in rules if x != r], (), n)[0]]
        tips.append(("error", "No timetable can obey every clash rule. With only two slots, a loop of an odd "
                              "number of clashing courses (like A–B, B–C, C–A) can never be split up."))
        if fixes:
            tips.append(("info", "Dropping any one of these rules makes it solvable: "
                                 + ", ".join(pair(r) for r in fixes)
                                 + ". In real life: move one course to a third slot or give it another room."))
        return tips

    if not valid:
        tips.append(("error", "The clash rules can be met, but not together with the preferences. "
                              f"{len(hard_valid)} plan(s) obey the rules: {', '.join(hard_valid)}. "
                              "Drop a preference."))
        return tips

    if len(valid) == 1:
        tips.append(("success", f"Exactly one plan meets every rule{' and preference' if prefs else ''}: {valid[0]}."))
    else:
        tips.append(("info", f"{len(valid)} plans are valid ({', '.join(valid)}). "
                             "Add a preference to make the oracle pick one."))
    if 2 * len(valid) > 2 ** n:
        tips.append(("warning", "More than half of all plans are valid, so Grover gives little advantage here: "
                                "picking at random already works most of the time."))
    if k is not None and best_k is not None and k != best_k:
        tips.append(("warning", f"You chose {k} round(s); {best_k} gives the best chance. Too many rounds "
                                "overshoot and the success rate falls again."))
    qubits = n + len(rules)
    if qubits > 7:
        tips.append(("info", f"{qubits} qubits: fine on a simulator, but the noise sweep shows real hardware "
                             "already struggles with the 7-qubit circuit."))
    return tips
