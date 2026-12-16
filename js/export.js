// Excel-Export auf Basis der eingebetteten Vorlage (assets/vorlage.xlsx).
// Läuft im Browser (window.ExcelJS) und in Node (Tests), ExcelJS wird übergeben.

import { berechneMonat, zusammenfassen, SPESEN_FELDER } from './calc.js';
import { monthLabel, safeName, MONATE } from './util.js';

// Zellbelegung je Blatt (aus der Vorlage ermittelt)
export const LAYOUT = {
  inland: {
    sheet: 'Inland', first: 23, last: 34, total: 35, rate: 39, spesenFirst: 41, gesamt: 47,
    pausch: 52, abrechnung: 'A37', printArea: 'A1:K61',
  },
  ausland: {
    sheet: 'Ausland', first: 23, last: 40, total: 41, rate: 45, spesenFirst: 47, gesamt: 53,
    pausch: 58, abrechnung: 'A43', printArea: 'A1:K67',
  },
};

const DATE_FMT = 'dd.mm.yyyy';

export function exportFilename(settings, ymStr) {
  return `KM-Abrechnung_${safeName(settings.verwalter)}_${ymStr}.xlsx`;
}

// Vorlagenzellen teilen sich Stil-Objekte: vor jeder Änderung kopieren, sonst wirkt sie auf alle Zellen.
function style(cell, patch) {
  const st = JSON.parse(JSON.stringify(cell.style || {}));
  cell.style = { ...st, ...patch };
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out.length ? out : [[]];
}

/** Kopiert ein Vorlagenblatt (inkl. verbundener Zellen) als neues Blatt in wb. */
async function cloneSheet(ExcelJS, templateBuffer, wb, srcName, newName) {
  const tpl = new ExcelJS.Workbook();
  await tpl.xlsx.load(templateBuffer);
  const src = tpl.getWorksheet(srcName);
  const ws = wb.addWorksheet(newName);
  const model = { ...src.model, name: newName, id: ws.id };
  ws.model = model;
  // Merges explizit setzen (werden beim Model-Übertrag nicht immer übernommen)
  for (const range of src.model.merges || []) {
    try { ws.mergeCells(range); } catch { /* bereits verbunden */ }
  }
  return ws;
}

function fillHeader(ws, settings, ymStr, kind) {
  const [y, m] = ymStr.split('-').map(Number);
  ws.getCell('A3').value = kind === 'inland'
    ? `MONAT:  ${monthLabel(ymStr)}`
    : `Jahr:  ${y}   Monat: ${MONATE[m - 1]}`;
  ws.getCell('B5').value = settings.betrieb || null;
  ws.getCell('B7').value = settings.verwalter || null;
  const firma = settings.fahrzeug?.eigentum === 'firma';
  ws.getCell('C9').value = firma ? null : 'X';
  ws.getCell('F9').value = firma ? 'X' : null;
  for (const a of ['C9', 'F9']) style(ws.getCell(a), { alignment: { horizontal: 'center', vertical: 'middle' } });
  ws.getCell('I9').value = settings.fahrzeug?.modell || null;
  ws.getCell('B11').value = settings.fahrzeug?.kennzeichen || null;
}

function fillRows(ws, L, rows) {
  for (let r = L.first; r <= L.last; r++) {
    const f = rows[r - L.first];
    const a = ws.getCell(`A${r}`);
    style(a, { numFmt: DATE_FMT, alignment: { horizontal: 'center', vertical: 'middle' } });
    if (!f) { a.value = null; ws.getCell(`B${r}`).value = null; ws.getCell(`G${r}`).value = null; ws.getCell(`J${r}`).value = null; continue; }
    const [y, m, d] = f.datum.split('-').map(Number);
    a.value = new Date(Date.UTC(y, m - 1, d));
    ws.getCell(`B${r}`).value = f.ort || '';
    style(ws.getCell(`B${r}`), { alignment: { horizontal: 'left', vertical: 'middle', shrinkToFit: true, indent: 1 } });
    ws.getCell(`G${r}`).value = f.motiv || '';
    style(ws.getCell(`G${r}`), { alignment: { horizontal: 'left', vertical: 'middle', shrinkToFit: true, indent: 1 } });
    ws.getCell(`J${r}`).value = Number(f.km) || 0;

  }
}

function kmSum(rows) { return rows.reduce((a, f) => a + (Number(f.km) || 0), 0); }

/**
 * Erstellt die Arbeitsmappe.
 * @returns {Promise<{workbook, filename}>}
 */
