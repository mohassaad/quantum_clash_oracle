// Timetable Clash Oracle -- the Circuit section, the full-screen viewer, real-hardware runs and saved results.
// One of the page's scripts in static/js/, loaded in order (01 .. 07) as deferred classic
// scripts that share one scope. All solving happens on the server (/api/solve -> backend/ Qiskit).

// ---------------------------------------------------------------- circuit: view, size and anatomy
const $$ = (sel) => document.querySelectorAll(sel);
const CIRC = { view: (() => { try { return localStorage.getItem("tco.circview") === "full" ? "full" : "one"; } catch (e) { return "one"; } })(),
               stats: new Map() };

function setCircView(v) {
  CIRC.view = v === "full" ? "full" : "one";
  try { localStorage.setItem("tco.circview", CIRC.view); } catch (e) { /* not remembered */ }
  if (R && !R.pending) showCircuit();
}

async function loadCircStats() {
  const r = R, key = r.circuit?.keys.dark;
  if (!key) { renderCircStats(null); return; }
  if (CIRC.stats.has(key)) { renderCircStats(CIRC.stats.get(key)); return; }
  $("#circStats").classList.add("redrawing");
  try {
    const st = await (await post("/api/circuit/stats", JSON.parse(r._k || runKey()))).json();   // the circuit shown: the last run's
    CIRC.stats.set(key, st);
    if (R === r) renderCircStats(st);
  } catch (e) { if (R === r) { $("#circStats").classList.remove("redrawing"); $("#circLede").textContent = e.message; } }
}

function renderCircStats(st) {
  $("#circStats").classList.remove("redrawing");
  if (!st) {
    $("#circLede").textContent = "No clash rules and no preferences, so there is no oracle and no circuit yet. Add a rule in the Timetable section.";
    $("#circStats").innerHTML = ""; $("#anatomy").innerHTML = "";
    return;
  }
  const pl = (k, w) => `${k} ${w}${k === 1 ? "" : "s"}`;
  $("#circLede").textContent = `${st.qubits} qubits: ${st.courses} for the courses and ${pl(st.checkers, "rule checker")}. `
    + `Grover repeats the oracle and the diffuser ${pl(st.rounds, "time")}, then measures.`;
  const m = [
    ["Qubits", st.qubits, `${st.courses} courses + ${st.checkers} checkers`],
    ["Gates as drawn", st.drawn_gates, pl(st.rounds, "round")],
    ["After compiling", st.compiled.gates, `depth ${st.compiled.depth} · basis cx, rz, sx, x`],
    ["CNOTs", st.compiled.cx, "the noisiest gate on real chips"],
    ["Real chip", st.hardware_ok ? "Fits" : "Too big", st.hardware_ok ? `≤ ${st.hardware_limit} qubits: the IBM button can run it` : `the IBM button allows ≤ ${st.hardware_limit} qubits`],
  ];
  $("#circStats").innerHTML = m.map(([k, v, sub]) => `<div class="metric"><div class="k">${k}</div><div class="v">${esc(v)}</div><div class="s">${esc(sub)}</div></div>`).join("");
  const total = st.stages.reduce((n, g) => n + g.gates * g.repeat, 0) || 1;
  $("#anatomy").innerHTML = st.stages.map((g) => `<li class="stage s-${g.name.toLowerCase()}" style="--w:${Math.max(8, 100 * g.gates * g.repeat / total).toFixed(1)}">
      <b>${esc(g.name)}${g.repeat > 1 ? ` <span>× ${g.repeat}</span>` : ""}</b><small>${pl(g.gates, g.name === "Measure" ? "measurement" : "gate")}${g.repeat > 1 ? " per round" : ""}</small>
      <span class="stage-tip">${esc(g.detail)}</span></li>`).join("");
}

