// Timetable Clash Oracle -- helpers, solving, the optimistic preview and section badges.
// One of the page's scripts in static/js/, loaded in order (01 .. 07) as deferred classic
// scripts that share one scope. All solving happens on the server (/api/solve -> backend/ Qiskit).

// ---------------------------------------------------------------- helpers
const short = (c) => (c.short || "").trim() || (c.name || "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 6).toUpperCase() || "?";
// each course keeps its colour when cards are reordered
const color = (i) => `var(--k${(S.courses[i]?.col ?? i) % 6})`;      // theme-aware course colour
// timetable tiles: a solid fill in the course's colour and the text colour that reads on it (4.5:1 or more)
const tileVars = (i) => { const k = (S.courses[i]?.col ?? i) % 6; return `--tf:var(--t${k});--tx:var(--x${k})`; };
const freeColour = () => { const used = new Set(S.courses.map((c) => c.col)); let k = 0; while (used.has(k)) k++; return k; };
const slotName = (o) => `${o[0]} · Slot ${o[1]}`;
const nPrefs = (r) => r.prefs.length + (r.prefs_b || []).length;
const slotTime = (s) => D.slots[s - 1].time;

function payload() {
  return {
    courses: S.courses.map((c) => Object.fromEntries(FIELDS.map((f) => [f, c[f] || ""]))),
    options: S.options,
    prefs: S.courses.map((c, i) => (c.pref === "A" ? i : -1)).filter((i) => i >= 0),
    prefs_b: S.courses.map((c, i) => (c.pref === "B" ? i : -1)).filter((i) => i >= 0),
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
// Every edit: show the change at once (optimistic preview computed here: rules, valid plans,
// the classical timetable), then ask the server for Grover's result 250 ms after the last edit.
function solve(note) {
  if (note) editNote = note;
  clearTimeout(timer);
  S.shown = null;
  const k = JSON.stringify(payload());
  const hit = CACHE.get(k);
  if (hit) {                                     // this exact problem was solved before: instant
    ++reqId; ctl?.abort();
    applyResult(structuredClone(hit), null);     // a copy: edits to the current result never reach the cache
    return;
  }
  preview();
  setStatus("busy", "Updating…");
  timer = setTimeout(runSolve, 250);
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
  } catch (e) {
    if (e.name === "AbortError" || id !== reqId) return;
    $("#error").hidden = false;
    $("#error").textContent = e.message;
    viewState("stale");
    $("#pill").textContent = `Not updated: ${e.message}`;          // the header status shows it in every section
    $("#pill").style.setProperty("--p", "var(--bad)");
    $("#answer").classList.remove("pending");
    setStatus("err", "Not updated: fix the problem shown below");
  }
}

function applyResult(data, ms) {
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
  for (const i of [1, 2]) if (TAB.near[i]) renderTab(i);   // sections near the viewport follow; the others draw when they get near
  notifyTabs(R, ms === 0);
  if (firstFinal) {
    firstFinal = false;
    performance.mark("first-result");
    (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(prefetch);
  }
}

// ---------------------------------------------------------------- optimistic preview (no server)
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

function localResult() {
  const n = S.courses.length;
  if (n < D.limits.min_courses || n > D.limits.max_courses) return null;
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

function preview() {
  const L = localResult();
  if (!L) return;
  R = L;
  viewState("pending");
  $("#answer").classList.add("pending");
  renderResult();
  if (TAB.near[1]) { renderOracle(); $("#circuit").classList.add("redrawing"); }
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
