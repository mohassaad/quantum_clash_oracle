// Timetable Clash Oracle -- helpers, manual runs (edits mark the result outdated), the current setup and section badges.
// One of the page's scripts in static/js/, loaded in order (01 .. 07) as deferred classic
// scripts that share one scope. All solving happens on the server (/api/solve -> backend/ Qiskit).

// ---------------------------------------------------------------- helpers
const short = (c) => (c.short || "").trim() || (c.name || "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 6).toUpperCase() || "?";
// each course keeps its colour when cards are reordered
const color = (i) => `var(--k${(S.courses[i]?.col ?? i) % 6})`;      // theme-aware course colour
// the result's courses keep the colours they had when it was run, whatever was edited since
const rcol = (i) => (R?._cols?.[i] ?? S.courses[i]?.col ?? i) % 6;
const rcolor = (i) => `var(--k${rcol(i)})`;
// timetable tiles: a solid fill in the course's colour and the text colour that reads on it (4.5:1 or more)
const tileVars = (i) => { const k = rcol(i); return `--tf:var(--t${k});--tx:var(--x${k})`; };
const freeColour = () => { const used = new Set(S.courses.map((c) => c.col)); let k = 0; while (used.has(k)) k++; return k; };
const slotName = (o) => `${o[0]} · Slot ${o[1]}`;
const nPrefs = (r) => r.prefs_at ? r.prefs_at.length : r.prefs.length + (r.prefs_b || []).length;

// ---------------------------------------------------------------- sections (Custom timetable)
// In Custom timetable mode each course can have its own 2 to 4 sections (a day and a slot each).
// A result with "layout" uses them: course i is the plan's bits offset .. offset+bits-1, read as a
// binary number (its section index). Without "layout" a plan has one bit per course (Slot A / B).
const SEC_LETTERS = "ABCD";
const sameTime = (a, b) => !!a && !!b && a[0] === b[0] && +a[1] === +b[1];
const secOf = (plan, i, r = R) => (r.layout ? parseInt(plan.substr(r.layout[i].offset, r.layout[i].bits), 2) : +plan[i]);
const codeOf = (plan, i, r = R) => (r.layout ? plan.substr(r.layout[i].offset, r.layout[i].bits) : plan[i]);
const timeOf = (plan, i, r = R) => (r.layout ? r.layout[i].sections[secOf(plan, i, r)] : r.options[+plan[i]]);
const sectionsOf = (i, r = R) => (r.layout ? r.layout[i].sections : r.options);
const planBits = (r = R) => (r.layout ? r.layout.reduce((n, c) => n + c.bits, 0) : r.courses.length);
const courseOfBit = (k, r = R) => (r?.layout ? r.layout.findIndex((c) => k >= c.offset && k < c.offset + c.bits) : k);
// a plan as each course's section letter ("BAD"), or its bits in the 2-slot model
const planName = (p, r = R) => (r.layout ? r.courses.map((_, i) => SEC_LETTERS[secOf(p, i, r)] ?? "?").join("") : p);
const planLabel = (p, r = R) => (r?.layout ? `${planName(p, r)} · ${p}` : p);
const multiMode = () => S.mode === "custom" && S.courses.some((c) => c.sections && !(c.sections.length === 2
  && sameTime(c.sections[0], S.options[0]) && sameTime(c.sections[1], S.options[1])));
const slotTime = (s) => D.slots[s - 1].time;

function payload() {
  const custom = S.mode === "custom";
  const extra = custom ? S.courses.map((c, i) => [i, SEC_LETTERS.indexOf(c.pref || "-")]).filter(([, k]) => k >= 2) : [];
  return {
    // Custom timetable: every course sends its own sections (the server treats "the two global slots
    // everywhere" exactly like before); Our example never does
    courses: S.courses.map((c) => ({ ...Object.fromEntries(FIELDS.map((f) => [f, c[f] || ""])),
      ...(custom && c.sections ? { sections: c.sections.map((t) => [t[0], +t[1]]) } : {}) })),
    options: S.options,
    prefs: S.courses.map((c, i) => (c.pref === "A" ? i : -1)).filter((i) => i >= 0),
    prefs_b: S.courses.map((c, i) => (c.pref === "B" ? i : -1)).filter((i) => i >= 0),
    ...(extra.length ? { prefs_extra: extra } : {}),
    disabled: S.disabled, extra: S.extra,
    rounds: S.autoRounds ? null : S.rounds, shots: S.shots, seed: S.seed, show_fixed: S.showFixed,
    curve: false,                 // the curve is loaded lazily by the Analysis section
  };
}

async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) {
    let msg = `Server error ${r.status}`;
    try { msg = (await r.json()).error || msg; } catch (e) { /* not JSON */ }
    throw new Error(msg);
  }
  return r;
}

