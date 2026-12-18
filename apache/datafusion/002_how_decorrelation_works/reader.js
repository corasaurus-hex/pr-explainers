'use strict';

const one = (selector, parent = document) => parent.querySelector(selector);
const all = (selector, parent = document) => [...parent.querySelectorAll(selector)];

function element(tag, className, label) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (label) item.textContent = label;
  return item;
}

function announceIn(container) {
  const live = element('span', 'heading-announcement');
  live.setAttribute('role', 'status');
  container.append(live);
  return message => { live.textContent = message; };
}

const routes = new Map();

// The source HTML reads in order with no script. Hide alternatives only
// after their controls are available.
for (const block of all('.choice')) {
  const panels = all('[data-option]', block);
  const bar = element('div', 'switches');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', block.dataset.label);
  const announce = announceIn(block);
  const buttons = panels.map((panel, index) => {
    const button = element('button', '', panel.dataset.option);
    button.addEventListener('click', () => {
      choose(index);
      const summary = one('h4, p, .chips', panel);
      announce(button.textContent + '. ' + (summary?.innerText || ''));
      if (bar.getBoundingClientRect().bottom > innerHeight - 165) {
        bar.scrollIntoView({ block: 'start' });
      }
    });
    for (const target of all('details[id]', panel)) {
      routes.set('#' + target.id, () => {
        choose(index);
        target.open = true;
        target.scrollIntoView({ block: 'start' });
      });
    }
    bar.append(button);
    return button;
  });
  function choose(index) {
    panels.forEach((panel, i) => {
      panel.hidden = i !== index;
      buttons[i].setAttribute('aria-pressed', String(i === index));
    });
  }
  block.insertBefore(bar, panels[0]);
  block.classList.add('enhanced');
  choose(0);
}

const reduced = matchMedia('(prefers-reduced-motion: reduce)');

// The downloadable drawing and the moving nodes share one set of coordinates.
for (const drawing of all('figure .drawing')) {
  const img = one('img', drawing.parentNode);
  const source = one('[data-source] code', drawing).textContent;
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  if (svg.localName !== 'svg') continue;
  one('title', svg).remove();
  svg.removeAttribute('aria-labelledby');
  svg.setAttribute('aria-label', img.alt);
  img.replaceWith(document.importNode(svg, true));
}

function moveOperations(from, to) {
  if (reduced.matches || !Element.prototype.animate) return;
  const previous = new Map(all('g[data-op]', from).map(g => [g.dataset.op, g]));
  for (const node of all('g[data-op]', to)) {
    const before = previous.get(node.dataset.op);
    if (!before) continue;
    const start = before.getAttribute('transform');
    const end = node.getAttribute('transform');
    if (start === end) continue;
    const translate = s => s.replace(/(\d+) (\d+)/, '$1px, $2px');
    node.animate([{ transform: translate(start) }, { transform: translate(end) }],
                 { duration: 460, easing: 'cubic-bezier(.22,.62,.28,1)' });
  }
}

for (const sequence of all('.sequence')) {
  const frames = all('.frame', sequence);
  const steps = element('div', 'steps');
  const bar = element('div', 'pager');
  const title = element('span', 'step-name', sequence.dataset.title);
  const previous = element('button', '', '← Back');
  const position = element('span', 'current');
  const next = element('button');
  const track = element('div', 'track');
  track.setAttribute('aria-hidden', 'true');
  const dots = frames.map(() => track.appendChild(element('span')));
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', sequence.dataset.title);
  bar.append(title, previous, position, next);
  steps.append(bar, track);
  const announce = announceIn(steps);
  let current = 0;

  function show(index, animate) {
    const last = frames[current];
    const showSQL = one('.step-code', last).open;
    current = index;
    one('.step-code', frames[index]).open = showSQL;
    frames.forEach((frame, i) => {
      frame.hidden = i !== index;
      dots[i].className = i < index ? 'done' : i === index ? 'now' : '';
    });
    position.textContent = 'Step ' + (index + 1) + ' of ' + frames.length;
    const moveFocus = index === 0 && document.activeElement === previous;
    previous.disabled = index === 0;
    next.textContent = index === frames.length - 1 ? 'Restart' : 'Next →';
    const frame = frames[index];
    if (animate) {
      if (Math.abs(frames.indexOf(last) - index) === 1) moveOperations(last, frame);
      announce(position.textContent + '. ' + one('h3', frame).innerText + '. ' +
        one('p', frame).innerText);
    }
    if (moveFocus) next.focus({ preventScroll: true });
  }

  function go(index) {
    show(index, true);
    history.replaceState(null, '', '#' + frames[index].id);
    const box = sequence.getBoundingClientRect();
    if (box.top < one('.mast').offsetHeight || box.bottom > innerHeight) {
      sequence.scrollIntoView({ block: 'start' });
    }
  }

  frames.forEach((frame, i) => routes.set('#' + frame.id, () => {
    show(i, false);
    sequence.scrollIntoView({ block: 'start' });
  }));
  previous.addEventListener('click', () => go(current - 1));
  next.addEventListener('click', () => go((current + 1) % frames.length));
  sequence.prepend(steps);
  sequence.classList.add('enhanced');
  show(0, false);
}

