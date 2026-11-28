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


def test_sample_classes_hidden_by_default(client, example):
    r = client.post("/api/solve", json=example).get_json()
    assert r["fixed"] == []
    r = client.post("/api/solve", json={**example, "show_fixed": True}).get_json()
    assert len(r["fixed"]) > 0


def test_custom_courses_get_their_own_colours(client):
    d = client.get("/api/defaults").get_json()
    courses = [{"name": n, "lecturer": l, "group": g, "room": rm} for n, l, g, rm in
               [("Quantum Computing", "Dr. A", "G1", "R1"), ("Linear Algebra", "Dr. A", "G2", "R2"),
                ("Compilers", "Dr. B", "G1", "R3")]]
    r = client.post("/api/solve", json={"courses": courses, "options": d["options"]}).get_json()
    colours = [c["color"] for c in r["courses"]]
    assert colours == d["colors"][:3] and len(set(colours)) == 3


def test_course_can_prefer_slot_b(client, example):
    r = client.post("/api/solve", json={**example, "prefs": [], "prefs_b": [0]}).get_json()
    assert r["valid"] == ["1001"] and r["answer"] == "1001" and r["stage"] == 2
    assert r["courses"][0]["prefer_slot"] == "B"
    both = client.post("/api/solve", json={**example, "prefs": [0], "prefs_b": [0]})
    assert both.status_code == 400
    circ = client.post("/api/circuit", json={**example, "prefs": [], "prefs_b": [0]})
    assert circ.status_code == 200 and circ.headers["X-Rounds"] == "3"