// ---------------------------------------------------------------- solving
// Runs are manual: an edit never starts one. It changes the setup (S) at once (chips, rules, the
// IBM button follow), while the last result stays on screen, marked
// "Edited, press Run", until the next run. "Run on simulator" asks the server for Grover's result.
const runKey = () => JSON.stringify(payload());
const outdated = () => !!R && R._k !== runKey();            // the result shown was run for another setup
// the run in progress: busy "sim" | "ibm", the button pressed, and a token; Stop (or a new run) changes
// the token, so whatever the stopped run still does afterwards is dropped
const RUN = { busy: null, from: null, phase: null, token: null, seq: 0 };

function edited(note) {
  if (note) EDITS.push(note);
  renderRules();                                             // the current setup's rules (and the oracle)
  markOutdated();
  renderRunButtons();
}

// "Run on simulator": the cache answers at once for a problem seen before
async function simulate() {
  const k = runKey(), hit = CACHE.get(k);
  if (hit) { applyResult(structuredClone(hit), null); return true; }   // a copy: the cache keeps its own
  setStatus("busy", "Running on the simulator…");
  return runSolve();
}

async function runSim(note, from = "runSim") {
  if (RUN.busy || !setupCheck().ok) return false;
  if (note) EDITS.push(note);
  const tok = beginRun("sim", from);
  try { return await simulate(); }
  finally { endRun(tok); }                      // done or failed: the overlay always goes
}

// a run starts: both run buttons wait, the "Running" overlay shows at once (its Stop button focused)
function beginRun(kind, from) {
  RUN.busy = kind; RUN.from = from; RUN.phase = kind; RUN.token = ++RUN.seq;
  renderRunButtons();
  loaderShow();
  return RUN.token;
}

// the run with this token ends (from its own finally; an IBM job can take minutes, so never on a
// timer). A stopped run's token is already gone: nothing happens.
function endRun(tok) {
  if (tok !== RUN.token) return false;
  const from = RUN.from;
  RUN.busy = null; RUN.from = null; RUN.phase = null; RUN.token = null;
  loaderHide();
  renderRunButtons();
  (document.getElementById(from)?.matches("button") ? document.getElementById(from)
    : document.querySelector(`#${from} [data-ibm-run]`))?.focus({ preventScroll: true });
  return true;
}

// the "Running" overlay is modal while it shows: the page behind it can't be reached
const OVERLAY_INERT = ["header", "main", "#tabbar"];
function loaderShow() {
  document.getElementById("lga-loader-overlay").classList.add("show");
  for (const s of OVERLAY_INERT) document.querySelector(s).inert = true;
  document.getElementById("loaderStop").focus({ preventScroll: true });
}
function loaderHide() {
  document.getElementById("lga-loader-overlay").classList.remove("show");
  for (const s of OVERLAY_INERT) document.querySelector(s).inert = false;
}

