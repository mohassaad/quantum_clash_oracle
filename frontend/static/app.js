// Timetable Clash Oracle -- page logic. All solving happens on the server (/api/solve -> backend/ Qiskit).
{
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (100 * x).toFixed(1) + "%";
const key = (p) => p[0] + "-" + p[1];
const FIELDS = ["name", "short", "lecturer", "group", "room"];

let D = null;                 // defaults from the server (days, slots, limits, colours)
let R = null, prevR = null;   // what is shown (may be a local preview) and the previous server result
let lastFinal = null;         // the latest result from the server
let reqId = 0, timer = null, editNote = "", ctl = null, firstFinal = true;
const CACHE = new Map();      // problem (payload JSON) -> server result, so going back is instant
const LAZY = { results: null, curves: new Map(), circuits: new Map() };
const S = { mode: "example", courses: [], options: [], disabled: [], extra: [], autoRounds: true, rounds: 2,
            shots: 1024, seed: 7, showFixed: false, view: "all", shown: null, hw: false };
let HWA = null, hwJob = null, hwTimer = null;   // real-hardware availability and the running job

// ---------------------------------------------------------------- suggestions (autocomplete)
// Known values = the project's data (from the server) + what this browser has typed before.
const MEM_KEY = "gucClashOracle.memory.v1";
const MEM_FIELDS = ["lecturer", "group", "room"];
let MEM = { courses: [], lecturer: [], group: [], room: [] };

function loadMem() {
  try {
    const m = JSON.parse(localStorage.getItem(MEM_KEY) || "null");
    if (m && typeof m === "object") {
      MEM = { courses: Array.isArray(m.courses) ? m.courses.filter((c) => c && c.name) : [] };
      for (const f of MEM_FIELDS) MEM[f] = Array.isArray(m[f]) ? m[f].map(String) : [];
    }
  } catch (e) { /* storage blocked: suggestions still work from the project data */ }
}
function saveMem() { try { localStorage.setItem(MEM_KEY, JSON.stringify(MEM)); } catch (e) { /* ignore */ } }
const lc = (v) => String(v || "").trim().toLowerCase();

function knownCourses() {
  const out = new Map();
  for (const c of [...MEM.courses, ...D.catalog.courses]) if (lc(c.name) && !out.has(lc(c.name))) out.set(lc(c.name), c);
  return out;
}
function knownValues(f, except = -1) {
  const seen = new Map();
  const cards = S.courses.filter((_, j) => j !== except).map((c) => c[f]);   // the box being typed in doesn't count
  for (const v of [...D.catalog[f], ...MEM[f], ...MEM.courses.map((c) => c[f]), ...cards]) {
    if (lc(v) && !seen.has(lc(v))) seen.set(lc(v), String(v).trim());
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// ---- live suggestion dropdown: recomputed on every keystroke, same in every browser
const AC = { input: null, items: [], active: -1, el: null };
const FIELD_LABEL = { name: "course", lecturer: "doctor", group: "student group", room: "room" };
const hl = (v, k, n) => esc(v.slice(0, k)) + "<mark>" + esc(v.slice(k, k + n)) + "</mark>" + esc(v.slice(k + n));
const initials = (v) => lc(v).split(/[\s\-&]+/).filter(Boolean).map((w) => w[0]).join("");

function acCandidates(f, i) {
  if (f === "name") {
    const mine = new Set(MEM.courses.map((c) => lc(c.name)));
    return [...knownCourses().values()].map((c) => ({
      value: c.name, short: c.short || "", mine: mine.has(lc(c.name)),
      detail: [c.lecturer, c.group, c.room].filter(Boolean).join(" · "),
    }));
  }
  const fromProject = new Set(D.catalog[f].map(lc));
  return knownValues(f, i).map((v) => {
    const users = S.courses.filter((c, j) => j !== i && lc(c[f]) === lc(v)).map(short);
    return { value: v, mine: !fromProject.has(lc(v)),
             detail: users.length ? `also ${users.join(", ")}: they would clash` : "" };
  });
}

function acMatch(item, q) {
  if (!q) return { score: 5, html: esc(item.value) };
  const v = item.value, k = lc(v).indexOf(q);
  if (k === 0) return { score: 0, html: hl(v, 0, q.length) };
  if (k > 0) return { score: /[\s\-.(&]/.test(v[k - 1]) ? 1 : 2, html: hl(v, k, q.length) };
  if (initials(v).startsWith(q) || (item.short && lc(item.short).startsWith(q))) return { score: 3, html: esc(v), why: `matches “${q}”` };
  return null;
}

function acUpdate(input) {
  const i = +input.dataset.i, f = input.dataset.f, q = lc(input.value);
  const rows = acCandidates(f, i)
    .map((it) => ({ ...it, m: acMatch(it, q) }))
    .filter((r) => r.m && !(q && lc(r.value) === q))
    .sort((a, b) => a.m.score - b.m.score || b.mine - a.mine || a.value.localeCompare(b.value))
    .slice(0, 8);
  AC.input = input; AC.items = rows; AC.active = rows.length && q ? 0 : -1;
  if (!AC.el) { AC.el = document.createElement("ul"); AC.el.className = "ac"; AC.el.id = "ac-list"; AC.el.setAttribute("role", "listbox"); }
  if (!rows.length && !(q.length >= 2 && !acCandidates(f, i).some((r) => lc(r.value) === q))) { acClose(); return; }
  AC.el.innerHTML = rows.length
    ? rows.map((r, k) => `<li role="option" id="ac-${k}" data-k="${k}" aria-selected="${k === AC.active}">
        <span class="acv">${r.m.html}${r.mine ? `<span class="tag">yours</span>` : ""}</span>
        ${r.detail || r.m.why ? `<span class="sub">${esc([r.m.why, r.detail].filter(Boolean).join(" · "))}</span>` : ""}</li>`).join("")
    : `<li class="none" aria-disabled="true">New ${FIELD_LABEL[f]}: “${esc(input.value.trim())}” will be remembered for next time</li>`;
  input.parentElement.appendChild(AC.el);
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "ac-list");
  acMark();
}

function acMark() {
  AC.el?.querySelectorAll("li[data-k]").forEach((li) => li.setAttribute("aria-selected", +li.dataset.k === AC.active));
  if (AC.input) {
    if (AC.active >= 0) AC.input.setAttribute("aria-activedescendant", "ac-" + AC.active);
    else AC.input.removeAttribute("aria-activedescendant");
  }
  AC.el?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
}

function acClose() {
  AC.el?.remove();
  if (AC.input) { AC.input.setAttribute("aria-expanded", "false"); AC.input.removeAttribute("aria-activedescendant"); }
  AC.items = []; AC.active = -1;
}

function acPick(k) {
  const it = AC.items[k], input = AC.input;
  if (!it || !input) return;
  const i = +input.dataset.i, f = input.dataset.f, c = S.courses[i];
  input.value = it.value;
  c[f] = it.value;
  acClose();
  if (f === "name") {
    c._filledFrom = null;
    renderRulePickers();
    if (!maybeAutofill(i)) solve(`${short(c)}: picked course ${it.value}`);
  } else {
    solve(`${short(c)}: ${FIELD_LABEL[f]} set to ${it.value}`);
  }
  remember(i);
}

function acKey(ev) {
  if (!AC.el?.isConnected || AC.input !== ev.target) {
    if (ev.key === "ArrowDown") { acUpdate(ev.target); ev.preventDefault(); }
    return;
  }
  const n = AC.items.length;
  if (ev.key === "ArrowDown" && n) { AC.active = (AC.active + 1) % n; acMark(); ev.preventDefault(); }
  else if (ev.key === "ArrowUp" && n) { AC.active = (AC.active - 1 + n) % n; acMark(); ev.preventDefault(); }
  else if (ev.key === "Enter" && AC.active >= 0) { acPick(AC.active); ev.preventDefault(); }
  else if (ev.key === "Escape") { acClose(); ev.preventDefault(); ev.stopPropagation(); }   // Esc closes the list, not the drawer
}

function renderMemory() {
  const mine = MEM.courses.length + MEM_FIELDS.reduce((n, f) => n + MEM[f].length, 0);
  $("#memoryText").textContent = `Suggestions: ${knownCourses().size} courses, ${knownValues("lecturer").length} doctors` + (mine ? ` · ${mine} remembered from you` : "");
  $("#forget").hidden = !mine;
}

function remember(i) {
  const c = S.courses[i];
  if (!c) return;
  const project = new Map(D.catalog.courses.map((x) => [lc(x.name), x]));
  for (const f of MEM_FIELDS) {
    const v = String(c[f] || "").trim();
    if (v && !D.catalog[f].some((x) => lc(x) === lc(v)) && !MEM[f].some((x) => lc(x) === lc(v))) MEM[f] = [v, ...MEM[f]].slice(0, 100);
  }
  const name = String(c.name || "").trim();
  if (name && !/^course \d+$/i.test(name)) {
    const rec = { name, short: String(c.short || "").trim(), lecturer: String(c.lecturer || "").trim(), group: String(c.group || "").trim(), room: String(c.room || "").trim() };
    const p = project.get(lc(name));
    const same = p && MEM_FIELDS.every((f) => lc(p[f]) === lc(rec[f]));
    MEM.courses = MEM.courses.filter((x) => lc(x.name) !== lc(name));
    if (!same) MEM.courses = [rec, ...MEM.courses].slice(0, 100);
  }
  saveMem();
  renderMemory();
}

function uniqueShort(wanted, i) {
  const base = String(wanted || "").trim() || short({ name: S.courses[i].name });
  const taken = new Set(S.courses.filter((_, j) => j !== i).map((c) => lc(short(c))));
  let s = base, n = 2;
  while (taken.has(lc(s))) s = base + n++;
  return s;
}

// If the name is a known course, fill in its doctor, group and room (with undo).
function maybeAutofill(i) {
  const c = S.courses[i];
  const k = knownCourses().get(lc(c.name));
  if (!k || c._filledFrom === lc(c.name)) return false;
  const changes = MEM_FIELDS.filter((f) => k[f] && lc(k[f]) !== lc(c[f]));
  if (!changes.length) return false;
  c._undo = Object.fromEntries(["short", ...MEM_FIELDS].map((f) => [f, c[f]]));
  for (const f of changes) c[f] = k[f];
  c.short = uniqueShort(k.short, i);
  c._filledFrom = lc(c.name);
  const card = document.querySelector(`#drawerBody .course[data-ci="${i}"]`);
  renderChips();
  for (const f of ["short", ...MEM_FIELDS]) { const el = card?.querySelector(`[data-f="${f}"]`); if (el) el.value = c[f]; }
  const note = card?.querySelector(".filled");
  if (note) {
    note.innerHTML = `Filled ${changes.map((f) => (f === "lecturer" ? "doctor" : f)).join(", ")} from the saved course “${esc(k.name)}”. <button type="button" class="link" data-undo="${i}">Undo</button>`;
    note.hidden = false;
  }
  renderRulePickers();
  solve(`Filled ${short(c)} from the saved course ${k.name}`);
  return true;
}

// ---------------------------------------------------------------- helpers
const short = (c) => (c.short || "").trim() || (c.name || "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 6).toUpperCase() || "?";
// each course keeps its colour when cards are reordered
const color = (i) => `var(--k${(S.courses[i]?.col ?? i) % 6})`;      // theme-aware course colour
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
    curve: false,                 // the curve is loaded lazily by the Analysis tab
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
    applyResult(hit, null);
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
  CACHE.set(k, data);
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
    $("#pill").textContent = `Not updated: ${e.message}`;          // the header status shows it on every tab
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
  if (TAB.idx) renderTab(TAB.idx);               // the open tab follows; hidden ones render when opened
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
  if (TAB.idx === 1) { renderOracle(); $("#circuit").classList.add("redrawing"); }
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

// ---------------------------------------------------------------- tab badges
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
  if (!id || id === seenCircuit || TAB.idx === 1) return;
  getCircuit(r.circuit.keys[theme()]).then(() => {
    if (lastFinal !== r || TAB.idx === 1 || id === notifiedCircuit || id === seenCircuit) return;
    notifiedCircuit = id;
    bumpBadge(1);
    toast("New circuit ready, check the Circuit tab", { label: "Open", run: () => TAB.select(1) });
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

// ---------------------------------------------------------------- problem panel
const GRIP = `<svg viewBox="0 0 10 16" aria-hidden="true"><circle cx="2.5" cy="3" r="1.3"/><circle cx="7.5" cy="3" r="1.3"/><circle cx="2.5" cy="8" r="1.3"/><circle cx="7.5" cy="8" r="1.3"/><circle cx="2.5" cy="13" r="1.3"/><circle cx="7.5" cy="13" r="1.3"/></svg>`;
const PENCIL = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.2 2.3l2.5 2.5-8 8-3.1.6.6-3.1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;

function renderCourses() {
  renderChips();
  renderDrawer();
  renderMemory();
  $("#addCourse").disabled = S.courses.length >= D.limits.max_courses;
  $("#addCourse").textContent = S.courses.length >= D.limits.max_courses ? `Max ${D.limits.max_courses} courses` : "+ Add course";
  renderRulePickers();
}

// compact chips: drag handle, colour edge, short name, edit
function renderChips() {
  $("#courses").innerHTML = S.courses.map((c, i) => `
    <div class="chip" style="--c:${color(i)}" data-ci="${i}" role="listitem" title="Drag onto a timetable cell, or click the name and then a cell">
      <button type="button" class="handle" data-drag="${i}" aria-label="Move ${esc(short(c))}: drag to reorder or onto the timetable; arrow keys reorder"
        title="Drag onto a timetable cell, or along the row to reorder">${GRIP}</button>
      <button type="button" class="chip-name" data-pick="${i}" aria-pressed="${PICK === c}" title="${esc(c.name)}: click, then click a timetable cell">${esc(short(c))}</button>
      <button type="button" class="chip-edit" data-edit="${i}" aria-label="Edit ${esc(short(c))}" title="Edit">${PENCIL}</button>
    </div>`).join("");
}

// ---------------------------------------------------------------- click to place (fallback for dragging)
let PICK = null;                 // the course selected for placing (follows it if cards are reordered)
function setPick(c) {
  PICK = c && S.courses.includes(c) ? c : null;
  renderChips();
  $("#ttView").classList.toggle("picking", !!PICK);
  document.querySelectorAll("#timetable td[data-cell]").forEach((td) => { if (PICK) td.tabIndex = 0; else td.removeAttribute("tabindex"); });
  $("#pickHint").textContent = PICK ? `Now click a cell for ${short(PICK)} (Esc to cancel).` : "";   // the general hint is the row's tooltip
}
function placePicked(cell) {
  if (!PICK || !cell) return;
  const [day, slot] = cell.dataset.cell.split("|"), c = PICK;
  setPick(null);
  askSlot(cell, day, +slot, c);
}

// ---------------------------------------------------------------- course drawer
const DRAWER = { course: null, opener: null };
function courseCard(c, i) {
  return `
    <div class="course" style="--c:${color(i)}" data-ci="${i}">
      <label class="field"><span>Course name</span><span class="acwrap"><input type="text" class="name" data-i="${i}" data-f="name" value="${esc(c.name)}" maxlength="60"
        data-ac role="combobox" aria-autocomplete="list" aria-expanded="false" autocomplete="off" spellcheck="false"></span></label>
      <label class="field"><span>Short name</span><input type="text" class="short" data-i="${i}" data-f="short" value="${esc(c.short)}" placeholder="${esc(short({ name: c.name }))}" maxlength="12"></label>
      ${["lecturer", "group", "room"].map((f) => `<label class="field"><span>${{ lecturer: "Doctor", group: "Student group", room: "Room" }[f]}</span>
        <span class="acwrap"><input type="text" data-i="${i}" data-f="${f}" value="${esc(c[f])}" maxlength="60"
          data-ac role="combobox" aria-autocomplete="list" aria-expanded="false" autocomplete="off" spellcheck="false"></span></label>`).join("")}
      <div class="filled" hidden></div>
      <div class="field"><span>Preference</span><div class="seg pref" role="group" aria-label="Preference for ${esc(short(c))}">
        ${[["", "None"], ["A", "Slot A"], ["B", "Slot B"]].map(([v, label]) => `<button type="button" data-prefset="${i}" data-v="${v}"
          aria-pressed="${(c.pref || "") === v}" title="${v ? "Prefers " + esc(slotName(S.options[v === "A" ? 0 : 1])) : "No preference: either slot is fine"}">${label}</button>`).join("")}
      </div></div>
      <button type="button" class="remove" data-del="${i}" ${S.courses.length <= D.limits.min_courses ? "disabled" : ""}>Remove this course</button>
    </div>`;
}

function renderDrawer() {
  if (!DRAWER.course) return;
  const i = S.courses.indexOf(DRAWER.course);
  if (i < 0) { closeDrawer(); return; }
  acClose();
  $("#drawerTitle").textContent = short(DRAWER.course);
  $("#drawerBody").innerHTML = courseCard(DRAWER.course, i);
}

function openDrawer(i, opener) {
  DRAWER.course = S.courses[i];
  DRAWER.opener = opener || null;
  renderDrawer();
  const d = $("#drawer");
  d.inert = false;
  d.classList.add("open");
  $("#drawerScrim").classList.add("on");
  for (const el of [$("header"), $("main"), $("#tabbar")]) el.inert = true;   // keep focus in the drawer
  setTimeout(() => $("#drawerBody input.name")?.focus(), 30);
}

function closeDrawer() {
  if (!DRAWER.course) return;
  const c = DRAWER.course;
  DRAWER.course = null;
  acClose();
  const d = $("#drawer");
  d.classList.remove("open");
  d.inert = true;
  $("#drawerScrim").classList.remove("on");
  for (const el of [$("header"), $("main"), $("#tabbar")]) el.inert = false;
  const i = S.courses.indexOf(c);
  (i >= 0 ? document.querySelector(`[data-edit="${i}"]`) : $("#addCourse"))?.focus();
}

function renderRulePickers() {
  const opts = S.courses.map((c, i) => `<option value="${i}">${esc(short(c))}</option>`).join("");
  const a = $("#ruleA").value, b = $("#ruleB").value;
  $("#ruleA").innerHTML = opts; $("#ruleB").innerHTML = opts;
  $("#ruleA").value = a && +a < S.courses.length ? a : "0";
  $("#ruleB").value = b && +b < S.courses.length ? b : "1";
}

function renderRules() {
  if (!R) return;
  const names = S.courses.map(short);
  $("#rules").innerHTML = R.rules.length ? R.rules.map((r) => {
    const [a, b] = r.pair;
    const label = `${esc(names[a] ?? "?")} ≠ ${esc(names[b] ?? "?")}`;
    return `<button type="button" class="rule ${r.on ? "on" : "off"}" data-rule="${key(r.pair)}" data-src="${r.source}"
      aria-pressed="${r.on}" title="${r.source === "custom" ? "Click to delete this rule" : "Click to switch this rule " + (r.on ? "off" : "on")}">
      <b>${label}</b><small>${esc(r.reasons.join(", "))}${r.source === "custom" ? " · click to delete" : r.on ? "" : " · switched off"}</small></button>`;
  }).join("") : `<span class="empty">No two courses share a lecturer, group or room, so nothing clashes yet. Add a rule below.</span>`;
  renderOracle();
}

function renderOracle() {
  if (!R) return;
  const names = S.courses.map(short), n = R.courses.length;
  let q = n;
  const rows = R.rules.map((r) => {
    const [a, b] = r.pair;
    const qn = r.on ? `q${q++}` : "off";
    return `<button type="button" class="rule oracle-q ${r.on ? "on" : "off"}" data-rule="${key(r.pair)}" data-src="${r.source}" aria-pressed="${r.on}">
      <span class="q">${qn}</span><span><b>${esc(names[a] ?? "?")} ≠ ${esc(names[b] ?? "?")}</b> <small>${esc(r.reasons.join(", "))}${r.source === "custom" ? " · click to delete" : ""}</small></span></button>`;
  }).join("");
  const prefs = R.courses.map((c, i) => (c.prefer_slot ? `<b>${esc(names[i] ?? c.short)}</b> prefers slot ${c.prefer_slot}` : "")).filter(Boolean);
  $("#oracle").innerHTML = (rows ? `<div class="rules">${rows}</div>` : `<p class="empty">No rules yet: the oracle has no checker qubits.</p>`)
    + `<p class="oracle-prefs">${prefs.length ? "Preferences (extra controls on the phase flip): " + prefs.join(", ") + "." : "No preferences: stage 1 (hard rules only)."}</p>`;
}

function removeCourse(i) {
  const remap = (list) => list.filter((p) => !p.includes(i)).map((p) => p.map((x) => (x > i ? x - 1 : x)));
  S.courses.splice(i, 1);
  S.disabled = remap(S.disabled);
  S.extra = remap(S.extra);
  renderCourses();
  solve("Removed a course");
}

// ---------------------------------------------------------------- moving courses (reorder, drop on the timetable)
function moveCourse(from, to) {
  if (from === to || to < 0 || to >= S.courses.length) return false;
  const order = S.courses.map((_, i) => i);
  order.splice(to, 0, order.splice(from, 1)[0]);
  const newIndex = new Map(order.map((old, k) => [old, k]));
  const remap = (list) => list.map(([a, b]) => { const x = newIndex.get(a), y = newIndex.get(b); return [Math.min(x, y), Math.max(x, y)]; });
  S.courses = order.map((old) => S.courses[old]);
  S.disabled = remap(S.disabled);
  S.extra = remap(S.extra);
  return true;
}

function setCandidate(bit, day, slot) {
  const other = S.options[1 - bit];
  if (other[0] === day && other[1] === slot) S.options[1 - bit] = [...S.options[bit]];   // dropped on the other slot: swap
  S.options[bit] = [day, slot];
  for (const b of [0, 1]) $("#opt" + b).value = S.options[b].join("|");
  renderCourses();
  solve(`${slotName(S.options[bit])} is now Slot ${"AB"[bit]}`);
}

const DRAG = { on: false };
function dragStart(ev, i) {
  const card = ev.target.closest(".chip");
  Object.assign(DRAG, { on: false, i, id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, card, ghost: null, target: null, raf: 0, x: ev.clientX, y: ev.clientY });
  ev.target.closest(".handle").setPointerCapture(ev.pointerId);
}
function dragBegin() {
  const c = S.courses[DRAG.i];
  const g = document.createElement("div");
  g.className = "drag-ghost";
  g.style.setProperty("--c", color(DRAG.i));
  g.innerHTML = `<b>${esc(c.name || short(c))}</b><span>Drop on a course to reorder, or on a timetable cell</span>`;
  document.body.appendChild(g);
  DRAG.ghost = g; DRAG.on = true;
  DRAG.card.classList.add("dragging");
  document.body.classList.add("is-dragging");
}
function dragClearTarget() {
  document.querySelectorAll(".drop-before,.drop-after,.drop-cell").forEach((e) => e.classList.remove("drop-before", "drop-after", "drop-cell"));
}
function dragFrame() {
  DRAG.raf = 0;
  if (!DRAG.on) return;
  DRAG.ghost.style.transform = `translate3d(${DRAG.x + 14}px,${DRAG.y + 10}px,0)`;
  const el = document.elementFromPoint(DRAG.x, DRAG.y);
  const card = el?.closest("#courses .chip"), cell = el?.closest("td[data-cell]");
  dragClearTarget();
  DRAG.target = null;
  if (card && card !== DRAG.card) {
    const r = card.getBoundingClientRect(), after = DRAG.x > r.left + r.width / 2;
    card.classList.add(after ? "drop-after" : "drop-before");
    DRAG.target = { kind: "course", i: +card.dataset.ci, after };
  } else if (cell) {
    cell.classList.add("drop-cell");
    DRAG.target = { kind: "cell", cell };
  }
  // scroll the page when the pointer is near the top or bottom edge
  const edge = 70, dy = DRAG.y < edge ? -12 : DRAG.y > innerHeight - edge ? 12 : 0;
  if (dy) { scrollBy(0, dy); DRAG.raf = requestAnimationFrame(dragFrame); }
}
function dragMove(ev) {
  if (ev.pointerId !== DRAG.id || DRAG.i === undefined) return;
  DRAG.x = ev.clientX; DRAG.y = ev.clientY;
  if (!DRAG.on && Math.hypot(ev.clientX - DRAG.x0, ev.clientY - DRAG.y0) > 4) dragBegin();
  if (DRAG.on && !DRAG.raf) DRAG.raf = requestAnimationFrame(dragFrame);
}
function dragEnd(ev, cancel = false) {
  if (DRAG.i === undefined || (ev && ev.pointerId !== DRAG.id)) return;
  cancelAnimationFrame(DRAG.raf);
  const { on, target, i } = DRAG;
  DRAG.ghost?.remove();
  DRAG.card?.classList.remove("dragging");
  document.body.classList.remove("is-dragging");
  dragClearTarget();
  Object.assign(DRAG, { on: false, i: undefined, ghost: null });
  if (!on || cancel || !target) return;
  if (target.kind === "course") {
    let to = target.i + (target.after ? 1 : 0);
    if (i < to) to -= 1;
    const name = short(S.courses[i]);
    if (moveCourse(i, to)) { renderCourses(); solve(`Moved ${name} to position ${to + 1}`); }
  } else {
    const [day, slot] = target.cell.dataset.cell.split("|");
    askSlot(target.cell, day, +slot, S.courses[i]);
  }
}

function askSlot(cell, day, slot, course) {
  closeAsk();
  const r = cell.getBoundingClientRect();
  const pop = document.createElement("div");
  pop.className = "ask"; pop.id = "ask"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Use this cell as a candidate slot");
  const isA = S.options[0][0] === day && S.options[0][1] === slot, isB = S.options[1][0] === day && S.options[1][1] === slot;
  pop.innerHTML = `<p>Use <b>${esc(day)} · Slot ${slot}</b> (for ${esc(short(course))}) as the shared slot:</p>
    <div class="ask-row"><button type="button" class="btn" data-bit="0" ${isA ? "disabled" : ""}>Slot A${isA ? " (already)" : ""}</button>
    <button type="button" class="btn" data-bit="1" ${isB ? "disabled" : ""}>Slot B${isB ? " (already)" : ""}</button>
    <button type="button" class="link" data-bit="x">Cancel</button></div>`;
  document.body.appendChild(pop);
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  pop.style.top = (r.bottom + h + 8 < innerHeight - 120 ? r.bottom + 6 : Math.max(8, r.top - h - 6)) + "px";
  pop.addEventListener("click", (e) => {
    const b = e.target.closest("[data-bit]");
    if (!b) return;
    closeAsk();
    if (b.dataset.bit !== "x") setCandidate(+b.dataset.bit, day, slot);
  });
  pop.querySelector("button:not([disabled])")?.focus();
}
function closeAsk() { $("#ask")?.remove(); }

// ---------------------------------------------------------------- result
function renderResult() {
  renderAnswer();
  if (!R.pending) {
    renderChanges();
    $("#tips").innerHTML = R.suggestions.map((t) => `<div class="tip ${t.level}">${esc(t.text)}</div>`).join("");
  }
  renderMetrics();
  renderRules();
  renderViews();
  renderTimetable();
}

// Circuit and Analysis are rendered only when their tab is open (and prefetched once after the first solve)
function renderTab(i) {
  clearBadge(i);
  if (!R) return;
  if (i === 1) {
    renderOracle();
    if (!R.pending) { showCircuit(); seenCircuit = R.circuit?.keys.dark ?? null; }
  }
  if (i === 2 && !R.pending) { renderCounts(); showCurve(); showResults(); }
}

function prefetch() {
  if (!LAZY.results) fetch("/api/results").then((r) => r.json()).then((d) => { LAZY.results = d; if (TAB.idx === 2) showResults(); }).catch(() => {});
  if (lastFinal) {
    getCurve(lastFinal).catch(() => {});
    if (lastFinal.circuit) getCircuit(lastFinal.circuit.keys[theme()]).catch(() => {});
  }
}

// Odometer: each digit is a reel (0, 1, ?) that scrolls vertically. When the number of digits
// changes, new digits fade in and the closing ket slides to its new place (FLIP), so the width
// animates with transforms only and the layout changes once, before the animation starts.
function renderBits(bits) {
  const box = $("#bits");
  let digits = box.querySelector(".digits");
  const first = !digits;
  if (first) {
    box.innerHTML = `<span class="ket">|</span><span class="digits"></span><span class="ket ketr">⟩</span>`;
    digits = box.querySelector(".digits");
  }
  box.setAttribute("aria-label", bits ? `Grover's answer: ${bits}` : "No answer");
  const ketr = box.querySelector(".ketr");
  const x0 = ketr.getBoundingClientRect().left;
  const want = bits ? [...bits] : ["?"];
  const have = [...digits.children];
  while (have.length > want.length) have.pop().remove();
  for (let k = have.length; k < want.length; k++) {
    const d = document.createElement("span");
    d.className = "dg" + (first ? "" : " enter");
    d.setAttribute("aria-hidden", "true");
    d.innerHTML = `<span class="reel"><span>0</span><span>1</span><span>?</span></span>`;
    d.style.setProperty("--b", want[k] === "1" ? 1 : want[k] === "?" ? 2 : 0);
    digits.appendChild(d);
    have.push(d);
  }
  want.forEach((ch, k) => {
    const d = have[k];
    d.style.setProperty("--d", `${Math.min(k, 6) * 8}ms`);           // small stagger: the last digit ends by 248 ms
    d.style.setProperty("--c", `var(--d${(S.courses[k]?.col ?? k) % 6})`);   // each digit in its course's colour
    d.style.setProperty("--b", ch === "1" ? 1 : ch === "?" ? 2 : 0);
  });
  if (first || reduceMotion.matches) return;
  const dx = x0 - ketr.getBoundingClientRect().left;
  if (dx) {
    ketr.style.transition = "none";
    ketr.style.transform = `translate3d(${dx}px,0,0)`;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    ketr.style.transition = ""; ketr.style.transform = "";
    digits.querySelectorAll(".enter").forEach((d) => d.classList.remove("enter"));
  }));
}

function renderAnswer() {
  const pill = $("#pill");
  if (R.pending) {                                   // keep the last answer, dimmed, until Grover's arrives
    pill.textContent = R.valid.length ? "Searching with Grover…" : "No plan obeys every rule";
    pill.style.setProperty("--p", R.valid.length ? "var(--mute)" : "var(--bad)");
    return;
  }
  renderBits(R.answer);
  if (R.answer && R.answer_valid) { pill.textContent = `Valid timetable, found in ${Math.round(100 * R.counts[R.answer] / R.shots)}% of shots`; pill.style.setProperty("--p", "var(--accent)"); }
  else if (R.answer) { pill.textContent = "Most frequent plan is not valid"; pill.style.setProperty("--p", "var(--bad)"); }
  else if (!R.valid.length) { pill.textContent = "No valid timetable exists"; pill.style.setProperty("--p", "var(--bad)"); }
  else { pill.textContent = "Every plan works: nothing to search"; pill.style.setProperty("--p", "var(--mute)"); }
}

function summary(r) {
  return {
    "Grover's answer": r.answer || "none",
    "Valid plans": `${r.valid.length} of ${r.n_states}` + (r.valid.length && r.valid.length <= 4 ? ` (${r.valid.join(", ")})` : ""),
    "Active rules": r.rules.filter((x) => x.on).length,
    "Preferences": nPrefs(r),
    "Qubits": r.qubits,
    "Rounds": r.rounds,
    "Success rate": r.counts && Object.keys(r.counts).length ? pct(r.success_rate) : "—",
  };
}

function renderChanges() {
  const box = $("#changes");
  if (!prevR) { box.hidden = true; return; }
  const a = summary(prevR), b = summary(R);
  const diff = Object.keys(b).filter((k) => String(a[k]) !== String(b[k]));
  const what = editNote ? `<b>${esc(editNote)}.</b> ` : "";
  editNote = "";
  if (!diff.length) {
    box.innerHTML = `${what}The result is the same as before: this edit doesn't change which plans are valid, so Grover finds the same answer.`;
  } else {
    box.innerHTML = `${what}What changed:<ul>${diff.map((k) => `<li>${esc(k)}: ${esc(a[k])} → <b>${esc(b[k])}</b></li>`).join("")}</ul>`;
  }
  box.hidden = false;
}

function renderMetrics() {
  const ran = Object.keys(R.counts).length > 0;
  const sk = `<span class="sk" aria-hidden="true"></span>`;
  if (R.pending) {                                   // classical numbers now, Grover's numbers when they arrive
    const m = [
      ["Success rate", sk, "Grover is running"],
      ["Valid plans", esc(`${R.valid.length} of ${R.n_states}`), esc(`random guess ${pct(R.random_guess)}`)],
      ["Oracle calls", sk, esc(`brute force checks ${R.classical_checks}`)],
      ["Qubits", esc(R.qubits), esc(`${R.courses.length} courses + ${R.rules.filter((r) => r.on).length} checkers`)],
    ];
    $("#metrics").innerHTML = m.map(([k, v, t]) => `<div class="metric"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${t}</div></div>`).join("");
    return;
  }
  const m = [
    ["Success rate", ran ? pct(R.success_rate) : "—", ran ? `theory ${pct(R.theory)}` : "Grover did not run"],
    ["Valid plans", `${R.valid.length} of ${R.n_states}`, `random guess ${pct(R.random_guess)}`],
    ["Oracle calls", ran ? R.rounds : "—", ran ? `${R.best_rounds} is best · brute force checks ${R.classical_checks}` : `brute force checks ${R.classical_checks}`],
    ["Qubits", R.qubits, `${R.courses.length} courses + ${R.rules.filter((r) => r.on).length} checkers`],
  ];
  $("#metrics").innerHTML = m.map(([k, v, s]) => `<div class="metric"><div class="k">${k}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`).join("");
}

// ---------------------------------------------------------------- timetable
function entriesFor(plan) {
  const out = R.courses.map((c, i) => ({ ...c, day: R.options[+plan[i]][0], slot: R.options[+plan[i]][1], decision: true, i }));
  return out.concat(R.fixed.map((f) => ({ ...f, short: f.name, decision: false })));
}

function renderViews() {
  const all = entriesFor(R.answer || "0".repeat(R.courses.length));
  const groups = [["group", "Student group"], ["lecturer", "Lecturer"], ["room", "Room"]];
  let html = `<option value="all">Everyone</option>`;
  for (const [f, label] of groups) {
    const vals = [...new Set(all.map((e) => e[f]).filter(Boolean))].sort();
    html += `<optgroup label="${label}">${vals.map((v) => `<option value="${esc(f + ":" + v)}">${esc(v)}</option>`).join("")}</optgroup>`;
  }
  $("#view").innerHTML = html;
  $("#view").value = [...$("#view").options].some((o) => o.value === S.view) ? S.view : "all";
  S.view = $("#view").value;
}

function currentPlan() {
  if (S.shown && R.plans[S.shown]) return S.shown;
  if (R.answer) return R.answer;
  if (R.pending && lastFinal?.answer && R.valid.includes(lastFinal.answer)) return lastFinal.answer;
  if (R.valid.length) return R.valid[0];
  return "0".repeat(R.courses.length);
}

// every plan, valid ones first; inside each group the most measured first, then in bit order
function planOrder() {
  const n = (p) => R.counts[p] || 0;
  const all = Object.keys(R.plans);
  const by = (a, b) => n(b) - n(a) || a.localeCompare(b);
  return [...all.filter((p) => R.valid.includes(p)).sort(by), ...all.filter((p) => !R.valid.includes(p)).sort(by)];
}

function renderPlanSwitcher(plan, clashes, entries) {
  const order = planOrder(), at = order.indexOf(plan);
  const label = (p) => {
    const c = (R.plans[p] || []).length;
    return `${p} · ${R.valid.includes(p) ? "valid" : c ? `${c} clash${c === 1 ? "" : "es"}` : "preference not met"}`;
  };
  const nValid = R.valid.length;
  $("#plans").innerHTML = `
    <div class="switcher">
      <button type="button" class="btn icon" data-step="-1" aria-label="Previous plan" ${at <= 0 ? "disabled" : ""}>‹</button>
      <select id="planSel" aria-label="Plan to show">
        ${nValid ? `<optgroup label="Valid (${nValid})">${order.slice(0, nValid).map((p) => `<option value="${p}">${esc(label(p))}</option>`).join("")}</optgroup>` : ""}
        <optgroup label="Not valid (${order.length - nValid})">${order.slice(nValid).map((p) => `<option value="${p}">${esc(label(p))}</option>`).join("")}</optgroup>
      </select>
      <button type="button" class="btn icon" data-step="1" aria-label="Next plan" ${at >= order.length - 1 ? "disabled" : ""}>›</button>
      ${(() => {
        // position as "1/16" and a small mark; the details are in the tooltip
        const ok = R.valid.includes(plan);
        const why = clashes.length ? `${clashes.length} clash${clashes.length === 1 ? "" : "es"}: ` + clashes.map(([a, b, w]) => `${entries[a].short}–${entries[b].short} (${w.join(", ")})`).join("; ")
          : ok ? "No clashes, every preference met" : "No clashes, but a preference is not met";
        return `<span class="pos" aria-hidden="true">${at + 1}/${order.length}</span>
          <span class="planmark ${ok ? "ok" : "bad"}" title="${esc(why)}" role="img" aria-label="Plan ${at + 1} of ${order.length}: ${esc(why)}">${ok ? "✓" : "✕"}</span>`;
      })()}
      ${S.shown && S.shown !== R.answer && R.answer ? `<button type="button" class="link" data-back title="Back to Grover's answer">Back to answer</button>` : ""}
    </div>`;
  $("#planSel").value = plan;
}

function showPlan(p) {
  S.shown = p === R.answer ? null : p;
  renderTimetable();
}

function renderTimetable() {
  const plan = currentPlan();
  const clashes = R.plans[plan] || [];
  const entries = entriesFor(plan);
  const names = R.courses.map((c) => c.short);

  renderPlanSwitcher(plan, clashes, entries);

  // filter + cells
  const [vf, ...vrest] = S.view.split(":");
  const vv = vrest.join(":");
  const visible = (e) => S.view === "all" || String(e[vf] || "").toLowerCase() === vv.toLowerCase();
  const shown = entries.map((e, idx) => ({ e, idx })).filter(({ e }) => visible(e));
  const hot = new Set(clashes.flatMap(([a, b]) => (visible(entries[a]) || visible(entries[b]) ? [entries[a].day + entries[a].slot] : [])));
  const cand = new Set(R.options.map((o) => o[0] + o[1]));

  // one line per class (name and room); details and clash reasons in the tooltip
  const card = ({ e, idx }) => {
    const why = clashes.filter(([a, b]) => a === idx || b === idx)
      .map(([a, b, r]) => `Clash with ${entries[a === idx ? b : a].short}: ${r.join(", ")}`);
    const style = e.decision ? ` style="--c:${color(e.i)}"` : "";
    const tip = [e.name, [e.room, e.lecturer, e.group].filter(Boolean).join(" · "), ...why].filter(Boolean).join("\n");
    return `<div class="class${e.decision ? "" : " fx"}${why.length ? " bad" : ""}"${style} title="${esc(tip)}"><b>${esc(e.name)}</b><i>${esc(e.room || "")}</i></div>`;
  };
  const cell = (d, s) => shown.filter(({ e }) => e.day === d && e.slot === s).map(card).join("");

  let grid = `<div class="scroll tt-grid"><table class="week"><thead><tr><th class="t"></th>${D.days.map((d) => `<th>${d}</th>`).join("")}</tr></thead><tbody>`;
  D.slots.forEach((s, k) => {
    grid += `<tr><td class="t" title="${esc(s.label)}, ${esc(s.time)}"><b>${esc(s.label)}</b><span>${esc(s.time)}</span></td>`;
    for (const d of D.days) {
      const opt = R.options.findIndex((o) => o[0] === d && o[1] === k + 1);
      grid += `<td class="${hot.has(d + (k + 1)) ? "hot" : cand.has(d + (k + 1)) ? "cand" : ""}" data-cell="${d}|${k + 1}">${opt >= 0 ? `<span class="optmark">Slot ${"AB"[opt]}</span>` : ""}${cell(d, k + 1)}</td>`;
    }
    grid += "</tr>";
  });
  grid += "</tbody></table></div>";
  let list = `<div class="ttlist">`;
  for (const d of D.days) {
    const rows = D.slots.map((s, k) => ({ s, html: cell(d, k + 1) })).filter((r) => r.html);
    if (rows.length) list += `<div class="ttday">${d}</div>` + rows.map((r) => `<div class="slotrow"><div class="t"><b>${esc(r.s.label)}</b>${esc(r.s.time)}</div><div>${r.html}</div></div>`).join("");
  }
  list += shown.length ? "</div>" : `<p class="hint">Nothing scheduled for this view.</p></div>`;
  $("#timetable").innerHTML = grid + list;
  if (PICK) document.querySelectorAll("#timetable td[data-cell]").forEach((td) => { td.tabIndex = 0; });
}

// ---------------------------------------------------------------- counts
function hbars(el, counts, valid, plans, total) {
  const max = Math.max(1, ...plans.map((p) => counts[p] || 0));
  el.innerHTML = plans.map((p) => {
    const n = counts[p] || 0;
    return `<div class="hbar ${valid.includes(p) ? "ok" : ""}" title="${p}: ${n} shots${valid.includes(p) ? " (valid)" : ""}">
      <span class="lab">${p}</span><span class="track"><span class="fill" style="width:${(100 * n / max).toFixed(1)}%;display:block"></span></span>
      <span class="num">${n}${total ? ` · ${pct(n / total)}` : ""}</span></div>`;
  }).join("");
}

function renderCounts() {
  const ranked = Object.keys(R.counts).sort((a, b) => R.counts[b] - R.counts[a] || a.localeCompare(b));
  if (!ranked.length) {
    $("#countsHint").textContent = "Grover did not run for this problem (see the notes above).";
    $("#counts").innerHTML = "";
    return;
  }
  const top = ranked.slice(0, 16);
  $("#countsHint").textContent = `${R.shots} shots on the simulator after ${R.rounds} round${R.rounds === 1 ? "" : "s"}. Green = valid plan.` + (ranked.length > top.length ? ` Showing the ${top.length} most frequent of ${ranked.length}.` : "");
  hbars($("#counts"), R.counts, R.valid, top, R.shots);
}

// ---------------------------------------------------------------- charts (SVG at real pixel size)
const observers = new Map();
function drawInto(el, fn) {
  const draw = () => { const W = el.clientWidth, H = el.clientHeight; if (W > 0) el.innerHTML = fn(W, H); };
  if (observers.has(el)) observers.get(el).disconnect();
  const ro = new ResizeObserver(draw);
  ro.observe(el);
  observers.set(el, ro);
  draw();
}

async function getCurve(r) {
  if (LAZY.curves.has(r.key)) return LAZY.curves.get(r.key);
  const body = JSON.parse(r._k || JSON.stringify(payload()));
  const data = await (await post("/api/curve", body)).json();
  LAZY.curves.set(r.key, data.curve);
  return data.curve;
}

async function showCurve() {
  const r = R;
  if (LAZY.curves.has(r.key)) { renderCurve(LAZY.curves.get(r.key)); return; }
  $("#curve").classList.add("redrawing");
  try { const rows = await getCurve(r); if (R === r) renderCurve(rows); }
  catch (e) { if (R === r) $("#curve").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  finally { if (R === r) $("#curve").classList.remove("redrawing"); }
}

function renderCurve(rows) {
  const el = $("#curve");
  if (!rows) {
    el.innerHTML = `<p class="hint" style="padding:20px 0">The curve appears when the problem has at least one rule or preference and a valid plan.</p>`;
    $("#curveTable").innerHTML = "";
    return;
  }
  const M = R.valid.length, N = R.n_states, theta = Math.asin(Math.sqrt(M / N));
  const kmax = rows[rows.length - 1].k;
  drawInto(el, (W, H) => {
    const L = 40, Rm = 14, T = 14, B = 34, x = (k) => L + (k / kmax) * (W - L - Rm), y = (p) => T + (1 - p) * (H - T - B);
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Probability of a valid plan against rounds">`;
    for (const p of [0, 0.25, 0.5, 0.75, 1]) s += `<line x1="${L}" x2="${W - Rm}" y1="${y(p)}" y2="${y(p)}" stroke="var(--line)"/><text x="${L - 6}" y="${y(p) + 4}" text-anchor="end">${p * 100}%</text>`;
    const step = W < 420 && kmax > 8 ? 2 : 1;
    for (let k = 0; k <= kmax; k += step) s += `<text x="${x(k)}" y="${H - 14}" text-anchor="middle">${k}</text>`;
    s += `<text x="${(L + W - Rm) / 2}" y="${H - 1}" text-anchor="middle">Grover rounds</text>`;
    s += `<line x1="${L}" x2="${W - Rm}" y1="${y(M / N)}" y2="${y(M / N)}" stroke="var(--g-random)" stroke-dasharray="5 4"/>`;
    let d = "";
    for (let i = 0; i <= 200; i++) { const k = (i / 200) * kmax; d += (i ? "L" : "M") + x(k).toFixed(1) + "," + y(Math.sin((2 * k + 1) * theta) ** 2).toFixed(1); }
    s += `<path d="${d}" fill="none" stroke="var(--g-theory)" stroke-width="2" stroke-opacity=".8"/>`;
    s += `<line x1="${x(R.rounds)}" x2="${x(R.rounds)}" y1="${T}" y2="${H - B}" stroke="var(--g-mark)" stroke-dasharray="3 3"/>`;
    for (const r of rows) s += `<circle cx="${x(r.k)}" cy="${y(r.p)}" r="${r.k === R.rounds ? 6 : 4}" fill="var(--g-dot)" style="filter:drop-shadow(0 0 ${r.k === R.rounds ? 8 : 4}px var(--g-dot-glow))"/>`;
    const lx = Math.min(x(R.rounds) + 8, W - 130);
    s += `<text x="${lx}" y="${T + 12}" style="fill:var(--g-mark);font-weight:600">your run: ${R.rounds} round${R.rounds === 1 ? "" : "s"}</text>`;
    return s + "</svg>";
  });
  $("#curveTable").innerHTML = `<div class="scroll"><table class="data"><thead><tr><th>Rounds</th><th>P(valid), simulation</th><th>Theory</th></tr></thead><tbody>${rows.map((r) => `<tr${r.k === R.rounds ? ' style="font-weight:700"' : ""}><td>${r.k}${r.k === R.best_rounds ? " (best)" : ""}</td><td>${pct(r.p)}</td><td>${pct(r.theory)}</td></tr>`).join("")}</tbody></table></div>`;
}

async function getCircuit(key) {
  if (LAZY.circuits.has(key)) return LAZY.circuits.get(key);
  for (let wait = 150; ; wait = Math.min(wait * 1.5, 1000)) {        // 202 while the worker draws it
    const r = await fetch(`/api/circuit/${key}`);
    if (r.status === 200) {
      const url = URL.createObjectURL(await r.blob());
      LAZY.circuits.set(key, url);
      if (LAZY.circuits.size > 40) { const [k0, u0] = LAZY.circuits.entries().next().value; URL.revokeObjectURL(u0); LAZY.circuits.delete(k0); }
      return url;
    }
    if (r.status !== 202) throw new Error((await r.json().catch(() => ({}))).error || `Server error ${r.status}`);
    await new Promise((ok) => setTimeout(ok, wait));
  }
}

async function showCircuit() {
  const r = R, c = r.circuit, box = $("#circuit");
  const ckey = c && c.keys[theme()];
  if (!c) {
    box.classList.remove("redrawing");
    box.innerHTML = `<span class="hint">No rules or preferences, so there is no oracle to draw.</span>`;
    $("#circHint").textContent = "";
    return;
  }
  const done = (url) => {
    if (R !== r) return;
    if (box.querySelector("img")?.getAttribute("src") !== url) box.innerHTML = `<img alt="The full Grover circuit for this problem" src="${url}">`;
    box.classList.remove("redrawing");
    $("#circMax").disabled = false;
    if (!$("#viewer").hidden && $("#vImg").getAttribute("src") !== url) openViewer();
    const n = r.courses.length, q = r.qubits;
    $("#circHint").textContent = `Hadamards, then ${c.rounds} × (oracle + diffuser), then measurement. `
      + `Qubits 0–${n - 1} are the courses${q > n ? `, ${n}–${q - 1} the rule checkers` : ""}.`;
  };
  if (LAZY.circuits.has(ckey)) { done(LAZY.circuits.get(ckey)); return; }
  box.classList.add("redrawing");                    // the previous drawing stays, dimmed
  $("#circHint").textContent = "Drawing the circuit for your change…";
  try { done(await getCircuit(ckey)); }
  catch (e) { if (R === r) { box.classList.remove("redrawing"); box.innerHTML = `<span class="hint">${esc(e.message)}</span>`; } }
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
    catch (e) { HWA = { available: false, message: "Could not ask the server whether real hardware is set up.", max_qubits: 5, max_shots: 1000 }; }
  }
  return HWA;
}

// The "Run on a real IBM quantum computer" button (Circuit header and Analysis). Disabled, with
// the reason, when the server has no IBM credentials or the circuit needs more than 5 qubits.
const IBM = { confirm: null };
function ibmState() {
  const a = HWA, r = lastFinal, busy = hwJob && !["done", "error"].includes(hwJob.status);
  if (busy) return { ok: false, label: `Job ${hwJob.status} on ${hwJob.backend || "IBM"}…`, why: "You can keep working; the result appears in Analysis." };
  if (!a) return { ok: false, why: "Checking IBM access…" };
  if (!a.available) {
    return { ok: false, why: /IBM_QUANTUM_(TOKEN|CRN)/.test(a.message || "")
      ? "Disabled: IBM_QUANTUM_TOKEN and IBM_QUANTUM_CRN are not set on the server."
      : `Disabled: ${a.message}` };
  }
  if (!r) return { ok: false, why: "Waiting for the first result…" };
  if (r.qubits > a.max_qubits) return { ok: false, why: `Needs ${r.qubits} qubits: the free plan and today's chips limit this to ${a.max_qubits} qubits.` };
  if (!r.valid.length) return { ok: false, why: "No plan obeys every rule, so there is nothing to search for." };
  if (!r.rules.some((x) => x.on) && !nPrefs(r)) return { ok: false, why: "No rules or preferences: nothing to search for." };
  return { ok: true, why: `${r.qubits} qubits, ${Math.min(S.shots, a.max_shots)} shots.` };
}

// the sidebar's status line: what runs the searches, and whether IBM hardware is reachable
function renderSideStatus() {
  const busy = hwJob && !["done", "error"].includes(hwJob.status);
  const [text, kind] = busy ? [`IBM job ${hwJob.status}${hwJob.backend ? ` on ${hwJob.backend}` : ""}`, "busy"]
    : !HWA ? ["Simulator · checking IBM…", ""]
    : HWA.available ? ["Simulator · IBM quantum available", "ok"] : ["Simulator · IBM not connected", "off"];
  $("#sideStatusText").textContent = text;
  $("#sideStatus").className = `tb-status ${kind}`;
  $("#sideStatus").title = text;                     // the rail shows only the dot, so the text is a tooltip
}

function renderIbm() {
  renderSideStatus();
  const st = ibmState(), j = hwJob;
  const state = !j ? "" : j.status === "done" && j.counts
    ? `<a href="#realChip" class="ibm-state done" data-goto-analysis>Done · ${Math.round(100 * j.success_rate)}% valid</a>`
    : j.status === "error" ? `<span class="ibm-state error" title="${esc(j.message || "")}">Failed</span>`
    : `<span class="ibm-state busy">${esc(j.status)}</span>`;
  for (const id of ["ibmCircuit", "ibmTimetable"]) {
    const box = document.getElementById(id);
    if (IBM.confirm === id && st.ok) {
      box.innerHTML = `<span class="ibm-confirm" role="group" aria-label="Confirm the real-hardware run">This uses your free IBM minutes. Run?
        <button type="button" class="btn primary" data-ibm-yes>Run</button><button type="button" class="link" data-ibm-no>Cancel</button></span>`;
      continue;
    }
    box.innerHTML = `<button type="button" class="btn ibm-btn" data-ibm-run aria-disabled="${!st.ok}" title="${esc(st.why)}"
        aria-describedby="${id}-why">${esc(st.label || "Run on a real IBM quantum computer")}</button><span class="sr" id="${id}-why">${esc(st.why)}</span>${state}`;
  }
}

function renderRunStep() { renderIbm(); }

async function runNow() { clearTimeout(timer); runSolve(); }      // Setup's Run button: the simulator

async function runHardware() {
  IBM.confirm = null;
  const a = await hwAvailability();
  if (!a.available || !ibmState().ok) { renderIbm(); return; }
  const r = lastFinal;
  const sim = { counts: r.counts, success_rate: r.success_rate, shots: r.shots, valid: r.valid };
  try {
    const job = await (await post("/api/hardware/run", { ...JSON.parse(r._k || JSON.stringify(payload())), hw_shots: Math.min(S.shots, a.max_shots) })).json();
    if (job.status === "unavailable") { HWA = { ...a, available: false, message: job.message }; toast("Real hardware is not set up on this server"); renderIbm(); return; }
    hwJob = { ...job, sim, n: r.courses.length };
    toast("Sending the job to IBM Quantum…");
    pollHw();
  } catch (e) {
    hwJob = { status: "error", message: e.message, sim };
    toast(esc(e.message));
  }
  renderHwJob();
  renderIbm();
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

// ---------------------------------------------------------------- theme (light |0>, dark |1>)
const THEME_KEY = "tco.theme";
const theme = () => (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
function storedTheme() { try { const t = localStorage.getItem(THEME_KEY); return t === "light" || t === "dark" ? t : null; } catch (e) { return null; } }

function applyTheme(t, remember) {
  document.documentElement.setAttribute("data-theme", t);
  if (remember) { try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* private mode: not remembered */ } }
  syncThemeToggle();
  $("#themeColor")?.setAttribute("content", t === "dark" ? "#060914" : "#f6f4ee");
  if (TAB.idx === 1 && R && !R.pending) showCircuit();          // the circuit has a drawing per theme
}

function syncThemeToggle() {
  const dark = theme() === "dark", sw = $("#themeToggle");
  sw.setAttribute("aria-checked", dark);
  sw.querySelector(".qs-ket").textContent = dark ? "|1⟩" : "|0⟩";
}

// Switch with a circular reveal from the thumb (View Transitions API), with shot noise at the edge.
// Fallback: a plain fade. Reduced motion: instant.
function switchTheme(to) {
  syncThemeToggle();
  if (to === theme()) return;
  const thumb = $("#themeToggle .qs-thumb").getBoundingClientRect();
  const x = thumb.left + thumb.width / 2 + (to === "dark" ? 32 : -32), y = thumb.top + thumb.height / 2;   // where the thumb lands
  if (reduceMotion.matches) { applyTheme(to, true); return; }
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const root = document.documentElement;
  if (document.startViewTransition) {
    root.classList.add("vt-theme");
    let noise = null;
    const vt = document.startViewTransition(() => { applyTheme(to, true); noise = shotNoiseLayer(); });
    vt.ready.then(() => {
      root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 360, easing: "cubic-bezier(.3,.7,.25,1)", pseudoElement: "::view-transition-new(root)" });
      shotNoise(noise, x, y, r);
    }).catch(() => {});
    vt.finished.finally(() => { root.classList.remove("vt-theme"); noise?.remove(); });
  } else {
    const veil = document.createElement("div");
    veil.className = "theme-veil";
    veil.style.background = getComputedStyle(document.body).backgroundColor;
    document.body.appendChild(veil);
    applyTheme(to, true);
    veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: "ease-out" }).finished.then(() => veil.remove());
  }
}

// The dots get their own view-transition group, so the circle's clip does not hide them.
function shotNoiseLayer() {
  const layer = document.createElement("div");
  layer.className = "shot-noise";
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);
  return layer;
}
function shotNoise(layer, x, y, r) {
  if (!layer) return;
  const ease = "cubic-bezier(.3,.7,.25,1)";
  for (let i = 0; i < 34; i++) {
    const a = Math.random() * 360, k = 0.97 + Math.random() * 0.05, d = document.createElement("i");
    layer.appendChild(d);
    d.animate({ transform: [`translate3d(${x}px,${y}px,0) rotate(${a}deg) translate3d(0,0,0)`,
                            `translate3d(${x}px,${y}px,0) rotate(${a}deg) translate3d(${r * k}px,0,0)`] },
      { duration: 360, easing: ease, fill: "forwards" });
    const o = Array.from({ length: 6 }, () => (Math.random() < 0.5 ? 0 : 0.4 + Math.random() * 0.6));
    d.animate({ opacity: [0, ...o, 0] }, { duration: 300, delay: Math.random() * 50, fill: "forwards" });
  }
}

