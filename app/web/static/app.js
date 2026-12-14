// Receipts — the screens.
// Four tabs (Home, Spending, Stats, Prices) around a "+" that scans a receipt or adds an expense by hand.
// Everything else opens as a sheet from the bottom: correcting a receipt, the budget, fixed costs,
// who owes whom, placing a shop on the map.
import { h, won, money, currency, setCurrency, parseWon, amountInput, tidyAmount,isoDay, shiftDay, ordinal, plural, dayLabel, shortDay, longDay, monthName, monthShort, yearOf, qtyText, matcher } from './util.js';
import { icon } from './icons.js';
import { columnChart, stackedChart, seriesTable, stackTable, barList, splitBar, lineChart, meter, balanceBar } from './charts.js';
import { createMap, setKakaoKey } from './map.js';

const root = document.getElementById('app');
// What the household called the app, and which icon it has: both written into the page by the server.
const APP_NAME = document.documentElement.dataset.name || 'Receipts';
const ICON_V = document.documentElement.dataset.iconv || '1';
const state = {
  me: null,
  cache: new Map(),
  scroll: new Map(),
  scans: [],
  period: 'month',
  from: '',
  to: '',
  payer: 0,
  store: '',
  category: '',
  showRows: false,
  showShops: false,
  statsView: 'charts',
  timeMode: 'total',
  mapShop: '',
  receiptQuery: '',
  receiptPayer: 0,
  receiptFlagged: false,
  priceQuery: '',
  priceCategory: '',
  openCats: new Set(),
  openGroups: new Set(),
  showTable: false,
  installPrompt: null,
};

// ---------- talking to the server ----------

class AppError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function call(method, path, body) {
  const options = { method, headers: { 'X-Requested-With': 'receipts-app' }, credentials: 'same-origin' };
  if (body instanceof FormData) options.body = body;
  else if (body !== undefined) { options.headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(body); }
  let response;
  try { response = await fetch(path, options); } catch {
    throw new AppError('offline', "Can't reach home. If you use Tailscale, open it and switch it on, then try again.");
  }
  let data = null;
  if ((response.headers.get('content-type') || '').includes('json')) data = await response.json().catch(() => null);
  if (response.status === 401 && path !== '/api/login') {
    if (state.me) { state.me = null; showLogin('Sign in again to continue.'); }
    throw new AppError('auth', 'Sign in again to continue.');
  }
  if (!response.ok) throw new AppError('http', (data && typeof data.detail === 'string' && data.detail) || 'Something went wrong. Try again.');
  return data;
}
const api = { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p) };

// ---------- small shared pieces ----------

const todayIso = () => isoDay(new Date());
const personIndex = (id) => state.me.people.findIndex((p) => p.id === id);
const personClass = (id) => ['p1', 'p2'][personIndex(id)] || '';
const personColor = (id) => ['var(--p1)', 'var(--p2)'][personIndex(id)] || 'var(--s-other)';
const personInk = (id) => ['var(--p1-ink)', 'var(--p2-ink)'][personIndex(id)] || 'var(--ink)';
const personDot = (id) => h('span.dot8', { class: personClass(id) });

// Everyone shows up as their initial in their own colour, or as the emoji they picked under "Your picture".
function avatar(id, size = 32, tag = 'span') {
  const person = state.me.people.find((p) => p.id === id);
  const name = person ? person.name : '';
  const emoji = (person && person.avatar) || '';
  return h(`${tag}.av`, { class: `${personClass(id)}${emoji ? ' emoji' : ''}`, style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * (emoji ? 0.56 : 0.42))}px` } },
    emoji || name.charAt(0).toUpperCase() || '?');
}
function moreButton() {
  const button = avatar(state.me.user.id, 40, 'button');
  button.type = 'button';
  button.setAttribute('aria-label', 'Budget, fixed costs and settings');
  button.addEventListener('click', openMore);
  return button;
}

// Every category keeps one colour and one icon, wherever it shows up.
const catInfo = (name) => state.me.categories.find((c) => c.name === name) || { name, slot: 0, icon: 'dots' };
const catColor = (name) => `var(--c${catInfo(name).slot})`;
function catTile(name, fallback = 'receipt') {
  if (!name) return h('span.cat.plain', { 'aria-hidden': 'true' }, icon(fallback, 22));
  const c = catInfo(name);
  return h('span.cat', { class: c.slot ? `s${c.slot}` : '', 'aria-hidden': 'true' }, icon(c.icon, 22));
}

let toastTimer;
function toast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
}

// Sheets slide up from the bottom. Each one is also a step in the phone's history,
// so Android's back button closes the sheet instead of leaving the screen behind it.
const sheets = [];
let sheetSeq = Date.now(); // never the same number twice, even after the page is reloaded with a sheet open
function openSheet(build, { full = false } = {}) {
  const layer = document.getElementById('layer');
  const entry = { id: ++sheetSeq, after: null, gone: false };
  const onKey = (e) => { if (e.key === 'Escape' && sheets[sheets.length - 1] === entry) close(); };
  entry.remove = () => {
    if (entry.gone) return;
    entry.gone = true;
    document.removeEventListener('keydown', onKey);
    scrim.remove();
    const at = sheets.indexOf(entry);
    if (at >= 0) sheets.splice(at, 1);
    if (!sheets.length) document.body.style.overflow = '';
  };
  // close(fn): fn runs once the sheet has really gone, which is the moment to open the next one or move on.
  const close = (after) => {
    const then = typeof after === 'function' ? after : null;
    if (entry.gone) { if (then) then(); return; }
    if (history.state && history.state.sheet === entry.id) { entry.after = then; history.back(); }
    else { entry.remove(); if (then) then(); }
  };
  const sheet = h('div.sheet', { class: full ? 'full' : '', role: 'dialog', 'aria-modal': 'true' });
  const scrim = h('div.scrim', { onclick: (e) => { if (e.target === scrim) close(); } }, sheet);
  sheet.append(...[].concat(build(close)).filter(Boolean));
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
  history.pushState({ sheet: entry.id }, '');
  sheets.push(entry);
  layer.append(scrim);
  return close;
}
function dropSheets(keep = 0) {
  // What comes next (often another sheet) starts only after the closing ones are all gone.
  const next = [];
  while (sheets.length && sheets[sheets.length - 1].id > keep) {
    const entry = sheets[sheets.length - 1];
    entry.remove();
    if (entry.after) { next.push(entry.after); entry.after = null; }
  }
  next.forEach((then) => then());
}

const sheetHead = (title, close) => h('div.sheet-head', h('h2', title), h('button.iconbtn', { type: 'button', 'aria-label': 'Close', onclick: () => close() }, icon('x')));

function busy(button, label) {
  const before = [...button.childNodes];
  button.setAttribute('aria-busy', 'true');
  button.replaceChildren(h('span.spinner'), label);
  return () => { button.removeAttribute('aria-busy'); button.replaceChildren(...before); };
}

// ---------- form pieces ----------

const field = (label, control, hint) => h('div.field', h('label', { htmlFor: control.id || (control.querySelector('input, select') || {}).id }, label), control, hint ? h('p.field-hint', hint) : null);
const amountBox = (input) => h('div.amountwrap', h('span.cur', { 'aria-hidden': 'true' }, currency()), input);
const selectBox = (select) => h('div.selectwrap', select, icon('down', 20));
const option = (value, text, selected) => h('option', { value: String(value), selected: Boolean(selected) }, text);

function segmented(label, options, initial, onchange, slim = false) {
  let value = initial;
  const node = h('div.segmented', { class: slim ? 'slim' : '', role: 'group', 'aria-label': label });
  const draw = () => node.replaceChildren(...options.map(([v, text, lead]) => h('button', { type: 'button', class: v === value ? 'on' : '', 'aria-pressed': String(v === value),
    onclick: () => { if (v === value) return; value = v; draw(); if (onchange) onchange(v); } }, lead || null, text)));
  draw();
  return { node, get value() { return value; } };
}

function categoryPicker(initial) {
  let value = initial || '';
  const node = h('div.chips.wrap', { role: 'group', 'aria-label': 'Category' });
  const draw = () => node.replaceChildren(...state.me.categories.map((c) => h('button.chip', { type: 'button', class: c.name === value ? 'on' : '', 'aria-pressed': String(c.name === value),
    onclick: () => { value = value === c.name ? '' : c.name; draw(); } }, h('span.swatch', { style: { background: `var(--c${c.slot})` } }), c.name)));
  draw();
  return { node, get value() { return value; } };
}

function toggleRow(label, initial, onchange) {
  let on = initial;
  const button = h('button.switchrow', { type: 'button', role: 'switch', 'aria-checked': String(on), onclick: () => { on = !on; button.setAttribute('aria-checked', String(on)); onchange(on); } }, h('span', label), h('span.switch'));
  return button;
}

const paidByControl = (initial) => segmented('Paid by', state.me.people.map((p) => [p.id, p.name, personDot(p.id)]), initial);
const splitControl = (initial) => segmented('Split', [[false, 'Shared'], [true, 'Just mine']], Boolean(initial));

// ---------- rows ----------

const markOf = (iconName, title, warn = false) => h('span.mark', { class: warn ? 'warn' : '', title, role: 'img', 'aria-label': title }, icon(iconName, 14));

function receiptRow(r, { found = null, flagged = false } = {}) {
  return h('a.row.tiled', { href: `#/receipt/${r.id}` },
    catTile(r.category, r.manual ? 'pencil' : 'receipt'),
    h('span.row-main',
      h('span.row-title', r.store),
      // Typed in by hand at a shop: the shop is the title, like a receipt from there, and this says what it was.
      r.what && r.what !== r.store ? h('span.row-sub.wrap', r.what) : null,
      h('span.row-sub', dayLabel(r.date), ' · ', personDot(r.paidById), r.paidBy,
        r.personal ? markOf('person', 'Just mine') : null,
        r.fixed ? markOf('repeat', 'Every month') : null),
      found ? h('span.row-found', icon('search', 14), found) : null),
    flagged ? markOf('warn', 'To check', true) : null,
    h('span.row-amount', money(r.amount)));
}

const emptyState = (iconName, title, body, action) => h('div.card.empty', icon(iconName, 34), h('h2', title), h('p', body), action);

// ---------- theme ----------

function applyTheme() {
  const choice = localStorage.getItem('theme') || 'auto';
  if (choice === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', choice);
  const page = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
  document.querySelector('meta[name="theme-color"]').setAttribute('content', page || '#f3f1ea');
}

// ---------- sign in ----------

function showLogin(message) {
  stopPolling();
  dropSheets();
  const username = h('input.input', { type: 'text', id: 'username', name: 'username', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
  const password = h('input.input', { type: 'password', id: 'password', name: 'password', autocomplete: 'current-password' });
  const error = h('p.formerror', { role: 'alert' }, message || '');
  const button = h('button.btn', { type: 'submit' }, 'Sign in');
  const form = h('form.login', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (!username.value.trim() || !password.value) { error.textContent = 'Enter your username and password.'; return; }
    const idle = busy(button, 'Signing in…');
    try {
      state.me = await api.post('/api/login', { username: username.value.trim(), password: password.value });
      state.cache.clear();
      location.hash = '#/home';
      start();
    } catch (err) {
      error.textContent = err.message;
      idle();
    }
  } },
    h('img', { src: `/icons/icon-192.png?v=${ICON_V}`, alt: '' }),
    h('h1', APP_NAME),
    h('p.lede', 'Sign in with your username and password.'),
    h('div.field', h('label', { htmlFor: 'username' }, 'Username'), username),
    h('div.field', h('label', { htmlFor: 'password' }, 'Password'), password),
    error,
    button);
  root.replaceChildren(form);
}

// ---------- frame and routing ----------

const TABS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'receipts', label: 'Spending', icon: 'receipt' },
  null,
  { id: 'stats', label: 'Stats', icon: 'chart' },
  { id: 'prices', label: 'Prices', icon: 'tag' },
];

function buildFrame() {
  root.replaceChildren(
    h('main', { id: 'view' }),
    h('nav.tabs', { 'aria-label': 'Sections' }, TABS.map((t) => (t
      ? h('a.tab', { href: `#/${t.id}`, 'data-tab': t.id }, h('span.tab-pill', icon(t.icon)), h('span', t.label))
      : h('button.tab-add', { type: 'button', 'aria-label': 'Add a receipt or an expense', onclick: openAdd }, icon('plus', 28))))),
    h('div', { id: 'layer' }),
    h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }));
}

function parseRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  const slash = hash.indexOf('/');
  const name = slash < 0 ? hash : hash.slice(0, slash);
  let arg = null;
  if (slash >= 0) { try { arg = decodeURIComponent(hash.slice(slash + 1)); } catch { arg = hash.slice(slash + 1); } }
  return { name: name || 'home', arg, key: hash || 'home' };
}

let renderSeq = 0;
let currentKey = null;
let currentUrl = null;

