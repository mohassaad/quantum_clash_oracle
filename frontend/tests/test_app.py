"""Tests for the Flask API (frontend/app.py + frontend/service.py), no browser needed."""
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


def test_page_loads(client):
    r = client.get("/")
    assert r.status_code == 200 and b"Timetable Clash Oracle" in r.data
    assert client.get("/static/app.js").status_code == 200


def test_example_solves_to_0110(client, example):
    r = client.post("/api/solve", json=example).get_json()
    assert r["answer"] == "0110" and r["answer_valid"]
    assert r["valid"] == ["0110"] and r["qubits"] == 7 and r["stage"] == 2
    assert [x["pair"] for x in r["rules"]] == [[0, 1], [0, 2], [2, 3]]
    assert r["plans"]["0110"] == []                       # no clashes in the answer
    assert len(r["plans"]["0000"]) == 3                   # all on Sunday: 3 clashes
    assert r["curve"][0]["k"] == 0 and r["curve"][r["best_rounds"]]["p"] > 0.9


def test_switching_a_rule_off_changes_the_problem(client, example):
    r = client.post("/api/solve", json={**example, "prefs": [], "disabled": [[2, 3]]}).get_json()
    assert [x["on"] for x in r["rules"]] == [True, True, False]
    assert r["qubits"] == 6
    assert set(r["valid"]) == {"0110", "0111", "1000", "1001"}


def test_custom_rule_is_added(client, example):
    r = client.post("/api/solve", json={**example, "extra": [[1, 3]]}).get_json()
    custom = [x for x in r["rules"] if x["source"] == "custom"]
    assert custom == [{"pair": [1, 3], "reasons": ["your rule"], "source": "custom", "on": True}]
    assert r["qubits"] == 8


def test_impossible_problem_explains_itself(client, example):
    r = client.post("/api/solve", json={**example, "prefs": [], "extra": [[1, 2]]}).get_json()
    assert r["valid"] == [] and r["answer"] is None and r["curve"] is None
    assert r["suggestions"][0]["level"] == "error"


def test_manual_rounds(client, example):
    r = client.post("/api/solve", json={**example, "prefs": [], "rounds": 4}).get_json()
    assert r["rounds"] == 4 and r["best_rounds"] == 2 and r["success_rate"] < 0.2


@pytest.mark.parametrize("change, message", [
    ({"courses": []}, "between"),
    ({"options": [["Sun", 2], ["Sun", 2]]}, "different"),
    ({"options": [["Fri", 2], ["Sun", 2]]}, "unknown slot"),
    ({"extra": [[0, 9]]}, "does not exist"),
    ({"rounds": 99}, "rounds"),
])
def test_bad_input_gives_400_with_message(client, example, change, message):
    r = client.post("/api/solve", json={**example, **change})
    assert r.status_code == 400 and message in r.get_json()["error"]


def test_duplicate_short_names_rejected(client, example):
    courses = [dict(c) for c in example["courses"]]
    courses[1]["short"] = courses[0]["short"]
    r = client.post("/api/solve", json={**example, "courses": courses})
    assert r.status_code == 400


def test_circuit_png(client, example):
    r = client.post("/api/circuit", json=example)
    assert r.status_code == 200 and r.mimetype == "image/png" and r.data[:4] == b"\x89PNG"


def test_saved_results(client):
    r = client.get("/api/results").get_json()
    assert r["hardware"]["backend"] == "ibm_marrakesh"
    assert set(r["hardware"]["valid"]) == {"011", "100"}
    assert len(r["noise"]) == 10 and len(r["ledger"]) == 4


def test_catalog_for_suggestions(client):
    cat = client.get("/api/defaults").get_json()["catalog"]
    names = [c["name"] for c in cat["courses"]]
    assert "Operating Systems" in names and "Algorithms" in names
    assert len(names) == len(set(n.lower() for n in names))          # no duplicates
    algo = next(c for c in cat["courses"] if c["name"] == "Algorithms")
    assert algo["lecturer"] == "Dr. Karim Nabil" and algo["room"] == "Hall 2"
    assert "Dr. Tarek Hassan" in cat["lecturer"] and "Lab B2.104" in cat["room"]


def test_logo_is_served(client):
    r = client.get("/logo.svg")
    assert r.status_code == 200 and r.mimetype == "image/svg+xml" and b"<svg" in r.data
