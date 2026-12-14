// Small helpers shared by the screens and the charts.

const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'hidden', 'multiple', 'type', 'href', 'src', 'alt', 'id', 'name', 'placeholder', 'title', 'tabIndex', 'htmlFor', 'autocomplete', 'inputMode', 'accept', 'target', 'rel', 'loading']);

// h('div.card.big', {onclick}, child, 'text') builds an element. Text always goes in as text, never as HTML.
export function h(tag, ...args) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  const add = (item) => {
    if (item == null || item === false) return;
    if (item instanceof Node) el.append(item);
    else if (Array.isArray(item)) item.forEach(add);
    else if (typeof item === 'object') {
      for (const [key, value] of Object.entries(item)) {
        if (value == null || value === false) continue;
        if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
        else if (key === 'style') Object.assign(el.style, value);
        else if (key === 'class') el.classList.add(...String(value).split(' ').filter(Boolean));
        else if (PROPS.has(key)) el[key] = value;
        else el.setAttribute(key, value === true ? '' : value);
      }
    } else el.append(document.createTextNode(String(item)));
  };
  args.forEach(add);
  return el;
}

// The sign in front of amounts. It comes from the server's settings (CURRENCY_SYMBOL); amounts are whole numbers.
let CUR = '₩';
export const setCurrency = (sign) => { if (sign) CUR = sign; };
export const currency = () => CUR;

export const won = (n) => (n < 0 ? '−' : '') + CUR + Math.abs(Math.round(n || 0)).toLocaleString('en-US');

// The same amount as an element: the currency sign is set smaller and lighter, so the digits lead.
export function money(n) {
  const value = Math.round(n || 0);
  return h('span.won', value < 0 ? '−' : null, h('span.cur', CUR), Math.abs(value).toLocaleString('en-US'));
}

// A whole amount from whatever was typed: "12,500", "₩12500", "12 500".
export function parseWon(text) {
  const digits = String(text || '').replace(/[^\d]/g, '');
  return digits ? Math.min(Number(digits), 1e9) : 0;
}

// An amount box that keeps its thousands commas while you type.
export function amountInput(value, attrs = {}) {
  const input = h('input.input.amount', { type: 'text', inputMode: 'numeric', autocomplete: 'off', placeholder: '0',
    value: value ? Math.round(value).toLocaleString('en-US') : '', ...attrs });
  input.addEventListener('input', () => tidyAmount(input));
  return input;
}

// Puts the commas back while someone types, and keeps the cursor where it was.
export function tidyAmount(input) {
  const at = input.selectionStart == null ? input.value.length : input.selectionStart;
  const before = input.value.slice(0, at).replace(/\D/g, '').replace(/^0+/, '').length;
  const n = parseWon(input.value);
  const text = n ? n.toLocaleString('en-US') : '';
  if (text !== input.value) {
    input.value = text;
    let pos = 0;
    for (let seen = 0; pos < text.length && seen < before; pos += 1) if (/\d/.test(text[pos])) seen += 1;
    try { input.setSelectionRange(pos, pos); } catch (e) { /* not focused */ }
  }
  return n;
}

const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function shiftDay(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d + days));
}
export function ordinal(n) {
  const tail = n % 100;
  if (tail >= 11 && tail <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

export function compact(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e4) return (n / 1e3).toFixed(n % 1e3 ? 1 : 0).replace(/\.0$/, '') + 'K';
  return Math.round(n).toLocaleString('en-US');
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Dates arrive as 'YYYY-MM-DD' and are calendar days, not moments, so no time zone is involved.
export function parseDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export const monthName = (iso) => MONTHS[parseDay(iso).getMonth()];
export const monthShort = (iso) => monthName(iso).slice(0, 3);
export const yearOf = (iso) => parseDay(iso).getFullYear();
export function dayLabel(iso, withYear = false) {
  const d = parseDay(iso);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}${withYear ? ' ' + d.getFullYear() : ''}`;
}
export function shortDay(iso) {
  const d = parseDay(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
}
export function longDay(iso) {
  const d = parseDay(iso);
  return `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

// ---------- searching, in English and Korean ----------

const CHOSEONG = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Lower case, no spaces, one Unicode form: "서울 우유" finds "서울우유" and "seoul milk" finds "Seoul Milk".
export const fold = (text) => (text || '').normalize('NFC').toLowerCase().replace(/\s+/g, '');

// The first consonant of every Korean syllable, so typing ㅅㅇㅇㅇ finds 서울우유.
function initials(text) {
  let out = '';
  for (const ch of fold(text)) {
    const index = ch.charCodeAt(0) - 0xac00;
    out += index >= 0 && index <= 11171 ? CHOSEONG[Math.floor(index / 588)] : ch;
  }
  return out;
}

// matcher('우유')('Seoul Milk 1L', '서울우유 1L') is true when any of the texts contains the search words.
export function matcher(query) {
  const q = fold(query);
  if (!q) return () => true;
  if (/^[ㄱ-ㅎ]+$/.test(q)) return (...texts) => texts.some((t) => t && initials(t).includes(q));
  // While a Korean word is being typed its last syllable is unfinished: 우 should already find 울,
  // and 서울ㅇ should already find 서울우.
  const last = q[q.length - 1];
  const code = last.charCodeAt(0);
  let tail = escapeRe(last);
  if (code >= 0xac00 && code <= 0xd7a3 && (code - 0xac00) % 28 === 0) {
    tail = `[${last}-${String.fromCharCode(code + 27)}]`;
  } else if (CHOSEONG.includes(last)) {
    const base = 0xac00 + CHOSEONG.indexOf(last) * 588;
    tail = `[${String.fromCharCode(base)}-${String.fromCharCode(base + 587)}]`;
  }
  const pattern = new RegExp(escapeRe(q.slice(0, -1)) + tail);
  return (...texts) => texts.some((t) => t && pattern.test(fold(t)));
}

export const qtyText =(q) => (Number.isInteger(q) ? String(q) : q.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
export const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
export const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
