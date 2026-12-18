# PR Explainers

Interactive design walkthroughs for open-source pull requests.

[How a subquery becomes a join](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html) starts with three students and four exams. [Move the filter](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#filter) before [working through the minimum query](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#rewrite). The [two recorded plans](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#evidence) show which rewrites the draft used.

[Why top-down decorrelation works](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/003_top_down_decorrelation.html) builds the proof from [a single filter](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/003_top_down_decorrelation.html#simple) to [arbitrarily nested joins](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/003_top_down_decorrelation.html#nesting). After the proof, [change which levels read each column](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/003_top_down_decorrelation.html#references) or [follow the mixed case](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/003_top_down_decorrelation.html#mixed) through seven steps.

[DataFusion top-down decorrelation](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html) · [What changed in the branch](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#breakdown)

Each explainer lives at `<upstream-org>/<upstream-repo>/<number>_<name>.html`. Its assets live in the sibling directory with the same name, minus the extension. GitHub Pages publishes the `main` branch from the repository root.

For a local preview, run `python3 -m http.server 8000 --bind 127.0.0.1` at the repository root. Open [the directory](http://127.0.0.1:8000/) and choose a guide. The plan viewer fetches JSON over HTTP.

## Check the theory explainer

With uv and librsvg’s `rsvg-convert` installed, run `uv run apache/datafusion/003_top_down_decorrelation/draw.py`. It writes the SVG diagrams, renders the PNGs at eight times the SVG dimensions and updates the source blocks in the article.

The four levels allow six possible references to outer columns. The check below tries all 64 combinations in Chromium. It traces each reference back to its definition and compares that path with the free variables shown on the page.

```sh
uvx --from playwright==1.64.0 playwright install chromium
uv run apache/datafusion/003_top_down_decorrelation/check.py
```

For each combination, the script uses the displayed free variables to build domains for 128 small inputs. It compares every result row and its multiplicity with direct nested evaluation. These 8,192 comparisons exercise the algebra in the article. The DataFusion playground has its own checks below.

## Run the examples in a browser

[Try the first query](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#try-1) or [inspect the tied grades](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#try-14). Choose any of the 47 examples, edit its SQL and run it again. Switching builds reruns the text in the editor.

- **PR base** runs [Apache DataFusion 5a5cc80d8](https://github.com/apache/datafusion/tree/5a5cc80d80bdf52047da8c3224df406440a90377), the upstream commit where the draft and main diverged.
- **PR - feature off** and **PR - feature on** run [the same draft revision](https://github.com/corasaurus-hex/datafusion/tree/2d65b85deb6a44779600d046fc88e52e52a0fc2b). Only `datafusion.optimizer.enable_top_down_decorrelation` changes.

Each build downloads on first use. Queries run in a Web Worker with an in-memory copy of the example tables. The editor accepts one read-only statement at a time. Edits stay in the tab. A link shares the starting example, build, optimizer setting, output view and selected step.

[The Rust wrapper](apache/datafusion/002_how_decorrelation_works/engine/engine.rs) observes the analyzer and optimizer rules that DataFusion uses for these in-memory tables. Each time the plan text changes, it gives the logical plan to DataFusion’s SQL writer, the unparser. It executes the final plan and displays up to 200 rows. On a phone, **Run query** keeps your place in the editor. Choose **View results** to move to the output.

**Where does the subquery go?** Start [before optimization](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#try-1-sql-1) and tap **→** once. The comparison inside `EXISTS` moves to [the join’s `ON` clause](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#try-1-sql-2). Switch to [the logical plan for the same step](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#try-1-logical-2) to see the `LeftSemi` operator. Step forward again to see which fields survive in [the final query](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#try-1-sql).

Both PR settings use the same Rust call for each step.

```rust
let statement = Unparser::default()
    .with_explicit_joins(true)
    .plan_to_sql(&plan)?;
```

The default writer and the PR base use subqueries for semi and anti joins. The explicit option preserves ordinary semi and anti joins in SQL. A mark join needs to return a value. A null-aware anti join needs SQL’s three-valued logic. Those plans can still use `EXISTS`, `IN` or `NOT IN` in the generated text.

**Where is the domain D?** In [example 19 with the feature on](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/002_how_decorrelation_works.html#try-19-sql), `__cte_1` holds the four candidates. The second common table expression, `__cte_2`, holds D. Its `GROUP BY` reduces four student IDs to two distinct values. Choose **Edit the generated SQL**, then **Run query**. Both of Ada’s tied grades and Ben’s grade should survive.

The wrapper checks the formatter’s output against DataFusion’s tokenizer and asks DataFusion to plan the displayed text. The editor and that check use the same parser. If the default parser rejects the syntax, the wrapper accepts DataFusion’s PostgreSQL parser output only when it contains an actual `AS MATERIALIZED` clause. Planning and execution stay in DataFusion. Only running the generated query lets you compare its rows.

## Reproducing the student examples

Run [the SQL file](apache/datafusion/002_how_decorrelation_works/examples.sql) in a fresh DataFusion session at [2d65b85de](https://github.com/corasaurus-hex/datafusion/tree/2d65b85deb6a44779600d046fc88e52e52a0fc2b). It enables top-down decorrelation and sets one target partition. The queries include deliberate counterexamples. The last query must report a scalar cardinality error.

Compare rows and duplicate counts with [the recorded results](apache/datafusion/002_how_decorrelation_works/runs.txt). To reproduce a plan, prefix its query with `EXPLAIN VERBOSE` after running the setup. The drawings show equivalent transformations. The recordings show the plan stages DataFusion emitted for this input.

To rebuild the playground, use a local DataFusion clone containing both commits in [the build manifest](apache/datafusion/002_how_decorrelation_works/engine/builds.json). Install the pinned Rust toolchain, Clang with WebAssembly support, `llvm-ar`, uv and the matching wasm-bindgen CLI. On macOS, set `AR_wasm32_unknown_unknown` to the path to `llvm-ar` if it is outside `PATH`.

```sh
engine=apache/datafusion/002_how_decorrelation_works/engine
rustup target add wasm32-unknown-unknown --toolchain 1.99.1
cargo install --locked wasm-bindgen-cli@0.2.118
RUSTUP_TOOLCHAIN=1.99.1 uv run "$engine/build.py" /path/to/datafusion
uvx --from playwright==1.64.0 playwright install chromium
uv run "$engine/record.py"
```

The last command runs all 47 examples in Chromium using the draft with top-down decorrelation enabled. It checks the recorded answers and seven plan excerpts, then replays every distinct SQL statement shown at any step, including the default unparser’s version wherever it differs. It compares column names, types, rows with duplicate counts and the expected cardinality error. It also switches builds in the editor and reads the two materialized results from example 19.

To refresh the recordings after changing a revision, run `record.py --write` and inspect the diff. Keep the links in the guide and SQL file pinned to that revision.

To change the plan drawings, edit [draw.py](apache/datafusion/002_how_decorrelation_works/draw.py). With uv and librsvg installed, regenerate the SVGs, 8× PNGs and embedded source from the repository root.

```sh
uv run apache/datafusion/002_how_decorrelation_works/draw.py
```

## How the DataFusion implementation guide is organized

The [guide](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html) has two entry points. A reader learning decorrelation needs a sequence. A maintainer assessing one change needs a way to look it up. [Diátaxis](https://diataxis.fr/) separates explanation, tutorials and reference along those lines.

**Give the reader a model before asking them to trace it.** The opening explains the problem, then how to read a query plan. Terms appear beside the operations that need them. The [background index](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#concepts) lets someone arriving halfway through recover a definition.

The [first query](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#first-query) starts with Ada, Ben and one order from Ada. [Compare the two questions](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#rewrite-switches) to see why “Did this customer order?” returns only Ada, while “Did anyone order?” returns both names. Each question shows the original `EXISTS` query and an equivalent semi join. Give Ada a second order and watch how many times her name appears.

The [fourteen variations](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#more-queries) use the same customers to explore other ways a query can depend on a surrounding row. That sequence applies the ideas of pre-training and learner-controlled pacing from [the Cambridge Handbook of Multimedia Learning](https://www.cambridge.org/core/books/abs/cambridge-handbook-of-multimedia-learning/principles-for-managing-essential-processing-in-multimedia-learning/A9E77D0172F905AC957689D1771E2888).

**Let readers change the computation.** Change the comparison for NULL, skip a join or select a different conditional branch. The same inputs now produce a visibly different answer. The reader can back up and isolate the cause. A [meta-study of algorithm visualization](https://faculty.cc.gatech.edu/~stasko/papers/jvlc02.pdf) found that what learners did with a visualization mattered more than what it displayed.

Try [the division by zero](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#comparison-demand). Change an empty input to `COUNT(*)`. The same filter still has no matches, yet the aggregate emits a row. Now the comparison needs its left side. Skipping the entire `CASE` arm is a separate decision.

The [ASOF walkthrough](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-boundary) starts with two requests for the same time. Change the value limit to see why the earlier observation still matters. Advance the request time to see when the scan can discard it. The [key and range examples](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-fallback) show when the optimizer still needs a binding domain. The [API notes](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-api) cover Rust callers, plan readers and SQL reconstruction.

Try the [two-sided interval](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-interval) next. Hold the time fixed and change the lower endpoint. Follow the [eligible prefix](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-index) to see when a partition can reuse a result and when it starts to index readings. The [memory example](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-memory) separates the shared input from the index, cursor and temporary sort positions.

For SQL binding, start with [an aggregate two levels away](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#inherited). Follow [two fields named mark](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#sql-output) into a derived query. Then check the [receiving session](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#wire-scope) and [plan reader limits](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#reader-limits).

**Connect an execution to its implementation.** The [count walkthrough](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#traversal) distinguishes the meaning of the SQL, a logical transformation and a measured physical plan. Each step names the code responsible. The sequence follows [arc42’s guidance on runtime scenarios](https://docs.arc42.org/section-6/). The [Rust compiler guide](https://rustc-dev-guide.rust-lang.org/overview.html) offers a useful example of explaining a large pipeline before its internals.

**Give each question a direct link.** The [change inventory](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#inventory) assigns each changed file to one operation and links related checks. The [verification index](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#verification) and [issue archive](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#archive) give readers other ways in. Chapter links, short sections, search and visible location follow [W3C guidance on cognitive accessibility](https://www.w3.org/TR/coga-usable/).

The final [change breakdown](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#breakdown) groups the diff by purpose and shows file counts, additions and deletions. The [per-file counts](apache/datafusion/001_neumann_subquery_correlation/changes.csv) use the same groups. Refresh the counts from the pinned Git comparison when updating the inventory. Leave the line counts blank for binary files.

Browser checks cover layout and controls. How well the explanations work for readers is a separate question.

## Finding a smaller change

The [code walkthrough](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#code-walkthrough) follows a refund query from the outer references in the SQL to the two semi joins in the recorded plan. Duplicate a customer, then a refund. Only the customer changes the number of result rows. The browser evaluates the two joins on the selected rows. The plan excerpts stay pinned to the original inputs.

The [module finder](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#find-code) covers all 261 paths in the comparison. Each explanation connects the change to a question from the papers and links the relevant source lines and proposed contributions. It includes tests, generated code and fixtures. Related benchmark inputs and results appear together.

The [contribution stack](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#contribution-stack) proposes 57 changes. Choose an outcome to see which ones it needs and which can proceed independently. Use the path link to share a goal with its prerequisites. The recorded runs cover the combined branch. The proposed intermediate builds have not been run separately.

## DataFusion sources

The current [guide](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html), its 53 plan comparisons, [worked SQL](apache/datafusion/001_neumann_subquery_correlation/worked-sql.json) and [source excerpts](https://github.com/corasaurus-hex/datafusion/tree/ae09b2e37b2f28d6530c88e3487b43143183e214) use `ae09b2e37`. The [comparison](https://github.com/corasaurus-hex/datafusion/compare/5a5cc80d80bdf52047da8c3224df406440a90377...ae09b2e37b2f28d6530c88e3487b43143183e214) starts at Apache `5a5cc80d8`. In the viewer, On and Off select two sessions on the same fork.

The [logical plan inventory](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#logical-nodes) shows the four new extensions, when each can appear and which existing nodes gained fields.

The [typed NULL example](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#typed-null) shows why two queries can return identical rows with different column types. Include the column types in the comparison to see which export fails. You can repeat the check with DataFusion’s `arrow_typeof`. The [checks for this revision](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#commit-checks) separate the two local builds from the jobs that ran on GitHub.

The browser displays recorded outcomes and models individual operations. The [SQL guide](https://github.com/corasaurus-hex/datafusion/blob/ae09b2e37b2f28d6530c88e3487b43143183e214/docs/source/user-guide/sql/top-down-decorrelation.md) describes the option and the limits of the implementation.

The [Apache license](apache/datafusion/001_neumann_subquery_correlation/datafusion-license.txt) and [notice](apache/datafusion/001_neumann_subquery_correlation/datafusion-notice.txt) accompany the excerpts.

Edit the SVG files directly. To regenerate the 8× PNG downloads and the embedded source listings, install uv and librsvg, then run the following from the repository root. The DataFusion checkout must contain the pinned commit.

```sh
uv run apache/datafusion/001_neumann_subquery_correlation/build.py ../datafusion
```

The [worked cases](apache/datafusion/001_neumann_subquery_correlation/examples.json) record the session settings, SQL and expected outcomes in four layouts. Run the statements independently with the option on. Case 6 must report a second scalar row during execution. The other 52 return rows. Cells use strings for values and JSON null for SQL NULL.

The [plan viewer](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#compare-runs) reads [plans.json](apache/datafusion/001_neumann_subquery_correlation/plans.json) when a reader opens a comparison. Case numbers start at 1 and follow the order in `examples.json`.

To refresh a case, run the original SQL and `EXPLAIN VERBOSE` separately with top-down decorrelation on and off at the recorded revision and layout. Keep the result or error and the named logical plan stages shown in the viewer. For case 53, keep the final physical plan too. The enabled plan should carry the eligibility bound through both stages.

The guide also contains 47 equivalent queries and 53 examples of incorrect rewrites. Run those statements with the option on in all four layouts. Compare duplicate counts as well as values. For case 25, the [extra input](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#no-bound) adds a second match. The scalar must reject it.

The [comparison cases](apache/datafusion/001_neumann_subquery_correlation/comparisons.json) contain all 64 settings for the division example. The expected value follows from the selected `CASE` arm, the rows the inner query returns, and the SQL comparison. Each case includes a recorded native result.

Across the four layouts, compare that expectation with native execution and with the SQL reconstructed from the original and optimized plans.

The page pairs each setting with the SQL, the outcome and the physical plan. Count the scans of `__datafusion_mark_input` in that plan. Membership uses two in this example. The ordered comparisons use three.

Use a separate session for each of the 44 [additional groups](apache/datafusion/001_neumann_subquery_correlation/worked-sql.json) and each reading of the group. Run its statements in order, including any table setup. The 86 statements record native execution with the option on and off. The SQL exports start with the option on and use the PostgreSQL parser to read materialized queries. Blank cells represent NULL in these text tables.

The [two independent counts](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#scalar-export) show why a join can need a row with no columns. The example follows one row through the exported SQL and includes the statement that lost both joins. The setting in that example controls how DataFusion executes uncorrelated scalar subqueries.

The [issue archive](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#archive) has a [CSV of results](apache/datafusion/001_neumann_subquery_correlation/issue-results.csv). Its 127 result queries each have six outcomes. Run them with the option on and off, first as written and then after converting the original and optimized plans back to SQL. The other three cases check plans and leave the result columns blank.

The [comparison timings](apache/datafusion/001_neumann_subquery_correlation/comparison-trials.csv) accompany [the cost of waiting for the first row](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#comparison-cost). Group rows by build, condition and source. Each row holds one process median in microseconds. Take the median of five processes for each column and divide by 1,000 to get milliseconds.

## Reading a stored input without columns

Try [the three readers](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#replay-memory) on the same three rows. One counts all rows, one needs the values and one can stop after the first row. The [memory experiment](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#replay-requests) shows the first request for replay memory and each retry. Change the operator, the partition count or the quota to switch between 80 recorded settings.

For each of 390a47433 and e6783f038, save [the Rust probe](apache/datafusion/001_neumann_subquery_correlation/replay_probe.rs) as `datafusion/core/examples/replay_probe.rs` in that checkout. Create the examples directory if needed. From the DataFusion root, run `cargo run --profile ci -p datafusion --example replay_probe`.

The [reservation CSV](apache/datafusion/001_neumann_subquery_correlation/replay-reservations.csv) lists attempts in bytes. Its last four columns describe the entire case and repeat for each attempt. A case that fits in memory has no attempt number. The quota is in KiB. Other builds and inputs can give different thresholds.

[Timing records for this change](apache/datafusion/001_neumann_subquery_correlation/replay-trials.csv) cover the same 20 input and condition pairs as the earlier comparison benchmark. Check the revision column to distinguish the two builds.

## Earlier measurements

The [interval measurements](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-benchmarks) pair [Q12 through Q19 plans](apache/datafusion/001_neumann_subquery_correlation/interval-plans.txt) with [separate release trials](apache/datafusion/001_neumann_subquery_correlation/interval-trials.csv). The plans come from the four-partition validation run at `f5733898a`.

The samples cover Q12, Q15 and Q17 at four target partitions and four growth patterns at one partition. Group by case and variant, then take the median of the ten measured trials. The domain uses Apache main at fe32da92b. The previous build uses 738644cec. The disabled, eager and frozen index variants are experimental builds of that earlier implementation. There is no session setting for them.

The [earlier ASOF measurements](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-history) include two SQL workloads with different outputs.

- The [five benchmark plans](apache/datafusion/001_neumann_subquery_correlation/asof-plans.txt) show Q12 through Q16 at four partitions on the earlier revision 5e3f09359. Those queries aggregate the matches. Each right-input count comes from the exact output metric of the second child of `AsOfJoinExec`.
- The [individual timing samples](apache/datafusion/001_neumann_subquery_correlation/asof-trials.csv) cover separate optimized SQL runs that collect every request. Trial zero is a warmup. Group the remaining trials by revision and input to compute medians. The guide includes the input formulas and explains the wider interval used for the two-bound measurements.

## Updating the guide

The diagram builder refreshes the illustrations and code excerpts. The SQL captures, revision links and inventory need their own updates.

Use `git diff --diff-algorithm=patience --numstat 5a5cc80d8 ae09b2e37` for the file counts at this snapshot. Check source ranges, inventory totals, case numbers and both directions of the plan switch against the data files. Keep measurements from other builds labeled with their own revisions.

### Keeping the module walkthrough current

When the branch pin changes, compare the module finder’s paths with `changes.csv`. Check each excerpt against the linked revision, including the older revision for deleted code. Update the symbol positions and the contribution links for moved definitions. The refund excerpts come from the initial logical plan and top-down stage of query 52 in `plans.json`.

The contribution selector reads the direct prerequisites from each proposal’s `data-needs` attribute. Keep each prerequisite earlier in the list. Recheck that every path to a goal includes each prerequisite once and compare the text-only fallback with the initial selection.
