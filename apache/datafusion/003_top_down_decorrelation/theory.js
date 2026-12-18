"use strict";

const get = id => document.getElementById(id);
const chapters = [...document.querySelectorAll("article > section")];
const contents = get("contents");
const chapterLinks = [...contents.querySelectorAll("a:not(.toc-title)")];

function updateReaderPosition() {
  const range = document.documentElement.scrollHeight - innerHeight;
  const progress = Math.max(0, Math.min(1, scrollY / range));
  get("progress").style.transform = `scaleX(${progress})`;
  const index = progress === 1 ? chapters.length - 1
    : chapters.findLastIndex(chapter => chapter.getBoundingClientRect().top <= innerHeight * 0.29);
  chapterLinks.forEach((link, i) => {
    if (i === index) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
}

function enableNavigation() {
  document.documentElement.classList.add("js");
  const key = get("key");
  key.hidden = false;
  key.onclick = () => {
    get("notation").showModal();
    get("notation").scrollTop = 0;
  };

  const menu = document.createElement("dialog");
  menu.setAttribute("aria-labelledby", "menu-title");
  menu.innerHTML = '<div class="dialog-head"><h2 id="menu-title">Contents</h2><form method="dialog"><button autofocus>Close</button></form></div>';
  document.body.append(menu);
  const open = get("open-nav");
  open.setAttribute("aria-haspopup", "dialog");
  open.onclick = event => {
    event.preventDefault();
    menu.append(contents);
    menu.showModal();
    menu.scrollTop = 0;
  };
  menu.addEventListener("close", () => document.querySelector(".layout").prepend(contents));
  contents.onclick = event => {
    if (event.target.closest("a") && menu.open) menu.close();
  };
  for (const dialog of [menu, get("notation")]) {
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
  }
  window.addEventListener("scroll", updateReaderPosition, { passive: true });
  new ResizeObserver(updateReaderPosition).observe(document.body);
  const openRecap = () => {
    if (location.hash === "#properties") get("properties").open = true;
  };
  openRecap();
  window.addEventListener("hashchange", openRecap);

  // WebKit can focus an overflowing source block without scrolling it on arrow keys.
  for (const source of document.querySelectorAll(".files pre")) {
    source.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      source.scrollBy({ left: event.key === "ArrowRight" ? 48 : -48 });
    };
  }
}

// The four query levels form a chain. The innermost level defines no
// attribute that a still deeper level could use.
const names = ["Q₀", "Q₁", "Q₂", "Q₃"];
const patterns = {
  skip: ["", "", "", "x"],
  adjacent: ["", "x", "y", "z"],
  mixed: ["", "x", "y", "xz"],
};
const letters = "xyz";
const reads = [...patterns.skip];
let previousFree = [];
const toggles = [];
const presets = [...document.querySelectorAll("[data-pattern]")];

function selectedPattern() {
  return Object.keys(patterns).find(name => patterns[name].every((s, i) => s === reads[i]));
}

// The controls update immediately. Coalesce rapid URL changes because browsers
// limit how often a page can replace its history entry.
let lastWrite = -Infinity;
let pendingLink;
function shareState(fragment) {
  if (location.protocol === "file:") return;
  const from = location.href;
  const url = new URL(from);
  const pattern = selectedPattern();
  if (pattern === "skip") url.searchParams.delete("reads");
  else url.searchParams.set("reads", pattern || reads.slice(1).join("."));
  url.hash = fragment;
  clearTimeout(pendingLink);
  if (url.href === from) return;
  const write = () => {
    if (location.href !== from) return;
    history.replaceState(null, "", url);
    lastWrite = performance.now();
  };
  const delay = lastWrite + 200 - performance.now();
  if (delay > 0) pendingLink = setTimeout(write, delay);
  else write();
}

function showColumns(value) {
  return value ? value.split("").join(", ") : "none";
}

function explainUses(free, pattern, edit) {
  if (edit) {
    const { name, level } = edit;
    const changed = names.filter((_, i) => free[i].includes(name) !== previousFree[i].includes(name));
    const adding = reads[level].includes(name);
    if (!changed.length) {
      const deeper = reads.findIndex((cols, i) => i > level && cols.includes(name));
      return `The free variables stay the same. ${names[deeper]} still needs ${name} inside ${names[level]}, even when ${names[level]} doesn’t read it directly.`;
    }
    const levels = new Intl.ListFormat("en").format(changed);
    const need = changed.length === 1 ? "needs" : "need";
    return `${levels} ${adding ? "now" : "no longer"} ${need} ${name} from outside. Its definition is in ${names[letters.indexOf(name)]}.`;
  }
  switch (pattern) {
    case "skip": return "Only Q₃ reads x directly. Q₁ and Q₂ both enclose that use. Neither defines x, so both need it from outside.";
    case "adjacent": return "Each inner query reads only from its immediate parent. Each parent supplies the entire binding its child needs.";
    case "mixed": return "Q₂ needs x and y for different reasons. It reads y directly. Its child Q₃ needs x from Q₀ and z from Q₂ itself.";
  }
  if (!reads.some(Boolean)) return "No query reads an outer attribute. All four expressions are closed.";
  for (let level = 2; level > 0; level--) {
    const inherited = [...free[level]].find(name => !reads[level].includes(name));
    if (inherited) {
      const user = reads.findIndex((here, i) => i > level && here.includes(inherited));
      return `${names[level]} needs ${inherited} even though it never reads it directly. ${names[user]} reads it inside ${names[level]}, and ${names[letters.indexOf(inherited)]} defines it.`;
    }
  }
  return "At every level, the free attributes are exactly the ones read there. Any needs from deeper inside are either met here or already part of those direct reads.";
}

function showScope(save = false, edit = null) {
  const free = [];
  const lines = [];
  let child = "";
  for (let level = 3; level >= 0; level--) {
    const local = letters[level];
    const direct = reads[level];
    free[level] = [...letters].filter(x => direct.includes(x) || (child.includes(x) && x !== local)).join("");
    document.querySelector(`[data-free="${level}"]`).textContent = free[level] ? showColumns(free[level]) : "None";
    const line = document.createElement("li");
    const start = document.createElement("strong");
    start.textContent = `${names[level]} · `;
    line.append(start);
    if (level === 3) line.append("No inner query. ");
    else if (!child) line.append("The inner query needs nothing from outside. ");
    else {
      line.append(`The inner query needs ${showColumns(child)}. `);
      if (child.includes(local)) line.append(`Supply ${local} here. `);
      else line.append(`Defining ${local} leaves those needs unchanged. `);
    }
    if (direct) line.append(`Directly reads ${showColumns(direct)}. `);
    line.append(free[level] ? `Needs ${showColumns(free[level])} from outside.` : "No free attributes remain.");
    lines.push(line);
    child = free[level];
  }
  get("sets").replaceChildren(...lines);
  for (const button of toggles) {
    button.setAttribute("aria-pressed", reads[button.dataset.level].includes(button.dataset.name));
  }
  const pattern = selectedPattern();
  for (const button of presets) button.setAttribute("aria-pressed", button.dataset.pattern === pattern);
  get("pattern-reading").textContent = explainUses(free, pattern, edit);
  previousFree = free;
  if (save) shareState("references");
}

function readScope() {
  const requested = new URLSearchParams(location.search).get("reads");
  if (Object.hasOwn(patterns, requested)) Object.assign(reads, patterns[requested]);
  else if (requested && /^x?\.x?y?\.x?y?z?$/.test(requested)) {
    Object.assign(reads, ["", ...requested.split(".")]);
  } else Object.assign(reads, patterns.skip);
  showScope();
}

function enableScope() {
  document.querySelectorAll("[data-reader]").forEach(cell => {
    const level = Number(cell.dataset.reader);
    cell.textContent = "";
    for (const name of letters.slice(0, level)) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.name = name;
      button.dataset.level = level;
      button.setAttribute("aria-label", `${names[level]} reads ${name}`);
      button.textContent = name;
      button.onclick = () => {
        const current = reads[level];
        reads[level] = current.includes(name) ? current.replace(name, "") : [...current, name].sort().join("");
        showScope(true, { name, level });
      };
      toggles.push(button);
      cell.append(button);
    }
  });
  for (const button of presets) button.onclick = () => {
    Object.assign(reads, patterns[button.dataset.pattern]);
    showScope(true);
  };
  document.querySelectorAll(".enhanced").forEach(element => element.hidden = false);
  readScope();
  window.addEventListener("popstate", readScope);
}

