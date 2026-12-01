"""
Timetable Clash Oracle -- web front end (Flask)
=========================================
Run from the repository root:

    python -m frontend.app

then open http://127.0.0.1:8000.  Set PORT / HOST to change where it listens
(HOST=0.0.0.0 lets other computers on your network open it).

The page (templates/index.html + static/) talks to this small JSON API:
  GET  /api/defaults   the repo's example problem, days and slots
  POST /api/solve      rules + Grover result + timetable clashes + interference curve
  POST /api/circuit    PNG drawing of the full Grover circuit (blocking)
  GET  /api/circuit/<key>  the same drawing by key: PNG when ready, 202 while it is drawn in the background
  POST /api/circuit/stats  circuit size per stage, and after compiling (loaded with the Circuit tab)
  POST /api/curve      probability of a valid plan after each round (loaded lazily by the page)
  GET  /api/results    saved results/ files (real IBM run, noise sweep, ledger)
  GET  /api/hardware            can this server use a real IBM chip? (never shows credentials)
  POST /api/hardware/run        submit the problem to a real chip (returns at once)
  GET  /api/hardware/job/<id>   poll a hardware job: connecting / queued / running / done / error / cancelled
  POST /api/hardware/job/<id>/cancel  stop a hardware job (asks IBM to cancel it once submitted)
All quantum work is done by backend/ (Qiskit).
"""
import os
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from flask import Flask, Response, jsonify, render_template, request  # noqa: E402

from frontend import drawing, hardware_jobs, service  # noqa: E402

app = Flask(__name__)
app.json.sort_keys = False


@app.errorhandler(service.ProblemError)
def problem_error(err):
    return jsonify(error=str(err)), 400


def _payload():
    data = request.get_json(silent=True)
    if data is None:
        raise service.ProblemError("expected a JSON body")
    try:
        return service.parse_problem(data)
    except (TypeError, ValueError) as e:
        if isinstance(e, service.ProblemError):
            raise
        raise service.ProblemError(f"bad input: {e}")


@app.get("/")
def index():
    # The defaults (and the default result, once precomputed) are embedded in the page,
    # so the first view needs no extra round trip.
    boot = {"defaults": service.defaults(), "result": service.boot_result()}
    return render_template("index.html", boot=boot)


@app.get("/favicon.svg")
@app.get("/logo.svg")
def logo():
    return Response(render_template("_logo.svg"), mimetype="image/svg+xml")


@app.get("/api/defaults")
def api_defaults():
    return jsonify(service.defaults())


@app.post("/api/solve")
def api_solve():
    result = service.solve_problem(_payload())
    service.start_drawing(result, (request.get_json(silent=True) or {}).get("theme"))
    return jsonify(result)


@app.post("/api/circuit")
def api_circuit():
    p = _payload()
    theme = (request.get_json(silent=True) or {}).get("theme", "dark")
    return Response(service.circuit_png(p, theme), mimetype="image/png",
                    headers={"X-Rounds": str(service.circuit_rounds(p))})


@app.get("/api/circuit/<key>")
def api_circuit_key(key):
    try:
        png = drawing.get(key)
    except KeyError:
        return jsonify(error="unknown circuit"), 404
    if png is None:
        return jsonify(status="drawing"), 202
    return Response(png, mimetype=drawing.mimetype(png), headers={"Cache-Control": "private, max-age=3600"})


@app.post("/api/circuit/stats")
def api_circuit_stats():
    return jsonify(service.circuit_stats(_payload()))


@app.post("/api/curve")
def api_curve():
    return jsonify(curve=service.curve_for(_payload()))


@app.get("/api/results")
def api_results():
    return jsonify(service.saved_results(ROOT / "results"))


@app.get("/api/hardware")
def api_hardware():
    return jsonify(hardware_jobs.availability())


@app.post("/api/hardware/run")
def api_hardware_run():
    data = request.get_json(silent=True) or {}
    return jsonify(service.hardware_run(_payload(), data.get("hw_shots", hardware_jobs.MAX_SHOTS)))


@app.get("/api/hardware/job/<job_id>")
def api_hardware_job(job_id):
    job = hardware_jobs.status(job_id)
    if job is None:
        return jsonify(error="unknown job"), 404
    return jsonify(job)


@app.post("/api/hardware/job/<job_id>/cancel")
def api_hardware_cancel(job_id):
    out = hardware_jobs.cancel(job_id)
    if out is None:
        return jsonify(error="unknown job"), 404
    return jsonify(out)


def main():
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8000"))
    drawing.start_pool()                                              # circuit drawings in their own process
    threading.Thread(target=service.warm_up, daemon=True).start()     # precompute the default problem
    print(f"Timetable Clash Oracle: open http://{'127.0.0.1' if host == '0.0.0.0' else host}:{port}")
    app.run(host=host, port=port, threaded=True, debug=False)


if __name__ == "__main__":
    main()
