"""
grover.py  (owner: M2)
======================
Grover search for the GUC Clash Oracle.

Qubit layout (agree with M1):
    qubits 0 .. n_decision-1  -> decision qubits, one per bottleneck course (A, B, C, D)
                                 0 = Option A slot, 1 = Option B slot
    qubits n_decision ..      -> checker / ancilla qubits used only inside the oracle
    Default: 4 decision + 3 checkers = 7 qubits.  Fallback: 3 + 2 = 5 qubits.

Bit-order convention (IMPORTANT for everyone reading counts):
    Qiskit prints bitstrings backwards (last qubit first). run() turns them around,
    so a key like "0101" means  A=0, B=1, C=0, D=1  (course order, left to right).

Public functions (agreed names):
    build_circuit(oracle, rounds, measure=True)
    run(qc, shots)
Helpers:
    diffuser(qc, qubits), apply_oracle(qc, oracle)
    grover_angle(), success_probability(), optimal_rounds()   <- theory
    success_rate(counts, good_states), best_plan(counts)
"""
import math

from qiskit import ClassicalRegister, QuantumCircuit, transpile
from backend.rules import N_DECISION, N_QUBITS


# ---------------------------------------------------------------------------
# Building blocks
# ---------------------------------------------------------------------------
def apply_oracle(qc, oracle):
    """
    Add the oracle to qc.
    `oracle` can be:
      - a function that adds gates to a circuit, e.g. M1's oracle_hard_rules(qc)
        (use functools.partial / lambda to pass custom rules), or
      - a ready-made QuantumCircuit.
    """
    if isinstance(oracle, QuantumCircuit):
        if oracle.num_qubits > qc.num_qubits:
            raise ValueError(f"oracle has {oracle.num_qubits} qubits, circuit only {qc.num_qubits}")
        qc.compose(oracle, qubits=range(oracle.num_qubits), inplace=True)
    elif callable(oracle):
        oracle(qc)
    else:
        raise TypeError("oracle must be a function(qc) or a QuantumCircuit")


def diffuser(qc, qubits):
    """
    Grover diffuser = "inversion about the mean" on the decision qubits only.
        H  ->  X  ->  multi-controlled Z  ->  X  ->  H
    X-MCZ-X flips the sign of |00..0>, and the Hadamards turn that into a
    reflection about the equal superposition |s>. Amplitudes above the mean
    shrink, amplitudes below the mean (the ones the oracle flipped) grow.
    """
    qubits = list(qubits)
    qc.h(qubits)
    qc.x(qubits)
    target = qubits[-1]
    qc.h(target)                       # H . MCX . H  on the target  =  MCZ
    qc.mcx(qubits[:-1], target)
    qc.h(target)
    qc.x(qubits)
    qc.h(qubits)


def build_circuit(oracle, rounds, measure=True, *, n_decision=N_DECISION,
                  n_qubits=N_QUBITS, barriers=False):
    """
    Full Grover circuit:
        H on decision qubits  ->  (oracle + diffuser) x rounds  ->  measure decision qubits
    Checker qubits start at |0> and the oracle must return them to |0>.

    barriers=True draws dividers between blocks (nice for slides);
    leave it False for gate counts (ledger.py).
    """
    if rounds < 0:
        raise ValueError("rounds must be >= 0")
    if n_qubits < n_decision:
        raise ValueError("n_qubits must be >= n_decision")

    qc = QuantumCircuit(n_qubits, name=f"grover_r{rounds}")
    decision = list(range(n_decision))

    qc.h(decision)                     # all 2^n plans at once, equal amplitude
    for _ in range(rounds):
        if barriers:
            qc.barrier()
        apply_oracle(qc, oracle)       # flip the sign of the valid plans
        if barriers:
            qc.barrier()
        diffuser(qc, decision)         # amplify the flipped plans

    if measure:
        if barriers:
            qc.barrier()
        creg = ClassicalRegister(n_decision, "plan")
        qc.add_register(creg)
        qc.measure(decision, creg)
    return qc


# ---------------------------------------------------------------------------
# Running
# ---------------------------------------------------------------------------
def run(qc, shots=1024, *, backend=None, seed=None):
    """
    Run a measured circuit and return counts in COURSE ORDER ("ABCD", A first).
      backend=None -> perfect AerSimulator (or Qiskit's built-in sampler if Aer is missing)
      backend=...  -> any backend with .run(), e.g. M3's noisy AerSimulator
    """
    if qc.num_clbits == 0:
        raise ValueError("circuit has no measurements: use build_circuit(..., measure=True)")

    if backend is None:
        try:
            from qiskit_aer import AerSimulator
            backend = AerSimulator()
        except ImportError:
            backend = None

    if backend is not None:
        tqc = transpile(qc, backend)
        run_kwargs = {"shots": shots}
        if seed is not None:
            run_kwargs["seed_simulator"] = seed
        raw = backend.run(tqc, **run_kwargs).result().get_counts()
    else:
        from qiskit.primitives import StatevectorSampler
        result = StatevectorSampler(seed=seed).run([qc], shots=shots).result()[0]
        raw = result.join_data().get_counts()

    counts = {}
    for key, n in raw.items():
        plan = key.replace(" ", "")[::-1]      # Qiskit order -> A,B,C,D order
        counts[plan] = counts.get(plan, 0) + n
    return dict(sorted(counts.items()))


# ---------------------------------------------------------------------------
# Theory (used by tests and interference.py)
# ---------------------------------------------------------------------------
def grover_angle(n_solutions, n_states):
    """theta with sin(theta) = sqrt(M / N)."""
    if not 0 < n_solutions <= n_states:
        raise ValueError("need 0 < n_solutions <= n_states")
    return math.asin(math.sqrt(n_solutions / n_states))


def success_probability(rounds, n_solutions, n_states):
    """Theory: P(measure a valid plan after k rounds) = sin^2((2k + 1) * theta)."""
    theta = grover_angle(n_solutions, n_states)
    return math.sin((2 * rounds + 1) * theta) ** 2


def optimal_rounds(n_solutions, n_states):
    """Best number of rounds: the integer k closest to pi/(4 theta) - 1/2."""
    theta = grover_angle(n_solutions, n_states)
    return max(0, round(math.pi / (4 * theta) - 0.5))


# ---------------------------------------------------------------------------
# Reading results
# ---------------------------------------------------------------------------
def success_rate(counts, good_states):
    """Fraction of shots that landed on a valid plan."""
    total = sum(counts.values())
    return sum(counts.get(s, 0) for s in good_states) / total if total else 0.0


def best_plan(counts):
    """Most frequent plan, e.g. '0101'."""
    return max(counts, key=counts.get)


if __name__ == "__main__":
    # Quick demo: stage 1 (hard rules only) with the repo's real oracle.
    # Imported here to avoid a circular import (interference imports grover).
    from backend.interference import marked_states
    from backend.oracle import oracle_hard_rules

    good = marked_states(oracle_hard_rules)
    k = optimal_rounds(len(good), 2 ** N_DECISION)
    qc = build_circuit(oracle_hard_rules, k)
    counts = run(qc, shots=2000, seed=1)
    print(f"valid plans (from the oracle): {good}")
    print(f"rounds = {k}")
    print("counts (ABCD):", counts)
    print("best plan:", best_plan(counts))
    print(f"success rate: {success_rate(counts, good):.3f}"
          f"  (theory {success_probability(k, len(good), 2 ** N_DECISION):.3f})")
