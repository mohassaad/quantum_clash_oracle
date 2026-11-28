"""Tests for the front-end logic (no browser needed)."""
import os
import sys

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from backend.rules import MUST_DIFFER, PREFER_SLOT_0  # noqa: E402
from frontend import sample_week as sw  # noqa: E402
from frontend import solver_api as api  # noqa: E402
from frontend import timetable as tt  # noqa: E402


# --- timetable -------------------------------------------------------------
def test_auto_detect_reproduces_repo_rules():
    """Shared lecturer / group / room in the course data gives exactly MUST_DIFFER."""
    detected = [r["pair"] for r in tt.detect_rules(sw.DEFAULT_COURSES)]
    assert sorted(detected) == sorted(MUST_DIFFER)


def test_valid_plan_has_no_clash():
    entries = tt.place(sw.DEFAULT_COURSES, "0110", sw.DEFAULT_OPTIONS, sw.FIXED_CLASSES)
    assert tt.find_clashes(entries) == []


def test_all_sunday_has_three_clashes():
    entries = tt.place(sw.DEFAULT_COURSES, "0000", sw.DEFAULT_OPTIONS)
    pairs = sorted((i, j) for i, j, _ in tt.find_clashes(entries))
    assert pairs == sorted(MUST_DIFFER)


def test_default_slots_do_not_hit_fixed_classes():
    assert tt.fixed_conflicts(sw.DEFAULT_COURSES, sw.DEFAULT_OPTIONS, sw.FIXED_CLASSES) == []


def test_fixed_conflict_is_reported():
    # EmbLab's group (CS-Group-3) already has Digital Logic on Sun Slot 1
    found = tt.fixed_conflicts(sw.DEFAULT_COURSES, [("Sun", 1), ("Mon", 3)], sw.FIXED_CLASSES)
    assert any(c["q"] == 3 and c["bit"] == 0 and c["fixed"] == "Digital Logic" for c in found)


def test_render_escapes_user_text():
    courses = [{"name": "<script>x</script>", "lecturer": "a", "group": "g", "room": "r"},
               {"name": "B", "lecturer": "b", "group": "h", "room": "s"}]
    html = tt.render_html(tt.place(courses, "01", sw.DEFAULT_OPTIONS), [], sw.DAYS, sw.SLOTS)
    assert "<script>x" not in html and "&lt;script&gt;" in html


# --- solver_api ------------------------------------------------------------
def test_solve_stage1_finds_both_valid_plans():
    r = api.solve(4, MUST_DIFFER, (), shots=1024, seed=1)
    assert r["valid"] == ["0110", "1001"]
    assert r["rounds"] == 2 and r["qubits"] == 7
    assert r["success_rate"] > 0.85


def test_solve_stage2_picks_0110():
    r = api.solve(4, MUST_DIFFER, PREFER_SLOT_0, shots=1024, seed=1)
    assert r["valid"] == ["0110"]
    assert max(r["counts"], key=r["counts"].get) == "0110"
    assert r["suggestions"][0][0] == "success"


def test_odd_loop_is_impossible_and_suggests_fix():
    r = api.solve(3, [(0, 1), (1, 2), (0, 2)], names=["A", "B", "C"])
    assert r["valid"] == [] and r["counts"] == {}
    levels = [lvl for lvl, _ in r["suggestions"]]
    assert levels[0] == "error" and "info" in levels


def test_preference_conflict_is_explained():
    r = api.solve(3, [(0, 1)], [0, 1])
    assert r["valid"] == []
    assert "preference" in r["suggestions"][0][1]


def test_no_rules_no_prefs_does_not_crash():
    r = api.solve(3, [], [])
    assert r["counts"] == {} and len(r["valid"]) == 8


def test_preferences_only_runs_grover():
    r = api.solve(3, [], [0], seed=1)
    assert r["counts"] and r["qubits"] == 3


def test_manual_rounds_warns_about_overshoot():
    r = api.solve(4, MUST_DIFFER, (), rounds=4, seed=1)
    assert r["success_rate"] < 0.2
    assert any("overshoot" in t for _, t in r["suggestions"])


def test_rules_are_normalized():
    assert api.normalize_rules([(1, 0), (0, 1), (2, 1)]) == [(0, 1), (1, 2)]
    with pytest.raises(ValueError):
        api.normalize_rules([(1, 1)])


def test_size_limits():
    with pytest.raises(ValueError):
        api.solve(1, [], [])
    with pytest.raises(ValueError):
        api.solve(4, [(0, 9)], [])
    big = [(i, j) for i in range(6) for j in range(i + 1, 6)]          # 6 + 15 = 21 qubits
    with pytest.raises(ValueError):
        api.solve(6, big, [])
