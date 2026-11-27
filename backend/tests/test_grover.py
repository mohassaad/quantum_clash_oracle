"""
test_grover.py  (owner: M2)
Run from the project folder:   python -m pytest backend/tests -v

Uses M1's oracle automatically when backend/oracle.py exists, otherwise the dummy one.
"""
import math
from functools import partial

import pytest
from qiskit import QuantumCircuit
from qiskit.quantum_info import Operator, Statevector

from backend.grover import (build_circuit, diffuser, optimal_rounds, run,
                            success_probability, success_rate)
from backend.interference import decision_amplitudes, interference_table, marked_states

try:
    from backend.oracle import oracle_hard_rules, oracle_rules_and_preference
except ImportError:
    from backend.dummy_oracle import oracle_hard_rules, oracle_rules_and_preference

from backend.rules import MUST_DIFFER, N_DECISION, PREFER_SLOT_0

N = 2 ** N_DECISION
ALL_PLANS = [f"{i:0{N_DECISION}b}" for i in range(N)]

STAGE1_VALID = {
    p for p in ALL_PLANS
    if all(p[a] != p[b] for a, b in MUST_DIFFER)
}
STAGE2_VALID = {
    p for p in STAGE1_VALID
    if all(p[q] == "0" for q in PREFER_SLOT_0)
}


# ---------- theory formula ----------
def test_zero_rounds_is_random_guessing():
    assert success_probability(0, 2, N) == pytest.approx(2 / N)


def test_optimal_rounds_known_values():
    assert optimal_rounds(2, 16) == 2     # stage 1
    assert optimal_rounds(1, 16) == 3     # stage 2
    assert optimal_rounds(2, 8) == 1      # 5-qubit fallback
    assert optimal_rounds(1, 4) == 1      # textbook: 2 qubits, 1 answer -> 100% in 1 round


def test_textbook_case_is_exactly_one():
    assert success_probability(1, 1, 4) == pytest.approx(1.0)


# ---------- diffuser ----------
def test_diffuser_is_reflection_about_uniform_state():
    n = 4
    qc = QuantumCircuit(n)
    diffuser(qc, range(n))
    s = Statevector.from_label("+" * n).data.reshape(-1, 1)
    expected = 2 * (s @ s.conj().T) - __import__("numpy").eye(2 ** n)
    assert Operator(qc).equiv(Operator(expected))     # equal up to global phase


# ---------- oracle (checks M1's work too) ----------
def test_stage1_oracle_marks_exactly_the_valid_plans():
    assert set(marked_states(oracle_hard_rules)) == STAGE1_VALID


def test_stage2_oracle_marks_exactly_the_best_plan():
    assert set(marked_states(oracle_rules_and_preference)) == STAGE2_VALID


def test_checkers_return_to_zero():
    for k in range(4):
        qc = build_circuit(oracle_hard_rules, k, measure=False)
        _, leak = decision_amplitudes(qc)
        assert leak == pytest.approx(0, abs=1e-9)


# ---------- statevector vs theory (the core of the 40% proof) ----------
@pytest.mark.parametrize("oracle,m", [(oracle_hard_rules, 2), (oracle_rules_and_preference, 1)])
def test_statevector_matches_theory_every_round(oracle, m):
    for row in interference_table(oracle, max_rounds=8):
        assert row["p_success"] == pytest.approx(row["p_theory"], abs=1e-9)


def test_probability_rises_peaks_then_falls():
    rows = interference_table(oracle_hard_rules)
    p = [r["p_success"] for r in rows]
    k = optimal_rounds(2, N)
    assert p[0] < p[1] < p[k]          # rises
    assert p[k + 1] < p[k]             # falls after the peak (overshoot)


# ---------- sampling on the simulator ----------
@pytest.mark.parametrize("oracle,valid", [(oracle_hard_rules, STAGE1_VALID),
                                          (oracle_rules_and_preference, STAGE2_VALID)])
def test_sampled_success_close_to_theory(oracle, valid):
    m = len(valid)
    k = optimal_rounds(m, N)
    counts = run(build_circuit(oracle, k), shots=4000, seed=123)
    assert sum(counts.values()) == 4000
    assert success_rate(counts, valid) == pytest.approx(success_probability(k, m, N), abs=0.03)


def test_bit_order_A_is_first_character():
    # put only qubit 0 (course A) in |1>, no Hadamards: plan must read "1000"
    qc = QuantumCircuit(7, 4)
    qc.x(0)
    qc.measure(range(4), range(4))
    counts = run(qc, shots=50, seed=1)
    assert counts == {"1000": 50}


# ---------- 5-qubit fallback (Level 1) ----------
def test_fallback_5_qubits_finds_answer_with_certainty():
    rules = [(0, 1), (1, 2)]
    oracle = partial(oracle_hard_rules, must_differ=rules, n_decision=3)
    assert set(marked_states(oracle, n_decision=3, n_qubits=5)) == {"010", "101"}
    k = optimal_rounds(2, 8)
    rows = interference_table(oracle, max_rounds=3, n_decision=3, n_qubits=5)
    assert rows[k]["p_success"] == pytest.approx(1.0, abs=1e-9)
    counts = run(build_circuit(oracle, k, n_decision=3, n_qubits=5), shots=500, seed=3)
    assert set(counts) <= {"010", "101"}
