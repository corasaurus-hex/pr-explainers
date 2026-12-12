"use strict";

const outer = [["A", 7], ["B", 7], ["C", 9], ["D", null]];
const items = [[7, 10], [7, 20], [7, 20], [7, 30], [null, 99], [99, 8]];
const sqlEqual = (left, right) => left === null || right === null ? null : left === right;
const keys = [...new Set(outer.map((row) => row[1]))];
const matched = keys.flatMap((key) =>
  items.filter(([inner]) => sqlEqual(key, inner) === true).map(([, amount]) => [key, amount]));
const counts = keys.map((key) => {
  const amounts = matched.filter(([bound]) => Object.is(key, bound)).map(([, amount]) => amount);
  return [key, new Set(amounts.filter(amount => amount !== null)).size];
});
const groups = counts.filter(([key]) => matched.some(([k]) => Object.is(k, key)));
const answers = outer.map(([id, key]) => [id, counts.find(([bound]) => Object.is(key, bound))[1]]);
const table = (name, columns, rows, tones = []) => ({name, columns, rows, tones});

const outerRows = table("Orders", ["id", "k"], outer, ["active", "active", "", "unknown"]);
const domainRows = table("Binding domain", ["k"], keys.map((key) => [key]), ["active", "", "unknown"]);
const groupRows = table("All counts", ["k", "n"], counts, ["active", "", "unknown"]);
function caseExample(key) {
  const inner = [[1, 10], [1, 20], [2, 7]];
  const keys = [1, 2];
  const selected = inner.filter(([k]) => k === key);
  const failed = selected.length > 1;
  const result = failed ? "Scalar subquery returned more than one row" : "Result   (1, NULL)   (2, 7)";
  const tones = keys.map(k => k === key ? "active" : "quiet");
  const steps = [
    {
      title: "Two outer rows reach CASE",
      text: `Only key ${key} satisfies WHEN. The other key does not request a scalar value.`,
      label: `CASE WHEN o.k = ${key} THEN … END`, note: "1 selected key",
      tables: [
        table("Outer input", ["k", "WHEN"], keys.map(k => [k, k === key ? "TRUE" : "FALSE"]), tones),
        table("Inner input", ["k", "v"], inner, inner.map(([k]) => k === key ? "active" : "quiet")),
      ],
    },
    {
      title: `Key ${key} requests a scalar`,
      text: failed ? "Key 1 matches both 10 and 20. Seeing a second row violates the scalar’s one-row limit."
        : "Key 2 matches only 7. Key 1 has two candidates, but its arm is skipped.",
      label: "Which scalar runs?", note: failed ? "2 matching rows" : "1 matching row",
      tables: [
        table("Scalar use", ["k", "Demand"], keys.map(k => [k, k === key ? "Selected" : "Skipped"]), tones),
        table("Selected input", ["k", "v"], selected, selected.map(() => "active")),
      ],
    },
    failed ? {
      title: "The query fails",
      text: "The error applies to the whole statement. There is no result table with an error in one cell.",
      label: "Cardinality error", note: "Query failed", error: result,
    } : {
      title: "Preserve both outer rows",
      text: "With no ELSE, CASE returns NULL for key 1. Key 2 gets the value from its single matching row.",
      label: "Final result", note: "2 rows",
      tables: [table("Output", ["k", "v"], keys.map(k => [k, k === key ? selected[0][1] : null]), ["unknown", "active"])],
    },
  ];
  return {steps, result, failed};
}

