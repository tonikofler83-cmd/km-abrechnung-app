// Hilfsfunktionen: Formatierung (de-DE), Datum, IDs

export const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli',
  'August', 'September', 'Oktober', 'November', 'Dezember'];

const fmtEuro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const fmtNum = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const fmtRate = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 4, maximumFractionDigits: 4 });

export const euro = (v) => fmtEuro.format(Number(v) || 0);
export const num = (v) => fmtNum.format(Number(v) || 0);
export const rate = (v) => fmtRate.format(Number(v) || 0);

/** Parst deutsche oder englische Zahleneingabe ("1.234,5" / "1234.5" / "12,5") */
export function parseNum(input) {
  if (typeof input === 'number') return input;
  if (input == null) return 0;
  let s = String(input).trim().replace(/\s|€/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export const pad = (n) => String(n).padStart(2, '0');

/** ISO-Datum (YYYY-MM-DD) in lokaler Zeit */
export function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const ym = (iso) => iso.slice(0, 7);
export const currentYm = () => isoDate().slice(0, 7);

/** TT.MM.JJJJ */
export function deDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}
export function weekday(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(y, m - 1, d).getDay()];
}
export function monthLabel(ymStr) {
  const [y, m] = ymStr.split('-').map(Number);
  return `${MONATE[m - 1]} ${y}`;
}
export function addMonths(ymStr, delta) {
  const [y, m] = ymStr.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
export function addDays(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + delta));
}

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
export const now = () => new Date().toISOString();

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const clone = (o) => JSON.parse(JSON.stringify(o));

/** Dateiname-sicher */
export const safeName = (s) => String(s || 'Verwalter').trim().replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_');
