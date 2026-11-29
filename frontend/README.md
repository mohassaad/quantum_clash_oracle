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

On a laptop or desktop (900 px and wider) a sidebar on the left holds the logo and title, the three
tabs as large rows (selected row filled, a badge at the end of a row when something new is waiting),
and at the bottom the Light / Dark switch and a status line (*Simulator · IBM quantum available* or
*IBM not connected*). The button next to the logo collapses it to an icon rail and the choice is
remembered; with no choice it is expanded on screens 1366 px wide and up. The page header shows
Grover's answer (|0110⟩) with a one-line status.
On a phone the logo and title stay in the header and the tabs sit in a floating glass pill at the
bottom: click one, use the arrow keys, or drag the lens. Every tab leaves room at the bottom so
nothing is covered.

**Timetable** (fits on one screen on a laptop or desktop, no scrolling)
- **Course chips**: one per course (short name, colour edge, drag handle). Drag a chip by its
  handle to reorder, or onto a timetable cell: you are asked whether that cell becomes Slot A or
  Slot B (the two slots are shared by every course). No drag? Click a chip's name, then a cell.
- The pencil on a chip, or **+ Add course**, opens a drawer with the details: name, short name,
  doctor, student group, room, preference (*None*, *Slot A*, *Slot B*) and *Remove*. It closes with
  Esc or a click outside. Live suggestions and autofill work there.
- A row with *Our example* / *Custom timetable* and *Reset*, *Run on the simulator* and
  *Run on a real IBM quantum computer* (disabled with the reason in its tooltip when IBM is not set
  up or the circuit needs more than 5 qubits; asks first, then shows queued / running / done).
- **Plan switcher** (‹ › and a dropdown, valid plans first) with the clashes of the plan shown,
  and a *View* filter (everyone, one group, lecturer or room).
- **The grid**: compact rows (about 56 px with classes, thin when empty); one line per class
  (name and room); hover for details and clash reasons.

**Circuit**: what the oracle checks (one checker qubit per rule, plus the preferences) and the
full Grover circuit, redrawn after every change to a course, rule or preference. The drawing is an
SVG scaled to the panel width; *Maximize* opens it full screen with zoom (buttons, wheel, + and −),
pan by dragging (or arrow keys), *Fit* and *Minimize* (or Esc).

**Analysis**
- **Setup**: the two slots, the clash rules (click to switch off, or add your own), Grover settings
  (rounds, shots, *Run again*, the grey sample classes) and the suggestions you typed before.
- **Result**: status, what changed, the four numbers (success rate, valid plans, oracle calls,
  qubits) and notes.
- What Grover measured, how Grover found it (probability after each round), and the real quantum
  computer: your live job, if any, with the chip's counts next to the simulator's, and the saved
  results in `results/`.

After every run a short note appears under the tab bar, for example *Solved: 0110 · 96% on the simulator*.
When a run finishes or the circuit changes while you are on another tab, a small badge with a count
appears on that tab (Circuit for a new circuit, Analysis for new results); opening the tab clears it.
A new circuit also brings a note with an *Open* button that jumps to the Circuit tab.

### Light and dark