function initTheme() {
  syncThemeToggle();
  $("#themeColor")?.setAttribute("content", theme() === "dark" ? "#060914" : "#f6f4ee");
  const sw = $("#themeToggle"), thumb = sw.querySelector(".qs-thumb"), ket = sw.querySelector(".qs-ket");
  const TRAVEL = 32;
  let drag = null, fromPointer = false, veil = null;

  // keyboard (Space / Enter on the switch) and any click that did not come from a drag
  sw.addEventListener("click", () => {
    if (fromPointer) { fromPointer = false; return; }
    switchTheme(theme() === "dark" ? "light" : "dark");
  });

  sw.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, x0: e.clientX, base: theme() === "dark" ? TRAVEL : 0, at: theme() === "dark" ? TRAVEL : 0, moved: false };
    sw.setPointerCapture(e.pointerId);
  });
  sw.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) < 3) return;
    if (!drag.moved) {                                   // superposition: H on the thumb, the page half light, half dark
      drag.moved = true;
      sw.classList.add("dragging");
      ket.textContent = "H";
      veil = document.createElement("div");
      veil.className = "superpose " + (theme() === "dark" ? "left" : "right");
      veil.setAttribute("aria-hidden", "true");
      document.body.appendChild(veil);
      requestAnimationFrame(() => veil?.classList.add("on"));
    }
    drag.at = Math.max(0, Math.min(TRAVEL, drag.base + dx));
    thumb.style.transform = `translate3d(${drag.at}px,0,0)`;
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved, at } = drag;
    drag = null;
    fromPointer = true;                                  // the click that follows this pointerup is ours
    setTimeout(() => { fromPointer = false; }, 0);
    sw.classList.remove("dragging");
    thumb.style.transform = "";
    if (veil) { const v = veil; veil = null; v.classList.remove("on"); setTimeout(() => v.remove(), 160); }
    const to = moved ? (at > TRAVEL / 2 ? "dark" : "light") : (theme() === "dark" ? "light" : "dark");   // collapse
    switchTheme(to);
  };
  sw.addEventListener("pointerup", end);
  sw.addEventListener("pointercancel", end);
  // follow the system setting until the user picks a theme
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => { if (!storedTheme()) applyTheme(e.matches ? "dark" : "light", false); });
}

