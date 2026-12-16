// GitHubAdapter (Stufe 1): Daten als JSON-Dateien in einem PRIVATEN GitHub-Repo.
// Zugriff über die REST Contents API mit einem Fine-grained Personal Access Token
// (nur dieses Repo, Recht "Contents: Read and write"). Der Token liegt nur lokal im Gerät.

import { SyncAdapter, ConflictError } from './sync-adapter.js';

const API = 'https://api.github.com';

function b64encodeUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decodeUtf8(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export class GitHubRemote {
  /** @param cfg { owner, repo, branch, token } */
  constructor(cfg) { this.cfg = cfg || {}; }
  isConfigured() { return !!(this.cfg.owner && this.cfg.repo && this.cfg.token); }

  async _fetch(url, opts = {}) {
    const res = await fetch(url, {
      cache: 'no-store',
      ...opts,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.cfg.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    if (res.status === 401) throw new Error('GitHub: Token ungültig oder abgelaufen (401)');
    if (res.status === 403) {
      const t = await res.text();
      throw new Error(/rate limit/i.test(t) ? 'GitHub: Anfragelimit erreicht, bitte später erneut' : 'GitHub: Keine Berechtigung (403). Token-Rechte prüfen');
    }
    return res;
  }
  _url(path) {
    const { owner, repo } = this.cfg;
    const p = path.split('/').map(encodeURIComponent).join('/');
    return `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${p}`;
  }
  _ref() { return this.cfg.branch ? `?ref=${encodeURIComponent(this.cfg.branch)}` : ''; }

  /** Prüft Zugriff und gibt Repo-Infos zurück */
  async test() {
    const { owner, repo } = this.cfg;
    const res = await this._fetch(`${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
    if (res.status === 404) throw new Error('Repo nicht gefunden oder Token hat keinen Zugriff');
    if (!res.ok) throw new Error(`GitHub-Fehler ${res.status}`);
    const info = await res.json();
    return { privat: info.private, schreiben: !!info.permissions?.push, branch: info.default_branch };
  }

  async _listDir(dir) {
    const res = await this._fetch(this._url(dir) + this._ref());
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`GitHub-Fehler ${res.status} beim Lesen von /${dir}`);
    const items = await res.json();
    return Array.isArray(items) ? items.filter((i) => i.type === 'file').map((i) => ({ path: i.path, version: i.sha })) : [];
  }

  async list() {
    const [root, fahrten] = await Promise.all([this._listDir(''), this._listDir('fahrten')]);
    return [...root, ...fahrten];
  }

  async get(path) {
    const res = await this._fetch(this._url(path) + this._ref());
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub-Fehler ${res.status} beim Lesen von ${path}`);
    const j = await res.json();
    let text;
    if (j.content) text = b64decodeUtf8(j.content);
    else {
      // Dateien > 1 MB: Inhalt über download_url (raw) laden
      const raw = await this._fetch(j.download_url);
      text = await raw.text();
    }
    return { content: JSON.parse(text), version: j.sha };
  }

  async put(path, content, version, message) {
    const body = {
      message: message || `Update ${path}`,
      content: b64encodeUtf8(JSON.stringify(content, null, 2) + '\n'),
      ...(version ? { sha: version } : {}),
      ...(this.cfg.branch ? { branch: this.cfg.branch } : {}),
    };
    const res = await this._fetch(this._url(path), { method: 'PUT', body: JSON.stringify(body) });
    if (res.status === 409 || res.status === 422) {
      const t = await res.text();
      // 409 = SHA passt nicht, 422 = Datei existiert schon (sha fehlt) -> Konflikt
      if (res.status === 409 || /sha/i.test(t)) throw new ConflictError();
      throw new Error(`GitHub-Fehler ${res.status}: ${t.slice(0, 200)}`);
    }
    if (!res.ok) throw new Error(`GitHub-Fehler ${res.status} beim Speichern von ${path}`);
    const j = await res.json();
    return j.content.sha;
  }
}

export class GitHubAdapter extends SyncAdapter {
  constructor(cfg, opts) { super(new GitHubRemote(cfg), opts); this.name = 'github'; }
}
