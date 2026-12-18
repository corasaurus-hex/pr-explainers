#!/usr/bin/env -S uv run --script
#
# /// script
# requires-python = ">=3.14"
# dependencies = []
# ///

"""Render each diagram and keep the editable copy beside the illustration in sync."""

import re
import subprocess
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent
INK = "#142b3d"
MUTED = "#425b69"
GREEN = "#11604c"
MINT = "#e1f2e6"
WHITE = "#ffffff"
LINE = "#b4c9c4"
COLORS = {
    "x": (GREEN, "#d3efde"),
    "y": ("#85380f", "#fce5cf"),
    "z": ("#194e88", "#dceafc"),
    "w": ("#683881", "#f0e0fa"),
}


def box(x, y, width, height, fill=WHITE, stroke="none", radius=8, size=1.4):
    return (
        f'<rect x="{x}" y="{y}" width="{width}" height="{height}" rx="{radius}" '
        f'fill="{fill}" stroke="{stroke}" stroke-width="{size}"/>'
    )


def label(x, y, text, size=17, color=INK, weight=400, anchor="middle"):
    return (
        f'<text x="{x}" y="{y}" text-anchor="{anchor}" font-size="{size}" '
        f'font-weight="{weight}" fill="{color}">{escape(text)}</text>'
    )


def path(d, color=MUTED, size=2):
    return f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{size}" stroke-linecap="round" stroke-linejoin="round"/>'


def selection():
    yield label(94, 25, "Dependent", 18, weight=700)
    yield label(290, 25, "Ordinary", 18, weight=700)
    yield path("M192 8V220", LINE, 1)
    yield path("M42 166V116L87 69L133 116V166")
    yield path("M240 166V116L289 69L338 116V166")
    yield box(50, 39, 74, 34, WHITE, INK, 17)
    yield label(87, 62, "Apply", 17, weight=700)
    yield box(90, 99, 86, 34, GREEN, GREEN, 17)
    yield label(133, 122, "Filter p", 17, WHITE, 700)
    yield box(234, 39, 110, 34, GREEN, GREEN, 17)
    yield label(289, 62, "Join on p", 17, WHITE, 700)
    for x, name in ((42, "L"), (133, "T"), (240, "L"), (338, "T")):
        yield box(x - 22, 166, 44, 37, "#ecf0f4")
        yield label(x, 191, name, 19, INK, 700)


def decomposition():
    yield path("M42 246V92L109 57", INK, 2.5)
    yield path("M95 269H184V221", GREEN, 2.5)
    yield path("M184 170L223 128M309 170L267 128M245 94L222 57", INK, 2.5)
    yield box(72, 5, 208, 54, INK)
    yield label(176, 28, "Ordinary join", 18, WHITE, 700)
    yield label(176, 48, "Match K and test p", 16, WHITE)
    yield label(52, 146, "Every", 16, INK, 700, "start")
    yield label(52, 165, "copy", 16, INK, 700, "start")
    yield box(193, 92, 104, 38, WHITE, INK, 19)
    yield label(245, 118, "Apply", 18, INK, 700)
    yield box(119, 170, 130, 54, MINT, GREEN)
    yield label(184, 193, "D", 20, GREEN, 700)
    yield label(184, 213, "Distinct K tuples", 15, GREEN, 600)
    yield box(280, 170, 58, 54, "#e6edf3")
    yield label(309, 204, "R", 20, INK, 700)
    yield box(12, 245, 83, 47, "#e6edf3", INK)
    yield label(54, 276, "L", 20, INK, 700)


def association():
    yield label(94, 24, "Nested", 18, weight=700)
    yield label(290, 24, "Regrouped", 18, weight=700)
    yield path("M192 8V220", LINE, 1)
    for right in (False, True):
        top, branch = (298, 263) if right else (86, 121)
        outer, inner = (351, 232) if right else (33, 152)
        middle = 294 if right else 90
        yield path(f"M{outer} 169V129L{top} 71L{branch} 115")
        yield path(f"M{middle} 169L{branch} 139L{inner} 169")
        for x, y in ((top, 55), (branch, 124)):
            takes_r = (y == 55) == right
            yield box(
                x - 37,
                y - 17,
                74,
                34,
                GREEN if takes_r else WHITE,
                GREEN if takes_r else INK,
                17,
            )
            yield label(x, y + 6, "Apply", 17, WHITE if takes_r else INK, 700)
        for x, name in (
            (outer, "R" if right else "D"),
            (middle, "M"),
            (inner, "D" if right else "R"),
        ):
            yield box(x - 22, 169, 44, 37, MINT if name == "R" else "#ecf0f4")
            yield label(x, 194, name, 19, GREEN if name == "R" else INK, 700)


