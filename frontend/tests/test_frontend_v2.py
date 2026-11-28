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


def test_solve_is_cached_and_curve_is_lazy(client, example):
    body = {**example, "curve": False}
    a = client.post("/api/solve", json=body).get_json()
    b = client.post("/api/solve", json=body).get_json()
    assert a == b and a["curve"] is None and a["key"]
    from frontend import service
    assert service.SOLVE_CACHE.peek(a["key"]) is not None
    curve = client.post("/api/curve", json=body).get_json()["curve"]
    assert curve[0]["k"] == 0 and curve[3]["p"] > 0.9                   # stage 2: best after 3 rounds
    assert client.post("/api/solve", json=example).get_json()["curve"] == curve   # old callers still get it


def test_circuit_by_key(client, example):
    r = client.post("/api/solve", json={**example, "curve": False}).get_json()
    assert r["circuit"]["rounds"] == 3
    keys = r["circuit"]["keys"]
    assert set(keys) == {"light", "dark"} and keys["light"] != keys["dark"]   # one drawing per theme
    light, dark = (client.get(f"/api/circuit/{keys[t]}") for t in ("light", "dark"))
    assert light.status_code == dark.status_code == 200 and light.data != dark.data
    assert light.mimetype == "image/svg+xml" and b"<svg" in light.data[:400]          # sharp when scaled
    same = client.post("/api/solve", json={**example, "curve": False, "seed": 99, "shots": 512}).get_json()
    assert same["circuit"]["keys"] == keys                              # shots and seed do not change the drawing
    assert client.get("/api/circuit/0000000000000000").status_code == 404


def test_page_embeds_defaults_and_precomputed_result(client):
    from frontend import service
    service.warm_up()
    html = client.get("/").get_data(as_text=True)
    assert '<script id="boot" type="application/json">' in html and '"answer": "0110"' in html.replace('":"', '": "')
