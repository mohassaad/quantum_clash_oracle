// Timetable Clash Oracle -- the result, the timetable grid, counts and charts.
// One of the page's scripts in static/js/, loaded in order (01 .. 07) as deferred classic
// scripts that share one scope. All solving happens on the server (/api/solve -> backend/ Qiskit).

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
  renderGuide();
}

// A short "what next?" note above the timetable when the problem has nothing to search, or no answer
function renderGuide() {
  const g = $("#ttGuide"), on = R.rules.filter((r) => r.on).length;
  let html = "";
  if (!on && !nPrefs(R)) {
    html = `<b>Nothing clashes yet, so every plan works and Grover has nothing to search for.</b>
      Give two courses the same doctor, student group or room (click ✎ on a course), or add a clash rule yourself.
      <span class="guide-actions"><button type="button" class="btn" data-edit="0">Edit ${esc(short(S.courses[0] || {}))}</button>
      <button type="button" class="link" data-goto-rules>Add a clash rule</button></span>`;
  } else if (!R.pending && !R.valid.length) {
    html = `<b>No timetable can obey every rule.</b> Switch a clash rule off, or remove a preference.
      <span class="guide-actions"><button type="button" class="link" data-goto-rules>Go to the clash rules</button></span>`;
  }
  g.innerHTML = html;
  g.hidden = !html;
}

// Circuit and Analysis are drawn only when their section is near the viewport (and prefetched once
// after the first solve); drawings and charts are cached, so coming back is instant
function renderTab(i) {
  if (!R) return;
  if (i === 1) {
    renderOracle();
    if (!R.pending) { showCircuit(); loadCircStats(); }
  }
  if (i === 2 && !R.pending) { renderCounts(); showCurve(); showResults(); }
}

function prefetch() {
  if (!LAZY.results) fetch("/api/results").then((r) => r.json()).then((d) => { LAZY.results = d; if (TAB.near[2]) showResults(); }).catch(() => {});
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
    d.style.setProperty("--c", `var(--d${rcol(Math.max(0, courseOfBit(k)))})`);   // each digit in its course's colour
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
    "Grover's answer": r.answer ? planLabel(r.answer, r) : "none",
    "Valid plans": `${r.valid.length} of ${r.n_plans ?? r.n_states}` + (r.valid.length && r.valid.length <= 4 ? ` (${r.valid.map((p) => planName(p, r)).join(", ")})` : ""),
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
      ["Valid plans", esc(`${R.valid.length} of ${R.n_plans ?? R.n_states}`), esc(`random guess ${pct(R.random_guess)}`)],
      ["Oracle calls", sk, esc(`brute force checks ${R.classical_checks}`)],
      ["Qubits", esc(R.qubits), esc(`${R.courses.length} courses + ${R.rules.filter((r) => r.on).length} checkers`)],
    ];
    $("#metrics").innerHTML = m.map(([k, v, t]) => `<div class="metric"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${t}</div></div>`).join("");
    return;
  }
  const m = [
    ["Success rate", ran ? pct(R.success_rate) : "—", ran ? `theory ${pct(R.theory)}` : "Grover did not run"],
    ["Valid plans", `${R.valid.length} of ${R.n_plans ?? R.n_states}`, `random guess ${pct(R.random_guess)}`],
    ["Oracle calls", ran ? R.rounds : "—", ran ? `${R.best_rounds} is best · brute force checks ${R.classical_checks}` : `brute force checks ${R.classical_checks}`],
    ["Qubits", R.qubits, R.layout ? `${R.n_decision} for ${R.courses.length} courses' sections + ${R.checkers} checkers`
      : `${R.courses.length} courses + ${R.rules.filter((r) => r.on).length} checkers`],
  ];
  $("#metrics").innerHTML = m.map(([k, v, s]) => `<div class="metric"><div class="k">${k}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`).join("");
}

