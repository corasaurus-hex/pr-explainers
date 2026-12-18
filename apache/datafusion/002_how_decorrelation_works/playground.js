const lab = document.querySelector('#playground');
const get = id => lab.querySelector('#' + id);
const picker = get('lab-example');
const editor = get('lab-sql');
const status = get('lab-status');
const results = get('lab-results');
const engines = [...lab.querySelectorAll('[data-engine]')];
const views = [...lab.querySelectorAll('[data-view]')];
const edits = new Map();
const examples = [];
let builds, worker, loaded, timeout, answer;
let mode = 'on', view = 'rows', active = 0;
let selectedStage = null;

function el(tag, text, css) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (css) node.className = css;
  return node;
}

function choose(buttons, selected) {
  for (const button of buttons) {
    button.setAttribute('aria-pressed', String(button === selected));
  }
}

function showRows() {
  const {columns, types, rows, truncated} = answer;
  const table = el('table');
  const count = truncated ? 'First ' + rows.length + ' rows' : rows.length + (rows.length === 1 ? ' row' : ' rows');
  table.createCaption().textContent = count;
  const head = table.createTHead().insertRow();
  columns.forEach((column, i) => {
    const header = el('th', column);
    header.scope = 'col';
    header.append(el('small', types[i]));
    head.append(header);
  });
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) {
      const cell = row.insertCell();
      if (value === null) {
        cell.setAttribute('aria-label', 'SQL null');
        cell.append(el('i', 'NULL'));
      } else cell.textContent = value;
    }
  }
  const scroll = el('div', null, 'row-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Query result');
  scroll.append(table);
  results.append(scroll);
  if (!rows.length) results.append(el('p', 'No rows matched this query.'));
  if (truncated) results.append(el('p', 'Later rows and any errors they might raise are outside this preview.'));
}

function codeBlock(text) {
  const block = el('pre');
  block.tabIndex = 0;
  block.append(el('code', text));
  return block;
}

function stageLabel(rule) {
  if (rule === 'initial_logical_plan') return 'Before optimization';
  if (rule === 'analyzed_logical_plan') return 'After analysis';
  if (rule === 'logical_plan') return 'Optimized plan';
  return 'After ' + rule.split(' after ').at(-1);
}

function showStages() {
  const {stages} = answer;
  const last = stages.length - 1;
  if (!answer.optimized) {
    results.append(el('p', 'Planning stopped before DataFusion produced a final plan. The error follows the available steps.', 'lab-warning'));
  }
  const panel = el('div', null, 'stage-output');
  const steps = el('div', null, 'lab-steps');
  const select = el('select');
  select.setAttribute('aria-label', 'Logical plan stage');
  stages.forEach(({rule}, i) => {
    const label = i === last && answer.optimized ? 'Final · ' : '';
    select.add(new Option((i + 1) + ' · ' + label + stageLabel(rule), i));
  });
  const back = el('button', '←');
  const forward = el('button', '→');
  back.setAttribute('aria-label', 'Previous plan');
  forward.setAttribute('aria-label', 'Next plan');
  function show(i) {
    select.selectedIndex = i;
    back.disabled = i === 0;
    forward.disabled = i === last;
    selectedStage = i === last ? null : i;
    syncURL();
    panel.replaceChildren();
    if (view === 'sql') showSQL(stages[i], panel, i === last && !!answer.optimized);
    else panel.append(codeBlock(stages[i].plan));
  }
  if (last) {
    steps.append(back, select, forward);
    results.append(steps);
    back.onclick = () => show(select.selectedIndex - 1);
    forward.onclick = () => show(select.selectedIndex + 1);
    select.onchange = () => show(select.selectedIndex);
    if (view === 'logical') {
      results.append(el('p', 'Switch to Generated SQL to see this step as a query. Steps with unchanged plan text are omitted.'));
    }
  } else {
    results.append(el('p', answer.optimized ? 'The plan text stayed the same.' : stageLabel(stages[0].rule)));
  }
  show(selectedStage !== null && stages[selectedStage] ? selectedStage : last);
  results.append(panel);
}

