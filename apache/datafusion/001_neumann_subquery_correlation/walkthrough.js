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
  scalarExport: [
    {
      sql: "FROM (SELECT 1) AS __input_1",
      title: "Start with one row",
      text: "The outer SELECT needs one row. The SQL writer puts a 1 in it so the first join has a left side. Neither count reads that 1.",
      label: "FROM (SELECT 1)", note: "1 row",
      tables: [table("Left input", ["Literal"], [[1]], ["active"])],
    },
    {
      sql: "LEFT OUTER JOIN (\n  SELECT count(1) AS \"count(*)\"\n  FROM generate_series(1, 2) AS \"generate_series()\" (\"value\")\n) AS __scalar_sq_1 ON true",
      title: "Attach the first count",
      text: "The first series contains 1 and 2. Counting those rows gives one value, 2. The first left join adds it to the row.",
      label: "First join", note: "Still 1 row",
      tables: [table("After the first join", ["Literal", "First count"], [[1, 2]], ["active"])],
    },
    {
      sql: "LEFT OUTER JOIN (\n  SELECT count(1) AS \"count(*)\"\n  FROM generate_series(1, 4) AS \"generate_series()\" (\"value\")\n) AS __scalar_sq_2 ON true",
      title: "Attach the second count",
      text: "The second series contains 1, 2, 3 and 4. Its count is 4. This join adds a field to the same row.",
      label: "Second join", note: "Still 1 row",
      tables: [table("After both joins", ["Literal", "First count", "Second count"], [[1, 2, 4]], ["active"])],
    },
    {
      sql: "SELECT __scalar_sq_1.\"count(*)\" AS deux,\n       __scalar_sq_2.\"count(*)\" AS quatre",
      title: "Keep only the two counts",
      text: "The outer SELECT chooses the first count as deux and the second as quatre. No one asked for the literal, so it disappears.",
      label: "Final SELECT", note: "1 row · 2 fields",
      tables: [table("Query result", ["deux", "quatre"], [[2, 4]], ["active"])],
    },
  ],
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

function selectRewrite(group, id) {
  for (const item of document.querySelectorAll(`[data-rewrites="${group}"] [data-case]`)) {
    item.hidden = Number(item.dataset.case) !== id;
  }
}

function firstQuery(root, rewrite) {
  const linked = field(root, "linked");
  const second = field(root, "second");
  const predicate = field(root, "test");
  const condition = predicate.textContent;
  const questions = rewrite.querySelectorAll("[data-match-buyer]");
  const secondOrder = field(rewrite, "second-order");
  const join = field(rewrite, "join-condition");
  const equality = join.textContent;
  // Copying the SQL should omit the filter too, even when the reader selects the whole block.
  const filters = [field(root, "name-check"), field(rewrite, "buyer-filter")]
    .map(node => ({node, clause: [...node.childNodes]}));
  function update() {
    selectRewrite("first", (second.checked ? 35 : 33) + (linked.checked ? 0 : 1));
    const buyers = second.checked ? ["Ada", "Ada"] : ["Ada"];
    const names = [];
    for (const row of root.querySelectorAll("tbody tr")) {
      const name = row.cells[0].textContent;
      const hits = buyers.filter(buyer => !linked.checked || buyer === name);
      row.cells[1].textContent = hits.length;
      row.cells[2].textContent = hits.length ? "Yes" : "No";
      row.dataset.keep = String(hits.length > 0);
      if (hits.length) names.push(name);
    }
    field(root, "question").textContent = linked.checked ? "Did this customer order?" : "Did anyone order?";
    predicate.textContent = linked.checked ? condition : "SELECT 1 FROM orders";
    field(root, "returned").textContent = names.join(", ");
    field(root, "why").textContent = !linked.checked
      ? "Ada has placed an order. That makes the answer yes for Ben too."
      : second.checked ? "Two orders match Ada. EXISTS still makes just one decision for her customer row."
        : "Only Ada's name matches a buyer. Ben drops out.";
    field(root, "extra-order").textContent = second.checked ? ", ('Ada')" : "";
    for (const {node, clause} of filters) node.replaceChildren(...(linked.checked ? clause : []));
    for (const question of questions) {
      question.setAttribute("aria-pressed", String(question.dataset.matchBuyer === (linked.checked ? "yes" : "no")));
    }
    secondOrder.checked = second.checked;
    field(rewrite, "buyers").textContent = buyers.join(", ");
    field(rewrite, "names").textContent = names.join(", ");
    join.textContent = linked.checked ? equality : "ON TRUE";
    field(rewrite, "reason").textContent = !linked.checked
      ? "The orders table has at least one row, so both customers qualify. Ben gets a yes even though Ada placed every order."
      : second.checked
        ? "Both orders match Ada and neither matches Ben. The semi join keeps Ada once, just as EXISTS does."
        : "Ben has no order of his own. Both queries check the buyer’s name, so only Ada qualifies.";
  }
  linked.addEventListener("change", update);
  second.addEventListener("change", update);
  for (const question of questions) {
    question.addEventListener("click", () => {
      linked.checked = question.dataset.matchBuyer === "yes";
      update();
    });
  }
  secondOrder.addEventListener("change", () => {
    second.checked = secondOrder.checked;
    update();
  });
  root.querySelector(".first-options").hidden = false;
  field(rewrite, "question-controls").hidden = false;
  update();
}
firstQuery(field(document, "first"), field(document, "customer-rewrite"));

function queryGallery(root) {
  const examples = [...root.querySelectorAll(".worked-query")];
  const expand = field(root, "expand");
  function label() {
    expand.textContent = examples.every(example => example.open) ? "Close all" : "Open all " + examples.length;
  }
  expand.addEventListener("click", () => {
    const open = examples.some(example => !example.open);
    for (const example of examples) example.open = open;
  });
  for (const example of examples) example.addEventListener("toggle", label);
  expand.hidden = false;
  function reveal() {
    const example = examples.find(item => "#" + item.id === location.hash);
    if (example) example.open = true;
  }
  window.addEventListener("hashchange", reveal);
  reveal();
  label();
}
queryGallery(document.querySelector("#more-queries"));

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
    play.textContent = "Pause";
    timer = setInterval(() => render(index + 1), 5500);
    render(index === length - 1 ? 0 : index + 1);
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  root.hidden = false;
  return {go, refresh: () => go(index)};
}

