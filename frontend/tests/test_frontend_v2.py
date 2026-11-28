"""Tests for the second version of the front end (frontend-v2)."""
import os
import sys

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from frontend.app import app  # noqa: E402


@pytest.fixture
def client():
    app.config["TESTING"] = True
    return app.test_client()


@pytest.fixture
def example(client):
    d = client.get("/api/defaults").get_json()
    return {"courses": d["courses"], "options": d["options"],
            "prefs": [i for i, c in enumerate(d["courses"]) if c["prefer"]]}


def test_circuit_is_the_full_grover_circuit_and_follows_edits(client, example):
    full = client.post("/api/circuit", json=example)
    assert full.status_code == 200 and full.headers["X-Rounds"] == "3"      # stage 2: 3 rounds
    no_prefs = client.post("/api/circuit", json={**example, "prefs": []})
    assert no_prefs.headers["X-Rounds"] == "2" and no_prefs.data != full.data
    rule_off = client.post("/api/circuit", json={**example, "prefs": [], "disabled": [[2, 3]]})
    assert rule_off.data != no_prefs.data