// ---------------------------------------------------------------- timetable
function entriesFor(plan) {
  // each course at its chosen section (Slot A / B, or one of its own sections in Custom timetable)
  const out = R.courses.map((c, i) => { const t = timeOf(plan, i); return { ...c, day: t[0], slot: +t[1], sec: secOf(plan, i), decision: true, i }; });
  return out.concat(R.fixed.map((f) => ({ ...f, short: f.name, decision: false })));
}

function renderViews() {
  const all = entriesFor(R.answer && R.plans[R.answer] ? R.answer : R.valid[0] || "0".repeat(planBits()));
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
  if (R.answer && R.plans[R.answer]) return R.answer;            // with sections, an unused code is no timetable
  if (R.pending && lastFinal?.answer && R.valid.includes(lastFinal.answer)) return lastFinal.answer;
  if (R.valid.length) return R.valid[0];
  return "0".repeat(planBits());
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
    return `${planName(p)} · ${R.valid.includes(p) ? "valid" : c ? `${c} clash${c === 1 ? "" : "es"}` : "preference not met"}`;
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
  const cand = new Set((R.layout ? R.layout.flatMap((c) => c.sections) : R.options).map((o) => o[0] + o[1]));

  // small glyphs on the tiles: lab or lecture (top left; a warning sign when the course clashes), and "..."
const TILE_ICON = {
  lab: `<svg class="tico" viewBox="0 0 20 20" aria-hidden="true"><path d="M8 2.5h4M8.7 2.5v5L4.2 15.3A1.5 1.5 0 0 0 5.5 17.5h9a1.5 1.5 0 0 0 1.3-2.2L11.3 7.5v-5M6.2 12h7.6"/></svg>`,
  lecture: `<svg class="tico" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 5.2C8.4 4 6 3.6 3 3.8v11c3-.2 5.4.2 7 1.4 1.6-1.2 4-1.6 7-1.4v-11c-3-.2-5.4.2-7 1.4zM10 5.2v11"/></svg>`,
  clash: `<svg class="tico" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.8 18 16.8H2zM10 8v4.2M10 14.4v.1"/></svg>`,
  more: `<svg viewBox="0 0 14 4" aria-hidden="true"><circle cx="2" cy="2" r="1.5"/><circle cx="7" cy="2" r="1.5"/><circle cx="12" cy="2" r="1.5"/></svg>`,
};
// decided courses are tiles: qubit value, room and doctor, and the share of Grover's shots that put
  // the course in this slot; the fixed sample classes stay quiet one-liners
  const m = marginals();
  const card = ({ e, idx }) => {
    const why = clashes.filter(([a, b]) => a === idx || b === idx)
      .map(([a, b, r]) => `Clash with ${entries[a === idx ? b : a].short}: ${r.join(", ")}`);
    if (!e.decision) {
      const tip = [e.name, [e.room, e.lecturer, e.group].filter(Boolean).join(" · "), ...why].filter(Boolean).join("\n");
      return `<div class="class fx${why.length ? " bad" : ""}" title="${esc(tip)}"><b>${esc(e.name)}</b><i>${esc(e.room || "")}</i></div>`;
    }
    const sec = secOf(plan, e.i), code = codeOf(plan, e.i);
    const prob = m ? m[e.i][sec] : null;
    const share = prob === null ? "" : prob > 0 && prob < 0.01 ? "<1%" : `${Math.round(100 * prob)}%`;
    const who = (e.lecturer || "").replace(/^Dr\.?\s+/, "");
    const where = R.layout ? `section ${SEC_LETTERS[sec]} (${e.day} · Slot ${e.slot})` : `slot ${"AB"[sec]}`;
    const tip = [e.name, [e.room, e.lecturer, e.group].filter(Boolean).join(" · "), R.layout ? `Section ${SEC_LETTERS[sec]} of ${R.layout[e.i].k}` : "",
      prob === null ? "" : `${share} of Grover's shots put ${e.short} in ${where}`, ...why].filter(Boolean).join("\n");
    const glyph = why.length ? TILE_ICON.clash : /\blab\b/i.test(`${e.name} ${e.room}`) ? TILE_ICON.lab : TILE_ICON.lecture;
    return `<div class="class tile${why.length ? " bad" : ""}" data-q="${e.i}" tabindex="0" style="--c:${rcolor(e.i)};${tileVars(e.i)}${prob === null ? "" : `;--p:${prob.toFixed(3)}`}" title="${esc(tip)}">
      <span class="thead">${glyph}<b>${esc(e.name)}</b><button type="button" class="tmore" data-tile-edit="${e.i}" aria-label="Edit ${esc(e.short || e.name)}" title="Edit ${esc(e.short || e.name)}">${TILE_ICON.more}</button></span>
      <i>${why.length ? `<span class="tclash">Clash</span> ` : ""}${esc(e.room || who || "")}</i>
      <span class="trow"><span class="tket" aria-label="${R.layout ? `section ${SEC_LETTERS[sec]}, qubits ${code}` : "qubit value"}">${R.layout ? `${SEC_LETTERS[sec]} ` : ""}|${code}⟩</span>${prob === null ? "" : `<span class="pbar" aria-hidden="true"><span></span></span><span class="pnum" title="${share} of Grover's shots put this course here">${share}</span>`}</span></div>`;
  };
  const cell = (d, s) => shown.filter(({ e }) => e.day === d && e.slot === s).map(card).join("");

  // the candidate cells: Slot A and B, or every course's sections (Custom timetable)
  const stageCells = R.layout ? R.layout.flatMap((c) => c.sections) : R.options;
  const stageDays = new Set(stageCells.map((o) => o[0])), stageRows = new Set(stageCells.map((o) => +o[1]));
  let grid = `<div class="scroll tt-grid"><table class="week"><thead><tr><th class="t"></th>${D.days.map((d) => `<th${stageDays.has(d) ? ' class="stagecol"' : ""}>${d}</th>`).join("")}</tr></thead><tbody>`;
  D.slots.forEach((s, k) => {
    grid += `<tr><td class="t${stageRows.has(k + 1) ? " stagerow" : ""}" title="${esc(s.label)}, ${esc(s.time)}"><b>${esc(s.label)}</b><span>${esc(s.time)}</span></td>`;
    for (const d of D.days) {
      const opt = R.layout ? -1 : R.options.findIndex((o) => o[0] === d && o[1] === k + 1);   // "Slot A |0⟩" marks: 2-slot model only
      const cls = [hot.has(d + (k + 1)) ? "hot" : "", cand.has(d + (k + 1)) ? "cand stage" : ""].filter(Boolean).join(" ");
      grid += `<td class="${cls}" data-cell="${d}|${k + 1}">${opt >= 0 ? `<span class="optmark">Slot ${"AB"[opt]} <em>|${opt}⟩</em></span>` : ""}${cell(d, k + 1)}</td>`;
    }
    grid += "</tr>";
  });
  grid += `</tbody></table></div>`;                // how to read it: the "How to read" tooltip next to View
  let list = `<div class="ttlist">`;
  for (const d of D.days) {
    const rows = D.slots.map((s, k) => ({ s, html: cell(d, k + 1) })).filter((r) => r.html);
    if (rows.length) list += `<div class="ttday">${d}</div>` + rows.map((r) => `<div class="slotrow"><div class="t"><b>${esc(r.s.label)}</b>${esc(r.s.time)}</div><div>${r.html}</div></div>`).join("");
  }
  list += shown.length ? "</div>" : `<p class="hint">Nothing scheduled for this view.</p></div>`;
  const snap = tileSnapshot();
  $("#timetable").innerHTML = grid + list;
  if (PICK) document.querySelectorAll("#timetable td[data-cell]").forEach((td) => { td.tabIndex = 0; });
  timetableFx(plan, snap);
}