def pairs():
    yield '<defs><pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse"><rect width="7" height="7" fill="#fff0df"/><path d="M-2 2L2-2M0 7L7 0M5 9L9 5" stroke="#b6612a" stroke-width="1.2"/></pattern></defs>'
    for start, product in ((49, False), (249, True)):
        yield label(
            start + 48,
            22,
            "Cross product" if product else "Joint projection",
            18,
            weight=700,
        )
        for i in range(4):
            yield label(start + i * 33 + 14, 53, f"y{'₁₂₃₄'[i]}", 17, MUTED, 700)
            yield label(start - 22, 80 + i * 33, f"x{'₁₂₃₄'[i]}", 17, MUTED, 700)
            for j in range(4):
                fill = GREEN if i == j else "url(#hatch)" if product else WHITE
                yield box(
                    start + 33 * i,
                    60 + 33 * j,
                    29,
                    29,
                    fill,
                    "none" if i == j else LINE,
                    4,
                    1,
                )
        yield label(
            start + 48,
            216,
            "4 reachable + 12 extra" if product else "4 reachable pairs",
            16,
            INK,
            700,
        )


def skip():
    for i, title in enumerate(
        ("Q₀ defines x", "Q₁ defines y", "Q₂ defines z", "Q₃ reads x")
    ):
        x, y = 6 + i * 38, 4 + i * 50
        active = i in (0, 3)
        yield box(
            x,
            y,
            348 - x - 9 * i,
            227 - 57 * i,
            MINT if active else WHITE,
            GREEN if active else LINE,
            10,
            1.8,
        )
        yield label(
            x + 16,
            y + 31 if i != 3 else y + 35,
            title,
            19,
            GREEN if active else INK,
            700 if active else 400,
            "start",
        )
    yield path("M144 29H301V181H259M267 173L259 181L267 189", GREEN, 2.8)


def relation(name, fields, top):
    domain = name.startswith("D")
    yield box(5, top, 326, 46, MINT if domain else WHITE, GREEN if domain else LINE)
    yield label(43, top + 30, name, 20, GREEN if domain else INK, 700)
    for field in fields:
        left = 87 + "xyzw".index(field) * 61
        dark, light = COLORS[field]
        yield box(left, top + 6, 53, 34, light, dark, 6, 1.3)
        yield label(left + 26, top + 29, field, 21, dark, 700)


def transition(y, action):
    yield path(f"M43 {y - 12}v23m-6 -6l6 6l6 -6", GREEN, 2.5)
    yield label(86, y + 6, action, 17, INK, 600, "start")


def trace(*lines):
    # A field keeps its horizontal position even when a projection removes its neighbor.
    for i, line in enumerate(lines):
        y = (30 + i * 60) if len(lines) == 3 else (3 + i * 44)
        if i % 2:
            yield from transition(y + 23, line)
        else:
            yield from relation(*line, y)


