# M1 Sync Notes & Team Knowledge Guide Updates

M1 (`backend/rules.py`, `backend/oracle.py`, `backend/tests/test_oracle.py`, and `backend/README_M1.md`) is finalized and verified against the full test suite (`python -m pytest backend/tests -v`).

---

## 1. Action Items for M2, M3 & M4

### Summary of Finalized `backend/rules.py`
* **Synthetic GUC-Style Dataset:** All 4 bottleneck courses compete over **`0 = Sun Slot 2`** and **`1 = Mon Slot 3`**, with explicit `lecturer`, `group`, and `room` fields confirming every rule in `MUST_DIFFER` is a true physical clash and every non-rule pair shares zero resources.
* **Active Rules & Valid Bitstrings:**
  * `MUST_DIFFER = [(0, 1), (0, 2), (2, 3)]` -> Stage 1 valid plans: **`0110`** and **`1001`** ($M = 2$).
  * `PREFER_SLOT_0 = [0, 3]` (Soft Preferences / Tie-Breaker) -> Stage 2 optimal plan: **`0110`** ($M = 1$).
  * `FALLBACK_5Q` (`must_differ = [(0, 1), (0, 2)]`, `prefer_0 = [0]`) -> Stage 1: **`011`, `100`** ($M = 2$); Stage 2: **`011`** ($M = 1$).
* **Public Helpers in `backend/rules.py`:**
  * `classical_valid_plans(must_differ=MUST_DIFFER, prefer_0=PREFER_SLOT_0, n_decision=N_DECISION)` -> returns `(valid_plans, checks_evaluated)`.
  * `decode_plan(plan)` -> returns a dictionary with readable course-to-slot assignments, broken rules, and missed preferences.

### Per-Member Checklist
* **M2 (`grover.py`, `interference.py`, `test_grover.py`):**
  * Confirm `python -m pytest backend/tests -v` and `python -m backend.interference` use the real `backend/oracle.py` and share the updated Stage 1 / Stage 2 plots and metrics with M4.
  * Remove `backend/dummy_oracle.py` if still present.
* **M3 (`noise.py`, `ledger.py`, `hardware.py`):**
  * Ensure all noise sweep and transpiled resource ledger numbers in `results/` are generated from `backend.oracle` (`oracle_hard_rules` and `oracle_rules_and_preference`).
* **M4 (`classical.py`, `README.md`, `notebooks/`, Team Knowledge Guide):**
  * Align the 24-course dataset and bottleneck extractor in `classical.py` so the 4 bottleneck courses compete over **`Sun Slot 2`** and **`Mon Slot 3`**, and note that course names/rooms are illustrative GUC-style examples.
  * Import `classical_valid_plans()` and `decode_plan()` from `backend.rules` in the notebook for the classical benchmark comparison and final schedule table.
  * Update M1's status row in the root `README.md` to `✅ done`.
  * Apply the **Section 5** and **Section 6** updates below to `GUC_Clash_Oracle_Team_Knowledge_Guide.docx` (and replace the old `0101` bit-order example in Section 4 and old plots in Section 8).

---

## 2. Updated Section 5 for `GUC_Clash_Oracle_Team_Knowledge_Guide.docx`

### 5. The encoding: from 4 courses to 7 qubits

The quantum part solves a tightly coupled 4-course bottleneck (`A = Operating Systems`, `B = Database Systems`, `C = Computer Networks Lab`, `D = Embedded Systems Lab`; illustrative GUC-style names/rooms), where each course chooses between two candidate time slots: **`0 = Sun Slot 2`** and **`1 = Mon Slot 3`**. That gives $2^4 = 16$ possible micro-schedules. Only **2** of the 16 break no hard rule, and only **1** also meets both soft preferences.

**The rules (Stage 1 = hard clashes, Stage 2 = soft-preference tie-breaker):**

| Rule | Why | Qubits involved |
| :--- | :--- | :--- |
| `A ≠ B` | share a lecturer (`Lecturer A` teaches `OS` and `DB`) | `0, 1` |
| `A ≠ C` | share a student group (`CS-Group-1` takes `OS` and `NetLab`) | `0, 2` |
| `C ≠ D` | both need the only specialized lab `Lab B2.104` (`NetLab` and `EmbLab`) | `2, 3` |
| Stage 2: `A = 0` and `D = 0` | keep `OS` in recorded `Hall 1` (`A=0`) and keep `EmbLab` back-to-back after `Sun Slot 1` instead of a 1-slot gap after `Mon Slot 1` (`D=0`) | `0, 3` |

`"A ≠ B"` means `A` and `B` must not pick the same slot (`0, 0` both in `Sun Slot 2`, or `1, 1` both in `Mon Slot 3`).

**The 7 qubits:**
* **Qubits `0, 1, 2, 3`:** decision qubits = courses `A, B, C, D` (`0 = Sun Slot 2`, `1 = Mon Slot 3`)
* **Qubits `4, 5, 6`:** checker ancilla qubits, one per rule; used only inside the oracle, always returned to `0` at the end

The safe fallback (`FALLBACK_5Q`) uses the first 3 courses (`A, B, C`) and 2 rules (`A ≠ B`, `A ≠ C`) = 3 decision + 2 checkers = **5 qubits** (`011` and `100` valid in Stage 1; `011` best in Stage 2).

**All 16 plans (`✓` = rule obeyed):**

| Plan `ABCD` | `A ≠ B` | `A ≠ C` | `C ≠ D` | Stage 1 | Stage 2 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `0000` | ✗ | ✗ | ✗ | — | — |
| `0001` | ✗ | ✗ | ✓ | — | — |
| `0010` | ✗ | ✓ | ✓ | — | — |
| `0011` | ✗ | ✓ | ✗ | — | — |
| `0100` | ✓ | ✗ | ✗ | — | — |
| `0101` | ✓ | ✗ | ✓ | — | — |
| **`0110`** | **✓** | **✓** | **✓** | **valid** | **best** |
| `0111` | ✓ | ✓ | ✗ | — | — |
| `1000` | ✓ | ✓ | ✗ | — | — |
| **`1001`** | **✓** | **✓** | **✓** | **valid** | — |
| `1010` | ✓ | ✗ | ✓ | — | — |
| `1011` | ✓ | ✗ | ✗ | — | — |
| `1100` | ✗ | ✓ | ✗ | — | — |
| `1101` | ✗ | ✓ | ✓ | — | — |
| `1110` | ✗ | ✗ | ✓ | — | — |
| `1111` | ✗ | ✗ | ✗ | — | — |

Stage 1 has **$M = 2$** valid plans (`0110`, `1001`) out of $N = 16$, and Stage 2 has **$M = 1$** (`0110`).

---

## 3. Errata for Section 6 of `GUC_Clash_Oracle_Team_Knowledge_Guide.docx`

Update these two lines in **Section 6 ("How the oracle works inside")** so the gate wiring matches `backend/oracle.py`:
* **Step 1 (Compute the checkers):** Change `Rule B ≠ C: CNOT(1 → 5), CNOT(2 → 5)` to **`Rule A ≠ C: CNOT(0 → 5), CNOT(2 → 5)`**.
* **Stage 2 (preference):** Change `put an X gate on A and C` to **`put an X gate on A and D` (qubits `0` and `3`)**.