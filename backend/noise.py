"""
noise.py  (M3)  --  depolarizing-noise sweep
============================================
Depolarizing error p on cx and p/10 on rz, sx, x. The stage 1 circuits (5-qubit
fallback and 7-qubit main data) are transpiled to {cx, rz, sx, x} (level 1, seed 7,
no backend) and run on a noisy AerSimulator through grover.run().

Run:  python -m backend.noise   -> results/noise_sweep.csv, results/noise_sweep.png
"""
import csv
import os
from functools import partial

from qiskit import transpile
from qiskit_aer import AerSimulator
from qiskit_aer.noise import NoiseModel, depolarizing_error

from backend.grover import build_circuit, optimal_rounds, run, success_probability, success_rate
from backend.oracle import oracle_hard_rules
from backend.rules import FALLBACK_5Q, MUST_DIFFER, N_DECISION, N_QUBITS, classical_valid_plans

BASIS_GATES = ["cx", "rz", "sx", "x"]
OPT_LEVEL = 1
SEED = 7
P_VALUES = [0, 0.001, 0.003, 0.01, 0.03]
SHOTS = 2000


def build_noise_model(p):
    """Depolarizing p on cx, p/10 on rz, sx, x."""
    nm = NoiseModel(basis_gates=BASIS_GATES)
    nm.add_all_qubit_quantum_error(depolarizing_error(p, 2), ["cx"])
    nm.add_all_qubit_quantum_error(depolarizing_error(p / 10, 1), ["rz", "sx", "x"])
    return nm


def stage1_circuit(name):
    """Return (circuit, valid_plans, rounds, n_states) for '5q' or '7q' stage 1."""
    if name == "5q":
        fb = FALLBACK_5Q
        n_dec, n_q, rules = fb["n_decision"], fb["n_qubits"], fb["must_differ"]
        oracle = partial(oracle_hard_rules, must_differ=rules, n_decision=n_dec)
    else:
        n_dec, n_q, rules = N_DECISION, N_QUBITS, MUST_DIFFER
        oracle = oracle_hard_rules
    valid, _ = classical_valid_plans(rules, prefer_0=(), n_decision=n_dec)
    rounds = optimal_rounds(len(valid), 2 ** n_dec)
    qc = build_circuit(oracle, rounds, n_decision=n_dec, n_qubits=n_q)
    return qc, valid, rounds, 2 ** n_dec


def sweep(name, p_values=P_VALUES, shots=SHOTS, seed=SEED):
    qc, valid, rounds, n_states = stage1_circuit(name)
    tqc = transpile(qc, basis_gates=BASIS_GATES, optimization_level=OPT_LEVEL,
                    seed_transpiler=SEED)
    theory = success_probability(rounds, len(valid), n_states)
    rows = []
    for p in p_values:
        backend = AerSimulator(noise_model=build_noise_model(p))
        counts = run(tqc, shots, backend=backend, seed=seed)
        rows.append({"circuit": f"{name}_stage1", "p": p, "shots": shots,
                     "success_rate": round(success_rate(counts, valid), 4),
                     "theory_noiseless": round(theory, 4)})
    return rows


def write_outputs(rows, out_dir="results"):
    os.makedirs(out_dir, exist_ok=True)
    fields = ["circuit", "p", "shots", "success_rate", "theory_noiseless"]
    with open(os.path.join(out_dir, "noise_sweep.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)

    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(7, 4.5))
    for name in dict.fromkeys(r["circuit"] for r in rows):
        sel = [r for r in rows if r["circuit"] == name]
        ax.plot([r["p"] for r in sel], [r["success_rate"] for r in sel], marker="o", label=name)
    ax.set_xscale("symlog", linthresh=1e-3)
    ax.set_xlabel("depolarizing error p on cx (p/10 on rz, sx, x)")
    ax.set_ylabel("success rate (shots on valid plans)")
    ax.set_ylim(0, 1.05)
    ax.grid(alpha=0.3)
    ax.legend()
    ax.set_title(f"Grover stage 1 under depolarizing noise ({SHOTS} shots)")
    fig.tight_layout()
    fig.savefig(os.path.join(out_dir, "noise_sweep.png"), dpi=150)
    plt.close(fig)


def main():
    rows = sweep("5q") + sweep("7q")
    write_outputs(rows)
    for r in rows:
        print(f"{r['circuit']}  p={r['p']:<6} success={r['success_rate']:.3f} "
              f"(noiseless theory {r['theory_noiseless']:.3f})")


if __name__ == "__main__":
    main()
