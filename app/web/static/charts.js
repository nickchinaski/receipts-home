// Charts, drawn with plain elements so they stay sharp at any width and follow light and dark mode.
// Rules they follow: thin bars with a rounded tip, quiet gridlines, values written in text colour
// (never in the bar's colour), colour only where it tells two things apart, and every number
// reachable without hovering.
import { h, won, money, compact, percent, dayLabel, shortDay, monthName, monthShort, yearOf, plural } from './util.js';

function niceStep(rough) {
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  const unit = rough / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10) * power;
}

function scaleFromZero(max) {
  if (max <= 0) return { top: 1, ticks: [0] };
  const step = niceStep(max / 3);
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let t = 0; t <= top + step / 2; t += step) ticks.push(t);
  return { top, ticks };
}

function bucketName(bucket, unit) {
  if (unit === 'day') return dayLabel(bucket.start);
  if (unit === 'week') return bucket.start === bucket.end ? shortDay(bucket.start) : `${shortDay(bucket.start)} – ${shortDay(bucket.end)}`;
  return `${monthName(bucket.start)} ${yearOf(bucket.start)}`;
}

function axisLabel(bucket, index, count, unit) {
  if (unit === 'day') {
    const day = Number(bucket.start.slice(8));
    // A range that runs into a new month names the month where it starts.
    if (day === 1 && index > 0) return shortDay(bucket.start);
    return day === 1 || day % 7 === 1 ? String(day) : '';
  }
  if (unit === 'week') return index % Math.ceil(count / 5) === 0 ? shortDay(bucket.start) : '';
  const every = Math.ceil(count / 12);
  return index % every === 0 ? monthShort(bucket.start) : '';
}

function frame(series, unit, top, ticks) {
  const value = h('strong.readout-value');
  const label = h('span.readout-label');
  const readout = h('p.readout', { 'aria-live': 'polite' }, value, label);
  const plot = h('div.col-plot');
  ticks.forEach((t) => plot.append(h('div.gridline', { class: t === 0 ? 'base' : '', style: { bottom: `${(t / top) * 100}%` } }, h('span.gridlabel', compact(t)))));
  const cols = h('div.col-cols');
  const axis = h('div.col-axis', { 'aria-hidden': 'true' });
  series.forEach((bucket, index) => axis.append(h('span.col-tick', h('span', axisLabel(bucket, index, series.length, unit)))));
  plot.append(cols);
  return { value, label, readout, plot, cols, axis };
}

function listen(slot, pick) {
  slot.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') pick(); });
  slot.addEventListener('focus', pick);
  slot.addEventListener('click', pick);
}

// Spending over time. The line above the bars reads out the busiest period, or the bar you tap.
export function columnChart(series, { unit, today, noun = 'receipt' }) {
  const max = Math.max(0, ...series.map((b) => b.total));
  const { top, ticks } = scaleFromZero(max);
  const f = frame(series, unit, top, ticks);
  let chosen = null;
  const slots = series.map((bucket, index) => {
    const bar = h('span.col-bar', { style: { height: bucket.total ? `max(3px, ${(bucket.total / top) * 100}%)` : '0' } });
    const slot = h('button.col-slot', { type: 'button', 'aria-label': `${bucketName(bucket, unit)}: ${won(bucket.total)}, ${plural(bucket.count, noun)}` }, bar);
    // Days that haven't come yet get a tick on the baseline, so an empty stretch doesn't read as "spent nothing".
    if (today && bucket.start > today) slot.classList.add('future');
    listen(slot, () => select(index, true));
    f.cols.append(slot);
    return slot;
  });
  function select(index, byUser) {
    if (chosen != null) slots[chosen].classList.remove('on');
    chosen = index;
    const bucket = series[index];
    slots[index].classList.add('on');
    f.cols.classList.toggle('picked', byUser);
    f.value.replaceChildren(money(bucket.total));
    f.label.textContent = `${byUser ? '' : 'Most spent: '}${bucketName(bucket, unit)} · ${plural(bucket.count, noun)}`;
  }
  const peak = series.reduce((best, b, i) => (b.total > series[best].total ? i : best), 0);
  if (max > 0) select(peak, false);
  else { f.value.replaceChildren(money(0)); f.label.textContent = 'Nothing spent in this period'; }
  return h('div.colchart', f.readout, f.plot, f.axis);
}

