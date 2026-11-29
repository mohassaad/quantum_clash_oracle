"""Runs are manual: edits never start a simulator run, and the page offers the two Run buttons."""
import json
import os
import shutil
import subprocess
import sys
import threading

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from frontend import hardware_jobs as hj  # noqa: E402
from frontend import service  # noqa: E402
from frontend.app import app  # noqa: E402

HERE = os.path.dirname(__file__)
JS = os.path.join(HERE, "..", "static", "js")


@pytest.fixture
def client():
    app.config["TESTING"] = True
    return app.test_client()


# ---------------------------------------------------------------- the IBM button
def test_ibm_runs_have_no_qubit_limit_but_keep_1000_shots():
    assert not hasattr(hj, "MAX_QUBITS") and hj.MAX_SHOTS == 1000
    assert "max_qubits" not in hj.availability()


def test_circuit_stats_have_no_estimate_or_hardware_limit(client):
    d = client.get("/api/defaults").get_json()
    st = client.post("/api/circuit/stats", json={"courses": d["courses"], "options": d["options"], "prefs": [0, 3]}).get_json()
    assert not {"estimate", "hardware_ok", "hardware_limit", "valid_plans"} & set(st)
    assert not hasattr(service, "reliability_estimate")


# ---------------------------------------------------------------- the page
def test_page_has_the_two_run_buttons_and_no_auto_run_text(client):
    html = client.get("/").get_data(as_text=True)
    assert 'id="runSim"' in html and "Run on simulator" in html
    assert 'id="ibmTimetable"' in html
    for gone in ('id="hwNote"', 'id="hwWhy"', "rough estimate", "Getting noisy", "Mostly noise", "error correction"):
        assert gone not in html                                  # the real-chip notice is gone
    assert 'id="ttOutdated"' in html and 'id="ansOutdated"' in html and "Edited, press Run" in html
    low = html.lower()
    assert "after every edit" not in low and "re-runs" not in low


def test_edit_handlers_never_call_a_run():
    """Every edit goes through edited(); only Run, New shots and the first load start a run."""
    src = {f: open(os.path.join(JS, f), encoding="utf-8").read() for f in sorted(os.listdir(JS))}
    allj = "\n".join(src.values())
    import re
    assert not re.search(r"(?<![\w.])solve\(", allj)        # the old auto-run entry point is gone
    runs = [line.strip() for line in allj.splitlines() if "runSim(" in line and "function runSim" not in line]
    assert len(runs) == 3, runs        # the Run button, New shots, and the first load without a precomputed result
    edited = sum(s.count("edited(") for s in src.values())
    assert edited >= 20


# ---------------------------------------------------------------- in a real browser
def _node_with_playwright():
    node, npm = shutil.which("node"), shutil.which("npm")
    if not node:
        return None, None
    env = dict(os.environ)
    if npm:
        root = subprocess.run([npm, "root", "-g"], capture_output=True, text=True).stdout.strip()
        env["NODE_PATH"] = os.pathsep.join(filter(None, [root, env.get("NODE_PATH", "")]))
    ok = subprocess.run([node, "-e", "require('playwright')"], env=env, capture_output=True).returncode == 0
    return (node, env) if ok else (None, None)


def test_edits_do_not_trigger_a_run_in_the_browser():
    node, env = _node_with_playwright()
    if not node:
        pytest.skip("Node.js with Playwright is not installed")
    from werkzeug.serving import make_server

    server = make_server("127.0.0.1", 0, app, threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        out = subprocess.run([node, os.path.join(HERE, "browser", "no_autorun.js"), f"http://127.0.0.1:{server.server_port}/"],
                             env=env, capture_output=True, text=True, timeout=120)
    finally:
        server.shutdown()
    report = json.loads(out.stdout.strip().splitlines()[-1])
    if "skip" in report:
        pytest.skip(report["skip"])
    assert "error" not in report, report
    assert report["atLoad"] <= 1             # the one allowed run on the first load (none when the example is embedded)
    assert report["edits"] and all(n == 0 for n in report["edits"].values()), report["edits"]
    assert report["outdatedShown"] is True
    assert report["run"] == 1 and report["outdatedAfterRun"] is False
    assert report["loaderDuringRun"] is True and report["loaderAfterRun"] is False
    assert report["loaderAfterError"] is False                   # a failed run always hides the overlay
    # Stop hides the overlay at once and gives the buttons back; the result stays, marked outdated
    assert report["stop"] == {"overlay": False, "simEnabled": True, "ibmBusy": "false", "outdated": True}
    assert report["stopToast"] == "Run stopped" and report["escStops"] is True
    # the stopped run's late answer is ignored: not shown, not cached
    assert report["afterLate"] == {"sameResult": True, "cached": False, "outdated": True}
    # IBM: Stop cancels the job when it has an id; without one, the page warns and cancels it when the id arrives
    assert report["ibmStop"]["cancels"] == ["ibm-1"] and "IBM cancelled the job" in report["ibmStop"]["toast"]
    assert report["ibmStop"]["overlay"] is False and report["ibmStop"]["job"] is None
    assert report["ibmStopNoId"]["toast"] == "Stopped. The IBM job may still finish." and report["ibmStopNoId"]["overlay"] is False
    assert report["ibmStopNoId"]["lateCancel"] == ["ibm-2"] and report["ibmStopNoId"]["job"] is None
    assert report["errors"] == []


def test_running_overlay_is_in_the_page_once_with_seven_letters(client):
    import re
    html = client.get("/").get_data(as_text=True)
    assert html.count('id="lga-loader-overlay"') == 1
    letters = re.findall(r'<span class="loader-letter">(.)</span>', html)
    assert "".join(letters) == "Running"
    css = open(os.path.join(HERE, "..", "static", "style.css"), encoding="utf-8").read()
    assert "#lga-loader-overlay.show { display: flex; }" in css and "0.731s" in css and "nth-child(8)" not in css
    assert "Poppins" not in css and "Poppins" not in html                     # our own display font, no new font request
    js = open(os.path.join(JS, "02-solve.js"), encoding="utf-8").read() + open(os.path.join(JS, "05-circuit.js"), encoding="utf-8").read()
    assert "loaderShow();" in js and "endRun(tok)" in js and js.count("finally { endRun(tok); }") == 1
    assert 'id="loaderStop"' in html and ">Stop</button>" in html
    # Stop: a solid red rectangle, white 15px semibold text, darker on hover, pressed at 97%, white focus ring
    stop = css[css.index("#lga-loader-overlay .loader-stop {"):]
    for rule in ("border-radius: 10px", "background: #e5484d", "color: #fff", "font: 600 15px", "padding: 10px 28px",
                 "border: 0", "box-shadow: none"):
        assert rule in stop.split("}")[0], rule
    assert ".loader-stop:hover { background: #d23c41; }" in css and ".loader-stop:active { transform: scale(0.97); }" in css
    assert ".loader-stop:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }" in css
