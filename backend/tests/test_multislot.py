"""Tests for backend/multislot.py: courses with their own 2 to 4 sections."""
import random

import pytest

from backend import multislot as ms
from backend.grover import optimal_rounds, success_probability
from backend.interference import marked_states
from backend.oracle import oracle_rules_and_preference
from backend.rules import classical_valid_plans as two_slot_valid_plans

TIMES = [("Sun", 1), ("Sun", 2), ("Mon", 3), ("Tue", 1), ("Wed", 4)]


def oracle_marks(sections, rules, prefs):
    nd, nc = ms.qubit_count(sections, rules, prefs)
    return sorted(marked_states(ms.make_oracle(sections, rules, prefs), nd, nd + nc))


def random_setup(rng, max_qubits=11):
    while True:
        n = rng.randint(2, 4)
        sections = [rng.sample(TIMES, rng.randint(2, 4)) for _ in range(n)]
        pairs = [(a, b) for a in range(n) for b in range(a + 1, n)]
        rules = rng.sample(pairs, rng.randint(1, len(pairs)))
        prefs = {q: rng.randrange(len(sections[q])) for q in range(n) if rng.random() < 0.25}
        nd, nc = ms.qubit_count(sections, rules, prefs)
        if nd + nc <= max_qubits and ms.has_constraints(sections, rules, prefs):
            return sections, rules, prefs


# ---------------------------------------------------------------- encoding
@pytest.mark.parametrize("k, bits", [(2, 1), (3, 2), (4, 2)])
def test_each_course_uses_ceil_log2_k_qubits(k, bits):
    assert ms.bits_for(k) == bits


@pytest.mark.parametrize("k", [0, 1, 5])
def test_section_counts_outside_2_to_4_are_refused(k):
    with pytest.raises(ValueError):
        ms.bits_for(k)


def test_layout_and_plan_strings():
    sections = [TIMES[:2], TIMES[:3], TIMES[:4]]          # 1 + 2 + 2 decision qubits
    assert ms.n_decision(sections) == 5
    assert [c["offset"] for c in ms.layout(sections)] == [0, 1, 3]
    assert ms.encode([1, 2, 3], sections) == "11011"
    assert ms.decode("11011", sections) == [1, 2, 3]
    assert ms.letters("11011", sections) == "BCD"
    assert ms.letters("01100", sections) == "A?A"                # code 3 is unused for a 3-section course


def test_a_course_cannot_list_the_same_time_twice():
    with pytest.raises(ValueError, match="twice"):
        ms.normalize_sections([[("Sun", 1), ("Sun", 1)], TIMES[:2]])


# ---------------------------------------------------------------- the oracle vs brute force
def test_unused_codes_are_never_valid():
    sections = [TIMES[:3], TIMES[2:4]]                        # course 0 has 3 sections: code "11" is unused
    valid, checks = ms.classical_valid_plans(sections, [(0, 1)])
    assert checks == 3 * 2 and all(ms.decode(p, sections)[0] < 3 for p in valid)
    assert oracle_marks(sections, [(0, 1)], {}) == valid
    assert not any(p.startswith("11") for p in oracle_marks(sections, [(0, 1)], {}))


def test_rules_compare_the_actual_day_and_slot_not_the_code():
    # course 0: A = Sun 1, B = Mon 3; course 1: A = Mon 3, B = Sun 1 -> same code means different times
    sections = [[("Sun", 1), ("Mon", 3)], [("Mon", 3), ("Sun", 1)]]
    valid, _ = ms.classical_valid_plans(sections, [(0, 1)])
    assert valid == ["00", "11"]
    assert oracle_marks(sections, [(0, 1)], {}) == valid


def test_two_shared_slots_reduce_to_the_original_oracle():
    options = [("Sun", 2), ("Mon", 3)]
    rules, prefs0, prefs1 = [(0, 1), (0, 2), (2, 3)], [1], [3]
    sections = [options] * 4
    prefs = {1: 0, 3: 1}
    assert ms.classical_valid_plans(sections, rules, prefs)[0] == two_slot_valid_plans(rules, prefs0, 4, prefs1)[0]
    original = sorted(marked_states(lambda qc: oracle_rules_and_preference(qc, rules, prefs0, 4, prefer_1=prefs1), 4, 7))
    assert oracle_marks(sections, rules, prefs) == original
    assert ms.qubit_count(sections, rules, prefs) == (4, 3)   # same 7 qubits as the original model


@pytest.mark.parametrize("seed", range(12))
def test_oracle_marks_exactly_the_classical_valid_plans(seed):
    sections, rules, prefs = random_setup(random.Random(seed))
    valid, _ = ms.classical_valid_plans(sections, rules, prefs)
    assert oracle_marks(sections, rules, prefs) == valid, (sections, rules, prefs)


@pytest.mark.parametrize("seed", [3, 7, 21, 40, 55])
def test_grover_finds_the_valid_plans(seed):
    rng = random.Random(seed)
    while True:
        sections, rules, prefs = random_setup(rng, max_qubits=10)
        valid, _ = ms.classical_valid_plans(sections, rules, prefs)
        nd = ms.n_decision(sections)
        if valid and 4 * len(valid) <= 2 ** nd:               # a search worth doing
            break
    res = ms.solve(sections, rules, prefs, shots=2000, seed=seed)
    assert res["valid"] == valid and res["rounds"] == optimal_rounds(len(valid), 2 ** nd)
    best = max(res["counts"], key=res["counts"].get)
    assert best in valid
    assert res["success_rate"] == pytest.approx(success_probability(res["rounds"], len(valid), 2 ** nd), abs=0.06)
    assert set(k for k, n in res["counts"].items() if n > 0.05 * 2000) <= set(valid)


# ---------------------------------------------------------------- limits and edge cases
def test_qubit_cap_gives_a_clear_message():
    sections = [TIMES[:4]] * 6                                # 12 decision qubits
    rules = [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5)]          # + 5 checkers = 17
    with pytest.raises(ValueError, match="17 qubits needed .* the limit is 16"):
        ms.check_size(sections, rules)
    with pytest.raises(ValueError, match="limit is 16"):
        ms.solve(sections, rules)


def test_rules_that_can_never_clash_need_no_checker():
    sections = [TIMES[:2], TIMES[2:4]]                        # no shared time
    assert ms.checker_plan(sections, [(0, 1)]) == []
    assert not ms.has_constraints(sections, [(0, 1)])
    res = ms.solve(sections, [(0, 1)])
    assert res["counts"] == {} and len(res["valid"]) == 4      # every plan works: nothing to search


def test_a_preference_pins_a_three_section_course_without_a_validity_checker():
    sections = [TIMES[:3], TIMES[:2]]
    assert [kind for kind, *_ in ms.checker_plan(sections, [(0, 1)], {})] == ["rule", "valid"]
    assert [kind for kind, *_ in ms.checker_plan(sections, [(0, 1)], {0: 2})] == ["rule"]
    assert oracle_marks(sections, [(0, 1)], {0: 2}) == ms.classical_valid_plans(sections, [(0, 1)], {0: 2})[0]


def test_bad_preferences_are_refused():
    with pytest.raises(ValueError, match="no section 3"):
        ms.normalize_prefs({0: 2}, [TIMES[:2], TIMES[:2]])
