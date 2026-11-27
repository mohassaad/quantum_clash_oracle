# Classical vs Grover cost

| case | n_valid | classical_checks | oracle_calls | theory_success |
|---|---|---|---|---|
| 7q_stage1 | 2 | 16 | 2 | 0.9453 |
| 7q_stage2 | 1 | 16 | 3 | 0.9613 |
| 5q_stage1 | 2 | 8 | 1 | 1.0 |
| 5q_stage2 | 1 | 8 | 2 | 0.9453 |

Real 4-course data (7q) and 5-qubit fallback. oracle_calls = grover.optimal_rounds; theory_success = sin^2((2k+1) theta).