function countOne(root) {
  const choices = root.querySelector(".choice");
  const answer = root.querySelector(".order-answer");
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
  basket.append(empty);
  let selection;
  function selectOrder(id, key) {
    const comparisons = items.map(([k]) => safe.checked ? k === key : sqlEqual(k, key));
    const matches = items.map((_, i) => i).filter(i => comparisons[i] === true);
    const amounts = matches.map(i => items[i][1]);
    const unique = [...new Set(amounts.filter(v => v !== null))];
    selection = {id, key, comparisons, matches, unique};
    for (const button of choices.children) button.setAttribute("aria-pressed", String(button.dataset.id === id));
    field(root, "order").textContent = "Order " + id + " · " + unique.length +
      (unique.length === 1 ? " distinct amount" : " distinct amounts");
    const values = field(root, "amounts");
    values.replaceChildren();
    if (!amounts.length) {
      const none = document.createElement("span");
      none.className = "no-match";
      none.textContent = "None";
      values.append(none);
    }
    for (const amount of amounts) {
      const value = document.createElement("span");
      value.textContent = amount ?? "NULL";
      values.append(value);
    }
    field(root, "explanation").textContent = {
      A: "Four items have key 7. The amount 20 counts only once.",
      B: "B shares key 7 with A. Both orders get their own count.",
      C: "C asks for key 9. No item has that key.",
      D: safe.checked ? "The two NULL keys now match. D gets the item worth 99."
        : "D has a NULL key. NULL = NULL is UNKNOWN, so no item passes.",
    }[id];
    field(root, "comparison").textContent = safe.checked ? "NULL-safe equality" : "Ordinary equality (=)";
    controls.refresh();
  }
  const animations = [];
  function draw(at, previous) {
    for (const animation of animations) animation.cancel();
    animations.length = 0;
    const {id, key, comparisons, matches, unique} = selection;
    const advancing = at === previous + 1 && !reduced.matches && typeof basket.animate === "function";
    field(root, "col").textContent = ["Equals " + (key ?? "NULL") + "?", "Keep", "Distinct", "Counted"][at];
    empty.textContent = "No matching items for order " + id;
    empty.hidden = at === 0 || matches.length > 0;
    rows.forEach((row, i) => {
      const result = comparisons[i];
      const match = matches.indexOf(i);
      const group = unique.indexOf(items[i][1]);
      const first = matches.find(j => items[j][1] === items[i][1]);
      const duplicate = first !== i;
      const removed = (at >= 1 && match < 0) || (at >= 2 && duplicate);
      const position = at === 0 || match < 0 ? i : at === 1 ? match : group;
      row.style.gridRow = position + 1;
      row.setAttribute("aria-hidden", String(removed));
      row.dataset.status = result === true ? "yes" : result === null ? "unknown" : "no";
      row.lastChild.textContent = result === null ? "UNKNOWN" : !result ? "FALSE" :
        at === 0 ? "TRUE" : at === 1 ? "Match" : duplicate ? "Repeat" : at === 2 ? "Unique" : "+1";
      if (!advancing) return;
      // Lay out the answer first. Motion only illustrates the change from the previous row positions.
      const timing = {duration:360, easing:"ease-in-out", fill:"backwards"};
      if (at === 1 && !result) {
        animations.push(row.animate({visibility:["visible","visible"], opacity:[1,0],
          transform:["none","translateX(45%)"]}, timing));
      } else if (at === 1 || (at === 2 && match >= 0)) {
        const distance = (at === 1 ? i : match) - position;
        if (distance) animations.push(row.animate({visibility:["visible","visible"],
          transform:["translateY(" + distance * 100 + "%)","none"], opacity:[1,removed ? 0 : 1]},
          {...timing, delay:removed ? 0 : 360}));
      } else if (at === 3 && !removed) {
        animations.push(row.lastChild.animate([{opacity:.1,transform:"scale(.6)"},{opacity:1,transform:"none"}],
          {...timing,delay:group*300}));
      }
    });
    const matched = matches.length;
    const count = unique.length;
    const steps = [
      ["Compare all six items", "Compare each item key with " + (key ?? "NULL") + " from order " + id + ". Only TRUE passes the filter."],
      ["Keep matching items", matched === 0 ? "All six items failed the filter. Order " + id + " stays, with no items to count." :
        matched === 1 ? "Only the item with a NULL key matched. Its amount is 99." :
        "Four items passed. Both rows with amount 20 are still here."],
      ["Keep different amounts", matched !== count ? "The two 20s merge into one. The remaining amounts are " + unique.join(", ") + "." :
        count ? "There is one amount and no duplicate to remove." : "An empty input has no distinct amounts. We still owe the order a result."],
      ["Return one count", "Order " + id + " receives " + count + ". " +
        (count ? "Each remaining amount contributes one." : "COUNT returns zero when there are no values to count.")],
    ];
    field(root, "caption").textContent = (at + 1) + " / " + steps.length + " · " + steps[at][0];
    field(root, "reason").textContent = steps[at][1];
    tally.textContent = [matched + (matched === 1 ? " match" : " matches") + " out of " + items.length + " items",
      matched + " matching " + (matched === 1 ? "item" : "items"),
      count + " distinct " + (count === 1 ? "amount" : "amounts"), "Order " + id + "  →  count " + count][at];
    if (advancing && at === 3) animations.push(tally.animate([{opacity:.25},{opacity:1}], {duration:350,delay:count*300,fill:"backwards"}));
  }
  const controls = player(root, 4, draw);
  for (const [id, key] of outer) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.id = id;
    button.textContent = id;
    const label = document.createElement("small");
    label.textContent = "key " + (key ?? "NULL");
    button.append(label);
    button.addEventListener("click", () => {
      selectOrder(id, key);
      answer.scrollIntoView({block:"nearest"});
    });
    choices.append(button);
  }
  safe.addEventListener("change", () => {
    selectOrder(selection.id, selection.key);
    answer.scrollIntoView({block:"nearest"});
  });
  selectOrder(...outer[0]);
}
countOne(document.querySelector("[data-counter]"));

