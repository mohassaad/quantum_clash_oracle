# M1 Reference — Problem Encoding & Quantum Oracle

Owned by **M1** (`backend/rules.py`, `backend/oracle.py`, `backend/tests/test_oracle.py`).

## 1. Qubit Layout & Encoding (7 Qubits)
- **Qubits `0..3` (Decision):** 4 bottleneck courses competing over two shared slots (`0 = Sun Slot 2`, `1 = Mon Slot 3`). Bitstrings read left-to-right in course order (`q0 q1 q2 q3`).
  - `q0`: **Operating Systems** — `Sun Slot 2 (compact day)` vs `Mon Slot 3 (extra commute day)`
  - `q1`: **Database Systems** — `Sun Slot 2` vs `Mon Slot 3`
  - `q2`: **Computer Networks Lab** — `Sun Slot 2 (Lab B2.104)` vs `Mon Slot 3 (Lab B2.104)`
  - `q3`: **Embedded Systems Lab** — `Sun Slot 2 (back-to-back)` vs `Mon Slot 3 (2-slot dead gap)`
- **Qubits `4..6` (Checker Ancillas):** One ancilla per hard rule in `MUST_DIFFER`, always uncomputed back to `|0>` at the end of the oracle.
- **Fallback (`FALLBACK_5Q`):** 3 courses + 2 rules = 5 qubits (`3` decision + `2` checkers).

## 2. Rules & Valid Plans
- **Hard Rules (`MUST_DIFFER`):**
  - `(0, 1)` — Shared lecturer (`OS != DB`)
  - `(0, 2)` — Shared student group (`OS != NetLab`)
  - `(2, 3)` — Shared specialized lab `B2.104` (`NetLab != EmbLab`)
  - **Stage 1 Valid Plans (`M = 2`):** `0110` and `1001`
- **Soft Preferences (`PREFER_SLOT_0 = [0, 3]`):**
  - `q0 = 0` (avoids an isolated Monday commute day) and `q3 = 0` (avoids a 2-slot dead gap before the lab)
  - **Stage 2 Optimal Plan (`M = 1`):** `0110`

## 3. Public Helpers & Oracle Functions
- `backend/rules.py`:
  - `COURSES`, `MUST_DIFFER`, `PREFER_SLOT_0`, `FALLBACK_5Q`, `N_DECISION`, `N_CHECKERS`, `N_QUBITS`
  - `classical_valid_plans(must_differ=MUST_DIFFER, prefer_0=PREFER_SLOT_0)` — brute-force baseline returning `(valid_plans, checks_evaluated)`
  - `decode_plan(plan)` — translates a bitstring like `'0110'` into human-readable course slots and rule status
- `backend/oracle.py`:
  - `oracle_hard_rules(qc, must_differ=MUST_DIFFER, n_decision=N_DECISION, barriers=False)`
  - `oracle_rules_and_preference(qc, must_differ=MUST_DIFFER, prefer_0=PREFER_SLOT_0, n_decision=N_DECISION, barriers=False)`

## 4. Commands & Live Judge Tweak
- Run M1 unit tests: `python -m pytest backend/tests/test_oracle.py -v`
- Print circuit diagrams & decoded plans: `python -m backend.oracle`
- **Live judge tweak:** Edit `MUST_DIFFER` or `PREFER_SLOT_0` in `backend/rules.py`—`oracle.py`, `classical_valid_plans()`, `decode_plan()`, and `pytest` update automatically.