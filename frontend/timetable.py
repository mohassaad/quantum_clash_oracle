"""
timetable.py  --  from courses + a plan bitstring to a weekly timetable
=======================================================================
Pure Python, no web code, so it can be tested on its own.

  detect_rules(courses)            pairs that share a lecturer, student group or room
  place(courses, plan, options)    put every course in its (day, slot) for this plan
  place_sections(courses, choice, sections)   the same when every course has its own sections
  find_clashes(entries)            entries in the same slot that share a resource
  fixed_conflicts(...)             candidate slots that collide with already-fixed classes
"""
# Course colours: muted print inks, distinct from each other and from the accent green
COLORS = ["#3b5ba5", "#c0583a", "#b58a1b", "#85467a", "#5a6b8c", "#6f7d2c"]
RESOURCES = (("lecturer", "same lecturer"), ("group", "same student group"), ("room", "same room"))


def _norm(value):
    return str(value or "").strip().lower()


def course_short(course):
    """Short label: the given one, or the initials of the name."""
    short = str(course.get("short") or "").strip()
    return short or "".join(w[0] for w in str(course["name"]).split())[:6].upper()


def shared_resources(a, b):
    """Reasons two classes cannot run at the same time ([] if they share nothing)."""
    return [label for key, label in RESOURCES
            if _norm(a.get(key)) and _norm(a.get(key)) == _norm(b.get(key))]


def detect_rules(courses):
    """Hard rules (i, j) with reasons, from shared lecturers, groups and rooms."""
    rules = []
    for i in range(len(courses)):
        for j in range(i + 1, len(courses)):
            why = shared_resources(courses[i], courses[j])
            if why:
                rules.append({"pair": (i, j), "reasons": why})
    return rules


def place(courses, plan, options, fixed=()):
    """Timetable entries: the decided courses (from plan) followed by any fixed classes."""
    if len(plan) != len(courses):
        raise ValueError("plan length must equal the number of courses")
    entries = []
    for q, (course, bit) in enumerate(zip(courses, plan)):
        day, slot = options[int(bit)]
        entries.append({**course, "short": course_short(course), "day": day, "slot": slot,
                        "decision": True, "q": q, "color": COLORS[q % len(COLORS)]})
    for f in fixed:
        entries.append({**f, "short": f["name"], "decision": False, "q": None, "color": None})
    return entries


def place_sections(courses, choice, sections, fixed=()):
    """Timetable entries when each course has its own sections: choice[i] = course i's section index."""
    entries = []
    for q, (course, k) in enumerate(zip(courses, choice)):
        day, slot = sections[q][k]
        entries.append({**course, "short": course_short(course), "day": day, "slot": slot,
                        "decision": True, "q": q, "section": k, "color": COLORS[q % len(COLORS)]})
    for f in fixed:
        entries.append({**f, "short": f["name"], "decision": False, "q": None, "color": None})
    return entries


def find_clashes(entries):
    """List of (i, j, reasons) for entries in the same day and slot sharing a resource."""
    out = []
    for i in range(len(entries)):
        for j in range(i + 1, len(entries)):
            a, b = entries[i], entries[j]
            if (a["day"], a["slot"]) != (b["day"], b["slot"]):
                continue
            why = shared_resources(a, b)
            if why:
                out.append((i, j, why))
    return out


def fixed_conflicts(courses, options, fixed):
    """Candidate slots that collide with a fixed class. The oracle does not know about these."""
    out = []
    for q, course in enumerate(courses):
        for bit, (day, slot) in enumerate(options):
            for f in fixed:
                if (f["day"], f["slot"]) == (day, slot):
                    why = shared_resources(course, f)
                    if why:
                        out.append({"q": q, "bit": bit, "fixed": f["name"], "reasons": why})
    return out
