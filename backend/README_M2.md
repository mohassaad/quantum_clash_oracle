# M2 — Grover & interference

## Files
| File | What it is |
|---|---|
| `backend/grover.py` | Hadamards, diffuser, rounds, `build_circuit()`, `run()`, theory formulas |
| `backend/interference.py` | exact amplitudes, interference table, probability-vs-rounds curve, amplitude bar charts (the 40% proof) |
| `backend/tests/test_grover.py` | 14 tests: theory, diffuser, oracle, statevector = theory, sampling, bit order, 5-qubit fallback |
| `backend/tests/conftest.py` | lets `pytest` find `backend/` from any folder |
| `backend/dummy_oracle.py` | TEMPORARY stand-in for M1's `oracle.py`, same names. Stop using it when M1 pushes. |
| `backend/__init__.py` | empty, makes `backend` importable |

Everything switches to M1's `backend/oracle.py` automatically once it exists.

## Run (from the `guc-clash-oracle` folder)
```
pip install qiskit qiskit-aer matplotlib pytest
python -m pytest backend/tests -v      # tests
python -m backend.grover               # quick demo: counts + success rate
python -m backend.interference         # tables + saves 4 plots in results/
```

## Agreements to confirm with the team
**With M1 (oracle):**
- Decision qubits are `0..3` = A, B, C, D. Checkers start right after (`4, 5, 6`).
- The oracle function takes a circuit, **adds gates to it**, and returns nothing.
- The oracle must **uncompute** its checkers (return them to |0>). `test_checkers_return_to_zero` checks this.
- For custom rules, pass the oracle with `functools.partial(oracle_hard_rules, must_differ=...)`.

**With M3 (noise, ledger, hardware):**
- `build_circuit(oracle, rounds)` gives the measured circuit; use `barriers=False` (the default) for gate counts.
- `run(qc, shots, backend=noisy_sim)` accepts any backend, e.g. a noisy `AerSimulator`.

**Everyone, bit order:** counts from `run()` are in **course order**: `"0101"` means A=0, B=1, C=0, D=1. Qiskit's raw order is the reverse; `run()` already fixes it.

## Key numbers (statevector = theory exactly)
| Case | Valid plans | Best rounds | P(valid) at best | Random guess |
|---|---|---|---|---|
| Stage 1 (hard rules) | 0101, 1010 | 2 | 0.945 | 0.125 |
| Stage 2 (+ A, C prefer 0) | 0101 | 3 | 0.961 | 0.0625 |
| Fallback (3 courses, 5 qubits) | 010, 101 | 1 | 1.000 | 0.25 |

These come from the dummy oracle. Re-run `python -m backend.interference` after M1's oracle arrives and use **those** numbers (rule 4: no invented numbers).
