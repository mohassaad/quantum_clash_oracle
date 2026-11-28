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

// Circuit and Analysis are rendered only when their tab is open (and prefetched once after the first solve)
function renderTab(i) {
  clearBadge(i);
  if (!R) return;
  if (i === 1) {
    renderOracle();
    if (!R.pending) { showCircuit(); loadCircStats(); seenCircuit = R.circuit?.keys.dark ?? null; }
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
    const c = (R.plans[p] || []).length, shots = R.counts[p] ? ` · ${R.counts[p]} shots` : "";
    return `${p} · ${R.valid.includes(p) ? "valid" : c ? `${c} clash${c === 1 ? "" : "es"}` : "breaks a preference"}${p === R.answer ? " · answer" : ""}${shots}`;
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
      <span class="hint pos">${at + 1} of ${order.length}</span>
      <span class="planclash ${clashes.length ? "bad" : ""}" title="${esc(clashes.map(([a, b, why]) => `${entries[a].short}–${entries[b].short}: ${why.join(", ")}`).join("\n"))}">${clashes.length
        ? `${clashes.length} clash${clashes.length === 1 ? "" : "es"}: ` + clashes.map(([a, b]) => `<b>${esc(entries[a].short)}</b>–<b>${esc(entries[b].short)}</b>`).join(", ")
        : R.valid.includes(plan) ? "No clashes" : "No clashes · a preference is not met"}</span>
      ${S.shown && S.shown !== R.answer && R.answer ? `<button type="button" class="link" data-back>Back to Grover's answer</button>` : ""}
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
