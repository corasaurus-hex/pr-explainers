#!/usr/bin/env -S uv run --script
#
# /// script
# requires-python = ">=3.14"
# dependencies = ["playwright==1.64.0"]
# ///

"""Check the recorded examples or refresh them from the browser build."""

import argparse
import functools
import html
import json
import re
import textwrap
import threading
from collections import Counter
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

GUIDE = Path(__file__).resolve().parents[1]
PAGE = GUIDE.with_suffix(".html")
INITIAL = "initial_logical_plan"
TOP_DOWN = "logical_plan after top_down_decorrelation"
LATERAL = "logical_plan after decorrelate_lateral_join"
LOGICAL = "logical_plan"
PHYSICAL = "physical_plan"
PLANS = {
    1: [LOGICAL],
    5: [LOGICAL],
    7: [INITIAL, LOGICAL, PHYSICAL],
    9: [INITIAL, LATERAL, LOGICAL],
    11: [INITIAL, LATERAL, LOGICAL],
    14: [INITIAL, TOP_DOWN, LOGICAL, PHYSICAL],
    19: [INITIAL, TOP_DOWN, LOGICAL, PHYSICAL],
    28: [LOGICAL],
    39: [LOGICAL],
    40: [LOGICAL],
    42: [LOGICAL],
    44: [INITIAL, TOP_DOWN, LOGICAL, PHYSICAL],
    46: [LOGICAL],
}


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check_editor(page):
    page.locator(".run-first").click()
    rows = page.locator("#lab-results tbody")
    rows.wait_for()
    run = page.locator("#lab-run")
    top = run.bounding_box()["y"]
    run.tap()
    rows.wait_for()
    if abs(run.bounding_box()["y"] - top) > 1:
        raise ValueError("Running a query moved the editor")

    page.locator('[data-view="sql"]').click()
    facts = page.locator("#lab-results .sql-facts")
    output = page.locator("#lab-results .stage-output > pre").first
    steps = page.get_by_label("Logical plan stage")
    if (
        "LeftSemi" not in facts.inner_text()
        or "LEFT SEMI JOIN" not in output.inner_text()
        or "\n  ON s.id =" not in output.inner_text()
        or "EXISTS" in output.inner_text()
        or "EXISTS" not in page.locator(".default-sql pre").text_content()
    ):
        raise ValueError("Expected a semi join and the default spelling for comparison")
    steps.select_option(index=0)
    if "EXISTS" not in output.inner_text() or not page.url.endswith("#try-1-sql-1"):
        raise ValueError("Lost the original correlated SQL")
    page.locator('[data-view="logical"]').click()
    if "outer_ref(s.id)" not in output.inner_text():
        raise ValueError("Expected the same step in the logical plan")
    page.get_by_role("button", name="Next plan").click()
    if "LeftSemi Join" not in output.inner_text():
        raise ValueError("Expected the predicate rule to produce a semi join")
    page.locator('[data-view="sql"]').click()
    if "LEFT SEMI JOIN" not in output.inner_text() or not page.url.endswith(
        "#try-1-sql-2"
    ):
        raise ValueError("Generated SQL and logical plan steps disagree")
    if not re.search(r"^ +ON .*s\.id", output.inner_text(), flags=re.MULTILINE):
        raise ValueError("The comparison moved off screen after the derived table")
    for mode in ("off", "base", "on"):
        page.locator(f'[data-engine="{mode}"]').click()
        output.wait_for()
        spelling = "EXISTS" if mode == "base" else "LEFT SEMI JOIN"
        if steps.input_value() != "1" or spelling not in output.inner_text():
            raise ValueError(f"Lost the predicate rewrite when switching to {mode}")
    steps.select_option(index=steps.locator("option").count() - 1)
    page.locator('#lab-results a[href="#try-3-sql"]').click()
    page.locator('#lab-results a[href="#try-1-sql"]').wait_for()
    editor = page.locator("#lab-sql")
    if (
        "LEFT SEMI JOIN" not in editor.input_value()
        or "LeftSemi" not in facts.inner_text()
        or "LEFT SEMI JOIN" not in output.inner_text()
    ):
        raise ValueError("An explicit semi join should demonstrate the same rendering")
    page.locator('[data-view="rows"]').click()
    editor.fill("SELECT NULL AS n, '' AS blank, 'NULL' AS s, 9007199254740993 AS exact")
    for mode in ("base", "off", "on"):
        page.locator(f'[data-engine="{mode}"]').click()
        page.locator("#lab-results td i").wait_for(state="attached")
        cells = page.locator("#lab-results td").all_text_contents()
        if cells != ["NULL", "", "NULL", "9007199254740993"]:
            raise ValueError(f"Preview changed in {mode}: {cells}")

    page.locator("#lab-example").select_option("46")
    rows.wait_for()
    page.locator('[data-engine="base"]').click()
    page.locator('[data-view="logical"]').click()
    page.locator("#lab-results .lab-warning").wait_for()
    plans = page.locator("#lab-results pre").all_text_contents()
    if (
        len(plans) != 2
        or "outer_ref(s.id)" not in plans[0]
        or "caused by" not in plans[1]
    ):
        raise ValueError("Expected the plan and analyzer error to be separate")

    page.locator('[data-engine="on"]').click()
    output.wait_for()
    if page.locator("#lab-results .lab-warning").count():
        raise ValueError("The base analyzer error survived switching back to the PR")
    page.locator("#lab-example").select_option("19")
    page.locator('[data-view="sql"]').click()
    page.locator(".use-sql").wait_for()
    for index, rule, phrase in (
        (0, "initial_logical_plan", "LATERAL"),
        (1, "top_down_decorrelation", "SELECT DISTINCT"),
        (3, "replace_distinct_aggregate", "GROUP BY"),
    ):
        steps.select_option(index=index)
        note = page.locator(f'#lab-results [data-rule="{rule}"]')
        if not note.is_visible() or phrase not in output.inner_text():
            raise ValueError(f"Check the domain explanation for {rule}")
    steps.select_option(index=steps.locator("option").count() - 1)
    if not output.evaluate("el => el.scrollWidth > el.clientWidth"):
        raise ValueError("Long generated SQL lines should scroll on mobile")
    generated = output.text_content()
    page.locator(".use-sql").click()
    if generated.count("AS MATERIALIZED (\n") != 2 or editor.input_value() != generated:
        raise ValueError("Expected the formatted CTE in both the output and the editor")
    run.tap()
    rows.wait_for()
    if page.locator("#lab-results tbody tr").all_inner_texts() != [
        "Ada\tArt\t70",
        "Ada\tBio\t70",
        "Ben\tArt\t80",
    ]:
        raise ValueError("Generated SQL lost one of the tied grades")

    # Keep both definitions as emitted and change only the final SELECT.
    definitions, _ = generated.split("\nSELECT\n", 1)
    for cte, key, expected in (
        ("__cte_1", "c0", ["1", "1", "1", "2"]),
        ("__cte_2", "c4", ["1", "2"]),
    ):
        editor.fill(f"{definitions}\nSELECT {key} FROM {cte} ORDER BY {key}")
        run.tap()
        rows.wait_for()
        if rows.locator("td").all_text_contents() != expected:
            raise ValueError(f"The guide's reading of {cte} no longer matches its rows")
    page.locator('[data-view="sql"]').click()
    if page.locator("#lab-results [data-examples]").count():
        raise ValueError("An edited query still has the original example's explanation")

    value = "keep LEFT JOIN exams ON one line"
    editor.fill(f"SELECT '{value}' AS note")
    run.tap()
    page.locator(".use-sql").wait_for()
    if value not in output.text_content():
        raise ValueError("Formatting a join condition changed a quoted string")


