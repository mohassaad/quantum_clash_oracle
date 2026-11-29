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

The page is one continuous scroll in three sections: **Timetable** (exactly one screen with the
header), then **Circuit**, then **Analysis**. The section you are reading is marked in the navigation
and in the address bar (`#timetable`, `#circuit`, `#analysis`, updated in place, so scrolling adds
no Back-button entries). Clicking a section scrolls to it smoothly (instantly with reduced motion),
with the section's top at the top of the screen; the arrow keys move between the items and Enter
goes there; opening the page with a hash (a shared link) lands on that section.

On a laptop or desktop (900 px and wider) a sidebar on the left holds the animated atom logo (64 px;
44 px in the rail) and title, the three sections as large rows (the current one in bold with a filled
accent icon, the others regular with a dimmer icon; a badge at the end of a row when something new
is waiting), and at the bottom the Light / Dark switch and the *Background* switch. The sidebar is a
slightly different shade from the page, with no dividing line. **Minimize sidebar** at the bottom
(or the `[` key) shrinks it to an icon rail; **Maximize sidebar** brings it back. The choice is
remembered; with no choice it is expanded on screens 1366 px wide and up. The page header shows
Grover's answer (|0110⟩) with a one-line status.
On a phone the logo and title stay in the header and the sections sit in a floating glass pill at
the bottom: the lens follows the section in view; tap one or drag the lens to go there. The page
leaves room at the bottom so nothing is covered.

**Timetable**: the problem and its answer on one screen (no scrolling inside it at 1366x768 and up)
- **Course chips**: one per course (short name, colour edge, drag handle). Drag a chip by its
  handle to reorder, or onto a timetable cell: you are asked whether that cell becomes Slot A or
  Slot B (the two slots are shared by every course). No drag? Click a chip's name, then a cell.
- The pencil on a chip, or **+ Add course**, opens a drawer with the details: name, short name,
  doctor, student group, room, preference (*None*, *Slot A*, *Slot B*) and *Remove*. It closes with
  Esc or a click outside. Live suggestions and autofill work there (how many are known, and
  *Forget what I typed*, are in the Analysis section). The chips' tooltip explains dragging.
- A row with *Our example* / *Custom timetable* and *Reset*, **Setup**, and the two run buttons:
  **Run on simulator** (primary; enabled whenever the setup can run) and **Run on IBM quantum
  computer** (enabled for any setup the app allows, up to 6 courses; when the server has no IBM
  credentials it is disabled with the short hint *IBM credentials not set*; asks first, then shows
  queued / running / done). **Runs are manual**: adding,
  editing, removing, dragging or reordering a course, and changing rules, slots, preferences or
  settings never starts one. The last result stays on screen, faded, with an *Edited, press Run* tag
  on the answer and above the timetable until the next run finishes (undoing the edits clears it).
  While a run is out, the button pressed shows a small spinner, both buttons wait, and a *Running*
  overlay covers the page (shown at once, hidden from the run's own promise when it finishes or
  fails; for IBM it stays until the job is done or has failed; a still word with reduced motion).
  **Stop** under the animation (or Esc) ends the wait at once: the overlay goes, both buttons come
  back, the previous result stays (still marked as edited) and a note says *Run stopped*. The
  simulator request is aborted and an answer that still arrives is ignored (never cached or shown;
  each run has its own id). For IBM, Stop asks the server to cancel the job: once IBM has it, the
  Qiskit job's `cancel()` is called and the note says whether IBM accepted; if there is no IBM job id
  yet, the job is not sent (or is cancelled as soon as it is) and the note says *Stopped. The IBM job
  may still finish.* The page runs
  the simulator once by itself, on the first load, when the example is not already embedded.
