"""
dummy_oracle.py  (owner: M2, TEMPORARY)
=======================================
A stand-in for M1's oracle.py so M2 can build and test Grover before M1 is done.
Same function names and arguments as agreed in the project guide.
Delete this file (or just stop using it) once M1 pushes backend/oracle.py:
grover.py, interference.py and the tests switch to M1's oracle automatically.

Rules (from the guide):
    A(0) & B(1) share a lecturer    -> must differ
    B(1) & C(2) share a student group -> must differ
    C(2) & D(3) need the only hall/lab -> must differ
    Stage 2 preference: A and C prefer slot option 0
"""

MUST_DIFFER = [(0, 1), (1, 2), (2, 3)]
PREFER_SLOT_0 = [0, 2]
N_DECISION = 4


def _mcz(qc, qubits):
    """Z on |11..1> of `qubits` (multi-controlled Z)."""
    qubits = list(qubits)
    if len(qubits) == 1:
        qc.z(qubits[0])
        return
    target = qubits[-1]
    qc.h(target)
    qc.mcx(qubits[:-1], target)
    qc.h(target)


def _checkers(qc, must_differ, n_decision):
    """checker_i = a XOR b  ->  1 when the two courses pick DIFFERENT options (rule obeyed)."""
    checkers = []
    for i, pair in enumerate(must_differ):
        a, b = pair[0], pair[1]
        c = n_decision + i
        qc.cx(a, c)
        qc.cx(b, c)
        checkers.append(c)
    return checkers


def oracle_hard_rules(qc, must_differ=MUST_DIFFER, n_decision=N_DECISION):
    """Stage 1: flip the phase of every plan that breaks no rule."""
    checkers = _checkers(qc, must_differ, n_decision)   # compute
    _mcz(qc, checkers)                                   # phase flip if all rules obeyed
    _checkers(qc, must_differ, n_decision)               # uncompute (CNOTs undo themselves)


def oracle_rules_and_preference(qc, must_differ=MUST_DIFFER, prefer_0=PREFER_SLOT_0,
                                n_decision=N_DECISION):
    """Stage 2: flip the phase only if all rules are obeyed AND preferred courses pick option 0."""
    checkers = _checkers(qc, must_differ, n_decision)
    prefer_0 = list(prefer_0)
    if prefer_0:
        qc.x(prefer_0)                 # option 0 -> |1> so it can act as a control
    _mcz(qc, checkers + prefer_0)
    if prefer_0:
        qc.x(prefer_0)
    _checkers(qc, must_differ, n_decision)