def execute(page, queries):
    return page.evaluate(
        """async ({directory, queries}) => {
          const {draft} = await (await fetch(directory + '/engine/builds.json')).json();
          const worker = new Worker(directory + '/worker.js', {type: 'module'});
          const answers = [];
          for (const sql of queries) {
            answers.push(await new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(Error('Query timed out')), 30000);
              worker.onmessage = ({data}) => {
                if (data.phase) return;
                clearTimeout(timer);
                if (data.failed) reject(Error(data.failed));
                else resolve(data.result);
              };
              worker.onerror = event => reject(Error(event.message));
              worker.postMessage({name: 'draft', build: draft, topDown: true, sql});
            }));
          }
          worker.terminate();
          return answers;
        }""",
        {"directory": GUIDE.name, "queries": queries},
    )


def check_generated_queries(page, answers):
    steps = {}
    for i, answer in enumerate(answers, 1):
        for stage in answer["stages"]:
            if error := stage.get("sqlError") or stage.get("replanError"):
                raise ValueError(f"Example {i}, {stage['rule']} — {error}")
            steps.setdefault(stage["sql"], []).append((i, stage["rule"]))
            if portable := stage.get("portableSql"):
                steps.setdefault(portable, []).append(
                    (i, stage["rule"] + " (default SQL)")
                )

    for sql, actual in zip(steps, execute(page, list(steps)), strict=True):
        for i, rule in steps[sql]:
            original = answers[i - 1]
            for key in ("error", "columns", "types", "truncated"):
                if original.get(key) != actual.get(key):
                    raise ValueError(f"Example {i}, {rule} changed {key}\n{sql}")
            if Counter(map(tuple, original.get("rows", []))) != Counter(
                map(tuple, actual.get("rows", []))
            ):
                raise ValueError(f"Example {i}, {rule} changed the rows\n{sql}")
    count = sum(len(answer["stages"]) for answer in answers)
    print(f"Replayed {len(steps)} distinct queries from {count} plan steps")


