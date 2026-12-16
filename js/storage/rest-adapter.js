// RestApiAdapter (Stufe 2): eigener Server (z. B. PHP + SQLite/MySQL auf Aruba).
// Gleiche Dokumentstruktur wie im GitHub-Daten-Repo, damit die Oberfläche unverändert bleibt.
// API-Vertrag: siehe docs/API.md, Referenz-Server: server-php/api.php

import { SyncAdapter, ConflictError } from './sync-adapter.js';

export class RestRemote {
  /** @param cfg { baseUrl, token } */
  constructor(cfg) { this.cfg = cfg || {}; }
  isConfigured() { return !!this.cfg.baseUrl; }

  async _fetch(url, opts = {}) {
    const res = await fetch(url, {
      cache: 'no-store',
      ...opts,
      headers: {
        Accept: 'application/json',
        ...(this.cfg.token ? { Authorization: `Bearer ${this.cfg.token}` } : {}),
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    if (res.status === 401 || res.status === 403) throw new Error('Server: Zugang verweigert, API-Schlüssel prüfen');
    return res;
  }
  _base() { return this.cfg.baseUrl.replace(/\/+$/, ''); }

  async test() {
    const res = await this._fetch(`${this._base()}/docs`);
    if (!res.ok) throw new Error(`Server-Fehler ${res.status}`);
    return { ok: true };
  }
  async list() {
    const res = await this._fetch(`${this._base()}/docs`);
    if (!res.ok) throw new Error(`Server-Fehler ${res.status}`);
    return res.json();
  }
  async get(path) {
    const res = await this._fetch(`${this._base()}/doc?path=${encodeURIComponent(path)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Server-Fehler ${res.status}`);
    return res.json();
  }
  async put(path, content, version, message) {
    const res = await this._fetch(`${this._base()}/doc?path=${encodeURIComponent(path)}`, {
      method: 'PUT', body: JSON.stringify({ content, baseVersion: version, message }),
    });
    if (res.status === 409) throw new ConflictError();
    if (!res.ok) throw new Error(`Server-Fehler ${res.status}`);
    return (await res.json()).version;
  }
}

export class RestApiAdapter extends SyncAdapter {
  constructor(cfg, opts) { super(new RestRemote(cfg), opts); this.name = 'rest'; }
}