async function render() {
  if (!state.me) return;
  const route = parseRoute();
  const view = VIEWS[route.name] || VIEWS.home;
  const seq = ++renderSeq;
  const viewEl = document.getElementById('view');
  const url = view.url(route);
  const moved = currentKey !== route.key;
  if (moved && currentKey) state.scroll.set(currentKey, window.scrollY);
  currentKey = route.key;
  currentUrl = url;
  document.querySelectorAll('.tab').forEach((t) => {
    const on = t.dataset.tab === view.tab;
    t.classList.toggle('on', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  const cached = state.cache.get(url);
  if (cached) viewEl.replaceChildren(view.draw(cached.data, route));
  else if (moved || !viewEl.firstChild) viewEl.replaceChildren(h('div.loading', h('span.spinner')));
  else viewEl.classList.add('refreshing');
  if (moved) window.scrollTo(0, state.scroll.get(route.key) || 0);
  try {
    const data = await api.get(url);
    if (seq !== renderSeq) return;
    const text = JSON.stringify(data);
    if (!cached || cached.text !== text) {
      state.cache.set(url, { data, text });
      const y = window.scrollY;
      viewEl.replaceChildren(view.draw(data, route));
      window.scrollTo(0, y);
    }
  } catch (err) {
    if (seq !== renderSeq || err.kind === 'auth') return;
    if (cached) toast(err.message);
    else viewEl.replaceChildren(h('div.page', emptyState('alert', "This didn't load", err.message, h('button.btn', { type: 'button', onclick: render }, 'Try again'))));
  } finally {
    if (seq === renderSeq) viewEl.classList.remove('refreshing');
  }
}

function redraw() {
  const route = parseRoute();
  const view = VIEWS[route.name] || VIEWS.home;
  const cached = state.cache.get(currentUrl);
  if (cached) document.getElementById('view').replaceChildren(view.draw(cached.data, route));
}

// After something was changed: forget what was loaded and show the screen afresh.
function refresh() {
  state.cache.clear();
  render();
}

function goBack(fallback) {
  if (history.length > 1) history.back(); else location.hash = fallback;
}
const backBar = (fallback, right) => h('div.backbar', h('button.backlink', { type: 'button', onclick: () => goBack(fallback) }, icon('back'), 'Back'), right);

// ---------- home ----------

function heroNote(d) {
  if (d.previous.total > 0 && d.month.count > 0) {
    const diff = d.month.total - d.previous.toDate;
    const earlier = `at this point in ${monthName(d.previous.from)}`;
    if (diff < 0) return h('p.hero-note.good', icon('arrowDown', 16), `${won(-diff)} less than ${earlier}`);
    if (diff > 0) return h('p.hero-note', icon('arrowUp', 16), `${won(diff)} more than ${earlier}`);
    return h('p.hero-note', `Same as ${earlier}`);
  }
  return h('p.hero-note', d.month.count ? `${plural(d.month.count, 'receipt')} so far` : 'Nothing yet this month');
}

function budgetLine(b, current = true) {
  const days = !current ? '' : b.daysLeft === 0 ? ' · last day' : ` · ${plural(b.daysLeft, 'day')} to go`;
  return h('span.budget-line',
    h('b', { class: b.left < 0 ? 'over' : '' }, money(Math.abs(b.left)), b.left < 0 ? ' over' : ' left'),
    h('span', `of ${won(b.limit)}${days}`));
}

function installCard() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (standalone || localStorage.getItem('installHintDismissed')) return null;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const dismiss = () => { localStorage.setItem('installHintDismissed', '1'); card.remove(); };
  const action = state.installPrompt
    ? h('button.smallbtn', { type: 'button', onclick: async () => { const prompt = state.installPrompt; state.installPrompt = null; prompt.prompt(); await prompt.userChoice.catch(() => null); dismiss(); } }, 'Install')
    : null;
  const card = h('div.status',
    h('span.status-icon', icon('phone')),
    h('div.status-main',
      h('p.status-title', `Put ${APP_NAME} on your home screen`),
      h('p.status-sub', state.installPrompt ? 'It opens full screen, like any other app.'
        : ios ? 'In Safari, tap Share, then Add to Home Screen.'
          : 'Open the browser menu, then choose Install app or Add to Home screen.')),
    action,
    h('button.iconbtn', { type: 'button', 'aria-label': 'Dismiss', onclick: dismiss }, icon('x', 20)));
  return card;
}

function scanCards() {
  return state.scans.map((s) => {
    const dismiss = h('button.iconbtn', { type: 'button', 'aria-label': 'Dismiss', onclick: async () => {
      state.scans = state.scans.filter((x) => x.id !== s.id);
      drawScans();
      api.post(`/api/scans/${s.id}/dismiss`).catch(() => {});
    } }, icon('x', 20));
    if (s.status === 'done') {
      return h('div.status.done',
        h('span.status-icon', icon('check')),
        h('a.status-main', { href: `#/receipt/${s.receipt.id}` },
          h('p.status-title', `${s.receipt.store} · ${won(s.receipt.amount)}`),
          h('p.status-sub', `Added. ${plural(s.receipt.items, 'item')} read. Tap to check.`)),
        dismiss);
    }
    if (s.status === 'failed') {
      return h('div.status.failed',
        h('span.status-icon', icon('alert')),
        h('div.status-main',
          h('p.status-title', "This receipt couldn't be read"),
          h('p.status-sub', 'Scan it again with a sharper, well-lit photo.')),
        dismiss);
    }
    return h('div.status',
      h('span.status-icon', h('span.spinner')),
      h('div.status-main',
        h('p.status-title', 'Reading your receipt…'),
        h('p.status-sub', s.slow ? 'Taking longer than usual. It keeps going if you close the app.' : 'About a minute. You can close the app.')),
      s.slow ? dismiss : null);
  });
}

function drawScans() {
  const slot = document.getElementById('scan-status');
  if (slot) slot.replaceChildren(...scanCards());
}

function balanceCard(b) {
  if (!b) return null;
  const pair = b.people.length === 2 ? b.people : [b.people.find((p) => p.id === b.from.id), b.people.find((p) => p.id === b.to.id)];
  const [left, right] = pair;
  const even = b.amount === 0;
  const who = (p, align) => h('span', { style: { textAlign: align } }, h('b', p.name), `paid ${won(p.paid)}`);
  return h('section.card',
    h('div.card-head', h('h2', 'Balance'), h('button.linkbtn', { type: 'button', onclick: openBalance }, 'See how', icon('next', 16))),
    even ? [h('p.bal-amount', "You're even"), h('p.bal-sentence', 'Nothing to settle right now.')]
      : [h('p.bal-sentence', `${b.from.name} owes ${b.to.name}`), h('p.bal-amount', money(b.amount))],
    balanceBar({ left: avatar(left.id, 32), right: avatar(right.id, 32), owedSide: even ? null : (b.to.id === left.id ? 'left' : 'right'),
      fraction: b.amount / Math.max(left.share, 1), color: personColor(b.to.id) }),
    h('div.bal-people', who(left, 'left'), who(right, 'right')),
    state.me.canWrite ? h('div.btnpair',
      even ? null : h('button.btn.quiet.slim', { type: 'button', onclick: () => openSettle(b) }, 'Settle up'),
      h('button.btn.quiet.slim', { type: 'button', onclick: () => openTransfer(b) }, icon('swap', 18), 'Add a payment')) : null);
}

// A nudge on Home when a category has passed its limit or is about to (the whole budget is in the card above).
function budgetAlert(b) {
  if (!b || !b.categories) return null;
  const over = b.categories.filter((c) => c.limit > 0 && c.spent > c.limit);
  const near = b.categories.filter((c) => c.limit > 0 && c.spent <= c.limit && c.spent >= c.limit * 0.85);
  const all = [...over, ...near];
  if (!all.length) return null;
  const count = (n) => (n === 1 ? '1 category' : `${n} categories`);
  const days = b.daysLeft === 0 ? 'last day' : `${plural(b.daysLeft, 'day')} to go`;
  let title;
  let sub;
  if (all.length === 1) {
    const c = all[0];
    title = over.length ? `${c.name} is over its limit` : `${c.name} is close to its limit`;
    sub = `${over.length ? `${won(c.spent - c.limit)} over ${won(c.limit)}` : `${won(c.limit - c.spent)} left of ${won(c.limit)}`} · ${days}`;
  } else {
    title = over.length ? `${count(over.length)} over the limit${near.length ? `, ${near.length} close` : ''}` : `${count(near.length)} close to the limit`;
    sub = all.slice(0, 3).map((c) => (c.spent > c.limit ? `${c.name} ${won(c.spent - c.limit)} over` : `${c.name} ${won(c.limit - c.spent)} left`)).join(' · ');
  }
  const open = () => { state.statsView = 'charts'; state.period = 'month'; state.payer = 0; state.store = ''; state.category = ''; location.hash = '#/stats'; };
  return h('button.status.warn', { type: 'button', onclick: open },
    h('span.status-icon', icon('gauge')),
    h('div.status-main', h('p.status-title', title), h('p.status-sub', sub)),
    icon('next', 18));
}

function drawHome(d) {
  const first = state.me.user.name.split(' ')[0];
  const parts = d.payers.map((p) => ({ name: p.name, value: p.total, color: personColor(p.id) }));
  const b = d.budget;
  const hasBudget = b && b.limit > 0;
  const budget = hasBudget
    ? h('button.budget-tap', { type: 'button', onclick: openBudget, 'aria-label': 'Monthly budget. Tap to change it.' },
      budgetLine(b), meter({ spent: b.spent, limit: b.limit, pace: b.pace }),
      b.spent !== d.month.total ? h('span.muted', `Fixed costs are left out: ${won(b.spent)} counts toward the budget.`) : null)
    : state.me.canWrite ? h('button.budget-set', { type: 'button', onclick: openBudget }, icon('gauge', 18), 'Set a monthly budget') : null;
  const hero = h('section.slip',
    h('p.hero-label', `Spent in ${monthName(d.month.from)}`),
    h('p.hero-number', money(d.month.total)),
    heroNote(d),
    parts.length > 1 && d.month.total > 0 ? splitBar(parts) : null,
    budget ? h('hr.slip-rule') : null,
    budget);
  const check = d.toCheck ? h('a.status.warn', { href: '#/check' },
    h('span.status-icon', icon('warn')),
    h('div.status-main',
      h('p.status-title', `${plural(d.toCheck, 'receipt')} to check`),
      h('p.status-sub', 'A total, a date or a double that looks off')),
    icon('next', 18)) : null;
  const recent = d.recent.length
    ? h('section.card.flush',
      h('div.card-head', h('h2', 'Recent'), h('a', { href: '#/receipts' }, 'All spending', icon('next', 16))),
      h('div.rows', d.recent.map((r) => receiptRow(r))))
    : emptyState('receipt', 'Scan your first receipt', 'Tap + and take a photo. The shop, items and prices appear here in about a minute.');
  return h('div.page',
    h('header.top',
      h('div', h('p.eyebrow', longDay(d.today)), h('h1', `Hi, ${first}`)),
      moreButton()),
    hero,
    budgetAlert(d.budget),
    h('div.stack', { id: 'scan-status' }, scanCards()),
    d.receiptCount ? balanceCard(d.balance) : null,
    check,
    recent,
    installCard());
}

// ---------- spending (the list of receipts and expenses) ----------

function drawReceipts(d) {
  const list = h('div.stack');
  const chips = h('div.chips', { role: 'group', 'aria-label': 'Filters' });
  const flagged = new Set(d.flagged || []);
  const fill = () => {
    const q = state.receiptQuery.trim();
    const matches = matcher(q);
    // A receipt is found by its shop, or by anything bought on it; then the row says which item matched.
    const found = new Map();
    const shown = d.receipts.filter((r) => {
      if (state.receiptPayer && r.paidById !== state.receiptPayer) return false;
      if (state.receiptFlagged && !flagged.has(r.id)) return false;
      if (!q || matches(r.store, r.storeRaw, r.note)) return true;
      const item = (r.search || '').split('\n').find((line) => matches(line));
      if (item) found.set(r.id, item);
      return Boolean(item);
    });
    const chip = (label, on, onclick, lead) => h('button.chip', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), onclick }, lead || null, label);
    chips.replaceChildren(
      chip('Everyone', !state.receiptPayer, () => { state.receiptPayer = 0; fill(); }),
      ...state.me.people.map((p) => chip(p.name, state.receiptPayer === p.id, () => { state.receiptPayer = p.id; fill(); }, personDot(p.id))),
      flagged.size || state.receiptFlagged ? chip(`To check (${flagged.size})`, state.receiptFlagged, () => { state.receiptFlagged = !state.receiptFlagged; fill(); }, icon('warn', 16)) : '');
    if (!shown.length) {
      list.replaceChildren(d.receipts.length
        ? emptyState('search', 'Nothing matches', 'Try a shop or an item, in English or Korean.')
        : emptyState('receipt', 'Nothing here yet', 'Tap + to scan a receipt or add an expense by hand.'));
      return;
    }
    const groups = new Map();
    shown.forEach((r) => { const key = r.date.slice(0, 7); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(r); });
    list.replaceChildren(...[...groups.values()].flatMap((rows) => [
      h('div.group-head', h('span', `${monthName(rows[0].date)} ${yearOf(rows[0].date)}`), h('span', won(rows.reduce((sum, r) => sum + r.amount, 0)))),
      h('section.card.flush', h('div.rows', rows.map((r) => receiptRow(r, { found: found.get(r.id), flagged: flagged.has(r.id) })))),
    ]));
  };
  const search = h('input.input', { type: 'search', placeholder: 'Shop or item · English or 한국어', 'aria-label': 'Search by shop or item, in English or Korean', value: state.receiptQuery, autocomplete: 'off', oninput: (e) => { state.receiptQuery = e.target.value; fill(); } });
  fill();
  return h('div.page',
    h('header.top', h('h1', 'Spending'), moreButton()),
    d.receipts.length ? h('div.filters', h('div.search', icon('search', 20), search), chips) : null,
    list);
}

function openPhotos(ids) {
  const viewer = h('div.viewer', { role: 'dialog', 'aria-label': 'Receipt photo', onclick: (e) => { if (e.target === viewer) viewer.remove(); } },
    ids.map((id, i) => h('img', { src: `/api/photo/${id}?w=1600`, alt: ids.length > 1 ? `Photo ${i + 1} of the receipt` : 'Photo of the receipt' })),
    h('button.iconbtn', { type: 'button', 'aria-label': 'Close', onclick: () => viewer.remove() }, icon('x')));
  document.getElementById('layer').append(viewer);
}

function confirmDelete(r, word = 'receipt') {
  openSheet((close) => {
    const button = h('button.btn.danger', { type: 'button', onclick: async () => {
      const idle = busy(button, 'Deleting…');
      try {
        await api.del(`/api/receipts/${r.id}`);
        state.cache.clear();
        close(() => { toast(word === 'receipt' ? 'Receipt deleted' : 'Expense deleted'); if (parseRoute().name === 'receipt') goBack('#/receipts'); else render(); });
      } catch (err) {
        idle();
        close(() => toast(err.message));
      }
    } }, `Delete ${word}`);
    return [
      sheetHead(`Delete this ${word}?`, close),
      h('p.lede', `${r.store}, ${won(r.amount)}. It leaves your totals${word === 'receipt' ? ' and price history' : ''}, and it can't be brought back.`),
      button,
      h('button.btn.quiet', { type: 'button', onclick: () => close() }, 'Keep it'),
    ];
  });
}

function reasonText(reason, r) {
  if (reason.kind === 'future') return `Dated ${shortDay(r.date)} ${yearOf(r.date)}, in the future`;
  if (reason.kind === 'missing') return `Items add up to ${won(reason.amount)} less than the total`;
  if (reason.kind === 'noitems') return 'No items were read';
  return 'Same shop, date and total as another receipt';
}

async function markReceipt(id, body, done, button) {
  const idle = button ? busy(button, 'Saving…') : null;
  try {
    await api.post(`/api/receipts/${id}/mark`, body);
    toast(done);
    refresh();
  } catch (err) {
    if (idle) idle();
    toast(err.message);
  }
}