function mount(panel) {
  const key = panel.dataset.workbench;
  const find = name => field(panel, name);
  const stages = find("stages");
  const sql = find("stage-sql");
  const controls = player(panel, exampleSteps[key].length, index => {
    const steps = exampleSteps[key];
    const step = steps[index];
    const count = "Step " + (index + 1) + " of " + steps.length;
    find("stage-count").textContent = count;
    find("stage-title").textContent = step.title;
    find("stage-text").textContent = step.text;
    find("scene-label").textContent = step.label;
    find("scene-note").textContent = step.note;
    if (sql) sql.textContent = step.sql;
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
  selectRewrite("guard", selected === "2" ? 2 : 6);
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
  label.textContent = block.matches(".sql") ? "SQL" : code.dataset.rust ? "Rust" : block.matches(".result") ? "Result" :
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
  wrapCode(Boolean(block.closest(".probe")) || matchMedia("(max-width: 660px)").matches && block.matches(".sql, .plan, .shell"));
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

function defaultStage(stages) {
  const names = Object.keys(stages);
  return names.findLast(name => !["initial_logical_plan", "logical_plan", "physical_plan"].includes(name))
    ?? names.at(-1) ?? "";
}

function compareResults(current, other) {
  if (current.failed !== other.failed) {
    return current.failed ? "This run failed. The other returned rows." : "This run returned rows. The other failed.";
  }
  const same = current.result === other.result;
  if (current.failed) return same ? "Same error in both runs." : "The errors differ.";
  return same ? "Same rows in both runs." : "The rows differ.";
}

function displayPlan(plan, current, other, samePlans) {
  plan.hidden = !current;
  plan.scrollTop = 0;
  plan.textContent = current ?? "";
  if (!current) return "Planning stopped before this run produced a plan.";
  if (!other) return "The other run produced no plan.";
  if (samePlans) return "The plans match at every stage recorded.";
  if (current === other) return "The plans match here but differ at another stage.";

  const lines = current.split("\n");
  const reference = other.split("\n");
  const index = lines.findIndex((line, i) => line !== reference[i]);
  if (index < 0) return "This plan ends before the other one.";
  const highlight = document.createElement("mark");
  highlight.textContent = lines[index];
  const before = index ? lines.slice(0, index).join("\n") + "\n" : "";
  const after = index + 1 < lines.length ? "\n" + lines.slice(index + 1).join("\n") : "";
  plan.replaceChildren(before, highlight, after);
  return `The first difference is on line ${index + 1}.`;
}

// The archive is optional. The walkthrough and both sets of rows work offline.
let recordedPlans;
for (const viewer of document.querySelectorAll(".plan-view")) {
  viewer.addEventListener("toggle", async () => {
    if (!viewer.open || viewer.querySelector(".plan-controls")) return;
    const target = viewer.querySelector(".plan-readout");
    const link = target.querySelector("a");
    const index = viewer.closest("[data-case]").dataset.case;
    recordedPlans ??= fetch(link.href).then(response => {
      if (!response.ok) throw new Error(response.status);
      return response.json();
    });
    link.textContent = "Loading the recorded plans…";
    let record;
    try {
      record = (await recordedPlans).cases[index];
    } catch {
      recordedPlans = undefined;
      link.textContent = "The viewer couldn’t load. Open the plan archive for query " + index;
      return;
    }
    if (!viewer.open || !link.isConnected) return;
    target.innerHTML = `
      <p>Compare two recorded runs of this query at <code>ae09b2e37</code>.</p>
      <div class="plan-controls">
        <div>
          Top-down decorrelation
          <div class="choice" role="group" aria-label="Top-down decorrelation">
            <button type="button" data-mode="on">On</button>
            <button type="button" data-mode="off">Off</button>
          </div>
        </div>
        <label>Plan stage<select></select></label>
      </div>
      <p class="plan-comparison" role="status" aria-atomic="true"><strong></strong> <span></span></p>
      <p class="plan-rule"></p>
      <pre class="plan-body" tabindex="0" aria-label="Recorded plan"></pre>
      <strong class="plan-result"></strong>
      <pre class="result-rows" tabindex="0"></pre>
      <a href="#compare-runs">How to read these plans</a>`;
    const select = target.querySelector("select");
    const buttons = target.querySelectorAll("[data-mode]");
    const plan = target.querySelector(".plan-body");
    const rule = target.querySelector(".plan-rule");
    const result = target.querySelector(".result-rows");
    const comparison = target.querySelector(".plan-comparison");
    const samePlans = Object.keys(record.on.stages).length === Object.keys(record.off.stages).length &&
      Object.entries(record.on.stages).every(([name, text]) => record.off.stages[name] === text);
    const selected = {on: defaultStage(record.on.stages), off: defaultStage(record.off.stages)};
    const labels = {
      initial_logical_plan: "Initial plan",
      type_coercion: "After type adjustments",
      resolve_grouping_function: "After resolving GROUPING",
      top_down_decorrelation: "After top-down decorrelation",
      rewrite_set_comparison: "After rewriting ANY and ALL",
      decorrelate_predicate_subquery: "After the predicate rule",
      decorrelate_lateral_join: "After the lateral rule",
      scalar_subquery_to_join: "After the scalar rule",
      logical_plan: "Final logical plan",
      physical_plan: "Physical plan",
    };
    let mode;
    function renderStage() {
      const other = mode === "on" ? "off" : "on";
      const stage = selected[mode];
      const text = record[mode].stages[stage];
      const reference = record[other].stages[selected[other]];
      rule.textContent = stage || "No logical plan returned";
      let note = displayPlan(plan, text, reference, samePlans);
      if (text && reference && stage !== selected[other]) {
        const otherStage = labels[selected[other]] || "Analyzer error";
        note += ` Comparing with ${other === "on" ? "On" : "Off"} · ${otherStage}.`;
      }
      comparison.querySelector("span").textContent = note;
    }
    select.addEventListener("change", () => {
      const other = mode === "on" ? "off" : "on";
      selected[mode] = select.value;
      // Some rules run in only one configuration. Keep the other run's own stage in that case.
      if (Object.hasOwn(record[other].stages, select.value)) selected[other] = select.value;
      renderStage();
    });
    function show(next) {
      if (next === mode) return;
      mode = next;
      const {stages, result: outcome, failed} = record[mode];
      const other = mode === "on" ? record.off : record.on;
      const label = mode === "on" ? "On" : "Off";
      const names = Object.keys(stages);
      for (const button of buttons) {
        button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
      }
      select.replaceChildren(...names.map(name => new Option(labels[name] || "Analyzer error", name)));
      select.disabled = !names.length;
      if (!names.length) select.add(new Option("Planning stopped", ""));
      select.value = selected[mode];
      comparison.querySelector("strong").textContent = `${label} · ${compareResults(record[mode], other)}`;
      target.querySelector(".plan-result").textContent = `${failed ? "Error" : "Result"} with top-down decorrelation ${mode}`;
      renderStage();
      result.textContent = outcome;
      result.dataset.failed = String(failed);
    }
    for (const button of buttons) button.addEventListener("click", () => show(button.dataset.mode));
    show("on");
  });
}

const asofSearch = document.querySelector(".asof-search");
const grouping = asofSearch.querySelector(".choice");
grouping.hidden = false;
for (const button of grouping.querySelectorAll("button")) {
  button.addEventListener("click", () => {
    const sharedTime = button.dataset.group === "time";
    for (const option of grouping.querySelectorAll("button")) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    field(asofSearch, "times").textContent = sharedTime ? "7, 9" : "7";
    const winner = field(asofSearch, "winner");
    winner.textContent = sharedTime ? "9" : "7";
    winner.classList.toggle("wrong-winner", sharedTime);
    field(asofSearch, "explanation").textContent = sharedTime
      ? "Request 1 gets time 9 from request 2’s list. Its value is 3, which breaks the first request’s limit of 2."
      : "Time 9 has value 3. It can compete only for request 2. Request 1 still has time 7.";
  });
}

const search = document.querySelector(".bound-search");
const observations = [...search.querySelectorAll("[data-time]")].map(card => ({
  card, time: Number(card.dataset.time), value: Number(card.dataset.value),
}));

function showCandidates() {
  const until = Number(search.querySelector("[data-until][aria-pressed=true]").dataset.until);
  const limit = search.querySelector("[data-limit][aria-pressed=true]").dataset.limit;
  const kept = [];
  for (const row of observations) {
    if (row.time > until) break;
    // A closer row with an equal or smaller value passes every limit the older one could pass.
    while (kept.length && kept.at(-1).value >= row.value) kept.pop();
    kept.push(row);
  }

  let low = 0;
  let high = kept.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (limit !== "NULL" && kept[mid].value < Number(limit)) low = mid + 1;
    else high = mid;
  }
  const winner = kept[low - 1];
  for (const row of observations) {
    const index = kept.indexOf(row);
    const state = row.time > until ? "future" : index < 0 ? "removed" :
      row === winner ? "winner" : index < low ? "eligible" : "outside";
    row.card.dataset.state = state;
    row.card.dataset.kept = String(index >= 0);
    field(row.card, "status").textContent = {
      future: "Later", removed: "Removed", winner: "Winner", eligible: "Earlier",
      outside: limit === "NULL" ? "Unknown" : "Too high",
    }[state];
  }
  field(search, "kept-times").textContent = kept.map(row => row.time).join(", ");
  field(search, "answer").textContent = winner?.time ?? "NULL";
  field(search, "why").textContent = {
    7: "Only time 7 has arrived. Its value is 1.",
    10: "Keep 7 and 9. The newer value 3 can fail a limit that accepts 1.",
    11: "Remove 9. The newer value 2 passes every limit that accepted 3. Time 7 can still win.",
    12: "Remove 11 and 7. The newest value 1 is as low as the smallest one so far.",
  }[until];
  field(search, "decision").textContent = limit === "NULL"
    ? "Comparing with NULL gives UNKNOWN. The request stays, with no match."
    : winner ? "Time " + winner.time + " is the latest with a value below " + limit + "."
    : "No value is below " + limit + ". The request stays, with no match.";
}

for (const choice of search.querySelectorAll(".choice")) {
  choice.addEventListener("click", event => {
    const selected = event.target.closest("button");
    if (!selected) return;
    for (const button of choice.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button === selected));
    }
    showCandidates();
  });
}
showCandidates();
search.hidden = false;

