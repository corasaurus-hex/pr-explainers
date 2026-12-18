#!/usr/bin/env -S uv run --script
#
# /// script
# requires-python = ">=3.14"
# dependencies = []
# ///

"""Render the two plan sequences and their 8× downloads with librsvg."""
from html import escape
from pathlib import Path
import subprocess
import re

OPERATIONS = {
    "Dependent join": "pair", "Pair the rows": "pair", "Inner join": "pair",
    "Filter exams": "test", "Filter pairs": "test", "Find minimum": "minimum",
    "Group by ID": "minimum", "Group by sid": "minimum",
}

HERE = Path(__file__).resolve().parent
COLORS = {
    "input": ("#ffffff", "#829aa4", "#152f42", "#3c5462"),
    "dep": ("#ffdfbd", "#b85824", "#6e2c0b", "#7e3b18"),
    "test": ("#d7f4de", "#368568", "#103f34", "#225844"),
    "ids": ("#dce7ff", "#4272af", "#1e457c", "#315587"),
    "join": ("#18394b", "#18394b", "#ffffff", "#d6edfa"),
}
LEFT, CENTER, RIGHT = 88, 176, 264
STEP, HEIGHT = 65, 47


def render(name, title, rows):
    height = len(rows) * STEP
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="352" height="{height}" '
        f'viewBox="0 0 352 {height}" role="img" aria-labelledby="title" '
        'font-family="Arial, Helvetica, sans-serif" text-anchor="middle">',
        f'  <title id="title">{escape(title)}</title>',
        f'  <rect width="352" height="{height}" fill="#f0f5f4" rx="8"/>',
    ]
    for level, (parent, left, right) in enumerate(rows):
        y = 9 + STEP * level
        cells = [(CENTER, left)] if right is None else [(LEFT, left), (RIGHT, right)]
        for x, cell in cells:
            if not cell:
                continue
            kind, heading, detail = cell
            fill, stroke, main, sub = COLORS[kind]
            width = 206 if x == CENTER else 160
            if parent:
                parts.append(f'  <path d="M{parent} {y-18} v9 H{x} v9" '
                             'stroke="#607e88" fill="none" stroke-width="1.8"/>')
            # The dotted reference shows a second use of L, away from the
            # ordinary child links that carry rows up the tree.
            if kind == "ids":
                parts.append(f'  <path d="M38 186 V{y-4}" fill="none" stroke="#4272af" '
                             'stroke-dasharray="3 3" stroke-width="2"/>')
                parts.append(f'  <path d="M33 {y-7} l5 7 5 -7" fill="#4272af"/>')
            parts.extend([
                f'  <g data-op="{OPERATIONS.get(heading, heading)}" transform="translate({x} {y})">',
                f'    <rect x="{-width // 2}" width="{width}" height="{HEIGHT}" rx="7" '
                f'fill="{fill}" stroke="{stroke}" stroke-width="1.4"/>',
                f'    <text y="19" font-size="15" font-weight="bold" fill="{main}">{escape(heading)}</text>',
                f'    <text y="37" font-size="14" fill="{sub}">{escape(detail)}</text>',
                '  </g>',
            ])
    path = HERE / f"{name}.svg"
    path.write_text("\n".join(parts) + "\n</svg>\n")
    subprocess.run(
        ["rsvg-convert", "--zoom=8", path, "--output", HERE / f"{name}@8x.png"],
        check=True,
    )


students = ("input", "Students", "3 rows · s.id")
exams = ("input", "Exams", "4 rows · e.sid")
c, r = CENTER, RIGHT
render("filter-1", "The exam filter inside the dependent join uses the current student’s ID.", [
    (None, ("dep", "Dependent join", "supply one student ID"), None),
    (c, students, ("test", "Filter exams", "e.sid = outer s.id")),
    (r, None, exams),
])
render("filter-2", "The filter sees both columns above the join. The exam scan is independent.", [
    (None, ("test", "Filter pairs", "e.sid = s.id"), None),
    (c, ("dep", "Pair the rows", "3 × 4 possible pairs"), None),
    (c, students, exams),
])
render("filter-3", "An inner join keeps the four student and exam pairs with matching IDs.", [
    (None, ("join", "Inner join", "on e.sid = s.id"), None),
    (c, students, exams),
])

keep = (None, ("test", "Keep matching grades", "grade = minimum"), None)
outer = ("input", "Exam rows · L", "IDs  1, 1, 1, 2")
rejoin = (c, ("join", "Join back to L", "on student ID"), None)
domain = ("ids", "IDs from L · D", "1, 2")
dep = ("dep", "Dependent join", "supply one ID")
low = ("test", "Find minimum", "one value")
group = ("test", "Group by ID", "minimum per ID")
test = ("test", "Filter exams", "e2.sid = d.id")
scan = ("input", "Exams", "4 rows · e2")

render("minimum-1", "Every joined exam row supplies its ID to the minimum query.", [
    keep, (c, ("dep", "Dependent join", "supply each row’s ID"), None),
    (c, outer, low), (r, None, ("test", "Filter exams", "e2.sid = s.id")), (r, None, scan),
])
render("minimum-2", "Distinct IDs from L drive the smaller dependent join. Its answer joins back to L.", [
    keep, rejoin, (c, outer, dep), (r, domain, low), (r, None, test), (r, None, scan),
])
render("minimum-3", "The dependent join moves below the minimum, which groups by ID.", [
    keep, rejoin, (c, outer, group), (r, None, dep), (r, domain, test), (r, None, scan),
])
render("minimum-4", "The ID filter moves above the pairing of the distinct IDs and exams.", [
    keep, rejoin, (c, outer, group), (r, None, ("test", "Filter pairs", "e2.sid = d.id")),
    (r, None, ("dep", "Pair the rows", "2 × 4 possible pairs")), (r, domain, scan),
])
render("minimum-5", "An inner join matches IDs and exams. Grouping and the join back preserve ties.", [
    keep, rejoin, (c, outer, group), (r, None, ("join", "Inner join", "on e2.sid = d.id")),
    (r, domain, scan),
])
render("minimum-6", "Here, grouping exams by student ID suffices. The separate ID list disappears.", [
    keep, rejoin, (c, outer, ("test", "Group by sid", "minimum per ID")), (r, None, scan),
])

# The source listing also supplies the inline diagrams when scripting is on.
page = HERE.with_suffix(".html")
def embed(match):
    path = HERE / match[1]
    return f'<pre data-source="{match[1]}" tabindex="0"><code>{escape(path.read_text(), quote=False)}</code></pre>'

page.write_text(re.sub(r'<pre data-source="([a-z]+-\d\.svg)".*?</pre>', embed, page.read_text(), flags=re.S))
