"use strict";

const outer = [["A", 1], ["B", 1], ["C", 2], ["D", null]];
const items = [[1, 10], [1, 20], [null, 99], [99, 8]];
const sqlEqual = (left, right) => left === null || right === null ? null : left === right;
const keys = [...new Set(outer.map((row) => row[1]))];
const matched = keys.flatMap((key) =>
  items.filter(([inner]) => sqlEqual(key, inner) === true).map(([, amount]) => [key, amount]));
const counts = keys.map((key) =>
  [key, new Set(matched.filter(([bound]) => Object.is(key, bound)).map(([, amount]) => amount)).size]);
const answers = outer.map(([id, key]) => [id, counts.find(([bound]) => Object.is(key, bound))[1]]);
const table = (name, columns, rows, tones = []) => ({name, columns, rows, tones});

const outerRows = table("Outer input", ["Row", "k"], outer, ["active", "active", "", "unknown"]);
const domainRows = table("Binding domain", ["k"], keys.map((key) => [key]), ["active", "", "unknown"]);
const groupRows = table("All counts", ["k", "n"], counts, ["active", "", "unknown"]);
const exampleSteps = {
  domain: [
    {
      title: "Four orders ask for counts",
      text: "Each order asks how many distinct amounts appear on items with the same key, k. Orders A and B ask about key 1.",
      label: "SQL input", note: "4 outer rows",
      tables: [outerRows, table("Inner input", ["k", "amount"], items, ["active", "active", "unknown", "quiet"])],
      link: ["Read the SQL example", "#background"],
    },
    {
      title: "Keep one of each key",
      text: "A binding is the value we pass to the inner query. It needs k, so A and B can share one binding. NULL gets its own.",
      label: "Project k, then deduplicate", note: "4 rows → 3 bindings",
      tables: [outerRows, domainRows],
      link: ["See how the domain is built", "#design"],
    },
    {
      title: "Apply the inner SQL predicate",
      text: "Ordinary SQL equality matches the two rows for key 1. The NULL item and the item with key 99 match no order.",
      label: "Only TRUE passes WHERE", note: "2 matched input rows",
      tables: [domainRows, table("After i.k = o.k", ["k", "amount"], matched, ["active", "active"])],
      link: ["Read the operator contracts", "#contracts"],
    },
    {
      title: "Complete the empty groups",
      text: "COUNT on empty input returns zero. Only key 1 has a group. Fill in the missing counts for key 2 and NULL.",
      label: "COUNT(DISTINCT amount) per binding", note: "3 answers",
      tables: [table("Real groups", ["k", "n"], [[1, 2]], ["active"]), groupRows],
      link: ["Read the empty-input contract", "#contracts"],
    },
    {
      title: "Return to the original rows",
      text: "A and B both receive 2. NULL-safe binding identity reconnects D to its zero. The SQL predicate inside the subquery still uses ordinary equality.",
      label: "Attach group results by binding identity", note: "4 output rows",
      tables: [groupRows, table("Final result", ["Row", "n"], answers, ["active", "active", "", "unknown"])],
      link: ["Find the reconnection in the code", "#review"],
    },
  ],
  membership: [
    {
      title: "A match decides IN",
      text: "For 1 IN (1, NULL), one comparison is TRUE. That is enough for IN to be TRUE. NOT IN is FALSE.",
      label: "Compare 1 with each candidate", note: "One match",
      tables: [table("Candidates", ["Value", "1 = value"], [[1, "TRUE"], [null, "UNKNOWN"]], ["active", "unknown"]),
        table("Result", ["IN", "NOT IN"], [["TRUE", "FALSE"]], ["active"])],
      link: ["See the IN query", "#membership-sql"],
    },
    {
      title: "A miss can be UNKNOWN",
      text: "For 2 IN (1, NULL), no comparison is TRUE. The NULL comparison prevents a definitive FALSE. Negating UNKNOWN still gives UNKNOWN.",
      label: "Compare 2 with each candidate", note: "No match and a NULL",
      tables: [table("Candidates", ["Value", "2 = value"], [[1, "FALSE"], [null, "UNKNOWN"]], ["quiet", "unknown"]),
        table("Result", ["IN", "NOT IN"], [["UNKNOWN", "UNKNOWN"]], ["unknown"])],
      link: ["See the IN query", "#membership-sql"],
    },
    {
      title: "An empty input has its own result",
      text: "With no candidates there is no match and no unknown comparison. IN is FALSE and NOT IN is TRUE, even when the probe is NULL.",
      label: "Compare NULL with an empty relation", note: "0 comparisons",
      tables: [table("Candidates", ["Value", "Comparison"], []), table("Result", ["IN", "NOT IN"], [["FALSE", "TRUE"]], ["active"])],
      link: ["See the IN query", "#membership-sql"],
    },
  ],
  demand: [
    {
      title: "Two outer rows reach CASE",
      text: "The WHEN clause asks for a scalar only when k = 2. The inner input shows the candidates for each key.",
      label: "CASE WHEN k = 2 THEN scalar END", note: "1 selected / 2 outer rows",
      tables: [table("Outer input", ["k", "WHEN"], [[1, "FALSE"], [2, "TRUE"]], ["quiet", "active"]),
        table("Inner input", ["k", "v"], [[1, 10], [1, 20], [2, 7]], ["quiet", "quiet", "active"])],
      link: ["Read the CASE query", "#execution"],
    },
    {
      title: "Only key 2 demands a scalar",
      text: "For key 2 the inner query returns just 7. Key 1 would fail the scalar cardinality check if requested. Its arm is skipped in this query.",
      label: "Which scalar runs?", note: "1 cardinality check",
      tables: [table("Scalar use", ["k", "Demand"], [[1, "Skipped"], [2, "Selected"]], ["quiet", "active"]),
        table("Selected input", ["k", "v"], [[2, 7]], ["active"])],
      link: ["Read about demand-aware execution", "#execution"],
    },
    {
      title: "Preserve both outer rows",
      text: "CASE yields NULL for the skipped arm and returns 7 for the selected arm. A rewrite that raised an error for the two unrequested rows of key 1 would change the query.",
      label: "Final result", note: "2 rows",
      tables: [table("Output", ["k", "v"], [[1, null], [2, 7]], ["unknown", "active"])],
      link: ["Trace the physical execution boundary", "#execution"],
    },
  ],
  order: [
    {
      title: "Each key has its own candidate rows",
      text: "The inner query sorts by amount, highest first, and takes one row. Each order key has its own pair of amounts.",
      label: "Candidates by binding", note: "2 bindings",
      tables: [table("Key 1", ["amount"], [[10], [20]]), table("Key 2", ["amount"], [[7], [12]])],
      link: ["Read the LIMIT query", "#order-sql"],
    },
    {
      title: "Rank inside the binding",
      text: "Sort each key’s rows separately, then number them. The first row for each key gets number 1.",
      label: "ROW_NUMBER per binding", note: "One winner per key",
      tables: [table("Key 1", ["amount", "row #"], [[20, 1], [10, 2]], ["active", "quiet"]),
        table("Key 2", ["amount", "row #"], [[12, 1], [7, 2]], ["active", "quiet"])],
      link: ["Read the LIMIT query", "#order-sql"],
    },
    {
      title: "Slice, then attach the winners",
      text: "LIMIT 1 applies to each binding. A single global limit would keep 20 and lose the result 12 for key 2.",
      label: "Apply each binding’s limit", note: "2 retained results",
      tables: [table("Result", ["k", "amount"], [[1, 20], [2, 12]], ["active", "active"])],
      link: ["See the LIMIT query and rewrite", "#order-sql"],
    },
  ],
};