function readingNote(step = 'final') {
  // An edit can keep the same aliases while changing what their rows mean.
  if (edits.has(active)) return;
  const notes = get('reading-notes').content;
  const candidates = notes.querySelectorAll('[data-examples~="' + (active + 1) + '"][data-tab="' + view + '"]');
  for (const note of candidates) {
    if ((note.dataset.rule ?? 'final') !== step) continue;
    if (note.dataset.modes && !note.dataset.modes.split(' ').includes(mode)) continue;
    const copy = note.cloneNode(true);
    for (const link of copy.querySelectorAll('[data-compare]')) {
      link.href = urlFor(Number(link.dataset.compare) - 1, mode, view);
    }
    return copy;
  }
}

function showSQL(stage, panel, final) {
  if (stage.sqlError) {
    panel.append(el('p', 'DataFusion could not express this step as SQL.'), codeBlock(stage.sqlError));
    return;
  }
  const facts = el('div', null, 'sql-facts');
  for (const [label, names] of [['Join types in the plan', [...new Set(stage.joins)]], ['Materialized CTEs', stage.materializedCtes]]) {
    const line = el('div');
    line.append(el('strong', label));
    for (const name of names) line.append(el('code', name));
    if (!names.length) line.append('None');
    facts.append(line);
  }
  panel.append(facts);
  const note = readingNote(final ? 'final' : stage.rule.split(' after ').at(-1));
  if (note) panel.append(note);
  else if (!final && answer.optimized) panel.append(el('p', 'This SQL describes the selected step. Rows come from the final plan.'));
  if (mode !== 'base' && stage.joins.some(type => type.endsWith('Mark'))) {
    panel.append(el('p', 'A mark join adds a column for the result of a test. Look for EXISTS or IN where the SQL computes that value.'));
  }
  if (stage.nullAware) {
    panel.append(el('p', 'The join accounts for NULL. The SQL keeps the membership test so it can still return unknown.'));
  } else if (mode === 'base' && !note && stage.joins.some(type => /(Semi|Anti)$/.test(type))) {
    panel.append(el('p', 'The PR base writes semi and anti joins as subqueries.'));
  }
  if (stage.replanError) {
    panel.append(el('p', 'DataFusion could not plan this generated text. The error below comes from that separate check.', 'lab-warning'));
  }
  panel.append(codeBlock(stage.sql));
  if (stage.replanError) {
    panel.append(el('p', 'Planning error'), codeBlock(stage.replanError));
  } else {
    const use = el('button', 'Edit the generated SQL', 'use-sql');
    use.onclick = () => {
      editor.focus();
      editor.setRangeText(stage.sql, 0, editor.value.length, 'start');
      editor.scrollTo(0, 0);
      edited();
      setView('rows');
    };
    panel.append(use, el('p', 'DataFusion could plan this SQL again. Run it to compare the rows.'));
  }
  if (stage.portableSql) {
    const portable = el('details', null, 'default-sql');
    portable.append(el('summary', 'Compare the default unparser’s SQL'),
      el('p', 'The default unparser uses a subquery for databases that lack semi or anti join syntax. Both versions describe the same plan step.'),
      codeBlock(stage.portableSql));
    panel.append(portable);
  }
}

function render() {
  choose(views, views.find(b => b.dataset.view === view));
  get('lab-show').hidden = !answer;
  results.replaceChildren();
  if (!answer) return;
  if (view === 'rows' && answer.rows) return showRows();
  if ((view === 'logical' || view === 'sql') && answer.stages?.length) {
    showStages();
    if (!answer.optimized) results.append(el('p', 'Planning error'), codeBlock(answer.error));
    return;
  }
  if (view === 'physical' && answer.physical) {
    results.append(readingNote() ?? el('p', 'These are the operators DataFusion selected to run your query.'), codeBlock(answer.physical));
    return;
  }
  if (answer.error) {
    if (view !== 'rows') results.append(el('p', 'This step was unavailable for the query.'));
    results.append(codeBlock(answer.error));
  }
}

function busy(running) {
  get('lab-run').disabled = running || !editor.value.trim();
  get('lab-stop').hidden = !running;
  results.setAttribute('aria-busy', String(running));
  clearTimeout(timeout);
}

function stop(message) {
  worker?.terminate();
  worker = loaded = null;
  busy(false);
  status.textContent = message;
}

