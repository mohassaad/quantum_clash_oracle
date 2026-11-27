"""No network calls: credentials, lazy import and the success-rate helper only."""
import importlib
import sys

import pytest

import backend.hardware as hw


@pytest.mark.parametrize("missing", [hw.TOKEN_VAR, hw.CRN_VAR])
def test_missing_variable_raises_clear_error(monkeypatch, missing):
    monkeypatch.setenv(hw.TOKEN_VAR, "dummy")
    monkeypatch.setenv(hw.CRN_VAR, "dummy")
    monkeypatch.delenv(missing)
    with pytest.raises(hw.MissingCredentialError, match=missing):
        hw.read_credentials()


def test_imports_without_qiskit_ibm_runtime(monkeypatch):
    monkeypatch.setitem(sys.modules, "qiskit_ibm_runtime", None)  # makes any import of it fail
    module = importlib.reload(hw)  # the module itself still imports fine
    assert module.SHOTS == 1000
    monkeypatch.setenv(module.TOKEN_VAR, "dummy")
    monkeypatch.setenv(module.CRN_VAR, "dummy")
    with pytest.raises(ImportError):  # only the network function needs the package
        module.connect_and_pick_backend()


def test_success_rate_on_made_up_counts():
    assert hw.valid_plans() == ["100", "011"]
    counts = {"100": 400, "011": 350, "000": 150, "111": 100}
    assert hw.compute_success_rate(counts) == pytest.approx(0.75)
    assert hw.compute_success_rate({}) == 0.0


def test_bit_order_matches_grover_run():
    assert hw.to_plan_counts({"001": 5, "110": 3}) == {"011": 3, "100": 5}