- Above the grid: *New shots* (run the simulator again with new random shots) and *Replay* (play
  Grover's rounds on the timetable again).
- **Sections (Custom timetable only)**: in a course's drawer, a *Sections* list gives the course its
  own 2 to 4 sections, each a day and a slot (the first two start as the current Slot A and B, and
  follow them while unchanged); *+ Add section* / *Remove*, and the preference picks one of them
  (A to D). Each course then uses ceil(log2 K) qubits (K = its sections), the oracle
  (`backend/multislot.py`) marks plans whose chosen sections never put two clashing courses at the
  same day and slot, rejects the unused code of a 3-section course, and checks the preferences; the
  plan is the courses' codes side by side, shown as section letters ("CBA"). Results, the timetable,
  the plan switcher, Replay, the Circuit section and Analysis all follow. The 16-qubit cap holds:
  over it, *Run on simulator* waits and says how many qubits the sections and checkers need. *Our
  example* never has sections (2 slots per course, exactly as before), and switching to it or
  pressing *Reset* brings back the 2-slot setup. A custom setup whose courses all keep the two
  global slots is solved exactly like before.
- **Plan switcher** (‹ › and a dropdown, valid plans first: "0110 · valid", "0000 · 3 clashes"),
  the position as "1/16" with a small ✓ or ✕ (the clashes in its tooltip), *How to read* (a tooltip
  explaining the threads and bars) and a *View* filter (everyone, one group, lecturer or room).
- A **guide** above the grid when there is nothing to search (no rule and no preference, as when a
  custom timetable starts) or no valid plan, with buttons to edit a course or open the clash rules.
- **The grid**: the two candidate slots are lit as stages (**Slot A |0⟩**, **Slot B |1⟩**, with their
  day and row highlighted). Each course is a compact tile in the style of an iOS Shortcuts tile: a
  solid fill in the course's colour (cyan, orange, green, yellow, purple, pink; a touch deeper in the
  light theme) with a very soft lighter spot toward the top, 14 px corners and a soft shadow. It shows
  a small lab or lecture glyph and the name in bold, the room (the doctor and more on hover), the
  qubit value with a bar for the share of Grover's shots that put it in that slot, and a round **...**
  button that opens the course's drawer (like the pencil on its chip). Text is white, dark on yellow,
  at 4.5:1 or more in both themes (`frontend/tests/test_tile_colours.py` checks it). A course in a
  clash turns red, with a warning sign and *Clash* before its room. **Clash rules are drawn as threads** between the
  tiles: dashed when the two courses are kept apart, red loops when they clash (try plan 0000).
  Hover or focus a course and its threads light up with their reasons while the rest fades.