function openTwins(d) {
  openSheet((close) => [
    sheetHead('Same receipt twice?', close),
    h('p.sheet-note', `${plural(d.twins.length + 1, 'receipt')} with the same shop, date and total. If one was scanned twice, delete the extra one.`),
    h('section.card.flush', h('div.rows',
      h('div.row.tiled', catTile(d.category), h('span.row-main', h('span.row-title', 'This one'), h('span.row-sub', dayLabel(d.date), ' · ', personDot(d.paidById), d.paidBy, ' · ', plural(d.lines.length, 'item'))), h('span.row-amount', money(d.amount))),
      d.twins.map((t) => h('button.row.tiled', { type: 'button', onclick: () => close(() => { location.hash = `#/receipt/${t.id}`; }) },
        catTile(t.category), h('span.row-main', h('span.row-title', 'The other one'), h('span.row-sub', dayLabel(t.date), ' · ', personDot(t.paidById), t.paidBy, ' · ', plural(t.items, 'item'))),
        h('span.row-amount', money(t.amount)), icon('next', 18))))),
    state.me.canWrite ? h('button.btn.danger', { type: 'button', onclick: () => close(() => confirmDelete(d, d.manual ? 'expense' : 'receipt')) }, 'Delete this one') : null,
    state.me.canWrite ? h('button.btn.quiet', { type: 'button', onclick: () => close(() => markReceipt(d.id, { notDuplicate: true }, 'Kept both')) }, 'Keep both') : null,
  ]);
}

function reasonBanners(d) {
  const can = state.me.canWrite;
  return d.reasons.map((reason) => {
    const actions = [];
    if (reason.kind === 'duplicate') actions.push(h('button.smallbtn.solid', { type: 'button', onclick: () => openTwins(d) }, 'Compare'));
    else if (can) {
      actions.push(h('button.smallbtn.solid', { type: 'button', onclick: () => openEdit(d) }, reason.kind === 'future' ? 'Fix the date' : reason.kind === 'noitems' ? 'Add items' : 'Fix'));
      if (reason.kind !== 'future') actions.push(h('button.smallbtn', { type: 'button', onclick: (e) => markReceipt(d.id, { ok: true }, 'Marked as fine', e.currentTarget) }, 'Looks fine'));
    }
    return h('div.banner.warn', icon('warn', 20),
      h('p.banner-text', reasonText(reason, d),
        reason.kind === 'missing' ? h('small', 'Usually an item the reader missed, or a discount.') : null,
        reason.kind === 'future' ? h('small', 'The date was probably misread.') : null),
      actions.length ? h('div.banner-actions', actions) : null);
  });
}

function drawReceipt(d) {
  const gap = d.amount - d.itemsTotal;
  const can = state.me.canWrite;
  const edit = () => openEdit(d);
  const pill = (content) => (can ? h('button.pill', { type: 'button', onclick: edit }, content) : h('span.pill', content));
  const place = d.place;
  // A shop is placed once for all its receipts; an expense added by hand has a place of its own, if any.
  const placeRow = h('button.status', { type: 'button', onclick: () => openPlace({ receiptId: d.manual ? d.id : null, shop: d.manual ? '' : d.shop, store: d.store, lat: place ? place.lat : null, lon: place ? place.lon : null, online: Boolean(place && place.online) }) },
    h('span.status-icon', icon(place && place.online ? 'globe' : 'pin')),
    h('div.status-main',
      h('p.status-title', !place ? (d.manual ? 'Where was it?' : `Where is ${d.store}?`) : place.online ? 'Online shop' : 'On your map'),
      h('p.status-sub', !place ? (d.manual ? 'Add the shop or place: it then shows like a receipt from there.' : 'Put it on the map once, and every visit shows there.') : place.online ? 'No place on the map.' : (place.label || 'A pin without a name. Tap to pick the shop by name.'))),
    icon('next', 18));
  return h('div.page',
    backBar('#/receipts', can ? h('button.iconbtn', { type: 'button', 'aria-label': d.manual ? 'Edit expense' : 'Edit receipt', onclick: edit }, icon('pencil')) : null),
    h('header.receipt-head',
      h('div.head-main',
        h('h1', d.store),
        d.what ? (d.placeName && d.placeName !== d.store ? h('p.raw', { lang: 'ko' }, d.placeName) : null)
          : d.storeRaw && d.storeRaw !== d.store ? h('p.raw', { lang: 'ko' }, d.storeRaw) : null,
        h('p.figure-number', money(d.amount))),
      d.photos.length ? h('button.photo-thumb', { type: 'button', 'aria-label': d.photos.length > 1 ? `Open the ${d.photos.length} photos` : 'Open the photo', onclick: () => openPhotos(d.photos) },
        h('img', { src: `/api/photo/${d.photos[0]}?w=400`, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(icon('image', 28)) }),
        d.photos.length > 1 ? h('span.photo-count', String(d.photos.length)) : null) : null,
      h('div.meta',
        pill(dayLabel(d.date, true)),
        pill([personDot(d.paidById), `Paid by ${d.paidBy}`]),
        d.personal ? pill([icon('person', 14), 'Just mine']) : null,
        d.fixed ? h('span.pill', icon('repeat', 14), 'Every month') : d.manual ? h('span.pill', icon('pencil', 14), 'Added by hand') : null)),
    d.note ? h('p.note', d.note) : null,
    reasonBanners(d),
    d.lines.length
      ? h('section.card.flush',
        h('div.card-head', h('h2', d.manual ? 'What it was' : plural(d.lines.length, 'item'))),
        h('div.rows', d.lines.map((l) => {
          const inside = [
            catTile(l.category === 'Uncategorized' ? '' : l.category, 'dots'),
            h('span.row-main',
              h('span.row-title.wrap', l.group),
              l.name !== l.group ? h('span.row-sub.wrap', l.name) : null,
              l.korean ? h('span.row-sub.ko', { lang: 'ko' }, l.korean) : null,
              h('span.row-sub', l.category)),
            h('span.row-side',
              h('span.row-amount', money(l.total)),
              l.qty !== 1 ? h('small', `${qtyText(l.qty)} × ${won(l.unit)}`) : null)];
          return d.manual ? h('div.row.tiled', inside) : h('a.row.tiled', { href: `#/product/${encodeURIComponent(l.key)}` }, inside);
        })),
        !d.manual && Math.abs(gap) >= 1 ? h('p.caption', { style: { padding: '0 16px 12px', marginTop: '6px' } }, gap > 0
          ? `The items add up to ${won(d.itemsTotal)}. The receipt total is ${won(gap)} more.`
          : `The items add up to ${won(d.itemsTotal)}. The receipt total is ${won(-gap)} less, usually a discount.`) : null)
      : emptyState('receipt', 'No items were read', 'Only the total was found on this receipt.', can ? h('button.btn', { type: 'button', onclick: edit }, 'Add items') : null),
    placeRow,
    !place && !d.manual ? placeGuess({ shop: d.shop, store: d.store }, true) : null);
}

// ---------- correcting a receipt ----------

function openEdit(d) {
  const manual = d.manual;
  const word = manual ? 'expense' : 'receipt';
  openSheet((close) => {
    const today = todayIso();
    const shop = h('input.input', { type: 'text', id: 'edit-shop', value: d.what || d.storeRaw || d.store, maxlength: 200, autocomplete: 'off' });
    const date = h('input.input', { type: 'date', id: 'edit-date', value: d.date, max: today });
    const total = amountInput(d.amount, { id: 'edit-total' });
    const paid = paidByControl(d.paidById);
    const split = splitControl(d.personal);
    const note = h('input.input', { type: 'text', id: 'edit-note', value: d.note || '', maxlength: 200, placeholder: 'Optional', autocomplete: 'off' });
    const category = categoryPicker(manual && d.lines[0] && d.lines[0].category !== 'Uncategorized' ? d.lines[0].category : '');
    const error = h('p.formerror', { role: 'alert' });
    const rows = d.lines.map((l) => ({ itemId: l.itemId, name: l.name, amount: l.total, category: l.category === 'Uncategorized' ? '' : l.category, korean: l.korean }));
    const list = h('div');
    const sum = h('div.sumline', { 'aria-live': 'polite' });

    const drawSum = () => {
      const items = rows.reduce((n, r) => n + r.amount, 0);
      const diff = parseWon(total.value) - items;
      sum.classList.toggle('ok', diff === 0 && rows.length > 0);
      sum.replaceChildren(
        h('span', !rows.length ? 'No items' : diff === 0 ? [icon('check', 14), ` Items ${won(items)} · matches the total`].flat()
          : `Items ${won(items)} · ${won(Math.abs(diff))} ${diff > 0 ? 'less' : 'more'} than the total`),
        rows.length && diff !== 0 && items > 0 ? h('button.smallbtn', { type: 'button', onclick: () => { total.value = items.toLocaleString('en-US'); drawSum(); } }, 'Use items total') : '');
    };
    const drawRows = () => list.replaceChildren(...rows.map((row, index) => {
      const amount = h('input.bare.amt', { type: 'text', inputMode: 'numeric', placeholder: '0', value: row.amount ? row.amount.toLocaleString('en-US') : '', 'aria-label': `Price of ${row.name || 'the item'}`, autocomplete: 'off',
        oninput: (e) => { row.amount = tidyAmount(e.target); drawSum(); } });
      return h('div.itemrow',
        h('input.bare', { type: 'text', value: row.name, maxlength: 160, placeholder: 'Item name', 'aria-label': 'Item name', autocomplete: 'off', oninput: (e) => { row.name = e.target.value; } }),
        amount,
        h('button.iconbtn', { type: 'button', 'aria-label': `Remove ${row.name || 'this item'}`, onclick: () => { rows.splice(index, 1); drawRows(); drawSum(); } }, icon('x', 18)),
        h('div.under',
          pickChip('Category', row.category, [['', 'No category'], ...state.me.categories.map((c) => [c.name, c.name])], (v) => { row.category = v; drawRows(); },
            row.category ? h('span.swatch', { style: { background: catColor(row.category) } }) : null, true),
          row.korean ? h('span.ko', { lang: 'ko' }, row.korean) : null));
    }));
    total.addEventListener('input', drawSum);

    const save = h('button.btn', { type: 'button', onclick: submit }, 'Save changes');
    async function submit() {
      const fail = (message) => { error.textContent = message; };
      const name = shop.value.trim();
      const amount = parseWon(total.value);
      if (!name) return fail(manual ? 'Say what it was for.' : 'Enter a shop name.');
      if (!amount) return fail('Enter a total above zero.');
      if (!date.value) return fail('Pick a date.');
      if (date.value > today) return fail('This date is in the future.');
      if (!manual && rows.some((r) => !r.name.trim())) return fail('Every item needs a name.');
      const lines = manual
        ? [{ itemId: d.lines[0] ? d.lines[0].itemId : null, name, amount, category: category.value }]
        : rows.map((r) => ({ itemId: r.itemId || null, name: r.name.trim(), amount: r.amount, category: r.category }));
      fail('');
      const idle = busy(save, 'Saving…');
      try {
        await api.put(`/api/receipts/${d.id}`, { store: name, date: date.value, amount, paidBy: paid.value, personal: split.value, note: note.value.trim(), lines });
        state.cache.clear();
        close(() => { toast(manual ? 'Expense updated' : 'Receipt updated'); render(); });
      } catch (err) {
        idle();
        fail(err.message);
      }
    }
    if (!manual) { drawRows(); drawSum(); }
    return [
      sheetHead(manual ? 'Edit expense' : 'Edit receipt', close),
      field(manual ? 'What' : 'Shop', shop),
      h('div.daterow', field('Date', date), field('Total', amountBox(total))),
      state.me.people.length > 1 ? h('div.field', h('span.label', 'Paid by'), paid.node) : null,
      state.me.people.length > 1 ? h('div.field', h('span.label', 'Split'), split.node, h('p.field-hint', '"Just mine" stays out of who owes whom.')) : null,
      manual ? h('div.field', h('span.label', 'Category'), category.node) : null,
      field('Note', note),
      manual ? null : h('section.card', { style: { paddingTop: '8px', paddingBottom: '8px' } },
        h('div.card-head', { style: { marginBottom: '0' } }, h('h2', 'Items')),
        list,
        h('button.textbtn', { type: 'button', style: { alignSelf: 'flex-start', marginLeft: '-12px' }, onclick: () => { rows.push({ itemId: null, name: '', amount: 0, category: '', korean: null }); drawRows(); drawSum(); const inputs = list.querySelectorAll('.itemrow:last-child input'); if (inputs[0]) inputs[0].focus(); } }, icon('plus', 18), 'Add item')),
      h('button.textbtn.danger', { type: 'button', onclick: () => close(() => confirmDelete(d, word)) }, icon('trash', 18), `Delete ${word}`),
      h('div.sheet-grow'),
      h('div.sheet-foot', manual ? null : sum, error, save),
    ];
  }, { full: true });
}

// ---------- adding ----------

function openAdd() {
  openSheet((close) => [
    sheetHead('Add', close),
    h('div.capture',
      h('button', { type: 'button', onclick: () => close(openScan) }, icon('camera', 30), 'Scan receipt', h('small', 'A photo of a paper receipt')),
      h('button', { type: 'button', onclick: () => close(() => openExpense()) }, icon('pencil', 30), 'Add expense', h('small', 'No receipt: a shop, taxi, rent…')),
      state.me.people.length > 1 ? h('button.wide', { type: 'button', onclick: () => close(() => openTransfer(null)) }, icon('swap', 28),
        h('span', 'Payment between you', h('small', 'Cash or a transfer from one of you to the other'))) : null),
  ]);
}

