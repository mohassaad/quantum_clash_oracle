# M1 Reference — Problem Encoding & Quantum Oracle

Owned by **M1** (`backend/rules.py`, `backend/oracle.py`, `backend/tests/test_oracle.py`).  
*Note: Course names, lecturers, student groups, and rooms are synthetic GUC-style examples.*

## 1. Qubit Layout & Encoding (7 Qubits)
- **Qubits `0..3` (Decision):** 4 bottleneck courses competing over two shared slots (`0 = Sun Slot 2`, `1 = Mon Slot 3`). Bitstrings read left-to-right in course order (`q0 q1 q2 q3`).
  - `q0`: **Operating Systems** (`Lecturer A`, `CS-Group-1`, `Hall 1`) — `Sun Slot 2 (Hall 1, recorded)` vs `Mon Slot 3 (overflow room, no recording)`
  - `q1`: **Database Systems** (`Lecturer A`, `CS-Group-2`, `Hall 2`) — `Sun Slot 2` vs `Mon Slot 3`
  - `q2`: **Computer Networks Lab** (`Lecturer B`, `CS-Group-1`, `Lab B2.104`) — `Sun Slot 2` vs `Mon Slot 3`
  - `q3`: **Embedded Systems Lab** (`Lecturer C`, `CS-Group-3`, `Lab B2.104`) — `Sun Slot 2 (back-to-back after Sun Slot 1)` vs `Mon Slot 3 (1-slot gap after Mon Slot 1)`
- **Qubits `4..6` (Checker Ancillas):** One ancilla per hard rule in `MUST_DIFFER`, always uncomputed back to `|0>` at the end of the oracle.
- **Fallback (`FALLBACK_5Q`):** First 3 courses (`OS`, `DB`, `NetLab`) + 2 rules `[(0, 1), (0, 2)]` = 5 qubits (`3` decision + `2` checkers).
  - Stage 1 valid plans ($M = 2$): `011` and `100`
  - Stage 2 optimal plan ($M = 1$, `prefer_0 = [0]`): `011`

## 2. Rules & Valid Plans
- **Hard Rules (`MUST_DIFFER`):**
  - `(0, 1)` — Shared lecturer (`Lecturer A`: `OS != DB`)
  - `(0, 2)` — Shared student group (`CS-Group-1`: `OS != NetLab`)
  - `(2, 3)` — Shared specialized lab (`Lab B2.104`: `NetLab != EmbLab`)
  - *(All other course pairs share zero lecturers, groups, or rooms.)*
  - **Stage 1 Valid Plans (`M = 2`):** `0110` and `1001`
- **Soft Preferences / Tie-Breaker (`PREFER_SLOT_0 = [0, 3]`):**
  - `q0 = 0`: Keeps Operating Systems in `Hall 1` (recorded) on `Sun Slot 2` instead of an unequipped overflow room on `Mon Slot 3`
  - `q3 = 0`: Keeps Embedded Systems Lab back-to-back after `Sun Slot 1` instead of leaving a 1-slot gap after `Mon Slot 1`
  - **Stage 2 Optimal Plan (`M = 1`):** `0110`

## 3. Public Helpers & Oracle Functions
- `backend/rules.py`:
  - `COURSES`, `MUST_DIFFER`, `RULE_REASONS`, `PREFER_SLOT_0`, `PREFERENCE_REASONS`, `FALLBACK_5Q`, `N_DECISION`, `N_CHECKERS`, `N_QUBITS`
  - `classical_valid_plans(must_differ=MUST_DIFFER, prefer_0=PREFER_SLOT_0, n_decision=N_DECISION)` — brute-force baseline returning `(valid_plans, checks_evaluated)`
  - `decode_plan(plan)` — translates a bitstring like `'0110'` into human-readable course slots, broken rules, and missed preferences
- `backend/oracle.py`:
  - `oracle_hard_rules(qc, must_differ=MUST_DIFFER, n_decision=N_DECISION, barriers=False)`
  - `oracle_rules_and_preference(qc, must_differ=MUST_DIFFER, prefer_0=PREFER_SLOT_0, n_decision=N_DECISION, barriers=False)`

## 4. Commands & Live Judge Tweak
- Run full backend test suite: `python -m pytest backend/tests -v`
- Print circuit diagrams & decoded plans: `python -m backend.oracle`
- **Live judge tweak:** Edit `MUST_DIFFER` or `PREFER_SLOT_0` in `backend/rules.py`—`oracle.py`, `classical_valid_plans()`, `decode_plan()`, and `pytest` update automatically.