"""
ledger.py  (M3)  --  resource ledger
====================================
Transpiles the four project circuits to the basis {cx, rz, sx, x} (no backend,
optimization_level=1, seed_transpiler=7) and records their size.

Run:  python -m backend.ledger     -> results/ledger.csv, results/ledger.md
"""
import csv
import os
from functools import partial

from qiskit import transpile

from backend.grover import build_circuit, optimal_rounds
from backend.oracle import oracle_hard_rules, oracle_rules_and_preference
from backend.rules import (FALLBACK_5Q, MUST_DIFFER, N_DECISION, N_QUBITS,
                           PREFER_SLOT_0, classical_valid_plans)

BASIS_GATES = ["cx", "rz", "sx", "x"]
OPT_LEVEL = 1
SEED = 7
FIELDS = ["circuit", "qubits", "depth", "cx", "total_gates", "oracle_calls", "classical_checks"]


def ledger_row(name, qc, rounds, n_checks):
    """Transpile qc (no backend) and return its resource numbers as a dict."""
    tqc = transpile(qc, basis_gates=BASIS_GATES, optimization_level=OPT_LEVEL,
                    seed_transpiler=SEED)
    ops = tqc.count_ops()
    return {
        "circuit": name,
        "qubits": tqc.num_qubits,
        "depth": tqc.depth(),
        "cx": ops.get("cx", 0),
        "total_gates": sum(n for g, n in ops.items() if g != "measure"),
        "oracle_calls": rounds,
        "classical_checks": n_checks,
    }


def _case(name, oracle, must_differ, prefer_0, n_decision, n_qubits):
    valid, checks = classical_valid_plans(must_differ, prefer_0=prefer_0, n_decision=n_decision)
    rounds = optimal_rounds(len(valid), 2 ** n_decision)
    qc = build_circuit(oracle, rounds, n_decision=n_decision, n_qubits=n_qubits)
    return ledger_row(name, qc, rounds, checks)


def build_rows():
    fb = FALLBACK_5Q
    fb_kw = dict(must_differ=fb["must_differ"], n_decision=fb["n_decision"])
    return [
        _case("5q_stage1", partial(oracle_hard_rules, **fb_kw),
              fb["must_differ"], (), fb["n_decision"], fb["n_qubits"]),
        _case("5q_stage2",
              partial(oracle_rules_and_preference, prefer_0=fb["prefer_0"], **fb_kw),
              fb["must_differ"], fb["prefer_0"], fb["n_decision"], fb["n_qubits"]),
        _case("7q_stage1", oracle_hard_rules,
              MUST_DIFFER, (), N_DECISION, N_QUBITS),
        _case("7q_stage2", oracle_rules_and_preference,
              MUST_DIFFER, PREFER_SLOT_0, N_DECISION, N_QUBITS),
    ]


def write_outputs(rows, out_dir="results"):
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "ledger.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    lines = ["| " + " | ".join(FIELDS) + " |", "|" + "---|" * len(FIELDS)]
    lines += ["| " + " | ".join(str(r[k]) for k in FIELDS) + " |" for r in rows]
    note = (f"\nTranspiled to basis {BASIS_GATES}, optimization_level={OPT_LEVEL}, "
            f"seed_transpiler={SEED}, no backend. total_gates excludes measure.\n")
    with open(os.path.join(out_dir, "ledger.md"), "w") as f:
        f.write("# Resource ledger\n\n" + "\n".join(lines) + "\n" + note)


def main():
    rows = build_rows()
    write_outputs(rows)
    for line in open("results/ledger.md"):
        print(line, end="")


if __name__ == "__main__":
    main()