export async function buildWorkbook(ExcelJS, templateBuffer, settings, monat, opts = {}) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(templateBuffer);
  wb.creator = 'KM-Abrechnung App';
  wb.calcProperties = { ...(wb.calcProperties || {}), fullCalcOnLoad: true };

  const ymStr = monat.monat;
  const calc = berechneMonat(settings, monat);
  const zus = opts.zusammenfassen ?? settings.export?.zusammenfassen;
  let order = 0;

  for (const kind of ['inland', 'ausland']) {
    const L = LAYOUT[kind];
    const part = calc[kind];
    let rows = part.fahrten;
    if (zus) rows = zusammenfassen(rows);
    const base = wb.getWorksheet(L.sheet);

    if (kind === 'ausland' && rows.length === 0 && settings.export?.auslandLeerBehalten === false) {
      wb.removeWorksheet(base.id);
      continue;
    }

    const size = L.last - L.first + 1;
    const pages = chunk(rows, size);
    const sheets = [base];
    for (let i = 1; i < pages.length; i++) {
      sheets.push(await cloneSheet(ExcelJS, templateBuffer, wb, L.sheet, `${L.sheet} (${i + 1})`));
    }

    const T = L.total; const R = L.rate; const G = L.gesamt; const P = L.pausch;
    sheets.forEach((ws, i) => {
      ws.orderNo = order++;
      const pageRows = pages[i];
      fillHeader(ws, settings, ymStr, kind);
      if (kind === 'ausland' && rows.length === 0) {
        // Ausland ohne Fahrten: nur Kopf, keine Werte
        fillRows(ws, L, []);
      } else {
        fillRows(ws, L, pageRows);
      }

      // TOTALE KM: km stehen in J (J:K verbunden), daher SUM(J..:K..) statt SUM(K..)
      const own = `SUM(J${L.first}:K${L.last})`;
      const isMain = i === 0;
      const others = sheets.slice(1).map((s) => `'${s.name}'!K${T}`);
      const totalKm = isMain ? kmSum(rows) : kmSum(pageRows);
      ws.getCell(`K${T}`).value = { formula: isMain && others.length ? [own, ...others].join('+') : own, result: totalKm };
      style(ws.getCell(`K${T}`), { numFmt: '#,##0' });

      const leer = kind === 'ausland' && rows.length === 0;
      if (isMain && !leer) {
        const kmGeld = Math.round(totalKm * calc.aci * 100) / 100;
        ws.getCell(`E${R}`).value = calc.aci;
        ws.getCell(`H${R}`).value = { formula: `K${T}`, result: totalKm };
        ws.getCell(`K${R}`).value = { formula: `E${R}*H${R}`, result: kmGeld };
        const sp = monat.spesen?.[kind] || {};
        SPESEN_FELDER.forEach(([key], idx) => {
          const v = Number(sp[key]) || 0;
          const c = ws.getCell(`K${L.spesenFirst + idx}`);
          c.value = v ? v : null;
          style(c, { numFmt: '#,##0.00' });
        });
        ws.getCell(`K${G}`).value = { formula: `SUM(K${R}:K${G - 1})`, result: kmGeld + part.spesen };
        ws.getCell(`B${P}`).value = calc.pauschaleSatz;
        style(ws.getCell(`B${P}`), { numFmt: '#,##0.00' });
        ws.getCell(`H${P}`).value = part.tage;
        ws.getCell(`K${P}`).value = { formula: `B${P}*H${P}`, result: Math.round(calc.pauschaleSatz * part.tage * 100) / 100 };
      } else {
        // Folgeblätter / leeres Ausland: Abrechnung bleibt leer (keine Doppelzählung)
        ws.getCell(`E${R}`).value = null;
        ws.getCell(`H${R}`).value = { formula: `K${T}`, result: isMain ? totalKm : kmSum(pageRows) };
        ws.getCell(`K${R}`).value = { formula: `E${R}*H${R}`, result: 0 };
        SPESEN_FELDER.forEach((_, idx) => { ws.getCell(`K${L.spesenFirst + idx}`).value = null; });
        ws.getCell(`K${G}`).value = { formula: `SUM(K${R}:K${G - 1})`, result: 0 };
        ws.getCell(`B${P}`).value = null;
        ws.getCell(`H${P}`).value = null;
        ws.getCell(`K${P}`).value = { formula: `B${P}*H${P}`, result: 0 };
        if (!isMain) ws.getCell(L.abrechnung).value = `Abrechnung: siehe Blatt "${L.sheet}" (Fortsetzung Fahrtenliste)`;
      }

      // Druck: A4 Hochformat, eine Seite
      ws.pageSetup = {
        ...ws.pageSetup,
        paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1,
        printArea: L.printArea, horizontalCentered: true,
      };
    });
  }

  return { workbook: wb, filename: exportFilename(settings, ymStr) };
}