// ---------------------------------------------------------------- full-screen circuit viewer
const VIEW = { s: 1, fit: 1, x: 0, y: 0, opener: null, raf: 0, drag: null };
function viewApply() {
  VIEW.raf = 0;
  $("#vImg").style.transform = `translate(${VIEW.x}px,${VIEW.y}px) scale(${VIEW.s})`;
  $("#vZoom").textContent = `${Math.round((100 * VIEW.s) / VIEW.fit)}%`;
}
const viewDraw = () => { if (!VIEW.raf) VIEW.raf = requestAnimationFrame(viewApply); };
function viewFit() {
  const img = $("#vImg"), st = $("#vStage").getBoundingClientRect();
  const w = img.naturalWidth || 1, h = img.naturalHeight || 1;
  VIEW.fit = VIEW.s = Math.min(st.width / w, st.height / h) * 0.96;
  VIEW.x = (st.width - w * VIEW.s) / 2;
  VIEW.y = (st.height - h * VIEW.s) / 2;
  viewDraw();
}
function viewZoom(f, cx, cy) {
  const st = $("#vStage").getBoundingClientRect();
  if (cx === undefined) { cx = st.width / 2; cy = st.height / 2; }
  const ns = Math.max(VIEW.fit * 0.5, Math.min(VIEW.fit * 16, VIEW.s * f));
  VIEW.x = cx - ((cx - VIEW.x) * ns) / VIEW.s;
  VIEW.y = cy - ((cy - VIEW.y) * ns) / VIEW.s;
  VIEW.s = ns;
  viewDraw();
}
function openViewer() {
  const src = $("#circuit img")?.getAttribute("src");
  if (!src) return;
  const v = $("#viewer"), img = $("#vImg");
  VIEW.opener = document.activeElement;
  v.hidden = false;
  for (const el of [$("header"), $("main"), $("#tabbar")]) el.inert = true;
  const ready = () => { img.style.width = `${img.naturalWidth}px`; img.style.height = `${img.naturalHeight}px`; viewFit(); };
  if (img.getAttribute("src") === src && img.complete) ready();
  else { img.onload = ready; img.src = src; }
  $("#vMin").focus();
}
function closeViewer() {
  const v = $("#viewer");
  if (v.hidden) return false;
  v.hidden = true;
  for (const el of [$("header"), $("main"), $("#tabbar")]) el.inert = false;
  VIEW.opener?.focus?.();
  return true;
}
function wireViewer() {
  const st = $("#vStage");
  $("#circMax").addEventListener("click", openViewer);
  $("#vMin").addEventListener("click", closeViewer);
  $("#vFit").addEventListener("click", viewFit);
  $("#vZoomIn").addEventListener("click", () => viewZoom(1.25));
  $("#vZoomOut").addEventListener("click", () => viewZoom(0.8));
  st.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = st.getBoundingClientRect();
    viewZoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  st.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    VIEW.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: VIEW.x, y0: VIEW.y };
    st.setPointerCapture(e.pointerId);
    st.classList.add("panning");
  });
  st.addEventListener("pointermove", (e) => {
    const d = VIEW.drag;
    if (!d || d.id !== e.pointerId) return;
    VIEW.x = d.x0 + e.clientX - d.x; VIEW.y = d.y0 + e.clientY - d.y;
    viewDraw();
  });
  const up = (e) => { if (VIEW.drag?.id === e.pointerId) { VIEW.drag = null; st.classList.remove("panning"); } };
  st.addEventListener("pointerup", up);
  st.addEventListener("pointercancel", up);
  $("#viewer").addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeViewer(); e.stopPropagation(); return; }
    const pan = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (pan && e.target === st) { VIEW.x += pan[0]; VIEW.y += pan[1]; viewDraw(); e.preventDefault(); }
    else if (e.key === "+" || e.key === "=") viewZoom(1.25);
    else if (e.key === "-") viewZoom(0.8);
    else if (e.key === "0") viewFit();
  });
  addEventListener("resize", () => { if (!$("#viewer").hidden) viewFit(); });
}