// The same stretches of time, each bar piled up by category. Every category keeps its colour and its
// place in the pile; the legend names them and shows the amounts of the bar you tap.
export function stackedChart(series, stack, { unit, today, colorOf }) {
  const sums = stack.values.map((row) => row.reduce((a, b) => a + b, 0));
  const { top, ticks } = scaleFromZero(Math.max(0, ...sums));
  const f = frame(series, unit, top, ticks);
  const whole = stack.names.map((_, column) => stack.values.reduce((sum, row) => sum + row[column], 0));
  const amounts = stack.names.map(() => h('span.legend-value'));
  const legend = h('div.legend.two', stack.names.map((name, i) => h('span.legend-item',
    h('span.swatch', { style: { background: colorOf(name) } }), h('span.legend-name', name), amounts[i])));
  let chosen = null;
  const slots = series.map((bucket, index) => {
    const pile = h('span.col-pile');
    stack.values[index].forEach((amount, column) => {
      if (amount > 0) pile.append(h('span.col-seg', { style: { height: `max(2px, ${(amount / top) * 100}%)`, background: colorOf(stack.names[column]) } }));
    });
    const parts = stack.names.map((name, column) => (stack.values[index][column] ? `${name} ${won(stack.values[index][column])}` : '')).filter(Boolean);
    const slot = h('button.col-slot', { type: 'button', 'aria-label': `${bucketName(bucket, unit)}: ${won(sums[index])}${parts.length ? '. ' + parts.join(', ') : ''}` }, pile);
    if (today && bucket.start > today) slot.classList.add('future');
    slot.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') select(index); });
    slot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') select(null); });
    slot.addEventListener('focus', () => select(index));
    // Tapping the chosen bar again goes back to the whole period.
    slot.addEventListener('pointerdown', () => { slot.dataset.was = chosen === index ? '1' : ''; });
    slot.addEventListener('click', () => select(slot.dataset.was ? null : index));
    f.cols.append(slot);
    return slot;
  });
  function select(index) {
    if (chosen != null) slots[chosen].classList.remove('on');
    chosen = index;
    f.cols.classList.toggle('picked', index != null);
    if (index != null) slots[index].classList.add('on');
    const shown = index == null ? whole : stack.values[index];
    shown.forEach((amount, i) => amounts[i].replaceChildren(money(amount)));
    f.value.replaceChildren(money(shown.reduce((a, b) => a + b, 0)));
    f.label.textContent = index == null ? 'All of it, by category. Tap a bar to see one.' : bucketName(series[index], unit);
  }
  select(null);
  return h('div.colchart', f.readout, f.plot, f.axis, legend);
}

// The same numbers as a plain table, for anyone who prefers reading to looking.
export function seriesTable(series, { unit, noun = 'receipt' }) {
  const rows = series.filter((b) => b.count > 0);
  if (!rows.length) return h('p.muted', 'Nothing spent in this period.');
  return h('table.datatable',
    h('thead', h('tr', h('th', { scope: 'col' }, unit === 'day' ? 'Day' : unit === 'week' ? 'Week' : 'Month'), h('th', { scope: 'col' }, noun === 'item' ? 'Items' : 'Receipts'), h('th', { scope: 'col' }, 'Spent'))),
    h('tbody', rows.map((b) => h('tr', h('td', bucketName(b, unit)), h('td', String(b.count)), h('td', won(b.total))))));
}

export function stackTable(series, stack, { unit }) {
  const rows = series.map((b, i) => [b, stack.values[i]]).filter(([, row]) => row.some((v) => v > 0));
  if (!rows.length) return h('p.muted', 'Nothing spent in this period.');
  return h('div.tablewrap', h('table.datatable.wide',
    h('thead', h('tr', h('th', { scope: 'col' }, unit === 'day' ? 'Day' : unit === 'week' ? 'Week' : 'Month'), stack.names.map((n) => h('th', { scope: 'col' }, n)))),
    h('tbody', rows.map(([b, row]) => h('tr', h('td', bucketName(b, unit)), row.map((v) => h('td', v ? won(v) : '–')))))));
}

// Ranked horizontal bars: name and amount on one line, the bar underneath.
// A row may carry a small colour dot (its category) so the bars themselves can stay one quiet colour.
export function barList(rows, { total = 0 } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h('div.barlist', rows.map((row) => {
    const share = total > 0 ? `${percent(row.value, total)}%` : null;
    const inner = [
      h('span.bar-head',
        h('span.bar-name', row.dot ? h('span.swatch', { style: { background: row.dot } }) : null, h('span.bar-text', row.name), row.badge ? h('span.badge.good', row.badge) : null),
        h('span.bar-value', share ? h('span.bar-share', share) : null, money(row.value))),
      h('span.bar-track', h('span.bar-fill', { class: row.good ? 'good' : '', style: { width: `max(4px, ${(row.value / max) * 100}%)` } })),
      row.sub ? h('span.bar-sub', row.sub) : null,
    ];
    if (row.onclick) return h('button.bar-row.tap', { type: 'button', onclick: row.onclick }, inner);
    return row.href ? h('a.bar-row', { href: row.href }, inner) : h('div.bar-row', inner);
  }));
}

// One whole split into parts: who paid. The legend names each part, so colour is never the only clue.
export function splitBar(parts, { tall = false } = {}) {
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  const summary = parts.map((p) => `${p.name} ${won(p.value)} (${percent(p.value, total)}%)`).join(', ');
  const bar = h('div.split', { class: tall ? 'tall' : '', role: 'img', 'aria-label': summary });
  parts.filter((p) => p.value > 0).forEach((p) => {
    const share = percent(p.value, total);
    bar.append(h('span.seg', { style: { flexGrow: String(p.value), background: p.color, color: p.ink || '#ffffff' }, title: `${p.name}: ${won(p.value)} (${share}%)` }, tall && share >= 14 ? h('span', `${share}%`) : null));
  });
  if (!total) bar.classList.add('empty');
  const legend = h('div.legend', parts.map((p) => h('span.legend-item', h('span.swatch', { style: { background: p.color } }), h('span.legend-name', p.name), h('span.legend-value', money(p.value)))));
  return h('div.splitwrap', bar, legend);
}

