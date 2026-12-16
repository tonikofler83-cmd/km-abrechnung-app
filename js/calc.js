// Fachlogik: Standardwerte, Sätze nach Gültig-ab, Monatsberechnung

import { defaultKalender } from './holidays.js';

export const SPESEN_FELDER = [
  ['reise', 'Reisespesen'],
  ['essen', 'Essensspesen'],
  ['unterkunft', 'Unterkunft / Übernachtung'],
  ['bussgeld', 'Bußgelder und nicht absetzbare Spesen'],
  ['nichtBelegbar', 'Nicht belegbare Spesen (Telefon, Trinkgelder, Parken usw.)'],
  ['barvorlagen', 'Barvorlagen für den Arbeitgeber (Steuern, Gebühren usw.)'],
];

export function defaultSettings() {
  return {
    betrieb: '',
    verwalter: '',
    fahrzeug: { eigentum: 'verwalter', modell: '', kennzeichen: '' },
    aciSaetze: [{ id: 'aci-1', gueltigAb: '2020-01-01', satz: 0 }],
    pauschalen: [{ id: 'pau-1', gueltigAb: '2020-01-01', betrag: 15.49 }],
    export: { zusammenfassen: false, auslandLeerBehalten: true },
    kalender: defaultKalender(),
    updatedAt: '1970-01-01T00:00:00.000Z',
  };
}

export const emptySpesen = () => ({ reise: 0, essen: 0, unterkunft: 0, bussgeld: 0, nichtBelegbar: 0, barvorlagen: 0 });

export function defaultMonat(ymStr) {
  return {
    monat: ymStr,
    abgeschlossen: false,
    tageManuell: { inland: null, ausland: null },
    spesen: { inland: emptySpesen(), ausland: emptySpesen() },
    fahrten: [],
    metaUpdatedAt: '1970-01-01T00:00:00.000Z',
  };
}

/** Wert aus einer Liste [{gueltigAb, ...}] der am Stichtag gilt (letzter mit gueltigAb <= Stichtag). */
export function valueAt(list, stichtag, field) {
  const sorted = [...(list || [])].filter((x) => x.gueltigAb).sort((a, b) => a.gueltigAb.localeCompare(b.gueltigAb));
  let val = sorted.length ? sorted[0][field] : 0;
  for (const x of sorted) if (x.gueltigAb <= stichtag) val = x[field];
  return Number(val) || 0;
}

/** Stichtag für einen Monat = Monatserster. Ein neuer Satz gilt somit ab dem Monat, in dem er beginnt. */
export const stichtag = (ymStr) => `${ymStr}-01`;
export const aciFor = (settings, ymStr) => valueAt(settings.aciSaetze, stichtag(ymStr), 'satz');
export const pauschaleFor = (settings, ymStr) => valueAt(settings.pauschalen, stichtag(ymStr), 'betrag');

export const aktiveFahrten = (monat) => (monat?.fahrten || []).filter((f) => !f.deleted)
  .sort((a, b) => a.datum.localeCompare(b.datum) || (a.createdAt || '').localeCompare(b.createdAt || ''));

const round2 = (v) => Math.round(v * 100) / 100;
const sumSpesen = (s) => Object.values(s || {}).reduce((a, b) => a + (Number(b) || 0), 0);

/** Berechnet Summen für einen Monat, getrennt nach Inland und Ausland. */
export function berechneMonat(settings, monat) {
  const ymStr = monat.monat;
  const aci = aciFor(settings, ymStr);
  const pauschale = pauschaleFor(settings, ymStr);
  const fahrten = aktiveFahrten(monat);
  const teil = (ausland) => {
    const key = ausland ? 'ausland' : 'inland';
    const list = fahrten.filter((f) => !!f.ausland === ausland);
    const km = list.reduce((a, f) => a + (Number(f.km) || 0), 0);
    const tageAuto = new Set(list.map((f) => f.datum)).size;
    const manuell = monat.tageManuell?.[key];
    const tage = manuell != null && manuell !== '' ? Number(manuell) : tageAuto;
    const kmGeld = round2(km * aci);
    const spesen = round2(sumSpesen(monat.spesen?.[key]));
    const pausch = round2(tage * pauschale);
    return { fahrten: list, anzahl: list.length, km, tageAuto, tage, tageManuell: manuell != null && manuell !== '',
      kmGeld, spesen, pauschale: pausch, summe: round2(kmGeld + spesen + pausch) };
  };
  const inland = teil(false);
  const ausland = teil(true);
  return {
    aci, pauschaleSatz: pauschale, inland, ausland,
    km: inland.km + ausland.km,
    kmGeld: round2(inland.kmGeld + ausland.kmGeld),
    spesen: round2(inland.spesen + ausland.spesen),
    tage: inland.tage + ausland.tage,
    pauschale: round2(inland.pauschale + ausland.pauschale),
    summe: round2(inland.summe + ausland.summe),
  };
}

/** Fasst Fahrten gleicher Kunden am selben Tag zu einer Zeile zusammen (km summiert, Motive vereinigt). */
export function zusammenfassen(fahrten) {
  const map = new Map();
  for (const f of fahrten) {
    const key = `${f.datum}|${f.ausland ? 1 : 0}|${(f.kundenIds || []).join(',') || f.ort}`;
    const e = map.get(key);
    if (!e) { map.set(key, { ...f, km: Number(f.km) || 0 }); continue; }
    e.km += Number(f.km) || 0;
    const motive = new Set(String(e.motiv || '').split(' / ').filter(Boolean));
    String(f.motiv || '').split(' / ').filter(Boolean).forEach((m) => motive.add(m));
    e.motiv = [...motive].join(' / ');
  }
  return [...map.values()];
}
