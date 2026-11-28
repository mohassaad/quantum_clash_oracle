# Front end — GUC Clash Oracle in the browser

A Streamlit web page on top of `backend/`. You edit the timetable problem in the
browser; the page runs the real Qiskit oracle and Grover search and shows the result
as a weekly timetable. Nothing in `backend/` was changed.

## Run it

From the repository root:

```
pip install -r requirements.txt
streamlit run frontend/app.py
```

Then open **http://localhost:8501**. On Windows use `py -m pip ...` and `py -m streamlit run frontend/app.py`.
Others on the same network can open `http://<your-computer's-IP>:8501`.

Tests (no browser needed):

```
python -m pytest backend/tests frontend/tests -v
```

## What the page does

**Sidebar (inputs)**
- **Courses:** editable table (name, short name, lecturer, student group, room), 2–6 courses.
- **The two candidate slots:** which day/slot bit 0 and bit 1 mean (default Sun Slot 2 / Mon Slot 3).
- **Clash rules:** *auto-detect* (two courses clash if they share a lecturer, group or room;
  on the default data this gives exactly `MUST_DIFFER` from `rules.py`) or choose pairs by hand.
- **Preferences:** courses that should get the bit-0 slot (stage 2). Empty = stage 1, hard rules only.
- **Grover:** best number of rounds automatically, or set them yourself; number of shots.

**Tabs (outputs)**
1. **Timetable:** suggestions, the week grid (clashes outlined in red), a view per student
   group / lecturer / room, counts per plan, and a decoded table of every plan.
2. **How Grover found it:** interference curve, step-by-step amplitude bars, and the circuit,
   all for the problem in the sidebar (from `backend/interference.py`).
3. **Hardware & noise:** the saved results in `results/` (real IBM run, noise sweep, ledger).
   These are for the repo's own problem and never contact IBM.

## Files

| File | Job |
|---|---|
| `app.py` | The Streamlit page: layout, sidebar, tabs. Display code only. |
| `solver_api.py` | The only link to `backend/`: `solve()`, `build()`, `make_oracle()`, `suggest()`. |
| `timetable.py` | Pure Python: detects rules, places courses in the week, finds clashes, renders the grid HTML. |
| `sample_week.py` | Default data. The four courses come from `backend/rules.py`; the week grid, slot times and grey "fixed" classes are **sample data**. |
| `tests/test_frontend.py` | Tests for `solver_api` and `timetable`. |

## Limits and notes
- At most 6 courses and 16 qubits (courses + rules), so the simulation stays fast.
- With only two slots, an odd loop of clashes (A–B, B–C, C–A) has no solution; the page explains
  this and suggests which rule to drop.
- The grey fixed classes are not part of the oracle. If a candidate slot collides with one, the
  page warns you instead.
- All Qiskit work holds one lock (`solver_api.QISKIT_LOCK`): Qiskit crashed with a segmentation
  fault when two browser sessions built circuits at the same moment.