// One form for a single expense and for a fixed monthly cost; the second has a day instead of a date.
function openExpense({ fixed = false } = {}) {
  if (!state.me.canWrite) { toast(state.me.preview ? "Nothing can be added in this preview." : "Your account isn't in a shared group yet, so nothing can be added."); return; }
  openSheet((close) => {
    const today = todayIso();
    const yesterday = shiftDay(today, -1);
    let day = today;
    let other = false;
    let repeat = fixed;
    const amount = amountInput(0, { id: 'exp-amount' });
    const what = h('input.input', { type: 'text', id: 'exp-what', placeholder: fixed ? 'Rent, internet, phone…' : 'Gimbap, coffee, taxi…', maxlength: 120, autocomplete: 'off', autocapitalize: 'sentences' });
    const category = categoryPicker('');
    const paid = paidByControl(state.me.user.id);
    const split = splitControl(false);
    const note = h('input.input', { type: 'text', id: 'exp-note', placeholder: 'Optional', maxlength: 200, autocomplete: 'off' });
    const error = h('p.formerror', { role: 'alert' });
    const dateInput = h('input.input', { type: 'date', value: today, max: today, 'aria-label': 'Date', onchange: (e) => { day = e.target.value || today; } });
    const dateBox = h('div.stack.tight');
    const chip = (label, on, onclick) => h('button.chip', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), onclick }, label);
    const drawDate = () => dateBox.replaceChildren(
      h('div.chips.wrap', { role: 'group', 'aria-label': 'Date' },
        chip('Today', !other && day === today, () => { other = false; day = today; drawDate(); }),
        chip('Yesterday', !other && day === yesterday, () => { other = false; day = yesterday; drawDate(); }),
        chip('Another day', other, () => { other = true; dateInput.value = day; drawDate(); })),
      other ? dateInput : '');
    const monthDay = Math.min(Number(today.slice(8)), 28);
    const daySelect = h('select.input', { id: 'exp-day', 'aria-label': 'Day of the month' },
      Array.from({ length: 28 }, (_, i) => option(i + 1, `On the ${ordinal(i + 1)}`, i + 1 === monthDay)), option(0, 'On the last day'));
    const repeatBox = h('div.stack.tight');
    const drawRepeat = () => repeatBox.replaceChildren(...(repeat ? [selectBox(daySelect),
      h('p.field-hint', fixed ? 'It is added by itself every month on that day, starting this month. The budget leaves it out.'
        : 'From next month it is added by itself on that day. Stop it any time under Fixed costs.')] : []));
    let place = null;
    const placeBox = h('div');
    const drawPlace = () => placeBox.replaceChildren(h('button.status', { type: 'button',
      onclick: () => openPlace({ pick: (chosen) => { place = chosen; drawPlace(); }, shop: '', store: what.value.trim(), lat: place ? place.lat : null, lon: place ? place.lon : null, online: false }) },
      h('span.status-icon', icon('pin')),
      h('div.status-main',
        h('p.status-title', place ? (place.label || 'Pin without a name') : 'Add the shop or place'),
        h('p.status-sub', place ? (place.label ? 'It will show like a receipt from there. Tap to change it.' : 'Tap to pick the shop by name.') : 'Optional. Leave it out for rent, taxi and the like.')),
      icon('next', 18)));
    const save = h('button.btn', { type: 'button', onclick: submit }, fixed ? 'Save fixed cost' : 'Save expense');
    async function submit() {
      const value = parseWon(amount.value);
      if (!value) { error.textContent = 'Enter an amount.'; amount.focus(); return; }
      if (!what.value.trim()) { error.textContent = 'Say what it was for.'; what.focus(); return; }
      error.textContent = '';
      const idle = busy(save, 'Saving…');
      const common = { what: what.value.trim(), amount: value, category: category.value, paidBy: paid.value, personal: split.value, repeatDay: Number(daySelect.value) };
      try {
        if (fixed) await api.post('/api/fixed', common);
        else await api.post('/api/expenses', { ...common, date: day, note: note.value.trim(), repeat, place });
        state.cache.clear();
        close(() => { toast(fixed ? 'Fixed cost added' : 'Expense added'); if (fixed) openFixed(); render(); });
      } catch (err) {
        idle();
        error.textContent = err.message;
      }
    }
    drawDate();
    drawRepeat();
    drawPlace();
    setTimeout(() => amount.focus(), 350);
    return [
      sheetHead(fixed ? 'New fixed cost' : 'New expense', close),
      field(fixed ? 'Amount each month' : 'Amount', amountBox(amount)),
      field('What', what),
      fixed ? null : h('div.field', h('span.label', 'Where'), placeBox),
      h('div.field', h('span.label', 'Category'), category.node),
      fixed ? null : h('div.field', h('span.label', 'Date'), dateBox),
      state.me.people.length > 1 ? h('div.field', h('span.label', 'Paid by'), paid.node) : null,
      state.me.people.length > 1 ? h('div.field', h('span.label', 'Split'), split.node) : null,
      fixed ? null : field('Note', note),
      fixed ? h('div.field', h('span.label', 'Every month'), repeatBox) : h('div.stack.tight', toggleRow('Repeat every month', repeat, (on) => { repeat = on; drawRepeat(); }), repeatBox),
      h('div.sheet-grow'),
      h('div.sheet-foot', error, save),
    ];
  }, { full: true });
}

// ---------- fixed costs ----------

function openFixed() {
  openSheet((close) => {
    const body = h('div.stack', h('div.loading', { style: { minHeight: '120px' } }, h('span.spinner')));
    const can = state.me.canWrite;
    const show = async (request) => {
      try { draw((await request).fixed); } catch (err) { body.replaceChildren(h('p.formerror', err.message)); }
    };
    const draw = (list) => body.replaceChildren(...[
      list.length
        ? h('section.card.flush', h('div.rows', list.map((f) => h('div.row.tiled',
          catTile(f.category, 'repeat'),
          h('span.row-main',
            h('span.row-title.wrap', f.what),
            h('span.row-sub.wrap', `${won(f.amount)} · every month on the ${f.day ? ordinal(f.day) : 'last day'} · ${f.paidBy} pays${f.personal ? ' · not shared' : ''}`)),
          can ? h('button.smallbtn', { type: 'button', 'aria-label': `Stop repeating ${f.what}`, onclick: (e) => { busy(e.currentTarget, 'Stopping…'); state.cache.clear(); show(api.del(`/api/fixed/${f.id}`)).then(() => { toast('Stopped. What it already added stays.'); render(); }); } }, 'Stop') : null))))
        : emptyState('repeat', 'No fixed costs yet', 'Add rent or a bill once and it appears every month on the day you choose.'),
      can ? h('button.btn', { type: 'button', onclick: () => close(() => openExpense({ fixed: true })) }, icon('plus', 20), 'Add a fixed cost') : null,
    ].filter(Boolean));
    show(api.get('/api/fixed'));
    return [
      sheetHead('Fixed costs', close),
      h('p.sheet-note', 'Rent, bills, subscriptions. Each is added by itself every month, and left out of the budget.'),
      body,
    ];
  });
}

// ---------- budget ----------

function openBudget() {
  openSheet((close) => {
    const body = h('div.stack', h('div.loading', { style: { minHeight: '160px' } }, h('span.spinner')));
    const can = state.me.canWrite;
    const draw = (b) => {
      const limit = amountInput(b.limit, { id: 'budget-limit' });
      limit.disabled = !can;
      const suggestion = b.average ? Math.ceil(b.average / 10000) * 10000 : 0;
      const error = h('p.formerror', { role: 'alert' });
      const limits = b.categories.map((c) => {
        const input = h('input.bare.amt', { type: 'text', inputMode: 'numeric', placeholder: 'No limit', autocomplete: 'off', value: c.limit ? c.limit.toLocaleString('en-US') : '', 'aria-label': `Limit for ${c.name}`,
          oninput: (e) => { tidyAmount(e.target); } });
        input.disabled = !can;
        return { name: c.name, spent: c.spent, input };
      });
      let open = b.categories.some((c) => c.limit);
      const catBox = h('div.stack.tight');
      const drawCats = () => catBox.replaceChildren(
        h('button.switchrow', { type: 'button', 'aria-expanded': String(open), onclick: () => { open = !open; drawCats(); } }, h('span', 'Limits for single categories'), icon(open ? 'minus' : 'plus', 20)),
        open ? h('section.card', { style: { paddingTop: '4px', paddingBottom: '4px' } }, limits.map((c) => h('div.limitrow',
          h('span.name', h('span.swatch', { style: { background: catColor(c.name) } }), h('span', c.name, h('small', `${won(c.spent)} so far this month`))),
          c.input))) : '',
        open ? h('p.field-hint', 'Optional. Leave a box empty for no limit.') : '');
      const save = h('button.btn', { type: 'button', onclick: async () => {
        const value = parseWon(limit.value);
        if (!value) { error.textContent = 'Enter a limit above zero.'; limit.focus(); return; }
        await send(save, { limit: value, categories: Object.fromEntries(limits.map((c) => [c.name, parseWon(c.input.value)])) }, 'Budget saved');
      } }, 'Save budget');
      async function send(button, payload, done) {
        error.textContent = '';
        const idle = busy(button, 'Saving…');
        try {
          await api.put('/api/budget', payload);
          state.cache.clear();
          close(() => { toast(done); render(); });
        } catch (err) { idle(); error.textContent = err.message; }
      }
      drawCats();
      body.replaceChildren(...[
        field('Limit for a month', amountBox(limit), 'Fixed costs such as rent are not counted.'),
        suggestion && can ? h('div.stack.tight',
          h('p.field-hint', `You've averaged ${won(b.average)} a month lately.`),
          h('div.chips.wrap', h('button.chip', { type: 'button', onclick: () => { limit.value = suggestion.toLocaleString('en-US'); } }, `Use ${won(suggestion)}`))) : null,
        b.limit > 0 ? h('section.card', budgetLine(b), h('div', { style: { height: '8px' } }), meter({ spent: b.spent, limit: b.limit, pace: b.pace })) : null,
        catBox,
        error,
        can ? save : h('p.muted', 'The budget can be changed from a signed-in phone.'),
        can && b.limit > 0 ? h('button.textbtn.danger', { type: 'button', onclick: (e) => send(e.currentTarget, { limit: 0, categories: {} }, 'Budget removed') }, 'Remove budget') : null,
      ].filter(Boolean));
    };
    api.get('/api/budget').then(draw).catch((err) => body.replaceChildren(h('p.formerror', err.message)));
    return [sheetHead('Monthly budget', close), body];
  }, { full: true });
}

// ---------- who owes whom ----------

const openSettle = (b) => openTransfer(b, true);

// Money that went from one of the two to the other, by transfer or in cash: to settle up, or handed over
// ahead of time so the other can pay the rent and the like. Either of them can be the one who gave it.
function openTransfer(b, settle = false) {
  if (!state.me.canWrite) { toast(state.me.preview ? 'Nothing can be added in this preview.' : "Your account can't add this."); return; }
  if (!b) {
    api.get('/api/balance').then(({ balance }) => (balance ? openTransfer(balance, settle) : toast('There is only one person in this household.'))).catch((err) => toast(err.message));
    return;
  }
  openSheet((close) => {
    const today = todayIso();
    const pair = b.people.length === 2 ? b.people : [b.from, b.to];
    const other = (id) => pair.find((p) => p.id !== id);
    const mine = pair.some((p) => p.id === state.me.user.id) ? state.me.user.id : pair[0].id;
    const amount = amountInput(settle ? b.amount : 0, { id: 'settle-amount' });
    const date = h('input.input', { type: 'date', id: 'settle-date', value: today, max: today });
    const note = h('input.input', { type: 'text', id: 'settle-note', placeholder: 'Rent, to pay online…', maxlength: 180, autocomplete: 'off' });
    const error = h('p.formerror', { role: 'alert' });
    const whom = h('p.field-hint');
    const after = h('p.after', { 'aria-live': 'polite' });
    // What the one who owes would still owe once this is written down; below zero, it turns round.
    const sentence = (value, giver) => {
      const owed = b.amount + (giver === b.from.id ? -value : value);
      if (owed === 0) return "you're even";
      const [debtor, creditor] = owed > 0 ? [b.from, b.to] : [b.to, b.from];
      return `${debtor.name} owes ${creditor.name} ${won(Math.abs(owed))}`;
    };
    const drawAfter = () => {
      const value = parseWon(amount.value);
      whom.textContent = `to ${other(from.value).name}`;
      after.textContent = value ? `After this: ${sentence(value, from.value)}.` : `Right now: ${sentence(0, from.value)}.`;
    };
    const from = segmented('Who gave the money', pair.map((p) => [p.id, p.name, personDot(p.id)]), settle && b.amount > 0 ? b.from.id : mine, drawAfter);
    const how = segmented('How', [['Bank transfer', 'Bank transfer'], ['Cash', 'Cash']], 'Bank transfer', null, true);
    amount.addEventListener('input', drawAfter);
    drawAfter();
    const save = h('button.btn', { type: 'button', onclick: async () => {
      const value = parseWon(amount.value);
      if (!value) { error.textContent = 'Enter an amount.'; amount.focus(); return; }
      if (!date.value || date.value > today) { error.textContent = 'Pick a date that is not in the future.'; return; }
      error.textContent = '';
      const idle = busy(save, 'Saving…');
      try {
        const giver = from.value;
        const next = (await api.post('/api/settlements', { fromId: giver, toId: other(giver).id, amount: value, date: date.value, note: [how.value, note.value.trim()].filter(Boolean).join(' · ') })).balance;
        state.cache.clear();
        close(() => {
          toast(!next || next.amount === 0 ? "Recorded. You're even." : `Recorded. ${next.from.name} owes ${next.to.name} ${won(next.amount)}.`);
          render();
        });
      } catch (err) { idle(); error.textContent = err.message; }
    } }, 'Record payment');
    setTimeout(() => { if (!settle) amount.focus(); }, 350);
    return [
      sheetHead(settle ? 'Settle up' : 'Payment between you', close),
      settle
        ? h('div.status', avatar(b.from.id, 40), h('div.status-main', h('p.status-title', `${b.from.name} owes ${b.to.name}`), h('p.status-sub', `${won(b.amount)} makes you even.`)), avatar(b.to.id, 40))
        : h('p.sheet-note', 'For money one of you gave the other, by transfer or in cash: to pay back a share, or ahead of time so the other can pay the rent and bills.'),
      h('div.field', h('span.label', 'Who gave the money'), from.node, whom),
      field('Amount', amountBox(amount)),
      field('Date', date),
      h('div.field', h('span.label', 'How'), how.node),
      field('What for', note, 'Optional.'),
      after,
      h('p.field-hint', 'This only writes down that the money changed hands. Nothing is sent anywhere.'),
      error,
      save,
    ];
  }, { full: true });
}

