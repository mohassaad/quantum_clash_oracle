"""
sample_week.py  --  default data for the front end
==================================================
The four bottleneck courses and the preferences come from backend/rules.py.
Everything else here (the week grid, slot times and the "fixed" classes that a
classical solver would already have placed) is SAMPLE data for illustration.
"""
from backend.rules import COURSES, PREFER_SLOT_0

DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu"]

# (label, time) for slot numbers 1..5
SLOTS = [
    ("Slot 1", "8:15–9:45"),
    ("Slot 2", "10:00–11:30"),
    ("Slot 3", "11:45–1:15"),
    ("Slot 4", "1:45–3:15"),
    ("Slot 5", "3:45–5:15"),
]

# The two candidate slots each bottleneck course chooses between: bit 0 and bit 1.
DEFAULT_OPTIONS = [("Sun", 2), ("Mon", 3)]

_SHORT = {
    "Operating Systems": "OS",
    "Database Systems": "DB",
    "Computer Networks Lab": "NetLab",
    "Embedded Systems Lab": "EmbLab",
}

DEFAULT_COURSES = [
    {
        "name": c["name"],
        "short": _SHORT.get(c["name"], ""),
        "lecturer": c["lecturer"],
        "group": c["group"],
        "room": c["room"],
    }
    for c in COURSES
]

DEFAULT_PREFS = list(PREFER_SLOT_0)

# SAMPLE classes already placed by the classical solver (not part of the oracle).
FIXED_CLASSES = [
    {"name": "Digital Logic", "lecturer": "Dr. Mona Adel", "group": "CS-Group-3", "room": "Hall 3", "day": "Sun", "slot": 1},
    {"name": "Signals & Systems", "lecturer": "Dr. Mona Adel", "group": "CS-Group-3", "room": "Hall 3", "day": "Mon", "slot": 1},
    {"name": "Software Engineering", "lecturer": "Dr. Laila Fathy", "group": "CS-Group-2", "room": "Hall 2", "day": "Sun", "slot": 4},
    {"name": "Mathematics III", "lecturer": "Dr. Karim Nabil", "group": "CS-Group-1", "room": "Hall 1", "day": "Tue", "slot": 2},
    {"name": "Algorithms", "lecturer": "Dr. Karim Nabil", "group": "CS-Group-1", "room": "Hall 2", "day": "Wed", "slot": 3},
    {"name": "Computer Architecture Lab", "lecturer": "Dr. Benjamin Smith", "group": "CS-Group-2", "room": "Lab B2.104", "day": "Thu", "slot": 1},
    {"name": "Probability", "lecturer": "Dr. Laila Fathy", "group": "CS-Group-3", "room": "Hall 3", "day": "Tue", "slot": 4},
]