function run() {
  if (!editor.value.trim()) {
    edited();
    return;
  }
  const name = mode === 'base' ? 'base' : 'draft';
  const build = builds[name];
  const previousRule = answer?.stages?.[selectedStage]?.rule;
  // Changing settings during a slow run must never show the old result.
  if (loaded !== name || !get('lab-stop').hidden) stop('');
  answer = null;
  render();
  busy(true);
  if (!worker) {
    status.textContent = 'Loading DataFusion · ' + (build.bytes / 1048576).toFixed(1) + ' MiB…';
    try {
      const url = new URL('./worker.js', import.meta.url);
      url.searchParams.set('v', build.sha256.slice(0, 16));
      worker = new Worker(url, {type: 'module'});
    } catch (error) {
      return stop('This browser could not start the DataFusion worker. ' + error.message);
    }
    loaded = name;
  } else {
    status.textContent = 'Running…';
  }
  const current = worker;
  timeout = setTimeout(() => stop('The download timed out. Try Run query again.'), 120000);
  worker.onmessage = ({data}) => {
    if (current !== worker) return;
    if (data.failed) return stop('Could not run this build. ' + data.failed);
    if (data.phase) {
      status.textContent = data.phase;
      if (data.running) {
        clearTimeout(timeout);
        timeout = setTimeout(() => stop('Stopped after 20 seconds. Try a smaller query.'), 20000);
      }
      return;
    }
    busy(false);
    answer = data.result;
    // Keep a comparison on the same step only while both builds agree on
    // the rule there. A different rewrite can change the entire sequence.
    if (previousRule && answer.stages?.[selectedStage]?.rule !== previousRule) {
      selectedStage = null;
      syncURL();
    }
    if (answer.error) status.textContent = 'DataFusion returned an error.';
    else if (answer.truncated) status.textContent = 'Preview stopped at ' + answer.rows.length + ' rows.';
    else status.textContent = 'Query complete.';
    render();
  };
  worker.onerror = () => {
    if (worker === current) stop('The worker stopped. Run the query again to start a fresh copy of DataFusion.');
  };
  worker.postMessage({name, build, topDown: mode === 'base' ? null : mode === 'on', sql: editor.value});
}

function edited() {
  if (!get('lab-stop').hidden) stop('');
  selectedStage = null;
  syncURL();
  const changed = editor.value !== examples[active].sql;
  if (changed) edits.set(active, editor.value);
  else edits.delete(active);
  get('lab-reset').disabled = !changed;
  get('lab-run').disabled = !editor.value.trim();
  answer = null;
  render();
  status.textContent = editor.value.trim() ? 'Run the query to see the new result.' : 'Enter a query to run.';
}

function urlFor(i, setting, tab = 'rows') {
  return '#try-' + (i + 1) + (setting === 'on' ? '' : '-' + setting) + (tab === 'rows' ? '' : '-' + tab);
}

function syncURL() {
  const step = (view === 'logical' || view === 'sql') && selectedStage !== null ? '-' + (selectedStage + 1) : '';
  const hash = urlFor(active, mode, view) + step;
  if (location.hash !== hash) history.replaceState(history.state, '', hash);
}

function setView(tab) {
  view = tab;
  syncURL();
  render();
}

function setMode(setting) {
  mode = setting;
  choose(engines, engines.find(b => b.dataset.engine === mode));
  const base = mode === 'base';
  const {revision} = builds[base ? 'base' : 'draft'];
  const source = el('a', revision.slice(0, 9));
  source.href = 'https://github.com/' + (base ? 'apache' : 'corasaurus-hex') + '/datafusion/tree/' + revision;
  source.target = '_blank';
  source.rel = 'noopener';
  get('build-info').replaceChildren(source, base
    ? ' · Upstream before the draft. No top-down setting.'
    : ' · Top-down decorrelation is ' + mode + '.');
  syncURL();
  run();
}

function select(i, setting, tab = 'rows', step = null) {
  picker.selectedIndex = active = i;
  editor.value = edits.get(i) ?? examples[i].sql;
  editor.scrollTo(0, 0);
  get('lab-reset').disabled = !edits.has(i);
  view = tab;
  answer = null;
  selectedStage = step;
  setMode(setting);
}

function open(i, setting, tab, step) {
  if (!lab.open) lab.showModal();
  lab.scrollTop = 0;
  select(i, setting, tab, step);
  if (tab && tab !== 'rows') showOutput();
}

