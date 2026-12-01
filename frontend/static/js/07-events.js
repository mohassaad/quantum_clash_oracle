// Timetable Clash Oracle -- event wiring and start-up.
// One of the page's scripts in static/js/, loaded in order (01 .. 07) as deferred classic
// scripts that share one scope. All solving happens on the server (/api/solve -> backend/ Qiskit).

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
      edited(`Edited ${short(c)}`);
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
      edited(c.pref ? `${short(c)} now prefers slot ${c.pref}` : `${short(c)} has no preference`);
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
      edited(`Undid the fill for ${name}`);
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
  $("#timetable").addEventListener("click", (ev) => {
    const more = ev.target.closest("[data-tile-edit]");          // "..." on a tile: the course's drawer, like the chip's pencil
    if (more) {                                     // the tile is the run's course: find it in the current setup
      const c = R?._src?.[+more.dataset.tileEdit], i = c ? S.courses.indexOf(c) : +more.dataset.tileEdit;
      if (i < 0) toast("This course was removed. Press <b>Run on simulator</b> to update the timetable");
      else openDrawer(i, more);
      return;
    }
    placePicked(ev.target.closest("td[data-cell]"));
  });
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
      renderCourses(); edited(`Moved ${name} to position ${i + d + 1}`);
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
    edited("Added a course");
    openDrawer(S.courses.length - 1, $("#addCourse"));
    setTimeout(() => $("#drawerBody input.name")?.select(), 40);
  });
  const onRuleClick = (ev) => {
    const b = ev.target.closest("[data-rule]");
    if (!b) return;
    const pair = b.dataset.rule.split("-").map(Number), k = b.dataset.rule;
    const label = b.querySelector("b").textContent.trim();
    if (b.dataset.src === "custom") {               // the setup changes; the result shown stays as it was run
      S.extra = S.extra.filter((p) => key(p) !== k);
      edited(`Deleted rule ${label}`);
    } else {
      const off = S.disabled.some((p) => key(p) === k);
      S.disabled = off ? S.disabled.filter((p) => key(p) !== k) : [...S.disabled, pair];
      edited(`Switched rule ${label} ${off ? "on" : "off"}`);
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
    else if (localRules().some((r) => key(r.pair) === k && r.on)) { toast(`Rule ${esc(label)} already exists`); return; }
    else if (!S.extra.some((p) => key(p) === k)) S.extra.push([a, b]);
    edited(`Added rule ${label}`);
  });
  for (const b of [0, 1]) {
    $("#opt" + b).addEventListener("change", (ev) => {
      S.options[b] = ev.target.value.split("|").map((v, i) => (i ? +v : v));
      renderCourses();
      edited(`Slot ${b ? "B" : "A"} is now ${slotName(S.options[b])}`);
    });
  }
  const setRounds = (auto) => {
    S.autoRounds = auto;
    $("#roundsAuto").setAttribute("aria-pressed", auto);
    $("#roundsManual").setAttribute("aria-pressed", !auto);
    $("#stepper").hidden = auto;
    if (!auto && R && R.best_rounds !== null) { S.rounds = R.rounds; $("#rVal").textContent = S.rounds; }
    edited(auto ? "Using the best number of rounds" : `Using ${S.rounds} rounds`);
  };
  $("#roundsAuto").addEventListener("click", () => setRounds(true));
  $("#roundsManual").addEventListener("click", () => setRounds(false));
  const bump = (d) => { S.rounds = Math.max(0, Math.min(12, S.rounds + d)); $("#rVal").textContent = S.rounds; edited(`Using ${S.rounds} rounds`); };
  $("#rMinus").addEventListener("click", () => bump(-1));
  $("#rPlus").addEventListener("click", () => bump(1));
  $("#shots").addEventListener("change", (ev) => { S.shots = +ev.target.value; edited(`${S.shots} shots`); });
  $("#resample").addEventListener("click", () => {          // a run, as before: same setup, new random shots
    if (RUN.busy || !setupCheck().ok) return;
    S.seed += 1;
    runSim("Ran the simulation again with new random samples", "resample");
  });
  $("#runSim").addEventListener("click", () => runSim());
  $("#loaderStop").addEventListener("click", stopRun);              // Stop under the "Running" animation
  document.addEventListener("keydown", (ev) => {                    // Esc stops a run too
    if (ev.key === "Escape" && RUN.busy) { ev.preventDefault(); ev.stopImmediatePropagation(); stopRun(); }
  }, true);
  $("#replay").addEventListener("click", replayRounds);
  $("#showFixed").addEventListener("change", (ev) => { S.showFixed = ev.target.checked; edited(S.showFixed ? "Showing the other classes" : "Hiding the other classes"); });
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
  // Reset: only the timetable you are in (an edit: no run); the two modes keep their own state
  $("#reset").addEventListener("click", () => { loadDefaults(S.mode); edited(S.mode === "custom" ? "Started a new custom timetable" : "Reset to the example"); });
  $("#modeExample").addEventListener("click", () => switchMode("example"));
  $("#modeCustom").addEventListener("click", () => switchMode("custom"));
  wireSaved();
  $$("[data-cview]").forEach((b) => b.addEventListener("click", () => setCircView(b.dataset.cview)));
  $("#ttGuide").addEventListener("click", (ev) => {
    const e = ev.target.closest("[data-edit]");
    if (e) { openDrawer(+e.dataset.edit, e); return; }
    const g = ev.target.closest("[data-goto-rules]");
    if (g) openSetup(g, "#ruleA");                      // the clash rules are in the Setup drawer
  });
  $("#setupBtn").addEventListener("click", (ev) => openSetup(ev.currentTarget));
  for (const id of ["ibmCircuit", "ibmTimetable"]) {
    document.getElementById(id).addEventListener("click", (ev) => {
      const run = ev.target.closest("[data-ibm-run]");
      if (ev.target.closest("[data-goto-analysis]")) { ev.preventDefault(); $("#realChip").scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" }); return; }
      if (run && run.getAttribute("aria-disabled") === "true") return;      // the reason is in the tooltip
      if (run) { IBM.confirm = id; renderIbm(); document.querySelector(`#${id} [data-ibm-yes]`)?.focus(); }
      else if (ev.target.closest("[data-ibm-yes]")) runHardware(id).then(() => document.querySelector(`#${id} [data-ibm-run]`)?.focus());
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
  prevR = null;
  syncSetupUI();
}

// the controls that show the setup (mode switch, Setup drawer, Save) follow S
function syncSetupUI() {
  const mode = S.mode;
  $("#modeExample").setAttribute("aria-pressed", mode !== "custom");
  $("#modeCustom").setAttribute("aria-pressed", mode === "custom");
  $("#modeSeg").title = mode === "custom"
    ? "Your own timetable: name each course and give its doctor, student group and room. Courses that share one of them get a clash rule."
    : "The four bottleneck courses from the project.";
  if (!$("#opt0").options.length) {
    const opts = D.days.flatMap((d) => D.slots.map((s, k) => `<option value="${d}|${k + 1}" title="${s.time}">${d} · ${s.label} · ${s.time.split("–")[0]}</option>`)).join("");
    for (const b of [0, 1]) $("#opt" + b).innerHTML = opts;
  }
  for (const b of [0, 1]) $("#opt" + b).value = S.options[b].join("|");
  $("#roundsAuto").setAttribute("aria-pressed", S.autoRounds); $("#roundsManual").setAttribute("aria-pressed", !S.autoRounds);
  $("#stepper").hidden = S.autoRounds; $("#rVal").textContent = S.rounds;
  $("#shots").value = String(S.shots); $("#showFixed").checked = S.showFixed;
  $("#fixedRow").hidden = mode === "custom";       // the sample classes belong to our example only
  $("#saveBar").hidden = mode !== "custom";        // Save / Saved: Custom timetable only
  closeSavePop(); closeSavedMenu();
  renderCourses();
}

// ---------------------------------------------------------------- the two modes keep their own state
// "Our example" and "Custom timetable" each keep their courses, rules, preferences, settings, the plan
// shown and their last result. Switching shows that mode's result at once when it still matches its
// setup; otherwise (no result yet, or edited since) the simulator runs once, with the Running overlay.
const SETUP_KEYS = ["courses", "options", "disabled", "extra", "autoRounds", "rounds", "shots", "seed", "showFixed", "view", "shown"];
const MODES = { example: null, custom: null };
const modeLabel = (m) => (m === "custom" ? "Custom timetable" : "Our example");

function takeMode() {
  return { setup: Object.fromEntries(SETUP_KEYS.map((k) => [k, S[k]])), R: R?._mode === S.mode ? R : null,
    lastFinal: lastFinal?._mode === S.mode ? lastFinal : null, edits: [...EDITS] };
}

function switchMode(mode) {
  if (mode === S.mode || RUN.busy) return;
  MODES[S.mode] = takeMode();
  const snap = MODES[mode];
  if (snap) {
    S.mode = mode;
    Object.assign(S, snap.setup);
    if (snap.R) R = snap.R;                          // without its own result, the other one stays (marked outdated)
    lastFinal = snap.lastFinal;
    EDITS.splice(0, EDITS.length, ...snap.edits);
  } else {
    loadDefaults(mode);
    EDITS.length = 0;
  }
  prevR = null;
  syncSetupUI();
  store.set(STORE.mode, mode);
  persistCustom();
  showOrRun(`Switched to ${modeLabel(mode)}`);
}

// the mode's own result, if it still matches its setup; otherwise one run (cached problems answer at once)
function showOrRun(note) {
  edited();                                          // rules, outdated label, run buttons for this setup
  if (R && R._mode === S.mode && !outdated()) { showKeptResult(); return; }
  runSim(note);
}

// show a kept result as it was (no "what changed", no replay of Grover's rounds)
function showKeptResult() {
  $("#error").hidden = true;
  viewState(null);
  $("#answer").classList.remove("pending");
  editNote = "";
  lastCollapse = `${currentPlan()}|${S.seed}|${R.options.join("/")}`;
  renderResult();
  $("#changes").hidden = true;
  const on = R.rules.filter((r) => r.on).length;
  setStatus("ok", `Up to date · ${R.courses.length} courses · ${on} rule${on === 1 ? "" : "s"} · ${nPrefs(R)} preference${nPrefs(R) === 1 ? "" : "s"} · ${R.qubits} qubits · kept from before`);
  renderRunStep();
  markOutdated();
  for (const i of [1, 2]) if (TAB.near[i]) renderTab(i);
}

// ---------------------------------------------------------------- saving (this browser's localStorage)
const STORE = { custom: "tco.custom.v1", saved: "tco.saved.v1", mode: "tco.mode" };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
};
const COURSE_KEYS = ["name", "short", "lecturer", "group", "room", "pref"];

// the custom setup as plain data (courses and their details, rules, preferences, slots, settings)
function setupData() {
  return { v: 1, courses: S.courses.map((c, i) => ({ ...Object.fromEntries(COURSE_KEYS.map((k) => [k, c[k] || ""])), col: c.col ?? i })),
    options: S.options.map((o) => [o[0], +o[1]]), disabled: S.disabled.map((p) => [...p]), extra: S.extra.map((p) => [...p]),
    autoRounds: S.autoRounds, rounds: S.rounds, shots: S.shots, seed: S.seed };
}

// read back with care: anything malformed is dropped (the page then starts from the defaults)
function cleanSetup(x) {
  if (!x || typeof x !== "object" || !Array.isArray(x.courses)) return null;
  const n = x.courses.length;
  if (n < D.limits.min_courses || n > D.limits.max_courses) return null;
  const txt = (v, max) => String(v ?? "").slice(0, max);
  const courses = x.courses.map((c, i) => ({ name: txt(c?.name, 60) || `Course ${i + 1}`, short: txt(c?.short, 12), lecturer: txt(c?.lecturer, 60),
    group: txt(c?.group, 60), room: txt(c?.room, 60), pref: ["A", "B"].includes(c?.pref) ? c.pref : "", col: Number.isInteger(c?.col) ? c.col : i }));
  const cols = new Set();
  courses.forEach((c, i) => { if (cols.has(c.col)) c.col = Math.max(...cols) + 1 + i; cols.add(c.col); });
  const slotOk = (o) => Array.isArray(o) && D.days.includes(o[0]) && Number.isInteger(+o[1]) && +o[1] >= 1 && +o[1] <= D.slots.length;
  const options = Array.isArray(x.options) && x.options.length === 2 && x.options.every(slotOk) && x.options[0].join() !== x.options[1].join()
    ? x.options.map((o) => [o[0], +o[1]]) : D.options.map((o) => [...o]);
  const pairs = (list) => (Array.isArray(list) ? list : []).map((p) => [+p?.[0], +p?.[1]])
    .filter(([a, b]) => Number.isInteger(a) && Number.isInteger(b) && a !== b && a >= 0 && b >= 0 && a < n && b < n).map(([a, b]) => [Math.min(a, b), Math.max(a, b)]);
  const int = (v, lo, hi, dflt) => (Number.isInteger(+v) && +v >= lo && +v <= hi ? +v : dflt);
  return { courses, options, disabled: pairs(x.disabled), extra: pairs(x.extra), autoRounds: x.autoRounds !== false,
    rounds: int(x.rounds, 0, 12, 2), shots: [256, 512, 1024, 2048, 4096].includes(+x.shots) ? +x.shots : 1024, seed: int(x.seed, 0, 1e9, 7) };
}

function applySetup(setup) {
  Object.assign(S, setup, { courses: setup.courses.map((c) => ({ ...c })), view: "all", shown: null });
}

function persistCustom() {
  if (S.mode === "custom" && D) store.set(STORE.custom, setupData());
}

const savedList = () => { const s = store.get(STORE.saved); return s && typeof s === "object" && !Array.isArray(s) ? s : {}; };

function closeSavePop() { const p = $("#savePop"); if (p) { p.hidden = true; $("#saveBtn").setAttribute("aria-expanded", "false"); } }
function closeSavedMenu() { const m = $("#savedMenu"); if (m) { m.hidden = true; $("#savedBtn").setAttribute("aria-expanded", "false"); } }

function renderSavedMenu() {
  const all = Object.entries(savedList()).sort((a, b) => (b[1]?.savedAt || 0) - (a[1]?.savedAt || 0));
  $("#savedMenu").innerHTML = all.length ? all.map(([name, e]) => `<span class="saveditem">
      <button type="button" class="savedload" data-load-saved="${esc(name)}" title="Load ${esc(name)}">${esc(name)}
        <small>${(e?.setup?.courses || []).length} courses</small></button>
      <button type="button" class="link saveddel" data-del-saved="${esc(name)}" aria-label="Delete ${esc(name)}" title="Delete">Delete</button></span>`).join("")
    : `<span class="savedempty">Nothing saved yet</span>`;
}

function saveAs(name) {
  name = (name || "").trim().slice(0, 40) || "My timetable";
  const all = savedList();
  all[name] = { savedAt: Date.now(), setup: setupData() };
  closeSavePop();
  toast(store.set(STORE.saved, all) ? "Saved" : "Could not save: this browser does not allow storage");
  $("#saveBtn").focus();
}

function loadSaved(name) {
  const setup = cleanSetup(savedList()[name]?.setup);
  closeSavedMenu();
  if (!setup) { toast("That saved timetable could not be read"); return; }
  applySetup(setup);
  syncSetupUI();
  persistCustom();
  showOrRun(`Loaded ${name}`);
}

function wireSaved() {
  $("#saveBtn").addEventListener("click", () => {
    const open = $("#savePop").hidden;
    closeSavedMenu();
    $("#savePop").hidden = !open;
    $("#saveBtn").setAttribute("aria-expanded", open);
    if (open) { $("#saveName").value = $("#saveName").value.trim() || "My timetable"; $("#saveName").select(); $("#saveName").focus(); }
  });
  $("#saveOk").addEventListener("click", () => saveAs($("#saveName").value));
  $("#saveCancel").addEventListener("click", () => { closeSavePop(); $("#saveBtn").focus(); });
  $("#saveName").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") { ev.preventDefault(); saveAs($("#saveName").value); }
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); closeSavePop(); $("#saveBtn").focus(); }
  });
  $("#savedBtn").addEventListener("click", () => {
    const open = $("#savedMenu").hidden;
    closeSavePop();
    if (open) renderSavedMenu();
    $("#savedMenu").hidden = !open;
    $("#savedBtn").setAttribute("aria-expanded", open);
    if (open) $("#savedMenu button")?.focus();
  });
  $("#savedMenu").addEventListener("click", (ev) => {
    const del = ev.target.closest("[data-del-saved]");
    if (del) {
      const all = savedList();
      delete all[del.dataset.delSaved];
      store.set(STORE.saved, all);
      renderSavedMenu();
      toast("Deleted");
      ($("#savedMenu button") || $("#savedBtn")).focus();
      return;
    }
    const load = ev.target.closest("[data-load-saved]");
    if (load) loadSaved(load.dataset.loadSaved);
  });
  $("#savedMenu").addEventListener("keydown", (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); closeSavedMenu(); $("#savedBtn").focus(); } });
  document.addEventListener("pointerdown", (ev) => {
    if (!ev.target.closest("#saveBar")) { closeSavePop(); closeSavedMenu(); }
  });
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
  // the Timetable section is sized to the window minus the header (one screen on desktop)
  const setHead = () => document.documentElement.style.setProperty("--head-h", `${$("header").offsetHeight}px`);
  new ResizeObserver(setHead).observe($("header"));
  setHead();
  initTabs(renderTab);
  // the custom setup from the last visit (this browser) waits in its mode
  const kept = cleanSetup(store.get(STORE.custom));
  if (kept) MODES.custom = { setup: { ...kept, view: "all", shown: null }, R: null, lastFinal: null, edits: [] };
  loadDefaults();
  if (reduceMotion.matches) document.querySelector("svg.logo")?.pauseAnimations?.();   // electrons stay still
  const k = JSON.stringify(payload());
  if (boot?.result) {                       // the server precomputed the example: show it at once
    boot.result._k = k;
    cacheSet(k, boot.result);
    applyResult(boot.result, 0);
  } else {
    runSim();                               // the one automatic run: on the first load, so the page isn't empty
  }
  renderRunStep();
  hwAvailability().then(renderIbm);                  // can this server reach IBM? (never shows the token)
  if (store.get(STORE.mode) === "custom" && !RUN.busy) switchMode("custom");   // back where you were, run once
}

start();