def figures():
    yield (
        "filter",
        384,
        224,
        "Before the rewrite, Apply pairs L with a filter over T. After the rewrite, the ordinary join of L and T tests the same predicate p.",
        selection(),
    )
    yield (
        "split",
        352,
        302,
        "L feeds two paths. The left keeps every occurrence for the final join. The right takes distinct bindings D and uses Apply with R. The final join matches K and tests the original predicate p.",
        decomposition(),
    )
    yield (
        "associate",
        384,
        224,
        "In the nested tree the join with R has M on its left. In the regrouped tree that join has Apply(D, M) on its left.",
        association(),
    )
    yield (
        "pairs",
        400,
        228,
        "Two grids with four distinct x values and four distinct y values. Only the four diagonal pairs occur. The product adds the twelve hatched pairs off the diagonal.",
        pairs(),
    )
    yield (
        "skip",
        356,
        238,
        "Q₀ defines x. Q₁ defines y and Q₂ defines z. The only reference to x goes from Q₀ directly to Q₃, inside both Q₁ and Q₂.",
        skip(),
    )
    yield (
        "down-1",
        336,
        228,
        "X retains every occurrence of x. D₁ has distinct x values.",
        trace(("X", "x"), "Distinct x", ("D₁", "x")),
    )
    yield (
        "down-2",
        336,
        228,
        "Pair D₁ with Y for its x. P₁ keeps all pairs of x and y. D₂ contains distinct pairs.",
        trace(
            ("D₁", "x"), "Pair with Y[x]", ("P₁", "xy"), "Distinct (x, y)", ("D₂", "xy")
        ),
    )
    yield (
        "down-3",
        336,
        228,
        "Pair D₂ with Z for its y. P₂ keeps x, y and z. Project distinct x and z pairs for D₃. The y column stays in P₂.",
        trace(
            ("D₂", "xy"),
            "Pair with Z[y]",
            ("P₂", "xyz"),
            "Distinct (x, z)",
            ("D₃", "xz"),
        ),
    )
    yield (
        "turn",
        336,
        228,
        "Pair each x and z in D₃ with its result from W. T₃ has x, z and w. No y is needed.",
        trace(("D₃", "xz"), "Pair with W[x, z]", ("T₃", "xzw")),
    )
    yield (
        "up-3",
        336,
        228,
        "Join P₂ to T₃ on x and z. T₂ has all four attributes. Its y comes from P₂.",
        trace(
            ("P₂", "xyz"),
            "Join on x and z with",
            ("T₃", "xzw"),
            "One row per match",
            ("T₂", "xyzw"),
        ),
    )
    yield (
        "up-2",
        336,
        228,
        "Join P₁ to T₂ on x and y. T₁ restores the occurrences of each pair and keeps all four attributes.",
        trace(
            ("P₁", "xy"),
            "Join on x and y with",
            ("T₂", "xyzw"),
            "One row per match",
            ("T₁", "xyzw"),
        ),
    )
    yield (
        "up-1",
        336,
        228,
        "Join X to T₁ on x. The result has x, y, z and w with every outer occurrence restored.",
        trace(
            ("X", "x"),
            "Join on x with",
            ("T₁", "xyzw"),
            "One row per match",
            ("Result", "xyzw"),
        ),
    )


def main():
    article = ROOT.with_suffix(".html")
    content = article.read_text()
    for name, width, height, description, lines in figures():
        source = (
            "\n".join(
                (
                    f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" font-family="Arial, Helvetica, sans-serif" role="img">',
                    f"<title>{escape(description)}</title>",
                    box(0, 0, width, height, "#f5f8f5", radius=0),
                    *lines,
                    "</svg>",
                )
            )
            + "\n"
        )
        svg = ROOT / f"{name}.svg"
        png = ROOT / f"{name}@8x.png"
        svg.write_text(source)
        subprocess.run(["rsvg-convert", "--zoom", "8", "-o", png, svg], check=True)
        start, end = f"<!-- figure:{name} -->", f"<!-- /figure:{name} -->"
        markup = f'''{start}
        <img width="{width}" height="{height}" alt="{escape(description)}" src="{ROOT.name}/{svg.name}" loading="lazy">
        <details class="files">
          <summary>SVG source and downloads</summary>
          <p><a download href="{ROOT.name}/{svg.name}">Download SVG</a> · <a download href="{ROOT.name}/{png.name}">Download 8× PNG</a></p>
          <pre tabindex="0" role="region" aria-label="Source for {svg.name}"><code>{escape(source, quote=False)}</code></pre>
        </details>
        {end}'''
        content, matches = re.subn(
            f"{start}.*?{end}", lambda _, html=markup: html, content, flags=re.DOTALL
        )
        if matches != 1:
            raise ValueError(f"Expected a single illustration named {name}")
    article.write_text(content)


if __name__ == "__main__":
    main()