function makeTable({name, columns, rows, tones}) {
  const grid = document.createElement("table");
  grid.className = "data-grid scene-motion";
  grid.createCaption().textContent = name;
  const headers = grid.createTHead().insertRow();
  for (const column of columns) {
    const header = document.createElement("th");
    header.scope = "col";
    header.textContent = column;
    headers.append(header);
  }
  const body = grid.createTBody();
  if (!rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = columns.length;
    cell.textContent = "No rows";
  }
  for (const [index, values] of rows.entries()) {
    const row = body.insertRow();
    row.style.setProperty("--row", index);
    if (tones[index]) row.dataset.tone = tones[index];
    for (const value of values) row.insertCell().textContent = value === null ? "NULL" : String(value);
  }
  return grid;
}

const panel = document.querySelector("[data-workbench]");
const find = (name) => panel.querySelector(`[data-${name}]`);
const tabs = [...panel.querySelectorAll('[role="tab"]')];
const stages = find("stages");
const scene = document.getElementById("scene");
const previous = find("prev");
const next = find("next");
const play = find("play");
let example = "domain";
let position = 0;
let timer = null;

function stop() {
  clearInterval(timer);
  timer = null;
  play.textContent = "Play";
}

function render() {
  const steps = exampleSteps[example];
  const step = steps[position];
  const count = `Step ${position + 1} of ${steps.length}`;
  find("stage-count").textContent = count;
  find("stage-title").textContent = step.title;
  find("stage-text").textContent = step.text;
  find("scene-label").textContent = step.label;
  find("scene-note").textContent = step.note;
  find("scene").replaceChildren(...step.tables.map(makeTable));
  const link = find("stage-source");
  link.textContent = step.link[0];
  link.href = step.link[1];
  previous.disabled = position === 0;
  next.disabled = position === steps.length - 1;
  [...stages.children].forEach((button, index) => {
    if (index === position) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  });
  find("announcement").textContent = `${count}. ${step.title}`;
}

