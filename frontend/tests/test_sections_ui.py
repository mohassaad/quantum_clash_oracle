"""The Sections list in the page (Custom timetable only): payload, mode switches, the qubit cap and a run.
Needs Node.js with Playwright (skipped otherwise), like the other browser check."""
import json
import os
import subprocess
import threading

import pytest

from frontend.app import app
from frontend.tests.test_manual_runs import _node_with_playwright

HERE = os.path.dirname(__file__)


def test_sections_ui_payload_and_modes():
    node, env = _node_with_playwright()
    if not node:
        pytest.skip("Node.js with Playwright is not installed")
    from werkzeug.serving import make_server

    server = make_server("127.0.0.1", 0, app, threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        out = subprocess.run([node, os.path.join(HERE, "browser", "sections.js"), f"http://127.0.0.1:{server.server_port}/"],
                             env=env, capture_output=True, text=True, timeout=180)
    finally:
        server.shutdown()
    r = json.loads(out.stdout.strip().splitlines()[-1])
    if "skip" in r:
        pytest.skip(r["skip"])
    assert "error" not in r, r
    a, b = r["options"]
    # Our example: no sections anywhere
    assert r["exampleDrawer"] is False and r["examplePayload"] == [None] * 4
    # Custom timetable: two sections per course, the current slots; up to 4; preference on section C
    assert r["customDefault"] == [[a, b]] * 3 and r["customDrawer"] == 2 and r["addDisabledAt4"] is True
    assert r["payload"]["secs"][0][:3] == [a, b, ["Tue", 1]] and len(r["payload"]["secs"][0]) == 3
    assert r["payload"]["extra"] == [[0, 2]]
    assert r["followed"] == [["Wed", 4]] * 3                      # Slot B moved: the matching sections followed
    # the run: tiles sit at each course's chosen section, the switcher shows section letters
    run = r["run"]
    assert run["multislot"] is True and run["valid"] is True and run["tileCells"] == run["expected"]
    assert run["label"].startswith(run["answerName"]) and run["label"].endswith("valid")
    # the qubit cap: Run waits and says why
    assert r["cap"]["disabled"] is True and "the limit is 16" in r["cap"]["why"]
    # Reset and Our example restore the original 2-slot setup
    assert r["afterReset"] == [[a, b]] * 3
    assert r["afterExample"] == [None] * 4 and r["exampleDrawerAgain"] is False
    assert r["errors"] == []