const intervalSearch = document.querySelector("#interval-search");
const intervalReadings = Array.from(intervalSearch.querySelectorAll("[data-reading]"), node => ({
  node,
  time: Number(node.dataset.reading),
  value: Number(node.dataset.value),
}));

function showInterval() {
  const selected = key => intervalSearch.querySelector(`[data-${key}][aria-pressed="true"]`).dataset;
  const option = key => intervalSearch.querySelector(`[data-option="${key}"]`).checked;
  const {request, ts, low} = selected("request");
  const time = Number(ts);
  const phase = Number(selected("phase").phase);
  const forward = option("forward");
  const strict = option("strict");
  const inclusive = option("inclusive");
  const strictTime = option("strict-time");
  const lower = option("null") ? null : Number(low);
  for (const button of intervalSearch.querySelectorAll("[data-request]")) {
    if (button.dataset.request === "B") continue;
    const minimum = lower === null ? "NULL" : button.dataset.low;
    const bounds = `${strict ? "(" : "["}${minimum}, 5${inclusive ? "]" : ")"}`;
    button.querySelector("small").textContent = `${button.dataset.ts} · ${bounds}`;
  }
  const acceptedTime = t => t === time ? !strictTime : forward ? t > time : t < time;
  const acceptedValue = v => lower !== null &&
    (v > lower || (!strict && v === lower)) && (v < 5 || (inclusive && v === 5));
  const candidates = intervalReadings.filter(r => acceptedTime(r.time) && acceptedValue(r.value));
  const winner = forward ? candidates.at(0) : candidates.at(-1);
  const comparison = (forward ? ">" : "<") + (strictTime ? "" : "=");
  const range = `${lower ?? "NULL"} ${strict ? "<" : "<="} v ${inclusive ? "<=" : "<"} 5`;
  intervalSearch.querySelector(".interval-rule").textContent =
    `${request} · ts ${comparison} ${time} · ${range}`;
  for (const row of intervalReadings) {
    let state = "Outside time";
    if (acceptedTime(row.time)) {
      if (phase === 1) state = "In time";
      else if (!acceptedValue(row.value)) state = "Excluded";
      else state = phase === 3 && row === winner ? "Winner" : "Eligible";
    }
    row.node.querySelector("strong").textContent = state;
    row.node.dataset.state = state;
  }
  intervalSearch.querySelector("output").textContent = phase < 3 ? "Pending" : winner?.time ?? "NULL";
  let reason;
  if (phase === 1) {
    const admitted = intervalReadings.filter(r => acceptedTime(r.time)).length;
    reason = `${admitted} of 4 observations pass the time test. Next check their values.`;
  } else if (lower === null) {
    reason = "A comparison with NULL can’t be true. The request survives without a match.";
  } else if (phase === 2) {
    reason = `${candidates.length} of 4 observations pass both tests. Choose the nearest in time.`;
  } else if (!winner) {
    reason = "No observation passes both tests. The request survives without a match.";
  } else {
    const direction = forward ? "earliest" : "latest";
    reason = `Time ${winner.time} has value ${winner.value}. It’s the ${direction} eligible time.`;
  }
  intervalSearch.querySelector(".interval-reason").textContent = reason;
}

