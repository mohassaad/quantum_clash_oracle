"""
Unit tests for rules.py and oracle.py edge cases.
"""
import pytest
from qiskit import QuantumCircuit

from backend.interference import decision_amplitudes, marked_states
from backend.oracle import oracle_hard_rules, oracle_rules_and_preference
from backend.rules import (COURSES, FALLBACK_5Q, MUST_DIFFER, N_CHECKERS,
                           N_DECISION, N_QUBITS, PREFER_SLOT_0)


def _classical_valid(must_differ, prefer_0=(), n_decision=N_DECISION):
    """Brute-force ground truth over all 2^n plans."""
    valid = set()
    for i in range(2 ** n_decision):
        plan = "".join(str((i >> q) & 1) for q in range(n_decision))
        if all(plan[a] != plan[b] for a, b in must_differ):
            if all(plan[q] == "0" for q in prefer_0):
                valid.add(plan)
    return valid


def test_rules_dimensions_match():
    assert N_DECISION == len(COURSES)
    assert N_CHECKERS == len(MUST_DIFFER)
    assert N_QUBITS == N_DECISION + N_CHECKERS
    for a, b in MUST_DIFFER:
        assert 0 <= a < N_DECISION and 0 <= b < N_DECISION and a != b
    for q in PREFER_SLOT_0:
        assert 0 <= q < N_DECISION


def test_oracle_matches_classical_brute_force():
    assert set(marked_states(oracle_hard_rules)) == _classical_valid(MUST_DIFFER)
    assert set(marked_states(oracle_rules_and_preference)) == _classical_valid(
        MUST_DIFFER, PREFER_SLOT_0
    )


def test_empty_preferences_falls_back_to_stage1():
    oracle_no_pref = lambda qc: oracle_rules_and_preference(qc, prefer_0=[])
    assert set(marked_states(oracle_no_pref)) == set(marked_states(oracle_hard_rules))


def test_single_rule_edge_case():
    # Exercises the len(qubits) == 1 branch in _apply_mcz
    one_rule = [(0, 1)]
    oracle_1 = lambda qc: oracle_hard_rules(qc, must_differ=one_rule, n_decision=2)
    assert set(marked_states(oracle_1, n_decision=2, n_qubits=3)) == {"01", "10"}


def test_fallback_5q_config_from_rules():
    cfg = FALLBACK_5Q
    oracle_5q = lambda qc: oracle_rules_and_preference(
        qc,
        must_differ=cfg["must_differ"],
        prefer_0=cfg["prefer_0"],
        n_decision=cfg["n_decision"],
    )
    expected = _classical_valid(cfg["must_differ"], cfg["prefer_0"], cfg["n_decision"])
    assert set(marked_states(oracle_5q, n_decision=cfg["n_decision"], n_qubits=cfg["n_qubits"])) == expected

    qc = QuantumCircuit(cfg["n_qubits"])
    qc.h(range(cfg["n_decision"]))
    oracle_5q(qc)
    _, leak = decision_amplitudes(qc, n_decision=cfg["n_decision"])
    assert leak == pytest.approx(0.0, abs=1e-9)

def test_clashing_pairs_share_physical_time_slots():
    """Every pair in MUST_DIFFER must share the same base day/slot for Option 0 and Option 1."""
    for a, b in MUST_DIFFER:
        for opt in (0, 1):
            base_a = COURSES[a]["slots"][opt].split(" (")[0]
            base_b = COURSES[b]["slots"][opt].split(" (")[0]
            assert base_a == base_b, (
                f"Rule {(a, b)} option {opt}: '{base_a}' != '{base_b}' (no physical clash)"
            )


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