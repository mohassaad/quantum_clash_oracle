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
  // a course's sections (Custom timetable): pick a day and slot, add one (up to 4), remove one (down to 2)
  const sectionsChanged = (c, note, focusSel) => {
    renderDrawer();
    document.querySelector(`#drawerBody ${focusSel}`)?.focus();
    renderChips();
    edited(note);
  };
  $("#drawerBody").addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.dataset.sec !== undefined) {
      const c = S.courses[+t.dataset.sec], k = +t.dataset.k;
      const [day, slot] = t.value.split("|");
      c.sections[k] = [day, +slot];
      sectionsChanged(c, `${short(c)}: section ${SEC_LETTERS[k]} is now ${day} · Slot ${slot}`, `[data-sec="${t.dataset.sec}"][data-k="${k}"]`);
      return;
    }
    if (!t.dataset.f) return;
    const i = +t.dataset.i;
    if (t.dataset.f === "name") maybeAutofill(i);
    remember(i);
  });
  $("#drawerBody").addEventListener("click", (ev) => {
    const add = ev.target.closest("[data-secadd]");
    if (add) {
      const i = +add.dataset.secadd, c = S.courses[i];
      if (c.sections.length >= MAX_SECTIONS) return;
      const free = D.days.flatMap((d) => D.slots.map((_, k) => [d, k + 1])).find((t) => !c.sections.some((u) => sameTime(u, t)));
      c.sections.push(free);
      sectionsChanged(c, `${short(c)}: added section ${SEC_LETTERS[c.sections.length - 1]}`, `[data-sec="${i}"][data-k="${c.sections.length - 1}"]`);
      return;
    }
    const del = ev.target.closest("[data-secdel]");
    if (del) {
      const i = +del.dataset.secdel, k = +del.dataset.k, c = S.courses[i];
      if (c.sections.length <= 2) return;
      c.sections.splice(k, 1);
      const p = SEC_LETTERS.indexOf(c.pref || "-");      // a preference follows its section, or goes with it
      if (p === k) c.pref = "";
      else if (p > k) c.pref = SEC_LETTERS[p - 1];
      sectionsChanged(c, `${short(c)}: removed a section`, `[data-secadd="${i}"]`);
      return;
    }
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
    S.courses.push({ name: `Course ${n}`, short: "", lecturer: "", group: "", room: "", pref: "", col: freeColour(),
      ...(S.mode === "custom" ? { sections: S.options.map((o) => [o[0], +o[1]]) } : {}) });   // the first two: the current slots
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
      const before = S.options.map((o) => [...o]);
      S.options[b] = ev.target.value.split("|").map((v, i) => (i ? +v : v));
      followOptions(before);                           // Custom timetable: sections that matched the slot follow it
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
  $("#reset").addEventListener("click", () => { loadDefaults(S.mode); edited(S.mode === "custom" ? "Started a new custom timetable" : "Reset to the example"); });
  const setMode = (mode) => { loadDefaults(mode); edited(mode === "custom" ? "Started a custom timetable" : "Back to our example"); };
  $("#modeExample").addEventListener("click", () => setMode("example"));
  $("#modeCustom").addEventListener("click", () => setMode("custom"));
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

// Custom timetable: every course starts with two sections, the default Slot A and Slot B
function blankCourses(n) {
  return Array.from({ length: n }, (_, i) => ({ name: `Course ${i + 1}`, short: "", lecturer: "", group: "", room: "", pref: "", col: i,
    sections: D.options.map((o) => [o[0], +o[1]]) }));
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
  // the Timetable section is sized to the window minus the header (one screen on desktop)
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
    runSim();                               // the one automatic run: on the first load, so the page isn't empty
  }
  renderRunStep();
  hwAvailability().then(renderIbm);                  // can this server reach IBM? (never shows the token)
}

start();