function showOutput() {
  const output = lab.querySelector('.lab-output');
  output.focus({preventScroll: true});
  if (matchMedia('(max-width: 52rem)').matches) {
    output.scrollIntoView({block: 'start'});
  }
}

function route() {
  // Older links may still include the retired syntax switch.
  const match = location.hash.match(/^#try-(\d+)(?:-(base|off))?(?:-pg)?(?:-(logical|physical|sql)(?:-(\d+))?)?$/);
  if (match && examples[Number(match[1]) - 1]) {
    open(Number(match[1]) - 1, match[2] || 'on', match[3], match[4] ? Number(match[4]) - 1 : null);
  }
  else if (lab.open) lab.close();
}

function attach(button, i) {
  button.disabled = false;
  button.setAttribute('aria-haspopup', 'dialog');
  button.onclick = () => {
    history.pushState({fromGuide: true}, '', urlFor(i, 'on'));
    open(i, 'on');
  };
}

async function init() {
  // Reserve the controls before the browser scrolls to a linked step.
  const intro = document.querySelector('.run-intro');
  const first = document.querySelector('.run-first');
  intro.hidden = false;
  first.disabled = intro.disabled = true;
  for (const hint of document.querySelectorAll('.lab-invite')) hint.hidden = false;
  const blocks = document.querySelectorAll('pre[data-sql]:not([data-sql="setup"])');
  for (const block of blocks) {
    const action = el('button', 'Run & edit', 'run-example');
    action.disabled = true;
    block.classList.add('runnable');
    block.after(action);
  }
  const load = async file => {
    const url = new URL(file, import.meta.url);
    url.search = new URL(import.meta.url).search;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Cannot open ' + file);
    return response;
  };
  const [sql, manifest] = await Promise.all([load('examples.sql'), load('engine/builds.json')]);
  builds = await manifest.json();
  for (const entry of (await sql.text()).split(/^-- (?=\d+\. )/m).slice(1)) {
    const [label, ...lines] = entry.split('\n');
    examples.push({sql: lines.join('\n').trim(), label});
    picker.add(new Option(label, examples.length));
  }

  const inputs = document.querySelector('#one-student .inputs');
  lab.querySelector('.lab-data .inputs').replaceWith(inputs.cloneNode(true));
  for (const block of blocks) {
    const i = examples.findIndex(q => q.sql === block.textContent.trim());
    if (i < 0) throw new Error('Missing SQL example for ' + block.dataset.sql);
    const action = block.nextElementSibling;
    action.setAttribute('aria-label', 'Run and edit ' + examples[i].label);
    attach(action, i);
  }
  attach(intro, 0);
  attach(first, 0);
  picker.onchange = () => select(picker.selectedIndex, mode);
  for (const button of engines) button.onclick = () => setMode(button.dataset.engine);
  for (const button of views) button.onclick = () => setView(button.dataset.view);
  editor.oninput = edited;
  editor.onkeydown = event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      run();
    }
  };
  get('lab-run').onclick = run;
  get('lab-show').onclick = showOutput;
  get('lab-stop').onclick = () => stop('Stopped. Your query is still in the editor.');
  get('lab-reset').onclick = () => {
    edits.delete(active);
    select(active, mode);
  };
  get('leave-lab').onclick = () => lab.close();
  lab.onclose = () => {
    stop('');
    if (!location.hash.startsWith('#try-')) return;
    if (history.state?.fromGuide) history.back();
    else history.replaceState(null, '', location.pathname + location.search);
  };
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#try-"]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // Comparing examples should still take a single Back to return to the guide.
    if (lab.open) history.replaceState(history.state, '', link.hash);
    else history.pushState({fromGuide: true}, '', link.hash);
    route();
  });
  window.addEventListener('hashchange', route);
  route();
}

if (window.Worker && window.WebAssembly && window.DecompressionStream && lab.showModal) {
  init().catch(error => {
    console.error(error);
    for (const hint of document.querySelectorAll('.lab-invite')) hint.hidden = true;
    for (const button of document.querySelectorAll('.run-example')) {
      button.previousElementSibling.classList.remove('runnable');
      button.remove();
    }
    const retry = document.querySelector('.run-intro');
    retry.disabled = false;
    retry.textContent = 'Reload SQL examples';
    retry.onclick = () => location.reload();
  });
}
