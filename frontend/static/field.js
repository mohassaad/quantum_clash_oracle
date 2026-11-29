// Background field: a faint lattice of dots (qubits) with two brightness waves.
// One wave spreads in circles from a point, a second one crosses it as a straight front;
// a dot's brightness is ((wave1 + wave2) / 2)^2, so dots light up where the crests meet
// (constructive interference) and fade where they cancel.
// One canvas behind the content, pointer-events none, CSS opacity under 8 %, ~30 fps,
// devicePixelRatio capped at 2. Paused while the browser tab is hidden or the circuit
// viewer is open; a single static frame for prefers-reduced-motion.
(() => {
  const cv = document.getElementById("bgField");
  const ctx = cv && cv.getContext && cv.getContext("2d");
  if (!ctx) return;

  const GAP = 30;            // lattice spacing (CSS px)
  const LEVELS = 6;          // brightness levels: one fill call per level per frame
  const FRAME_MS = 1000 / 30;
  const DOT = 2.2;           // dot size (CSS px)
  const LOOK = {             // tuned per theme (the canvas opacity itself is set in CSS)
    light: { color: "#1b1c1e", floor: 0.05 },
    dark: { color: "#9fe9ff", floor: 0.07 },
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
    const k1 = (2 * Math.PI) / 260, w1 = k1 * 46;   // wavelength 260 px, 46 px/s
    const k2 = (2 * Math.PI) / 330, w2 = k2 * 34;   // wavelength 330 px, 34 px/s
    const buckets = Array.from({ length: LEVELS }, () => []);
    for (let i = 0; i < xs.length; i++) {
      const a = Math.cos(k1 * r1[i] - w1 * t), b = Math.cos(k2 * p2[i] + w2 * t);
      const s = (a + b) / 2, v = look.floor + (1 - look.floor) * s * s;
      buckets[Math.min(LEVELS - 1, (v * LEVELS) | 0)].push(i);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = look.color;
    for (let L = 0; L < LEVELS; L++) {
      const list = buckets[L];
      if (!list.length) continue;
      ctx.globalAlpha = 0.12 + (0.88 * L) / (LEVELS - 1);       // dim dots faint, meeting crests at full
      ctx.beginPath();
      for (const i of list) ctx.rect(xs[i] - DOT / 2, ys[i] - DOT / 2, DOT, DOT);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const shouldRun = () => !document.hidden && !reduce.matches && (!viewer || viewer.hidden);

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
      if (reduce.matches) draw(0);                     // a calm, static frame
    }
  }

  build();
  draw(reduce.matches ? 0 : performance.now());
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
