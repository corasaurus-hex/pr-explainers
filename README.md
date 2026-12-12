# PR Explainers

Interactive design walkthroughs for open-source pull requests.

[DataFusion top-down decorrelation](https://corasaurus-hex.github.io/pr-explainers/apache/datafusion/001_neumann_subquery_correlation.html)

Each explainer lives at `<upstream-org>/<upstream-repo>/<number>_<name>.html`. Its assets live in the sibling directory with the same name, minus the extension. GitHub Pages publishes the `main` branch from the repository root.

For a local preview, run `python3 -m http.server 8000` from the repository root and open the appropriate HTML path. The site uses static HTML, CSS, SVG, and JavaScript, with PNG exports for the diagrams.

## DataFusion sources

The walkthrough models the SQL examples in the browser. Its Rust excerpts come from [Apache DataFusion at the reviewed revision](https://github.com/corasaurus-hex/datafusion/tree/0d077eb96ef68201171621f2784996a5c4669c13). The [Apache license](apache/datafusion/001_neumann_subquery_correlation/datafusion-license.txt) and [notice](apache/datafusion/001_neumann_subquery_correlation/datafusion-notice.txt) accompany those excerpts.

Edit the SVG files directly. To regenerate the 8× PNG downloads and the embedded source listings, install uv and librsvg, then run the following from the repository root. The DataFusion checkout must contain the pinned commit.

```sh
uv run apache/datafusion/001_neumann_subquery_correlation/build.py ../datafusion
```
