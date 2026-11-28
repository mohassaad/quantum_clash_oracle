# Front end — Timetable Clash Oracle in the browser

A Flask web app on top of `backend/`. You describe the courses in the browser; the server
runs the real Qiskit oracle and Grover search (simulator) and the page shows the result as
a weekly timetable. Nothing in `backend/` was changed.

## Run it

From the repository root:

```
pip install -r requirements.txt
python -m frontend.app
```

Then open **http://127.0.0.1:8000**. On Windows use `py -m pip ...` and `py -m frontend.app`.

- Other port: `PORT=5050 python -m frontend.app` (Windows PowerShell: `$env:PORT=5050; py -m frontend.app`)
- Let others on your network open it: `HOST=0.0.0.0 python -m frontend.app`, then they use `http://<your-IP>:8000`

Tests (no browser needed):

```
python -m pytest backend/tests frontend/tests -v
```

## Using the page

**The problem (left)**
1. **Courses to place:** one card per course (name, short name, doctor, student group, room).
   Tick *Prefers slot A* for a soft preference (stage 2). 2–6 courses.
   - **Live suggestions while typing:** a dropdown that updates on every keystroke. It matches anywhere
     in a name or by initials (`os` → Operating Systems), highlights the match, and works with ↑ ↓ Enter Esc.
     It offers what's already in the project, what you typed in the other cards, and anything typed
     before (remembered in your browser only, marked *yours*; *Forget what I typed* clears it).
     For a doctor, group or room it warns when picking it would make two courses clash.
   - **Autofill:** choose or type a known course name and its doctor, group and room are filled in, with an *Undo* link.
2. **The two slots to choose from:** what bit 0 (slot A) and bit 1 (slot B) mean.
3. **Clash rules:** found automatically: two courses clash if they share a lecturer, group or
   room. Click a rule to switch it off or on, or add your own with the two dropdowns.
4. **Grover settings:** best number of rounds or your own, number of shots, *Run again* for new samples.

**The result (right)** updates about a quarter of a second after every edit:
- the status line says when the result is up to date;
- **What changed** lists exactly which numbers moved after your last edit, or says the result
  is the same and why (for example, switching off a rule that the preferences already make redundant);
- the four numbers: success rate vs theory, valid plans, oracle calls vs brute-force checks, qubits;
- notes and suggestions (impossible rule loops, conflicting preferences, too many rounds, …);
- the **timetable**: Grover's answer placed in the week, clashes outlined in red; *Compare* shows
  other plans, *Whose week* filters by student group, lecturer or room;
- **What Grover measured:** shots per plan, valid plans in green.

Below that: the interference curve and the circuit for your problem, then the saved
results in `results/` (real IBM run, noise sweep, circuit sizes). Those are for the project's
own problem and never contact IBM.

## Files

| File | Job |
|---|---|
| `app.py` | Flask app: serves the page and the JSON API |
| `service.py` | What the API does, as plain functions: checks input, solves, draws the circuit, reads `results/` |
| `solver_api.py` | The only link to `backend/`: `solve()`, `build()`, `make_oracle()`, `suggest()` |
| `timetable.py` | Rule detection, placing courses in the week, clash finding |
| `sample_week.py` | Default data. The four courses come from `backend/rules.py`; the week, slot times and the grey "other classes" are **sample data** |
| `templates/index.html`, `static/style.css`, `static/app.js` | The page (dark "quantum console" look: single colours with glow, no colour gradients) |
| `templates/_logo.svg` | The logo: three electron orbits around a timetable grid. Inlined in the page header and served as `/logo.svg` (also the browser-tab icon) |
| `tests/` | `test_frontend.py` (logic), `test_app.py` (API) |

## API

| Route | Does |
|---|---|
| `GET /api/defaults` | The example problem, days, slots, limits, and the catalogue of known courses / doctors / groups / rooms for suggestions |
| `GET /logo.svg` | The logo |
| `POST /api/solve` | Rules, Grover result, clashes for every plan, interference curve |
| `POST /api/circuit` | PNG of one Grover round |
| `GET /api/results` | Saved `results/` files |

Bad input gets HTTP 400 with a readable `error` message, which the page shows.

## Limits and notes
- At most 6 courses and 16 qubits (courses + active rules), so each solve stays well under a second.
- With only two slots, an odd loop of clashes (A–B, B–C, C–A) has no solution; the page says so
  and suggests which rule to drop.
- The grey classes are not part of the oracle. If a candidate slot collides with one, the page warns you.
- All Qiskit and matplotlib work holds one lock (`solver_api.QISKIT_LOCK`): Qiskit's compiled core
  crashed with a segmentation fault when two requests built circuits at the same moment.
- `python -m frontend.app` uses Flask's built-in server, which is fine for a demo or a class.
