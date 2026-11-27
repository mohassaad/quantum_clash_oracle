"""
interference.py  (owner: M2)  --  "the 40% proof"
=================================================
Shows that Grover works by INTERFERENCE, using exact amplitudes (statevector).
This only works on a simulator: a real chip cannot show amplitudes, only counts.

What it produces:
  1. interference_table()   amplitudes and success probability after every round,
                            next to the theory formula sin^2((2k+1) theta)
  2. plot_curve()           probability vs rounds: rises, peaks, then FALLS
                            (the fall is the proof: a classical guesser never "overshoots")
  3. amplitude_snapshots() + plot_amplitude_bars()
                            the 16 amplitudes step by step: oracle flips the sign of the
                            valid plans, diffuser reflects everything about the mean

Plan strings are in course order: "0101" = A=0, B=1, C=0, D=1.
"""
import math

import numpy as np
from qiskit import QuantumCircuit
from qiskit.quantum_info import Statevector

from backend.grover import (N_DECISION, N_QUBITS, apply_oracle, build_circuit,
                            diffuser, grover_angle, optimal_rounds, success_probability)

TOL = 1e-9


# ---------------------------------------------------------------------------
# Reading amplitudes
# ---------------------------------------------------------------------------
def plan_label(index, n_decision=N_DECISION):
    """Basis index -> plan string in course order (qubit 0 = A first)."""
    return "".join(str((index >> q) & 1) for q in range(n_decision))


def decision_amplitudes(qc, n_decision=N_DECISION):
    """
    Exact amplitude of every plan, with all checker qubits back at |0>.
    Returns ({plan: amplitude}, leak) where leak = probability left on checkers != 0.
    leak must be ~0, otherwise the oracle forgot to uncompute its checkers.
    """
    data = Statevector(qc).data
    amps = {plan_label(i, n_decision): data[i] for i in range(2 ** n_decision)}
    leak = 1.0 - sum(abs(a) ** 2 for a in amps.values())
    return amps, leak


def marked_states(oracle, n_decision=N_DECISION, n_qubits=N_QUBITS):
    """
    Ask the oracle directly which plans it marks: feed it each plan |x>|000>
    and see whether the amplitude comes back as -1 (marked) or +1 (not marked).
    Anything else means the oracle is broken.
    """
    marked = []
    for i in range(2 ** n_decision):
        qc = QuantumCircuit(n_qubits)
        for q in range(n_decision):
            if (i >> q) & 1:
                qc.x(q)
        apply_oracle(qc, oracle)
        amp = Statevector(qc).data[i]
        if abs(amp + 1) < 1e-7:
            marked.append(plan_label(i, n_decision))
        elif abs(amp - 1) > 1e-7:
            raise ValueError(f"oracle is not a clean phase flip on plan {plan_label(i, n_decision)} "
                             f"(amplitude {amp:.3f}); are the checkers uncomputed?")
    return marked


# ---------------------------------------------------------------------------
# 1. The table
# ---------------------------------------------------------------------------
def interference_table(oracle, max_rounds=None, n_decision=N_DECISION, n_qubits=N_QUBITS):
    """
    One row per number of rounds k = 0 .. max_rounds:
      k, p_success (statevector), p_theory, amp_valid, amp_invalid, leak
    amp_valid / amp_invalid = amplitude of one valid / one invalid plan (real numbers).
    """
    good = marked_states(oracle, n_decision, n_qubits)
    if not good:
        raise ValueError("oracle marks no plan: no valid schedule exists")
    n_states, m = 2 ** n_decision, len(good)
    bad = [plan_label(i, n_decision) for i in range(n_states) if plan_label(i, n_decision) not in good]
    if max_rounds is None:
        max_rounds = 2 * optimal_rounds(m, n_states) + 2

    rows = []
    for k in range(max_rounds + 1):
        qc = build_circuit(oracle, k, measure=False, n_decision=n_decision, n_qubits=n_qubits)
        amps, leak = decision_amplitudes(qc, n_decision)
        # each diffuser adds a harmless global phase of -1; undo it so signs read naturally
        amps = {p: a * (-1) ** k for p, a in amps.items()}
        rows.append({
            "rounds": k,
            "p_success": sum(abs(amps[g]) ** 2 for g in good),
            "p_theory": success_probability(k, m, n_states),
            "amp_valid": float(np.real(amps[good[0]])),
            "amp_invalid": float(np.real(amps[bad[0]])) if bad else 0.0,
            "leak": leak,
        })
    return rows


def print_table(rows):
    print(f"{'k':>3} | {'P(valid) statevector':>20} | {'P theory':>9} | "
          f"{'amp valid':>9} | {'amp invalid':>11}")
    print("-" * 66)
    for r in rows:
        print(f"{r['rounds']:>3} | {r['p_success']:>20.4f} | {r['p_theory']:>9.4f} | "
              f"{r['amp_valid']:>9.4f} | {r['amp_invalid']:>11.4f}")


def to_dataframe(rows):
    """Same table as a pandas DataFrame (for the notebook)."""
    import pandas as pd
    return pd.DataFrame(rows)