// ---------------------------------------------------------------- run step + real hardware
async function hwAvailability() {
  if (!HWA) {
    try { HWA = await (await fetch("/api/hardware")).json(); }
    catch (e) { HWA = { available: false, message: "Could not ask the server whether real hardware is set up.", max_qubits: 7, max_shots: 1000 }; }
  }
  return HWA;
}

// The "Run on IBM quantum computer" buttons (Timetable section and Circuit header). Disabled, with
// the reason, when the server has no IBM credentials or the current setup needs more qubits than
// the server allows. They follow the setup being edited, not the last result.
const IBM = { confirm: null };
function ibmState() {
  const a = HWA, d = draft(), busy = hwJob && !["done", "error"].includes(hwJob.status);
  if (busy) return { ok: false, label: `Job ${hwJob.status} on ${hwJob.backend || "IBM"}…`, why: "You can keep working; the result appears in Analysis." };
  if (!a) return { ok: false, why: "Checking IBM access…" };
  if (!a.available) {
    return { ok: false, why: /IBM_QUANTUM_(TOKEN|CRN)/.test(a.message || "")
      ? "Disabled: IBM_QUANTUM_TOKEN and IBM_QUANTUM_CRN are not set on the server."
      : `Disabled: ${a.message}` };
  }
  if (!d) return { ok: false, why: "Waiting for the first result…" };
  if (!setupCheck().ok) return { ok: false, why: `Disabled: ${setupCheck().why}` };
  if (d.qubits > a.max_qubits) return { ok: false, why: `Needs ${d.qubits} qubits: the free plan and today's chips limit this to ${a.max_qubits} qubits.` };
  if (!d.valid.length) return { ok: false, why: "No plan obeys every rule, so there is nothing to search for." };
  if (!d.rules.some((x) => x.on) && !nPrefs(d)) return { ok: false, why: "No rules or preferences: nothing to search for." };
  return { ok: true, why: `${d.qubits} qubits, ${Math.min(S.shots, a.max_shots)} shots.${outdated() ? " The simulator runs first, so the two can be compared." : ""}` };
}

function renderIbm() {
  const st = ibmState(), j = hwJob;
  const state = !j ? "" : j.status === "done" && j.counts
    ? `<a href="#realChip" class="ibm-state done" data-goto-analysis>Done · ${Math.round(100 * j.success_rate)}% valid</a>`
    : j.status === "error" ? `<span class="ibm-state error" title="${esc(j.message || "")}">Failed</span>`
    : `<span class="ibm-state busy">${esc(j.status)}</span>`;
  for (const id of ["ibmCircuit", "ibmTimetable"]) {
    const box = document.getElementById(id);
    if (IBM.confirm === id && st.ok && !RUN.busy) {
      box.innerHTML = `<span class="ibm-confirm" role="group" aria-label="Confirm the real-hardware run">This uses your free IBM minutes. Run?
        <button type="button" class="btn primary" data-ibm-yes>Run</button><button type="button" class="link" data-ibm-no>Cancel</button></span>`;
      continue;
    }
    const loading = RUN.busy === "ibm" && RUN.from === id;
    const off = !st.ok || !!RUN.busy;                    // a run is out: both run buttons wait for it
    const label = loading ? "Sending to IBM…" : st.label || "Run on IBM quantum computer";
    box.innerHTML = `<button type="button" class="btn ibm-btn${loading ? " loading" : ""}" data-ibm-run aria-disabled="${off}" aria-busy="${loading}"
        title="${esc(st.why)}" aria-describedby="${id}-why">${esc(label)}</button><span class="sr" id="${id}-why">${esc(st.why)}</span>${state}`;
  }
}

// "Run on simulator" (primary) next to the IBM button: disabled while a run is out or the setup can't run
function renderRunButtons() {
  const b = $("#runSim"), chk = setupCheck(), loading = RUN.busy === "sim";
  b.disabled = !!RUN.busy || !chk.ok;
  b.classList.toggle("loading", loading);
  b.setAttribute("aria-busy", loading);
  b.textContent = loading ? "Running…" : "Run on simulator";
  b.title = RUN.busy ? "A run is in progress" : chk.why;
  renderIbm();
}

