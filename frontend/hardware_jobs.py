"""
hardware_jobs.py  --  run a custom problem on a real IBM quantum computer, asynchronously
========================================================================================
Reuses backend/hardware.py: credentials come ONLY from IBM_QUANTUM_TOKEN and
IBM_QUANTUM_CRN (read_credentials), connection and backend choice
(connect_and_pick_backend), transpiling (transpile_for) and the bit order
(to_plan_counts). Credentials are never returned, printed, logged or saved.

The web request never waits for IBM: submit() starts a background thread that
connects, transpiles and submits the job (SamplerV2 in job mode), and the page
polls status() until the job is done.

Limit (to save the free 10-minute budget): at most 1000 shots. Any problem the app allows can be sent.
"""
import importlib.util
import threading
import time
import uuid

from backend import hardware as hw
from backend.grover import success_rate

MAX_SHOTS = 1000
STATUS_CACHE_S = 2.0          # ask IBM for a job's status at most every 2 s
MAX_KEPT = 20                 # finished jobs kept for the page; older ones are forgotten
ACTIVE = ("connecting", "queued", "running")


class Busy(RuntimeError):
    """Another hardware job is still running: only one at a time, to protect the free IBM minutes."""

JOBS = {}
_LOCK = threading.Lock()

# Hooks (replaced in tests so nothing touches the network)
connect = hw.connect_and_pick_backend
transpile_for = hw.transpile_for


def make_sampler(backend):
    from qiskit_ibm_runtime import SamplerV2
    return SamplerV2(mode=backend)


def runtime_installed():
    return importlib.util.find_spec("qiskit_ibm_runtime") is not None


def availability():
    """Can this server run on real hardware? Never reveals the credential values."""
    message = None
    try:
        hw.read_credentials()
        ok = True
    except hw.MissingCredentialError as e:
        ok = False
        message = (f"{e}. Real quantum runs need IBM_QUANTUM_TOKEN and IBM_QUANTUM_CRN in the "
                   "server's environment; set both and restart the app.")
    if ok and not runtime_installed():
        ok = False
        message = "The package qiskit-ibm-runtime is not installed on the server (pip install qiskit-ibm-runtime)."
    return {"available": ok, "message": message, "max_shots": MAX_SHOTS}


def _scrub(text):
    """Remove the credential values from an error message, just in case a library echoes them."""
    text = str(text)
    try:
        for secret in hw.read_credentials():
            if secret:
                text = text.replace(secret, "***")
    except hw.MissingCredentialError:
        pass
    return text[:400]


def _public(job):
    return {k: job[k] for k in ("id", "status", "message", "backend", "ibm_job_id", "shots", "qubits",
                                "counts", "success_rate", "valid", "depth", "two_qubit_gates",
                                "submitted", "finished") if k in job}


def submit(qc, *, qubits, shots, valid):
    """Start a hardware job for an already-built measured circuit. Returns the job record."""
    if not 1 <= shots <= MAX_SHOTS:
        raise ValueError(f"real hardware runs are limited to {MAX_SHOTS} shots")
    avail = availability()
    if not avail["available"]:
        raise PermissionError(avail["message"])

    job = {"id": uuid.uuid4().hex[:12], "status": "connecting", "message": "Connecting to IBM Quantum…",
           "backend": None, "ibm_job_id": None, "shots": shots, "qubits": qubits, "valid": list(valid),
           "counts": None, "success_rate": None, "submitted": time.time(), "finished": None,
           "_job": None, "_checked": 0.0}
    with _LOCK:
        running = next((j for j in JOBS.values() if j["status"] in ACTIVE), None)
        if running is not None:
            raise Busy(f"A real-hardware job is already {running['status']} "
                       f"({running.get('backend') or 'IBM'}). Only one runs at a time, to protect "
                       "the free IBM minutes; wait for it to finish.")
        JOBS[job["id"]] = job
        _prune()
    first = _public(job)                      # snapshot before the thread can move it on
    threading.Thread(target=_start, args=(job, qc), daemon=True).start()
    return first


def _prune():
    """Forget the oldest finished jobs beyond MAX_KEPT (call with _LOCK held)."""
    done = [k for k, j in JOBS.items() if j["status"] not in ACTIVE]
    for k in done[:max(0, len(done) - MAX_KEPT)]:
        JOBS.pop(k, None)


def busy():
    """The running job's public record, or None."""
    with _LOCK:
        j = next((j for j in JOBS.values() if j["status"] in ACTIVE), None)
    return _public(j) if j else None