The page follows the system setting on first load and remembers your choice. Dark is the original
navy look; light is warm paper. Five elements keep the original style in both: the cyan title, the
animated atom logo, the multicolour answer digits, the round-by-round graph and the coloured circuit
(Qiskit's `iqp-dark` style in dark, its light `iqp` style in light; each is drawn and cached per theme).

The switch in the header is a qubit: light = |0⟩, dark = |1⟩. Click it or press Space/Enter, or drag
the thumb: while you drag it shows H and the page is half light, half dark; on release it collapses
to one side and the new theme opens as a circle from the thumb (View Transitions API; a plain fade
where that is missing; instant with reduced motion).

### Real quantum computer (optional)

*Run on a real IBM quantum computer* sits on the Timetable tab and in the Circuit tab header. It needs
`IBM_QUANTUM_TOKEN` and `IBM_QUANTUM_CRN` in the server's environment and `qiskit-ibm-runtime`
installed; without them the button is disabled and says why. The credentials are read only by
`backend/hardware.py`'s `read_credentials()` and are never sent to the browser, printed or saved.
To save the free 10-minute budget a run is limited to **5 qubits** (courses + active rules; the
button explains when a problem is bigger) and **1000 shots**. A one-line confirmation comes first;
then the job runs in the background and the page polls it: connecting → queued → running → done.
When it is done, the chip's counts appear next to the simulator's (success rate, chip name, time),
with a note and a badge on the Analysis tab.

### Background

Behind every tab a faint lattice of dots (qubits) is lit by two slow waves, one spreading in circles
and one crossing it; dots brighten where the crests meet (interference). It is one canvas
(`static/field.js`) under 8 % opacity, ~30 fps, devicePixelRatio capped at 2, never clickable, and it
pauses when the browser tab is hidden or the circuit viewer is open. With reduced motion it is a
single still frame.

### Speed

- Edits show at once: rules, valid plans and the classical timetable are computed in the browser;
  Grover's numbers fill in when they arrive (a faint skeleton until then).
- Solves are debounced (250 ms), stale requests are cancelled, and results are cached by a hash of
  the problem, in the browser and on the server, so going back to an earlier state is instant.
- The example is solved when the server starts and embedded in the page.
- Circuit drawings (Qiskit + matplotlib, about a second) run in a separate worker process, are
  cached per circuit, and the previous drawing stays (dimmed) until the new one is ready.
- The Circuit and Analysis tabs render when first opened and are prefetched after the first solve.

## Files

| File | Job |
|---|---|
| `app.py` | Flask app: serves the page and the JSON API |
| `service.py` | What the API does, as plain functions: checks input, solves, draws the circuit, reads `results/` |
| `solver_api.py` | The only link to `backend/`: `solve()`, `build()`, `make_oracle()`, `suggest()` |
| `drawing.py` | Circuit drawings in a background worker process, cached per circuit |
| `hardware_jobs.py` | Real IBM runs, asynchronous with polling; reuses `backend/hardware.py` |
| `timetable.py` | Rule detection, placing courses in the week, clash finding |
| `sample_week.py` | Default data. The four courses come from `backend/rules.py`; the week, slot times and the grey "other classes" are **sample data** |
| `templates/index.html`, `static/style.css`, `static/app.js` | The page: editorial layout (Newsreader, IBM Plex) in a light and a dark theme; the liquid-glass tab bar is the only glass |
| `templates/_logo.svg` | The animated logo: three electron orbits around a timetable grid. Inlined in the page header (follows the theme) and served as `/logo.svg` (also the browser-tab icon) |
| `tests/` | `test_frontend.py` (logic), `test_app.py` (API), `test_frontend_v2.py` (new features), `test_hardware_jobs.py` (real-hardware path with fake IBM objects) |

## API

| Route | Does |
|---|---|
| `GET /api/defaults` | The example problem, days, slots, limits, and the catalogue of known courses / doctors / groups / rooms for suggestions |
| `GET /logo.svg` | The logo |
| `POST /api/solve` | Rules, Grover result, clashes for every plan, circuit key (and the curve unless `"curve": false`) |
| `POST /api/curve` | Probability of a valid plan after each round (the page loads it lazily) |
| `POST /api/circuit` | PNG of the full Grover circuit (waits for the drawing) |
| `GET /api/circuit/<key>` | The same PNG by key; HTTP 202 while it is being drawn |
| `GET /api/results` | Saved `results/` files |
| `GET /api/hardware` | Whether real hardware is set up (never shows credentials) |
| `POST /api/hardware/run` | Submit the problem to a real IBM chip; returns at once |
| `GET /api/hardware/job/<id>` | Poll a hardware job |

Bad input gets HTTP 400 with a readable `error` message, which the page shows.

## Limits and notes
- At most 6 courses and 16 qubits (courses + active rules), so each solve stays well under a second.
- With only two slots, an odd loop of clashes (A–B, B–C, C–A) has no solution; the page says so
  and suggests which rule to drop.
- The grey classes are not part of the oracle. If a candidate slot collides with one, the page warns you.
- Preferring slot B uses the optional `prefer_1` argument of `oracle_rules_and_preference` and
  `classical_valid_plans` (empty by default, so every older call behaves exactly as before).
- All Qiskit work in the web process holds one lock (`solver_api.QISKIT_LOCK`): Qiskit's compiled core
  crashed with a segmentation fault when two requests built circuits at the same moment.
- `python -m frontend.app` uses Flask's built-in server, which is fine for a demo or a class.