intervalSearch.addEventListener("change", showInterval);
intervalSearch.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  for (const peer of button.closest("fieldset").querySelectorAll("button")) {
    peer.setAttribute("aria-pressed", String(peer === button));
  }
  showInterval();
});
showInterval();
intervalSearch.hidden = false;

// Decimal(38, 2) has more precision than a JavaScript Number.
document.querySelector(".budget-example").hidden = false;
const priceQuotes = [[7, "184467440737095516.15"], [9, "184467440737095516.16"]];
const cents = value => BigInt(value.replace(".", ""));
for (const control of document.querySelectorAll("[data-budget]")) {
  control.addEventListener("click", () => {
    for (const peer of control.parentNode.querySelectorAll("button")) {
      peer.setAttribute("aria-pressed", String(peer === control));
    }
    const cap = cents(control.dataset.budget);
    const [time, price] = priceQuotes.findLast(([, amount]) => cents(amount) < cap);
    control.parentNode.querySelector("output").textContent = `Time ${time} · price ${price}`;
  });
  control.hidden = false;
}

const prefixSearch = document.querySelector("#prefix-search");
function advancePrefix(request) {
  const horizon = Number(request.dataset.horizon);
  for (const button of prefixSearch.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button === request));
  }
  let best = 4;
  let through = 16;
  for (const card of prefixSearch.querySelectorAll("[data-position]")) {
    const {time, value, position} = card.dataset;
    let state = "Outside time";
    if (Number(time) <= horizon) {
      through = Number(position);
      if (Number(value) >= 3 && Number(value) < 5) best = through;
      state = best === through ? "Winner" : "Excluded";
    }
    card.dataset.state = state;
    card.querySelector("strong").textContent = state;
  }
  prefixSearch.querySelector(".prefix-index").dataset.state = best === 4 ? "Winner" : "Indexed";
  prefixSearch.querySelector("output").textContent = best;
  prefixSearch.querySelector(".interval-reason").textContent = through === 16
    ? "The entire eligible prefix is indexed. The next reading arrives at time 23."
    : `The suffix contains ${through - 16} new ${through === 17 ? "reading" : "readings"}. Position ${through + 1} is still too late.`;
}
for (const button of prefixSearch.querySelectorAll("button")) {
  button.addEventListener("click", () => advancePrefix(button));
}
advancePrefix(prefixSearch.querySelector('[aria-pressed="true"]'));
prefixSearch.hidden = false;

const keyCheck = document.querySelector(".key-check");
const keyControls = keyCheck.querySelector(".key-controls");
keyControls.hidden = false;
for (const button of keyControls.querySelectorAll("button")) {
  button.addEventListener("click", () => {
    const remainder = button.dataset.keyTest === "remainder";
    for (const option of keyControls.querySelectorAll("button")) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    keyCheck.querySelector("[data-key-expression]").textContent =
      remainder ? "Right side (k % 5)" : "Right side (2)";
    for (const row of keyCheck.querySelectorAll("tbody tr")) {
      const key = Number(row.cells[0].textContent);
      const right = remainder ? key % 5 : 2;
      row.cells[1].textContent = right;
      row.cells[2].textContent = key === right ? "Yes" : "No";
      row.toggleAttribute("data-match", key === right);
    }
    keyCheck.querySelector("[role=status]").textContent = remainder
      ? "Three matches. The right side changes with each row. A scalar cannot return all three."
      : "One match. The comparison uses 2 for every row.";
  });
}

function comparisonExample(root) {
  const {cases: runs, plans} = JSON.parse(root.querySelector("script").textContent);
  const options = [...root.querySelectorAll("[data-setting]")];
  const slots = Object.fromEntries([...root.querySelectorAll("[data-readout]")].map(node => [node.dataset.readout, node]));
  const chosen = {ask: "yes", divisor: "0", op: "< ANY", candidates: "empty"};
  const scenarios = {
    empty: ["No rows", "Key 3 has no matches."],
    count: ["One row · 0", "Key 3 has no matches. COUNT(*) still returns one row."],
    null: ["One row · NULL", "Key 2 matches one row. Its value is NULL."],
    values: ["Two rows · 5 and 7", "Key 1 matches two rows."],
  };

  function render(change) {
    const {op, candidates} = chosen;
    const ask = chosen.ask === "yes";
    const divisor = Number(chosen.divisor);
    const run = runs.find(r => r.op === op && r.ask === ask && r.divisor === divisor && r.candidates === candidates);
    for (const option of options) {
      option.setAttribute("aria-pressed", String(option.dataset.value === chosen[option.dataset.setting]));
    }
    const evaluate = ask && candidates !== "empty";
    const [list, why] = scenarios[candidates];
    slots.rows.textContent = ask ? list : "Skipped";
    slots.selection.textContent = ask ? why : "CASE takes the ELSE arm.";
    slots.probe.textContent = !evaluate ? "Skipped" : divisor ? "10 ÷ 2 = 5" : "10 ÷ 0";
    slots.reason.textContent = !ask ? "This row never asks for the comparison."
      : !evaluate ? "No row needs the value on the left."
      : divisor ? "Compare 5 with the returned values." : "The first candidate makes the division necessary.";
    slots.answer.textContent = run.observed;
    slots.answer.dataset.error = String(run.observed === "Division by zero");
    let decision;
    if (!ask) {
      decision = "ELSE supplies FALSE, whatever the inner query would have returned.";
    } else if (!evaluate) {
      decision = {
        IN: "No candidate can equal the probe.",
        "NOT IN": "An empty list contains no match. Negating FALSE gives TRUE.",
        "< ANY": "No comparison succeeded. ANY returns FALSE.",
        "< ALL": "No comparison failed. ALL returns TRUE.",
      }[op];
    } else if (!divisor) {
      decision = "The division fails before the comparison has a truth value.";
    } else if (candidates === "null") {
      decision = "The only comparison is unknown. Negation also leaves it unknown.";
    } else if (candidates === "count") {
      decision = {
        IN: "5 differs from 0.", "NOT IN": "5 is absent from the one-row list containing 0.",
        "< ANY": "The only comparison, 5 < 0, is false.", "< ALL": "The comparison 5 < 0 is false, so ALL fails.",
      }[op];
    } else {
      decision = {
        IN: "The list contains 5.", "NOT IN": "The list contains 5, so NOT IN is false.",
        "< ANY": "5 < 7 is true. One success is enough.", "< ALL": "5 < 5 is false. One failure is enough.",
      }[op];
    }
    slots.why.textContent = decision;
    slots.sql.textContent = run.sql;
    slots.physical.textContent = plans[run.plan];
    slots.visits.textContent = run.candidate_scans + " scans";
    const jobs = run.candidate_scans === 2
      ? "One scan checks for a row. A null-aware mark join uses the other scan for membership."
      : "One scan checks for a row. The two mark joins look for a " + (op === "< ANY" ? "true" : "false") + " comparison and an unknown one.";
    slots.scans.textContent = jobs + (ask
      ? " These are scans of one stored result."
      : " This row takes ELSE, so it uses none of them.");
    if (change && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const start = {ask: 0, candidates: 0, divisor: 1, op: 2}[change];
      const stages = [...root.querySelectorAll(".comparison-stage")];
      stages.forEach((node, i) => {
        for (const animation of node.getAnimations()) animation.cancel();
        if (i >= start && (i === 2 || ask) && (i !== 1 || evaluate)) {
          node.animate([{backgroundColor: "#d9f5ba"}, {backgroundColor: "#fff"}],
            {duration: 420, delay: 75 * (i - start)});
        }
      });
    }
  }

  for (const option of options) {
    option.addEventListener("click", () => {
      chosen[option.dataset.setting] = option.dataset.value;
      render(option.dataset.setting);
    });
  }
  render();
  root.querySelector(".comparison-settings").hidden = false;
}
comparisonExample(document.querySelector("#comparison-demo"));

