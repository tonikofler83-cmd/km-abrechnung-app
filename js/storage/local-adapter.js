// LocalAdapter: Implementierung der Storage-Schnittstelle auf IndexedDB.
// Daten liegen als "Dokumente" in derselben Struktur wie im Daten-Repo:
//   settings.json, kunden.json, fahrten/JJJJ-MM.json
// GitHubAdapter und RestApiAdapter erweitern diese Klasse um Synchronisation.

import { idb } from './idb.js';
import { defaultSettings, defaultMonat } from '../calc.js';
import { now, uid, clone, ym as ymOf } from '../util.js';

export const monatPath = (ymStr) => `fahrten/${ymStr}.json`;

export class LocalAdapter {
  constructor() {
    this.name = 'local';
    this.listeners = new Set();
    this.status = { state: 'lokal', message: 'Nur auf diesem Gerät gespeichert', pending: 0 };
  }

  async init() { await this._updatePending(); }

  // ---------- Status ----------
  onStatus(fn) { this.listeners.add(fn); fn(this.status); return () => this.listeners.delete(fn); }
  _setStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach((fn) => fn(this.status));
  }
  async _updatePending() {
    const docs = await idb.allDocs();
    const pending = docs.filter((d) => d.dirty).length;
    this._setStatus({ pending });
    return pending;
  }

  // ---------- Dokumente ----------
  async _read(path, fallback) {
    const rec = await idb.getDoc(path);
    return rec ? clone(rec.content) : (fallback ? fallback() : null);
  }
  async _write(path, content) {
    const rec = (await idb.getDoc(path)) || { path, base: null, version: null };
    rec.content = content;
    rec.dirty = true;
    rec.localUpdatedAt = now();
    await idb.putDoc(rec);
    await this._updatePending();
    this._afterWrite(path);
    return content;
  }
  _afterWrite() { /* Hook für Sync-Adapter */ }
  async sync() { return this.status; }

  // ---------- Einstellungen ----------
  async getSettings() {
    const s = await this._read('settings.json', defaultSettings);
    return { ...defaultSettings(), ...s, fahrzeug: { ...defaultSettings().fahrzeug, ...(s.fahrzeug || {}) },
      export: { ...defaultSettings().export, ...(s.export || {}) },
      kalender: { ...defaultSettings().kalender, ...(s.kalender || {}) } };
  }
  async saveSettings(settings) {
    return this._write('settings.json', { ...settings, updatedAt: now() });
  }

  // ---------- Kunden ----------
  async _kundenDoc() { return this._read('kunden.json', () => ({ kunden: [] })); }
  async getKunden({ mitArchiv = true } = {}) {
    const doc = await this._kundenDoc();
    return doc.kunden.filter((k) => !k.deleted && (mitArchiv || !k.archiviert));
  }
  async getKunde(id) { return (await this.getKunden()).find((k) => k.id === id) || null; }
  async saveKunde(kunde) {
    const doc = await this._kundenDoc();
    const k = { ...kunde, id: kunde.id || uid(), updatedAt: now() };
    if (!k.createdAt) k.createdAt = k.updatedAt;
    const i = doc.kunden.findIndex((x) => x.id === k.id);
    if (i >= 0) doc.kunden[i] = k; else doc.kunden.push(k);
    await this._write('kunden.json', doc);
    return k;
  }
  async deleteKunde(id) {
    // Grabstein statt Entfernen, damit das Löschen auf andere Geräte synchronisiert wird
    const doc = await this._kundenDoc();
    const k = doc.kunden.find((x) => x.id === id);
    if (!k) return;
    Object.assign(k, { deleted: true, updatedAt: now() });
    await this._write('kunden.json', doc);
  }
  async touchKunden(ids) {
    const doc = await this._kundenDoc();
    const ts = now();
    doc.kunden.forEach((k) => { if (ids.includes(k.id)) k.lastUsed = ts; });
    await this._write('kunden.json', doc);
  }

  // ---------- Monate / Fahrten ----------
  async getMonat(ymStr) {
    const m = await this._read(monatPath(ymStr), () => defaultMonat(ymStr));
    return { ...defaultMonat(ymStr), ...m };
  }
  async listMonate() {
    const docs = await idb.allDocs();
    return docs.filter((d) => d.path.startsWith('fahrten/')).map((d) => d.path.slice(8, 15)).sort().reverse();
  }
  _assertOffen(m) {
    if (m.abgeschlossen) throw new Error(`Der Monat ${m.monat} ist abgeschlossen. Bitte zuerst entsperren.`);
  }
  async saveFahrt(fahrt, altesYm = null) {
    const ymStr = ymOf(fahrt.datum);
    const f = { ...fahrt, id: fahrt.id || uid(), updatedAt: now() };
    if (!f.createdAt) f.createdAt = f.updatedAt;
    if (altesYm && altesYm !== ymStr) await this.deleteFahrt(altesYm, f.id);
    const m = await this.getMonat(ymStr);
    this._assertOffen(m);
    const i = m.fahrten.findIndex((x) => x.id === f.id);
    if (i >= 0) m.fahrten[i] = f; else m.fahrten.push(f);
    await this._write(monatPath(ymStr), m);
    return f;
  }
  async deleteFahrt(ymStr, id) {
    const m = await this.getMonat(ymStr);
    this._assertOffen(m);
    const f = m.fahrten.find((x) => x.id === id);
    if (!f) return;
    Object.assign(f, { deleted: true, updatedAt: now() });
    await this._write(monatPath(ymStr), m);
  }
  /** Monatsdaten ändern (abgeschlossen, tageManuell, spesen) */
  async saveMonatMeta(ymStr, patch) {
    const m = await this.getMonat(ymStr);
    if (!('abgeschlossen' in patch)) this._assertOffen(m);
    Object.assign(m, patch, { metaUpdatedAt: now() });
    await this._write(monatPath(ymStr), m);
    return m;
  }

  // ---------- Datensicherung ----------
  async exportAll() {
    const docs = await idb.allDocs();
    const files = {};
    docs.forEach((d) => { files[d.path] = d.content; });
    return { app: 'km-abrechnung', format: 1, exportiertAm: now(), files };
  }
  async importAll(data) {
    if (!data?.files) throw new Error('Unbekanntes Dateiformat');
    for (const [path, content] of Object.entries(data.files)) {
      if (!/^(settings\.json|kunden\.json|fahrten\/\d{4}-\d{2}\.json)$/.test(path)) continue;
      const rec = (await idb.getDoc(path)) || { path, base: null, version: null };
      await idb.putDoc({ ...rec, content, dirty: true, localUpdatedAt: now() });
    }
    await this._updatePending();
    this._afterWrite();
  }
  /** Alle lokalen Daten auf diesem Gerät löschen (Server bleibt unverändert) */
  async resetLocal() { await idb.clearDocs(); await this._updatePending(); }
}
