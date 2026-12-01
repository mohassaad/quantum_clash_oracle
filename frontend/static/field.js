// Background: electricity flowing through a faint circuit board.
//
// The board (thin right-angle traces, junction dots, the odd tiny gate square) is drawn once
// onto an offscreen canvas and copied to a static layer (#bgBoard): about 14 % opacity in dark,
// 10 % in light, fading out toward the screen edges and sparse behind the main content.
// A small number of light pulses (12-20) travel along the traces on their own layer (#bgField),
// each with a short soft tail, turning corners and sometimes splitting at junctions.
// No shadowBlur and no CSS blur: the glow is a pre-rendered sprite (one per pulse colour)
// stamped along the pulse's recent path. Only the patches the pulses touched are cleared each
// frame, so the board is never redrawn per frame.
//
// It reacts: while Replay, New shots or a real IBM job runs, the pulses speed up and flow toward
// Grover's answer, then calm down. ~30 fps, devicePixelRatio capped at 2; paused while the browser
// tab is hidden, the circuit viewer is open or the background is switched off; traces only (no
// motion) with prefers-reduced-motion.
(() => {
  const board = document.getElementById("bgBoard"), cv = document.getElementById("bgField");
  const bctx = board && board.getContext && board.getContext("2d");
  const ctx = cv && cv.getContext && cv.getContext("2d");
  if (!bctx || !ctx) return;

  const G = 36;                   // grid step of the traces (CSS px)
  const FRAME_MS = 1000 / 30;
  const CALM = { n: 14, speed: 58 }, EXCITED = { n: 20, speed: 175 };   // pulses and px/s
  const TAIL = 7;                 // tail stamps behind each pulse
  const SPRITE_R = 7.5;           // glow sprite radius (CSS px)
  const LOOK = {
    dark: { trace: "rgba(111,135,179,.14)", dot: "rgba(111,135,179,.2)", pulses: ["#3ee6ff", "#3cf5a6"], head: 0.6 },
    light: { trace: "rgba(27,28,30,.10)", dot: "rgba(27,28,30,.14)", pulses: ["#1d5c4f", "#3a7d6b"], head: 0.48 },
  };
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const viewer = document.getElementById("viewer");
  const root = document.documentElement;

  let W = 0, H = 0, dpr = 1;
  let nodes = new Map(), keys = [];        // grid node "i,j" -> { x, y, nb: [keys] }
  let seen = [], seenAt = 0;               // nodes not hidden under the opaque timetable (where pulses start)
  let textBox = null;                      // Grover's answer and its status line: pulses go soft over the text
  let pulses = [], dirty = [], sprites = {};
  let raf = 0, timer = 0, next = 0, last = 0, resizeRaf = 0;
  let excite = 0;                          // 0 calm .. 1 excited (eased)
  let frames = 0;
  let exciteUntil = 0;

  const theme = () => (root.getAttribute("data-theme") === "dark" ? "dark" : "light");
  const isOff = () => root.getAttribute("data-bg") === "off";
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  // ---------------------------------------------------------------- the board (built once per size/theme)
  function contentRect() {               // the middle of the page: traces stay sparse behind it
    return { x0: W * 0.08, x1: W * 0.92, y0: 110, y1: H - 140 };
  }

  // the same fade toward the edges as the board, for the pulses
  const ramp = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));
  const edgeFade = (x, y) => {
    const c = contentRect(), t = textBox;
    const behind = t && x > t.x0 && x < t.x1 && y > t.y0 && y < t.y1 ? 0.35                 // over the answer's text
      : x > c.x0 && x < c.x1 && y > c.y0 && y < c.y1 ? 0.55 : 1;                            // softer behind content
    // only a thin fade at the top, so the flow stays visible where it reaches Grover's answer in the header
    return behind * Math.min(ramp(x, 0, 60), ramp(W - x, 0, 60), ramp(y, 0, 20), ramp(H - y, 0, H * 0.12));
  };

  function buildGraph() {
    nodes = new Map();
    const cols = Math.ceil(W / G) + 1, rows = Math.ceil(H / G) + 1, c = contentRect();
    const inside = (x, y) => x > c.x0 && x < c.x1 && y > c.y0 && y < c.y1;
    const add = (a, b) => {
      for (const [k, i, j] of [[a.k, a.i, a.j], [b.k, b.i, b.j]]) {
        if (!nodes.has(k)) nodes.set(k, { x: i * G + G / 2, y: j * G + G / 2, nb: [] });
      }
      const na = nodes.get(a.k), nbk = nodes.get(b.k);
      if (!na.nb.includes(b.k)) { na.nb.push(b.k); nbk.nb.push(a.k); }
    };
    const walks = Math.round((W * H) / 15000);
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let w = 0; w < walks; w++) {
      let i = (Math.random() * cols) | 0, j = (Math.random() * rows) | 0;
      let d = pick(DIRS);
      const segs = 3 + ((Math.random() * 7) | 0);
      for (let s = 0; s < segs; s++) {
        const len = 1 + ((Math.random() * 4) | 0);
        for (let step = 0; step < len; step++) {
          const ni = i + d[0], nj = j + d[1];
          if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) { step = len; s = segs; break; }
          const x = ni * G + G / 2, y = nj * G + G / 2;
          if (inside(x, y) && Math.random() < 0.4) { step = len; s = segs; break; }    // sparse behind content
          add({ k: `${i},${j}`, i, j }, { k: `${ni},${nj}`, i: ni, j: nj });
          i = ni; j = nj;
        }
        const turns = DIRS.filter((t) => t[0] !== -d[0] || t[1] !== -d[1]);         // right angles, no U-turn
        d = Math.random() < 0.7 ? pick(turns.filter((t) => t[0] !== d[0] || t[1] !== d[1])) : d;
      }
    }
    keys = [...nodes.keys()].filter((k) => nodes.get(k).nb.length);
  }

  function drawBoard() {
    const look = LOOK[theme()];
    const off = document.createElement("canvas");
    off.width = board.width; off.height = board.height;
    const o = off.getContext("2d");
    o.setTransform(dpr, 0, 0, dpr, 0, 0);
    o.lineWidth = 1; o.lineCap = "square";
    o.strokeStyle = look.trace;
    o.beginPath();
    for (const [k, n] of nodes) {
      for (const m of n.nb) if (k < m) { const b = nodes.get(m); o.moveTo(n.x, n.y); o.lineTo(b.x, b.y); }
    }
    o.stroke();
    o.fillStyle = look.dot; o.strokeStyle = look.dot;
    for (const n of nodes.values()) {
      const deg = n.nb.length;
      if (deg >= 3 || deg === 1) { o.beginPath(); o.arc(n.x, n.y, deg >= 3 ? 2.2 : 1.6, 0, Math.PI * 2); o.fill(); }
      else if (deg === 2 && Math.random() < 0.035) o.strokeRect(n.x - 3.5, n.y - 3.5, 7, 7);   // a tiny gate
    }
    // fade toward the edges (two passes multiply: left/right, then top/bottom)
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.globalCompositeOperation = "destination-in";
    const fx = o.createLinearGradient(0, 0, off.width, 0);
    fx.addColorStop(0, "rgba(0,0,0,0)"); fx.addColorStop(0.05, "#000"); fx.addColorStop(0.95, "#000"); fx.addColorStop(1, "rgba(0,0,0,0)");
    o.fillStyle = fx; o.fillRect(0, 0, off.width, off.height);
    const fy = o.createLinearGradient(0, 0, 0, off.height);
    fy.addColorStop(0, "rgba(0,0,0,0)"); fy.addColorStop(0.03, "#000"); fy.addColorStop(0.88, "#000"); fy.addColorStop(1, "rgba(0,0,0,0)");
    o.fillStyle = fy; o.fillRect(0, 0, off.width, off.height);
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, board.width, board.height);
    bctx.drawImage(off, 0, 0);
  }

  // one pre-rendered glow sprite per pulse colour (no shadowBlur)
  function makeSprites() {
    sprites = {};
    const size = Math.ceil(SPRITE_R * 2 * dpr);
    for (const col of LOOK[theme()].pulses) {
      const s = document.createElement("canvas");
      s.width = s.height = size;
      const g = s.getContext("2d"), r = size / 2, grad = g.createRadialGradient(r, r, 0, r, r, r);
      grad.addColorStop(0, col); grad.addColorStop(0.22, col);
      grad.addColorStop(0.45, hexA(col, 0.35)); grad.addColorStop(1, hexA(col, 0));
      g.fillStyle = grad; g.fillRect(0, 0, size, size);
      sprites[col] = s;
    }
  }
  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  function build() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = cv.clientWidth || window.innerWidth; H = cv.clientHeight || window.innerHeight;
    for (const c of [board, cv]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    buildGraph();
    drawBoard();
    makeSprites();
    pulses = []; dirty = []; seen = []; seenAt = 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
  }

  // ---------------------------------------------------------------- pulses
  // pulses start where they can be seen: not under the opaque timetable (re-checked every 2 s)
  function visibleKeys() {
    const now = performance.now();
    if (now - seenAt < 2000 && seen.length) return seen;
    seenAt = now;
    const t = document.querySelector("table.week"), c = cv.getBoundingClientRect();
    const ans = document.getElementById("answer");
    if (ans) { const a = ans.getBoundingClientRect(); textBox = { x0: a.left - c.left - 8, x1: a.right - c.left + 8, y0: a.top - c.top - 6, y1: a.bottom - c.top + 6 }; }
    if (!t || !t.offsetParent) { seen = keys; return seen; }
    const r = t.getBoundingClientRect(), x0 = r.left - c.left - 8, x1 = r.right - c.left + 8, y0 = r.top - c.top - 8, y1 = r.bottom - c.top + 8;
    seen = keys.filter((k) => { const n = nodes.get(k); return !(n.x > x0 && n.x < x1 && n.y > y0 && n.y < y1); });
    if (!seen.length) seen = keys;
    return seen;
  }

  function spawn(fromKey) {
    if (!keys.length) return null;
    let from = fromKey;
    if (!from && excite > 0.5 && Math.random() < 0.7) {           // excited: stream along the header to the answer
      const band = visibleKeys().filter((k) => nodes.get(k).y < 96);
      if (band.length) from = pick(band);
    }
    const k = from || pick(visibleKeys()), n = nodes.get(k);
    if (!n || !n.nb.length) return null;
    const p = { from: k, to: pick(n.nb), t: 0, col: pick(LOOK[theme()].pulses), trail: [], life: rand(6, 14), fade: 1 };
    pulses.push(p);
    return p;
  }

  function target() {                     // Grover's answer, in this canvas's coordinates
    const a = document.getElementById("answer"), c = cv.getBoundingClientRect();
    if (!a) return null;
    const r = a.getBoundingClientRect();
    return { x: r.left + r.width / 2 - c.left, y: r.top + r.height / 2 - c.top };
  }

  function chooseNext(p, tgt) {
    const n = nodes.get(p.to), opts = n.nb.filter((k) => k !== p.from);
    if (!opts.length) return null;                                   // dead end
    if (tgt && Math.random() < 0.8 * excite) {                       // flow toward the answer
      return opts.reduce((best, k) => {
        const a = nodes.get(k), b = nodes.get(best);
        return Math.hypot(a.x - tgt.x, a.y - tgt.y) < Math.hypot(b.x - tgt.x, b.y - tgt.y) ? k : best;
      });
    }
    const here = nodes.get(p.from), dx = n.x - here.x, dy = n.y - here.y;
    const straight = opts.find((k) => { const m = nodes.get(k); return Math.sign(m.x - n.x) === Math.sign(dx) && Math.sign(m.y - n.y) === Math.sign(dy); });
    return straight && Math.random() < 0.6 ? straight : pick(opts);
  }

  function step(dt) {
    const want = Math.round(CALM.n + (EXCITED.n - CALM.n) * excite);
    const speed = CALM.speed + (EXCITED.speed - CALM.speed) * excite;
    const tgt = excite > 0.05 ? target() : null;
    while (pulses.length < want) if (!spawn()) break;
    for (const p of [...pulses]) {
      p.life -= dt;
      if (p.life < 0) p.fade -= dt * 1.5;
      p.t += (speed * dt) / G;
      while (p.t >= 1) {
        p.t -= 1;
        const nxt = chooseNext(p, tgt);
        const n = nodes.get(p.to);
        if (n.nb.length >= 3 && pulses.length < EXCITED.n && Math.random() < 0.3) {   // split at a junction
          const alt = n.nb.filter((k) => k !== p.from && k !== nxt);
          if (alt.length) { const q = spawn(p.to); if (q) { q.to = pick(alt); q.col = p.col; q.life = rand(3, 7); } }
        }
        if (!nxt) { p.fade = Math.min(p.fade, 0.99); p.life = -1; p.t = 0; break; }
        p.from = p.to; p.to = nxt;
        if (tgt && Math.hypot(n.x - tgt.x, n.y - tgt.y) < 40) { p.life = -1; }   // arrived at the answer
      }
      const a = nodes.get(p.from), b = nodes.get(p.to);
      p.x = a.x + (b.x - a.x) * p.t; p.y = a.y + (b.y - a.y) * p.t;
      p.trail.unshift([p.x, p.y]);
      if (p.trail.length > TAIL) p.trail.length = TAIL;
      if (p.fade <= 0) pulses.splice(pulses.indexOf(p), 1);
    }
    while (pulses.length > want + 4) pulses.shift().fade = 0;          // calm down: let extras go
  }

  function render() {
    const look = LOOK[theme()], r = SPRITE_R, pad = 2;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const [x, y, w, h] of dirty) ctx.clearRect(x, y, w, h);      // only where pulses were
    dirty = [];
    for (const p of pulses) {
      const spr = sprites[p.col];
      if (!spr) continue;
      for (let k = p.trail.length - 1; k >= 0; k--) {
        const [x, y] = p.trail[k], f = 1 - k / TAIL, s = r * (0.45 + 0.55 * f);
        ctx.globalAlpha = look.head * f * f * Math.max(0, Math.min(1, p.fade)) * edgeFade(x, y);
        ctx.drawImage(spr, x - s, y - s, s * 2, s * 2);
        dirty.push([x - s - pad, y - s - pad, s * 2 + pad * 2, s * 2 + pad * 2]);
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- loop (~30 fps)
  const jobRunning = () => {
    try { return typeof hwJob !== "undefined" && hwJob && !["done", "error"].includes(hwJob.status); } catch (e) { return false; }
  };
  const shouldRun = () => !isOff() && !document.hidden && !reduce.matches && (!viewer || viewer.hidden);

  function frame(ms) {
    raf = 0;
    if (!shouldRun()) return;
    const dt = Math.min(0.1, last ? (ms - last) / 1000 : FRAME_MS / 1000);
    last = ms;
    const goal = ms < exciteUntil || jobRunning() ? 1 : 0;
    excite += (goal - excite) * Math.min(1, dt * (goal ? 4 : 1.4));   // speed up fast, calm down over ~1.5 s
    step(dt);
    render();
    frames++;
    next = Math.max(next + FRAME_MS, ms + FRAME_MS / 2);
    const wait = Math.max(0, next - performance.now() - 12);
    timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(frame); }, wait);
  }

  function update() {
    if (shouldRun()) { if (!raf && !timer) { last = 0; raf = requestAnimationFrame(frame); } return; }
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (timer) { clearTimeout(timer); timer = 0; }
    if (reduce.matches) {                 // traces only, no pulses
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); dirty = []; pulses = [];
    }
  }

  // react to the page: Replay and New shots excite the flow (a real IBM job does too, while it runs)
  document.addEventListener("click", (ev) => {
    if (ev.target.closest && ev.target.closest("#replay, #resample")) exciteUntil = performance.now() + 3200;
  }, true);
  window.tcoField = {
    excite: (ms = 3000) => { exciteUntil = performance.now() + ms; },
    state: () => ({ excite: +excite.toFixed(2), pulses: pulses.length, running: !!(raf || timer), frames }),   // for checks
  };

  // "Background on/off" in the sidebar footer, remembered in this browser
  const toggle = document.getElementById("bgToggle");
  if (toggle) {
    toggle.checked = !isOff();
    toggle.addEventListener("change", () => {
      if (toggle.checked) root.removeAttribute("data-bg"); else root.setAttribute("data-bg", "off");
      try { localStorage.setItem("tco.bg", toggle.checked ? "on" : "off"); } catch (e) { /* not remembered */ }
      update();
    });
  }

  // start once the page has painted and is idle, so building the board never delays the first render
  const start = () => {
    build();
    update();
    new ResizeObserver(() => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; build(); update(); });
    }).observe(cv);
  };
  if (window.requestIdleCallback) requestIdleCallback(start, { timeout: 600 }); else setTimeout(start, 200);
  document.addEventListener("visibilitychange", update);
  reduce.addEventListener("change", update);
  if (viewer) new MutationObserver(update).observe(viewer, { attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(() => { drawBoard(); makeSprites(); for (const p of pulses) p.col = pick(LOOK[theme()].pulses); })
    .observe(root, { attributes: true, attributeFilter: ["data-theme"] });
})();