function openBalance() {
  openSheet((close) => {
    const body = h('div.stack', h('div.loading', { style: { minHeight: '160px' } }, h('span.spinner')));
    const can = state.me.canWrite;
    const draw = ({ balance: b }) => {
      if (!b) { body.replaceChildren(h('p.sheet-note', 'There is only one person in this household, so there is nothing to split.')); return; }
      body.replaceChildren(...[
        h('section.card',
          b.amount === 0 ? [h('p.bal-amount', "You're even"), h('p.bal-sentence', 'Nothing to settle right now.')]
            : [h('p.bal-sentence', `${b.from.name} owes ${b.to.name}`), h('p.bal-amount', money(b.amount))]),
        h('section.card.flush',
          h('div.card-head', h('h2', 'How it adds up')),
          h('div.rows',
            b.people.map((p) => h('div.row.tiled', avatar(p.id, 40),
              h('span.row-main', h('span.row-title', `${p.name} paid`), h('span.row-sub', `A fair half is ${won(p.share)}`)),
              h('span.row-amount', money(p.paid)))))),
        h('p.field-hint', `Shared spending so far: ${won(b.shared)}, split equally. Anything marked "Just mine" is left out.`),
        b.settlements.length ? h('section.card.flush',
          h('div.card-head', h('h2', 'Payments between you')),
          h('div.rows', b.settlements.map((s) => h('div.row.tiled', avatar(s.fromId, 40),
            h('span.row-main', h('span.row-title.wrap', `${s.from} gave ${s.to}`), h('span.row-sub.wrap', `${dayLabel(s.date, true)}${s.note ? ' · ' + s.note : ''}`)),
            h('span.row-amount', money(s.amount)),
            can ? h('button.iconbtn', { type: 'button', 'aria-label': `Remove the payment of ${won(s.amount)}`, onclick: async (e) => {
              e.currentTarget.disabled = true;
              try { const next = await api.del(`/api/settlements/${s.id}`); state.cache.clear(); draw(next); render(); toast('Payment removed'); } catch (err) { toast(err.message); }
            } }, icon('trash', 20)) : null)))) : null,
        b.settlements.length ? null : h('p.field-hint', 'Cash or a transfer from one of you to the other goes here, with "Add a payment".'),
        b.amount > 0 && can ? h('button.btn', { type: 'button', onclick: () => close(() => openSettle(b)) }, 'Settle up') : null,
        can ? h('button.btn.quiet', { type: 'button', onclick: () => close(() => openTransfer(b)) }, icon('swap', 18), 'Add a payment') : null,
      ].filter(Boolean));
    };
    api.get('/api/balance').then(draw).catch((err) => body.replaceChildren(h('p.formerror', err.message)));
    return [sheetHead('Who owes whom', close), body];
  }, { full: true });
}

// ---------- to check ----------

function drawCheck(d) {
  const can = state.me.canWrite;
  return h('div.page',
    backBar('#/home'),
    h('header.top', h('h1', 'To check')),
    d.items.length ? h('p.lede', 'Receipts where the reader may have slipped. Open one to fix it, or say it is fine.') : null,
    d.items.length ? d.items.map(({ receipt: r, reasons }) => {
      const double = reasons.some((x) => x.kind === 'duplicate');
      const other = reasons.some((x) => x.kind !== 'duplicate' && x.kind !== 'future');
      return h('section.card.flush',
        h('div.rows', receiptRow(r)),
        h('div', { style: { padding: '0 16px 12px', display: 'flex', flexDirection: 'column', gap: '8px' } },
          reasons.map((reason) => h('p.note-warn', icon(reason.kind === 'duplicate' ? 'copy' : 'warn', 16), reasonText(reason, r))),
          h('div.banner-actions', { style: { marginTop: '2px' } },
            h('a.smallbtn.solid', { href: `#/receipt/${r.id}` }, double ? 'Compare' : 'Fix'),
            can && other ? h('button.smallbtn', { type: 'button', onclick: (e) => markReceipt(r.id, { ok: true }, 'Marked as fine', e.currentTarget) }, 'Looks fine') : null,
            can && double ? h('button.smallbtn', { type: 'button', onclick: (e) => markReceipt(r.id, { notDuplicate: true }, 'Kept both', e.currentTarget) }, 'Keep both') : null)));
    }) : emptyState('check', 'Nothing to check', 'Every receipt adds up.'));
}

// ---------- stats ----------

const PERIODS = [['month', 'This month'], ['last_month', 'Last month'], ['3m', '3 months'], ['year', 'This year'], ['all', 'All time']];

// The filters travel in the address of the request, so the download gets exactly what the screen shows.
function statsQuery() {
  const q = new URLSearchParams({ period: state.period, payer: String(state.payer) });
  if (state.period === 'custom') { q.set('from', state.from); q.set('to', state.to); }
  if (state.store) q.set('store', state.store);
  if (state.category) q.set('category', state.category);
  return q.toString();
}
function mapQuery() {
  const q = new URLSearchParams({ period: state.period, payer: String(state.payer) });
  if (state.period === 'custom') { q.set('from', state.from); q.set('to', state.to); }
  if (state.category) q.set('category', state.category);
  return q.toString();
}

function rangeLabel(a, b, withYear = true) {
  const year = withYear ? ` ${yearOf(b)}` : '';
  if (a === b) return shortDay(a) + year;
  if (a.slice(0, 7) === b.slice(0, 7)) return `${Number(a.slice(8))} – ${shortDay(b)}${year}`;
  return `${shortDay(a)} – ${shortDay(b)}${year}`;
}

function periodTitle(d) {
  if (d.period === 'custom') return rangeLabel(d.from, d.to);
  if (d.period === 'month' || d.period === 'last_month') return `${monthName(d.from)} ${yearOf(d.from)}`;
  if (d.period === 'year') return String(yearOf(d.from));
  if (d.period === 'all') return 'All time';
  return `${monthShort(d.from)} – ${monthShort(d.to)} ${yearOf(d.to)}`;
}

function setFilter(changes) {
  Object.assign(state, changes, { showRows: false, showShops: false, mapShop: '' });
  window.scrollTo(0, 0);
  render();
}

// A chip that opens the phone's own picker: the real <select> lies invisible on top of the label.
function pickChip(label, value, options, onchange, lead, small = false) {
  const current = options.find(([v]) => v === value);
  return h('span.chip.pick', { class: `${value ? 'on' : ''}${small ? ' small' : ''}` },
    lead, h('span', value && current ? current[1] : label), icon('down', 16),
    h('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) },
      options.map(([v, text]) => h('option', { value: v, selected: v === value }, text))));
}

function openDates(d) {
  openSheet((close) => {
    const latest = d.to < d.today ? d.to : d.today;
    const from = h('input.input', { type: 'date', id: 'date-from', value: state.period === 'custom' ? state.from : d.from, max: d.today });
    const to = h('input.input', { type: 'date', id: 'date-to', value: state.period === 'custom' ? state.to : latest, max: d.today });
    const error = h('p.formerror', { role: 'alert' });
    return [
      sheetHead('Choose dates', close),
      h('div.daterow', field('From', from), field('To', to)),
      error,
      h('button.btn', { type: 'button', onclick: () => {
        if (!from.value || !to.value) { error.textContent = 'Pick both dates.'; return; }
        const [a, b] = from.value <= to.value ? [from.value, to.value] : [to.value, from.value];
        close(() => setFilter({ period: 'custom', from: a, to: b }));
      } }, 'Show these dates'),
    ];
  });
}

function compareNote(d) {
  if (!d.previous) return null;
  const diff = d.previous.current - d.previous.total;
  const earlier = rangeLabel(d.previous.from, d.previous.to, yearOf(d.previous.to) !== yearOf(d.today));
  if (!diff) return h('p.figure-compare', `Same as ${earlier}`);
  return h('p.figure-compare', { class: diff < 0 ? 'good' : '' }, icon(diff < 0 ? 'arrowDown' : 'arrowUp', 16),
    `${won(Math.abs(diff))} ${diff < 0 ? 'less' : 'more'} than ${earlier}`);
}

function periodChips(d) {
  const custom = state.period === 'custom';
  return h('div.chips', { role: 'group', 'aria-label': 'Period' },
    // Chosen dates move to the front, so the active chip is never hidden off the edge of the row.
    custom ? h('button.chip.on', { type: 'button', 'aria-pressed': 'true', onclick: () => openDates(d) }, icon('calendar', 16), rangeLabel(d.from, d.to)) : null,
    PERIODS.map(([id, label]) => h('button.chip', { type: 'button', class: state.period === id ? 'on' : '', 'aria-pressed': String(state.period === id), onclick: () => setFilter({ period: id }) }, label)),
    custom ? null : h('button.chip', { type: 'button', 'aria-pressed': 'false', onclick: () => openDates(d) }, icon('calendar', 16), 'Dates'));
}

function payerChip() {
  const people = state.me.people;
  return people.length > 1 ? pickChip('Everyone', state.payer ? String(state.payer) : '', [['', 'Everyone'], ...people.map((p) => [String(p.id), p.name])],
    (v) => setFilter({ payer: Number(v) || 0 }), state.payer ? personDot(state.payer) : null) : null;
}

const statsTop = () => [
  h('header.top', h('h1', 'Stats'), moreButton()),
  segmented('View', [['charts', 'Charts', icon('chart', 18)], ['map', 'Map', icon('map', 18)]], state.statsView, (v) => { state.statsView = v; state.mapShop = ''; window.scrollTo(0, 0); render(); }).node,
];

function budgetCard(d) {
  const b = d.budget;
  if (!b || !b.limit) return null;
  const current = d.period === 'month';
  const limited = b.categories.filter((c) => c.limit > 0);
  return h('section.card',
    h('div.card-head', h('h2', 'Budget'), h('button.linkbtn', { type: 'button', onclick: openBudget }, 'Change', icon('next', 16))),
    h('div.stack.tight', budgetLine(b, current), meter({ spent: b.spent, limit: b.limit, pace: current ? b.pace : null })),
    limited.length ? h('div.budget-cats', limited.map((c) => h('div.budget-cat',
      h('span.budget-line', h('span.bar-name', h('span.swatch', { style: { background: catColor(c.name) } }), h('span.bar-text', c.name)),
        h('span', c.spent > c.limit ? `${won(c.spent - c.limit)} over ${won(c.limit)}` : `${won(c.spent)} of ${won(c.limit)}`)),
      meter({ spent: c.spent, limit: c.limit, small: true })))) : null,
    b.spent !== d.total ? h('p.caption', 'Fixed costs such as rent are not counted.') : null);
}

function drawStats(d) {
  if (state.statsView === 'map') return drawMapView(d);
  const people = state.me.people;
  const payerName = state.payer ? (people.find((p) => p.id === state.payer) || {}).name : null;
  const byItems = d.basis === 'items';
  const narrowed = Boolean(state.payer || state.store || state.category);
  const clear = () => setFilter({ payer: 0, store: '', category: '' });
  const filters = h('div.filters.sticky',
    periodChips(d),
    h('div.chips', { role: 'group', 'aria-label': 'Filters' },
      narrowed ? h('button.chip.clear', { type: 'button', onclick: clear }, icon('x', 16), 'Clear') : null,
      payerChip(),
      d.options.stores.length > 1 || state.store ? pickChip('Shop', state.store, [['', 'All shops'], ...d.options.stores.map((s) => [s, s])], (v) => setFilter({ store: v })) : null,
      d.options.categories.length > 1 || state.category ? pickChip('Category', state.category, [['', 'All categories'], ...d.options.categories.map((c) => [c, c])], (v) => setFilter({ category: v }),
        state.category ? h('span.swatch', { style: { background: catColor(state.category) } }) : null) : null));
  const sentence = `${payerName ? `${payerName} paid` : 'Spent'}${d.store ? ` at ${d.store}` : ''}${d.category ? ` on ${d.category}` : ''}`;
  const figure = h('section.figure',
    h('p.figure-label', `${sentence} · ${periodTitle(d)}`),
    h('p.figure-number', money(d.total)),
    h('p.figure-note', !d.count ? 'Nothing in this selection'
      : byItems ? `${plural(d.lineCount, 'item')} on ${plural(d.count, 'receipt')}`
        : `${plural(d.count, 'receipt')} · ${won(d.average)} on average`),
    d.count ? compareNote(d) : null);
  if (!d.count) {
    return h('div.page', statsTop(), filters, figure,
      narrowed
        ? emptyState('search', 'Nothing matches', 'No spending fits these filters in this period.', h('button.btn', { type: 'button', onclick: clear }, 'Clear filters'))
        : emptyState('chart', 'Nothing to chart yet', 'Pick a longer period, or add a receipt.'));
  }
  const noun = byItems ? 'item' : 'receipt';
  const unitTitle = { day: 'Day by day', week: 'Week by week', month: 'Month by month' }[d.unit];
  const stacked = Boolean(d.stack) && state.timeMode === 'category';
  const colorOf = (name) => (name === 'Everything else' ? 'var(--c0)' : catColor(name));
  const timeCard = h('section.card',
    h('div.card-head', h('h2', unitTitle),
      h('button.linkbtn', { type: 'button', 'aria-pressed': String(state.showTable), onclick: () => { state.showTable = !state.showTable; redraw(); } }, icon(state.showTable ? 'bars' : 'table', 18), state.showTable ? 'Chart' : 'Table')),
    d.stack ? h('div', { style: { margin: '-4px 0 12px', display: 'flex' } },
      segmented('What the bars show', [['total', 'Total'], ['category', 'By category']], state.timeMode, (v) => { state.timeMode = v; redraw(); }, true).node) : null,
    stacked
      ? (state.showTable ? stackTable(d.series, d.stack, { unit: d.unit }) : stackedChart(d.series, d.stack, { unit: d.unit, today: d.today, colorOf }))
      : (state.showTable ? seriesTable(d.series, { unit: d.unit, noun }) : columnChart(d.series, { unit: d.unit, today: d.today, noun })));
  const gap = d.total - d.itemsTotal;
  const categoryCard = !d.category && d.categories.length ? h('section.card',
    h('div.card-head', h('h2', 'By category')),
    barList(d.categories.map((c) => ({ name: c.name, value: c.total, dot: catColor(c.name), onclick: () => setFilter({ category: c.name }) })), { total: d.itemsTotal }),
    Math.abs(gap) > Math.max(100, d.total * 0.01) ? h('p.caption', `Categories come from the items, which add up to ${won(d.itemsTotal)} of the ${won(d.total)} on the receipts.`) : null) : null;
  const payerCard = !state.payer && d.payers.length > 1 ? h('section.card',
    h('div.card-head', h('h2', 'Who paid')),
    splitBar(d.payers.map((p) => ({ name: p.name, value: p.total, color: personColor(p.id), ink: personInk(p.id) })), { tall: true })) : null;
  const shops = state.showShops ? d.stores : d.stores.slice(0, 5);
  const storeCard = !d.store ? h('section.card',
    h('div.card-head', h('h2', 'By shop'), h('span.hint', plural(d.stores.length, 'shop'))),
    barList(shops.map((s) => ({ name: s.name, value: s.total, sub: plural(s.count, 'receipt'), onclick: () => setFilter({ store: s.name }) })), { total: d.total }),
    d.stores.length > 5 && !state.showShops ? h('button.morebtn', { type: 'button', onclick: () => { state.showShops = true; redraw(); } }, `Show all ${d.stores.length} shops`) : null) : null;
  const itemCard = d.items.length ? h('section.card.flush',
    h('div.card-head', h('h2', 'Most spent on')),
    // One row per simple name. A name with one product opens that product; a name shared by several opens them in Prices.
    h('div.rows', d.items.map((p) => {
      const bought = `Bought ${p.times === 1 ? 'once' : p.times + ' times'}`;
      const inside = [
        h('span.row-main', h('span.row-title.wrap', p.name),
          p.products > 1 ? h('span.row-sub.wrap', `${p.products} products · ${bought}`)
            : [p.product !== p.name ? h('span.row-sub.wrap', p.product) : null, h('span.row-sub.wrap', bought)]),
        h('span.row-amount', money(p.total)),
        icon('next', 18)];
      return p.key
        ? h('a.row', { href: `#/product/${encodeURIComponent(p.key)}` }, inside)
        : h('button.row', { type: 'button', onclick: () => { state.priceQuery = p.name; location.hash = '#/prices'; } }, inside);
    }))) : null;
  const shown = state.showRows ? d.rows : d.rows.slice(0, 5);
  const rowCount = byItems ? d.lineCount : d.count;
  const rowsCard = h('section.card.flush',
    h('div.card-head', h('h2', byItems ? 'Items bought' : 'Receipts'), h('span.hint', rowCount.toLocaleString('en-US'))),
    h('div.rows', shown.map((r) => (byItems
      ? h('a.row', { href: `#/receipt/${r.receiptId}` },
        h('span.row-main', h('span.row-title.wrap', r.group),
          r.name !== r.group ? h('span.row-sub.wrap', r.name) : null,
          h('span.row-sub', `${r.store} · ${dayLabel(r.date)}`)),
        h('span.row-side', h('span.row-amount', money(r.total)), r.qty !== 1 ? h('small', `${qtyText(r.qty)} × ${won(r.unit)}`) : null))
      : receiptRow(r)))),
    d.rows.length > 5 && !state.showRows ? h('button.morebtn', { type: 'button', onclick: () => { state.showRows = true; redraw(); } }, `Show all ${rowCount.toLocaleString('en-US')}`) : null,
    state.showRows && rowCount > d.rows.length ? h('p.caption', { style: { padding: '0 16px 12px' } }, `Showing the latest ${d.rows.length}. The download has all of them.`) : null);
  return h('div.page', statsTop(), filters, figure, budgetCard(d), timeCard, categoryCard, payerCard, storeCard, itemCard, rowsCard,
    h('a.btn.quiet', { href: `/api/export.csv?${statsQuery()}`, download: '' }, icon('download', 20), 'Download as a spreadsheet'),
    h('p.muted.center', 'Every item in this selection, as a CSV file for Excel, Numbers, or Google Sheets.'));
}