// ---------------------------------------------------------------- timetable: clash threads and the collapse
let lastCollapse = null;
let threadRO = null;

// share of the shots that put each course in each of its sections: m[course][section]; null before
// Grover's counts arrive (2-slot model: [slot A, slot B])
function marginals() {
  const counts = R.counts || {}, total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total || R.pending) return null;
  return R.courses.map((_, q) => {
    const share = sectionsOf(q).map(() => 0);
    for (const [p, c] of Object.entries(counts)) { const k = secOf(p, q); if (k < share.length) share[k] += c / total; }
    return share;
  });
}

// everything that moves in the timetable; any new render cancels what is still running
const FX = { anims: [], timers: [] };
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function cancelFx() {
  FX.anims.forEach((x) => x.cancel());
  FX.timers.forEach(clearTimeout);
  FX.anims = []; FX.timers = [];
}
const later = (ms, fn) => FX.timers.push(setTimeout(fn, ms));

function tileSnapshot() {
  const w = $("#timetable .tt-grid");
  if (!w || !w.offsetParent) return null;
  return { plan: w.dataset.plan, rects: new Map([...w.querySelectorAll(".tile[data-q]")].map((t) => [+t.dataset.q, t.getBoundingClientRect()])) };
}

function timetableFx(plan, snap) {
  cancelFx();
  const wrap = $("#timetable .tt-grid");
  if (!wrap) return;
  wrap.dataset.plan = plan;
  hookThreads(wrap);
  if (!threadRO) threadRO = new ResizeObserver(() => { const w = $("#timetable .tt-grid"); if (w && !w.classList.contains("collapsing")) drawThreads(w, { animate: false }); });
  threadRO.disconnect();
  threadRO.observe(wrap);
  // Grover's rounds and the measurement play on first load, when the answer changes, for New shots
  // and Replay; an edit that keeps the same answer updates quietly. Nothing moves with reduced motion.
  const k = `${plan}|${S.seed}|${R.options.join("/")}|${R.key || ""}`;
  const fresh = !R.pending && plan === R.answer && marginals() && k !== lastCollapse;
  if (fresh) lastCollapse = k;
  if (!wrap.offsetParent || calm()) { drawThreads(wrap, { animate: false }); return; }
  if (fresh) { playRounds(wrap, plan); return; }
  if (snap && snap.plan && snap.plan !== plan && snap.rects.size) { slideTiles(wrap, snap); return; }
  drawThreads(wrap, { animate: true });
}

