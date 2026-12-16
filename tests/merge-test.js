// Prüft die Zusammenführung bei Synchronisationskonflikten. Aufruf: node tests/merge-test.js
import { mergeDoc } from '../js/storage/merge.js';
let fehler = 0;
const check = (l, ok) => { if (!ok) fehler++; console.log(`${ok ? 'OK    ' : 'FEHLER'} ${l}`); };
const k = (o) => ({ id: 'k1', name: 'A', km: 10, updatedAt: 't1', ...o });
let asked = 0; const res = async () => { asked++; return 'local'; };
let r = await mergeDoc('kunden.json', { kunden: [k()] }, { kunden: [k({ lastUsed: '2026-12-01' })] }, { kunden: [k({ lastUsed: '2026-12-02' })] }, res);
check('Nur "zuletzt genutzt" geändert: keine Rückfrage', asked === 0 && r.kunden[0].lastUsed === '2026-12-02');
r = await mergeDoc('kunden.json', { kunden: [k()] }, { kunden: [k({ km: 20, updatedAt: 't2' }), { id: 'k2', name: 'B' }] }, { kunden: [k({ name: 'A2', updatedAt: 't3' })] }, res);
check('Gleicher Kunde beidseitig geändert: Rückfrage', asked === 1 && r.kunden.length === 2);
const f = (id, km) => ({ id, datum: '2026-12-01', km, updatedAt: 'x' + km });
r = await mergeDoc('fahrten/2026-12.json', { fahrten: [f('a', 1)], abgeschlossen: false, metaUpdatedAt: '0' },
  { fahrten: [f('a', 1), f('b', 2)], abgeschlossen: false, metaUpdatedAt: '0' },
  { fahrten: [f('a', 5), f('c', 3)], abgeschlossen: true, metaUpdatedAt: '1' }, res);
check('Fahrten beider Geräte bleiben erhalten', JSON.stringify(r.fahrten.map((x) => x.id + x.km)) === '["a5","b2","c3"]' && r.abgeschlossen === true && asked === 1);
console.log(fehler ? `${fehler} Fehler` : 'Alle Merge-Prüfungen bestanden.');
process.exit(fehler ? 1 : 0);