// ---------- the map: where the money went ----------

const shortWon = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
const visits = (s) => (s.first === s.last ? `Visited on ${shortDay(s.last)}` : `${shortDay(s.first)} – ${shortDay(s.last)} ${yearOf(s.last)}`);

function drawMapView(d) {
  const placed = d.shops.filter((s) => s.lat != null);
  const online = d.shops.filter((s) => s.online);
  const missing = d.shops.filter((s) => s.lat == null && !s.online);
  const can = state.me.canWrite;
  const categories = d.categories || [];
  const narrowed = Boolean(state.payer || state.category);
  const filters = h('div.filters.sticky', periodChips(d),
    state.me.people.length > 1 || categories.length > 1 || state.category ? h('div.chips', { role: 'group', 'aria-label': 'Filters' },
      narrowed ? h('button.chip.clear', { type: 'button', onclick: () => setFilter({ payer: 0, category: '' }) }, icon('x', 16), 'Clear') : null,
      payerChip(),
      categories.length > 1 || state.category ? pickChip('Category', state.category, [['', 'All categories'], ...categories.map((c) => [c, c])], (v) => setFilter({ category: v }),
        state.category ? h('span.swatch', { style: { background: catColor(state.category) } }) : null) : null) : null);
  const total = placed.reduce((sum, s) => sum + s.total, 0);
  const onWhat = d.category ? ` on ${d.category}` : '';
  const figure = h('section.figure',
    h('p.figure-label', `${placed.length ? `Spent${onWhat} at ${plural(placed.length, 'place')} on the map` : `On the map${onWhat ? `:${onWhat.slice(3)}` : ''}`} · ${periodTitle(d)}`),
    h('p.figure-number', money(total)));
  const detail = h('div');
  const mapEl = h('div.map.big', { role: 'application', 'aria-label': 'Map of the shops you paid at' });
  let markers = [];
  const select = (s, scroll = false) => {
    state.mapShop = s ? s.shop : '';
    markers.forEach((m) => m.bubble.classList.toggle('on', Boolean(s) && m.shop.shop === s.shop));
    detail.replaceChildren(...(s ? [h('section.card',
      h('div.card-head', { style: { alignItems: 'flex-start' } },
        h('div', { style: { minWidth: '0' } }, h('h2', s.store), s.label && s.label !== s.store ? h('p.muted', s.label) : null),
        h('button.iconbtn', { type: 'button', 'aria-label': 'Close', style: { margin: '-10px -10px 0 0' }, onclick: () => select(null) }, icon('x', 20))),
      h('p.readout-value', money(s.total)),
      h('p.muted', `${plural(s.count, s.manual ? 'expense' : 'receipt')}${s.manual ? ' added by hand' : ''} · ${visits(s)}`),
      s.manual
        ? h('div.rows', { style: { margin: '10px -16px -8px' } }, s.expenses.map((x) => h('a.row', { href: `#/receipt/${x.id}` },
          h('span.row-main', h('span.row-title', x.what), h('span.row-sub', shortDay(x.date))),
          h('span.row-side', h('span.row-amount', money(x.amount)), icon('next', 16)))))
        : h('div.banner-actions', { style: { marginTop: '12px' } },
          h('button.smallbtn.solid', { type: 'button', onclick: () => { state.receiptQuery = s.store; state.receiptPayer = 0; state.receiptFlagged = false; location.hash = '#/receipts'; } }, 'See receipts'),
          can ? h('button.smallbtn', { type: 'button', onclick: () => openPlace(s) }, icon('pin', 16), 'Move the pin') : null))] : []));
    if (s && scroll) mapEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  let mapBlock;
  if (placed.length) {
    setKakaoKey(state.me.mapKey);
    const map = createMap(mapEl);
    const max = Math.max(...placed.map((s) => s.total), 1);
    markers = placed.map((s, index) => {
      const size = Math.round(20 + 36 * Math.sqrt(s.total / max));
      const bubble = h('button.bubble', { type: 'button', style: { width: `${size}px`, height: `${size}px` }, 'aria-label': `${s.store}: ${won(s.total)}, ${plural(s.count, s.manual ? 'expense' : 'receipt')}`,
        onclick: () => select(state.mapShop === s.shop ? null : s) }, size >= 36 ? shortWon(s.total) : null);
      // The three biggest carry their name; smaller circles sit on top so none is hidden.
      const name = index < 3 ? h('span.bubble-name', { style: { top: `${size / 2 + 4}px` } }, s.store) : null;
      return { lat: s.lat, lon: s.lon, shop: s, bubble, name, size, el: h('div.map-marker', { style: { zIndex: String(100 - size) } }, bubble, name) };
    });
    map.setMarkers(markers);
    // A name is shown only where it has room: not on top of another circle or another name.
    map.onmove = () => {
      const spots = markers.map((m) => ({ m, ...map.project(m.lat, m.lon) }));
      const shown = [];
      spots.filter((s) => s.m.name).forEach((s) => {
        const y = s.y + s.m.size / 2 + 13;
        const clash = shown.some((t) => Math.abs(t.x - s.x) < 90 && Math.abs(t.y - y) < 22)
          || spots.some((o) => o.m !== s.m && Math.abs(o.x - s.x) < o.m.size / 2 + 36 && Math.abs(o.y - y) < o.m.size / 2 + 10);
        s.m.name.hidden = clash;
        if (!clash) shown.push({ x: s.x, y });
      });
    };
    const failed = h('div');
    map.onfail = () => failed.replaceChildren(h('p.map-note', "The map didn't load. Your shops are listed below."));
    mapEl.append(failed);
    requestAnimationFrame(() => { map.fit(placed, { padding: 56 }); const keep = placed.find((s) => s.shop === state.mapShop); if (keep) select(keep); });
    mapBlock = [mapEl, detail];
  } else {
    mapBlock = [emptyState('map', d.shops.length ? 'No shops on the map yet' : 'Nothing in this period',
      d.shops.length ? 'Place a shop once and its spending shows here.' : 'Pick a longer period to see where the money went.')];
  }
  const rowOf = (s, iconName, action) => h('div.row.tiled',
    h('span.mono', icon(iconName, 22)),
    h('span.row-main', h('span.row-title', s.store), !s.manual && s.shop !== s.store ? h('span.row-sub.ko', { lang: 'ko' }, s.shop) : null, h('span.row-sub', `${plural(s.count, s.manual ? 'expense' : 'receipt')} · ${visits(s)}`)),
    h('span.row-side', h('span.row-amount', money(s.total)), action));
  const section = (title, list, iconName, action, extra) => (list.length ? h('section.card.flush',
    h('div.card-head', h('h2', `${title} (${list.length})`), h('span.hint', won(list.reduce((sum, s) => sum + s.total, 0)))),
    h('div.rows', list.map((s, index) => [rowOf(s, iconName, action(s)), extra ? extra(s, index) : null]))) : null);
  return h('div.page', statsTop(), filters, figure, mapBlock,
    // The first few get Kakao's guess, so most shops take one tap instead of a search.
    section('Not on the map yet', missing, 'pin', (s) => (can ? h('button.smallbtn.solid', { type: 'button', onclick: () => openPlace(s) }, 'Find it') : null),
      (s, index) => (index < 5 ? placeGuess(s) : null)),
    section('On the map', placed, 'pin', (s) => h('button.smallbtn', { type: 'button', onclick: () => select(s, true) }, 'Show')),
    section('Online', online, 'globe', (s) => (can ? h('button.smallbtn', { type: 'button', onclick: () => openPlace(s) }, 'Change') : null)),
    h('p.muted.center', { style: { marginTop: '4px' } }, state.me.mapKey
      ? 'The map is drawn by Kakao: your phone fetches it straight from Kakao. If Kakao is out of reach, OpenStreetMap by way of your own server steps in.'
      : 'The map comes from OpenStreetMap by way of your own server. Only the areas you look at are fetched.'));
}

// Kakao's best guess for a shop nobody has placed yet: its name and address, and one tap to accept it.
const declinedGuesses = () => { try { return JSON.parse(localStorage.getItem('placeGuessNo') || '[]'); } catch { return []; } };
function placeGuess(s, wide = false) {
  const box = h('div');
  if (!state.me.canWrite || state.me.placeSearch !== 'kakao' || !s.shop || declinedGuesses().includes(s.shop)) return box;
  api.get(`/api/places/suggest?shop=${encodeURIComponent(s.shop)}`).then(({ suggestion: g }) => {
    if (!g) return;
    const error = h('p.formerror', { role: 'alert' });
    const accept = async (e) => {
      const idle = busy(e.currentTarget, 'Saving…');
      try {
        await api.put('/api/places', { shop: s.shop, lat: g.lat, lon: g.lon, label: g.name, online: false });
        state.cache.clear();
        state.mapShop = s.shop;
        toast(`${s.store} is on the map`);
        render();
      } catch (err) { idle(); error.textContent = err.message; }
    };
    const decline = () => {
      localStorage.setItem('placeGuessNo', JSON.stringify([...declinedGuesses().filter((x) => x !== s.shop), s.shop].slice(-200)));
      box.replaceChildren();
    };
    box.replaceChildren(h('div.guess', { class: wide ? 'wide' : '' },
      h('p.guess-title', g.exact ? 'Kakao found it. Is it this one?' : 'Kakao suggests this one'),
      h('p.guess-name', { lang: 'ko' }, g.name),
      h('p.guess-sub', { lang: 'ko' }, [g.address, g.kind, g.distance >= 2000 ? `${(g.distance / 1000).toFixed(1)} km from your other shops` : ''].filter(Boolean).join(' · ')),
      h('div.guess-actions',
        h('button.smallbtn.solid', { type: 'button', onclick: accept }, 'Yes, put it there'),
        h('button.smallbtn', { type: 'button', onclick: decline }, 'No'),
        g.url ? h('a.smallbtn', { href: g.url, target: '_blank', rel: 'noopener' }, 'See on KakaoMap') : null),
      error));
  }).catch(() => { /* no guess: "Find it" is still there */ });
  return box;
}

// Putting a shop on the map: search for it or drag the map under the pin, once per shop.
function openPlace(s) {
  if (!state.me.canWrite) { toast(state.me.preview ? 'Nothing can be changed in this preview.' : "Your account can't change this."); return; }
  openSheet((close) => {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('mapCentre') || 'null'); } catch { saved = null; }
    const start = s.lat != null ? { lat: s.lat, lon: s.lon, zoom: 17 } : saved && typeof saved.lat === 'number' ? { lat: saved.lat, lon: saved.lon, zoom: 14 } : { lat: 37.5665, lon: 126.978, zoom: 12 };
    const mapEl = h('div.map.pick', { role: 'application', 'aria-label': 'Move the map until the pin is on the shop' });
    setKakaoKey(state.me.mapKey);
    const map = createMap(mapEl, start);
    mapEl.append(h('span.map-pin', icon('pin', 40)));
    const own = Boolean(s.receiptId || s.pick); // the place of one expense added by hand, not of a shop
    let label = '';
    const query = h('input.input', { type: 'search', value: s.shop, placeholder: 'Name of the place, or address', 'aria-label': 'Shop name or address', enterkeyhint: 'search', autocomplete: 'off', style: { height: '48px', borderRadius: '14px' } });
    const results = h('div');
    const picked = h('p.picked', { 'aria-live': 'polite' });
    const nearby = h('div');
    const error = h('p.formerror', { role: 'alert' });
    const find = h('button.smallbtn.solid', { type: 'submit' }, 'Find');
    const far = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m away` : `${(m / 1000).toFixed(1)} km away`);
    const choose = (r) => {
      label = r.name;
      map.setView(r.lat, r.lon, Math.max(map.center().zoom, 17));
      picked.replaceChildren(h('span', `Pin on ${r.name}.`), r.url ? h('a', { href: r.url, target: '_blank', rel: 'noopener' }, 'Check it on KakaoMap') : '');
    };
    // Tapping the shop on the map: the pin goes there, and Kakao says what is at that spot so it can be picked by name.
    const canTap = state.me.placeSearch === 'kakao';
    let tapTurn = 0;
    map.ontap = async ({ lat, lon }) => {
      const turn = ++tapTurn;
      label = '';
      picked.replaceChildren();
      map.setView(lat, lon, Math.max(map.center().zoom, 17));
      if (!canTap) return;
      nearby.replaceChildren(h('p.field-hint', 'Looking at what is here…'));
      try {
        const words = query.value.trim();
        const { results: list } = await api.get(`/api/geo/near?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}${words.length >= 2 ? `&q=${encodeURIComponent(words)}` : ''}`);
        if (turn !== tapTurn) return;
        if (!list.length) { nearby.replaceChildren(h('p.field-hint', 'Kakao knows no shop right here. The pin is where you tapped; save it, or tap again.')); return; }
        const rows = list.map((r) => h('button.row', { type: 'button', 'aria-pressed': 'false', onclick: (e) => {
          choose(r);
          rows.forEach((b) => { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); });
        } },
          h('span.row-main', h('span.row-title', { lang: 'ko' }, r.name), h('span.row-sub.wrap', { lang: 'ko' }, r.address),
            h('span.row-sub.result-meta', [r.kind, r.distance != null ? (r.distance < 10 ? 'right here' : far(r.distance)) : ''].filter(Boolean).join(' · ')))));
        nearby.replaceChildren(h('p.field-hint', 'At this spot, by Kakao. Tap the right one:'), h('div.results', rows));
        // No doubt about it when there is just one, or the nearest carries the name in the search box.
        if (list.length === 1 || (list[0].match && (list[0].distance || 0) <= 60)) rows[0].click();
      } catch (err) { if (turn === tapTurn) nearby.replaceChildren(h('p.field-hint', err.message)); }
    };
    const form = h('form.findrow', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const words = query.value.trim();
      if (words.length < 2) return;
      error.textContent = '';
      const idle = busy(find, '');
      try {
        // Once the map is on a neighbourhood (zoomed in, or after "where am I"), the nearest matches come first.
        const at = map.center();
        const near = at.zoom >= 14 ? `&lat=${at.lat.toFixed(3)}&lon=${at.lon.toFixed(3)}` : '';
        const { results: list, source } = await api.get(`/api/geo?q=${encodeURIComponent(words)}${near}`);
        picked.replaceChildren();
        if (!list.length) { results.replaceChildren(); error.textContent = 'Nothing found. Try the street or the Korean name.'; }
        else {
          results.replaceChildren(h('div.results', list.map((r) => h('button.row', { type: 'button', onclick: () => {
            tapTurn += 1;
            nearby.replaceChildren();
            choose(r);
            mapEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          } },
            h('span.row-main', h('span.row-title', r.name), h('span.row-sub.wrap', r.address),
              r.kind || r.distance != null ? h('span.row-sub.result-meta', [r.kind, r.distance != null ? far(r.distance) : ''].filter(Boolean).join(' · ')) : null)))),
            h('p.field-hint', { style: { marginTop: '6px' } }, source === 'kakao' ? 'Places found by Kakao.' : 'Places found by OpenStreetMap.'));
        }
      } catch (err) { error.textContent = err.message; }
      idle();
    } }, query, find);
    const send = async (button, online) => {
      const centre = map.center();
      const idle = busy(button, 'Saving…');
      try {
        if (!online) localStorage.setItem('mapCentre', JSON.stringify({ lat: centre.lat, lon: centre.lon }));
        if (s.pick) { close(() => s.pick({ lat: centre.lat, lon: centre.lon, label })); return; }
        await api.put('/api/places', { shop: s.shop, receiptId: s.receiptId || null, lat: online ? null : centre.lat, lon: online ? null : centre.lon, label: online ? '' : label, online });
        state.cache.clear();
        if (!online && !own) state.mapShop = s.shop;
        close(() => { toast(online ? 'Marked as an online shop' : `${s.store} is on the map`); render(); });
      } catch (err) { idle(); error.textContent = err.message; }
    };
    const known = s.lat != null || s.online;
    return [
      sheetHead(own ? 'Where was it?' : `Where is ${s.store}?`, close),
      form,
      h('p.field-hint', { style: { marginTop: '-8px' } }, state.me.placeSearch === 'kakao'
        ? 'Finding sends these words, and roughly where the map is, to Kakao by way of your own server.'
        : 'Finding sends only these words to OpenStreetMap, by way of your own server.'),
      error,
      results,
      mapEl,
      picked,
      nearby,
      h('p.field-hint', { style: { marginTop: '-6px' } }, canTap
        ? `Tap the ${own ? 'place' : 'shop'} on the map to pick it by name (the spot you tap goes to Kakao by way of your own server), or move the map until the pin is on it. The round button shows where you are.`
        : `Tap the map, or move it, until the pin is on the ${own ? 'place' : 'shop'}. The round button shows where you are; two fingers or + zoom in.`),
      h('button.btn', { type: 'button', onclick: (e) => send(e.currentTarget, false) }, 'This is the place'),
      own ? null : h('button.textbtn', { type: 'button', onclick: (e) => send(e.currentTarget, true) }, icon('globe', 18), 'Online shop, no location'),
      known ? h('button.textbtn.danger', { type: 'button', onclick: async (e) => {
        if (s.pick) { close(() => s.pick(null)); return; }
        const idle = busy(e.currentTarget, 'Removing…');
        try { await api.del(s.receiptId ? `/api/places?receiptId=${s.receiptId}` : `/api/places?shop=${encodeURIComponent(s.shop)}`); state.cache.clear(); close(() => { toast('Taken off the map'); render(); }); } catch (err) { idle(); error.textContent = err.message; }
      } }, 'Take it off the map') : null,
    ];
  }, { full: true });
}

// ---------- prices ----------

function drawPrices(d) {
  const list = h('div.stack');
  // Products that share a simple name sit together: one row for Rice, each kind of rice inside it.
  const groups = [];
  const byName = new Map();
  for (const p of d.products) {
    let g = byName.get(p.group);
    if (!g) { g = { name: p.group, nameKo: p.groupKo, products: [], times: 0, tally: new Map() }; byName.set(p.group, g); groups.push(g); }
    g.products.push(p);
    g.times += p.times;
    g.tally.set(p.category || 'Uncategorized', (g.tally.get(p.category || 'Uncategorized') || 0) + p.times);
  }
  // A simple name sits under the category most of it was bought in.
  for (const g of groups) g.category = [...g.tally].sort((a, b) => b[1] - a[1])[0][0];
  groups.sort((a, b) => b.times - a.times || a.name.localeCompare(b.name));
  // Categories in the household's usual order; anything uncategorized comes last.
  const usual = state.me.categories.map((c) => c.name);
  const rank = (name) => (name === 'Uncategorized' ? 9999 : usual.includes(name) ? usual.indexOf(name) : 9000);
  const chipBox = h('div.chips', { role: 'group', 'aria-label': 'Category' });
  const productRow = (p, inside) => {
    const cheaper = p.stores > 1 && p.lowest.unit < p.highest;
    return h('a.row', { class: inside ? 'inside' : '', href: `#/product/${encodeURIComponent(p.key)}` },
      h('span.row-main',
        h('span.row-title.wrap', inside ? p.name : p.group),
        !inside && p.name !== p.group ? h('span.row-sub.wrap', p.name) : null,
        p.korean ? h('span.row-sub.ko', { lang: 'ko' }, p.korean) : null,
        h('span.row-sub.wrap', `Bought ${p.times === 1 ? 'once' : p.times + ' times'} · ${plural(p.stores, 'shop')}`),
        cheaper ? h('span.note-good', icon('check', 15), `Lowest at ${p.lowest.store}: ${won(p.lowest.unit)}`) : null),
      h('span.row-side', h('span.row-amount', money(p.latest.unit)), h('small', shortDay(p.latest.date))),
      icon('next', 18));
  };
  const fill = () => {
    const q = state.priceQuery.trim();
    const matches = matcher(q);
    // Searching "rice" finds the whole Rice group; searching a brand finds just that product inside it.
    const shown = groups.map((g) => (matches(g.name, g.nameKo) ? g
      : { ...g, products: g.products.filter((p) => matches(p.name, p.korean, p.key)) })).filter((g) => g.products.length);
    const cats = [...new Set(shown.map((g) => g.category))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    if (state.priceCategory && !cats.includes(state.priceCategory) && !q) state.priceCategory = '';
    const chip = (label, value, lead) => h('button.chip', { type: 'button', class: state.priceCategory === value ? 'on' : '', 'aria-pressed': String(state.priceCategory === value),
      onclick: () => { state.priceCategory = value; window.scrollTo(0, 0); fill(); } }, lead || null, label);
    chipBox.replaceChildren(chip('All', ''), ...cats.map((c) => chip(c, c, h('span.swatch', { style: { background: catColor(c) } }))));
    chipBox.hidden = cats.length < 2 && !state.priceCategory;
    if (!shown.length) {
      list.replaceChildren(emptyState('search', 'No products match', 'Try part of the name, in English or Korean.'));
      return;
    }
    // One card per category. Looking at all of them, each shows its most-bought few until it is opened;
    // a search, or picking one category, shows everything that fits.
    const picked = state.priceCategory && cats.includes(state.priceCategory) ? [state.priceCategory] : cats;
    const FEW = 4;
    list.replaceChildren(...picked.map((cat) => {
      const mine = shown.filter((g) => g.category === cat);
      const whole = Boolean(q) || picked.length === 1 || state.openCats.has(cat) || mine.length <= FEW + 1;
      const rowsOf = (whole ? mine.slice(0, 300) : mine.slice(0, FEW)).map((g) => {
      if (byName.get(g.name).products.length === 1) return productRow(g.products[0], false);
      const open = Boolean(q) || state.openGroups.has(g.name);
      return [
        h('button.row.group', { type: 'button', 'aria-expanded': String(open), onclick: () => {
          if (state.openGroups.has(g.name)) state.openGroups.delete(g.name); else state.openGroups.add(g.name);
          fill();
        } },
          h('span.row-main',
            h('span.row-title.wrap', g.name),
            g.nameKo ? h('span.row-sub.ko', { lang: 'ko' }, g.nameKo) : null,
            h('span.row-sub.wrap', `${plural(g.products.length, 'product')} · bought ${g.times === 1 ? 'once' : g.times + ' times'}`)),
          q ? null : icon('down', 20)),
        open ? g.products.map((p) => productRow(p, true)) : null,
      ];
      });
      const count = mine.reduce((n, g) => n + g.products.length, 0);
      return h('section.card.flush',
        h('div.card-head', h('h2.cat-head', h('span.swatch', { style: { background: catColor(cat) } }), cat), h('span.hint', plural(count, 'product'))),
        h('div.rows', rowsOf),
        q || picked.length === 1 || mine.length <= FEW + 1 ? null : h('button.textbtn.more', { type: 'button', 'aria-expanded': String(whole), onclick: () => {
          if (state.openCats.has(cat)) state.openCats.delete(cat); else state.openCats.add(cat);
          fill();
        } }, whole ? 'Show fewer' : `Show all in ${cat}`, icon(whole ? 'up' : 'down', 18)));
    }));
  };
  fill();
  if (!d.products.length) {
    return h('div.page', h('header.top', h('h1', 'Prices'), moreButton()),
      emptyState('tag', 'Prices appear as you scan', 'Once the same product shows up on two receipts, you can compare what each shop charged.'));
  }
  return h('div.page',
    h('header.top', h('h1', 'Prices'), moreButton()),
    h('p.lede', 'What you paid for each product, shop by shop. The search looks in every category.'),
    h('div.search', icon('search', 20), h('input.input', { type: 'search', placeholder: 'Product · English or 한국어', 'aria-label': 'Search products, in English or Korean', value: state.priceQuery, autocomplete: 'off', oninput: (e) => { state.priceQuery = e.target.value; fill(); } })),
    chipBox,
    list);
}

