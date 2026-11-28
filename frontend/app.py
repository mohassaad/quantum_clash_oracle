"""
GUC Clash Oracle -- web front end (Streamlit)
=============================================
Run from the repository root:

    streamlit run frontend/app.py

then open http://localhost:8501. All quantum work is done by backend/ (Qiskit);
this file is only the page.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import matplotlib

matplotlib.use("Agg")
import altair as alt
import matplotlib.pyplot as plt
import pandas as pd
import streamlit as st

from backend.interference import (amplitude_snapshots, interference_table, plot_amplitude_bars,
                                  plot_curve, to_dataframe)
from backend.rules import FALLBACK_5Q, classical_valid_plans
from frontend import sample_week as sw
from frontend import solver_api as api
from frontend import timetable as tt

RESULTS = ROOT / "results"
VALID_COLOR, OTHER_COLOR = "#18794e", "#9aa3b0"

st.set_page_config(page_title="GUC Clash Oracle", page_icon=":material/calendar_month:", layout="wide")


# ---------------------------------------------------------------------------
# Cached computations
# ---------------------------------------------------------------------------
@st.cache_data(show_spinner="Running Grover on the simulator…")
def run_solve(n, rules, prefs, shots, rounds, seed, names):
    return api.solve(n, list(rules), list(prefs), shots=shots, rounds=rounds, seed=seed, names=list(names))


@st.cache_data(show_spinner="Computing exact amplitudes…")
def run_interference(n, rules, prefs):
    oracle = api.make_oracle(n, list(rules), list(prefs))
    q = n + len(rules)
    with api.QISKIT_LOCK:
        rows = interference_table(oracle, n_decision=n, n_qubits=q)
        snaps, good = amplitude_snapshots(oracle, n_decision=n, n_qubits=q)
    return rows, snaps, good


@st.cache_data(show_spinner="Drawing the circuit…")
def circuit_png(n, rules, prefs):
    """One Grover round, drawn by Qiskit, as PNG bytes (cached, drawn under the lock)."""
    import io
    with api.QISKIT_LOCK:
        fig = api.build(n, list(rules), list(prefs), 1, measure=True, barriers=True).draw("mpl", fold=-1)
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=110, bbox_inches="tight")
        plt.close(fig)
    return buf.getvalue()


def is_dark():
    try:
        return st.context.theme.type == "dark"
    except Exception:
        return False


def all_plans(n):
    return ["".join(str((i >> q) & 1) for q in range(n)) for i in range(2 ** n)]


def counts_chart(counts, valid, plans):
    df = pd.DataFrame([{"plan": p, "shots": counts.get(p, 0),
                        "kind": "valid" if p in valid else "not valid"} for p in plans])
    return (alt.Chart(df).mark_bar()
            .encode(x=alt.X("plan:N", sort=None, title="plan (one bit per course)"),
                    y=alt.Y("shots:Q", title="shots"),
                    color=alt.Color("kind:N", scale=alt.Scale(domain=["valid", "not valid"],
                                                              range=[VALID_COLOR, OTHER_COLOR]),
                                    legend=alt.Legend(title=None, orient="top")),
                    tooltip=["plan", "shots", "kind"])
            .properties(height=260))


def show_fig(fig):
    st.pyplot(fig, width="stretch")
    plt.close(fig)


def locked_fig(make):
    """matplotlib's pyplot is not thread-safe either: build figures under the same lock."""
    with api.QISKIT_LOCK:
        show_fig(make())


# ---------------------------------------------------------------------------
# Sidebar: the inputs
# ---------------------------------------------------------------------------
rev = st.session_state.setdefault("rev", 0)