// The probe records each request. Moving batches to disk can change both amounts.
function replayReservations(root) {
  const cases = JSON.parse(root.querySelector("script").textContent);
  const choose = (name) => root.querySelector("[data-" + name + "]");
  const plans = JSON.parse(choose("replay-plans").textContent);
  const operator = choose("operator");
  const quota = choose("quota");
  const partitions = choose("partitions");
  const previous = choose("previous");
  const next = choose("next");
  const play = choose("play");
  const sides = root.querySelectorAll(".replay-side");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const format = new Intl.NumberFormat("en-US");
  let steps;
  let last;
  let frame;
  let scale;
  let timer;

  function stop() {
    clearInterval(timer);
    timer = null;
  }

  function draw() {
    const outcomes = [];
    sides.forEach((side, index) => {
      const events = steps[index];
      const at = Math.min(frame, events.length - 1);
      const [free, requested] = events[at] || [0, 0];
      const enough = free >= requested;
      const retry = at < events.length - 1;
      const state = !events.length ? "No spill to read" : enough ? "Granted" : retry ? "Spill more" : "Out of memory";
      side.dataset.result = enough ? "fits" : retry ? "retry" : "failed";
      side.querySelector(".replay-status").textContent = state;
      const values = side.querySelector("dl");
      values.hidden = !events.length;
      side.querySelector(".replay-resident").hidden = !!events.length;
      const rows = values.querySelectorAll("dd");
      [free, requested].forEach((amount, i) => {
        rows[i].querySelector("span").textContent = format.format(amount);
        rows[i].querySelector("i").style.width = (amount * 100 / scale) + "%";
      });
      const cost = events.length ? format.format(free) + " free, " + format.format(requested) + " requested. " : "";
      outcomes.push(side.querySelector("strong").textContent + ". " + cost + state + ".");
    });
    previous.disabled = frame <= 0;
    next.disabled = frame >= last;
    play.disabled = last <= 0 || (reduce.matches && frame === 0);
    play.textContent = reduce.matches ? "First attempt" : timer ? "Pause" : frame < last ? "Play" : "Replay";
    const counter = last < 0 ? "All batches stayed in memory" : "Attempt " + (frame + 1) + " of " + (last + 1);
    choose("step").textContent = counter;
    choose("speech").textContent = counter + ". " + outcomes.join(" ");
  }

  function change() {
    stop();
    const chosen = cases.find(([p, k, op]) => p === Number(partitions.value) &&
      k === Number(quota.value) && op === operator.value);
    const op = operator.value;
    const parts = partitions.value;
    choose("replay-key").textContent = op + " with " + parts + (parts === "1" ? " partition" : " partitions");
    choose("replay-text").textContent = plans[parts + " " + op];
    steps = chosen.slice(3);
    last = Math.max(...steps.map((s) => s.length)) - 1;
    scale = Math.max(1, ...steps.flat(2));
    frame = Math.max(0, last);
    const different = steps.some((side) => side.length && side.some(([, size]) => size !== side[0][1]));
    choose("resize").hidden = !different;
    const readers = op.endsWith("ALL") || op.endsWith("ANY") ?
      "One mark join looks for " + (op.endsWith("ALL") ? "false" : "true") + ". A second looks for unknown. A third scan just checks for a row." :
      "One mark join handles matches and NULLs. A second scan just checks for a row.";
    choose("why").textContent = readers + (last < 0 ? " No spill means there’s no batch to decode." : "");
    draw();
  }

  function jump(amount) {
    stop();
    frame += amount;
    draw();
  }
  previous.addEventListener("click", () => jump(-1));
  next.addEventListener("click", () => jump(1));
  play.addEventListener("click", () => {
    if (reduce.matches) {
      jump(-frame);
    } else if (timer) {
      jump(0);
    } else {
      if (frame === last) frame = 0;
      timer = setInterval(() => {
        frame += 1;
        if (frame === last) stop();
        draw();
      }, 1650);
      draw();
    }
  });
  root.querySelectorAll("select").forEach((select) => select.addEventListener("change", change));
  choose("reset").addEventListener("click", () => {
    operator.value = "> ANY";
    partitions.value = "3";
    quota.value = "576";
    change();
  });
  reduce.addEventListener("change", () => jump(0));
  change();
  root.hidden = false;
}
replayReservations(document.querySelector("#replay-observations"));