// ---------------------------------------------------------------- desktop sidebar: expanded or icon rail
const SIDE_KEY = "tco.sidebar";
function storedSide() { try { const v = localStorage.getItem(SIDE_KEY); return v === "full" || v === "rail" ? v : null; } catch (e) { return null; } }
function setSide(mode, remember) {
  document.documentElement.setAttribute("data-side", mode);
  if (remember) { try { localStorage.setItem(SIDE_KEY, mode); } catch (e) { /* not remembered */ } }
  const b = $("#sideCollapse"), full = mode === "full";
  b.setAttribute("aria-expanded", full);
  b.setAttribute("aria-label", full ? "Collapse the sidebar" : "Expand the sidebar");
  b.title = b.getAttribute("aria-label");
}
function initSide() {
  setSide(document.documentElement.getAttribute("data-side") === "rail" ? "rail" : "full", false);
  $("#sideCollapse").addEventListener("click", () => {
    setSide(document.documentElement.getAttribute("data-side") === "rail" ? "full" : "rail", true);
    $("#sideCollapse").focus();
  });
  // until the user chooses, follow the window: expanded from 1366 px
  addEventListener("resize", () => { if (!storedSide()) setSide(innerWidth >= 1366 ? "full" : "rail", false); });
}

// ---------------------------------------------------------------- tab bar (liquid glass)
const isChromium = !!(navigator.userAgentData && navigator.userAgentData.brands
  && navigator.userAgentData.brands.some((b) => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand)));
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const TAB = { idx: 0, x: 0, w: 96, tabs: [], onChange: null };
const PHONE = matchMedia("(max-width: 899px)");     // under 900 px: floating glass pill; otherwise a left sidebar

