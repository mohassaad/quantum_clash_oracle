"""
Single source of truth for the 4-course coupled bottleneck extracted by Branch & Bound.
All qubit counts (`N_DECISION`, `N_QUBITS`) are derived dynamically from the lists below
so changing any rule automatically updates the circuit size without hardcoding.
"""

# ---------------------------------------------------------------------------
# 1. Bottleneck Courses (Qubits 0 .. N_DECISION - 1)
#    0 = Option A (compact / preferred slot), 1 = Option B (alternative slot)
# ---------------------------------------------------------------------------

COURSES = [
    {
        "id": 0,
        "name": "Operating Systems",
        "lecturer": "Dr. Tarek Hassan",
        "group": "CS-Group-1",
        "room": "Hall 1",
        "slots": ("Sun Slot 2 (Hall 1, recorded)", "Mon Slot 3 (overflow room, no recording)"),
    },
    {
        "id": 1,
        "name": "Database Systems",
        "lecturer": "Dr. Tarek Hassan",
        "group": "CS-Group-2",
        "room": "Hall 2",
        "slots": ("Sun Slot 2", "Mon Slot 3"),
    },
    {
        "id": 2,
        "name": "Computer Networks Lab",
        "lecturer": "Dr. Benjamin Smith",
        "group": "CS-Group-1",
        "room": "Lab B2.104",
        "slots": ("Sun Slot 2", "Mon Slot 3"),
    },
    {
        "id": 3,
        "name": "Embedded Systems Lab",
        "lecturer": "Dr. Sarah Johnson",
        "group": "CS-Group-3",
        "room": "Lab B2.104",
        "slots": ("Sun Slot 2 (back-to-back after Sun Slot 1)", "Mon Slot 3 (1-slot gap after Mon Slot 1)"),
    },
]

# ---------------------------------------------------------------------------
# 2. Hard Rules: Pairs of qubit indices (a, b) that CANNOT pick the same option
# ---------------------------------------------------------------------------

# Hard clash rules: pairs (a, b) that cannot share the same time slot
MUST_DIFFER = [
    (0, 1),  # Shared lecturer: Dr. Tarek Hassan
    (0, 2),  # Shared student group: CS-Group-1
    (2, 3),  # Shared specialized lab: Lab B2.104
]

RULE_REASONS = {
    (0, 1): "shared_lecturer (Dr. Tarek Hassan teaches both OS and DB)",
    (0, 2): "shared_student_group (CS-Group-1 takes both OS and Networks Lab)",
    (2, 3): "shared_lab_room (Lab B2.104 is the only hardware lab for both courses)",
}


# ---------------------------------------------------------------------------
# 3. Soft Trade-Off (Stage 2): Courses that prefer Option 0
# ---------------------------------------------------------------------------
# Soft preferences (tie-breaker among Stage 1 valid plans): courses that prefer Slot 0 (Sun Slot 2)
PREFER_SLOT_0 = [0, 3]

PREFERENCE_REASONS = {
    0: "lecture_recording_room (keeps OS in Hall 1 on Sun Slot 2 instead of an unequipped overflow room)",
    3: "no_student_dead_gap (keeps EmbLab back-to-back after Sun Slot 1 instead of leaving a 1-slot gap after Mon Slot 1)",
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
    "must_differ": [(0, 1), (0, 2)],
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
    prefer_1=(),
):
    """Brute-force classical solver returning valid plan bitstrings and checks evaluated.
    prefer_1 (optional, empty by default): courses that must pick option 1."""
    valid = []
    checks_evaluated = 0
    for i in range(2**n_decision):
        plan = "".join(str((i >> q) & 1) for q in range(n_decision))
        checks_evaluated += 1
        if all(plan[a] != plan[b] for a, b in must_differ):
            if all(plan[q] == "0" for q in prefer_0) and all(plan[q] == "1" for q in prefer_1):
                valid.append(plan)
    return valid, checks_evaluated