// Follow the two distinct projections and semi joins in query 52.
function refundExample(root) {
  const customers = root.querySelector("#copies-customer");
  const refunds = root.querySelector("#copies-refund");
  const answer = root.querySelector(".trace-answer");
  const orders = [["Ada", 10], ["Ada", 30], ["Cy", 20]];

  function show(name, values) {
    const list = root.querySelector('[data-refund="' + name + '"]');
    const labels = values.length ? values : ["No rows"];
    list.replaceChildren(...labels.map(value => {
      const cell = document.createElement("li");
      cell.textContent = value;
      if (value.startsWith("Cy")) cell.className = "cy";
      if (!values.length) cell.className = "no-rows";
      return cell;
    }));
  }
  function draw() {
    const input = ["Ada", "Ben", ...Array(Number(customers.value)).fill("Cy")];
    const returned = [["Ada", 20], ...Array(Number(refunds.value)).fill(["Cy", 20])];
    const names = [...new Set(input)];
    const purchases = orders.filter(([buyer]) => names.includes(buyer));
    const pairs = [...new Map(purchases.map(row => [row.join(" · "), row])).values()];
    const keepBuyers = items => input.filter(buyer => items.some(([who]) => buyer === who));
    const eligible = pairs.filter(([buyer, amount]) =>
      returned.some(([who, sum]) => buyer === who && amount === sum));
    const matched = purchases.filter(([buyer, amount]) =>
      eligible.some(([who, sum]) => buyer === who && amount === sum));
    const result = keepBuyers(matched);
    show("in", input);
    show("names", names);
    show("pairs", pairs.map(row => row.join(" · ")));
    show("refunds", returned.map(row => row.join(" · ")));
    show("paid", matched.map(row => row.join(" · ")));
    show("out", result);
    show("buyer", keepBuyers(purchases.filter(([buyer]) => returned.some(([who]) => buyer === who))));
    show("amount", keepBuyers(purchases.filter(([, amount]) => returned.some(([, sum]) => amount === sum))));
    show("both", result);
    root.querySelector(".wrong-refund").textContent = Number(refunds.value) ?
      "Ada always has a refund, but never for the right amount. Set Cy’s refunds to zero to see the other mistake." :
      "Checking just the amount credits Cy with Ada’s refund for 20. Neither customer has a refund for the right purchase.";
    if (!result.length) {
      answer.textContent = "No result rows. Ada’s refund for 20 has the right amount for Cy, but belongs to Ada. Neither of Ada’s orders cost 20.";
    } else {
      const label = result.length === 2 ? "Two result rows for Cy. The two customer rows both qualify." :
        "One row for Cy. Only Cy’s order for 20 has a matching refund.";
      answer.textContent = label + (refunds.value === "2" ?
        " Both refunds match one order. The order still qualifies just once." : "");
    }
  }
  customers.addEventListener("change", draw);
  refunds.addEventListener("change", draw);
  root.querySelector("#restore-refund").addEventListener("click", () => {
    customers.value = refunds.value = "1";
    draw();
  });
  root.querySelector(".trace-controls").hidden = false;
  draw();
}

function guideNavigation() {
  const lookup = document.querySelector("#file-search");
  const query = lookup.querySelector("input");
  const topic = lookup.querySelector("select");
  const groups = [...document.querySelectorAll(".code-group")];
  const units = [...document.querySelectorAll(".unit")];
  const entries = units.map(unit => {
    const text = [unit.querySelector("summary").textContent, ...Array.from(
      unit.querySelectorAll("p, [data-path], pre"), el => el.textContent
    )].join(" ");
    // A function can use a different rule from the one that introduces its module.
    const topics = new Set(Array.from(unit.querySelectorAll('a[href^="#idea-"]'),
      link => link.hash.slice("#idea-".length)));
    return {unit, topics, content: (text + " " + (unit.dataset.defs || "")).toLowerCase()};
  });
  const tips = document.querySelector("#code-walkthrough .no-matches");
  const count = lookup.querySelector("#match-count");
  const clear = lookup.querySelector("#clear-files");
  const collapse = lookup.querySelector("#close-files");
  const split = input => input.toLowerCase().trim().replaceAll("::", " ").split(/\s+/).filter(Boolean);
  function renderMatches(unit, words) {
    const defs = unit.dataset.defs;
    if (!words.length || !defs || unit.hidden) return;
    const hits = defs.split(" ").map(def => def.split(":")).filter(([name]) =>
      words.some(word => word.length > 1 && name.toLowerCase().includes(word)));
    if (!hits.length) return;
    const box = document.createElement("div");
    box.className = "found-defs";
    const source = unit.querySelector("[data-path]").href;
    const exact = ([name]) => Number(words.includes(name.toLowerCase()));
    hits.sort((a, b) => exact(b) - exact(a));
    const links = hits.slice(0, 6).map(([name, lo, hi]) => {
      const a = document.createElement("a");
      a.href = source + "#L" + lo + (hi === lo ? "" : "-L" + hi);
      a.textContent = name + " · L" + lo + " ↗";
      return a;
    });
    box.append(hits.length <= 6 ? "Matching definitions" : "First six matching definitions", ...links);
    unit.querySelector(".reader-body").prepend(box);
  }
  function filter(autoOpen = true) {
    const words = split(query.value);
    const active = Boolean(words.length || topic.value);
    let files = 0;
    let match;
    for (const {unit, topics, content} of entries) {
      const show = (!topic.value || topics.has(topic.value)) && words.every(w => content.includes(w));
      unit.hidden = !show;
      const found = unit.querySelector(".found-defs");
      if (found) found.remove();
      if (!show) continue;
      files += Number(unit.dataset.size);
      match = unit;
      renderMatches(unit, words);
    }
    for (const group of groups) {
      const visible = [...group.querySelectorAll(".unit:not([hidden])")];
      const n = visible.reduce((sum, u) => sum + Number(u.dataset.size), 0);
      group.hidden = !n;
      if (autoOpen) group.open = active && !!n;
      group.querySelector(".topic-head small").textContent = n === 1 ? "1 file" : n + " files";
    }
    if (files === 1 && autoOpen) match.open = true;
    count.textContent = active ? (files === 1 ? "1 file in this entry" : files + " files in the matching entries") :
      files + " files in " + groups.length + " groups";
    clear.disabled = !active && !query.value;
    tips.hidden = !!files;
  }
  function reset(autoOpen = true) {
    query.value = topic.value = "";
    filter(autoOpen);
  }
  query.addEventListener("input", () => filter());
  topic.addEventListener("change", () => filter());
  clear.addEventListener("click", () => {
    reset();
    query.focus();
  });
  collapse.addEventListener("click", () => {
    for (const item of [...groups, ...units]) item.open = false;
  });
  lookup.hidden = false;
  filter();
  for (const link of document.querySelectorAll("[data-related-law]")) {
    link.hidden = false;
    link.addEventListener("click", () => {
      query.value = "";
      topic.value = link.dataset.relatedLaw;
      filter();
    });
  }
  // The preformatted source remains available before any controls are initialized.
  function addCopy(block) {
    if (!navigator.clipboard || block.querySelector("button")) return;
    const code = block.querySelector("code");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Copy";
    button.setAttribute("aria-label", "Copy " + block.querySelector("pre").getAttribute("aria-label"));
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code.textContent);
        button.textContent = "Copied";
      } catch {
        getSelection().selectAllChildren(code);
        button.textContent = "Selected";
      }
      setTimeout(() => { button.textContent = "Copy"; }, 1800);
    });
    block.firstElementChild.append(button);
  }
  for (const unit of units) {
    unit.addEventListener("toggle", () => {
      if (unit.open) unit.querySelectorAll(".read-lines").forEach(addCopy);
    });
  }
  function reveal(target) {
    if (!target) return;
    if (target.matches(".unit, .code-group") && target.hidden) reset(false);
    if (target.matches(".unit, .proposal, .one-law, .code-group, .stack-group, .idea-list, .change-example, .worked-query")) {
      target.open = true;
    }
    for (let d = target.parentElement?.closest("details"); d; d = d.parentElement?.closest("details")) {
      d.open = true;
    }
  }
  function atHash(hash) {
    if (!hash) return null;
    return document.getElementById(hash.slice(1));
  }
  function showHash() {
    const target = atHash(location.hash);
    if (!target?.closest(".reader-chapter")) return;
    reveal(target);
    target.scrollIntoView({block:"start", behavior:"instant"});
    trackSection();
  }
  // Reveal ancestors before fragment navigation, including when clicking the same hash twice.
  document.addEventListener("click", event => {
    const link = event.target.closest?.('a[href^="#"]');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
    const target = atHash(link.hash);
    if (link.closest(".reader-chapter") || target?.closest(".reader-chapter")) reveal(target);
  });
  window.addEventListener("hashchange", showHash);
  showHash();
}

