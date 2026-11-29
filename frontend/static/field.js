// Background field: a lattice of dots (qubits) with two slow brightness waves.
// One wave spreads in circles from a point, a second one crosses it as a straight front;
// a dot's brightness is ((wave1 + wave2) / 2)^2, so dots light up where the crests meet
// (constructive interference) and fade where they cancel.
// The whole lattice stays visible (a bright floor); the crests take the accent colours.
// One canvas behind the content, pointer-events none, opacity set per theme in CSS, ~30 fps,
// devicePixelRatio capped at 2, no glow or blur. Paused while the browser tab is hidden, the
// circuit viewer is open or the background is switched off; one still frame for reduced motion.
(() => {
  const cv = document.getElementById("bgField");
  const ctx = cv && cv.getContext && cv.getContext("2d");
  if (!ctx) return;

  const GAP = 30;            // lattice spacing (CSS px)
  const LEVELS = 6;          // brightness levels: one fill call per level per frame
  const FRAME_MS = 1000 / 30;
  const DOT = 3;             // dot size (CSS px)
  // per brightness level (0 = between crests, 5 = where both crests meet): colour and alpha.
  // The floor is bright enough to show the whole grid; the crests use the accent colours.
  const LOOK = {
    light: { colors: ["#1b1c1e", "#1b1c1e", "#1b1c1e", "#1d5c4f", "#1d5c4f", "#1d5c4f"],
             alpha: [0.32, 0.4, 0.5, 0.62, 0.8, 1] },
    dark: { colors: ["#6f87b3", "#6f87b3", "#6f87b3", "#3ee6ff", "#3ee6ff", "#3cf5a6"],
            alpha: [0.34, 0.42, 0.52, 0.7, 0.86, 1] },
  };
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const viewer = document.getElementById("viewer");

  let W = 0, H = 0, dpr = 1;
  let xs, ys, r1, p2;        // dot positions and their (static) distances along each wave
  let raf = 0, timer = 0, resizeRaf = 0;

  const theme = () => (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");

  function build() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    // the canvas covers only the content area (the opaque desktop sidebar would hide the rest)
    W = cv.clientWidth || window.innerWidth; H = cv.clientHeight || window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const cols = Math.ceil(W / GAP) + 1, rows = Math.ceil(H / GAP) + 1, n = cols * rows;
    xs = new Float32Array(n); ys = new Float32Array(n); r1 = new Float32Array(n); p2 = new Float32Array(n);
    const sx = W * 0.3, sy = H * 0.34;                 // source of the circular wave
    const dx = Math.cos(-0.55), dy = Math.sin(-0.55);  // direction of the straight wave
    let i = 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++, i++) {
        const x = col * GAP + GAP / 2, y = row * GAP + GAP / 2;
        xs[i] = x; ys[i] = y;
        r1[i] = Math.hypot(x - sx, y - sy);
        p2[i] = x * dx + y * dy;
      }
    }
  }

  function draw(ms) {
    const t = ms / 1000, look = LOOK[theme()];
    const k1 = (2 * Math.PI) / 520, w1 = k1 * 22;   // large, slow waves: wavelength 520 px at 22 px/s
    const k2 = (2 * Math.PI) / 680, w2 = k2 * 16;   // and 680 px at 16 px/s
    const buckets = Array.from({ length: LEVELS }, () => []);
    for (let i = 0; i < xs.length; i++) {
      const a = Math.cos(k1 * r1[i] - w1 * t), b = Math.cos(k2 * p2[i] + w2 * t);
      const s = (a + b) / 2;                        // interference: s*s is 1 where the crests meet
      buckets[Math.min(LEVELS - 1, (s * s * LEVELS) | 0)].push(i);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (let L = 0; L < LEVELS; L++) {
      const list = buckets[L];
      if (!list.length) continue;
      ctx.fillStyle = look.colors[L];
      ctx.globalAlpha = look.alpha[L];
      ctx.beginPath();
      for (const i of list) ctx.rect(xs[i] - DOT / 2, ys[i] - DOT / 2, DOT, DOT);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const BG_KEY = "tco.bg";
  const isOff = () => document.documentElement.getAttribute("data-bg") === "off";
  const shouldRun = () => !isOff() && !document.hidden && !reduce.matches && (!viewer || viewer.hidden);

  // ~30 fps: a timer wakes the page 30 times a second (an idle 60 Hz rAF loop would wake it 60 times),
  // and each wake-up draws inside a requestAnimationFrame so it stays in step with the screen
  let next = 0;
  function frame(ms) {
    raf = 0;
    if (!shouldRun()) return;
    draw(ms);
    next = Math.max(next + FRAME_MS, ms + FRAME_MS / 2);      // keep a steady 33 ms cadence
    const wait = Math.max(0, next - performance.now() - 12);  // wake a little early; rAF lands on the frame
    timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(frame); }, wait);
  }

  function update() {
    if (shouldRun()) { if (!raf && !timer) raf = requestAnimationFrame(frame); }
    else {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (timer) { clearTimeout(timer); timer = 0; }
      if (reduce.matches && !isOff()) draw(0);         // a calm, static frame
    }
  }

  // "Background on/off" in the sidebar footer, remembered in this browser
  const toggle = document.getElementById("bgToggle");
  if (toggle) {
    toggle.checked = !isOff();
    toggle.addEventListener("change", () => {
      if (toggle.checked) document.documentElement.removeAttribute("data-bg");
      else document.documentElement.setAttribute("data-bg", "off");
      try { localStorage.setItem(BG_KEY, toggle.checked ? "on" : "off"); } catch (e) { /* not remembered */ }
      update();
    });
  }

  build();
  if (!isOff()) draw(reduce.matches ? 0 : performance.now());
  update();

  // window resize, or the desktop sidebar collapsing/expanding (the canvas width changes)
  new ResizeObserver(() => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; build(); draw(reduce.matches ? 0 : performance.now()); });
  }).observe(cv);
  document.addEventListener("visibilitychange", update);
  reduce.addEventListener("change", update);
  if (viewer) new MutationObserver(update).observe(viewer, { attributes: true, attributeFilter: ["hidden"] });
  // the theme changes the dot colour: redraw at once (also when the animation is paused)
  new MutationObserver(() => draw(reduce.matches ? 0 : performance.now())).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
})();
