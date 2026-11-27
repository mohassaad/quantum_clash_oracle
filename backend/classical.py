"""
classical.py  (M3)  --  classical baseline and cost comparison
==============================================================
  * brute_force()      wrapper around rules.classical_valid_plans
  * cost_table()       classical checks vs Grover oracle calls (real 4-course data)
  * scaling_table()    SYNTHETIC rule chain, n = 3..7 courses, transpile only

Run:  python -m backend.classical
      -> results/cost_comparison.{csv,md}, results/scaling.{csv,md}
"""
import csv
import os
from functools import partial

from qiskit import transpile

from backend.grover import build_circuit, optimal_rounds, success_probability
from backend.oracle import oracle_hard_rules, oracle_rules_and_preference
from backend.rules import (FALLBACK_5Q, MUST_DIFFER, N_DECISION, PREFER_SLOT_0,
                           classical_valid_plans)

BASIS_GATES = ["cx", "rz", "sx", "x"]
OPT_LEVEL = 1
SEED = 7
SCALING_SIZES = range(3, 8)

COST_FIELDS = ["case", "n_valid", "classical_checks", "oracle_calls", "theory_success"]
SCALING_FIELDS = ["data", "courses", "rules", "qubits", "depth", "cx", "classical_checks"]


def brute_force(must_differ=MUST_DIFFER, n_decision=N_DECISION, prefer_0=()):
    """Return (valid_plans, checks). prefer_0=() means stage 1 (hard rules only)."""
    return classical_valid_plans(must_differ, prefer_0=prefer_0, n_decision=n_decision)


def cost_table():
    fb = FALLBACK_5Q
    cases = [
        ("7q_stage1", MUST_DIFFER, (), N_DECISION),
        ("7q_stage2", MUST_DIFFER, PREFER_SLOT_0, N_DECISION),
        ("5q_stage1", fb["must_differ"], (), fb["n_decision"]),
        ("5q_stage2", fb["must_differ"], fb["prefer_0"], fb["n_decision"]),
    ]
    rows = []
    for name, rules, prefs, n in cases:
        valid, checks = brute_force(rules, n, prefs)
        rounds = optimal_rounds(len(valid), 2 ** n)
        rows.append({
            "case": name,
            "n_valid": len(valid),
            "classical_checks": checks,
            "oracle_calls": rounds,
            "theory_success": round(success_probability(rounds, len(valid), 2 ** n), 4),
        })
    return rows


def scaling_table(sizes=SCALING_SIZES):
    """SYNTHETIC chain: course i clashes with course i+1 (n-1 rules), qubits = n + (n-1)."""
    rows = []
    for n in sizes:
        rules = [(i, i + 1) for i in range(n - 1)]
        n_qubits = n + len(rules)
        valid, checks = brute_force(rules, n)
        rounds = optimal_rounds(len(valid), 2 ** n)
        qc = build_circuit(partial(oracle_hard_rules, must_differ=rules, n_decision=n),
                           rounds, n_decision=n, n_qubits=n_qubits)
        tqc = transpile(qc, basis_gates=BASIS_GATES, optimization_level=OPT_LEVEL,
                        seed_transpiler=SEED)           # transpile only, never simulated
        rows.append({
            "data": "SYNTHETIC chain",
            "courses": n,
            "rules": len(rules),
            "qubits": tqc.num_qubits,
            "depth": tqc.depth(),
            "cx": tqc.count_ops().get("cx", 0),
            "classical_checks": checks,
        })
    return rows


def _write(rows, fields, stem, title, note, out_dir="results"):
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, stem + ".csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    lines = ["| " + " | ".join(fields) + " |", "|" + "---|" * len(fields)]
    lines += ["| " + " | ".join(str(r[k]) for k in fields) + " |" for r in rows]
    with open(os.path.join(out_dir, stem + ".md"), "w") as f:
        f.write(f"# {title}\n\n" + "\n".join(lines) + f"\n\n{note}\n")
    return "\n".join(lines)


def main():
    cost = cost_table()
    print(_write(cost, COST_FIELDS, "cost_comparison", "Classical vs Grover cost",
                 "Real 4-course data (7q) and 5-qubit fallback. oracle_calls = grover.optimal_rounds; "
                 "theory_success = sin^2((2k+1) theta)."))
    print()
    scaling = scaling_table()
    print(_write(scaling, SCALING_FIELDS, "scaling", "Scaling (SYNTHETIC rule chain)",
                 "SYNTHETIC data, not the real timetable: n courses, consecutive courses clash. "
                 f"Stage 1 circuit, transpiled only (basis {BASIS_GATES}, level {OPT_LEVEL}, "
                 f"seed {SEED}); no circuit above 13 qubits is simulated."))


if __name__ == "__main__":
    main()
