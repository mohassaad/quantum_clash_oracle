// Timetable Clash Oracle -- theme switch, sidebar and the one-page section navigation.
// One of the page's scripts in static/js/, loaded in order (01 .. 07) as deferred classic
// scripts that share one scope. All solving happens on the server (/api/solve -> backend/ Qiskit).

// ---------------------------------------------------------------- theme (light |0>, dark |1>)
const THEME_KEY = "tco.theme";
const theme = () => (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
function storedTheme() { try { const t = localStorage.getItem(THEME_KEY); return t === "light" || t === "dark" ? t : null; } catch (e) { return null; } }

function applyTheme(t, remember) {
  document.documentElement.setAttribute("data-theme", t);
  if (remember) { try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* private mode: not remembered */ } }
  syncThemeToggle();
  $("#themeColor")?.setAttribute("content", t === "dark" ? "#060914" : "#f6f4ee");
  if (TAB.near?.[1] && R && !R.pending) showCircuit();          // the circuit has a drawing per theme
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
  const t = $("#sideToggle");
  t.setAttribute("aria-expanded", full);
  t.title = `${full ? "Minimize" : "Maximize"} the sidebar  ( [ )`;
  t.setAttribute("aria-label", full ? "Minimize the sidebar" : "Maximize the sidebar");
  t.querySelector("span").textContent = full ? "Minimize sidebar" : "Maximize sidebar";
}
const toggleSide = () => setSide(document.documentElement.getAttribute("data-side") === "rail" ? "full" : "rail", true);
function initSide() {
  setSide(document.documentElement.getAttribute("data-side") === "rail" ? "rail" : "full", false);
  $("#sideCollapse").addEventListener("click", () => { toggleSide(); $("#sideCollapse").focus(); });
  $("#sideToggle").addEventListener("click", () => { toggleSide(); $("#sideToggle").focus(); });
  // "[" minimizes / maximizes the sidebar, unless you are typing
  addEventListener("keydown", (ev) => {
    if (ev.key !== "[" || ev.ctrlKey || ev.metaKey || ev.altKey || PHONE.matches) return;
    if (ev.target.closest?.("input, textarea, select, [contenteditable]")) return;
    toggleSide(); ev.preventDefault();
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

// ---------------------------------------------------------------- navigation for the one-page layout
// The three sections are stacked on one page. The sidebar (and the phone pill) shows the section in
// view (scroll-spy with an IntersectionObserver), the URL hash follows (#timetable, #circuit,
// #analysis; replaceState, so no history entry per scroll), and a click scrolls to the section.
const SECTIONS = ["timetable", "circuit", "analysis"];

function initTabs(onNear) {
  const bar = $("#tabbar"), pos = $("#lensPos"), list = $("#secNav");
  TAB.tabs = [...bar.querySelectorAll(".tb-tab")];
  TAB.panels = TAB.tabs.map((t) => document.getElementById(t.getAttribute("aria-controls")));
  TAB.onNear = onNear;                 // draw a section's heavy content (circuit, charts) when it gets near
  TAB.near = TAB.panels.map((_, i) => i === 0);
  TAB.idx = -1;
  const fromHash = SECTIONS.indexOf(document.documentElement.dataset.goto);   // set by the head script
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

  let raf = 0, drag = null, lockTo = null, lockTimer = 0;
  const setX = (x) => { TAB.x = x; pos.style.transform = `translate3d(${x}px,0,0)`; };
  const markUnder = (i) => TAB.tabs.forEach((t, k) => t.classList.toggle("under", k === i));
  const moveTo = (i, animate) => {
    const x = i * TAB.w;
    pos.classList.toggle("spring", !!animate && !reduceMotion.matches && x !== TAB.x);
    setX(x);
  };
  pos.addEventListener("transitionend", (e) => { if (e.propertyName === "transform") pos.classList.remove("spring"); });

  // the URL follows the section in view without adding history entries; not before the page has
  // loaded, since the browser scrolls to the URL's fragment at load (#timetable is also the grid's id)
  const setHash = () => {
    const hash = `#${SECTIONS[TAB.idx]}`;
    if (document.readyState === "complete" && location.hash !== hash) history.replaceState(null, "", hash);
  };
  // the section now in view: sidebar item, phone lens, URL hash
  const mark = (i, { animate = true } = {}) => {
    if (i === TAB.idx) return;
    TAB.idx = i;
    TAB.tabs.forEach((t, k) => { if (k === i) t.setAttribute("aria-current", "true"); else t.removeAttribute("aria-current"); });
    if (!list.contains(document.activeElement)) TAB.tabs.forEach((t, k) => { t.tabIndex = k === i ? 0 : -1; });
    markUnder(-1);
    moveTo(i, animate);
    setHash();
    // its "1" badge clears once the section has been in view for about a second
    clearTimeout(TAB.dwell);
    TAB.dwell = setTimeout(() => {
      if (TAB.idx !== i) return;
      clearBadge(i);
      if (i === 1 && R && !R.pending) seenCircuit = R.circuit?.keys.dark ?? null;
    }, 1000);
  };

  // go to a section: smooth scroll (instant with reduced motion); the target stays selected meanwhile
  TAB.select = (i, { focus = false, instant = false } = {}) => {
    i = Math.max(0, Math.min(TAB.tabs.length - 1, i));
    const behavior = instant || reduceMotion.matches ? "auto" : "smooth";
    lockTo = i;
    clearTimeout(lockTimer);
    lockTimer = setTimeout(() => { lockTo = null; spy(); }, 1500);
    mark(i);
    if (i === 0) scrollTo({ top: 0, behavior });           // the top of the page: header and timetable
    else TAB.panels[i].scrollIntoView({ behavior, block: "start" });
    if (focus) TAB.tabs[i].focus();
    pin = i ? { i, until: performance.now() + 2000, smooth: behavior === "smooth" } : null;
  };
  // content drawn above the target while the jump lands (the circuit, fonts) must not push it away:
  // for two seconds, a resize above puts the section back at the top, unless the user scrolls meanwhile
  let pin = null;
  const unpin = () => { pin = null; };
  for (const ev of ["wheel", "touchstart", "keydown", "mousedown"]) addEventListener(ev, unpin, { passive: true });
  const repin = () => {
    if (!pin || pin.smooth) return;                      // a smooth scroll still on its way: wait for it to end
    if (performance.now() > pin.until) { pin = null; return; }
    const top = TAB.panels[pin.i].getBoundingClientRect().top;
    if (Math.abs(top) > 1) scrollBy({ top, behavior: "instant" });
  };
  addEventListener("scrollend", () => { if (pin) { pin.smooth = false; repin(); } });
  new ResizeObserver(repin).observe(document.querySelector("main"));
  addEventListener("scrollend", () => { if (lockTo !== null) { lockTo = null; clearTimeout(lockTimer); spy(); } });

  // scroll-spy: the section that crosses a line 45 % down the viewport is the current one
  const crossing = TAB.panels.map(() => false);
  const spy = () => { if (lockTo !== null) return; const i = crossing.indexOf(true); if (i >= 0) mark(i); };
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) crossing[TAB.panels.indexOf(e.target)] = e.isIntersecting;
    spy();
  }, { rootMargin: "-45% 0px -55% 0px", threshold: 0 });
  TAB.panels.forEach((p) => io.observe(p));
  // near the viewport (a screen ahead): draw the circuit and the Analysis charts only then
  const nearIo = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const i = TAB.panels.indexOf(e.target), was = TAB.near[i];
      TAB.near[i] = e.isIntersecting;
      if (e.isIntersecting && !was) TAB.onNear?.(i);
    }
  }, { rootMargin: "100% 0px 100% 0px", threshold: 0 });
  TAB.panels.forEach((p) => nearIo.observe(p));

  TAB.tabs.forEach((t, k) => t.addEventListener("click", () => TAB.select(k)));
  // keyboard: arrow keys move between the items (roving focus); Enter or Space scrolls (a click)
  list.addEventListener("keydown", (e) => {
    const n = TAB.tabs.length;
    const at = TAB.tabs.indexOf(document.activeElement), cur = at >= 0 ? at : Math.max(0, TAB.idx);
    const next = { ArrowRight: cur + 1, ArrowLeft: cur - 1, ArrowDown: cur + 1, ArrowUp: cur - 1, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const k = (next + n) % n;
    TAB.tabs.forEach((t, j) => { t.tabIndex = j === k ? 0 : -1; });
    TAB.tabs[k].focus();
  });

  // phone pill: press and hold the lens, drag it, release: it springs to the nearest item and scrolls there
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
    if (i === TAB.idx) moveTo(i, true); else TAB.select(i);
  };
  pos.addEventListener("pointerup", release);
  pos.addEventListener("pointercancel", release);
  // a hash in the address (#circuit, #analysis) opens the page at that section
  mark(fromHash > 0 ? fromHash : 0, { animate: false });
  if (fromHash > 0) requestAnimationFrame(() => TAB.select(fromHash, { instant: true }));
  // once loaded (late images and fonts move things), go to that section again; the URL follows from here
  addEventListener("load", () => requestAnimationFrame(() => {
    if (fromHash > 0) TAB.select(fromHash, { instant: true });
    setHash();
  }), { once: true });
  // a hash typed or followed later goes to its section (not to an element that happens to share the name)
  addEventListener("hashchange", () => {
    const i = SECTIONS.indexOf(location.hash.slice(1));
    if (i >= 0) TAB.select(i, { instant: true });
  });
  // phone pill <-> desktop sidebar: re-measure the lens and move the theme switch
  const layout = () => {
    measure();
    if (PHONE.matches) { TAB.x = -1; moveTo(Math.max(0, TAB.idx), false); }
    const sw = $("#themeToggle"), brand = $(".brand");
    if (PHONE.matches) { $(".headbar").appendChild(sw); $(".headbar").prepend(brand); }
    else { $("#sideTheme").appendChild(sw); $("#sideTop").prepend(brand); }   // desktop: logo and title in the sidebar
  };
  PHONE.addEventListener("change", layout);
  layout();
}