def run(queries):
    # Exercise the same worker, bindings and compressed asset as the reader.
    handler = functools.partial(Quiet, directory=GUIDE.parent)
    with (
        ThreadingHTTPServer(("127.0.0.1", 0), handler) as server,
        sync_playwright() as p,
    ):
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 390, "height": 844}, has_touch=True)
        page.goto(f"http://127.0.0.1:{server.server_port}/{PAGE.name}")
        answers = execute(page, queries)
        check_generated_queries(page, answers)
        check_editor(page)
        browser.close()
        server.shutdown()
    return answers


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="refresh the recordings")
    args = parser.parse_args()
    revision = json.loads((GUIDE / "engine/builds.json").read_text())["draft"][
        "revision"
    ]
    sql = (GUIDE / "examples.sql").read_text()
    setup, *examples = re.split(r"^-- (?=\d+\. )", sql, flags=re.MULTILINE)
    setup = setup[setup.index("SET datafusion.") :].strip()
    titles, queries = zip(*(entry.strip().split("\n", 1) for entry in examples))
    answers = run(queries)
    recorded = []
    plans = {}
    selected = []
    for number, (title, query, answer) in enumerate(
        zip(titles, queries, answers, strict=True), 1
    ):
        error = answer.get("error")
        expected = (
            "Execution error: Scalar subquery returned more than one row"
            if number == 47
            else None
        )
        if error != expected or answer.get("truncated"):
            raise RuntimeError(f"{title} — {error or 'unexpected preview'}")
        cells = [
            " | ".join("NULL" if v is None else v for v in row)
            for row in answer.get("rows", [])
        ]
        recorded.append(title + "\n" + query + "\n\n" + (error or "\n".join(cells)))
        if number not in PLANS:
            continue
        selected.append(title)
        # EXPLAIN can report one rule several times. The examples discuss its first change.
        stages = {step["rule"]: step["plan"] for step in reversed(answer["stages"])}
        stages[LOGICAL] = answer["optimized"]
        stages[PHYSICAL] = answer["physical"]
        for stage in PLANS[number]:
            plans[number, stage] = stages[stage]
            selected.append(stage + "\n" + stages[stage])

    heading = f"""DataFusion draft {revision[:9]} · How a subquery becomes a join

DataFusion 57.0.0-dev · WebAssembly · one target partition
Revision {revision}

Each example starts with the same two tables. Cells are text. NULL means a SQL null.
The SQL file includes deliberate counterexamples and one expected scalar error.
Selected logical and physical plans follow the results. Generated names can vary."""
    report = (
        "\n\n".join([heading, setup, *recorded, "\nSELECTED PLANS", *selected]) + "\n"
    )

    def update(match):
        opening, number, stage, closing = match.groups()
        if stage == "filter":
            plan = textwrap.dedent(
                "\n".join(plans[int(number), TOP_DOWN].splitlines()[-5:])
            )
        else:
            plan = plans[int(number), stage]
        return opening + html.escape(plan, quote=False) + "\n" + closing

    page, count = re.subn(
        r'(<pre class="plan" data-run="(\d+)" data-stage="([^"]+)" tabindex="0"><code>).*?(</code></pre>)',
        update,
        PAGE.read_text(),
        flags=re.DOTALL,
    )
    if count != 7 or len(answers) != 47:
        raise ValueError("Check the set of examples and plan excerpts")
    for file, content in [(GUIDE / "runs.txt", report), (PAGE, page)]:
        if args.write:
            file.write_text(content)
        elif content != file.read_text():
            raise RuntimeError(f"Recording changed in {file.name}")
    print(
        f"{len(answers)} browser examples and {count} embedded plans checked at {revision[:9]}"
    )


if __name__ == "__main__":
    main()
