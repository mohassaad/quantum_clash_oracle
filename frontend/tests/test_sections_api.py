"""Custom timetable with each course's own sections: the API payload, results and limits.
Our example (no "sections") must stay exactly as before."""
import os
import sys
import time
from types import SimpleNamespace

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from backend import multislot as ms  # noqa: E402
from frontend import hardware_jobs as hj  # noqa: E402
from frontend.app import app  # noqa: E402


@pytest.fixture
def client():
    app.config["TESTING"] = True
    return app.test_client()


@pytest.fixture
def defaults(client):
    return client.get("/api/defaults").get_json()


def three(defaults, extra_sections=True):
    o = defaults["options"]
    return [
        {"name": "Algorithms", "short": "AL", "lecturer": "Dr X", "group": "G1", "room": "R1",
         "sections": [o[0], o[1], ["Tue", 1]] if extra_sections else [o[0], o[1]]},
        {"name": "Networks", "short": "NE", "lecturer": "Dr X", "group": "G2", "room": "R2", "sections": [o[0], o[1]]},
        {"name": "Programming", "short": "PR", "lecturer": "Dr Y", "group": "G1", "room": "R3",
         "sections": [o[1], ["Tue", 1], ["Wed", 2], ["Sun", 1]] if extra_sections else [o[0], o[1]]},
    ]


def test_our_example_is_unchanged(client, defaults):
    p = {"courses": defaults["courses"], "options": defaults["options"], "prefs": [0, 3]}
    r = client.post("/api/solve", json=p).get_json()
    assert "multislot" not in r and "layout" not in r
    assert r["answer"] == "0110" and r["qubits"] == 7 and r["n_states"] == 16 and len(r["plans"]) == 16


def test_sections_equal_to_the_two_slots_take_the_original_path(client, defaults):
    plain = client.post("/api/solve", json={"courses": three(defaults, False), "options": defaults["options"]}).get_json()
    no_secs = [{k: v for k, v in c.items() if k != "sections"} for c in three(defaults, False)]
    old = client.post("/api/solve", json={"courses": no_secs, "options": defaults["options"]}).get_json()
    assert "multislot" not in plain
    assert {k: plain[k] for k in ("valid", "counts", "qubits", "answer")} == {k: old[k] for k in ("valid", "counts", "qubits", "answer")}


def test_own_sections_are_solved_with_the_multislot_oracle(client, defaults):
    courses = three(defaults)
    r = client.post("/api/solve", json={"courses": courses, "options": defaults["options"],
                                         "prefs_extra": [[2, 3]]}).get_json()
    secs = [[tuple(t) for t in c["sections"]] for c in courses]
    valid, checks = ms.classical_valid_plans(secs, [(0, 1), (0, 2)], {2: 3})
    assert r["multislot"] is True and r["valid"] == valid and r["n_plans"] == checks == 24
    assert [c["bits"] for c in r["layout"]] == [2, 1, 2] and r["layout"][2]["sections"][3] == ["Sun", 1]
    assert r["qubits"] == 5 + 3                                     # 2 rule checkers + "11" unused for AL (no preference)
    assert len(r["plans"]) == 24 and r["answer"] in valid and r["answer_valid"]
    assert r["courses"][2]["prefer_slot"] == "D" and r["prefs_at"] == [[2, 3]]
    assert r["circuit"] and r["circuit"]["keys"]["dark"]
    stats = client.post("/api/circuit/stats", json={"courses": courses, "options": defaults["options"],
                                                     "prefs_extra": [[2, 3]]}).get_json()
    assert stats["qubits"] == 8 and stats["decision"] == 5 and stats["compiled"]["cx"] > 0
    curve = client.post("/api/curve", json={"courses": courses, "options": defaults["options"],
                                             "prefs_extra": [[2, 3]]}).get_json()["curve"]
    assert curve[r["best_rounds"]]["p"] == pytest.approx(r["theory"], abs=1e-3)
    img = client.get(f"/api/circuit/{r['circuit']['one']['dark']}")
    assert img.status_code == 200 and len(img.data) > 1000


@pytest.mark.parametrize("change, message", [
    (lambda c: c[0].update(sections=c[0]["sections"] + [["Thu", 5], ["Wed", 5]]), "between 2 and 4 sections"),
    (lambda c: c[0].update(sections=[["Sun", 1]]), "between 2 and 4 sections"),
    (lambda c: c[0].update(sections=[["Sun", 1], ["Sun", 1]]), "same day and slot twice"),
    (lambda c: c[0].update(sections=[["Fri", 1], ["Sun", 1]]), "unknown section time"),
])
def test_bad_sections_are_refused_with_a_message(client, defaults, change, message):
    courses = three(defaults)
    change(courses)
    r = client.post("/api/solve", json={"courses": courses, "options": defaults["options"]})
    assert r.status_code == 400 and message in r.get_json()["error"]


def test_a_preference_must_point_at_a_real_section(client, defaults):
    r = client.post("/api/solve", json={"courses": three(defaults), "options": defaults["options"], "prefs_extra": [[1, 2]]})
    assert r.status_code == 400 and "section that does not exist" in r.get_json()["error"]


def test_the_qubit_cap_is_kept_with_a_clear_message(client, defaults):
    o = defaults["options"]
    six = [{"name": f"C{i}", "short": f"C{i}", "lecturer": "Dr Z", "group": "", "room": "",
            "sections": [o[0], o[1], ["Tue", 1], ["Wed", 2]]} for i in range(6)]
    r = client.post("/api/solve", json={"courses": six, "options": o})
    assert r.status_code == 400 and "the limit is 16" in r.get_json()["error"]


def test_ibm_runs_the_multislot_circuit(client, defaults, monkeypatch):
    seen = {}

    class Job:
        def job_id(self):
            return "fake"

        def status(self):
            return "QUEUED"

    def sampler(backend):
        def run(pubs, shots):
            seen["qubits"] = pubs[0].num_qubits
            return Job()
        return SimpleNamespace(run=run)

    monkeypatch.setenv("IBM_QUANTUM_TOKEN", "dummy-token-value")
    monkeypatch.setenv("IBM_QUANTUM_CRN", "dummy-crn-value")
    monkeypatch.setattr(hj, "runtime_installed", lambda: True)
    monkeypatch.setattr(hj, "connect", lambda: SimpleNamespace(name="ibm_fake"))
    monkeypatch.setattr(hj, "transpile_for", lambda backend, qc: qc)
    monkeypatch.setattr(hj, "make_sampler", sampler)
    hj.JOBS.clear()
    try:
        job = client.post("/api/hardware/run", json={"courses": three(defaults), "options": defaults["options"]}).get_json()
        assert job["status"] == "connecting" and job["qubits"] == 5 + 3
        for _ in range(200):
            if "qubits" in seen:
                break
            time.sleep(0.01)
        assert seen["qubits"] == 8
    finally:
        hj.JOBS.clear()
