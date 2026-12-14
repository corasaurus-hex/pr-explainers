# PR Explainers

Interactive design walkthroughs for open-source pull requests.

[DataFusion top-down decorrelation](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html)

Each explainer lives at `<upstream-org>/<upstream-repo>/<number>_<name>.html`. Its assets live in the sibling directory with the same name, minus the extension. GitHub Pages publishes the `main` branch from the repository root.

For a local preview, run `python3 -m http.server 8000` from the repository root and open the appropriate HTML path. The site uses static HTML, CSS, SVG, and JavaScript, with PNG exports for the diagrams.

## How the DataFusion guide is organized

The [guide](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html) serves two different jobs. A reader learning decorrelation needs a sequence. A maintainer assessing one change needs a way to look it up. [Diátaxis](https://diataxis.fr/) separates explanation, tutorials and reference along those lines.

**Give the reader a model before asking them to trace it.** The opening explains the problem, then how to read a query plan. Terms appear beside the operations that need them. The [background index](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#concepts) lets someone arriving halfway through recover a definition.

The [first query](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#first-query) starts with Ada, Ben and one order from Ada. [Compare the two questions](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#rewrite-switches) to see why “Did this customer order?” returns only Ada, while “Did anyone order?” returns both names. Each question shows the original `EXISTS` query and an equivalent semi join. Give Ada a second order and watch how many times her name appears.

The [fourteen variations](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#more-queries) use the same customers to explore other ways a query can depend on a surrounding row. That sequence applies the ideas of pre-training and learner-controlled pacing from [the Cambridge Handbook of Multimedia Learning](https://www.cambridge.org/core/books/abs/cambridge-handbook-of-multimedia-learning/principles-for-managing-essential-processing-in-multimedia-learning/A9E77D0172F905AC957689D1771E2888).

**Let readers change the computation.** Change the comparison for NULL, skip a join or select a different conditional branch. The same inputs now produce a visibly different answer. The reader can back up and isolate the cause. A [meta-study of algorithm visualization](https://faculty.cc.gatech.edu/~stasko/papers/jvlc02.pdf) found that what learners did with a visualization mattered more than what it displayed.

The [ASOF walkthrough](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-boundary) starts with two requests for the same time. Change the value limit to see why the earlier observation still matters. Advance the request time to see when the scan can discard it. The [key and range examples](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-fallback) show when the optimizer still needs a binding domain. The [API notes](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-api) cover Rust callers, plan readers and SQL reconstruction.

Try the [two-sided interval](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-interval) next. Hold the time fixed and change the lower endpoint. Follow the [eligible prefix](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-index) to see when a partition can reuse a result and when it starts to index readings. The [memory example](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-memory) separates the shared input from the index, cursor and temporary sort positions.

To review SQL binding, start with [an aggregate two levels away](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#inherited). Follow [two fields named mark](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#sql-output) into a derived query. Then check the [receiving session](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#wire-scope) and [plan reader limits](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#reader-limits).

**Connect an execution to its implementation.** The [count walkthrough](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#traversal) distinguishes the meaning of the SQL, a logical transformation and a measured physical plan. Each step names the code responsible. This follows [arc42’s guidance on runtime scenarios](https://docs.arc42.org/section-6/). The [Rust compiler guide](https://rustc-dev-guide.rust-lang.org/overview.html) offers a useful example of explaining a large pipeline before its internals.

**Make each review question independently reachable.** The [change inventory](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#inventory) assigns each changed file to one operation and links related checks. The [verification index](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#verification) and [issue archive](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#archive) give readers other ways in. Chapter links, short sections, search and visible location follow [W3C guidance on cognitive accessibility](https://www.w3.org/TR/coga-usable/).

The final [change breakdown](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#breakdown) groups the diff by purpose and shows file counts, additions and deletions. The [per-file counts](apache/datafusion/001_neumann_subquery_correlation/changes.csv) use the same groups. Refresh the counts from the pinned Git comparison when updating the inventory. Leave the line counts blank for binary files.

These are design choices informed by the research. Browser checks verify layout and controls. Assessing how well readers understand this particular guide would require feedback from readers.

## DataFusion sources

The walkthrough models the SQL examples in the browser. Its Rust excerpts come from [Apache DataFusion at the reviewed revision](https://github.com/corasaurus-hex/datafusion/tree/f5733898abd6abf9ace0cbaeae5470699d3cd6e0). The [Apache license](apache/datafusion/001_neumann_subquery_correlation/datafusion-license.txt) and [notice](apache/datafusion/001_neumann_subquery_correlation/datafusion-notice.txt) accompany those excerpts.

Edit the SVG files directly. To regenerate the 8× PNG downloads and the embedded source listings, install uv and librsvg, then run the following from the repository root. The DataFusion checkout must contain the pinned commit.

```sh
uv run apache/datafusion/001_neumann_subquery_correlation/build.py ../datafusion
```

The [worked cases](apache/datafusion/001_neumann_subquery_correlation/examples.json) record the session settings, tested layouts, SQL and expected outcomes. Run statements independently. Each case specifies result rows, an expected planning error or an expected execution error. Non-NULL cells are represented as strings.

The [plan viewer](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#compare-runs) reads [plans.json](apache/datafusion/001_neumann_subquery_correlation/plans.json) when a reader opens a comparison. Case numbers start at 1 and follow the order in `examples.json`. To refresh a case, run the original SQL and `EXPLAIN VERBOSE` separately with top-down decorrelation on and off at the recorded revision and layout. Keep the result or error and the named logical plan stages shown in the viewer. For case 53, keep the final physical plan too. The enabled plan should carry the eligibility bound through both stages.

The working rewrites and counterexamples are separate SQL statements in the HTML. Run those with the option on across the four layouts. Compare duplicate counts as well as values, and check whether an error happens during planning or execution.

The [additional SQL captures](apache/datafusion/001_neumann_subquery_correlation/worked-sql.json) use a fresh session per group. Run the statements within a group in order, including its setup. The captures record native results and SQL generated from the original and optimized plans. Use the PostgreSQL parser setting when reading materialized queries. Blank result cells represent NULL. The disabled control runs the original query with top-down decorrelation off.

The [interval measurements](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-benchmarks) pair [Q12 through Q19 plans](apache/datafusion/001_neumann_subquery_correlation/interval-plans.txt) with [separate release trials](apache/datafusion/001_neumann_subquery_correlation/interval-trials.csv). The plans come from the four-partition validation run. The samples cover Q12, Q15 and Q17 at four target partitions and four growth patterns at one partition. Group by case and variant, then take the median of the ten measured trials. The domain uses Apache main at fe32da92b. The previous build uses 738644cec. The disabled, eager and frozen index variants are experimental builds of the reviewed implementation. There is no session setting for them.

The [earlier ASOF measurements](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html#asof-history) include two SQL workloads with different outputs.

- The [five benchmark plans](apache/datafusion/001_neumann_subquery_correlation/asof-plans.txt) show Q12 through Q16 at four partitions on the earlier revision 5e3f09359. Those queries aggregate the matches. Each right-input count comes from the exact output metric of the second child of `AsOfJoinExec`.
- The [individual timing samples](apache/datafusion/001_neumann_subquery_correlation/asof-trials.csv) cover separate optimized SQL runs that collect every request. Trial zero is a warmup. Group the remaining trials by revision and input to compute medians. The guide includes the input formulas and explains the wider interval used for the two-bound measurements.

The inventories describe the pinned revision. When updating them, compare the change inventory with the complete base-to-snapshot diff, check the source line links and distinguish newly executed checks from historical results. The diagram builder refreshes only the illustrations and excerpts.
