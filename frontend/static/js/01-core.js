// Timetable Clash Oracle -- state, constants and the live suggestion dropdown.
// One of the page's scripts in static/js/, loaded in order (01 .. 07) as deferred classic
// scripts that share one scope. All solving happens on the server (/api/solve -> backend/ Qiskit).

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (100 * x).toFixed(1) + "%";
const key = (p) => p[0] + "-" + p[1];
const FIELDS = ["name", "short", "lecturer", "group", "room"];

let D = null;                 // defaults from the server (days, slots, limits, colours)
let R = null, prevR = null;   // what is shown (may be a local preview) and the previous server result
let lastFinal = null;         // the latest result from the server
let reqId = 0, editNote = "", ctl = null, firstFinal = true;
const EDITS = [];             // notes for the edits made since the last run (shown in "What changed")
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
    if (!maybeAutofill(i)) edited(`${short(c)}: picked course ${it.value}`);
  } else {
    edited(`${short(c)}: ${FIELD_LABEL[f]} set to ${it.value}`);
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
  edited(`Filled ${short(c)} from the saved course ${k.name}`);
  return true;
}
