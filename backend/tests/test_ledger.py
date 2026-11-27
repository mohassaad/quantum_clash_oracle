from backend.ledger import build_rows


def test_ledger_rows():
    rows = build_rows()
    assert len(rows) == 4
    assert [r["qubits"] for r in rows] == [5, 5, 7, 7]
    assert all(r["cx"] > 0 for r in rows)
