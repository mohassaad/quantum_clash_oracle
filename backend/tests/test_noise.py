import pytest

from backend.noise import P_VALUES, sweep


@pytest.mark.parametrize("name", ["5q", "7q"])
def test_noise_sweep(name):
    rows = sweep(name)
    first, last = rows[0], rows[-1]
    assert first["p"] == 0 and last["p"] == max(P_VALUES)
    assert abs(first["success_rate"] - first["theory_noiseless"]) < 0.05
    assert last["success_rate"] < first["success_rate"]
