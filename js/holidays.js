// Feiertage Italien (national) + Südtirol (Pfingstmontag) + eigene Feiertage (z. B. Patronatsfest)
// Quellen: Gesetz 260/1949 i.d.g.F.; 4. Oktober (San Francesco) national ab 2026 (Gesetz, GU vom 10.10.2025);
// Pfingstmontag in Südtirol arbeitsfrei.

import { isoDate, pad } from './util.js';

/** Ostersonntag (Gauß/Anonymous Gregorian) */
export function ostersonntag(y) {
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
  const d = Math.floor(b / 4); const e = b % 4; const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day);
}

const plusTage = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export const defaultKalender = () => ({
  arbeitstage: [1, 2, 3, 4, 5], // 0 = So, 1 = Mo, ... 6 = Sa
  pfingstmontag: true,           // Südtirol
  eigene: [],                    // [{ id, datum: 'YYYY-MM-DD', name, jaehrlich: true }]
});

const cache = new Map();

/** Map ISO-Datum -> Name aller Feiertage eines Jahres */
export function feiertage(y, kalender = defaultKalender()) {
  const key = y + JSON.stringify(kalender);
  if (cache.has(key)) return cache.get(key);
  const m = new Map();
  const add = (mo, d, name) => m.set(`${y}-${pad(mo)}-${pad(d)}`, name);
  add(1, 1, 'Neujahr');
  add(1, 6, 'Heilige Drei Könige');
  const ostern = ostersonntag(y);
  m.set(isoDate(ostern), 'Ostersonntag');
  m.set(isoDate(plusTage(ostern, 1)), 'Ostermontag');
  add(4, 25, 'Tag der Befreiung');
  add(5, 1, 'Tag der Arbeit');
  add(6, 2, 'Tag der Republik');
  add(8, 15, 'Mariä Himmelfahrt');
  if (y >= 2026) add(10, 4, 'Hl. Franz von Assisi');
  add(11, 1, 'Allerheiligen');
  add(12, 8, 'Mariä Empfängnis');
  add(12, 25, 'Weihnachten');
  add(12, 26, 'Stephanstag');
  if (kalender.pfingstmontag !== false) m.set(isoDate(plusTage(ostern, 50)), 'Pfingstmontag (Südtirol)');
  for (const e of kalender.eigene || []) {
    if (!e.datum) continue;
    if (e.jaehrlich) m.set(`${y}${e.datum.slice(4)}`, e.name || 'Feiertag');
    else if (e.datum.startsWith(String(y))) m.set(e.datum, e.name || 'Feiertag');
  }
  cache.set(key, m);
  return m;
}

export function feiertagName(iso, kalender) {
  return feiertage(Number(iso.slice(0, 4)), kalender).get(iso) || null;
}
export function wochentag(iso) {
  const [y, mo, d] = iso.split('-').map(Number);
  return new Date(y, mo - 1, d).getDay();
}
export const istWochenende = (iso) => [0, 6].includes(wochentag(iso));
export function istArbeitstag(iso, kalender = defaultKalender()) {
  return (kalender.arbeitstage || [1, 2, 3, 4, 5]).includes(wochentag(iso)) && !feiertagName(iso, kalender);
}

/** Alle Tage eines Monats als ISO-Strings */
export function tageImMonat(ymStr) {
  const [y, m] = ymStr.split('-').map(Number);
  const n = new Date(y, m, 0).getDate();
  return Array.from({ length: n }, (_, i) => `${ymStr}-${pad(i + 1)}`);
}

/** Mo bis So der Woche, in der iso liegt */
export function wocheVon(iso) {
  const [y, mo, d] = iso.split('-').map(Number);
  const date = new Date(y, mo - 1, d);
  const diff = (date.getDay() + 6) % 7; // Montag = 0
  return Array.from({ length: 7 }, (_, i) => isoDate(new Date(y, mo - 1, d - diff + i)));
}