// Displacement map for the lens: R/G = 128 is "no shift". A gentle linear ramp magnifies
// what is behind the lens; a steep term near the rounded rim bends it like thick glass.
function buildLensMap(w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d"), img = ctx.createImageData(w, h), r = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
      const sx = Math.sign(px) * Math.max(Math.abs(px) - (w / 2 - r), 0);   // offset beyond the straight middle
      const d = Math.min(Math.hypot(sx, py) / r, 1);                         // 0 = centre line, 1 = rim
      const rim = d ** 4, ux = d ? sx / (d * r) : 0, uy = d ? py / (d * r) : 0;
      const dx = Math.max(-1, Math.min(1, 0.35 * (px / (w / 2)) + 0.65 * rim * ux));
      const dy = Math.max(-1, Math.min(1, 0.35 * (py / (h / 2)) + 0.65 * rim * uy));
      const k = 4 * (y * w + x);
      img.data[k] = 128 + 127 * dx; img.data[k + 1] = 128 + 127 * dy; img.data[k + 2] = 128; img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const fe = document.getElementById("lens-map");
  fe.setAttribute("href", c.toDataURL());
  fe.setAttribute("width", w); fe.setAttribute("height", h);
}

function initTabs(onChange) {
  const bar = $("#tabbar"), pos = $("#lensPos"), list = bar.querySelector("[role=tablist]");
  TAB.tabs = [...bar.querySelectorAll("[role=tab]")];
  TAB.onChange = onChange;
  // the lens and its refraction map only exist in the phone pill; measure when that layout is active
  let mapBuilt = false;
  const measure = () => {
    if (!PHONE.matches) return;
    TAB.w = TAB.tabs[0].getBoundingClientRect().width || 96;
    try {
      if (isChromium && !mapBuilt) {
        const r = pos.getBoundingClientRect();
        if (r.width > 0) { buildLensMap(Math.round(r.width), Math.round(r.height)); mapBuilt = true; document.documentElement.classList.add("lg-svg"); }
      }
    } catch (e) { /* plain blur fallback */ }
  };
  measure();

  let raf = 0, drag = null;
  const setX = (x) => { TAB.x = x; pos.style.transform = `translate3d(${x}px,0,0)`; };
  const markUnder = (i) => TAB.tabs.forEach((t, k) => t.classList.toggle("under", k === i));
  const moveTo = (i, animate) => {
    const x = i * TAB.w;
    pos.classList.toggle("spring", !!animate && !reduceMotion.matches && x !== TAB.x);
    setX(x);
  };
  pos.addEventListener("transitionend", (e) => { if (e.propertyName === "transform") pos.classList.remove("spring"); });

  TAB.select = (i, { focus = false, animate = true } = {}) => {
    i = Math.max(0, Math.min(TAB.tabs.length - 1, i));
    const changed = i !== TAB.idx;
    TAB.idx = i;
    TAB.tabs.forEach((t, k) => {
      t.setAttribute("aria-selected", k === i);
      t.tabIndex = k === i ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = k !== i;
    });
    markUnder(-1);
    moveTo(i, animate);
    if (focus) TAB.tabs[i].focus();
    if (changed) {
      const top = $("main").getBoundingClientRect().top + scrollY;
      if (scrollY > top) scrollTo({ top, behavior: "instant" });
      TAB.onChange?.(i);
    }
  };

  TAB.tabs.forEach((t, k) => t.addEventListener("click", () => TAB.select(k)));
  list.addEventListener("keydown", (e) => {
    const n = TAB.tabs.length;
    const at = TAB.tabs.indexOf(document.activeElement), cur = at >= 0 ? at : TAB.idx;
    const next = { ArrowRight: cur + 1, ArrowLeft: cur - 1, ArrowDown: cur + 1, ArrowUp: cur - 1, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    TAB.select((next + n) % n, { focus: true });
  });

  // press and hold the lens, drag it, release: it springs to the nearest tab
  pos.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, startX: e.clientX, x0: TAB.x, moved: false };
    pos.setPointerCapture(e.pointerId);
    pos.classList.remove("spring");
    pos.classList.add("held");
    e.preventDefault();
  });
  pos.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 3) drag.moved = true;
    const max = (TAB.tabs.length - 1) * TAB.w, x = drag.x0 + dx;
    const target = x < 0 ? x / 3 : x > max ? max + (x - max) / 3 : x;      // rubber band past the ends
    drag.target = target;                                                   // the next frame reads the latest position
    if (!raf) raf = requestAnimationFrame(() => {
      raf = 0;
      if (!drag) return;
      setX(drag.target);
      markUnder(Math.round(Math.max(0, Math.min(max, drag.target)) / TAB.w));
    });
  });
  const release = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    cancelAnimationFrame(raf); raf = 0;
    pos.classList.remove("held");
    const i = drag.moved ? Math.round(Math.max(0, Math.min((TAB.tabs.length - 1) * TAB.w, TAB.x)) / TAB.w) : TAB.idx;
    drag = null;
    TAB.select(i);
  };
  pos.addEventListener("pointerup", release);
  pos.addEventListener("pointercancel", release);
  TAB.select(0, { animate: false });
  // phone pill <-> desktop sidebar: re-measure the lens and move the theme switch
  const layout = () => {
    measure();
    if (PHONE.matches) { TAB.x = -1; moveTo(TAB.idx, false); }
    list.setAttribute("aria-orientation", PHONE.matches ? "horizontal" : "vertical");
    const sw = $("#themeToggle"), brand = $(".brand");
    if (PHONE.matches) { $(".headbar").appendChild(sw); $(".headbar").prepend(brand); }
    else { $("#sideTheme").appendChild(sw); $("#sideTop").prepend(brand); }   // desktop: logo and title in the sidebar
  };
  PHONE.addEventListener("change", layout);
  layout();
}

