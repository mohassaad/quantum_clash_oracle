"""
drawing.py  --  circuit drawings in the background, cached per circuit
=====================================================================
Qiskit + matplotlib drawings take about a second. They run in ONE separate worker
process (spawned at server start), so they never hold the Qiskit lock, never compete
with /api/solve for the GIL and never block the page. Results are cached by a hash
of the circuit spec (courses, active rules, preferences, rounds), so going back to a
previous problem is instant.

Without a running pool (tests, or before start_pool()), drawings are made in-process.
"""
import hashlib
import io
import json
import threading
from collections import OrderedDict
from concurrent.futures import ProcessPoolExecutor

MAX_CACHED = 64

_LOCK = threading.Lock()
_DONE = OrderedDict()        # key -> PNG bytes
_PENDING = {}                # key -> Future
_SPECS = OrderedDict()       # key -> spec (so a GET by key can start the drawing)
_POOL = None


def spec_key(spec):
    return hashlib.sha1(json.dumps(spec, sort_keys=True).encode()).hexdigest()[:16]


def draw_png(spec):
    """Draw the full Grover circuit for a spec. Runs in the worker process (or in-process)."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    from frontend import solver_api as api

    with api.QISKIT_LOCK:            # uncontended in the worker; matters when drawing in-process
        if spec.get("multi"):         # courses with their own sections (backend/multislot.py)
            qc = api.build_multi(spec["sections"], [tuple(p) for p in spec["pairs"]],
                                 {q: k for q, k in spec["prefs_at"]}, spec["rounds"], measure=True, barriers=True)
        else:
            qc = api.build(spec["n"], [tuple(p) for p in spec["pairs"]], spec["prefs"], spec["rounds"],
                           measure=True, barriers=True, prefs_b=spec["prefs_b"])
        style = spec.get("style", "iqp-dark")       # the original coloured gates: red H, blue CNOT/X, pink MCZ
        fig = qc.draw("mpl", fold=-1, style=style)
        buf = io.BytesIO()
        fmt = spec.get("fmt", "png")                # the page asks for SVG: sharp at any size and zoom
        extra = {} if fmt == "svg" else {"dpi": 110 if qc.size() < 300 else 70}
        fig.savefig(buf, format=fmt, bbox_inches="tight", facecolor=spec.get("bg") or fig.get_facecolor(), **extra)
        plt.close(fig)
    return buf.getvalue()


def mimetype(data):
    """image/svg+xml or image/png, from the bytes themselves."""
    head = data[:200].lstrip()
    return "image/svg+xml" if head.startswith(b"<?xml") or head.startswith(b"<svg") else "image/png"


def _warm():
    """Imported in the worker at start so the first real drawing is not slowed by imports."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot  # noqa: F401

    from frontend import solver_api  # noqa: F401
    return True


def start_pool():
    """Start the drawing worker (call once, from the server's main)."""
    global _POOL
    if _POOL is None:
        import multiprocessing as mp
        _POOL = ProcessPoolExecutor(max_workers=1, mp_context=mp.get_context("spawn"))
        _POOL.submit(_warm)
    return _POOL


def _remember(key, spec):
    with _LOCK:
        _SPECS[key] = spec
        _SPECS.move_to_end(key)
        while len(_SPECS) > 4 * MAX_CACHED:
            _SPECS.popitem(last=False)


def _store(key, png):
    with _LOCK:
        _DONE[key] = png
        _DONE.move_to_end(key)
        while len(_DONE) > MAX_CACHED:
            _DONE.popitem(last=False)
        _PENDING.pop(key, None)


def register(key, spec):
    """Remember a spec so GET /api/circuit/<key> can draw it later."""
    _remember(key, spec)


def ensure_key(key):
    with _LOCK:
        spec = _SPECS.get(key)
    if spec is not None:
        ensure(key, spec)


def ensure(key, spec):
    """Make sure a drawing for this spec is ready or on its way (background)."""
    _remember(key, spec)
    with _LOCK:
        if key in _DONE or key in _PENDING or _POOL is None:
            return
        # drop drawings nobody is waiting for any more (only ones that have not started)
        for k, f in list(_PENDING.items()):
            if f.cancel():
                _PENDING.pop(k, None)
        fut = _POOL.submit(draw_png, spec)
        _PENDING[key] = fut

    def done(f, key=key):
        if f.cancelled():
            return
        try:
            _store(key, f.result())
        except Exception:  # noqa: BLE001 -- a failed drawing is retried on the next request
            with _LOCK:
                _PENDING.pop(key, None)
    fut.add_done_callback(done)


def get(key):
    """PNG bytes if ready, None if still drawing, KeyError if the key was never seen."""
    with _LOCK:
        if key in _DONE:
            _DONE.move_to_end(key)
            return _DONE[key]
        spec = _SPECS.get(key)
        pending = key in _PENDING
    if spec is None:
        raise KeyError(key)
    if _POOL is None:                      # no worker: draw here, synchronously
        png = draw_png(spec)
        _store(key, png)
        return png
    if not pending:
        ensure(key, spec)
    return None


def png_now(key, spec):
    """Blocking: the drawing for this spec (used by POST /api/circuit)."""
    _remember(key, spec)
    with _LOCK:
        if key in _DONE:
            return _DONE[key]
        fut = _PENDING.get(key)
    if fut is None and _POOL is not None:
        ensure(key, spec)
        with _LOCK:
            fut = _PENDING.get(key)
            if key in _DONE:
                return _DONE[key]
    if fut is not None:
        try:
            png = fut.result(timeout=60)
            _store(key, png)
            return png
        except Exception:  # noqa: BLE001 -- fall back to drawing here
            pass
    png = draw_png(spec)
    _store(key, png)
    return png