with st.sidebar:
    st.header("Problem")
    if st.button("Reset to the repo's example", icon=":material/restart_alt:"):
        st.session_state.rev += 1
        st.rerun()

    st.subheader("Courses")
    st.caption(f"{api.MIN_COURSES}–{api.MAX_COURSES} courses. Each one picks between the two slots below.")
    edited = st.data_editor(
        pd.DataFrame(sw.DEFAULT_COURSES), key=f"courses_{rev}", num_rows="dynamic", hide_index=True,
        column_config={
            "name": st.column_config.TextColumn("Course", required=True),
            "short": st.column_config.TextColumn("Short", width="small"),
            "lecturer": st.column_config.TextColumn("Lecturer"),
            "group": st.column_config.TextColumn("Group"),
            "room": st.column_config.TextColumn("Room"),
        })
    courses = [{k: ("" if pd.isna(v) else str(v).strip()) for k, v in row.items()}
               for row in edited.to_dict("records") if str(row.get("name") or "").strip()
               and not pd.isna(row.get("name"))]
    names = [tt.course_short(c) for c in courses]
    n = len(courses)

    st.subheader("The two candidate slots")
    slot_labels = [f"{d} · Slot {s}" for d in sw.DAYS for s in range(1, len(sw.SLOTS) + 1)]
    slot_values = [(d, s) for d in sw.DAYS for s in range(1, len(sw.SLOTS) + 1)]
    options = []
    for bit, default in enumerate(sw.DEFAULT_OPTIONS):
        pick = st.selectbox(f"Slot for bit {bit}", slot_labels, key=f"opt{bit}_{rev}",
                            index=slot_values.index(default))
        options.append(slot_values[slot_labels.index(pick)])

    st.subheader("Clash rules")
    detected = tt.detect_rules(courses)
    mode = st.radio("How to set the rules", ["Auto-detect", "Choose manually"], key=f"mode_{rev}",
                    horizontal=True, help="Auto-detect: two courses clash if they share a lecturer, "
                                          "student group or room.")
    pairs = [(i, j) for i in range(n) for j in range(i + 1, n)]
    if mode == "Auto-detect":
        rules = [r["pair"] for r in detected]
        for r in detected:
            i, j = r["pair"]
            st.markdown(f"- **{names[i]} ≠ {names[j]}**: {', '.join(r['reasons'])}")
        if not detected:
            st.caption("No two courses share a lecturer, group or room.")
    else:
        rules = st.multiselect("Courses that must not share a slot", pairs, key=f"rules_{rev}_{n}",
                               default=[r["pair"] for r in detected],
                               format_func=lambda p: f"{names[p[0]]} ≠ {names[p[1]]}")

    st.subheader("Preferences")
    prefs = st.multiselect("Courses that should get the bit-0 slot", list(range(n)),
                           key=f"prefs_{rev}_{n}", default=[q for q in sw.DEFAULT_PREFS if q < n],
                           format_func=lambda q: names[q],
                           help="Used as a tie-breaker (stage 2). Leave empty for hard rules only (stage 1).")

    st.subheader("Grover")
    auto_rounds = st.toggle("Best number of rounds", value=True, key=f"auto_{rev}")
    rounds = None if auto_rounds else st.slider("Rounds", 0, 8, 2, key=f"rounds_{rev}")
    shots = st.select_slider("Shots", [256, 512, 1024, 2048, 4096], value=1024, key=f"shots_{rev}")
    show_fixed = st.toggle("Show sample fixed classes", value=True, key=f"fixed_{rev}",
                           help="Classes a classical solver would already have placed (sample data).")

# ---------------------------------------------------------------------------
# Validate and run
# ---------------------------------------------------------------------------
st.title("GUC Clash Oracle")
st.caption("Grover search (Qiskit) for a clash-free timetable. Edit the problem in the sidebar; "
           "the page re-runs the quantum simulation automatically.")

problems = []
if not api.MIN_COURSES <= n <= api.MAX_COURSES:
    problems.append(f"Use between {api.MIN_COURSES} and {api.MAX_COURSES} courses (you have {n}).")
if len(set(names)) != len(names):
    problems.append("Two courses have the same short name; give each a unique one.")
if options[0] == options[1]:
    problems.append("The two candidate slots must be different.")
if not problems and n + len(rules) > api.MAX_QUBITS:
    problems.append(f"This needs {n + len(rules)} qubits; the limit is {api.MAX_QUBITS}. Remove some rules.")
