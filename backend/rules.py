"""
Single source of truth for the 4-course coupled bottleneck extracted by Branch & Bound.
All qubit counts (`N_DECISION`, `N_QUBITS`) are derived dynamically from the lists below
so changing any rule automatically updates the circuit size without hardcoding.
"""

# ---------------------------------------------------------------------------
# 1. Bottleneck Courses (Qubits 0 .. N_DECISION - 1)
#    0 = Option A (compact / preferred slot), 1 = Option B (alternative slot)
# ---------------------------------------------------------------------------
COURSES = {
    0: {
        "name": "Operating Systems",
        "lecturer": "Dr. Tarek",
        "group": "CS Year 3",
        "room": "Main Lecture Hall",
        "slots": ("Sun Slot 2 (compact day)", "Thu Slot 1 (extra commute day)"),
    },
    1: {
        "name": "Database Systems",
        "lecturer": "Dr. Tarek",
        "group": "CS Year 2",
        "room": "Lecture Hall B",
        "slots": ("Sun Slot 2", "Mon Slot 3"),
    },
    2: {
        "name": "Computer Networks Lab",
        "lecturer": "Dr. Nadia",
        "group": "CS Year 3",
        "room": "Specialized Hardware Lab",
        "slots": ("Mon Slot 3", "Mon Slot 5"),
    },
    3: {
        "name": "Embedded Systems Lab",
        "lecturer": "Dr. Hany",
        "group": "Robotics Track",
        "room": "Specialized Hardware Lab",
        "slots": ("Wed Slot 2 (back-to-back)", "Wed Slot 5 (2-slot dead gap)"),
    },
}

# ---------------------------------------------------------------------------
# 2. Hard Rules: Pairs of qubit indices (a, b) that CANNOT pick the same option
# ---------------------------------------------------------------------------
MUST_DIFFER = [
    (0, 1),  # Operating Systems & Database Systems
    (0, 2),  # Operating Systems & Computer Networks Lab
    (2, 3),  # Computer Networks Lab & Embedded Systems Lab
]

#to map it to real world scenarios
RULE_REASONS = {
    (0, 1): "same_lecturer (Dr. Tarek teaches both)",
    (0, 2): "same_student_group (CS Year 3 attends both)",
    (2, 3): "specialized_lab_bottleneck (both need the only Hardware Lab)",
}

# ---------------------------------------------------------------------------
# 3. Soft Trade-Off (Stage 2): Courses that prefer Option 0
# ---------------------------------------------------------------------------
PREFER_SLOT_0 = [0, 3]

PREFERENCE_REASONS = {
    0: "no_extra_commute_day (avoids forcing students onto campus for 1 isolated lecture)",
    3: "small_student_dead_gaps (keeps lab adjacent to existing class instead of a 2-slot gap)",
}

# ---------------------------------------------------------------------------
# 4. Dynamic Qubit Counts 
# ---------------------------------------------------------------------------
N_DECISION = len(COURSES)                    # 4 decision qubits (0..3)
N_CHECKERS = len(MUST_DIFFER)                # 3 checker ancillas (4..6)
N_QUBITS = N_DECISION + N_CHECKERS           # 7 qubits total 

# ---------------------------------------------------------------------------
# 5. Level 1 Safe Fallback (3 courses, 2 rules -> 5 qubits)
# ---------------------------------------------------------------------------
FALLBACK_5Q = {
    "n_decision": 3,
    "must_differ": [(0, 1), (1, 2)],
    "prefer_0": [0],
    "n_qubits": 5,
}

# ---------------------------------------------------------------------------
# 6. Decode Plan (for human-readable output)
# ---------------------------------------------------------------------------

def decode_plan(plan, must_differ=MUST_DIFFER, prefer_0=PREFER_SLOT_0):
    """Turn a bitstring like '0110' into readable course assignments and rule status."""
    schedule = {
        COURSES[q]["name"]: COURSES[q]["slots"][int(bit)]
        for q, bit in enumerate(plan)
    }
    broken_rules = [
        RULE_REASONS.get(pair, f"clash_{pair[0]}_{pair[1]}")
        for pair in must_differ
        if plan[pair[0]] == plan[pair[1]]
    ]
    missed_prefs = [
        PREFERENCE_REASONS.get(q, f"prefer_0_q{q}")
        for q in prefer_0
        if plan[q] != "0"
    ]
    return {
        "plan": plan,
        "valid": len(broken_rules) == 0,
        "schedule": schedule,
        "broken_rules": broken_rules,
        "missed_preferences": missed_prefs,
    }

# ---------------------------------------------------------------------------
# 7. Classical Brute-Force Solver (for testing)
# ---------------------------------------------------------------------------
def classical_valid_plans(
    must_differ=MUST_DIFFER,
    prefer_0=PREFER_SLOT_0,
    n_decision=N_DECISION,
):
    """Brute-force classical solver returning valid plan bitstrings and checks evaluated."""
    valid = []
    checks_evaluated = 0
    for i in range(2**n_decision):
        plan = "".join(str((i >> q) & 1) for q in range(n_decision))
        checks_evaluated += 1
        if all(plan[a] != plan[b] for a, b in must_differ):
            if all(plan[q] == "0" for q in prefer_0):
                valid.append(plan)
    return valid, checks_evaluated
