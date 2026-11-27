"""
hardware.py  (M3)  --  run the 5-qubit stage 1 circuit on a real IBM chip
=========================================================================
Credentials are read ONLY from the environment variables IBM_QUANTUM_TOKEN and
IBM_QUANTUM_CRN. They are never printed, logged or saved.
qiskit_ibm_runtime is imported lazily, so importing this module (and the tests)
works without it installed.

Run:  python -m backend.hardware --dry-run   connect, pick backend, transpile, no job
      python -m backend.hardware             submit the job, write OUTPUT
"""
import argparse
import json
import os
from datetime import datetime, timezone
from functools import partial

from backend.grover import build_circuit, optimal_rounds, success_rate
from backend.oracle import oracle_hard_rules
from backend.rules import FALLBACK_5Q, classical_valid_plans

# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
SHOTS = 1000
CIRCUIT = "5q_stage1"
OUTPUT = "results/hardware_counts.json"

TOKEN_VAR = "IBM_QUANTUM_TOKEN"
CRN_VAR = "IBM_QUANTUM_CRN"
OPT_LEVEL = 1
SEED = 7


class MissingCredentialError(RuntimeError):
    """A required environment variable is not set."""


# ---------------------------------------------------------------------------
# Pure helpers (no network)
# ---------------------------------------------------------------------------
def read_credentials():
    """Return (token, crn) from the environment; raise a clear error if one is missing."""
    values = []
    for var in (TOKEN_VAR, CRN_VAR):
        value = os.environ.get(var)
        if not value:
            raise MissingCredentialError(f"Missing environment variable: {var}")
        values.append(value)
    return tuple(values)


def valid_plans():
    """Valid plans for stage 1 of the fallback (hard rules only)."""
    plans, _ = classical_valid_plans(FALLBACK_5Q["must_differ"], prefer_0=(),
                                     n_decision=FALLBACK_5Q["n_decision"])
    return plans


def build_stage1_5q():
    """5-qubit stage 1 circuit (FALLBACK_5Q, 1 Grover round), measured."""
    if CIRCUIT != "5q_stage1":
        raise ValueError(f"unsupported CIRCUIT {CIRCUIT!r}")
    fb = FALLBACK_5Q
    oracle = partial(oracle_hard_rules, must_differ=fb["must_differ"], n_decision=fb["n_decision"])
    return build_circuit(oracle, 1, n_decision=fb["n_decision"], n_qubits=fb["n_qubits"])


def to_plan_counts(raw):
    """Qiskit bit order -> course order, same convention as grover.run()."""
    counts = {}
    for key, n in raw.items():
        plan = key.replace(" ", "")[::-1]
        counts[plan] = counts.get(plan, 0) + n
    return dict(sorted(counts.items()))


def compute_success_rate(counts, good_states=None):
    """Share of shots that landed on valid plans."""
    return success_rate(counts, valid_plans() if good_states is None else good_states)


# ---------------------------------------------------------------------------
# Network functions (lazy import of qiskit_ibm_runtime)
# ---------------------------------------------------------------------------
def connect_and_pick_backend():
    token, crn = read_credentials()
    from qiskit_ibm_runtime import QiskitRuntimeService
    service = QiskitRuntimeService(channel="ibm_cloud", token=token, instance=crn)
    return service.least_busy(operational=True, simulator=False)


def transpile_for(backend, qc):
    from qiskit.transpiler.preset_passmanagers import generate_preset_pass_manager
    pm = generate_preset_pass_manager(backend=backend, optimization_level=OPT_LEVEL,
                                      seed_transpiler=SEED)
    return pm.run(qc)


def circuit_stats(tqc):
    return {"depth": tqc.depth(),
            "cx": tqc.count_ops().get("cx", 0),
            "two_qubit_gates": tqc.num_nonlocal_gates()}


def run_on_hardware(backend, tqc):
    """Submit with SamplerV2 in job mode and return counts in course order."""
    from qiskit_ibm_runtime import SamplerV2
    sampler = SamplerV2(mode=backend)
    pub_result = sampler.run([tqc], shots=SHOTS).result()[0]
    data = pub_result.data
    names = [k for k in data.keys() if hasattr(data[k], "get_counts")]
    if len(names) != 1:
        raise RuntimeError(f"expected one classical register in the result, found {names}")
    return to_plan_counts(data[names[0]].get_counts())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument("--dry-run", action="store_true",
                        help="connect, pick backend, transpile and print stats; no job")
    args = parser.parse_args(argv)

    backend = connect_and_pick_backend()
    tqc = transpile_for(backend, build_stage1_5q())
    stats = circuit_stats(tqc)
    print(f"backend: {backend.name}  depth: {stats['depth']}  cx: {stats['cx']}  "
          f"two-qubit gates: {stats['two_qubit_gates']}")
    if args.dry_run:
        print("dry run: no job submitted")
        return

    counts = run_on_hardware(backend, tqc)
    rate = compute_success_rate(counts)
    result = {
        "backend": backend.name,
        "circuit": CIRCUIT,
        "shots": SHOTS,
        "counts": counts,
        "success_rate": rate,
        "transpiled_depth": stats["depth"],
        "transpiled_cx": stats["cx"],
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
    }
    os.makedirs(os.path.dirname(OUTPUT) or ".", exist_ok=True)
    with open(OUTPUT, "w") as f:
        json.dump(result, f, indent=2)
    print(f"success rate: {rate:.3f}  saved to {OUTPUT}")


if __name__ == "__main__":
    main()
