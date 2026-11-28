"""Optional prefer_1 (prefer option 1 / slot B): backward compatible with every older call."""
from functools import partial

import pytest
from qiskit import QuantumCircuit
from qiskit.quantum_info import Operator

from backend.interference import decision_amplitudes, marked_states
from backend.oracle import oracle_rules_and_preference
from backend.rules import (MUST_DIFFER, N_DECISION, N_QUBITS, PREFER_SLOT_0,
                           classical_valid_plans)


def _circuit(**kw):
    qc = QuantumCircuit(N_QUBITS)
    oracle_rules_and_preference(qc, **kw)
    return qc


def test_default_circuit_is_unchanged():
    """Without prefer_1 the oracle is gate-for-gate the same as before."""
    old_style = _circuit()
    new_style = _circuit(prefer_1=())
    assert old_style == new_style
    assert [i.operation.name for i in old_style.data].count("x") == 2 * len(PREFER_SLOT_0)


def test_default_classical_results_are_unchanged():
    assert classical_valid_plans() == classical_valid_plans(prefer_1=())
    assert classical_valid_plans(prefer_0=())[0] == ["0110", "1001"]
    assert classical_valid_plans(MUST_DIFFER, (), N_DECISION)[0] == ["0110", "1001"]   # positional calls still work


@pytest.mark.parametrize("prefer_0, prefer_1, expected", [
    ((), (0,), ["1001"]),          # OS prefers slot B -> the other stage 1 plan
    ((), (1,), ["0110"]),
    ((1,), (3,), ["1001"]),
    ((0,), (3,), []),              # 0 picks 0 forces 0110, where course 3 picks 0: impossible
])
def test_prefer_1_marks_the_right_plans(prefer_0, prefer_1, expected):
    oracle = partial(oracle_rules_and_preference, prefer_0=prefer_0, prefer_1=prefer_1)
    assert classical_valid_plans(prefer_0=prefer_0, prefer_1=prefer_1)[0] == expected
    if expected:
        assert sorted(marked_states(oracle)) == expected


def test_prefer_1_only_without_rules_and_clean_checkers():
    oracle = partial(oracle_rules_and_preference, must_differ=[], prefer_0=(), prefer_1=(2,), n_decision=3)
    assert sorted(marked_states(oracle, n_decision=3, n_qubits=3)) == ["001", "011", "101", "111"]
    qc = QuantumCircuit(N_QUBITS)
    qc.h(range(N_DECISION))
    oracle_rules_and_preference(qc, prefer_0=(0,), prefer_1=(3,))
    assert decision_amplitudes(qc)[1] == pytest.approx(0, abs=1e-9)


def test_same_course_cannot_prefer_both():
    with pytest.raises(ValueError):
        _circuit(prefer_0=(0,), prefer_1=(0,))


def test_unitary_unchanged_for_stage1_and_stage2():
    for kw in ({"prefer_0": ()}, {}):
        assert Operator(_circuit(**kw)).equiv(Operator(_circuit(prefer_1=(), **kw)))