if problems:
    for p in problems:
        st.error(p, icon=":material/error:")
    st.stop()

rules_key = tuple(sorted(tuple(sorted(r)) for r in rules))
res = run_solve(n, rules_key, tuple(sorted(prefs)), shots, rounds, 7, tuple(names))
valid, counts = res["valid"], res["counts"]
fixed = sw.FIXED_CLASSES if show_fixed else []

# ---------------------------------------------------------------------------
# Headline numbers
# ---------------------------------------------------------------------------
best = max(counts, key=counts.get) if counts else (valid[0] if valid else "0" * n)
c1, c2, c3, c4 = st.columns(4)
c1.metric("Grover's answer", best if counts else "—",
          "valid" if best in valid and counts else None, delta_color="normal", delta_arrow="off")
c2.metric("Success rate", f"{res['success_rate']:.1%}" if counts else "—",
          f"theory {res['theory']:.1%}" if counts else None, delta_color="off", delta_arrow="off")
c3.metric("Random guess", f"{res['random_guess']:.1%}", f"{len(valid)} of {res['n_states']} plans valid",
          delta_color="off", delta_arrow="off")
c4.metric("Qubits", res["qubits"], f"{n} courses + {len(res['rules'])} checkers", delta_color="off", delta_arrow="off")

tab_tt, tab_grover, tab_hw = st.tabs(["Timetable", "How Grover found it", "Hardware & noise"])

# ---------------------------------------------------------------------------
# Tab 1: timetable
# ---------------------------------------------------------------------------
with tab_tt:
    icons = {"error": ":material/error:", "warning": ":material/warning:",
             "info": ":material/info:", "success": ":material/check_circle:"}
    for level, text in res["suggestions"]:
        getattr(st, level)(text, icon=icons[level])
    for c in tt.fixed_conflicts(courses, options, fixed):
        d, s = options[c["bit"]]
        st.warning(f"{names[c['q']]} on {d} Slot {s} (bit {c['bit']}) collides with the fixed class "
                   f"{c['fixed']} ({', '.join(c['reasons'])}). The oracle only knows the clash rules "
                   "between the bottleneck courses, so pick another candidate slot.",
                   icon=icons["warning"])

    plan_choices = (sorted(counts, key=counts.get, reverse=True) if counts else all_plans(n))

    def plan_label(p):
        tag = "valid" if p in valid else "not valid"
        return f"{p} · {counts[p]} shots · {tag}" if counts else f"{p} · {tag}"

    left, right = st.columns(2)
    plan = left.selectbox("Plan to show", plan_choices, format_func=plan_label, key=f"plan_{rev}_{best}",
                          help="Grover's most frequent answer is first. Pick another to see why it loses.")
    entries = tt.place(courses, plan, options, fixed)
    views = [("Whole department", None)]
    for field, label in (("group", "Group"), ("lecturer", "Lecturer"), ("room", "Room")):
        for v in sorted({e[field] for e in entries if e.get(field)}):
            views.append((f"{label}: {v}", (field, v)))
    view_label = right.selectbox("Whose timetable?", [v[0] for v in views], key=f"view_{rev}")
    view = dict(views)[view_label]

    clashes = tt.find_clashes(entries)
    st.html(tt.render_html(entries, clashes, sw.DAYS, sw.SLOTS, view=view, dark=is_dark()))

    legend = " · ".join(f"<span style='color:{tt.COLORS[q % len(tt.COLORS)]}'>■</span> {names[q]} "
                        f"(bit 0 = {options[0][0]} S{options[0][1]}, 1 = {options[1][0]} S{options[1][1]})"
                        if q == 0 else f"<span style='color:{tt.COLORS[q % len(tt.COLORS)]}'>■</span> {names[q]}"
                        for q in range(n))
    st.caption(legend + ("  ·  grey = fixed sample classes" if fixed else "") + "  ·  red = clash",
               unsafe_allow_html=True)

    if counts:
        st.subheader("Counts per plan")
        st.altair_chart(counts_chart(counts, valid, all_plans(n)), width="stretch")
        st.caption(f"{shots} shots on the ideal simulator, {res['rounds']} Grover round(s). "
                   f"A classical brute force checks {res['classical_checks']} plans; "
                   f"Grover used {res['rounds']} oracle call(s).")

    with st.expander("Decoded plans"):
        rows = []
        for p in plan_choices:
            row = {"plan": p, "shots": counts.get(p, 0) if counts else None,
                   "valid": p in valid}
            for q, bit in enumerate(p):
                d, s = options[int(bit)]
                row[names[q]] = f"{d} S{s}"
            rows.append(row)
        st.dataframe(pd.DataFrame(rows), hide_index=True, width="stretch")

