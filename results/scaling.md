# Scaling (SYNTHETIC rule chain)

| data | courses | rules | qubits | depth | cx | classical_checks |
|---|---|---|---|---|---|---|
| SYNTHETIC chain | 3 | 2 | 5 | 33 | 15 | 8 |
| SYNTHETIC chain | 4 | 3 | 7 | 104 | 64 | 16 |
| SYNTHETIC chain | 5 | 4 | 9 | 295 | 150 | 32 |
| SYNTHETIC chain | 6 | 5 | 11 | 634 | 272 | 64 |
| SYNTHETIC chain | 7 | 6 | 13 | 1254 | 528 | 128 |

SYNTHETIC data, not the real timetable: n courses, consecutive courses clash. Stage 1 circuit, transpiled only (basis ['cx', 'rz', 'sx', 'x'], level 1, seed 7); no circuit above 13 qubits is simulated.
