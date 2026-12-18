const lab = document.querySelector('#playground');
const get = id => lab.querySelector('#' + id);
const picker = get('lab-example');
const editor = get('lab-sql');
const postgres = get('lab-postgres');
const status = get('lab-status');
const results = get('lab-results');
const engines = [...lab.querySelectorAll('[data-engine]')];
const views = [...lab.querySelectorAll('[data-view]')];
const edits = new Map();
const examples = [];
let builds, worker, loaded, timeout, answer;
let mode = 'on', view = 'rows', active = 0;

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

function showLogical() {
  const stages = (answer.stages || []).map(([rule, text]) => {
    if (rule === 'initial_logical_plan') return ['Before optimization', text];
    if (rule === 'analyzed_logical_plan') return ['After analysis', text];
    return ['After ' + rule.split(' after ').at(-1), text];
  });
  if (answer.optimized && stages.at(-1)?.[1] !== answer.optimized) {
    stages.push(['Optimized plan', answer.optimized]);
  } else if (answer.optimized && stages.length > 1) {
    stages.at(-1)[0] = 'Final · ' + stages.at(-1)[0];
  }
  if (!answer.optimized) {
    results.append(el('p', 'Planning stopped before DataFusion produced an optimized plan. The error follows the available plan steps.', 'lab-warning'));
  }
  if (stages.length === 1) {
    const label = answer.optimized ? 'The optimizer left the plan text unchanged.' : stages[0][0];
    results.append(el('p', label), codeBlock(stages[0][1]));
    return;
  }
  const steps = el('div', null, 'lab-steps');
  const select = el('select');
  select.setAttribute('aria-label', 'Logical plan stage');
  stages.forEach(([name], i) => select.add(new Option((i + 1) + ' · ' + name, i)));
  const back = el('button', '←');
  const forward = el('button', '→');
  back.setAttribute('aria-label', 'Previous plan');
  forward.setAttribute('aria-label', 'Next plan');
  const block = codeBlock('');
  function stage(i) {
    select.selectedIndex = i;
    back.disabled = i === 0;
    forward.disabled = i === stages.length - 1;
    block.firstChild.textContent = stages[i][1];
    block.scrollTo(0, 0);
  }
  back.onclick = () => stage(select.selectedIndex - 1);
  forward.onclick = () => stage(select.selectedIndex + 1);
  select.onchange = () => stage(select.selectedIndex);
  steps.append(back, select, forward);
  stage(stages.length - 1);
  results.append(steps, el('p', 'Step back to see how the plan changed. Rules that left the text unchanged are omitted.'), block);
}

function showSQL() {
  if (answer.sqlError) {
    results.append(el('p', 'DataFusion could not express this plan as SQL.'), codeBlock(answer.sqlError));
    return;
  }
  const notice = answer.replanError
    ? 'DataFusion wrote this SQL, but could not plan it again with the same settings. The rows come from your original query.'
    : 'DataFusion could plan this SQL again. To compare the rows, run it in the editor.';
  results.append(el('p', notice, answer.replanError ? 'lab-warning' : ''), codeBlock(answer.sql));
  if (answer.replanError) {
    if (!postgres.checked && answer.replanError.includes('ParserError')) {
      results.append(el('p', 'Try PostgreSQL syntax above. DataFusion accepts more syntax in that dialect, including AS MATERIALIZED.'));
    }
    results.append(el('p', 'Planning error'), codeBlock(answer.replanError));
  } else {
    const use = el('button', 'Edit the generated SQL', 'use-sql');
    use.onclick = () => {
      editor.focus();
      editor.setRangeText(answer.sql, 0, editor.value.length, 'start');
      editor.scrollTop = 0;
      edited();
      view = 'rows';
      choose(views, views[0]);
    };
    results.append(use);
  }
}

function render() {
  choose(views, views.find(b => b.dataset.view === view));
  results.replaceChildren();
  if (!answer) return;
  if (view === 'rows' && answer.rows) return showRows();
  if (view === 'logical' && answer.stages?.length) {
    showLogical();
    if (!answer.optimized) results.append(el('p', 'Planning error'), codeBlock(answer.error));
    return;
  }
  if (view === 'physical' && answer.physical) {
    results.append(el('p', 'These are the operators DataFusion selected to run your query.'), codeBlock(answer.physical));
    return;
  }
  if (view === 'sql' && (answer.sql || answer.sqlError)) return showSQL();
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
  // Changing settings during a slow run must never show the old result.
  if (loaded !== name || !get('lab-stop').hidden) stop('');
  answer = null;
  render();
  busy(true);
  if (!worker) {
    status.textContent = 'Loading DataFusion · ' + (build.bytes / 1048576).toFixed(1) + ' MiB…';
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), {type: 'module'});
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
    if (answer.error) status.textContent = 'DataFusion returned an error.';
    else if (answer.truncated) status.textContent = 'Preview stopped at ' + answer.rows.length + ' rows.';
    else status.textContent = 'Query complete.';
    render();
  };
  worker.onerror = () => {
    if (worker === current) stop('The worker stopped. Run the query again to start a fresh copy of DataFusion.');
  };
  const dialect = postgres.checked ? 'PostgreSQL' : 'Generic';
  worker.postMessage({name, build, topDown: mode === 'base' ? null : mode === 'on', sql: editor.value, dialect});
}

function edited() {
  if (!get('lab-stop').hidden) stop('');
  const changed = editor.value !== examples[active].sql;
  if (changed) edits.set(active, editor.value);
  else edits.delete(active);
  get('lab-reset').disabled = !changed;
  get('lab-run').disabled = !editor.value.trim();
  answer = null;
  results.replaceChildren();
  status.textContent = editor.value.trim() ? 'Run the query to see the new result.' : 'Enter a query to run.';
}

function revealOutput() {
  if (matchMedia('(max-width: 52rem)').matches) {
    lab.querySelector('.lab-output').scrollIntoView({block: 'start'});
  }
}

function runFromEditor() {
  if (!editor.value.trim()) return;
  run();
  if (matchMedia('(max-width: 52rem)').matches) editor.blur();
  revealOutput();
}

function urlFor(i, setting, pg = false) {
  return '#try-' + (i + 1) + (setting === 'on' ? '' : '-' + setting) + (pg ? '-pg' : '');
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
  history.replaceState(history.state, '', urlFor(active, mode, postgres.checked));
  run();
}

function select(i, setting) {
  picker.selectedIndex = active = i;
  editor.value = edits.get(i) ?? examples[i].sql;
  editor.scrollTop = 0;
  get('lab-reset').disabled = !edits.has(i);
  view = 'rows';
  setMode(setting);
}

function open(i, setting, pg = false) {
  if (!lab.open) lab.showModal();
  lab.scrollTop = 0;
  postgres.checked = pg;
  select(i, setting);
}

function route() {
  const match = location.hash.match(/^#try-(\d+)(?:-(base|off))?(-pg)?$/);
  if (match && examples[Number(match[1]) - 1]) open(Number(match[1]) - 1, match[2] || 'on', !!match[3]);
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
    const response = await fetch(new URL(file, import.meta.url));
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
  attach(intro, 13);
  attach(first, 0);
  picker.onchange = () => select(picker.selectedIndex, mode);
  postgres.onchange = () => setMode(mode);
  for (const button of engines) button.onclick = () => setMode(button.dataset.engine);
  for (const button of views) button.onclick = () => {
    view = button.dataset.view;
    render();
    revealOutput();
  };
  editor.oninput = edited;
  editor.onkeydown = event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      runFromEditor();
    }
  };
  get('lab-run').onclick = runFromEditor;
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
