"""Our example and Custom timetable keep their own state; switching shows a kept result or runs once;
Save / Saved in Custom timetable; the custom setup comes back after a reload. Browser check (Node.js
with Playwright; skipped otherwise)."""
import json
import os
import subprocess
import threading

import pytest

from frontend.app import app
from frontend.tests.test_manual_runs import _node_with_playwright

HERE = os.path.dirname(__file__)


def test_page_has_save_and_saved_controls_for_custom_only():
    html = app.test_client().get("/").get_data(as_text=True)
    assert 'id="saveBar" hidden' in html                         # shown in Custom timetable only
    assert 'id="saveBtn"' in html and 'id="savedBtn"' in html and 'value="My timetable"' in html


def test_modes_keep_their_state_and_switching_runs_only_when_needed():
    node, env = _node_with_playwright()
    if not node:
        pytest.skip("Node.js with Playwright is not installed")
    from werkzeug.serving import make_server

    server = make_server("127.0.0.1", 0, app, threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        out = subprocess.run([node, os.path.join(HERE, "browser", "modes.js"), f"http://127.0.0.1:{server.server_port}/"],
                             env=env, capture_output=True, text=True, timeout=240)
    finally:
        server.shutdown()
    r = json.loads(out.stdout.strip().splitlines()[-1])
    if "skip" in r:
        pytest.skip(r["skip"])
    assert "error" not in r, r
    s = r["steps"]
    example = ["Operating Systems", "Database Systems", "Computer Networks Lab", "Embedded Systems Lab"]
    # an edit never runs
    assert s["edit example"]["solves"] == 0 and s["edit example"]["outdated"] is True
    assert s["edit custom"]["solves"] == 0 and s["edit custom"]["outdated"] is True
    # a mode without a result runs once (with the Running overlay) when it opens
    assert s["to custom (new)"]["solves"] == 1 and s["to custom (new)"]["loader"] >= 1
    assert s["to custom (new)"]["rMode"] == "custom" and s["to custom (new)"]["outdated"] is False
    # switching keeps each mode's courses, rules and selected plan; an edited mode runs once
    back = s["to example (edited)"]
    assert back["names"] == example and back["disabled"] == ["0-1"] and back["shown"] == "1111"
    assert back["solves"] == 1 and back["outdated"] is False and back["rMode"] == "example"
    assert s["to custom (kept)"]["names"][0] == "Algorithms"
    # an unchanged mode shows its result at once: no run, no overlay
    assert s["to example (kept)"]["solves"] == 0 and s["to example (kept)"]["loader"] == 0
    assert s["to example (kept)"]["outdated"] is False
    assert s["to custom (after example reset)"]["solves"] == 0
    # Reset resets only the mode you are in
    assert s["reset example"]["disabled"] == [] and s["reset example"]["solves"] == 0
    assert s["to custom (after example reset)"]["names"][0] == "Algorithms"
    # Save / Saved: Custom timetable only, default name, toast, load (one run for a setup never run), delete
    assert s["edit example"]["saveBar"] is False and s["to custom (new)"]["saveBar"] is True
    assert r["saveDefault"] == "My timetable" and r["saveToast"] == "Saved" and r["stored"] == ["Week A"]
    assert r["menu"] == ["Week A"]
    loaded = s["load saved"]
    assert loaded["names"][0] == "Algo two" and loaded["solves"] == 1 and loaded["outdated"] is False
    assert r["afterDelete"] == {"menu": 0, "stored": []}
    # a reload brings back the custom setup and the mode, with one run so the page isn't empty
    assert r["reload"]["mode"] == "custom" and r["reload"]["names"][:2] == ["Algo two", "Networks"]
    assert r["reload"]["solves"] == 1 and r["reload"]["outdated"] is False
    # storage that throws: a clear toast, no errors
    assert r["blockedToast"].startswith("Could not save")
    assert r["errors"] == []