function pick(tab, focus = false) {
  stop();
  example = tab.dataset.example;
  position = 0;
  for (const item of tabs) {
    item.setAttribute("aria-selected", String(item === tab));
    item.tabIndex = item === tab ? 0 : -1;
  }
  scene.setAttribute("aria-labelledby", tab.id);
  stages.replaceChildren(...exampleSteps[example].map((step, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = index + 1;
    button.setAttribute("aria-label", `Step ${index + 1}. ${step.title}`);
    button.addEventListener("click", () => {
      stop();
      position = index;
      render();
    });
    return button;
  }));
  render();
  if (focus) tab.focus();
}

tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => pick(tab));
  tab.addEventListener("keydown", (event) => {
    const offsets = {ArrowLeft: -1, ArrowRight: 1, Home: -index, End: tabs.length - index - 1};
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    pick(tabs[(index + offsets[event.key] + tabs.length) % tabs.length], true);
  });
});
previous.addEventListener("click", () => { stop(); position -= 1; render(); });
next.addEventListener("click", () => { stop(); position += 1; render(); });
find("reset").addEventListener("click", () => { stop(); position = 0; render(); });
play.addEventListener("click", () => {
  if (timer !== null) { stop(); return; }
  if (position === exampleSteps[example].length - 1) { position = 0; render(); }
  play.textContent = "Pause";
  timer = setInterval(() => {
    position += 1;
    render();
    if (position === exampleSteps[example].length - 1) stop();
  }, 5400);
});
document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
pick(tabs[0]);

for (const details of document.querySelectorAll("[data-svg]")) {
  details.querySelector("code").textContent = window.explainerAssets.svg[details.dataset.svg];
}
for (const code of document.querySelectorAll("[data-rust]")) {
  code.textContent = window.explainerAssets.rust[code.dataset.rust];
}

const routeText = {
  shared: "A and B share key 1. One count of 2 goes back to both orders.",
  empty: "C asks about key 2. No item matches, so its count is zero.",
  null: "D asks about NULL. Even the NULL item fails the equality test. D still gets its zero.",
  all: "Four orders ask about three keys. Every order gets its own answer.",
};

const map = document.querySelector(".binding-map");
const trace = document.querySelector(".trace");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
// Keep the diagram's standalone SVG typography separate from the page.
const drawing = map.attachShadow({mode: "open"});
drawing.innerHTML = '<style>svg {width:100%;height:auto;display:block}</style>' + window.explainerAssets.svg.bindings;
const lanes = drawing.querySelectorAll("[data-lane]");
trace.hidden = false;
for (const button of trace.querySelectorAll("button")) {
  button.addEventListener("click", () => {
    const selection = button.dataset.lane;
    for (const item of trace.querySelectorAll("button")) {
      item.setAttribute("aria-pressed", String(item === button));
    }
    document.querySelector(".trace-text").textContent = routeText[selection];
    for (const lane of lanes) {
      const selected = selection === "all" || lane.dataset.lane === selection;
      lane.style.opacity = selected ? 1 : 0.35;
      for (const animation of lane.getAnimations({subtree: true})) animation.cancel();
      if (!selected || motion.matches) continue;
      for (const path of lane.querySelectorAll("path")) {
        const length = path.getTotalLength();
        path.style.strokeDasharray = String(length);
        path.animate([{strokeDashoffset: length}, {strokeDashoffset: 0}], {
          duration: 620, delay: path.dataset.flow === "in" ? 0 : 810, fill: "backwards",
        });
      }
      lane.querySelector("[data-node]").animate(
        [{opacity: 1}, {opacity: .45}, {opacity: 1}], {duration: 370, delay: 530});
    }
  });
}


