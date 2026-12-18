#!/usr/bin/env -S uv run --script
#
# /// script
# requires-python = ">=3.14"
# dependencies = ["playwright==1.64.0"]
# ///

"""Check the article's scope calculator and four-level derivation independently."""

import functools
import threading
from collections import Counter
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from itertools import product
from pathlib import Path
from random import Random

from playwright.sync_api import sync_playwright

ARTICLE = Path(__file__).resolve().parent.with_suffix(".html")
COLUMNS = "xyzw"
REFERENCES = [(level, col) for level in range(1, 4) for col in COLUMNS[:level]]


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def binding(row, columns):
    return tuple((c, row[c]) for c in columns)


def check_bags(free, reads, rng):
    # One table per expression, with a bag for each possible assignment to its direct reads.
    values = (None, 0, 1)
    tables = [
        {
            inputs: rng.choices(values, k=rng.randrange(5))
            for inputs in product(values, repeat=len(columns))
        }
        for columns in reads
    ]

    def extend(left, level):
        for row in left:
            args = tuple(row[c] for c in reads[level])
            for value in tables[level][args]:
                yield row | {COLUMNS[level]: value}

    # Direct evaluation retains each enclosing tuple, including its duplicates.
    direct = [{}]
    for level in range(4):
        direct = list(extend(direct, level))

    def rewrite(level, domain):
        left = list(extend(map(dict, domain), level))
        if level == 3:
            return left
        keys = free[level + 1]
        inner_domain = {binding(row, keys) for row in left}
        right = rewrite(level + 1, inner_domain)
        # Equality of binding tuples matches a missing value to its own copy.
        return [
            row | answer
            for row in left
            for answer in right
            if binding(row, keys) == binding(answer, keys)
        ]

    actual = rewrite(0, {()})
    assert Counter(binding(row, COLUMNS) for row in actual) == Counter(
        binding(row, COLUMNS) for row in direct
    ), (reads, free, tables)


def check_scope(page):
    rng = Random(4)
    for states in product((False, True), repeat=len(REFERENCES)):
        reads = [[] for _ in COLUMNS]
        expected = [set() for _ in COLUMNS]
        for (reader, col), active in zip(REFERENCES, states, strict=True):
            if active:
                reads[reader].append(col)
                # Count the boundaries crossed by each use, independently of the
                # article's recurrence from the inner query to its parent.
                for level in range(COLUMNS.index(col) + 1, reader + 1):
                    expected[level].add(col)
        free = page.evaluate(
            """states => {
          const controls = document.querySelectorAll('button[data-level]');
          for (const [i, button] of controls.entries()) {
            if ((button.getAttribute("aria-pressed") === "true") !== states[i]) button.click();
          }
          return Array.from(document.querySelectorAll('[data-free]'), cell =>
            cell.textContent === "None" ? [] : cell.textContent.split(", "));
        }""",
            states,
        )
        assert free == [sorted(names) for names in expected], (reads, free)
        for _ in range(128):
            check_bags(free, reads, rng)
    print("All 64 scope patterns and 8,192 finite bag comparisons passed.")


def check_trace(page):
    page.locator('[data-pattern="mixed"]').click()
    assert page.locator("[data-free]").all_text_contents() == [
        "None",
        "x",
        "x, y",
        "x, z",
    ]
    page.locator("#trace").evaluate("el => el.scrollIntoView()")
    start = page.evaluate("window.scrollY")
    for direction, indices in (("next", range(2, 8)), ("previous", range(6, 0, -1))):
        for index in indices:
            page.locator("#" + direction).click()
            assert (
                page.locator(".step:visible").get_attribute("id") == f"binding-{index}"
            )
            assert abs(page.evaluate("window.scrollY") - start) < 2
    page.locator("#stage").select_option("4")
    page.wait_for_url("**?reads=mixed#binding-5")
    page.reload()
    assert page.locator(".step:visible").get_attribute("id") == "binding-5"
    assert (
        page.locator('[data-pattern="mixed"]').get_attribute("aria-pressed") == "true"
    )
    assert (
        page.locator(".trace-controls").bounding_box()["y"]
        >= page.locator(".mast").bounding_box()["height"]
    )
    print("The mixed derivation steps and shared link passed.")


def main():
    handler = functools.partial(Quiet, directory=ARTICLE.parents[2])
    with (
        ThreadingHTTPServer(("127.0.0.1", 0), handler) as server,
        sync_playwright() as playwright,
    ):
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            browser = playwright.chromium.launch()
            page = browser.new_page(viewport={"width": 390, "height": 844})
            errors = []
            page.on("pageerror", lambda error: errors.append(error))
            page.goto(
                f"http://127.0.0.1:{server.server_port}/apache/datafusion/{ARTICLE.name}"
            )
            check_scope(page)
            check_trace(page)
            assert not errors, errors
            browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
