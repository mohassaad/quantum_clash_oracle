"""Real-hardware path of the front end, tested with fake IBM objects: no network, no credentials."""
import os
import sys
import threading
import time
from types import SimpleNamespace

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from frontend import hardware_jobs as hj  # noqa: E402
from frontend.app import app  # noqa: E402

TOKEN, CRN = "dummy-token-value", "dummy-crn-value"


@pytest.fixture
def client():
    app.config["TESTING"] = True
    return app.test_client()


@pytest.fixture(autouse=True)
def fresh_jobs():
    """Every test starts with no hardware jobs (they are kept in a module-level dict)."""
    hj.JOBS.clear()
    yield
    hj.JOBS.clear()


@pytest.fixture
def three_courses(client):
    d = client.get("/api/defaults").get_json()
    return {"courses": d["courses"][:3], "options": d["options"], "prefs": []}   # 3 courses + 2 rules = 5 qubits


@pytest.fixture
def no_creds(monkeypatch):
    monkeypatch.delenv("IBM_QUANTUM_TOKEN", raising=False)
    monkeypatch.delenv("IBM_QUANTUM_CRN", raising=False)


class FakeBits:
    def get_counts(self):
        return {"110": 450, "001": 430, "000": 120}      # Qiskit order (last bit first)


class FakeJob:
    def __init__(self):
        self.states = ["QUEUED", "RUNNING", "DONE"]

    def job_id(self):
        return "fake-123"

    def status(self):
        return self.states.pop(0) if len(self.states) > 1 else self.states[0]

    def result(self):
        return [SimpleNamespace(data={"c_custom": FakeBits()})]


@pytest.fixture
def fake_ibm(monkeypatch):
    monkeypatch.setenv("IBM_QUANTUM_TOKEN", TOKEN)
    monkeypatch.setenv("IBM_QUANTUM_CRN", CRN)
    monkeypatch.setattr(hj, "runtime_installed", lambda: True)
    monkeypatch.setattr(hj, "connect", lambda: SimpleNamespace(name="ibm_fake"))
    monkeypatch.setattr(hj, "transpile_for", lambda backend, qc: qc)
    monkeypatch.setattr(hj, "make_sampler", lambda backend: SimpleNamespace(run=lambda pubs, shots: FakeJob()))
    monkeypatch.setattr(hj, "STATUS_CACHE_S", 0.0)


def _wait(client, job_id, until):
    for _ in range(200):
        job = client.get(f"/api/hardware/job/{job_id}").get_json()
        if job["status"] in until:
            return job
        time.sleep(0.01)
    raise AssertionError(f"job stuck in {job['status']}")


def test_missing_credentials_give_a_clear_message(client, no_creds, three_courses):
    avail = client.get("/api/hardware").get_json()
    assert avail["available"] is False and "IBM_QUANTUM_TOKEN" in avail["message"]
    r = client.post("/api/hardware/run", json=three_courses)
    assert r.status_code == 200
    body = r.get_json()
    assert body["status"] == "unavailable" and "IBM_QUANTUM_TOKEN" in body["message"]


def test_job_goes_queued_running_done(client, fake_ibm, three_courses):
    r = client.post("/api/hardware/run", json={**three_courses, "hw_shots": 1000}).get_json()
    assert r["status"] == "connecting" and r["qubits"] == 5 and r["rounds"] == 1
    seen = {_wait(client, r["id"], {"queued", "running", "done"})["status"]}
    job = _wait(client, r["id"], {"done"})
    seen.add(job["status"])
    assert job["backend"] == "ibm_fake" and job["ibm_job_id"] == "fake-123"
    assert job["counts"] == {"000": 120, "011": 450, "100": 430}       # course order, like grover.run()
    assert job["success_rate"] == pytest.approx(0.88)
    assert TOKEN not in str(job) and CRN not in str(job)


def test_limits_are_enforced(client, fake_ibm, three_courses, example_7q):
    r = client.post("/api/hardware/run", json={**three_courses, "hw_shots": 5000})
    assert r.status_code == 400 and "1000 shots" in r.get_json()["error"]


@pytest.fixture
def example_7q(client):
    d = client.get("/api/defaults").get_json()
    return {"courses": d["courses"], "options": d["options"], "prefs": [0, 3]}


def test_any_allowed_setup_can_be_sent(client, fake_ibm, example_7q):
    r = client.post("/api/hardware/run", json={**example_7q, "prefs": [], "extra": [[1, 3]]}).get_json()
    assert r["status"] == "connecting" and r["qubits"] == 8           # no qubit limit on real-hardware runs
    hj.JOBS.clear()                                                    # one job at a time: let the next one start
    d = client.get("/api/defaults").get_json()
    six = [{"name": f"Course {k}", "short": f"C{k}", "lecturer": "", "group": "", "room": ""} for k in range(6)]
    r = client.post("/api/hardware/run", json={"courses": six, "options": d["options"], "prefs": [],
                                                "extra": [[0, 1], [2, 3], [4, 5], [1, 2]]}).get_json()
    assert r["status"] == "connecting" and r["qubits"] == 10          # 6 courses, the most the app allows


