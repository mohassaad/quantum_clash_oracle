// Timetable Clash Oracle -- course chips, the course drawer, click-to-place and drag-to-move.
// One of the page's scripts in static/js/, loaded in order (01 .. 07) as deferred classic
// scripts that share one scope. All solving happens on the server (/api/solve -> backend/ Qiskit).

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
// one drawer, two views: a course's details, or Setup (the two slots, clash rules, Grover settings)
const DRAWER = { course: null, opener: null, mode: null };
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
      ${sectionsBlock(c, i)}
      <div class="field"><span>Preference</span><div class="seg pref" role="group" aria-label="Preference for ${esc(short(c))}">
        ${prefChoices(c).map(([v, label, t]) => `<button type="button" data-prefset="${i}" data-v="${v}"
          aria-pressed="${(c.pref || "") === v}" title="${v ? "Prefers " + esc(slotName(t)) : "No preference: any section is fine"}">${label}</button>`).join("")}
      </div></div>
      <button type="button" class="remove" data-del="${i}" ${S.courses.length <= D.limits.min_courses ? "disabled" : ""}>Remove this course</button>
    </div>`;
}

// preference buttons: Slot A / Slot B in Our example; one per section (A to D) in Custom timetable
function prefChoices(c) {
  if (S.mode !== "custom" || !c.sections) return [["", "None"], ["A", "Slot A", S.options[0]], ["B", "Slot B", S.options[1]]];
  return [["", "None"], ...c.sections.map((t, k) => [SEC_LETTERS[k], `${SEC_LETTERS[k]}`, t])];
}

// Custom timetable only: the course's own sections, 2 to 4, each a day and a slot
const MAX_SECTIONS = 4;
function sectionsBlock(c, i) {
  if (S.mode !== "custom" || !c.sections) return "";
  const opts = (t) => D.days.flatMap((d) => D.slots.map((s, k) => `<option value="${d}|${k + 1}" ${sameTime(t, [d, k + 1]) ? "selected" : ""}>${d} · ${esc(s.label)} · ${esc(s.time.split("–")[0])}</option>`)).join("");
  return `<div class="field sections"><span>Sections <small>(2 to ${MAX_SECTIONS}: Grover picks one per course)</small></span>
      <ol class="seclist">${c.sections.map((t, k) => `<li><b class="secl" aria-hidden="true">${SEC_LETTERS[k]}</b>
        <select data-sec="${i}" data-k="${k}" aria-label="Section ${SEC_LETTERS[k]} of ${esc(short(c))}">${opts(t)}</select>
        <button type="button" class="link secdel" data-secdel="${i}" data-k="${k}" ${c.sections.length <= 2 ? "disabled" : ""}
          aria-label="Remove section ${SEC_LETTERS[k]}" title="${c.sections.length <= 2 ? "A course needs at least 2 sections" : "Remove this section"}">Remove</button></li>`).join("")}</ol>
      <button type="button" class="link secadd" data-secadd="${i}" ${c.sections.length >= MAX_SECTIONS ? "disabled" : ""}>+ Add section</button>
    </div>`;
}

// the global Slot A / Slot B changed (Setup or a drop on the timetable): in Custom timetable, a
// course's first two sections that still matched the old slots follow them
function followOptions(before) {
  if (S.mode !== "custom") return;
  for (const c of S.courses) {
    if (!c.sections) continue;
    for (const k of [0, 1]) {
      const to = S.options[k];
      if (sameTime(c.sections[k], before[k]) && !c.sections.some((t, j) => j !== k && sameTime(t, to))) c.sections[k] = [to[0], +to[1]];
    }
  }
}

function renderDrawer() {
  if (DRAWER.mode !== "course" || !DRAWER.course) return;
  const i = S.courses.indexOf(DRAWER.course);
  if (i < 0) { closeDrawer(); return; }
  acClose();
  $("#drawerTitle").textContent = short(DRAWER.course);
  $("#drawerBody").innerHTML = courseCard(DRAWER.course, i);
}

function showDrawer(mode) {
  DRAWER.mode = mode;
  const d = $("#drawer");
  $("#drawerBody").hidden = mode !== "course";
  $("#drawerSetup").hidden = mode !== "setup";
  d.classList.toggle("setup", mode === "setup");
  d.inert = false;
  d.classList.add("open");
  $("#drawerScrim").classList.add("on");
  for (const el of [$("header"), $("main"), $("#tabbar")]) el.inert = true;   // keep focus in the drawer
}

function openDrawer(i, opener) {
  DRAWER.course = S.courses[i];
  DRAWER.opener = opener || null;
  DRAWER.mode = "course";
  renderDrawer();
  showDrawer("course");
  setTimeout(() => $("#drawerBody input.name")?.focus(), 30);
}

function openSetup(opener, focusSel) {
  DRAWER.course = null;
  DRAWER.opener = opener || null;
  $("#drawerTitle").textContent = "Setup";
  showDrawer("setup");
  setTimeout(() => {
    const el = $(focusSel || "#opt0");
    el?.focus({ preventScroll: true });
    el?.closest(".block")?.scrollIntoView({ block: "nearest" });
  }, 30);
}

function closeDrawer() {
  if (!DRAWER.mode) return;
  const { mode, course: c, opener } = DRAWER;
  DRAWER.course = null; DRAWER.mode = null;
  acClose();
  const d = $("#drawer");
  d.classList.remove("open");
  d.inert = true;
  $("#drawerScrim").classList.remove("on");
  for (const el of [$("header"), $("main"), $("#tabbar")]) el.inert = false;
  if (mode === "setup") { (opener && opener.isConnected ? opener : $("#setupBtn"))?.focus(); return; }
  const i = S.courses.indexOf(c);
  if (opener?.isConnected) { opener.focus(); return; }
  // the timetable is redrawn after an edit: back to the same tile's "..." button, else the chip's pencil
  const from = opener?.dataset?.tileEdit !== undefined ? `[data-tile-edit="${i}"]` : `[data-edit="${i}"]`;
  (i >= 0 ? document.querySelector(from) : $("#addCourse"))?.focus();
}

function renderRulePickers() {
  const opts = S.courses.map((c, i) => `<option value="${i}">${esc(short(c))}</option>`).join("");
  const a = $("#ruleA").value, b = $("#ruleB").value;
  $("#ruleA").innerHTML = opts; $("#ruleB").innerHTML = opts;
  $("#ruleA").value = a && +a < S.courses.length ? a : "0";
  $("#ruleB").value = b && +b < S.courses.length ? b : "1";
}

function renderRules() {
  const d = draft();                         // the current setup, not the last result
  if (!d) return;
  const names = S.courses.map(short);
  $("#rules").innerHTML = d.rules.length ? d.rules.map((r) => {
    const [a, b] = r.pair;
    const label = `${esc(names[a] ?? "?")} ≠ ${esc(names[b] ?? "?")}`;
    return `<button type="button" class="rule ${r.on ? "on" : "off"}" data-rule="${key(r.pair)}" data-src="${r.source}"
      aria-pressed="${r.on}" title="${r.source === "custom" ? "Click to delete this rule" : "Click to switch this rule " + (r.on ? "off" : "on")}">
      <b>${label}</b><small>${esc(r.reasons.join(", "))}${r.source === "custom" ? " · click to delete" : r.on ? "" : " · switched off"}</small></button>`;
  }).join("") : `<span class="empty">No two courses share a lecturer, group or room, so nothing clashes yet. Add a rule below.</span>`;
  renderOracle();
}

function renderOracle() {
  const D2 = draft();                        // the current setup: its qubits follow edits before any run
  if (!D2) return;
  const names = S.courses.map(short), n = D2.courses.length;
  if (D2.layout) return renderOracleMulti(D2, names);
  let q = n;
  const rows = D2.rules.map((r) => {
    const [a, b] = r.pair;
    const qn = r.on ? `q${q++}` : "off";
    return `<button type="button" class="rule oracle-q ${r.on ? "on" : "off"}" data-rule="${key(r.pair)}" data-src="${r.source}" aria-pressed="${r.on}">
      <span class="q">${qn}</span><span><b>${esc(names[a] ?? "?")} ≠ ${esc(names[b] ?? "?")}</b> <small>${esc(r.reasons.join(", "))}${r.source === "custom" ? " · click to delete" : ""}</small></span></button>`;
  }).join("");
  const prefs = D2.courses.map((c, i) => (c.prefer_slot ? `<b>${esc(names[i] ?? c.short)}</b> prefers slot ${c.prefer_slot}` : "")).filter(Boolean);
  const opt = (b) => (D2.options[b] ? `${D2.options[b][0]} S${D2.options[b][1]}` : b ? "B" : "A");
  const wires = D2.courses.map((c, i) => `<div class="wire" style="--c:${color(i)}"><span class="q">q${i}</span>
      <span><b>${esc(names[i] ?? c.short)}</b> <small>${esc(c.name)} · 0 = ${opt(0)}, 1 = ${opt(1)}${c.prefer_slot ? ` · prefers slot ${c.prefer_slot}` : ""}</small></span></div>`).join("");
  $("#oracle").innerHTML = `<h4 class="wire-h">Course qubits</h4><div class="wires">${wires}</div>`
    + `<h4 class="wire-h">Checker qubits (clash rules)</h4>`
    + (rows ? `<div class="rules">${rows}</div>` : `<p class="empty">No rules yet: the oracle has no checker qubits.</p>`)
    + `<p class="oracle-prefs">${prefs.length ? "Preferences (extra controls on the phase flip): " + prefs.join(", ") + "." : "No preferences: stage 1 (hard rules only)."}</p>`;
}

// the oracle panel with sections: each course's qubits and sections, then the checkers in qubit order
function renderOracleMulti(d, names) {
  const span = (c) => (c.bits === 1 ? `q${c.offset}` : `q${c.offset}–q${c.offset + c.bits - 1}`);
  const wires = d.courses.map((c, i) => `<div class="wire" style="--c:${color(i)}"><span class="q">${span(d.layout[i])}</span>
      <span><b>${esc(names[i] ?? c.short)}</b> <small>${esc(c.name)} · ${d.layout[i].sections.map((t, k) => `${SEC_LETTERS[k]} = ${t[0]} S${t[1]} (${k.toString(2).padStart(d.layout[i].bits, "0")})`).join(", ")}${c.prefer_slot ? ` · prefers ${c.prefer_slot}` : ""}</small></span></div>`).join("");
  let q = d.n_decision;
  const qOf = new Map(d.checkerPlan.map((c) => [c.kind === "rule" ? key(c.pair) : `v${c.course}`, `q${q++}`]));
  const rows = d.rules.map((r) => {
    const [a, b] = r.pair, qn = !r.on ? "off" : qOf.get(key(r.pair)) || "—";
    const never = r.on && !qOf.has(key(r.pair)) ? " · never at the same time: always met" : "";
    return `<button type="button" class="rule oracle-q ${r.on ? "on" : "off"}" data-rule="${key(r.pair)}" data-src="${r.source}" aria-pressed="${r.on}">
      <span class="q">${qn}</span><span><b>${esc(names[a] ?? "?")} ≠ ${esc(names[b] ?? "?")}</b> <small>${esc(r.reasons.join(", "))}${never}${r.source === "custom" ? " · click to delete" : ""}</small></span></button>`;
  }).join("");
  const unused = d.checkerPlan.filter((c) => c.kind === "valid").map((c) => `<div class="wire"><span class="q">${qOf.get(`v${c.course}`)}</span>
      <span><b>${esc(names[c.course])}</b> <small>3 sections on 2 qubits: rejects the unused code 11</small></span></div>`).join("");
  const prefs = d.courses.map((c, i) => (c.prefer_slot ? `<b>${esc(names[i] ?? c.short)}</b> prefers section ${c.prefer_slot}` : "")).filter(Boolean);
  $("#oracle").innerHTML = `<h4 class="wire-h">Course qubits (each course's section, as a binary number)</h4><div class="wires">${wires}</div>`
    + `<h4 class="wire-h">Checker qubits (clash rules: are the two chosen sections at the same time?)</h4>`
    + (rows ? `<div class="rules">${rows}</div>` : `<p class="empty">No rules yet: the oracle has no checker qubits.</p>`)
    + (unused ? `<div class="wires">${unused}</div>` : "")
    + `<p class="oracle-prefs">${prefs.length ? "Preferences (extra controls on the phase flip): " + prefs.join(", ") + "." : "No preferences: stage 1 (hard rules only)."}</p>`;
}

function removeCourse(i) {
  const remap = (list) => list.filter((p) => !p.includes(i)).map((p) => p.map((x) => (x > i ? x - 1 : x)));
  S.courses.splice(i, 1);
  S.disabled = remap(S.disabled);
  S.extra = remap(S.extra);
  renderCourses();
  edited("Removed a course");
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
  const before = S.options.map((o) => [...o]);
  const other = S.options[1 - bit];
  if (other[0] === day && other[1] === slot) S.options[1 - bit] = [...S.options[bit]];   // dropped on the other slot: swap
  S.options[bit] = [day, slot];
  followOptions(before);
  for (const b of [0, 1]) $("#opt" + b).value = S.options[b].join("|");
  renderCourses();
  edited(`${slotName(S.options[bit])} is now Slot ${"AB"[bit]}`);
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
    if (moveCourse(i, to)) { renderCourses(); edited(`Moved ${name} to position ${to + 1}`); }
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
