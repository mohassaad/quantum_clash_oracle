# M1 Sync Notes & Team Guide Update (Section 5)

M1 (`backend/rules.py`, `backend/oracle.py`, `backend/tests/test_oracle.py`, and `backend/README_M1.md`) is complete and all unit tests pass.

---

## 1. Action Items for M2, M3 & M4

### Summary of Changes in `backend/rules.py`
* **Physical Time-Slot Alignment:** All 4 bottleneck courses now compete over the exact same two candidate slots (**`0 = Sun Slot 2`**, **`1 = Mon Slot 3`**) so every `(a, b)` rule in `MUST_DIFFER` represents a real simultaneous clash (`(0, 0)` in Sun Slot 2 and `(1, 1)` in Mon Slot 3).
* **Active Rules & Valid Bitstrings:**
  * `MUST_DIFFER = [(0, 1), (0, 2), (2, 3)]` -> Stage 1 valid plans: **`0110`** and **`1001`** ($M = 2$).
  * `PREFER_SLOT_0 = [0, 3]` -> Stage 2 optimal plan: **`0110`** ($M = 1$).
* **New Public Helpers in `backend/rules.py`:**
  * `classical_valid_plans(must_differ=MUST_DIFFER, prefer_0=PREFER_SLOT_0)` -> returns `(valid_plans, checks_evaluated)`.
  * `decode_plan(plan)` -> returns a dictionary with readable course-to-slot assignments, broken rules, and missed preferences.

### Per-Member Checklist
* **M3 (`noise.py`, `ledger.py`, `hardware.py`):**
  * Run the noise sweep and transpiled resource ledger (`cx`, `rz`, `sx`, `x`) using the real `oracle_hard_rules` and `oracle_rules_and_preference` from `backend.oracle` (not `dummy_oracle.py`) and save outputs to `results/`.
* **M4 (`classical.py`, `README.md`, `notebooks/`, Team Guide):**
  * Align the 24-course dataset and Branch & Bound bottleneck extractor in `classical.py` so the 4 extracted bottleneck courses (`CSEN601`–`CSEN604`) compete over **`Sun Slot 2`** and **`Mon Slot 3`**.
  * Import `classical_valid_plans()` and `decode_plan()` from `backend.rules` in the notebook for the classical comparison and final decoded schedule display.
  * Update M1's status row in the root `README.md` to `✅ done`.
  * Replace **Section 5** of `GUC_Clash_Oracle_Team_Knowledge_Guide.docx` with the updated version below so all team members and notebook markdown cells quote **`0110`** and **`1001`** (instead of `0101` / `1010`).

---

## 2. Updated Section 5 for `GUC_Clash_Oracle_Team_Knowledge_Guide.docx`

### 5. The encoding: from 4 courses to 7 qubits

The quantum part solves a tightly coupled 4-course bottleneck (`A = Operating Systems`, `B = Database Systems`, `C = Computer Networks Lab`, `D = Embedded Systems Lab`), where each course chooses between two candidate time slots: **`0 = Sun Slot 2`** and **`1 = Mon Slot 3`**. That gives $2^4 = 16$ possible micro-schedules. Only **2** of the 16 break no hard rule, and only **1** also meets both soft preferences.

**The rules (Stage 1 = hard, Stage 2 = adds preferences):**

| Rule | Why | Qubits involved |
| :--- | :--- | :--- |
| `A ≠ B` | share a lecturer (`OS` vs `DB`) | `0, 1` |
| `A ≠ C` | share a student group (`OS` vs `NetLab`) | `0, 2` |
| `C ≠ D` | both need the only specialized lab `B2.104` (`NetLab` vs `EmbLab`) | `2, 3` |
| Stage 2: `A = 0` and `D = 0` | avoid extra Monday commute day (`A=0`) and 2-slot dead gap (`D=0`) | `0, 3` |

`"A ≠ B"` means `A` and `B` must not pick the same slot (`0, 0` both in `Sun Slot 2`, or `1, 1` both in `Mon Slot 3`).

**The 7 qubits:**
* **Qubits `0, 1, 2, 3`:** decision qubits = courses `A, B, C, D` (`0 = Sun Slot 2`, `1 = Mon Slot 3`)
* **Qubits `4, 5, 6`:** checker ancilla qubits, one per rule; used only inside the oracle, always returned to `0` at the end

The safe fallback (`FALLBACK_5Q`) is 3 courses and 2 rules = 3 decision + 2 checkers = **5 qubits** (`010` and `101` valid in Stage 1; `010` best in Stage 2).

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