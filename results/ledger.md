# Resource ledger

| circuit | qubits | depth | cx | total_gates | oracle_calls | classical_checks |
|---|---|---|---|---|---|---|
| 5q_stage1 | 5 | 32 | 15 | 54 | 1 | 8 |
| 5q_stage2 | 5 | 68 | 40 | 115 | 2 | 8 |
| 7q_stage1 | 7 | 100 | 64 | 160 | 2 | 16 |
| 7q_stage2 | 7 | 286 | 138 | 375 | 3 | 16 |

Transpiled to basis ['cx', 'rz', 'sx', 'x'], optimization_level=1, seed_transpiler=7, no backend. total_gates excludes measure.
