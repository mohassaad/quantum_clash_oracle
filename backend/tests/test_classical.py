from backend.classical import brute_force, scaling_table


def test_stage1_bruteforce_matches_known_plans():
    valid, checks = brute_force()
    assert sorted(valid) == ["0110", "1001"]
    assert checks == 16


def test_scaling_table_has_5_rows():
    rows = scaling_table()
    assert len(rows) == 5
    assert [r["qubits"] for r in rows] == [5, 7, 9, 11, 13]