// ---------------------------------------------------------------- events
function wire() {
  $("#drawerBody").addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.dataset.f) {
      const i = +t.dataset.i, c = S.courses[i];
      c[t.dataset.f] = t.value;
      if (t.dataset.f === "name" && c._filledFrom && c._filledFrom !== lc(t.value)) c._filledFrom = null;
      if (t.dataset.f === "name" || t.dataset.f === "short") { renderRulePickers(); renderChips(); $("#drawerTitle").textContent = short(c); }
      if (t.matches("[data-ac]")) acUpdate(t);           // live suggestions on every keystroke
      solve(`Edited ${short(c)}`);
    }
  });
  $("#drawerBody").addEventListener("focusin", (ev) => { if (ev.target.matches("[data-ac]")) acUpdate(ev.target); });
  $("#drawerBody").addEventListener("focusout", (ev) => { if (ev.target === AC.input) setTimeout(() => { if (document.activeElement !== AC.input) acClose(); }, 120); });
  $("#drawerBody").addEventListener("keydown", (ev) => { if (ev.target.matches("[data-ac]")) acKey(ev); });
  // mousedown (not click) so the input keeps focus while an option is picked
  $("#drawerBody").addEventListener("mousedown", (ev) => {
    const li = ev.target.closest(".ac li[data-k]");
    if (li) { ev.preventDefault(); acPick(+li.dataset.k); }
  });
  $("#drawerBody").addEventListener("change", (ev) => {
    const t = ev.target;
    if (!t.dataset.f) return;
    const i = +t.dataset.i;
    if (t.dataset.f === "name") maybeAutofill(i);
    remember(i);
  });
  $("#drawerBody").addEventListener("click", (ev) => {
    const ps = ev.target.closest("[data-prefset]");
    if (ps) {
      const c = S.courses[+ps.dataset.prefset];
      c.pref = ps.dataset.v;
      ps.parentElement.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b === ps));
      solve(c.pref ? `${short(c)} now prefers slot ${c.pref}` : `${short(c)} has no preference`);
      return;
    }
    const b = ev.target.closest("[data-del]");
    if (b) { const i = +b.dataset.del; closeDrawer(); removeCourse(i); return; }
    const u = ev.target.closest("[data-undo]");
    if (u) {
      const i = +u.dataset.undo, c = S.courses[i];
      if (c && c._undo) Object.assign(c, c._undo);
      const name = c.name;
      c._undo = null;
      renderCourses();
      solve(`Undid the fill for ${name}`);
    }
  });
  $("#courses").addEventListener("click", (ev) => {
    const e = ev.target.closest("[data-edit]");
    if (e) openDrawer(+e.dataset.edit, e);
    const pk = ev.target.closest("[data-pick]");
    if (pk) {
      const c = S.courses[+pk.dataset.pick];
      setPick(PICK === c ? null : c);
      document.querySelector(`[data-pick="${S.courses.indexOf(c)}"]`)?.focus();
    }
  });
  $("#timetable").addEventListener("click", (ev) => placePicked(ev.target.closest("td[data-cell]")));
  $("#timetable").addEventListener("keydown", (ev) => {
    if ((ev.key === "Enter" || ev.key === " ") && PICK && ev.target.matches("td[data-cell]")) { ev.preventDefault(); placePicked(ev.target); }
  });
  $("#drawerScrim").addEventListener("click", closeDrawer);
  $("#drawerClose").addEventListener("click", closeDrawer);
  $("#courses").addEventListener("pointerdown", (ev) => {
    const h = ev.target.closest("[data-drag]");
    if (h && ev.button === 0) { ev.preventDefault(); dragStart(ev, +h.dataset.drag); }
  });
  $("#courses").addEventListener("pointermove", dragMove);
  $("#courses").addEventListener("pointerup", (ev) => dragEnd(ev));
  $("#courses").addEventListener("pointercancel", (ev) => dragEnd(ev, true));
  $("#courses").addEventListener("keydown", (ev) => {
    const h = ev.target.closest("[data-drag]");
    if (!h) return;
    const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key];
    if (!d) return;
    ev.preventDefault();
    const i = +h.dataset.drag, name = short(S.courses[i]);
    if (moveCourse(i, i + d)) {
      renderCourses(); solve(`Moved ${name} to position ${i + d + 1}`);
      document.querySelector(`[data-drag="${i + d}"]`)?.focus();
    }
  });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { if (DRAG.on) dragEnd(null, true); closeAsk(); closeDrawer(); setPick(null); if (IBM.confirm) { IBM.confirm = null; renderIbm(); } } });
  document.addEventListener("pointerdown", (ev) => { if (!ev.target.closest("#ask")) closeAsk(); });
  $("#forget").addEventListener("click", () => {
    MEM = { courses: [], lecturer: [], group: [], room: [] };
    saveMem();
    renderMemory();
  });
  $("#addCourse").addEventListener("click", () => {
    if (S.courses.length >= D.limits.max_courses) return;
    const n = S.courses.length + 1;
    S.courses.push({ name: `Course ${n}`, short: "", lecturer: "", group: "", room: "", pref: "", col: freeColour() });
    renderCourses();
    solve("Added a course");
    openDrawer(S.courses.length - 1, $("#addCourse"));
    setTimeout(() => $("#drawerBody input.name")?.select(), 40);
  });
  const onRuleClick = (ev) => {
    const b = ev.target.closest("[data-rule]");
    if (!b) return;
    const pair = b.dataset.rule.split("-").map(Number), k = b.dataset.rule;
    const rule = R.rules.find((r) => key(r.pair) === k);
    const label = b.querySelector("b").textContent.trim();
    if (b.dataset.src === "custom") {
      S.extra = S.extra.filter((p) => key(p) !== k);
      R.rules = R.rules.filter((r) => key(r.pair) !== k);
      renderRules(); solve(`Deleted rule ${label}`);
    } else {
      const off = S.disabled.some((p) => key(p) === k);
      S.disabled = off ? S.disabled.filter((p) => key(p) !== k) : [...S.disabled, pair];
      if (rule) rule.on = off;
      renderRules(); solve(`Switched rule ${label} ${off ? "on" : "off"}`);
    }
  };
  $("#rules").addEventListener("click", onRuleClick);
  $("#oracle").addEventListener("click", onRuleClick);
  $("#addRule").addEventListener("click", () => {
    let a = +$("#ruleA").value, b = +$("#ruleB").value;
    if (a === b) { $("#error").hidden = false; $("#error").textContent = "Pick two different courses for a rule."; return; }
    [a, b] = [Math.min(a, b), Math.max(a, b)];
    const k = key([a, b]);
    const label = `${short(S.courses[a])} ≠ ${short(S.courses[b])}`;
    if (S.disabled.some((p) => key(p) === k)) S.disabled = S.disabled.filter((p) => key(p) !== k);
    else if (R && R.rules.some((r) => key(r.pair) === k && r.on)) { solve(`Rule ${label} already exists`); return; }
    else if (!S.extra.some((p) => key(p) === k)) S.extra.push([a, b]);
    solve(`Added rule ${label}`);
  });
  for (const b of [0, 1]) {
    $("#opt" + b).addEventListener("change", (ev) => {
      S.options[b] = ev.target.value.split("|").map((v, i) => (i ? +v : v));
      renderCourses();
      solve(`Slot ${b ? "B" : "A"} is now ${slotName(S.options[b])}`);
    });
  }
  const setRounds = (auto) => {
    S.autoRounds = auto;
    $("#roundsAuto").setAttribute("aria-pressed", auto);
    $("#roundsManual").setAttribute("aria-pressed", !auto);
    $("#stepper").hidden = auto;
    if (!auto && R && R.best_rounds !== null) { S.rounds = R.rounds; $("#rVal").textContent = S.rounds; }
    solve(auto ? "Using the best number of rounds" : `Using ${S.rounds} rounds`);
  };
  $("#roundsAuto").addEventListener("click", () => setRounds(true));
  $("#roundsManual").addEventListener("click", () => setRounds(false));
  const bump = (d) => { S.rounds = Math.max(0, Math.min(12, S.rounds + d)); $("#rVal").textContent = S.rounds; solve(`Using ${S.rounds} rounds`); };
  $("#rMinus").addEventListener("click", () => bump(-1));
  $("#rPlus").addEventListener("click", () => bump(1));
  $("#shots").addEventListener("change", (ev) => { S.shots = +ev.target.value; solve(`${S.shots} shots`); });
  $("#resample").addEventListener("click", () => { S.seed += 1; solve("Ran the simulation again with new random samples"); });
  $("#showFixed").addEventListener("change", (ev) => { S.showFixed = ev.target.checked; solve(S.showFixed ? "Showing the other classes" : "Hiding the other classes"); });
  $("#view").addEventListener("change", (ev) => { S.view = ev.target.value; renderTimetable(); });
  $("#plans").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-step]");
    if (!b) return;
    const order = planOrder(), at = order.indexOf(currentPlan());
    showPlan(order[Math.max(0, Math.min(order.length - 1, at + +b.dataset.step))]);
    $(`#plans [data-step="${b.dataset.step}"]`)?.focus();
  });
  $("#plans").addEventListener("change", (ev) => { if (ev.target.id === "planSel") showPlan(ev.target.value); });
  $("#plans").addEventListener("click", (ev) => { if (ev.target.closest("[data-back]")) { S.shown = null; renderTimetable(); } });
  $("#reset").addEventListener("click", () => { loadDefaults(S.mode); solve(S.mode === "custom" ? "Started a new custom timetable" : "Reset to the example"); });
  const setMode = (mode) => { loadDefaults(mode); solve(mode === "custom" ? "Started a custom timetable" : "Back to our example"); };
  $("#modeExample").addEventListener("click", () => setMode("example"));
  $("#modeCustom").addEventListener("click", () => setMode("custom"));
  $("#runBtn").addEventListener("click", runNow);
  for (const id of ["ibmCircuit", "ibmTimetable"]) {
    document.getElementById(id).addEventListener("click", (ev) => {
      const run = ev.target.closest("[data-ibm-run]");
      if (ev.target.closest("[data-goto-analysis]")) { ev.preventDefault(); TAB.select(2); setTimeout(() => $("#realChip").scrollIntoView({ block: "start" }), 60); return; }
      if (run && run.getAttribute("aria-disabled") === "true") return;      // the reason is in the tooltip
      if (run) { IBM.confirm = id; renderIbm(); document.querySelector(`#${id} [data-ibm-yes]`)?.focus(); }
      else if (ev.target.closest("[data-ibm-yes]")) runHardware();
      else if (ev.target.closest("[data-ibm-no]")) { IBM.confirm = null; renderIbm(); document.querySelector(`#${id} [data-ibm-run]`)?.focus(); }
    });
  }
}