function contributionPath() {
  const choice = document.querySelector("#stack-target");
  const report = document.querySelector("#path-report");
  const layers = document.querySelector("#path-layers");
  const permalink = document.querySelector("#goal-link");
  const copy = document.querySelector("#copy-goal");
  const status = copy.nextElementSibling;
  const hints = [...document.querySelectorAll("[data-goal]")];
  const nodes = new Map([...document.querySelectorAll(".proposal")].map(row => [
    row.id.slice("change-".length),
    {title: row.querySelector(".unit-title").textContent, requires: row.dataset.needs.split(" ").filter(Boolean)}
  ]));
  const linkTo = id => {
    const link = document.createElement("a");
    link.href = "#change-" + id;
    link.textContent = id + " · " + nodes.get(id).title;
    return link;
  };
  function select() {
    const goal = choice.value;
    permalink.href = "?goal=" + goal + "#choose-stack";
    status.textContent = "";
    const levels = new Map();
    function place(id) {
      if (!levels.has(id)) {
        const before = nodes.get(id).requires;
        const level = before.length ? Math.max(...before.map(place)) + 1 : 0;
        levels.set(id, level);
      }
      return levels.get(id);
    }
    const final = place(goal);
    const steps = [...levels.keys()].sort();
    const heading = document.createElement("strong");
    const note = document.createElement("p");
    if (steps.length === 1) {
      heading.textContent = "This contribution can start from the base revision.";
      note.textContent = "No other proposal in this stack has to land first.";
    } else {
      const prior = steps.length - 1;
      heading.textContent = steps.length + " contributions for this goal, including " + prior +
        (prior === 1 ? " prerequisite." : " prerequisites.");
      note.textContent = !levels.has("22") ? "This path can ship independently of the new top-down pass." :
        goal === "22" ? "Resolve the source field first. Then carry its binding through both levels of EXISTS." :
        "The nested EXISTS change introduces the pass. Later changes extend it only as far as this goal needs.";
    }
    const title = document.createElement("h4");
    title.textContent = nodes.get(goal).title;
    report.replaceChildren(title, heading, note);
    layers.replaceChildren();
    for (let level=0; level<=final; level++) {
      const li = document.createElement("li");
      const label = document.createElement("strong");
      label.textContent = level === final ? "Goal" : !level ? "Start" : "Stage " + (level + 1);
      const group = document.createElement("ul");
      for (const id of steps.filter(k => levels.get(k) === level)) {
        const entry = document.createElement("li");
        entry.append(linkTo(id));
        group.append(entry);
      }
      li.append(label, group);
      layers.append(li);
    }
    for (const hint of hints) hint.setAttribute("aria-pressed", String(hint.dataset.goal === goal));
  }
  choice.addEventListener("change", select);
  for (const hint of hints) hint.addEventListener("click", () => {
    choice.value = hint.dataset.goal;
    select();
  });
  for (const entry of document.querySelectorAll(".proposal")) {
    const start = document.createElement("a");
    start.href = "#choose-stack";
    start.textContent = "Show the path to this change ↑";
    start.addEventListener("click", () => {
      choice.value = entry.id.slice("change-".length);
      select();
    });
    entry.querySelector(".reader-end:last-child a:last-child").replaceWith(start);
  }
  const linkedGoal = new URLSearchParams(location.search).get("goal");
  if (nodes.has(linkedGoal)) choice.value = linkedGoal;
  if (navigator.clipboard) {
    copy.hidden = false;
    copy.addEventListener("click", async () => {
      const href = permalink.href;
      try {
        await navigator.clipboard.writeText(href);
        if (href === permalink.href) status.textContent = "Copied.";
      } catch {
        status.textContent = "Use the path link to copy its address.";
        permalink.focus();
      }
    });
  }
  permalink.parentElement.hidden = false;
  choice.parentElement.hidden = false;
  select();
}

refundExample(document.querySelector("#follow-refund"));
contributionPath();
guideNavigation();
