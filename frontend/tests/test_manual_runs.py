"""Runs are manual: edits never start a simulator run, and the page offers the two Run buttons.
The reliability estimate next to the IBM button is a plain calculation, tested here too."""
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


# ---------------------------------------------------------------- the estimate
def test_estimate_is_ideal_success_times_gate_survival():
    e = service.reliability_estimate(0.96, 138)
    assert e["value"] == pytest.approx(0.96 * 0.995 ** 138, abs=1e-4)
    assert e["cnots"] == 138 and e["gate_error"] == 0.005
    assert service.reliability_estimate(0.8, 0)["value"] == pytest.approx(0.8)
    assert service.reliability_estimate(0.0, 10)["value"] == 0.0


@pytest.mark.parametrize("ideal, level, label", [
    (0.61, "good", "Good"),                 # above 60 %
    (0.60, "noisy", "Getting noisy"),       # 30 % to 60 %
    (0.30, "noisy", "Getting noisy"),
    (0.29, "noise", "Mostly noise"),        # below 30 %
])
def test_estimate_levels(ideal, level, label):
    e = service.reliability_estimate(ideal, 0)
    assert (e["level"], e["label"]) == (level, label)


def test_circuit_stats_carry_the_estimate_for_the_current_setup(client):
    d = client.get("/api/defaults").get_json()
    p = {"courses": d["courses"], "options": d["options"], "prefs": [0, 3]}
    st = client.post("/api/circuit/stats", json=p).get_json()
    e = st["estimate"]
    assert e["cnots"] == st["compiled"]["cx"]                               # the ledger's CNOT count
    assert e["value"] == pytest.approx(e["ideal"] * 0.995 ** e["cnots"], abs=1e-4)
    solved = client.post("/api/solve", json=p).get_json()
    assert e["ideal"] == pytest.approx(solved["theory"], abs=1e-4)          # the same ideal success as a run


def test_ibm_limit_is_seven_qubits_and_1000_shots():
    assert hj.MAX_QUBITS == 7 and hj.MAX_SHOTS == 1000


# ---------------------------------------------------------------- the page
def test_page_has_the_two_run_buttons_and_no_auto_run_text(client):
    html = client.get("/").get_data(as_text=True)
    assert 'id="runSim"' in html and "Run on simulator" in html
    assert 'id="ibmTimetable"' in html and 'id="hwNote"' in html and 'id="hwWhy"' in html
    assert "error correction" in html and "Error mitigation can reduce" in html
    assert 'id="ttOutdated"' in html and 'id="ansOutdated"' in html and "Edited, press Run" in html
    low = html.lower()
    assert "after every edit" not in low and "re-runs" not in low


def test_edit_handlers_never_call_a_run():
    """Every edit goes through edited(); only Run, New shots and the first load start a run."""
    src = {f: open(os.path.join(JS, f), encoding="utf-8").read() for f in sorted(os.listdir(JS))}
    allj = "\n".join(src.values())
    assert "solve(" not in allj.replace("runSolve(", "").replace("/api/solve", "")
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
    assert report["errors"] == []
