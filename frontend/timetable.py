"""
timetable.py  --  from courses + a plan bitstring to a weekly timetable
=======================================================================
Pure Python (no Streamlit), so it can be tested on its own.

  detect_rules(courses)            pairs that share a lecturer, student group or room
  place(courses, plan, options)    put every course in its (day, slot) for this plan
  find_clashes(entries)            entries in the same slot that share a resource
  fixed_conflicts(...)             candidate slots that collide with already-fixed classes
  render_html(...)                 the week grid (and a phone-friendly list) as HTML
"""
from html import escape

COLORS = ["#2557c7", "#c0461b", "#16855a", "#a8730a", "#7a3fb5", "#0f7f8c"]
RESOURCES = (("lecturer", "same lecturer"), ("group", "same student group"), ("room", "same room"))


def _norm(value):
    return str(value or "").strip().lower()


def course_short(course):
    """Short label: the given one, or the initials of the name."""
    short = str(course.get("short") or "").strip()
    return short or "".join(w[0] for w in str(course["name"]).split())[:6].upper()


def shared_resources(a, b):
    """Reasons two classes cannot run at the same time ([] if they share nothing)."""
    return [label for key, label in RESOURCES if _norm(a.get(key)) and _norm(a.get(key)) == _norm(b.get(key))]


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
    """Return timetable entries: the decided courses (from plan) plus any fixed classes."""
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


# ---------------------------------------------------------------------------
# HTML
# ---------------------------------------------------------------------------
_CSS = """
<style>
.tt{--line:%(line)s;--mute:%(mute)s;--bad:%(bad)s;--fixed:%(fixed)s;--bg:%(bg)s;font-family:inherit}
.tt .scroll{overflow-x:auto}
.tt table{border-collapse:separate;border-spacing:0;width:100%%;min-width:680px;table-layout:fixed}
.tt th{font-size:13px;font-weight:600;color:var(--mute);text-align:left;padding:8px;border-bottom:1px solid var(--line)}
.tt th.t{width:96px}
.tt td{vertical-align:top;padding:6px;border-bottom:1px solid var(--line);border-left:1px solid var(--line);height:92px}
.tt td.t{border-left:0;font-size:13px;color:var(--mute);white-space:nowrap}
.tt td.t b,.tt .slot .t b{display:block;font-size:14px;color:inherit}
.tt td.hot{background:color-mix(in srgb,var(--bad) 8%%,transparent)}
.tt .card{border-radius:6px;padding:6px 8px;margin-bottom:5px;font-size:13px;line-height:1.3;
  background:color-mix(in srgb,var(--c) 15%%,var(--bg));border-left:4px solid var(--c)}
.tt .card b{display:block;font-size:13.5px}
.tt .card i{font-style:normal;color:var(--mute)}
.tt .card.fx{--c:var(--fixed)}
.tt .card.dim{opacity:.35}
.tt .card.bad{outline:2px solid var(--bad);outline-offset:-1px}
.tt .why{font-size:12.5px;color:var(--bad);font-weight:600;margin-top:2px}
.tt .list{display:none}
.tt .day{font-size:17px;font-weight:700;margin:16px 0 4px}
.tt .slot{display:grid;grid-template-columns:76px minmax(0,1fr);gap:10px;padding:8px 0;border-top:1px solid var(--line)}
.tt .slot .t{font-size:13px;color:var(--mute)}
@media (max-width:640px){.tt .scroll{display:none}.tt .list{display:block}}
</style>
"""

_THEMES = {
    False: {"line": "#dfe3e8", "mute": "#5d6470", "bad": "#d1242f", "fixed": "#8a919c", "bg": "#ffffff"},
    True: {"line": "#2f3640", "mute": "#9aa3b0", "bad": "#ff6b6b", "fixed": "#79818d", "bg": "#0e1117"},
}


def _matches(entry, view):
    return view is None or _norm(entry.get(view[0])) == _norm(view[1])


def _card(idx, entry, entries, clashes, view):
    why = []
    for i, j, reasons in clashes:
        if idx in (i, j):
            other = entries[j if idx == i else i]
            why.append(f"Clash with {escape(other['short'])}: {escape(', '.join(reasons))}")
    classes = "card" + ("" if entry["decision"] else " fx") + (" bad" if why else "")
    if not _matches(entry, view):
        classes += " dim"
    style = f' style="--c:{entry["color"]}"' if entry["decision"] else ""
    details = " · ".join(escape(str(entry.get(k) or "")) for k in ("room", "lecturer", "group") if entry.get(k))
    return (f'<div class="{classes}"{style}><b>{escape(str(entry["name"]))}</b><i>{details}</i>'
            + "".join(f'<div class="why">{w}</div>' for w in why) + "</div>")


def render_html(entries, clashes, days, slots, view=None, dark=False, hide_other=True):
    """
    Week grid as an HTML string. view=(field, value) focuses on one group, lecturer
    or room; hide_other=True hides other classes, False only greys them out.
    """
    shown = [i for i, e in enumerate(entries) if not hide_other or _matches(e, view)]
    clash_cells = {(entries[i]["day"], entries[i]["slot"]) for i, j, _ in clashes
                   if i in shown or j in shown}

    def cell(day, slot):
        return "".join(_card(i, entries[i], entries, clashes, view) for i in shown
                       if (entries[i]["day"], entries[i]["slot"]) == (day, slot))

    head = '<tr><th class="t"></th>' + "".join(f"<th>{escape(d)}</th>" for d in days) + "</tr>"
    body = ""
    for n, (label, time) in enumerate(slots, start=1):
        body += f'<tr><td class="t"><b>{escape(label)}</b>{escape(time)}</td>'
        for d in days:
            hot = ' class="hot"' if (d, n) in clash_cells else ""
            body += f"<td{hot}>{cell(d, n)}</td>"
        body += "</tr>"

    listing = ""
    for d in days:
        rows = ""
        for n, (label, time) in enumerate(slots, start=1):
            content = cell(d, n)
            if content:
                rows += (f'<div class="slot"><div class="t"><b>{escape(label)}</b>{escape(time)}</div>'
                         f"<div>{content}</div></div>")
        if rows:
            listing += f'<div class="day">{escape(d)}</div>{rows}'

    return (_CSS % _THEMES[bool(dark)]
            + f'<div class="tt"><div class="scroll"><table><thead>{head}</thead><tbody>{body}</tbody>'
            + f'</table></div><div class="list">{listing or "Nothing scheduled for this view."}</div></div>')