- **Grover, played on the timetable** (on first load, when the answer changes, after *New shots*, and
  with **Replay**; about 2.5 s; any edit stops it; nothing moves with reduced motion):
  1. *Superposition*: every course also appears, as a slim translucent dashed copy, in its other slot.
  2. *Rounds*: the stages pulse once per Grover round and a caption counts them ("Round 2 of 3 ·
     90.8% on valid plans", the real chance after each round); the courses in the answer's slots
     brighten and the dashed copies fade.
  3. *Measurement*: the copies shrink away, the courses settle and their shot bars fill.
- **Threads react**: switching a rule on draws its thread from one course to the other; switching it
  off makes the thread snap and fall away. Choosing another plan slides every course to its new cell.
  Tags on the threads sit on their own line, in the colour of the course at the other end.
- **Setup** opens in the side drawer (the same one as a course's details) from the *Setup* button:
  the two slots (and the grey sample classes), the clash rules (click to switch off or on, or add
  your own) and the Grover settings (best or chosen rounds, shots). Esc or a click outside closes it.

**Circuit**
- One line on what the circuit is, then five numbers for this problem: qubits, gates as drawn,
  gates and depth after compiling to {cx, rz, sx, x} (the same settings as `backend/ledger.py`, so
  the example matches `results/ledger.md`), CNOTs, and a *Real chip* tile (the IBM button can send any setup).
- The parts in order as a bar: Start, Oracle × rounds, Diffuser × rounds, Measure, each with its
  gate count and what it does, sized by its share of the gates.
- The drawing, redrawn after every change: **One round** (default; readable at full width) or
  **Full circuit** (at a readable height, scroll sideways). *Maximize* opens it full screen with zoom
  (buttons, wheel, + and −), pan by dragging (or arrow keys), *Fit* and *Minimize* (or Esc).
- **Qubit map**: what every wire stands for (course qubits with their slots and preferences, then
  one checker qubit per clash rule; click a rule to switch it), and what each round does.

**Analysis**
- **Result**: status, what changed, the four numbers (success rate, valid plans, oracle calls,
  qubits), notes, and the suggestions you typed before (*Forget what I typed*).
- What Grover measured, how Grover found it (probability after each round), and the real quantum
  computer: your live job, if any, with the chip's counts next to the simulator's, and the saved
  results in `results/`.

After every run a short note appears, for example *Solved: 0110 · 96% on the simulator*.
When a run finishes or the circuit changes while another section is in view, a small badge with a
count appears on that section's item (Circuit for a new circuit, Analysis for new results); it clears
once the section has been in view for about a second. A new circuit also brings a note with an
*Open* button that scrolls to the Circuit section.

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

*Run on IBM quantum computer* sits in the Timetable section and in the Circuit header. It needs
`IBM_QUANTUM_TOKEN` and `IBM_QUANTUM_CRN` in the server's environment and `qiskit-ibm-runtime`
installed. Without the credentials the button is disabled with the hint *IBM credentials not set*;
without the package its tooltip says so. The credentials are read only by
`backend/hardware.py`'s `read_credentials()` and are never sent to the browser, printed or saved.
To save the free 10-minute budget a run is limited to **1000 shots** (any setup the app allows
can be sent), and only **one job runs at a time**: a second request while one is connecting, queued or running is refused with a clear message (this
matters if you share the app on a network with `HOST=0.0.0.0`). Finished jobs beyond the last 20
are forgotten. A one-line confirmation comes first. If the setup was edited since the
last run, the simulator runs first, so the chip's counts are compared with the simulator's for the
same setup; then the job runs in the background and the page polls it: connecting → queued → running → done.
When it is done, the chip's counts appear next to the simulator's (success rate, chip name, time),
with a note and a badge on the Analysis item. While a job runs, its state (queued, running, done)
shows on the button itself and in the note; the button's tooltip explains when it is disabled.

### Background

Behind the page, electricity flows through a faint circuit board: thin right-angle traces with
small junction dots and the odd tiny gate square (about 14 % opacity in dark, 10 % in light, fading
toward the edges and sparse behind the main content), and 12 to 20 small light pulses travelling
along them with short soft tails, turning corners and sometimes splitting at junctions (cyan and
green in dark, dark greens in light). While *Replay*, *New shots* or a real IBM job runs, the pulses
speed up and flow toward Grover's answer, then calm down.
The board is drawn once (`static/field.js`, two canvases: a static board and a pulse layer); the
glow is a pre-rendered sprite, with no blur. ~30 fps, devicePixelRatio capped at 2, never clickable;
it pauses when the browser tab is hidden or the circuit viewer is open, and shows the traces only
(no motion) with reduced motion. A *Background* switch in the sidebar footer (under the theme
switch) turns it off or on; the choice is remembered in your browser.

### Speed

- Edits show at once in the setup (chips, rules and the oracle panel are computed in the browser);
  the result only changes on a run.
- Results are cached by a hash of the problem, in the browser and on the server, so running a
  problem seen before is instant.
- The example is solved when the server starts and embedded in the page.
- Circuit drawings (Qiskit + matplotlib, about a second) run in a separate worker process, are
  cached per circuit, and the previous drawing stays (dimmed) until the new one is ready.
- The circuit and the Analysis charts are drawn only when their section comes near the screen (an
  IntersectionObserver with a one-screen margin), are prefetched after the first solve, and stay
  cached, so scrolling back is instant. The section in view is tracked with an IntersectionObserver
  too, never by polling the scroll position.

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
| `templates/index.html`, `static/style.css` | The page: editorial layout (Newsreader, IBM Plex) in a light and a dark theme; the liquid-glass phone pill is the only glass |
| `static/js/01-core.js` … `07-events.js` | The page logic, split by job and loaded in order as deferred classic scripts that share one scope: 01 state and live suggestions, 02 helpers and solving, 03 course chips and drawer, 04 result, timetable and charts, 05 Circuit section, viewer and real-hardware runs, 06 theme, sidebar and one-page navigation (scroll-spy, hash, phone pill), 07 event wiring and start-up |
| `static/field.js` | The animated background (electricity flowing through a faint circuit board), loaded after the page logic |
| `templates/_logo.svg` | The animated logo: three electron orbits around a timetable grid. Inlined in the page header (follows the theme) and served as `/logo.svg` (also the browser-tab icon) |
| `tests/` | `test_frontend.py` (logic), `test_app.py` (API), `test_frontend_v2.py` (new features), `test_hardware_jobs.py` (real-hardware path with fake IBM objects), `test_tile_colours.py` (tile contrast), `test_manual_runs.py` (manual runs; its browser check, `browser/no_autorun.js`, needs Node.js with Playwright and is skipped otherwise), `test_sections_api.py` and `test_sections_ui.py` (each course's own sections in Custom timetable; the UI check runs `browser/sections.js`) |

## API

| Route | Does |
|---|---|
| `GET /api/defaults` | The example problem, days, slots, limits, and the catalogue of known courses / doctors / groups / rooms for suggestions |
| `GET /logo.svg` | The logo |
| `POST /api/solve` | Rules, Grover result, clashes for every plan, circuit key (and the curve unless `"curve": false`) |
| `POST /api/curve` | Probability of a valid plan after each round (the page loads it lazily) |
| `POST /api/circuit` | PNG of the full Grover circuit (waits for the drawing) |
| `GET /api/circuit/<key>` | The same PNG by key; HTTP 202 while it is being drawn |
| `POST /api/hardware/job/<id>/cancel` | Stop a hardware job: `cancelled` says whether IBM accepted the cancel |
| `POST /api/circuit/stats` | Circuit size: qubits, gates per stage, and gates / depth / CNOTs after compiling |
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
