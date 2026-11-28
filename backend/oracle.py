from backend.rules import MUST_DIFFER, N_DECISION, PREFER_SLOT_0

from qiskit.circuit.library import ZGate

def _apply_mcz(qc, qubits):
    """Flip the phase (-1) when all given qubits are |1>."""
    qubits = list(qubits)
    if len(qubits) == 1:
        qc.z(qubits[0])
    else:
        qc.append(ZGate().control(len(qubits) - 1), qubits)  # multi-controlled Z where it only flips the phase of |11..1>



def _toggle_checkers(qc, must_differ, n_decision):
    """Compute (or uncompute) one checker ancilla per rule in must_differ."""
    checkers = []
    for i, (a, b) in enumerate(must_differ):
        c = n_decision + i # checker qubit index (the ancilla)
        qc.cx(a,c)
        qc.cx(b,c) # c becomes 1 only of a and b differ (rule obeyed) (or becomes 0 again if uncomputing)
        checkers.append(c)
    return checkers


def oracle_hard_rules(qc, must_differ=MUST_DIFFER, n_decision=N_DECISION, barriers=False):
    """Stage 1: flip the sign of plans that obey all rules in must_differ."""
    checkers = _toggle_checkers(qc, must_differ, n_decision)   # compute checkers (1s for valid plans)

    if barriers:
        qc.barrier() # draw a barrier before the phase flip for clarity in diagrams

    _apply_mcz(qc, checkers)  # phase flip if all rules obeyed

    if barriers:
        qc.barrier() # draw a barrier after the phase flip for clarity in diagrams

    _toggle_checkers(qc, must_differ, n_decision)               # uncompute (CNOTs undo themselves)


def oracle_rules_and_preference(
    qc,
    must_differ=MUST_DIFFER,
    prefer_0=PREFER_SLOT_0,
    n_decision=N_DECISION,
    barriers=False,
    prefer_1=(),
):
    """Stage 2: flip the sign only if all rules pass AND prefer_0 courses pick 0
    (AND prefer_1 courses pick 1; optional, empty by default so older calls are unchanged)."""
    prefer_0 = list(prefer_0)
    prefer_1 = list(prefer_1)
    if set(prefer_0) & set(prefer_1):
        raise ValueError("a course cannot prefer both slot 0 and slot 1")
    if len(prefer_0) == 0 and len(prefer_1) == 0: #if there are no prefered rules we just follow the hard rules only
        oracle_hard_rules(qc, must_differ, n_decision, barriers)
        return

    checkers = _toggle_checkers(qc, must_differ, n_decision)   # compute checkers (1s for valid plans) must follow the hard rules

    if barriers:
        qc.barrier() # draw a barrier before the phase flip for clarity in diagrams
        
    if prefer_0:
        qc.x(prefer_0)             # option 0 (the preferred choice) turns into |1> so it can act as a control
    _apply_mcz(qc, checkers + prefer_0 + prefer_1)  # phase flip if all rules obeyed AND preferred courses pick their option (prefer_1 is already |1>)

    if barriers:
        qc.barrier() # draw a barrier after the phase flip for clarity in diagrams

    if prefer_0:
        qc.x(prefer_0)             # uncompute the prefer_0 qubits back to their original state
    _toggle_checkers(qc, must_differ, n_decision)               # uncompute checkers 



if __name__ == "__main__":
    import os
    from qiskit import QuantumCircuit, QuantumRegister
    from backend.interference import marked_states
    from backend.rules import MUST_DIFFER, N_DECISION, classical_valid_plans, decode_plan

    os.makedirs("results", exist_ok=True)
    short_names = ["OS", "DB", "NetLab", "EmbLab"]

    configs = [
        ("stage1", "Stage 1: Hard Rules Only", oracle_hard_rules, ()),
        ("stage2", "Stage 2: Hard Rules + Preferences", oracle_rules_and_preference, PREFER_SLOT_0),
    ]

    for slug, title, fn, prefs in configs:
        course_regs = [QuantumRegister(1, short_names[q]) for q in range(N_DECISION)]
        checker_regs = [QuantumRegister(1, f"chk_{a}_{b}") for a, b in MUST_DIFFER]
        qc = QuantumCircuit(*course_regs, *checker_regs)

        fn(qc, barriers=True)

        print(f"\n{'=' * 58}\n{title}\n{'=' * 58}")
        print(qc.draw("text"))
        qc.draw("mpl", filename=f"results/oracle_{slug}.png")

        classical_plans, checks = classical_valid_plans(prefer_0=prefs)
        quantum_plans = marked_states(fn)
        print(f"Classical brute force ({checks} checks): {classical_plans}")
        print(f"Quantum oracle marked states:        {quantum_plans}")

        for plan in quantum_plans:
            info = decode_plan(plan, prefer_0=prefs)
            print(f"  Plan [{info['plan']}]:")
            for course, slot in info["schedule"].items():
                print(f"    - {course:<23} -> {slot}")