// The simple name is what a product is found and counted by: Rice, whatever the brand and size.
function openRename(d) {
  openSheet((close) => {
    const has = d.group !== d.name;
    const input = h('input.input', { type: 'text', id: 'simple-name', value: has ? d.group : '', maxlength: 40, placeholder: 'Type a short name', autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'done' });
    const error = h('p.formerror', { role: 'alert' });
    const others = d.groups.filter((g) => g !== d.group).slice(0, 40);
    const save = async (name, button) => {
      if (button.getAttribute('aria-busy')) return;
      button.setAttribute('aria-busy', 'true');
      try {
        const result = await api.post('/api/names', { keys: [d.key], name });
        state.cache.clear();
        close(() => { toast(result.name ? `Now counted as ${result.name}` : 'Back to the automatic name'); render(); });
      } catch (err) {
        button.removeAttribute('aria-busy');
        error.textContent = err.message;
      }
    };
    const saveButton = h('button.btn', { type: 'submit' }, 'Save');
    return [
      sheetHead('Simple name', close),
      h('p.sheet-note', 'A short everyday name, such as Rice or Milk. Products with the same simple name are found and counted together. The full name stays underneath.'),
      h('form.sheet-form', { novalidate: true, onsubmit: (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) { error.textContent = 'Type a name, or pick one below.'; return; }
        save(name, saveButton);
      } },
        h('div.field', h('label', { htmlFor: 'simple-name' }, `Simple name for ${d.name}`), input),
        others.length ? h('div.name-picks', { role: 'group', 'aria-label': 'Names you already use' },
          others.map((g) => h('button.chip', { type: 'button', onclick: () => { input.value = g; error.textContent = ''; } }, g))) : null,
        error,
        saveButton,
        d.named ? h('button.btn.quiet', { type: 'button', onclick: (e) => save('', e.currentTarget) }, 'Use the automatic name') : null),
    ];
  });
}