// another plan in the switcher: every course slides from its old cell to its new one
function slideTiles(wrap, snap) {
  wrap.classList.add("collapsing");                    // threads wait until the tiles have arrived
  for (const t of wrap.querySelectorAll(".tile[data-q]")) {
    const old = snap.rects.get(+t.dataset.q), now = t.getBoundingClientRect();
    if (!old) continue;
    const dx = old.left - now.left, dy = old.top - now.top;
    if (Math.abs(dx) + Math.abs(dy) < 2) continue;
    FX.anims.push(t.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }],
      { duration: 420, easing: "cubic-bezier(.2,.7,.2,1)" }));
  }
  later(440, () => { wrap.classList.remove("collapsing"); drawThreads(wrap, { animate: true }); });
}

let lastThreads = new Map();                           // "a-b" -> { d, bad } of the threads last drawn
function drawThreads(wrap, { animate = false } = {}) {
  wrap.querySelector("svg.threads")?.remove();
  const table = wrap.querySelector("table");
  if (!table || !wrap.offsetParent || !R) return;
  const base = wrap.getBoundingClientRect();
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left - base.left + wrap.scrollLeft, y: r.top - base.top + wrap.scrollTop, w: r.width, h: r.height }; };
  const tiles = new Map([...wrap.querySelectorAll(".tile[data-q]")].map((t) => [+t.dataset.q, t]));
  const W = table.scrollWidth, H = table.scrollHeight;
  const LANE = 18, TAG_H = 18, CH = 6.7;              // lane spacing; tag height; width of one 11px mono character
  const placed = [];                                   // tags already placed, so no two overlap
  const free = (x, y, w) => !placed.some((t) => Math.abs(t.x - x) < (t.w + w) / 2 + 4 && Math.abs(t.y - y) < TAG_H + 3);
  // put a tag centred on (x, y), sliding along the line (between y0 and y1) until it is free
  const place = (x, y, w, y0 = y, y1 = y) => {
    const lo = Math.min(y0, y1) + TAG_H / 2 + 2, hi = Math.max(y0, y1) - TAG_H / 2 - 2;
    for (let k = 0; k < 24; k++) {
      const yy = k === 0 ? y : y + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (TAG_H + 4);
      if ((hi < lo || (yy >= lo && yy <= hi)) && free(x, yy, w)) { placed.push({ x, y: yy, w }); return yy; }
    }
    placed.push({ x, y, w });
    return y;
  };
  let lane = 0;                                        // each bracket gets its own lane, so threads never overlap
  let paths = "", tags = "";
  const now = new Map();
  for (const r of R.rules) {
    if (!r.on) continue;
    const [a, b] = r.pair, ta = tiles.get(a), tb = tiles.get(b);
    if (!ta || !tb) continue;
    const A = box(ta), B = box(tb), same = ta.parentElement === tb.parentElement;
    const label = r.reasons.map((x) => x.replace(/^same /, "")).join(", ");
    const tw = label.length * CH + 14;
    let d, tx, ty;
    if (same) {                                        // both in one cell: a red loop beside the cell, tag on the loop
      const x1 = A.x + A.w, y1 = A.y + A.h / 2, x2 = B.x + B.w, y2 = B.y + B.h / 2, bulge = 24 + Math.abs(y2 - y1) * 0.35;
      d = `M${x1},${y1} C${x1 + bulge},${y1} ${x2 + bulge},${y2} ${x2},${y2}`;
      tx = Math.max(x1, x2) + bulge * 0.75 + tw / 2 - 6;
      ty = place(tx, (y1 + y2) / 2, tw);
    } else {
      const [Lf, Rt] = A.x < B.x ? [A, B] : [B, A];
      const x1 = Lf.x + Lf.w, y1 = Lf.y + Lf.h / 2, x2 = Rt.x, y2 = Rt.y + Rt.h / 2;
      if (x2 - x1 > 60) {                              // stages far apart in a row: a gentle S, tag at its middle
        const mx = (x1 + x2) / 2;
        d = `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
        tx = mx; ty = place(mx, (y1 + y2) / 2, tw, y1, y2);
      } else {                                         // stages close or stacked: a bracket in its own lane, tag on the lane
        const ya = A.y + A.h / 2, yb = B.y + B.h / 2, xa = A.x + A.w, xb = B.x + B.w;
        const lx0 = Math.max(xa, xb) + 18 + lane++ * LANE, rr = Math.min(9, Math.abs(yb - ya) / 2), dir = yb > ya ? 1 : -1;
        d = `M${xa},${ya} H${lx0 - rr} Q${lx0},${ya} ${lx0},${ya + dir * rr} V${yb - dir * rr} Q${lx0},${yb} ${lx0 - rr},${yb} H${xb}`;
        tx = lx0; ty = place(lx0, (ya + yb) / 2, tw, ya, yb);
      }
    }
    const k = `data-a="${a}" data-b="${b}"`, cls = `thread${same ? " bad" : ""}`;
    now.set(`${a}-${b}`, { d, bad: same });
    paths += `<g class="${cls}" ${k}><path d="${d}"/></g>`;
    // the tag is drawn above every line (its own layer), sits on its line and is outlined in the line's colour
    tags += `<g class="${cls} tag" ${k} transform="translate(${tx.toFixed(1)},${ty.toFixed(1)})">
      <rect x="${(-tw / 2).toFixed(1)}" y="${-TAG_H / 2}" width="${tw.toFixed(1)}" height="${TAG_H}" rx="${TAG_H / 2}"/><text y="4">${esc(label)}</text></g>`;
  }
  wrap.insertAdjacentHTML("beforeend", `<svg class="threads" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${paths}${tags}</svg>`);
  if (animate && !calm() && lastThreads.size) {
    // compare with the threads drawn last time: a rule switched off or deleted snaps away, a new rule
    // (or a rule that just turned into a clash) draws itself from one course to the other
    const active = new Set(R.rules.filter((r) => r.on).map((r) => `${r.pair[0]}-${r.pair[1]}`));
    const fx = [];
    for (const [key, t] of lastThreads) if (!now.has(key) && !active.has(key)) fx.push({ d: t.d, kind: "snap", bad: t.bad });
    for (const [key, t] of now) { const was = lastThreads.get(key); if (!was || was.bad !== t.bad) fx.push({ d: t.d, kind: "draw", bad: t.bad }); }
    if (fx.length) threadEffects(wrap, W, H, fx);
  }
  lastThreads = now;
}

// Effects on their own layer in #timetable, so the next render (the preview is followed by the
// server's answer a moment later) does not cut them short
function threadEffects(wrap, W, H, fx) {
  const host = $("#timetable");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "threads-fx");
  svg.setAttribute("width", W); svg.setAttribute("height", H); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("aria-hidden", "true");
  svg.style.left = `${wrap.offsetLeft - wrap.scrollLeft}px`; svg.style.top = `${wrap.offsetTop - wrap.scrollTop}px`;
  svg.innerHTML = fx.map((f) => `<path class="${f.kind}${f.bad ? " bad" : ""}" d="${f.d}" pathLength="1"/>`).join("");
  host.appendChild(svg);
  svg.querySelectorAll("path.draw").forEach((path) => path.animate(
    [{ strokeDashoffset: 1, opacity: 1 }, { strokeDashoffset: 0, opacity: 1, offset: 0.7 }, { strokeDashoffset: 0, opacity: 0 }],
    { duration: 900, easing: "cubic-bezier(.3,.6,.2,1)", fill: "forwards" }));
  svg.querySelectorAll("path.snap").forEach((path) => path.animate(
    [{ opacity: 0.95, transform: "none" }, { opacity: 0.95, offset: 0.25 }, { opacity: 0, transform: "translateY(12px)" }],
    { duration: 700, easing: "ease-in", fill: "forwards" }));
  setTimeout(() => svg.remove(), 950);
}

// hover or focus a course: its threads light up with their reasons, unrelated classes fade
function hookThreads(wrap) {
  const lit = (q) => {
    wrap.classList.toggle("focus", q !== null);
    const rel = new Set(q === null ? [] : [q]);
    wrap.querySelectorAll(".thread").forEach((g) => {
      const on = q !== null && (+g.dataset.a === q || +g.dataset.b === q);
      g.classList.toggle("lit", on);
      if (on) {
        rel.add(+g.dataset.a); rel.add(+g.dataset.b);
        g.style.setProperty("--tc", rcolor(+g.dataset.a === q ? +g.dataset.b : +g.dataset.a));   // where the line goes
      } else g.style.removeProperty("--tc");
    });
    wrap.querySelectorAll(".class").forEach((t) => t.classList.toggle("rel", t.dataset.q !== undefined && rel.has(+t.dataset.q)));
  };
  const tileOf = (ev) => ev.target.closest?.(".tile[data-q]");
  wrap.addEventListener("pointerover", (ev) => { const t = tileOf(ev); lit(t ? +t.dataset.q : null); });
  wrap.addEventListener("pointerleave", () => lit(null));
  wrap.addEventListener("focusin", (ev) => { const t = tileOf(ev); if (t) lit(+t.dataset.q); });
  wrap.addEventListener("focusout", () => lit(null));
}

// Grover, played on the timetable:
//   superposition  every course also appears, dashed, in its other slot (that stage grows to hold it);
//   rounds         the stages pulse once per Grover round; the copies in the answer's slots brighten
//                  and the others fade, following the real chance of a valid plan after each round;
//   measurement    the copies in the other slots vanish, the courses settle and their bars fill.
// About 2.5 s in all; any edit or click that re-renders the timetable stops it.
function playRounds(wrap, plan) {
  const M = R.valid.length, N = R.n_states, k = Math.max(0, R.rounds | 0);
  const theta = Math.asin(Math.sqrt(Math.min(1, M / N)));
  const P = (j) => Math.sin((2 * j + 1) * theta) ** 2;          // = the exact simulation (see the Analysis section)
  const steps = k <= 6 ? [...Array(k)].map((_, j) => j + 1) : [...Array(6)].map((_, j) => Math.round(((j + 1) * k) / 6));
  const SPLIT = 480, ROUND = steps.length ? Math.min(420, 1300 / steps.length) : 0, MEASURE = 700, STAG = 70;
  const T = SPLIT + steps.length * ROUND + MEASURE;
  const ease = "cubic-bezier(.2,.7,.2,1)";
  wrap.classList.add("collapsing");

  // every course also appears in the other stage, below that stage's own courses, as a dashed copy:
  // the stage grows to hold it, so nothing is drawn on top of anything else
  // a copy in every other section of the course (one other slot in the 2-slot model)
  const others = (q) => {
    const now = secOf(plan, q);
    return sectionsOf(q).map((t, k) => ({ t, k })).filter(({ k }) => k !== now).map(({ t, k }) => ({
      cell: wrap.querySelector(`td[data-cell="${t[0]}|${t[1]}"]`),
      ket: R.layout ? `${SEC_LETTERS[k]} |${k.toString(2).padStart(R.layout[q].bits, "0")}⟩` : `|${k}⟩` }));
  };
  const tiles = [...wrap.querySelectorAll(".tile[data-q]")];
  const copies = [];
  tiles.forEach((t) => {
    for (const o of others(+t.dataset.q)) {
      if (!o.cell) continue;
      const g = t.cloneNode(true);
      g.classList.add("ghost");
      g.removeAttribute("tabindex"); g.removeAttribute("title"); g.removeAttribute("data-q");
      // slim: the name and the other qubit value only (no edit button, no bar)
      const ket = Object.assign(document.createElement("span"), { className: "tket", textContent: o.ket });
      g.querySelector(".tmore")?.replaceWith(ket);
      g.querySelector(".trow")?.remove();
      o.cell.appendChild(g);
      copies.push([t, g]);
    }
  });
  const animated = new Set();                    // each course's own tile animates once, however many copies
  copies.forEach(([t, g], i) => {
    const h = g.offsetHeight, delay = i * STAG, at = (ms) => ms / T;
    const roundsOf = (home) => steps.map((j, s2) => ({ offset: at(SPLIT + (s2 + 1) * ROUND), opacity: home ? 0.3 + 0.7 * P(j) : 0.08 + 0.5 * (1 - P(j)) }));
    const timing = { duration: T, delay, easing: "linear", fill: "both" };
    const first = !animated.has(t);
    animated.add(t);
    // the course in its own slot: half there at first, then as likely as a valid plan, then all there
    if (first) FX.anims.push(t.animate([{ offset: 0, opacity: 0.5, filter: "blur(1.5px)" }, { offset: at(SPLIT), opacity: 0.5, filter: "blur(0px)" },
      ...roundsOf(true).map((f) => ({ ...f, filter: "blur(0px)" })),
      { offset: at(T - MEASURE * 0.6), opacity: 1, transform: "scale(1.02)" }, { offset: 1, opacity: 1, transform: "none" }], timing));
    // its copy in the other slot: grows in, fades with every round, shrinks away at the measurement
    FX.anims.push(g.animate([{ offset: 0, height: "0px", marginBottom: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px" },
      { offset: at(SPLIT), height: `${h}px`, marginBottom: "6px", opacity: 0.5 },
      ...roundsOf(false).map((f) => ({ ...f, height: `${h}px`, marginBottom: "6px" })),
      { offset: at(T - MEASURE), height: `${h}px`, marginBottom: "6px", opacity: 0.12 },
      { offset: 1, height: "0px", marginBottom: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px" }], { ...timing, easing: "ease-in-out" }));
    // the bar fills and the share appears as the course settles
    const bar = first && t.querySelector(".pbar span"), num = first && t.querySelector(".pnum");
    if (bar) FX.anims.push(bar.animate([{ width: "0%" }, { width: getComputedStyle(bar).width }], { duration: MEASURE, delay: delay + T - MEASURE, easing: ease, fill: "backwards" }));
    if (num) FX.anims.push(num.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MEASURE, delay: delay + T - MEASURE, fill: "backwards" }));
  });

  // the stages pulse once per round; a caption says which round and how likely a valid plan is now
  const cap = document.createElement("div");
  cap.className = "fxcap";
  cap.setAttribute("aria-hidden", "true");
  wrap.appendChild(cap);
  const say = (text) => { cap.textContent = text; };
  say(`Superposition · all ${N} plans at once`);
  steps.forEach((j, s2) => later(SPLIT + s2 * ROUND, () => {
    say(`Round ${j} of ${k} · ${pct(P(j))} on valid plans`);
    wrap.querySelectorAll("td.stage").forEach((td) => { td.classList.remove("pulse"); void td.offsetWidth; td.classList.add("pulse"); });
  }));
  later(SPLIT + steps.length * ROUND, () => say(R.layout ? `Measured · ${planName(plan)} · |${plan}⟩` : `Measured · |${plan}⟩`));
  const end = T + Math.max(0, copies.length - 1) * STAG + 30;
  later(end, () => {
    FX.anims.forEach((x) => x.cancel());                         // the final frames equal the normal look
    FX.anims = [];
    wrap.querySelectorAll(".ghost").forEach((x) => x.remove());
    wrap.querySelectorAll("td.stage.pulse").forEach((td) => td.classList.remove("pulse"));
    wrap.classList.remove("collapsing");
    cap.classList.add("out");
    if (wrap.isConnected) drawThreads(wrap, { animate: true });
  });
  later(end + 900, () => cap.remove());
}

// Replay: Grover's rounds and the measurement again, for the same result
function replayRounds() {
  if (!R || R.pending || !marginals()) return;
  S.shown = null;
  lastCollapse = null;
  renderTimetable();
}

// ---------------------------------------------------------------- counts
function hbars(el, counts, valid, plans, total) {
  const max = Math.max(1, ...plans.map((p) => counts[p] || 0));
  el.innerHTML = plans.map((p) => {
    const n = counts[p] || 0;
    return `<div class="hbar ${valid.includes(p) ? "ok" : ""}" title="${esc(planLabel(p))}: ${n} shots${valid.includes(p) ? " (valid)" : ""}">
      <span class="lab">${esc(planLabel(p))}</span><span class="track"><span class="fill" style="width:${(100 * n / max).toFixed(1)}%;display:block"></span></span>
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
  const one = CIRC.view === "one" && c && c.one && c.rounds > 1;      // with 1 round, "one round" is the full circuit
  const ckey = c && (one ? c.one : c.keys)[theme()];
  $$("[data-cview]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.cview === CIRC.view));
  if (!c) {
    box.classList.remove("redrawing");
    box.innerHTML = `<span class="hint">No rules or preferences, so there is no oracle to draw.</span>`;
    $("#circHint").textContent = "";
    return;
  }
  const done = (url) => {
    if (R !== r) return;
    if (box.querySelector("img")?.getAttribute("src") !== url) box.innerHTML = `<img alt="${one ? "One round of the Grover circuit" : "The full Grover circuit"} for this problem" src="${url}">`;
    box.classList.toggle("one", one);
    box.classList.remove("redrawing");
    $("#circMax").disabled = false;
    if (!$("#viewer").hidden && $("#vImg").getAttribute("src") !== url) openViewer();
    const n = r.courses.length, q = r.qubits;
    $("#circHint").textContent = one
      ? `One of the ${c.rounds} rounds, with the start and the measurement. Full circuit shows all ${c.rounds}.`
      : `Hadamards, then ${c.rounds} × (oracle + diffuser), then measurement.`;
  };
  if (LAZY.circuits.has(ckey)) { done(LAZY.circuits.get(ckey)); return; }
  box.classList.add("redrawing");                    // the previous drawing stays, dimmed
  $("#circHint").textContent = "Drawing the circuit for your change…";
  try { done(await getCircuit(ckey)); }
  catch (e) { if (R === r) { box.classList.remove("redrawing"); box.innerHTML = `<span class="hint">${esc(e.message)}</span>`; } }
}
