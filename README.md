# GUC Clash Oracle

Hybrid classical–quantum timetable solver (Classical Branch & Bound + Grover search in Qiskit)
for the QubitGUC Hackathon · IBM Qiskit Fall Fest 2026.

> Placeholder README. **M4 owns this file** and will replace it with the full one-page guide.

## Setup
```
pip install -r requirements.txt
python -m pytest backend/tests -v
```
On Windows, use `py -m pip ...` and `py -m pytest ...`.

## Status
| File | Owner | Status |
|---|---|---|
| `backend/rules.py`, `backend/oracle.py`, `tests/test_oracle.py` | M1 | ✅ done |
| `backend/grover.py`, `backend/interference.py`, `backend/tests/test_grover.py` | M2 | ✅ first version, 14 tests pass |
| `backend/noise.py`, `backend/ledger.py`, `backend/hardware.py` | M3 | to do |
| `backend/classical.py`, `notebooks/`, `results/`, `submission/` | M4 | to do |

`backend/dummy_oracle.py` is a temporary stand-in for M1's oracle (same function names).
Everything switches to `backend/oracle.py` automatically once it exists.
See `backend/README_M2.md` for the agreed qubit layout and bit order.

## Rules
- Only edit files you own.
- Never commit `.env` or an IBM key.
- Every number we claim comes from `results/`.