function drawProduct(d) {
  const several = d.stores.length > 1;
  const spread = d.highest - d.lowest;
  const has = d.group !== d.name;
  return h('div.page',
    backBar('#/prices'),
    h('header.receipt-head',
      h('div.head-main',
        h('h1', d.name),
        d.korean ? h('p.raw', { lang: 'ko' }, d.korean) : null,
        h('p.muted', `${d.category} · bought ${d.times === 1 ? 'once' : d.times + ' times'}`))),
    state.me.canWrite ? h('button.namebtn', { type: 'button', style: { marginTop: '0' }, onclick: () => openRename(d) },
      icon('tag', 18),
      h('span.namebtn-text',
        has ? h('span', 'Counted as ', h('b', d.group), d.groupKo ? h('span', { lang: 'ko' }, ` · ${d.groupKo}`) : null) : h('span', 'Give it a simple name'),
        has && d.siblings ? h('small', `Together with ${plural(d.siblings, 'other product')}`) : null,
        !has ? h('small', 'Such as Rice or Milk, to group it with similar products') : null),
      icon('pencil', 18)) : null,
    h('div.tiles',
      h('div.tile', h('p.tile-label', 'Lowest ever'), h('p.tile-value', money(d.lowest))),
      h('div.tile', h('p.tile-label', 'Last paid'), h('p.tile-value', money(d.latest))),
      h('div.tile', h('p.tile-label', 'Highest ever'), h('p.tile-value', money(d.highest)))),
    h('section.card',
      h('div.card-head', h('h2', 'By shop'), h('span.hint', 'Latest price at each')),
      barList(d.stores.map((s, i) => {
        const cheapest = several && i === 0 && s.latest < d.stores[d.stores.length - 1].latest;
        return { name: s.store, value: s.latest, good: cheapest, badge: cheapest ? 'Cheapest now' : null,
          sub: `Bought ${s.times === 1 ? 'once' : s.times + ' times'} · last on ${shortDay(s.latestDate)}` };
      })),
      several && spread > 0 ? h('p.caption', `${won(spread)} between the lowest and highest price you've paid.`) : null,
      !several ? h('p.caption', 'Bought at one shop so far. Scan it somewhere else to compare.') : null),
    d.history.length > 1 ? h('section.card', h('div.card-head', h('h2', 'Price over time'), h('span.hint', 'One dot per purchase')), lineChart(d.history)) : null,
    h('section.card.flush',
      h('div.card-head', h('h2', 'Purchases')),
      h('div.rows', [...d.history].reverse().map((p) => h('a.row', { href: `#/receipt/${p.receiptId}` },
        h('span.row-main', h('span.row-title', p.store), h('span.row-sub', dayLabel(p.date, true))),
        h('span.row-side', h('span.row-amount', money(p.unit)), p.qty !== 1 ? h('small', `× ${qtyText(p.qty)}`) : null),
        icon('next', 18))))));
}

const VIEWS = {
  home: { tab: 'home', url: () => '/api/home', draw: drawHome },
  check: { tab: 'home', url: () => '/api/check', draw: drawCheck },
  receipts: { tab: 'receipts', url: () => '/api/receipts', draw: drawReceipts },
  receipt: { tab: 'receipts', url: (r) => `/api/receipts/${encodeURIComponent(r.arg)}`, draw: drawReceipt },
  stats: { tab: 'stats', url: () => (state.statsView === 'map' ? `/api/map?${mapQuery()}` : `/api/stats?${statsQuery()}`), draw: drawStats },
  prices: { tab: 'prices', url: () => '/api/prices', draw: drawPrices },
  product: { tab: 'prices', url: (r) => `/api/prices/item?key=${encodeURIComponent(r.arg)}`, draw: drawProduct },
};

// ---------- scanning ----------

async function prepare(file) {
  // Shrinks the photo on the phone so it uploads quickly; the text stays readable.
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (blob) return blob;
  } catch { /* fall through to the original file */ }
  return file;
}

function openScan() {
  if (!state.me.canScan) { toast(state.me.preview ? "Scanning isn't part of this preview." : "Your account isn't in a shared group yet, so receipts can't be added."); return; }
  const photos = [];
  let paidBy = state.me.user.id;
  let sending = false;
  openSheet((close) => {
    const body = h('div.stack', { style: { gap: '16px' } });
    const error = h('p.formerror', { role: 'alert' });
    const addFiles = async (input) => {
      const files = [...input.files];
      input.value = '';
      for (const file of files) {
        if (photos.length >= 6) { error.textContent = 'Six photos is the most for one receipt.'; break; }
        const blob = await prepare(file);
        photos.push({ blob, url: URL.createObjectURL(blob) });
      }
      draw();
    };
    const camera = h('input.vh', { type: 'file', accept: 'image/*', capture: 'environment', tabIndex: -1, 'aria-hidden': 'true', onchange: (e) => addFiles(e.target) });
    const gallery = h('input.vh', { type: 'file', accept: 'image/*', multiple: true, tabIndex: -1, 'aria-hidden': 'true', onchange: (e) => addFiles(e.target) });
    const send = h('button.btn', { type: 'button', onclick: submit }, 'Send');
    async function submit() {
      if (sending) return;
      if (!photos.length) { error.textContent = 'Add a photo of the receipt first.'; return; }
      sending = true;
      error.textContent = '';
      const idle = busy(send, 'Sending…');
      const form = new FormData();
      photos.forEach((p, i) => form.append('photos', p.blob, `photo-${i + 1}.jpg`));
      form.append('paid_by', String(paidBy));
      try {
        await api.post('/api/scan', form);
        photos.forEach((p) => URL.revokeObjectURL(p.url));
        close(() => {
          toast('Sent. Reading takes about a minute.');
          if (parseRoute().name !== 'home') location.hash = '#/home';
          pollScans();
        });
      } catch (err) {
        sending = false;
        error.textContent = err.message;
        idle();
      }
    }
    function draw() {
      const people = state.me.people;
      body.replaceChildren(...[
        photos.length
          ? h('div.shots',
            photos.map((p, i) => h('div.shot',
              h('img', { src: p.url, alt: `Photo ${i + 1}` }),
              photos.length > 1 ? h('span.shot-num', String(i + 1)) : null,
              h('button.shot-x', { type: 'button', 'aria-label': `Remove photo ${i + 1}`, onclick: () => { URL.revokeObjectURL(p.url); photos.splice(i, 1); error.textContent = ''; draw(); } }, icon('x', 16)))),
            photos.length < 6 ? h('button.shot-add', { type: 'button', onclick: () => camera.click() }, icon('plus'), 'Next part') : null)
          : h('div.capture',
            h('button', { type: 'button', onclick: () => camera.click() }, icon('camera', 30), 'Take a photo'),
            h('button', { type: 'button', onclick: () => gallery.click() }, icon('image', 30), 'Choose photos')),
        h('p.muted', photos.length
          ? 'Long receipt? Add the next part, top to bottom, with a little overlap.'
          : 'Lay the receipt flat in good light. A long receipt can be several photos, top to bottom.'),
        photos.length ? h('button.linkbtn', { type: 'button', style: { alignSelf: 'flex-start', marginTop: '-8px' }, onclick: () => gallery.click() }, icon('image', 18), 'Add from your photos') : null,
        people.length > 1 ? h('p.section-label', 'Paid by') : null,
        people.length > 1 ? h('div.segmented', { role: 'group', 'aria-label': 'Paid by' }, people.map((p) => h('button', { type: 'button', class: paidBy === p.id ? 'on' : '', 'aria-pressed': String(paidBy === p.id), onclick: () => { paidBy = p.id; draw(); } }, personDot(p.id), p.name))) : null,
      ].filter(Boolean));
    }
    draw();
    return [sheetHead('New receipt', close), body, camera, gallery, h('div.sheet-grow'), error, send];
  }, { full: true });
}

let pollTimer = null;
function stopPolling() { clearTimeout(pollTimer); pollTimer = null; }

async function pollScans() {
  stopPolling();
  if (!state.me || document.hidden) return;
  try {
    const before = new Map(state.scans.map((s) => [s.id, s.status]));
    const { scans } = await api.get('/api/scans');
    state.scans = scans;
    const finished = scans.filter((s) => s.status !== 'reading' && before.get(s.id) === 'reading');
    drawScans();
    if (finished.length) {
      const done = finished.find((s) => s.status === 'done');
      toast(done ? `${done.receipt.store} · ${won(done.receipt.amount)} added` : "A receipt couldn't be read");
      state.cache.clear();
      if (!sheets.length) render();
    }
  } catch { /* try again on the next round */ }
  if (state.me && state.scans.some((s) => s.status === 'reading')) pollTimer = setTimeout(pollScans, 5000);
}

// ---------- more ----------

function openMore() {
  openSheet((close) => {
    const me = state.me;
    const theme = localStorage.getItem('theme') || 'auto';
    const themeButtons = h('div.segmented', { role: 'group', 'aria-label': 'Appearance' }, [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']].map(([id, label]) =>
      h('button', { type: 'button', class: theme === id ? 'on' : '', 'aria-pressed': String(theme === id), onclick: (e) => {
        localStorage.setItem('theme', id);
        applyTheme();
        themeButtons.querySelectorAll('button').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
        e.currentTarget.classList.add('on');
        e.currentTarget.setAttribute('aria-pressed', 'true');
      } }, label)));
    const go = (iconName, title, sub, open) => h('button.row.tiled', { type: 'button', onclick: () => close(open) },
      h('span.mono', icon(iconName, 22)),
      h('span.row-main', h('span.row-title', title), h('span.row-sub.wrap', sub)),
      icon('next', 18));
    const link = (href, iconName, title, sub) => h('a.row.tiled', { href, target: '_blank', rel: 'noopener' },
      h('span.mono', icon(iconName, 22)),
      h('span.row-main', h('span.row-title', title), h('span.row-sub.wrap', sub)),
      icon('external', 18));
    const signOut = h('button.btn.quiet', { type: 'button', onclick: async () => {
      try { await api.post('/api/logout'); } catch { /* signed out on this phone either way */ }
      close(() => {
        state.me = null;
        state.cache.clear();
        state.scans = [];
        showLogin();
      });
    } }, icon('logout', 20), 'Sign out');
    return [
      h('div.sheet-head', h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px', minWidth: '0' } }, avatar(me.user.id, 40), h('h2', me.user.name)),
        h('button.iconbtn', { type: 'button', 'aria-label': 'Close', onclick: () => close() }, icon('x'))),
      h('p.lede', me.preview ? (me.canWrite ? 'Preview with made-up data. Changes vanish when it restarts.' : 'Preview: nothing here can be changed.') : `Signed in as ${me.user.username}.`),
      h('section.card.flush', h('div.rows',
        go('gauge', 'Budget', 'A limit for the month, and for single categories', openBudget),
        go('repeat', 'Fixed costs', 'Rent and bills that come back every month', openFixed),
        me.people.length > 1 ? go('scale', 'Who owes whom', 'Shared spending, split in half', openBalance) : null,
        go('warn', 'To check', 'Receipts that may have been misread', () => { location.hash = '#/check'; }))),
      h('p.section-label', 'Appearance'),
      me.canWrite ? h('section.card.flush', h('div.rows', go('smile', 'Your picture', 'An emoji instead of your initial', openAvatar))) : null,
      themeButtons,
      me.links.analysis || me.links.wrangler ? h('p.section-label', 'Advanced') : null,
      me.links.analysis || me.links.wrangler ? h('section.card.flush', h('div.rows',
        me.links.analysis ? link(me.links.analysis, 'sliders', 'Build your own charts', 'Your own analysis tool, for questions the Stats tab does not answer') : null,
        me.links.wrangler ? link(me.links.wrangler, 'pencil', 'Categories and accounts', 'Receipt Wrangler, where the receipts are kept') : null)) : null,
      me.preview ? null : signOut,
      h('p.muted', { style: { textAlign: 'center' } }, `${APP_NAME} ${me.version}`),
    ];
  });
}

// An emoji of one's own, shown wherever the app says who paid.
const AVATAR_IDEAS = ['🦊', '🐻', '🐼', '🐱', '🐶', '🐰', '🐯', '🐸', '🐧', '🦉', '🐳', '🐙', '🦄', '🐝', '🌻', '🌵', '🍙', '🍜', '🍓', '🍑', '⭐', '🌙', '☀️', '🔥'];
function openAvatar() {
  openSheet((close) => {
    const mine = state.me.people.find((p) => p.id === state.me.user.id) || {};
    const input = h('input.input.emoji-input', { type: 'text', id: 'avatar-emoji', value: mine.avatar || '', maxlength: 12, placeholder: '🙂', autocomplete: 'off', 'aria-label': 'Your emoji' });
    const error = h('p.formerror', { role: 'alert' });
    const save = async (value, button) => {
      error.textContent = '';
      const idle = busy(button, 'Saving…');
      try {
        state.me = await api.put('/api/profile', { avatar: value });
        state.cache.clear();
        close(() => { toast(value ? 'That is you now.' : 'Back to your initial.'); render(); });
      } catch (err) { idle(); error.textContent = err.message; }
    };
    const keep = h('button.btn', { type: 'button', onclick: () => save(input.value.trim(), keep) }, 'Save');
    const clear = h('button.btn.quiet', { type: 'button', onclick: () => save('', clear) }, 'Use my initial');
    return [
      sheetHead('Your picture', close),
      h('p.sheet-note', 'Pick an emoji, or type any other one from your keyboard. Everyone in the household sees it next to what you paid.'),
      h('div.emoji-grid', { role: 'group', 'aria-label': 'Ideas' }, AVATAR_IDEAS.map((e) =>
        h('button', { type: 'button', 'aria-label': `Use ${e}`, onclick: () => { input.value = e; } }, e))),
      field('Your emoji', input),
      error,
      keep,
      mine.avatar ? clear : null,
    ];
  });
}

// ---------- start ----------

function start() {
  setCurrency(state.me.currency);
  applyTheme();
  buildFrame();
  render();
  pollScans();
}

if (history.state && history.state.sheet) history.replaceState(null, ''); // a reload leaves the old sheet's step behind
window.addEventListener('popstate', () => dropSheets((history.state && history.state.sheet) || 0));
window.addEventListener('hashchange', () => {
  // Going somewhere else closes whatever was open on top.
  while (sheets.length) sheets[sheets.length - 1].remove();
  document.getElementById('layer')?.replaceChildren();
  document.body.style.overflow = '';
  render();
});
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.installPrompt = e; if (state.me && parseRoute().name === 'home' && !sheets.length) redraw(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.me) { if (!sheets.length) render(); pollScans(); } });
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

(async function boot() {
  applyTheme();
  root.replaceChildren(h('div.loading', h('span.spinner')));
  try {
    state.me = await api.get('/api/me');
    start();
  } catch (err) {
    if (err.kind === 'auth') showLogin();
    else root.replaceChildren(h('div.login', h('h1', APP_NAME), h('p.lede', err.message), h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Try again')));
  }
})();