const exampleSteps = {
  domain: [
    {
      title: "Four orders ask for counts",
      text: "The orders table supplies a lookup key, k. Only rows from the items table contribute amounts to the count.",
      label: "SQL input", note: "4 orders · 6 items",
      tables: [outerRows, table("Items", ["k", "amount"], items, ["active", "active", "active", "active", "unknown", "quiet"])],
    },
    {
      title: "Keep one of each key",
      text: "Drop the ID for this step. A and B now look alike. Keep one 7, one 9 and one NULL. The original orders are saved.",
      label: "Keep one row per key", note: "4 rows → 3 bindings",
      tables: [outerRows, domainRows],
    },
    {
      title: "Keep just the matches",
      text: "Four items have key 7. No item has key 9. The item with a NULL key fails the equality test, even for order D.",
      label: "Only TRUE passes WHERE", note: "4 matching items",
      tables: [domainRows, table("Matched items", ["k", "amount"], matched, matched.map(() => "active"))],
    },
    {
      title: "Count distinct amounts",
      text: "Key 7 has four matches. The two 20s contribute one distinct amount. That leaves 10, 20 and 30, so the count is 3.",
      label: "COUNT(DISTINCT amount)", note: "1 populated group",
      tables: [table("Matched items", ["k", "amount"], matched, matched.map(() => "active")),
        table("Group count", ["k", "n"], groups, ["active"])],
    },
    {
      title: "Restore the missing keys",
      text: "A left join from the distinct keys restores key 9 and the NULL key. Both had empty input, so COUNT gives them zero.",
      label: "COUNT(DISTINCT amount) per binding", note: "3 answers",
      tables: [table("Group count", ["k", "n"], groups, ["active"]), groupRows],
    },
    {
      title: "Return to the original rows",
      text: "A and B each get the count for key 7. C gets zero for key 9. D gets zero because this join pairs the two NULL keys.",
      label: "Return the counts to Orders", note: "4 output rows",
      tables: [groupRows, table("Final result", ["id", "n"], answers, ["active", "active", "", "unknown"])],
    },
  ],
  membership: [
    {
      title: "A match decides IN",
      text: "For 1 IN (1, NULL), one comparison is TRUE. That is enough for IN to be TRUE. NOT IN is FALSE.",
      label: "Compare 1 with each candidate", note: "One match",
      tables: [table("Candidates", ["Value", "1 = value"], [[1, "TRUE"], [null, "UNKNOWN"]], ["active", "unknown"]),
        table("Result", ["IN", "NOT IN"], [["TRUE", "FALSE"]], ["active"])],
    },
    {
      title: "A miss can be UNKNOWN",
      text: "For 2 IN (1, NULL), no comparison is TRUE. The NULL comparison prevents a definitive FALSE. Negating UNKNOWN still gives UNKNOWN.",
      label: "Compare 2 with each candidate", note: "No match and a NULL",
      tables: [table("Candidates", ["Value", "2 = value"], [[1, "FALSE"], [null, "UNKNOWN"]], ["quiet", "unknown"]),
        table("Result", ["IN", "NOT IN"], [["UNKNOWN", "UNKNOWN"]], ["unknown"])],
    },
    {
      title: "An empty input has its own result",
      text: "With no candidates there is no match and no unknown comparison. IN is FALSE and NOT IN is TRUE, even when the probe is NULL.",
      label: "Compare NULL with no candidates", note: "0 comparisons",
      tables: [table("Candidates", ["Value", "Comparison"], []), table("Result", ["IN", "NOT IN"], [["FALSE", "TRUE"]], ["active"])],
    },
  ],
  demand: caseExample(2).steps,
  order: [
    {
      title: "Each key has its own candidate rows",
      text: "The inner query sorts by amount, highest first, and takes one row. Each order key has its own pair of amounts.",
      label: "Candidates by binding", note: "2 bindings",
      tables: [table("Key 1", ["amount"], [[10], [20]]), table("Key 2", ["amount"], [[7], [12]])],
    },
    {
      title: "Rank inside the binding",
      text: "Sort each key’s rows separately, then number them. The first row for each key gets number 1.",
      label: "ROW_NUMBER per binding", note: "One winner per key",
      tables: [table("Key 1", ["amount", "row #"], [[20, 1], [10, 2]], ["active", "quiet"]),
        table("Key 2", ["amount", "row #"], [[12, 1], [7, 2]], ["active", "quiet"])],
    },
    {
      title: "Slice, then attach the winners",
      text: "LIMIT 1 applies to each binding. A single global limit would keep 20 and lose the result 12 for key 2.",
      label: "Apply each binding’s limit", note: "2 retained results",
      tables: [table("Result", ["k", "amount"], [[1, 20], [2, 12]], ["active", "active"])],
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

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const field = (root, name) => root.querySelector("[data-" + name + "]");

function player(root, length, draw) {
  const prev = field(root, "prev");
  const next = field(root, "next");
  const play = field(root, "play");
  let index = 0;
  let timer;
  function stop() {
    clearInterval(timer);
    timer = undefined;
    play.textContent = "Play";
  }
  function render(at) {
    const previous = index;
    index = at;
    prev.disabled = index === 0;
    next.disabled = index === length - 1;
    if (next.disabled) stop();
    draw(index, previous);
  }
  function go(at) {
    stop();
    render(at);
  }
  prev.addEventListener("click", () => go(index - 1));
  next.addEventListener("click", () => go(index + 1));
  field(root, "reset").addEventListener("click", () => go(0));
  play.addEventListener("click", () => {
    if (timer !== undefined) return stop();
    if (index === length - 1) render(0);
    play.textContent = "Pause";
    timer = setInterval(() => render(index + 1), 5500);
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  root.hidden = false;
  return {go, refresh: () => go(index)};
}

function countOne(root) {
  const options = [...root.querySelectorAll("[data-id]")];
  const safe = field(root, "safe");
  const basket = root.querySelector(".basket");
  const tally = root.querySelector(".tally");
  const rows = items.map(([k, amount]) => {
    const row = document.createElement("div");
    row.className = "item-row";
    for (const value of [k, amount, ""]) {
      const cell = document.createElement("span");
      cell.textContent = value ?? "NULL";
      row.append(cell);
    }
    basket.append(row);
    return row;
  });
  const empty = document.createElement("p");
  empty.textContent = "No matching items";
  basket.append(empty);
  let id = "A";
  function draw(at, previous) {
    const key = outer.find(([order]) => order === id)[1];
    const comparisons = items.map(([k]) => safe.checked ? k === key : sqlEqual(k, key));
    const matches = items.map((_, i) => i).filter(i => comparisons[i] === true);
    const unique = [...new Set(matches.map(i => items[i][1]).filter(v => v !== null))];
    const advancing = at === previous + 1 && !reduced.matches;
    for (const button of options) button.setAttribute("aria-pressed", String(button.dataset.id === id));
    field(root, "order").textContent = "Order " + id + " · key " + (key ?? "NULL");
    field(root, "comparison").textContent = safe.checked ? "NULL-safe equality" : "Ordinary equality (=)";
    field(root, "col").textContent = ["Compare?", "Equal?", "Keep", "Distinct", "Counted"][at];
    empty.hidden = at < 2 || matches.length > 0;
    rows.forEach((row, i) => {
      for (const animation of row.getAnimations({subtree:true})) animation.cancel();
      const result = comparisons[i];
      const match = matches.indexOf(i);
      const group = unique.indexOf(items[i][1]);
      const first = matches.find(j => items[j][1] === items[i][1]);
      const duplicate = first !== i;
      const removed = (at >= 2 && match < 0) || (at >= 3 && duplicate);
      const position = at < 2 ? i : at === 2 ? match : group;
      const translate = n => "translateY(" + n * 100 + "%)";
      row.style.transform = translate(position);
      row.style.opacity = removed ? "0" : "1";
      row.setAttribute("aria-hidden", String(removed));
      row.dataset.status = at === 0 ? "" : result === true ? "yes" : result === null ? "unknown" : "no";
      row.lastChild.textContent = at === 0 ? "—" : result === null ? "UNKNOWN" : !result ? "FALSE" :
        at === 1 ? "TRUE" : at === 2 ? "Match" : at === 3 ? "Unique" : "+1";
      if (!advancing) return;
      const timing = {duration:540, easing:"ease-in-out", fill:"backwards"};
      if (at === 1) {
        row.lastChild.animate([{opacity:0},{opacity:1}], {...timing, delay:i*140});
      } else if (at === 2) {
        row.animate([{transform:translate(i),opacity:1}, result
          ? {transform:translate(match),opacity:1} : {transform:translate(i)+" translateX(45%)",opacity:0}], timing);
      } else if (at === 3 && match >= 0) {
        row.animate([{transform:translate(match),opacity:1},
          {transform:translate(group),opacity:duplicate ? 0 : 1}], {...timing, delay:duplicate ? 0 : 210});
      } else if (at === 4 && !removed) {
        row.lastChild.animate([{opacity:.1,transform:"scale(.6)"},{opacity:1,transform:"none"}],
          {...timing,delay:group*300});
      }
    });
    const matched = matches.length;
    const count = unique.length;
    const rule = safe.checked ? "Two NULLs now match." : "Even NULL compared with NULL is UNKNOWN.";
    const steps = [
      ["Read the order", "This order supplies the key. The six rows above are items. Only their amounts can contribute to the count."],
      ["Compare the keys", key === null ? rule + " Only TRUE passes the filter." :
        "Compare every item key with " + key + ". Only TRUE passes the filter."],
      ["Keep matching items", matched === 0 ? "The order is still here. None of the six items passed, so the count will have an empty input." :
        matched === 1 ? "Only the item with a NULL key matched. Its amount is 99." :
        "Four items passed. Both rows with amount 20 are still here."],
      ["Keep different amounts", matched !== count ? "The two 20s merge into one. The remaining amounts are " + unique.join(", ") + "." :
        count ? "There is one amount and no duplicate to remove." : "An empty input has no distinct amounts. We still owe the order a result."],
      ["Return one count", "Order " + id + " receives " + count + ". " +
        (count ? "Each remaining amount contributes one." : "COUNT returns zero when there are no values to count.")],
    ];
    field(root, "caption").textContent = (at + 1) + " / 5 · " + steps[at][0];
    field(root, "reason").textContent = steps[at][1];
    tally.textContent = ["6 items to check", matched + " true comparisons", matched + " matching " + (matched === 1 ? "item" : "items"),
      count + " distinct " + (count === 1 ? "amount" : "amounts"), "Order " + id + "  →  count " + count][at];
    for (const animation of tally.getAnimations()) animation.cancel();
    if (advancing && at === 4) tally.animate([{opacity:.25},{opacity:1}], {duration:350,delay:count*300,fill:"backwards"});
  }
  const controls = player(root, 5, draw);
  for (const button of options) button.addEventListener("click", () => {
    id = button.dataset.id;
    controls.go(0);
  });
  safe.addEventListener("change", controls.refresh);
  controls.go(0);
}
countOne(document.querySelector("[data-counter]"));

function mount(panel) {
  const key = panel.dataset.workbench;
  const find = name => field(panel, name);
  const stages = find("stages");
  const controls = player(panel, exampleSteps[key].length, index => {
    const steps = exampleSteps[key];
    const step = steps[index];
    const count = "Step " + (index + 1) + " of " + steps.length;
    find("stage-count").textContent = count;
    find("stage-title").textContent = step.title;
    find("stage-text").textContent = step.text;
    find("scene-label").textContent = step.label;
    find("scene-note").textContent = step.note;
    if (step.error) {
      const error = document.createElement("p");
      error.className = "query-error";
      error.textContent = step.error;
      find("scene").replaceChildren(error);
    } else {
      find("scene").replaceChildren(...step.tables.map(makeTable));
    }
    [...stages.children].forEach((button, i) => {
      button.setAttribute("aria-label", "Step " + (i + 1) + ". " + steps[i].title);
      if (i === index) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
    find("announcement").textContent = count + ". " + step.title + ". " + step.text;
  });
  exampleSteps[key].forEach((_, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = index + 1;
    button.addEventListener("click", () => controls.go(index));
    stages.append(button);
  });
  controls.refresh();
  return controls;
}
let demand;
for (const panel of document.querySelectorAll("[data-workbench]")) {
  const controls = mount(panel);
  if (panel.dataset.workbench === "demand") demand = controls;
}

for (const details of document.querySelectorAll("[data-svg]")) {
  details.querySelector("code").textContent = window.explainerAssets.svg[details.dataset.svg];
}
for (const code of document.querySelectorAll("[data-rust]")) {
  code.textContent = window.explainerAssets.rust[code.dataset.rust];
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
const condition = document.querySelector("[data-condition]");
function selectGuard(selected) {
  const current = caseExample(Number(selected));
  exampleSteps.demand = current.steps;
  condition.value = selected;
  demand.refresh();
  for (const button of chooser.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(selected === button.dataset.guard));
  }
  guardSQL.textContent = originalQuery.replace("WHEN o.k = 2", "WHEN o.k = " + selected);
  chooser.dataset.error = String(current.failed);
  const file = current.failed ? "demand-error" : "demand";
  guardImage.src = diagramPath + file + ".svg";
  guardImage.alt = current.failed ? "Key 1 requests a scalar with two candidates, so the query fails." : originalAlt;
  guardCaption.textContent = current.failed
    ? "Key 1 needs a single value. Seeing a second candidate stops the whole query."
    : originalCaption;
  diagram.querySelector("[data-svg]").dataset.svg = file;
  diagram.querySelector("code").textContent = window.explainerAssets.svg[file];
  const [svg, png] = diagram.querySelectorAll("a[download]");
  svg.href = guardImage.src;
  png.href = diagramPath + file + "@8x.png";
  chooser.querySelector("output").textContent = current.result;
}
condition.addEventListener("change", () => selectGuard(condition.value));
chooser.hidden = false;
chooser.addEventListener("click", event => {
  if (event.target.dataset.guard) selectGuard(event.target.dataset.guard);
});
selectGuard("2");

for (const finder of document.querySelectorAll(".finder")) {
  const input = finder.querySelector("input");
  const records = [...finder.querySelectorAll(".record")];
  const labels = records.map(record => record.textContent.toLowerCase());
  const output = finder.querySelector("output");
  finder.querySelector("label").hidden = false;
  function filter() {
    const query = input.value.trim().toLowerCase();
    let hits = 0;
    records.forEach((record, i) => {
      record.hidden = !labels[i].includes(query);
      if (!record.hidden) hits++;
    });
    output.textContent = hits ? hits + " of " + records.length + " entries" : "No entries found. Try a shorter term.";
  }
  input.addEventListener("input", filter);
  filter();
}

const jump = document.querySelector("#jump");
jump.parentElement.hidden = false;
jump.addEventListener("change", () => {
  location.hash = jump.value;
});
const sections = [...document.querySelectorAll("article section")];
const nav = document.querySelector(".toc nav");
let current;
function trackSection() {
  const active = sections.findLast(section => section.getBoundingClientRect().top < 150);
  if (current === active) return;
  current = active;
  nav.querySelector("[aria-current]")?.removeAttribute("aria-current");
  jump.value = active?.id ?? "top";
  if (!active) return;
  const link = nav.querySelector('a[href="#' + active.id + '"]');
  link.setAttribute("aria-current", "location");
  if (link.offsetTop < nav.scrollTop || link.offsetTop + link.offsetHeight > nav.scrollTop + nav.clientHeight) {
    nav.scrollTop = link.offsetTop - nav.clientHeight / 2;
  }
}
window.addEventListener("scroll", trackSection, {passive:true});
window.addEventListener("resize", trackSection);
trackSection();

for (const block of document.querySelectorAll("pre.code, .svg-content pre")) {
  block.tabIndex = 0;
  const code = block.querySelector("code");
  const bar = document.createElement("div");
  bar.className = "source-bar";
  const label = document.createElement("span");
  label.textContent = block.matches(".sql") ? "SQL" : code.dataset.rust ? "Rust" :
    block.closest(".svg-content") ? "SVG" : block.matches(".plan") ? "Plan sketch" :
    block.matches(".shell") ? "Shell" : "EXPLAIN";
  bar.append(label);
  const wrap = document.createElement("button");
  wrap.type = "button";
  wrap.textContent = "Wrap";
  function wrapCode(shouldWrap) {
    wrap.setAttribute("aria-pressed", String(shouldWrap));
    block.classList.toggle("wrap-code", shouldWrap);
  }
  wrapCode(matchMedia("(max-width: 660px)").matches && block.matches(".sql, .plan, .shell"));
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

const experiment = document.querySelector(".experiment");
const variation = experiment.querySelector("select");
const explanations = {
  correct: "All four answers agree. The item comparison uses ordinary equality. The two return joins identify NULL bindings as equal.",
  absent: "C and D have no populated group to attach. The last left join pads both counts with NULL. SQL required the count of an empty input, which is 0.",
  ordinary: "The plan computed a zero for the NULL key. D cannot retrieve it because NULL = NULL is UNKNOWN. The left join pads D with NULL instead.",
  safe: "D now matches the item whose amount is 99. That changes the original filter, so its count rises from 0 to 1.",
  global: "All four orders receive the count for the combined input. A and B look right by accident. C and D inherit amounts from key 7.",
};
function comparePlans() {
  const mode = variation.value;
  const flat = new Set(matched.map(([, value]) => value)).size;
  const perKey = keys.map(key => {
    const candidates = items.filter(([k]) => mode === "safe" ? k === key : sqlEqual(k, key) === true);
    const distinct = new Set(candidates.map(([, v]) => v).filter(v => v !== null));
    if (!candidates.length && mode === "absent") return [key, null];
    return [key, mode === "global" ? flat : distinct.size];
  });
  const body = experiment.querySelector("tbody");
  body.replaceChildren();
  outer.forEach(([id, key], index) => {
    const answer = perKey.find(([k]) => mode === "ordinary" ? sqlEqual(k, key) === true : key === k);
    const value = answer?.[1] ?? null;
    const expected = answers[index][1];
    const row = body.insertRow();
    for (const item of [id, key, expected, value]) row.insertCell().textContent = item ?? "NULL";
    if (expected !== value) {
      row.className = "mismatch";
      row.lastChild.append(" ≠");
    }
  });
  experiment.querySelector("p").textContent = explanations[mode];
}
experiment.hidden = false;
variation.addEventListener("change", comparePlans);
comparePlans();