function followLink() {
  const requested = routes.get(location.hash);
  if (requested) return requested();
  const target = document.getElementById(location.hash.slice(1));
  if (target?.matches('details')) {
    target.open = true;
    target.scrollIntoView({ block: 'start' });
  }
}
addEventListener('hashchange', followLink);
addEventListener('load', followLink);
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (link && link.hash === location.hash) {
    event.preventDefault();
    if (routes.has(link.hash)) followLink();
    else {
      const target = document.getElementById(link.hash.slice(1));
      if (target?.matches('details')) target.open = true;
      target?.scrollIntoView({ block: 'start' });
    }
  }
});

const contents = one('#contents');
const jump = one('.jump');
let menu;
if (window.HTMLDialogElement) {
  menu = element('dialog');
  menu.setAttribute('aria-label', 'Contents');
  const banner = element('div', 'dialog-top');
  const close = element('button', 'close', 'Close');
  const nav = contents.cloneNode(true);
  nav.removeAttribute('id');
  nav.removeAttribute('tabindex');
  banner.append(element('strong', '', 'Contents'), close);
  menu.append(banner, nav);
  document.body.append(menu);
  document.body.classList.add('mobile-nav');
  jump.setAttribute('aria-haspopup', 'dialog');
  jump.addEventListener('click', e => {
    e.preventDefault();
    menu.showModal();
    one('[aria-current]', menu)?.scrollIntoView({ block: 'center' });
  });
  close.addEventListener('click', () => menu.close());
  menu.addEventListener('click', e => {
    if (e.target.closest('a')) menu.close();
  });
}

const chapters = all('.chapter');
const progress = one('#progress');
let active;
function updateLocation() {
  const current = chapters.findLast(c => c.getBoundingClientRect().top <= innerHeight * .35);
  progress.style.transform = 'scaleX(' + (scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)) + ')';
  if (active === current) return;
  active = current;
  for (const nav of [contents, menu].filter(Boolean)) {
    one('a[aria-current]', nav)?.removeAttribute('aria-current');
    if (!active) continue;
    const item = one('a[href="#' + active.id + '"]', nav);
    item.setAttribute('aria-current', 'location');
    if (nav === contents && !contents.matches(':hover, :focus-within')) {
      const y = item.offsetTop - contents.scrollTop;
      if (y < 0 || y + item.offsetHeight > contents.clientHeight) {
        contents.scrollTop = item.offsetTop - contents.clientHeight / 2;
      }
    }
  }
}
addEventListener('scroll', updateLocation, {passive: true});
addEventListener('resize', updateLocation);
updateLocation();

const sqlToken = /('[^']*'|\b(?:SELECT|FROM|CASE|WHEN|THEN|ELSE|END|WHERE|EXISTS|ORDER|BY|ASC|DESC|GROUP|AS|AND|OR|INNER|LEFT|SEMI|CROSS|LATERAL|JOIN|ON|NOT|IN|WITH|OVER|PARTITION|NULLS|LAST|HAVING|UNION|ALL|IS|NULL|CREATE|TABLE|VALUES|SET|DISTINCT|LIMIT)\b)/g;
// Only add a tab stop when a keyboard reader needs to scroll the example.
const sqlOverflow = new ResizeObserver(entries => {
  for (const { target } of entries) {
    if (target.scrollWidth > target.clientWidth) target.tabIndex = 0;
    else target.removeAttribute('tabindex');
  }
});
for (const code of all('.sql code')) {
  const parts = code.textContent.split(sqlToken);
  code.replaceChildren(...parts.map((part, i) => i % 2
    ? element('span', part.startsWith("'") ? 'value' : 'kw', part)
    : part));
  sqlOverflow.observe(code.parentElement);
}
