// SyncAdapter: lokal zuerst (IndexedDB), danach Abgleich mit einem "Remote".
// Remote-Schnittstelle:
//   list()                         -> [{ path, version }]
//   get(path)                      -> { content, version } | null
//   put(path, content, version)    -> neue version   (wirft ConflictError bei veraltetem version)

import { LocalAdapter } from './local-adapter.js';
import { idb } from './idb.js';
import { mergeDoc } from './merge.js';
import { clone } from '../util.js';

export class ConflictError extends Error {
  constructor(msg = 'Konflikt: Datei wurde zwischenzeitlich geändert') { super(msg); this.conflict = true; }
}

const PATH_RE = /^(settings\.json|kunden\.json|fahrten\/\d{4}-\d{2}\.json)$/;

export class SyncAdapter extends LocalAdapter {
  /** @param remote Remote-Implementierung  @param opts { resolveConflict } */
  constructor(remote, opts = {}) {
    super();
    this.remote = remote;
    this.resolveConflict = opts.resolveConflict || null;
    this._timer = null;
    this._running = null;
    this.status = { state: 'ausstehend', message: 'Noch nicht synchronisiert', pending: 0 };
  }

  async init() {
    await super.init();
    window.addEventListener('online', () => this.sync());
    window.addEventListener('offline', () => this._setStatus({ state: 'offline', message: 'Offline: Änderungen werden lokal gespeichert' }));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.sync(); });
    setInterval(() => { if (document.visibilityState === 'visible') this.sync(); }, 5 * 60 * 1000);
  }

  _afterWrite() {
    this._setStatus({ state: navigator.onLine ? 'ausstehend' : 'offline', message: 'Änderungen ausstehend' });
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.sync(), 1500);
  }

  /** Startet einen Abgleich (parallele Aufrufe werden zusammengelegt). */
  sync() {
    if (this._running) { this._again = true; return this._running; }
    this._running = this._sync().finally(() => {
      this._running = null;
      if (this._again) { this._again = false; this.sync(); }
    });
    return this._running;
  }

  async _sync() {
    if (!this.remote?.isConfigured()) {
      this._setStatus({ state: 'fehler', message: 'Zugang nicht eingerichtet (Einstellungen > Speicherort)' });
      return this.status;
    }
    if (!navigator.onLine) {
      this._setStatus({ state: 'offline', message: 'Offline: Änderungen werden lokal gespeichert' });
      return this.status;
    }
    this._setStatus({ state: 'sync', message: 'Synchronisiere ...' });
    try {
      let changed = false;
      // 1) Herunterladen, was sich auf dem Server geändert hat
      const remoteList = (await this.remote.list()).filter((r) => PATH_RE.test(r.path));
      for (const r of remoteList) {
        const rec = await idb.getDoc(r.path);
        if (rec && rec.version === r.version) continue;
        const remote = await this.remote.get(r.path);
        if (!remote) continue;
        if (!rec) {
          await idb.putDoc({ path: r.path, content: remote.content, base: clone(remote.content), version: remote.version, dirty: false });
        } else if (!rec.dirty) {
          await idb.putDoc({ ...rec, content: remote.content, base: clone(remote.content), version: remote.version });
        } else {
          const merged = await mergeDoc(r.path, rec.base, rec.content, remote.content, this.resolveConflict);
          await idb.putDoc({ ...rec, content: merged, base: clone(remote.content), version: remote.version, dirty: true });
        }
        changed = true;
      }
      // 2) Lokale Änderungen hochladen (jede Speicherung = ein Commit)
      const dirty = (await idb.allDocs()).filter((d) => d.dirty && PATH_RE.test(d.path));
      for (const d of dirty) { await this._push(d); changed = true; }

      await this._updatePending();
      this._setStatus({ state: 'ok', message: 'Synchronisiert', lastSync: new Date().toISOString() });
      if (changed) this.listeners.forEach((fn) => fn({ ...this.status, dataChanged: true }));
    } catch (e) {
      console.error(e);
      await this._updatePending();
      this._setStatus({ state: 'fehler', message: e.message || String(e) });
    }
    return this.status;
  }

  async _push(rec, attempt = 0) {
    try {
      const startedAt = rec.localUpdatedAt;
      const version = await this.remote.put(rec.path, rec.content, rec.version, this._commitMessage(rec.path));
      const cur = await idb.getDoc(rec.path);
      const stillSame = cur && cur.localUpdatedAt === startedAt;
      await idb.putDoc({ ...cur, base: clone(rec.content), version, dirty: stillSame ? false : true });
    } catch (e) {
      if (!e.conflict || attempt >= 3) throw e;
      // Konflikt: aktuellen Stand holen, zusammenführen, erneut versuchen
      const remote = await this.remote.get(rec.path);
      const merged = remote ? await mergeDoc(rec.path, rec.base, rec.content, remote.content, this.resolveConflict) : rec.content;
      const next = { ...rec, content: merged, base: remote ? clone(remote.content) : rec.base, version: remote ? remote.version : null };
      await idb.putDoc(next);
      await this._push(next, attempt + 1);
    }
  }

  _commitMessage(path) {
    if (path === 'settings.json') return 'Einstellungen aktualisiert (KM-App)';
    if (path === 'kunden.json') return 'Kunden aktualisiert (KM-App)';
    return `Fahrten ${path.slice(8, 15)} aktualisiert (KM-App)`;
  }
}