// Stop (the overlay's button, or Esc): the page is usable again at once and keeps the result it had
// (still marked as outdated). The simulator request is aborted and its answer, if it still comes, is
// ignored (never cached, never shown). An IBM job is cancelled when IBM already has it; otherwise the
// page just stops waiting for it.
async function stopRun() {
  if (!RUN.busy) return;
  const kind = RUN.busy, phase = RUN.phase, job = hwJob;
  endRun(RUN.token);
  ++reqId; ctl?.abort();                        // a late simulator answer is dropped (runSolve checks reqId)
  markOutdated();
  if (!outdated()) setStatus("", "Run stopped");
  if (kind === "sim" || phase === "sim") { toast("Run stopped"); return; }   // nothing was sent to IBM
  clearTimeout(hwTimer);                        // stop waiting for the chip
  hwJob = null;
  hwSettle();
  renderHwJob(); renderIbm();
  if (!job?.id || !["connecting", "queued", "running"].includes(job.status)) { toast("Stopped. The IBM job may still finish."); return; }
  const out = await cancelHw(job.id);
  toast(out?.cancelled ? "Run stopped. IBM cancelled the job." : "Stopped. The IBM job may still finish.");
}

// can this setup be run at all? (the server checks again)
function setupCheck() {
  const n = S.courses.length;
  if (n < D.limits.min_courses || n > D.limits.max_courses) return { ok: false, why: `Use between ${D.limits.min_courses} and ${D.limits.max_courses} courses.` };
  const shorts = S.courses.map((c) => lc(short(c)));
  if (new Set(shorts).size !== shorts.length) return { ok: false, why: "Two courses have the same short name: give each one its own." };
  if (S.mode === "custom") {
    const dup = S.courses.find((c) => (c.sections || []).some((t, k) => c.sections.findIndex((u) => sameTime(u, t)) !== k));
    if (dup) return { ok: false, why: `${short(dup)} has two sections at the same time: give each section its own day and slot.` };
  }
  const d = multiMode() ? draft() : null;
  const q = d ? d.qubits : n + localRules().filter((r) => r.on).length;
  if (q > D.limits.max_qubits) return { ok: false, why: d
    ? `${q} qubits needed (${d.n_decision} for the courses' sections + ${d.checkers} checkers): the limit is ${D.limits.max_qubits}. Remove a section, a rule or a course.`
    : `${q} qubits: the simulator is limited to ${D.limits.max_qubits}. Remove some rules or courses.` };
  return { ok: true, why: `Run Grover for this setup on the simulator (${q} qubits, ${S.shots} shots)` };
}

// the last result stays visible after an edit, marked as outdated on the answer and the timetable
function markOutdated() {
  const out = outdated();
  for (const el of [$("#answer"), $("#ttView")]) el.classList.toggle("outdated", out);
  $("#ansOutdated").hidden = !out;
  $("#ttOutdated").hidden = !out;
  if (out) setStatus("", "Edited: this result is for the setup before your edits. Press Run on simulator to update it.");
}

// pending (Grover still running) or stale (error): shown on the timetable and in Analysis
function viewState(state) {
  for (const el of [$("#result"), $("#ttView")]) {
    el.classList.toggle("pending", state === "pending");
    el.classList.toggle("stale", state === "stale");
  }
}

function cacheSet(k, data) {
  CACHE.set(k, structuredClone(data));           // the cache keeps its own copy (rule clicks edit R in place)
  if (CACHE.size > 120) CACHE.delete(CACHE.keys().next().value);
}

async function runSolve() {
  const id = ++reqId;
  const body = payload(), k = JSON.stringify(body);
  ctl?.abort();                                  // a newer edit makes the older request useless
  ctl = new AbortController();
  const t0 = performance.now();
  try {
    const r = await fetch("/api/solve", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, theme: theme() }), signal: ctl.signal });       // theme: which drawing to start
    if (!r.ok) {
      let msg = `Server error ${r.status}`;
      try { msg = (await r.json()).error || msg; } catch (e) { /* not JSON */ }
      throw new Error(msg);
    }
    const data = await r.json();
    if (id !== reqId) return;
    data._k = k;
    cacheSet(k, data);
    applyResult(data, performance.now() - t0);
    return true;
  } catch (e) {
    if (e.name === "AbortError" || id !== reqId) return false;
    $("#error").hidden = false;
    $("#error").textContent = e.message;
    viewState("stale");
    $("#pill").textContent = `Not updated: ${e.message}`;          // the header status shows it in every section
    $("#pill").style.setProperty("--p", "var(--bad)");
    $("#answer").classList.remove("pending");
    setStatus("err", "Not updated: fix the problem shown below");
    return false;
  }
}

