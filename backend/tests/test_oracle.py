from itertools import combinations

import pytest
from qiskit import QuantumCircuit

from backend.interference import decision_amplitudes, marked_states
from backend.oracle import oracle_hard_rules, oracle_rules_and_preference
from backend.rules import (COURSES, FALLBACK_5Q, MUST_DIFFER, N_CHECKERS,
                           N_DECISION, N_QUBITS, PREFER_SLOT_0,
                           classical_valid_plans, decode_plan)


def test_rules_dimensions_and_indices():
    assert N_DECISION == len(COURSES)
    assert N_CHECKERS == len(MUST_DIFFER)
    assert N_QUBITS == N_DECISION + N_CHECKERS
    for a, b in MUST_DIFFER:
        assert 0 <= a < N_DECISION and 0 <= b < N_DECISION and a != b
    for q in PREFER_SLOT_0:
        assert 0 <= q < N_DECISION


def test_must_differ_matches_true_physical_clashes():
    """Every MUST_DIFFER pair must share a time slot AND a lecturer/group/room,
    while non-clashing pairs must share zero resources."""
    rule_set = {tuple(sorted(pair)) for pair in MUST_DIFFER}

    for a, b in combinations(range(N_DECISION), 2):
        shared_resources = {
            field
            for field in ("lecturer", "group", "room")
            if COURSES[a][field] == COURSES[b][field]
        }
        if (a, b) in rule_set:
            assert shared_resources, f"Rule {(a, b)} has no shared lecturer, group, or room"
            for opt in (0, 1):
                slot_a = COURSES[a]["slots"][opt].split(" (")[0]
                slot_b = COURSES[b]["slots"][opt].split(" (")[0]
                assert slot_a == slot_b, f"Rule {(a, b)} option {opt}: '{slot_a}' != '{slot_b}'"
        else:
            assert not shared_resources, (
                f"Pair {(a, b)} is missing from MUST_DIFFER despite sharing {shared_resources}"
            )


def test_oracle_matches_classical_brute_force():
    expected_stage1, _ = classical_valid_plans(MUST_DIFFER, prefer_0=())
    expected_stage2, _ = classical_valid_plans(MUST_DIFFER, prefer_0=PREFER_SLOT_0)

    assert set(marked_states(oracle_hard_rules)) == set(expected_stage1)
    assert set(marked_states(oracle_rules_and_preference)) == set(expected_stage2)


def test_decode_plan_consistency():
    valid_plans, _ = classical_valid_plans()
    for plan in valid_plans:
        decoded = decode_plan(plan)
        assert decoded["valid"] is True
        assert decoded["broken_rules"] == []
        assert decoded["missed_preferences"] == []


def test_empty_preferences_falls_back_to_stage1():
    oracle_no_pref = lambda qc: oracle_rules_and_preference(qc, prefer_0=[])
    assert set(marked_states(oracle_no_pref)) == set(marked_states(oracle_hard_rules))


def test_single_rule_edge_case():
    one_rule = [(0, 1)]
    oracle_1 = lambda qc: oracle_hard_rules(qc, must_differ=one_rule, n_decision=2)
    assert set(marked_states(oracle_1, n_decision=2, n_qubits=3)) == {"01", "10"}


def test_fallback_5q_config():
    cfg = FALLBACK_5Q
    oracle_5q = lambda qc: oracle_rules_and_preference(
        qc,
        must_differ=cfg["must_differ"],
        prefer_0=cfg["prefer_0"],
        n_decision=cfg["n_decision"],
    )
    expected, _ = classical_valid_plans(
        cfg["must_differ"], prefer_0=cfg["prefer_0"], n_decision=cfg["n_decision"]
    )
    assert set(marked_states(oracle_5q, n_decision=cfg["n_decision"], n_qubits=cfg["n_qubits"])) == set(expected)


@pytest.mark.parametrize(
    "oracle_fn,n_dec,n_q",
    [
        (oracle_hard_rules, N_DECISION, N_QUBITS),
        (oracle_rules_and_preference, N_DECISION, N_QUBITS),
        (
            lambda qc: oracle_hard_rules(
                qc, must_differ=FALLBACK_5Q["must_differ"], n_decision=FALLBACK_5Q["n_decision"]
            ),
            FALLBACK_5Q["n_decision"],
            FALLBACK_5Q["n_qubits"],
        ),
        (
            lambda qc: oracle_rules_and_preference(
                qc,
                must_differ=FALLBACK_5Q["must_differ"],
                prefer_0=FALLBACK_5Q["prefer_0"],
                n_decision=FALLBACK_5Q["n_decision"],
            ),
            FALLBACK_5Q["n_decision"],
            FALLBACK_5Q["n_qubits"],
        ),
    ],
)

def test_all_setups_uncompute_checkers_cleanly(oracle_fn, n_dec, n_q):
    """Checker ancillas must return to |0> with zero leftover entanglement."""
    qc = QuantumCircuit(n_q)
    qc.h(range(n_dec))
    oracle_fn(qc)
    _, leak = decision_amplitudes(qc, n_decision=n_dec)
    assert leak == pytest.approx(0.0, abs=1e-9)