const chooser = document.querySelector(".switcher");
const guardSQL = document.querySelector('[data-query="2"] code');
const originalQuery = guardSQL.textContent;
const diagram = document.querySelector("#execution .chapter-figure");
const guardImage = diagram.querySelector("img");
const guardCaption = diagram.querySelector("figcaption");
const originalCaption = guardCaption.textContent;
const originalAlt = guardImage.alt;
const diagramPath = guardImage.src.slice(0, guardImage.src.lastIndexOf("/") + 1);
function selectGuard(selected) {
  for (const button of chooser.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(selected === button.dataset.guard));
  }
  guardSQL.textContent = originalQuery.replace("WHEN o.k = 2", "WHEN o.k = " + selected);
  chooser.dataset.error = String(selected === "1");
  const file = selected === "1" ? "demand-error" : "demand";
  guardImage.src = diagramPath + file + ".svg";
  guardImage.alt = selected === "1" ? "Key 1 requests a scalar with two candidates, so the query fails." : originalAlt;
  guardCaption.textContent = selected === "1"
    ? "Key 1 needs a single value. Seeing a second candidate stops the whole query."
    : originalCaption;
  diagram.querySelector("[data-svg]").dataset.svg = file;
  diagram.querySelector("code").textContent = window.explainerAssets.svg[file];
  const [svg, png] = diagram.querySelectorAll("a[download]");
  svg.href = guardImage.src;
  png.href = diagramPath + file + "@8x.png";
  chooser.querySelector("output").textContent = selected === "1"
    ? "Scalar subquery returned more than one row"
    : "Result   (1, NULL)   (2, 7)";
}
chooser.hidden = false;
chooser.addEventListener("click", event => {
  if (event.target.dataset.guard) selectGuard(event.target.dataset.guard);
});
selectGuard("2");

function revealExample() {
  const section = document.getElementById(location.hash.slice(1));
  if (section?.matches("details")) section.open = true;
}
window.addEventListener("hashchange", revealExample);
revealExample();
find("stage-source").addEventListener("click", event => {
  const target = document.querySelector(event.currentTarget.hash);
  if (target?.matches("details")) target.open = true;
  stop();
});

const sections = [...document.querySelectorAll("article section")];
const contents = document.querySelector(".toc");
let current;
function trackSection() {
  const active = sections.findLast(section => section.getBoundingClientRect().top < 155);
  if (current === active) return;
  current = active;
  contents.querySelector("[aria-current]")?.removeAttribute("aria-current");
  if (active) contents.querySelector('a[href="#' + active.id + '"]').setAttribute("aria-current", "location");
}
window.addEventListener("scroll", trackSection, {passive: true});
trackSection();

for (const block of document.querySelectorAll("pre.code, .svg-content pre")) {
  block.tabIndex = 0;
  const code = block.querySelector("code");
  const bar = document.createElement("div");
  bar.className = "source-bar";
  const label = document.createElement("span");
  label.textContent = block.matches(".sql") ? "SQL" : code.dataset.rust ? "Rust" :
    block.closest(".svg-content") ? "SVG" : "EXPLAIN";
  bar.append(label);
  const wrap = document.createElement("button");
  wrap.type = "button";
  wrap.textContent = "Wrap";
  function wrapCode(shouldWrap) {
    wrap.setAttribute("aria-pressed", String(shouldWrap));
    block.classList.toggle("wrap-code", shouldWrap);
  }
  wrapCode(matchMedia("(max-width: 660px)").matches && block.matches(".sql"));
  wrap.addEventListener("click", () => wrapCode(!block.classList.contains("wrap-code")));
  bar.append(wrap);
  block.before(bar);
  if (!navigator.clipboard) continue;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Copy";
  button.setAttribute("aria-label", "Copy " + label.textContent);
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = "Copied";
    } catch {
      getSelection().selectAllChildren(code);
      button.textContent = "Selected";
    }
    setTimeout(() => { button.textContent = "Copy"; }, 2000);
  });
  bar.append(button);
}