function applyResult(data, ms) {
  // the setup this result was run for: colours and course objects (edits after the run don't move them)
  data._cols = S.courses.map((c, i) => c.col ?? i);
  data._src = [...S.courses];
  editNote = EDITS.length > 2 ? `${EDITS.length} edits, the last: ${EDITS.at(-1)}` : EDITS.join("; ");
  EDITS.length = 0;
  prevR = lastFinal; R = data; lastFinal = data;
  $("#error").hidden = true;
  viewState(null);
  $("#answer").classList.remove("pending");
  renderResult();
  toastForResult(R);
  const on = R.rules.filter((r) => r.on).length;
  setStatus("ok", `Up to date · ${R.courses.length} courses · ${on} rule${on === 1 ? "" : "s"} · ${nPrefs(R)} preference${nPrefs(R) === 1 ? "" : "s"} · ${R.qubits} qubits · `
    + (ms === null ? "instant (seen before)" : ms === 0 ? "precomputed" : `${(ms / 1000).toFixed(2)} s`));
  renderRunStep();
  markOutdated();                                // an edit made while the run was out keeps the label
  for (const i of [1, 2]) if (TAB.near[i]) renderTab(i);   // sections near the viewport follow; the others draw when they get near
  notifyTabs(R, ms === 0);
  if (firstFinal) {
    firstFinal = false;
    performance.mark("first-result");
    (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(prefetch);
  }
}

// ---------------------------------------------------------------- the current setup, computed here (no server)
const RES = [["lecturer", "same lecturer"], ["group", "same student group"], ["room", "same room"]];
const sharedRes = (a, b) => RES.filter(([f]) => lc(a[f]) && lc(a[f]) === lc(b[f])).map(([, l]) => l);

function localRules() {
  const det = new Map(), out = [];
  S.courses.forEach((a, i) => S.courses.forEach((b, j) => {
    if (j > i) { const why = sharedRes(a, b); if (why.length) det.set(key([i, j]), why); }
  }));
  for (const [k, why] of det) out.push({ pair: k.split("-").map(Number), reasons: why, source: "auto", on: !S.disabled.some((p) => key(p) === k) });
  for (const p of S.extra) if (!det.has(key(p))) out.push({ pair: [...p], reasons: ["your rule"], source: "custom", on: true });
  return out.sort((x, y) => x.pair[0] - y.pair[0] || x.pair[1] - y.pair[1]);
}

// the current setup in the shape of a result (rules, courses, slots, valid plans): the Setup drawer's
// rules and the oracle panel show it, so they follow edits before any run
let draftMemo = { k: null, v: null };
function draft() {
  const k = runKey();
  if (draftMemo.k !== k) draftMemo = { k, v: localResult() };
  return draftMemo.v || R;
}

function localResult() {
  const n = S.courses.length;
  if (n < D.limits.min_courses || n > D.limits.max_courses) return null;
  if (multiMode()) return localMulti();
  const rules = localRules(), on = rules.filter((r) => r.on).map((r) => r.pair);
  const A = S.courses.map((c, i) => (c.pref === "A" ? i : -1)).filter((i) => i >= 0);
  const B = S.courses.map((c, i) => (c.pref === "B" ? i : -1)).filter((i) => i >= 0);
  const all = Array.from({ length: 2 ** n }, (_, i) => Array.from({ length: n }, (_, q) => (i >> q) & 1).join(""));
  const valid = all.filter((pl) => on.every(([a, b]) => pl[a] !== pl[b]) && A.every((q) => pl[q] === "0") && B.every((q) => pl[q] === "1"));
  const fixed = S.showFixed && S.mode !== "custom" ? D.fixed : [];
  const courses = S.courses.map((c, i) => ({ name: c.name, short: short(c), lecturer: c.lecturer, group: c.group, room: c.room,
    color: color(i), prefer: c.pref === "A", prefer_slot: c.pref || null }));
  const plans = {};
  for (const pl of all) {
    const ent = courses.map((c, i) => ({ ...c, day: S.options[+pl[i]][0], slot: S.options[+pl[i]][1] }))
      .concat(fixed.map((f) => ({ ...f, short: f.name })));
    const cl = [];
    for (let i = 0; i < ent.length; i++) for (let j = i + 1; j < ent.length; j++) {
      if (ent[i].day !== ent[j].day || ent[i].slot !== ent[j].slot) continue;
      const why = sharedRes(ent[i], ent[j]);
      if (why.length) cl.push([i, j, why]);
    }
    plans[pl] = cl;
  }
  return { pending: true, stage: A.length || B.length ? 2 : 1, courses, options: S.options.map((o) => [...o]), rules, prefs: A, prefs_b: B,
    qubits: n + on.length, n_states: 2 ** n, classical_checks: 2 ** n, valid, counts: {}, answer: null, answer_valid: false,
    rounds: lastFinal?.rounds ?? 0, best_rounds: null, success_rate: 0, theory: 0, random_guess: valid.length / 2 ** n,
    shots: S.shots, suggestions: lastFinal?.suggestions || [], fixed, plans, curve: null, circuit: null };
}

// the multislot model here, as backend/multislot.py does it: ceil(log2 K) qubits per course, a checker
// per rule whose courses share a time, one per 3-section course without a preference (unused code "11")
function localMulti() {
  const n = S.courses.length, rules = localRules(), on = rules.filter((r) => r.on).map((r) => r.pair);
  const secs = S.courses.map((c) => (c.sections || S.options).map((t) => [t[0], +t[1]]));
  let offset = 0;
  const layout = secs.map((s) => { const bits = Math.ceil(Math.log2(Math.max(2, s.length))); const c = { k: s.length, bits, offset, sections: s }; offset += bits; return c; });
  const nd = offset;
  const prefsAt = S.courses.map((c, i) => [i, SEC_LETTERS.indexOf(c.pref || "-")]).filter(([i, k]) => k >= 0 && k < secs[i].length);
  const prefMap = new Map(prefsAt);
  const checkers = [];
  for (const [a, b] of on) {
    const bad = [];
    secs[a].forEach((ta, ca) => secs[b].forEach((tb, cb) => { if (sameTime(ta, tb)) bad.push([ca, cb]); }));
    if (bad.length) checkers.push({ kind: "rule", pair: [a, b], bad });
  }
  secs.forEach((s, i) => { if (s.length === 3 && !prefMap.has(i)) checkers.push({ kind: "valid", course: i, unused: [3] }); });
  const enc = (choice) => choice.map((k, i) => k.toString(2).padStart(layout[i].bits, "0")).join("");
  const valid = [];
  let total = 1;
  for (const s of secs) total *= s.length;
  for (let idx = 0; idx < total; idx++) {
    const choice = [];
    let x = idx;
    for (const s of secs) { choice.push(x % s.length); x = Math.floor(x / s.length); }
    if (on.some(([a, b]) => sameTime(secs[a][choice[a]], secs[b][choice[b]]))) continue;
    if (prefsAt.some(([i, k]) => choice[i] !== k)) continue;
    valid.push(enc(choice));
  }
  valid.sort();
  const courses = S.courses.map((c, i) => ({ name: c.name, short: short(c), lecturer: c.lecturer, group: c.group, room: c.room,
    color: color(i), prefer: prefMap.has(i), prefer_slot: prefMap.has(i) ? SEC_LETTERS[prefMap.get(i)] : null }));
  return { pending: true, multislot: true, layout, checkerPlan: checkers, n_decision: nd, checkers: checkers.length,
    stage: prefsAt.length ? 2 : 1, courses, options: S.options.map((o) => [...o]), rules,
    prefs: prefsAt.filter(([, k]) => k === 0).map(([i]) => i), prefs_b: prefsAt.filter(([, k]) => k === 1).map(([i]) => i), prefs_at: prefsAt,
    qubits: nd + checkers.length, n_states: 2 ** nd, n_plans: total, classical_checks: total, valid, counts: {}, answer: null,
    answer_valid: false, rounds: 0, best_rounds: null, success_rate: 0, theory: 0, random_guess: valid.length / total,
    shots: S.shots, suggestions: [], fixed: [], plans: {}, curve: null, circuit: null,
    hasConstraints: prefsAt.length > 0 || checkers.some((c) => c.kind === "rule") };
}

let toastTimer = null;
function toast(html, action) {
  const el = $("#toast");
  el.innerHTML = html + (action ? ` <button type="button">${esc(action.label)}</button>` : "");
  el.classList.toggle("has-action", !!action);
  if (action) el.querySelector("button").addEventListener("click", () => { action.run(); el.classList.remove("show"); });
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show", "has-action"), action ? 5000 : 3500);
}

// ---------------------------------------------------------------- section badges
const BADGE = [0, 0, 0];
let seenCircuit = null;          // identity of the circuit the user has seen (theme-independent)
let notifiedCircuit = null;
function renderBadges(bumped) {
  for (const i of [1, 2]) {
    const el = document.querySelector(`.tb-badge[data-badge="${i}"]`), n = BADGE[i];
    el.textContent = n > 9 ? "9+" : String(n || 1);
    el.hidden = !n;
    const rowBadge = document.querySelector(`[data-rowbadge="${i}"]`);           // desktop: at the end of the row
    rowBadge.textContent = el.textContent;
    rowBadge.hidden = !n;
    document.querySelector(`[data-new="${i}"]`).textContent = n ? `, ${n} new` : "";
    if (i === bumped && n) { el.classList.remove("bump"); requestAnimationFrame(() => el.classList.add("bump")); }
  }
}
function bumpBadge(i) {
  if (TAB.idx === i) return;
  BADGE[i]++;
  renderBadges(i);
}
function clearBadge(i) {
  if (!BADGE[i]) return;
  BADGE[i] = 0;
  renderBadges();
}

// After a run: count new results for Analysis; when the new circuit drawing is ready, badge Circuit.
function notifyTabs(r, isBoot) {
  if (isBoot) { seenCircuit = r.circuit?.keys.dark ?? null; return; }
  bumpBadge(2);
  const id = r.circuit?.keys.dark;
  if (TAB.idx === 1 && id) seenCircuit = id;      // it is drawn right in front of the user
  if (!id || id === seenCircuit || TAB.idx === 1) return;
  getCircuit(r.circuit.keys[theme()]).then(() => {
    if (lastFinal !== r || TAB.idx === 1 || id === notifiedCircuit || id === seenCircuit) return;
    notifiedCircuit = id;
    bumpBadge(1);
    toast("New circuit ready, check the Circuit section", { label: "Open", run: () => TAB.select(1) });
  }).catch(() => {});
}

function toastForResult(r) {
  if (r.answer && r.answer_valid) toast(`Solved: <b>${esc(r.answer)}</b> · ${Math.round(100 * r.counts[r.answer] / r.shots)}% on the simulator`);
  else if (r.answer) toast(`Most frequent plan <b>${esc(r.answer)}</b> is not valid`);
  else if (!r.valid.length) toast("No valid timetable exists for these rules");
  else toast("Every plan works: nothing to search");
}

function setStatus(kind, text) {
  $("#status").className = "status " + (kind === "busy" ? "busy" : kind === "err" ? "err" : "");
  $("#statusText").textContent = text;
}