def test_error_messages_never_contain_credentials(fake_ibm, monkeypatch):
    def boom():
        raise RuntimeError(f"login failed for {TOKEN} on {CRN}")
    monkeypatch.setattr(hj, "connect", boom)
    from frontend import solver_api as api
    job = hj.submit(api.build(3, [(0, 1)], [], 1), qubits=4, shots=100, valid=["010", "100"])
    for _ in range(200):
        job = hj.status(job["id"])
        if job["status"] == "error":
            break
        time.sleep(0.01)
    assert job["status"] == "error" and TOKEN not in job["message"] and CRN not in job["message"]


def test_only_one_hardware_job_at_a_time(client, fake_ibm, three_courses, monkeypatch):
    class SlowJob(FakeJob):
        def __init__(self):
            self.states = ["QUEUED"]                       # never finishes during this test
    monkeypatch.setattr(hj, "make_sampler", lambda backend: SimpleNamespace(run=lambda pubs, shots: SlowJob()))
    first = client.post("/api/hardware/run", json=three_courses).get_json()
    assert first["status"] == "connecting"
    second = client.post("/api/hardware/run", json=three_courses).get_json()
    assert second["status"] == "busy" and "one runs at a time" in second["message"]
    assert second["job"]["id"] == first["id"]
    hj.JOBS[first["id"]]["status"] = "done"                # once it is finished, a new run is allowed
    assert client.post("/api/hardware/run", json=three_courses).get_json()["status"] == "connecting"


def test_old_finished_jobs_are_forgotten():
    for k in range(hj.MAX_KEPT + 15):
        hj.JOBS[f"old{k}"] = {"id": f"old{k}", "status": "done"}
    with hj._LOCK:
        hj._prune()
    assert len(hj.JOBS) == hj.MAX_KEPT and "old0" not in hj.JOBS and f"old{hj.MAX_KEPT + 14}" in hj.JOBS


# ---------------------------------------------------------------- Stop (the overlay's button)
class CancellableJob(FakeJob):
    """Stays queued until cancelled; records the cancel call like qiskit-ibm-runtime's RuntimeJobV2."""
    def __init__(self, refuse=False):
        self.states, self.cancel_calls, self.refuse = ["QUEUED"], 0, refuse

    def cancel(self):
        self.cancel_calls += 1
        if self.refuse:
            raise RuntimeError("job is already running and cannot be cancelled")


def _until(pred, what):
    for _ in range(300):
        if pred():
            return
        time.sleep(0.01)
    raise AssertionError(f"timed out waiting for {what}")


def test_stop_cancels_the_ibm_job_when_it_has_a_job_id(client, fake_ibm, three_courses, monkeypatch):
    ibm = CancellableJob()
    monkeypatch.setattr(hj, "make_sampler", lambda backend: SimpleNamespace(run=lambda pubs, shots: ibm))
    job = client.post("/api/hardware/run", json=three_courses).get_json()
    _until(lambda: hj.JOBS[job["id"]].get("_job") is not None, "the IBM job id")
    out = client.post(f"/api/hardware/job/{job['id']}/cancel").get_json()
    assert out["cancelled"] is True and out["ibm_job_id"] == "fake-123" and ibm.cancel_calls == 1
    assert client.get(f"/api/hardware/job/{job['id']}").get_json()["status"] == "cancelled"
    # no longer running: a new job may start
    assert client.post("/api/hardware/run", json=three_courses).get_json()["status"] == "connecting"


def test_stop_before_the_job_reaches_ibm_never_sends_it(client, fake_ibm, three_courses, monkeypatch):
    gate, sent = threading.Event(), []
    monkeypatch.setattr(hj, "connect", lambda: (gate.wait(5), SimpleNamespace(name="ibm_fake"))[1])
    monkeypatch.setattr(hj, "make_sampler", lambda backend: SimpleNamespace(run=lambda pubs, shots: sent.append(1) or CancellableJob()))
    job = client.post("/api/hardware/run", json=three_courses).get_json()
    out = client.post(f"/api/hardware/job/{job['id']}/cancel").get_json()
    assert out["cancelled"] is False and out["ibm_job_id"] is None             # no job id yet: the page just stops waiting
    gate.set()
    _until(lambda: hj.JOBS[job["id"]]["status"] == "cancelled", "the job to end")
    assert sent == []                                                         # it was never sent to IBM


def test_a_cancel_ibm_refuses_is_reported(client, fake_ibm, three_courses, monkeypatch):
    ibm = CancellableJob(refuse=True)
    monkeypatch.setattr(hj, "make_sampler", lambda backend: SimpleNamespace(run=lambda pubs, shots: ibm))
    job = client.post("/api/hardware/run", json=three_courses).get_json()
    _until(lambda: hj.JOBS[job["id"]].get("_job") is not None, "the IBM job id")
    out = client.post(f"/api/hardware/job/{job['id']}/cancel").get_json()
    assert out["cancelled"] is False and ibm.cancel_calls == 1 and "did not cancel" in out["message"]
    assert TOKEN not in out["message"] and CRN not in out["message"]
    assert hj.JOBS[job["id"]]["status"] == "queued"                           # IBM still has it


def test_cancel_of_an_unknown_job_is_404(client):
    assert client.post("/api/hardware/job/nope/cancel").status_code == 404
