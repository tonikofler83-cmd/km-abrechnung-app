// Prüft die Feiertagsberechnung. Aufruf: node tests/holidays-test.js
import { feiertage, ostersonntag, istArbeitstag, wocheVon } from '../js/holidays.js';
import { isoDate } from '../js/util.js';
let fehler = 0;
const check = (l, ok) => { if (!ok) fehler++; console.log(`${ok ? 'OK    ' : 'FEHLER'} ${l}`); };
check('Ostern 2026 = 05.04.', isoDate(ostersonntag(2026)) === '2026-04-05');
check('Ostern 2027 = 28.03.', isoDate(ostersonntag(2027)) === '2027-03-28');
const f26 = feiertage(2026);
check('Ostermontag 2026', f26.get('2026-04-06') === 'Ostermontag');
check('Pfingstmontag 2026 (25.05.)', f26.get('2026-05-25')?.startsWith('Pfingstmontag'));
check('4. Oktober ab 2026', f26.has('2026-10-04') && !feiertage(2025).has('2025-10-04'));
check('Pfingstmontag abschaltbar', !feiertage(2026, { arbeitstage: [1, 2, 3, 4, 5], pfingstmontag: false, eigene: [] }).has('2026-05-25'));
const k = { arbeitstage: [1, 2, 3, 4, 5], pfingstmontag: true, eigene: [{ datum: '2020-10-21', name: 'Patronatsfest', jaehrlich: true }] };
check('Eigener jährlicher Feiertag', feiertage(2027, k).get('2027-10-21') === 'Patronatsfest');
check('08.12.2026 kein Arbeitstag, 09.12. schon', !istArbeitstag('2026-12-08') && istArbeitstag('2026-12-09'));
check('Woche vom 16.12.2026 beginnt Mo 14.12.', wocheVon('2026-12-16')[0] === '2026-12-14');
console.log(fehler ? `${fehler} Fehler` : 'Alle Feiertags-Prüfungen bestanden.');
process.exit(fehler ? 1 : 0);
