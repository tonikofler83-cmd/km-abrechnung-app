// Erzeugt Beispiel-Exporte aus den Testdaten und prüft die Kernzellen.
// Aufruf: npm install && npm test   (Pfad zum Daten-Repo optional als Argument)
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorkbook } from '../js/export.js';
import { berechneMonat } from '../js/calc.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.argv[2] || path.join(here, 'testdaten');
const outDir = path.join(here, 'out');
fs.mkdirSync(outDir, { recursive: true });
const tpl = fs.readFileSync(path.join(here, '../assets/vorlage.xlsx'));
const settings = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
const monat = JSON.parse(fs.readFileSync(path.join(dataDir, 'fahrten/2026-11.json'), 'utf8'));

let fehler = 0;
const check = (label, ist, soll) => {
  const ok = JSON.stringify(ist) === JSON.stringify(soll);
  if (!ok) fehler++;
  console.log(`${ok ? 'OK  ' : 'FEHLER'} ${label}: ${JSON.stringify(ist)}${ok ? '' : ' erwartet ' + JSON.stringify(soll)}`);
};

// 1) Beispielmonat
const calc = berechneMonat(settings, monat);
console.log('Berechnung', { km: calc.km, kmGeld: calc.kmGeld, tage: calc.tage, summe: calc.summe });
const { workbook, filename } = await buildWorkbook(ExcelJS, tpl, settings, monat);
await workbook.xlsx.writeFile(path.join(outDir, filename));
check('Dateiname', filename, 'KM-Abrechnung_Max_Mustermann_2026-11.xlsx');
check('Blattreihenfolge', workbook.worksheets.map((w) => w.name), ['Inland', 'Ausland']);
const inl = workbook.getWorksheet('Inland');
check('Inland A3', inl.getCell('A3').value, 'MONAT:  November 2026');
check('Inland K35', inl.getCell('K35').value.formula, 'SUM(J23:K34)');
check('Inland H39', inl.getCell('H39').value.formula, 'K35');
check('Inland K39', inl.getCell('K39').value.formula, 'E39*H39');
check('Inland K47', inl.getCell('K47').value.formula, 'SUM(K39:K46)');
check('Inland K52', inl.getCell('K52').value.formula, 'B52*H52');
check('Inland km-Summe', inl.getCell('K35').value.result, calc.inland.km);
check('Inland Tage H52', inl.getCell('H52').value, calc.inland.tage);
const aus = workbook.getWorksheet('Ausland');
check('Ausland K41', aus.getCell('K41').value.formula, 'SUM(J23:K40)');
check('Ausland K53', aus.getCell('K53').value.formula, 'SUM(K45:K52)');
check('Ausland K58', aus.getCell('K58').value.formula, 'B58*H58');
check('Ausland Zeile 23 km', aus.getCell('J23').value, 236);

// 2) Überlauf: 20 Inlandsfahrten -> Blatt "Inland (2)"
const viele = { ...monat, fahrten: Array.from({ length: 20 }, (_, i) => ({
  id: 'x' + i, datum: `2026-11-${String(i + 1).padStart(2, '0')}`, ort: `Testkunde ${i + 1}`, motiv: 'Kundenbesuch', km: 10, ausland: false,
})) };
const r2 = await buildWorkbook(ExcelJS, tpl, settings, viele);
await r2.workbook.xlsx.writeFile(path.join(outDir, 'Ueberlauf-Test_2026-11.xlsx'));
check('Überlauf Blätter', r2.workbook.worksheets.map((w) => w.name), ['Inland', 'Inland (2)', 'Ausland']);
check('Überlauf K35 Hauptblatt', r2.workbook.getWorksheet('Inland').getCell('K35').value.formula, "SUM(J23:K34)+'Inland (2)'!K35");
check('Überlauf Summe', r2.workbook.getWorksheet('Inland').getCell('K35').value.result, 200);

console.log(fehler ? `\n${fehler} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden. Dateien in tests/out/');
process.exit(fehler ? 1 : 0);
