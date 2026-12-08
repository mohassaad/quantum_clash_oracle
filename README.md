<p align="center">
  <img src="docs/clash-banner.svg" alt="Clash" width="100%">
</p>

<p align="center">
  <a href="#run-it-on-your-computer"><b>Run it</b></a> &nbsp;·&nbsp;
  <a href="#the-site"><b>The site</b></a> &nbsp;·&nbsp;
  <a href="#how-the-circuit-works"><b>The circuit</b></a> &nbsp;·&nbsp;
  <a href="#results"><b>Results</b></a> &nbsp;·&nbsp;
  <a href="#honest-limits"><b>Limits</b></a>
</p>

Built for the **QubitGUC hackathon, IBM Qiskit Fall Fest 2026**, at the German University in Cairo. Our team won it.

---

## Run it on your computer

Open **PowerShell** (press the Windows key, type `PowerShell`, press Enter) and paste this whole block. It downloads the project, installs Python 3.12 if you don't have it, installs everything in its own folder, and opens the site. You don't need Git.

```powershell
cd $HOME
Invoke-WebRequest https://github.com/mohassaad/quantum_clash_oracle/archive/refs/heads/main.zip -OutFile qco.zip
Expand-Archive qco.zip -DestinationPath . -Force
cd quantum_clash_oracle-main
$p = Get-Command py -ErrorAction SilentlyContinue; if ($p) { py -3.12 -c "pass" 2>$null }; if (-not $p -or $LASTEXITCODE -ne 0) { winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements; $env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User") }
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
Start-Job { Start-Sleep 5; Start-Process "http://127.0.0.1:8000" } | Out-Null
.\.venv\Scripts\python -m frontend.app
```

The first run takes a few minutes while it installs. Your browser opens on **http://127.0.0.1:8000**. If it opens before the page is ready, press `Ctrl + F5`. Press `Ctrl + C` in PowerShell to stop the site.

To open it again later:

```powershell
cd $HOME\quantum_clash_oracle-main
.\.venv\Scripts\python -m frontend.app
```

If it says `winget` isn't found, install Python 3.12 from [python.org](https://www.python.org/downloads/) (tick **Add python.exe to PATH**), then paste the block again.

The simulator works with no account. On macOS or Linux, clone the repo with Git, then use `python3 -m venv .venv` and `.venv/bin/python` in place of the `py -3.12` and `.\.venv\Scripts\python` commands.

<details>
<summary><b>Optional: run on a real IBM quantum computer</b></summary>

<br>

The simulator needs no account. **Run on IBM quantum computer** sends the same circuit to a real IBM chip, and it needs two things the project doesn't include: your own IBM keys, and one extra package.