# ---------------------------------------------------------------------------
# 2. The curve
# ---------------------------------------------------------------------------
def plot_curve(rows, n_solutions, n_states, save_path=None, title=None):
    """Probability of a valid plan vs number of Grover rounds."""
    import matplotlib.pyplot as plt

    theta = grover_angle(n_solutions, n_states)
    k_best = optimal_rounds(n_solutions, n_states)
    ks = [r["rounds"] for r in rows]
    kk = np.linspace(0, max(ks), 300)

    fig, ax = plt.subplots(figsize=(8, 5))
    ax.plot(kk, np.sin((2 * kk + 1) * theta) ** 2, color="#9aa4b2", lw=1.5,
            label=r"theory  $\sin^2((2k+1)\theta)$")
    ax.plot(ks, [r["p_success"] for r in rows], "o", color="#2f6fd6", ms=8,
            label="exact statevector")
    ax.axhline(n_solutions / n_states, ls="--", color="#d9822b", lw=1.2,
               label=f"random guess = {n_solutions}/{n_states}")
    ax.axvline(k_best, ls=":", color="#2a9d6f", lw=1.2)
    peak = rows[k_best]["p_success"]
    ax.annotate(f"peak: k={k_best}, P={peak:.3f}", (k_best, peak),
                xytext=(10, -28), textcoords="offset points", color="#2a9d6f")
    ax.set_xlabel("Grover rounds (oracle + diffuser)")
    ax.set_ylabel("P(measure a valid plan)")
    ax.set_ylim(-0.02, 1.05)
    ax.set_xticks(ks)
    ax.set_title(title or "Interference: probability rises, peaks, then falls")
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.15), ncol=3, fontsize=9, frameon=False)
    ax.grid(alpha=0.25)
    fig.tight_layout()
    if save_path:
        fig.savefig(save_path, dpi=150)
    return fig


# ---------------------------------------------------------------------------
# 3. Step-by-step amplitudes (the "why")
# ---------------------------------------------------------------------------
def amplitude_snapshots(oracle, rounds=None, n_decision=N_DECISION, n_qubits=N_QUBITS):
    """
    Amplitudes after each step:  start (H)  -> oracle -> diffuser -> oracle -> diffuser ...
    Returns a list of (label, {plan: real amplitude}).
    """
    good = marked_states(oracle, n_decision, n_qubits)
    if rounds is None:
        rounds = optimal_rounds(len(good), 2 ** n_decision)

    decision = list(range(n_decision))
    qc = QuantumCircuit(n_qubits)
    qc.h(decision)
    snaps = [("start: equal superposition", _real_amps(qc, n_decision, 0))]
    for k in range(1, rounds + 1):
        apply_oracle(qc, oracle)
        snaps.append((f"round {k}: after oracle (sign flip)", _real_amps(qc, n_decision, k - 1)))
        diffuser(qc, decision)
        snaps.append((f"round {k}: after diffuser (reflect about mean)", _real_amps(qc, n_decision, k)))
    return snaps, good


def _real_amps(qc, n_decision, n_diffusers):
    """Real amplitudes, sorted by plan, with the diffusers' global phase (-1 each) undone."""
    amps, _ = decision_amplitudes(qc, n_decision)
    sign = (-1) ** n_diffusers
    return {p: float(np.real(amps[p] * sign)) for p in sorted(amps)}


def plot_amplitude_bars(snaps, good, save_path=None):
    """Bar charts of the 16 amplitudes, valid plans highlighted, dashed line = mean."""
    import matplotlib.pyplot as plt

    n = len(snaps)
    fig, axes = plt.subplots(n, 1, figsize=(9, 1.9 * n + 0.6), sharex=True)
    axes = np.atleast_1d(axes)
    lim = max(abs(v) for _, a in snaps for v in a.values()) * 1.15
    for ax, (label, amps) in zip(axes, snaps):
        plans = list(amps)
        vals = [amps[p] for p in plans]
        colors = ["#2a9d6f" if p in good else "#9aa4b2" for p in plans]
        ax.bar(range(len(plans)), vals, color=colors)
        ax.axhline(0, color="black", lw=0.6)
        ax.axhline(np.mean(vals), ls="--", color="#d9822b", lw=1)
        ax.set_ylim(-lim, lim)
        ax.set_ylabel("amp.")
        ax.set_title(label, fontsize=10, loc="left")
        ax.grid(axis="y", alpha=0.25)
    axes[-1].set_xticks(range(len(plans)))
    axes[-1].set_xticklabels(plans, rotation=90, fontsize=8)
    axes[-1].set_xlabel("plan (A B C D)   green = valid   dashed = mean amplitude")
    fig.tight_layout()
    if save_path:
        fig.savefig(save_path, dpi=150)
    return fig


if __name__ == "__main__":
    import os
    from functools import partial

    try:
        from backend.oracle import oracle_hard_rules, oracle_rules_and_preference
        print("Using M1's oracle")
    except ImportError:
        from backend.dummy_oracle import oracle_hard_rules, oracle_rules_and_preference
        print("Using the DUMMY oracle (M1's oracle.py not found)")

    os.makedirs("results", exist_ok=True)
    for name, oracle in [("stage1", oracle_hard_rules), ("stage2", oracle_rules_and_preference)]:
        rows = interference_table(oracle)
        good = marked_states(oracle)
        print(f"\n=== {name}: valid plans {good} ===")
        print_table(rows)
        plot_curve(rows, len(good), 2 ** N_DECISION,
                   save_path=f"results/interference_curve_{name}.png",
                   title=f"{name.title()}: interference curve ({len(good)} of 16 plans valid)")
        snaps, good = amplitude_snapshots(oracle)
        plot_amplitude_bars(snaps, good, save_path=f"results/amplitude_steps_{name}.png")
    print("\nSaved plots in results/")