# ---------------------------------------------------------------------------
# Tab 2: why it works
# ---------------------------------------------------------------------------
with tab_grover:
    if not valid or not (res["rules"] or res["prefs"]):
        st.info("Grover only runs when the problem has at least one rule or preference and a valid plan.")
    else:
        rows, snaps, good = run_interference(n, rules_key, tuple(sorted(prefs)))
        st.subheader("Interference: probability rises, peaks, then falls")
        st.write("Exact amplitudes from the statevector. A classical guesser never gets worse with more "
                 "tries; Grover overshoots after the peak, which only happens through interference.")
        locked_fig(lambda: plot_curve(rows, len(good), 2 ** n,
                                      title=f"{len(good)} of {2 ** n} plans valid"))
        st.dataframe(to_dataframe(rows).round(4), hide_index=True, width="stretch")

        st.subheader("Step by step")
        st.write("The oracle flips the sign of the valid plans (green); the diffuser reflects every "
                 "amplitude about the mean (dashed line), so the flipped ones grow.")
        locked_fig(lambda: plot_amplitude_bars(snaps, good))

        st.subheader("The circuit (one round)")
        st.write(f"Qubits 0–{n - 1} are the courses; qubits {n}–{res['qubits'] - 1} are the rule checkers. "
                 f"The full run repeats the oracle + diffuser block {res['rounds']} time(s).")
        st.image(circuit_png(n, rules_key, tuple(sorted(prefs))), width="stretch")

# ---------------------------------------------------------------------------
# Tab 3: saved results (fixed repo problem, not the sidebar one)
# ---------------------------------------------------------------------------
with tab_hw:
    st.info("These are the saved results in results/ for the repo's own problem. They do not change "
            "with the sidebar, and nothing here contacts IBM.", icon=":material/info:")
    hw_file = RESULTS / "hardware_counts.json"
    if hw_file.exists():
        hw = json.loads(hw_file.read_text())
        fb_valid, _ = classical_valid_plans(FALLBACK_5Q["must_differ"], prefer_0=(),
                                            n_decision=FALLBACK_5Q["n_decision"])
        st.subheader("Real IBM quantum computer")
        h1, h2, h3 = st.columns(3)
        h1.metric("Backend", hw["backend"])
        h2.metric("Success rate", f"{hw['success_rate']:.1%}", "random guess 25%", delta_color="off", delta_arrow="off")
        h3.metric("Shots", hw["shots"])
        st.altair_chart(counts_chart(hw["counts"], fb_valid, all_plans(FALLBACK_5Q["n_decision"])),
                        width="stretch")
        st.caption(f"5-qubit fallback circuit (OS, DB, NetLab; 2 rules), 1 Grover round. "
                   f"Valid plans: {', '.join(fb_valid)}. Run at {hw['timestamp_utc'][:16].replace('T', ' ')} UTC.")

    if (RESULTS / "noise_sweep.png").exists():
        st.subheader("Noise sweep (simulated)")
        st.image(str(RESULTS / "noise_sweep.png"), width="stretch")

    for name in ("ledger", "cost_comparison", "scaling"):
        md = RESULTS / f"{name}.md"
        if md.exists():
            text = md.read_text().replace("# ", "### ", 1)
            st.markdown(text)