function blankCourses(n) {
  return Array.from({ length: n }, (_, i) => ({ name: `Course ${i + 1}`, short: "", lecturer: "", group: "", room: "", pref: "", col: i }));
}

function loadDefaults(mode = "example") {
  S.mode = mode;
  S.courses = mode === "custom" ? blankCourses(3) : D.courses.map((c, i) => ({ ...c, pref: c.prefer_slot || "", col: i }));
  S.options = D.options.map((o) => [...o]);
  S.disabled = []; S.extra = []; S.autoRounds = true; S.rounds = 2; S.shots = 1024; S.seed = 7; S.showFixed = false; S.view = "all"; S.shown = null;
  $("#modeExample").setAttribute("aria-pressed", mode !== "custom");
  $("#modeCustom").setAttribute("aria-pressed", mode === "custom");
  $("#modeSeg").title = mode === "custom"
    ? "Your own timetable: name each course and give its doctor, student group and room. Courses that share one of them get a clash rule."
    : "The four bottleneck courses from the project.";
  const opts = D.days.flatMap((d) => D.slots.map((s, k) => `<option value="${d}|${k + 1}" title="${s.time}">${d} · ${s.label} · ${s.time.split("–")[0]}</option>`)).join("");
  for (const b of [0, 1]) { $("#opt" + b).innerHTML = opts; $("#opt" + b).value = S.options[b].join("|"); }
  $("#roundsAuto").setAttribute("aria-pressed", "true"); $("#roundsManual").setAttribute("aria-pressed", "false"); $("#stepper").hidden = true;
  $("#shots").value = "1024"; $("#showFixed").checked = false;
  $("#fixedRow").hidden = mode === "custom";       // the sample classes belong to our example only
  prevR = null;
  renderCourses();
}

async function start() {
  let boot = null;
  try { boot = JSON.parse($("#boot").textContent); } catch (e) { /* fall back to fetching */ }
  try {
    D = boot?.defaults || await (await fetch("/api/defaults")).json();
  } catch (e) {
    setStatus("err", "Could not reach the server. Is `python -m frontend.app` running?");
    return;
  }
  loadMem();
  wire();
  initTheme();
  initSide();
  wireViewer();
  // the timetable tab is sized to the window minus the header (no page scroll on desktop)
  const setHead = () => document.documentElement.style.setProperty("--head-h", `${$("header").offsetHeight}px`);
  new ResizeObserver(setHead).observe($("header"));
  setHead();
  initTabs(renderTab);
  loadDefaults();
  if (reduceMotion.matches) document.querySelector("svg.logo")?.pauseAnimations?.();   // electrons stay still
  const k = JSON.stringify(payload());
  if (boot?.result) {                       // the server precomputed the example: show it at once
    boot.result._k = k;
    cacheSet(k, boot.result);
    applyResult(boot.result, 0);
  } else {
    preview();
    runSolve();
  }
  renderRunStep();
  hwAvailability().then(renderIbm);                  // can this server reach IBM? (never shows the token)
}

start();
}