// Spending against a limit. Green while there is room, amber near the limit, orange once over it;
// the words next to it say the same, so the colour is never the only signal.
// The small tick marks where an even pace through the month would be today.
export function meter({ spent, limit, pace = null, small = false }) {
  const over = spent > limit;
  const scale = Math.max(limit, spent, 1);
  const ratio = limit > 0 ? spent / limit : 0;
  const tone = over ? 'over' : ratio >= 0.85 ? 'near' : 'ok';
  return h('div.meter', { class: `${tone}${small ? ' small' : ''}`, role: 'img', 'aria-label': `${won(spent)} of ${won(limit)}` },
    h('span.meter-fill', { style: { width: `${(Math.min(spent, limit) / scale) * 100}%` } }),
    over ? h('span.meter-over', { style: { left: `${(limit / scale) * 100}%`, width: `${((spent - limit) / scale) * 100}%` } }) : null,
    over ? h('span.meter-notch', { style: { left: `${(limit / scale) * 100}%` } }) : null,
    pace != null && !over && pace > 0 && pace < 1 ? h('span.meter-pace', { style: { left: `${pace * 100}%` }, title: 'An even pace through the month would be here today' }) : null);
}

// Who owes whom: a track with a notch in the middle and a person at each end.
// The fill grows from the middle toward the person who is owed, in that person's colour.
export function balanceBar({ left, right, owedSide, fraction, color }) {
  const half = Math.max(0.06, Math.min(1, fraction)) * 50;
  const fill = owedSide ? h('span.bal-fill', { style: { background: color, width: `${half}%`, [owedSide === 'left' ? 'right' : 'left']: '50%' } }) : null;
  return h('div.bal', { 'aria-hidden': 'true' }, left, h('div.bal-track', fill, h('span.bal-notch')), right);
}

// A product's unit price over time. One line; the shop is named in the readout.
export function lineChart(points) {
  const values = points.map((p) => p.unit);
  let low = Math.min(...values);
  let high = Math.max(...values);
  const lowest = low;
  if (low === high) { low = low * 0.9; high = high * 1.1 || 1; }
  const step = niceStep((high - low) / 2);
  const bottom = Math.max(0, Math.floor(low / step) * step - (low % step === 0 ? step : 0));
  let topValue = Math.ceil(high / step) * step;
  if (topValue === high) topValue += step;
  const ticks = [];
  for (let t = bottom; t <= topValue + step / 2; t += step) ticks.push(t);
  const times = points.map((p) => new Date(p.date).getTime());
  const first = Math.min(...times);
  const span = Math.max(...times) - first;
  const xs = points.map((p, i) => (span > 0 ? 4 + ((times[i] - first) / span) * 92 : points.length > 1 ? 4 + (i / (points.length - 1)) * 92 : 50));
  const ys = points.map((p) => 100 - ((p.unit - bottom) / (topValue - bottom)) * 100);

  const value = h('strong.readout-value');
  const label = h('span.readout-label');
  const readout = h('p.readout', { 'aria-live': 'polite' }, value, label);
  const plot = h('div.line-plot');
  ticks.forEach((t) => plot.append(h('div.gridline', { style: { bottom: `${((t - bottom) / (topValue - bottom)) * 100}%` } }, h('span.gridlabel', compact(t)))));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  line.setAttribute('points', xs.map((x, i) => `${x.toFixed(2)},${ys[i].toFixed(2)}`).join(' '));
  // A line only where it means something: purchases at one shop. Across shops, each dot stands alone.
  if (new Set(points.map((p) => p.store)).size === 1) svg.append(line);
  const stage = h('div.line-stage');
  stage.append(svg);
  let chosen = null;
  const several = new Set(values).size > 1;
  const dots = points.map((p, i) => {
    const cheapest = several && p.unit === lowest;
    const dot = h('button.dot', { type: 'button', class: cheapest ? 'low' : '', style: { left: `${xs[i]}%`, top: `${ys[i]}%` }, 'aria-label': `${dayLabel(p.date, true)}, ${p.store}: ${won(p.unit)}${cheapest ? ', the lowest' : ''}` }, h('span'));
    listen(dot, () => select(i));
    stage.append(dot);
    return dot;
  });
  function select(i) {
    if (chosen != null) dots[chosen].classList.remove('on');
    chosen = i;
    dots[i].classList.add('on');
    value.replaceChildren(money(points[i].unit));
    label.textContent = `${points[i].store} · ${dayLabel(points[i].date, true)}`;
  }
  select(points.length - 1);
  plot.append(stage);
  const axis = h('div.line-axis', { 'aria-hidden': 'true' }, h('span', shortDay(points[0].date)), h('span', shortDay(points[points.length - 1].date)));
  return h('div.linechart', readout, plot, axis, several ? h('p.caption.keyline', h('span.keydot'), 'Ringed in green: the lowest price you paid') : null);
}