def _start(job, qc):
    from frontend.solver_api import QISKIT_LOCK
    try:
        backend = connect()
        job.update(backend=getattr(backend, "name", str(backend)), message="Compiling for the chip…")
        with QISKIT_LOCK:
            tqc = transpile_for(backend, qc)
            job.update(depth=tqc.depth(), two_qubit_gates=tqc.num_nonlocal_gates())
        if job.get("_cancel"):                    # stopped while connecting: never send it to IBM
            job.update(status="cancelled", message="Stopped before it was sent to IBM", finished=time.time())
            return
        ibm_job = make_sampler(backend).run([tqc], shots=job["shots"])
        job.update(_job=ibm_job, ibm_job_id=_job_id(ibm_job), status="queued",
                   message=f"Job queued on {job['backend']}")
        if job.get("_cancel"):                    # stopped while it was being submitted: cancel it now
            _cancel_ibm(job)
    except Exception as e:  # noqa: BLE001 -- shown to the user, scrubbed
        job.update(status="error", message=_scrub(e), finished=time.time())


def cancel(job_id):
    """Stop a hardware job (the page's Stop button). With an IBM job already submitted, ask IBM to
    cancel it and report whether IBM accepted. Still connecting (no IBM job id yet): mark it, so the
    background thread does not send it, or cancels it right after sending. None for an unknown job."""
    with _LOCK:
        job = JOBS.get(job_id)
    if job is None:
        return None
    if job["status"] not in ACTIVE:
        return {"cancelled": False, "status": job["status"], "ibm_job_id": job.get("ibm_job_id"),
                "message": f"The job is already {job['status']}."}
    if job.get("_job") is None:
        job["_cancel"] = True
        return {"cancelled": False, "status": job["status"], "ibm_job_id": None,
                "message": "No IBM job id yet: it will not be sent, or is cancelled as soon as it is."}
    return _cancel_ibm(job)


def _cancel_ibm(job):
    try:
        job["_job"].cancel()                      # qiskit-ibm-runtime: raises if IBM refuses
    except Exception as e:  # noqa: BLE001 -- shown to the user, scrubbed
        return {"cancelled": False, "status": job["status"], "ibm_job_id": job.get("ibm_job_id"),
                "message": f"IBM did not cancel the job: {_scrub(e)}"}
    job.update(status="cancelled", message="Cancelled at your request", finished=time.time())
    return {"cancelled": True, "status": "cancelled", "ibm_job_id": job.get("ibm_job_id"),
            "message": "IBM cancelled the job."}


def _job_id(ibm_job):
    try:
        return ibm_job.job_id()
    except Exception:  # noqa: BLE001
        return None


_STATE = {"QUEUED": "queued", "INITIALIZING": "queued", "VALIDATING": "queued",
          "RUNNING": "running", "DONE": "done", "COMPLETED": "done",
          "ERROR": "error", "FAILED": "error", "CANCELLED": "error", "CANCELED": "error"}


def counts_from_result(result):
    """Counts in course order from a SamplerV2 result; the register name is read from the result."""
    data = result[0].data
    names = [k for k in data.keys() if hasattr(data[k], "get_counts")]
    if len(names) != 1:
        raise RuntimeError(f"expected one classical register in the result, found {names}")
    return hw.to_plan_counts(data[names[0]].get_counts())


def status(job_id):
    """Current state of a job; asks IBM at most every STATUS_CACHE_S seconds."""
    with _LOCK:
        job = JOBS.get(job_id)
    if job is None:
        return None
    ibm_job = job.get("_job")
    if ibm_job is None or job["status"] not in ACTIVE:
        return _public(job)
    now = time.time()
    if now - job["_checked"] < STATUS_CACHE_S:
        return _public(job)
    job["_checked"] = now
    try:
        raw = ibm_job.status()
        state = _STATE.get(str(getattr(raw, "name", raw)).upper(), "running")
        if state == "done":
            counts = counts_from_result(ibm_job.result())
            job.update(counts=counts, success_rate=success_rate(counts, job["valid"]),
                       status="done", message=f"Done on {job['backend']}", finished=now)
        elif state == "error":
            job.update(status="error", message=f"IBM reports the job as {str(getattr(raw, 'name', raw)).lower()}",
                       finished=now)
        else:
            job.update(status=state, message=f"Job {state} on {job['backend']}")
    except Exception as e:  # noqa: BLE001
        job.update(status="error", message=_scrub(e), finished=now)
    return _public(job)