function renderRunStep() { renderRunButtons(); }

// ---------------------------------------------------------------- real-chip reliability (a calculation)
// The CNOT count after compiling (the same numbers as the resource ledger and the Circuit section)
// and estimated_success = ideal Grover success x (1 - 0.005) ^ CNOTs, from /api/circuit/stats.
// Updated live while the setup is edited; never blocks a run.
const EST = { timer: 0, ctl: null, cache: new Map() };
function scheduleEstimate() {
  clearTimeout(EST.timer);
  EST.timer = setTimeout(loadEstimate, 200);
}

async function loadEstimate() {
  const body = payload(), k = JSON.stringify({ ...body, seed: 0, shots: 0, show_fixed: false });   // the circuit only
  if (EST.cache.has(k)) { renderEstimate(EST.cache.get(k)); return; }
  const d = draft();
  if (!setupCheck().ok || !d) { renderEstimate(null); return; }
  if (!d.rules.some((r) => r.on) && !nPrefs(d)) { renderEstimate({ none: "No rules or preferences yet, so there is no circuit to estimate." }); return; }
  EST.ctl?.abort();
  EST.ctl = new AbortController();
  try {
    const r = await fetch("/api/circuit/stats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: EST.ctl.signal });
    const st = await r.json();
    if (!r.ok) { renderEstimate({ none: st.error || "No estimate for this setup." }); return; }
    EST.cache.set(k, st);
    if (JSON.stringify({ ...payload(), seed: 0, shots: 0, show_fixed: false }) === k) renderEstimate(st);
  } catch (e) { if (e.name !== "AbortError") renderEstimate(null); }
}

function renderEstimate(st) {
  const box = $("#hwNote");
  if (!st) { box.hidden = true; return; }
  box.hidden = false;
  if (st.none) { box.innerHTML = `<span class="hwn-text">${esc(st.none)}</span>`; return; }
  const e = st.estimate, over = st.qubits > 5 && st.qubits <= st.hardware_limit;
  box.dataset.level = e.level;
  box.innerHTML = `<span class="hwn-chip ${e.level}" title="${esc(`Real chip: ${e.label}`)}">${esc(e.label)}</span>`
    // 6-7 qubits can run, with a warning: more qubits, more gates, a weaker answer from the chip
    + (over ? `<span class="hwn-chip noisy" title="${esc(`${st.qubits} qubits: the run is allowed, but expect a noisier answer than at 5 qubits or fewer`)}">${st.qubits} qubits</span>` : "")
    + `<span class="hwn-text">Real chip ≈ <b>${Math.round(100 * e.value)}%</b> valid · <b>${e.cnots}</b> CNOTs`
    + (st.qubits > st.hardware_limit ? ` · ${st.qubits} qubits, over the IBM limit of ${st.hardware_limit}` : "")
    + ` · <i>rough estimate, assumes 0.5% error per two-qubit gate</i></span>`
    + `<button type="button" class="link hwn-why" aria-expanded="false" aria-controls="hwWhy">Why?</button>`;
}

async function runHardware(from) {
  IBM.confirm = null;
  const a = await hwAvailability();
  if (!a.available || !ibmState().ok || RUN.busy) { renderIbm(); return; }
  RUN.busy = "ibm"; RUN.from = from || "ibmTimetable";
  renderRunButtons();
  try {
    // the chip's counts are compared with the simulator's for the same setup: run the simulator first if edited
    if (outdated() && !(await simulate())) return;
    const r = lastFinal;
    const sim = { counts: r.counts, success_rate: r.success_rate, shots: r.shots, valid: r.valid };
    try {
      const job = await (await post("/api/hardware/run", { ...JSON.parse(r._k || runKey()), hw_shots: Math.min(S.shots, a.max_shots) })).json();
      if (job.status === "unavailable") { HWA = { ...a, available: false, message: job.message }; toast("Real hardware is not set up on this server"); return; }
      hwJob = { ...job, sim, n: r.courses.length };
      toast("Sending the job to IBM Quantum…");
      pollHw();
    } catch (e) {
      hwJob = { status: "error", message: e.message, sim };
      toast(esc(e.message));
    }
    renderHwJob();
  } finally {
    RUN.busy = null; RUN.from = null;
    renderRunButtons();
  }
}

function pollHw() {
  clearTimeout(hwTimer);
  if (!hwJob || ["done", "error"].includes(hwJob.status)) return;
  hwTimer = setTimeout(async () => {
    try {
      const j = await (await fetch(`/api/hardware/job/${hwJob.id}`)).json();
      const before = hwJob.status;
      hwJob = { ...hwJob, ...j };
      if (j.status !== before) { toastForJob(hwJob); if (j.status === "done") bumpBadge(2); }
    } catch (e) { /* network hiccup: try again next tick */ }
    renderHwJob(); renderIbm(); pollHw();
  }, hwJob.status === "connecting" ? 1500 : 4000);
}

function toastForJob(j) {
  if (j.status === "queued") toast(`Job queued on <b>${esc(j.backend)}</b>`);
  else if (j.status === "running") toast(`Job running on <b>${esc(j.backend)}</b>`);
  else if (j.status === "done" && j.counts) {
    const best = Object.keys(j.counts).sort((x, y) => j.counts[y] - j.counts[x])[0];
    toast(`Done on <b>${esc(j.backend)}</b>: <b>${esc(best)}</b> · ${Math.round(100 * j.success_rate)}% valid`);
  } else if (j.status === "error") toast("The hardware job failed: see Analysis");
}

function renderHwJob() {
  const j = hwJob;
  $("#hwLive").hidden = !j;
  if (!j) return;
  const order = ["connecting", "queued", "running", "done"];
  const at = order.indexOf(j.status);
  $("#hwLiveState").innerHTML = `<span class="st ${j.status === "error" ? "error" : ""}">${esc(j.message || j.status)}</span>`
    + (j.status === "error" ? "" : `<span class="steps-inline">${order.map((k, i) => (i === at ? `<b>${k}</b>` : k)).join(" → ")}</span>`);
  const done = j.status === "done" && j.counts;
  $("#hwCompare").hidden = !done;
  if (!done) return;
  // the simulator result from when the job was sent, next to the chip's counts, in the same plan order
  const sim = j.sim || { counts: {}, valid: j.valid, shots: 0, success_rate: 0 };
  const all = [...new Set([...Object.keys(sim.counts), ...Object.keys(j.counts)])];
  const plans = all.sort((x, y) => (j.valid.includes(y) - j.valid.includes(x)) || ((j.counts[y] || 0) - (j.counts[x] || 0)) || x.localeCompare(y));
  hbars($("#hwSimCounts"), sim.counts, j.valid, plans, sim.shots);
  hbars($("#hwLiveCounts"), j.counts, j.valid, plans, j.shots);
  const secs = j.finished && j.submitted ? Math.round(j.finished - j.submitted) : null;
  const took = secs === null ? "" : secs >= 60 ? `${Math.floor(secs / 60)} min ${secs % 60} s` : `${secs} s`;
  const when = j.finished ? new Date(j.finished * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  $("#hwChipTitle").textContent = `Real chip · ${j.backend || "IBM"}`;
  $("#hwSimSum").innerHTML = `Success rate <b>${pct(sim.success_rate)}</b> · ${sim.shots} shots · noise-free`;
  $("#hwChipSum").innerHTML = `Success rate <b>${pct(j.success_rate)}</b> · ${j.shots} shots · ${esc(j.backend || "")}${took ? ` · took ${took}` : ""}${when ? ` · finished ${when}` : ""}`;
}

// ---------------------------------------------------------------- saved results
let resultsShown = false;
async function showResults() {
  if (resultsShown) return;
  if (!LAZY.results) {
    try { LAZY.results = await (await fetch("/api/results")).json(); } catch (e) { return; }
  }
  resultsShown = true;
  const data = LAZY.results;
  const hw = data.hardware;
  if (hw) {
    $("#hwTitle").textContent = `IBM run on ${hw.backend}`;
    $("#hwMetrics").innerHTML = [["Success rate", pct(hw.success_rate), "random guess 25%"], ["Shots", hw.shots, `circuit depth ${hw.transpiled_depth}`]]
      .map(([k, v, s]) => `<div class="metric"><div class="k">${k}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`).join("");
    const plans = Object.keys(hw.counts).sort((a, b) => hw.counts[b] - hw.counts[a]);
    hbars($("#hwCounts"), hw.counts, hw.valid, plans, hw.shots);
    $("#hwHint").textContent = `3 courses (OS, DB, NetLab), 2 rules, 5 qubits, 1 round. Valid plans: ${hw.valid.join(", ")}. Run ${String(hw.timestamp_utc || "").slice(0, 10)}.`;
  }
  if (data.noise.length) {
    const series = [...new Set(data.noise.map((r) => r.circuit))];
    const ps = [...new Set(data.noise.map((r) => r.p))].sort((a, b) => a - b);
    const cols = ["var(--accent)", "var(--ink2)"];
    drawInto($("#noise"), (W, H) => {
      const L = 40, Rm = 70, T = 14, B = 34, x = (i) => L + (i / (ps.length - 1)) * (W - L - Rm), y = (p) => T + (1 - p) * (H - T - B);
      let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Success rate against noise">`;
      for (const p of [0, 0.5, 1]) s += `<line x1="${L}" x2="${W - Rm}" y1="${y(p)}" y2="${y(p)}" stroke="var(--line)"/><text x="${L - 6}" y="${y(p) + 4}" text-anchor="end">${p * 100}%</text>`;
      ps.forEach((p, i) => { s += `<text x="${x(i)}" y="${H - 14}" text-anchor="middle">${p}</text>`; });
      s += `<text x="${(L + W - Rm) / 2}" y="${H - 1}" text-anchor="middle">gate error p (two-qubit gates)</text>`;
      series.forEach((name, j) => {
        const pts = ps.map((p, i) => [x(i), y((data.noise.find((r) => r.circuit === name && r.p === p) || {}).success || 0)]);
        s += `<polyline points="${pts.map((q) => q.join(",")).join(" ")}" fill="none" stroke="${cols[j % 2]}" stroke-width="2.5"/>`;
        s += pts.map((q) => `<circle cx="${q[0]}" cy="${q[1]}" r="3.5" fill="${cols[j % 2]}"/>`).join("");
        const last = pts[pts.length - 1];
        s += `<text x="${last[0] + 8}" y="${last[1] + 4}" style="fill:${cols[j % 2]};font-weight:600">${name.startsWith("5q") ? "5 qubits" : "7 qubits"}</text>`;
      });
      return s + "</svg>";
    });
  }
  const table = (rows, cols) => rows.length ? `<table class="data"><thead><tr>${cols.map(([, h]) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map(([k]) => `<td>${esc(r[k])}</td>`).join("")}</tr>`).join("")}</tbody></table>` : "";
  $("#ledger").innerHTML = table(data.ledger, [["circuit", "Circuit"], ["qubits", "Qubits"], ["depth", "Depth"], ["cx", "CNOTs"], ["total_gates", "Gates"]]);
  $("#cost").innerHTML = table(data.cost, [["case", "Case"], ["n_valid", "Valid"], ["classical_checks", "Brute-force checks"], ["oracle_calls", "Oracle calls"], ["theory_success", "Theory success"]]);
}