1. Make a free [IBM Quantum](https://quantum.cloud.ibm.com) account and copy your **API key** and your instance **CRN**.
2. Stop the site with `Ctrl + C`, then paste this in PowerShell, using your own values:

```powershell
cd $HOME\quantum_clash_oracle-main
.\.venv\Scripts\python -m pip install qiskit-ibm-runtime
$env:IBM_QUANTUM_TOKEN = "your-api-key"
$env:IBM_QUANTUM_CRN = "your-instance-crn"
.\.venv\Scripts\python -m frontend.app
```

The package only needs to be installed once. The keys last until you close that PowerShell window, so paste the `cd` line and the last three lines again the next time you want the chip. A run on the real chip takes a few minutes, mostly waiting in IBM's queue.

**If something shows up:**

| Message | What it means | Fix |
|---|---|---|
| *IBM credentials not set* (button greyed out) | The site can't find `IBM_QUANTUM_TOKEN` and `IBM_QUANTUM_CRN` in this PowerShell window | Set both lines above in the same window, then start the site |
| *package qiskit-ibm-runtime is not installed* | The IBM package is missing from the project's `.venv` | Run the `pip install qiskit-ibm-runtime` line above, then start the site again |

The keys are read from the environment only, so they are never saved on disk. Never put them in a file or commit them.

</details>

---

## What problem does it solve?

A university timetable is a list of courses placed into slots. Two courses that share a **doctor**, a **student group** or a **room** can't be in the same slot, and a course may also prefer a particular slot.

With two slots, every course doubles the number of possible timetables: 4 courses give 16 plans, 6 courses give 64, 20 courses give about a million. A classical program that checks them one by one needs up to 2ⁿ checks. Grover's algorithm needs about √(2ⁿ) rounds, which is a quadratic saving.

Clash turns a timetable into a quantum circuit, searches all plans at once, and shows the valid one.

---

## The site

You describe the courses, and the page shows the answer as a weekly timetable. It has light and dark themes, and everything below is the dark one.

### Timetable

Drag courses onto a slot, switch clash rules on and off, and watch Grover's rounds play on the timetable. The dashed threads are clash rules between courses, and the plan switcher lists every one of the 16 plans with its number of clashes.

![The Timetable section, showing the valid plan 0110 found in 96% of shots](docs/site-timetable.jpg)

### Circuit

The circuit built for your setup: qubit and gate counts, a bar for Start, Oracle, Diffuser and Measure, and the full drawing. Every number is for the timetable currently on screen.

![The Circuit section, showing 7 qubits and the Grover circuit](docs/site-circuit.jpg)

### Analysis

The result in numbers: success rate, valid plans, oracle calls against brute-force checks, and the histogram of what Grover measured. The green bar is the valid plan.

![The Analysis section, showing the 96% result and the histogram](docs/site-analysis.jpg)

### Two ways to run it

- **Run on simulator** uses Qiskit Aer, a perfect noise-free simulation, and answers at once.
- **Run on IBM quantum computer** sends the same circuit to a real IBM chip and shows the simulator and the chip side by side. It takes a few minutes, mostly waiting in IBM's queue.

You can use the built-in example (OS, DB, NetLab, EmbLab) or build a custom timetable with up to 6 courses. The clash rules come from the doctor, group and room you give each course, or you can add rules by hand.

---

## How the circuit works

### The encoding

- **One qubit per course.** `0` means Slot A and `1` means Slot B. A string such as `0110` is one whole timetable.
- **One checker qubit per clash rule.** It holds the answer to "are these two courses in different slots?".

So a timetable with *n* courses and *r* rules uses *n + r* qubits. The checker qubits are helpers. They don't add plans, so the search space stays 2ⁿ.

### The four parts

<p align="center">
  <img src="docs/flow.svg" alt="Start, then Oracle and Diffuser repeated 3 times, then Measure" width="100%">
</p>

1. **Start.** A Hadamard gate on each course qubit puts all 2ⁿ plans in superposition, each with the same probability.
2. **Oracle.** It checks the rules and flips the sign of the plans that obey them (details below). The histogram doesn't change yet.
3. **Diffuser.** It reflects every amplitude about the average, so the marked plans grow and the others shrink.
4. **Measure.** The result is one plan. The valid plan comes out most often.

Steps 2 and 3 make one **round**. For 4 courses (16 plans, 1 valid) the best number is 3 rounds, which gives the valid plan **96.1%** of the time. More rounds is worse: round 4 drops to 58%.

### Inside the oracle

For the 4-course example the qubits are `q0..q3` = OS, DB, NetLab, EmbLab and `q4..q6` = the checkers for OS–DB, OS–NetLab and NetLab–EmbLab.

1. **Compute each rule.** Two CNOT gates XOR the two courses into their checker: `CNOT q0→q4`, then `CNOT q1→q4` gives `q4 = OS ⊕ DB`. It is `1` when the courses are in different slots.
2. **Handle preferences.** `X` gates turn "must be in Slot A" into a condition on the qubit.
3. **Flip the valid plans.** A multi-controlled Z gate flips the sign only when every checker is `1` and every preference holds.
4. **Undo.** The same CNOTs run again and set the checkers back to `0`, so only the sign of the valid plans has changed.

![Oracle circuit with preferences](results/oracle_stage2.png)

The oracle only checks rules. It is never given the answer. `backend/rules.py` has a separate classical brute-force checker that finds the valid plans, and the project uses it only to compare costs and to grade the results.

---

## Results

Every number below comes from the files in `results/`.

### Classical against Grover

| Setup | Valid plans | Classical checks | Grover rounds | Chance of a valid plan |
|---|---|---|---|---|
| 4 courses, rules only | 2 | 16 | 2 | 94.5% |
| 4 courses, rules and a preference | 1 | 16 | 3 | 96.1% |
| 3 courses, rules only | 2 | 8 | 1 | 100% |
| 3 courses, rules and a preference | 1 | 8 | 2 | 94.5% |

### On a real IBM quantum computer

| Circuit | Chip | Shots | Valid plans found | Random guessing |
|---|---|---|---|---|
| 3 courses, 5 qubits, depth 80 | `ibm_marrakesh` | 1000 | **79.5%** | 25% |

A shot is one full run of the circuit followed by a measurement. The valid plan is the tallest bar on the chip too, but noise lowers it from the simulator's value. Results on real hardware change from run to run and from chip to chip.

### Noise and size

Real qubits make small errors in every gate, and the errors add up with circuit size. The table shows how the circuit grows as courses are added (rule chain, transpiled only):

| Courses | Qubits | Depth | CNOTs | Classical checks |
|---|---|---|---|---|
| 3 | 5 | 33 | 15 | 8 |
| 4 | 7 | 104 | 64 | 16 |
| 5 | 9 | 295 | 150 | 32 |
| 6 | 11 | 634 | 272 | 64 |
| 7 | 13 | 1254 | 528 | 128 |

The noise sweep adds artificial gate errors to the simulator and shows the success rate falling as the circuit gets bigger.

![Success rate under depolarizing noise](results/noise_sweep.png)

---

## Honest limits

- This is a **proof of concept**. Classical solvers that prune the search (constraint and local-search solvers) are stronger than brute force and than today's quantum hardware.
- The speedup is in the number of steps. At 16 plans it is small (3 rounds against up to 16 checks). It grows as √N.
- Today's chips are noisy, so bigger timetables lose accuracy fast. Error mitigation and, later, error correction are the next steps.
- The timetable model has two slots and clashes only through shared doctor, group or room, plus an optional slot preference.

---

## What is in the repository

```
backend/       rules, oracle, Grover circuit, classical checker, noise model, IBM hardware runner
frontend/      the Flask website (python -m frontend.app)
notebooks/     the final notebook with every step and result
results/       tables, plots and the real-hardware counts used above
docs/          the banner, diagrams and screenshots used in this README
```

Run the tests with:

```powershell
.\.venv\Scripts\python -m pytest backend/tests frontend/tests -q
```

---

## Team

Built by Mohamed Assaad ([@mohassaad](https://github.com/mohassaad)), Yara Senousy ([@YaraSenousy](https://github.com/YaraSenousy)), Mostafa Abobaker ([@MostafaAhmedAbobaker](https://github.com/MostafaAhmedAbobaker)) and Ahmed Ashraf ([@AhmedAshraf-404](https://github.com/AhmedAshraf-404)) for QubitGUC, the quantum club at the German University in Cairo.