function enableTrace() {
  const steps = [...document.querySelectorAll(".step")];
  const stage = get("stage");
  const previous = get("previous");
  const next = get("next");
  const restart = document.querySelector(".trace-end");
  for (const [i, step] of steps.entries()) {
    stage.add(new Option(`${i+1}/${steps.length} · ${step.dataset.label}`, i));
  }
  function show(index, save = true) {
    stage.selectedIndex = index;
    previous.disabled = index === 0;
    next.disabled = index === steps.length - 1;
    restart.hidden = !next.disabled;
    steps.forEach((step, i) => step.hidden = i !== index);
    if (save) shareState(steps[index].id);
  }
  previous.onclick = () => show(stage.selectedIndex - 1);
  next.onclick = () => show(stage.selectedIndex + 1);
  stage.onchange = () => show(stage.selectedIndex);
  restart.querySelector("a").onclick = event => {
    event.preventDefault();
    show(0);
    stage.focus({ preventScroll: true });
  };
  document.querySelector(".trace-controls").hidden = false;
  const followLink = () => {
    const index = steps.findIndex(step => "#" + step.id === location.hash);
    if (index < 0) return;
    show(index, false);
    get("trace").scrollIntoView({ block: "start" });
  };
  show(0, false);
  window.addEventListener("hashchange", followLink);
  window.addEventListener("load", followLink);
}

enableNavigation();
enableScope();
enableTrace();
