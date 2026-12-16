// Storage-Schnittstelle: Fabrik für den konfigurierten Adapter.
//
// Alle Adapter bieten dieselben Methoden:
//   getSettings(), saveSettings(s)
//   getKunden({mitArchiv}), getKunde(id), saveKunde(k), deleteKunde(id), touchKunden(ids)
//   getMonat(ym), listMonate(), saveFahrt(f, altesYm), deleteFahrt(ym, id), saveMonatMeta(ym, patch)
//   exportAll(), importAll(data), sync(), onStatus(fn)

import { CONFIG } from '../config.js';
import { idb } from './idb.js';
import { LocalAdapter } from './local-adapter.js';
import { GitHubAdapter, GitHubRemote } from './github-adapter.js';
import { RestApiAdapter, RestRemote } from './rest-adapter.js';

/** Geräteeinstellungen (nur lokal, nie im Repo): Adapterwahl, Repo, Token */
export async function getDeviceConfig() {
  const saved = (await idb.getKv('deviceConfig')) || {};
  return {
    adapter: saved.adapter || CONFIG.adapter,
    github: { ...CONFIG.github, ...(saved.github || {}) },
    rest: { ...CONFIG.rest, ...(saved.rest || {}) },
  };
}
export async function saveDeviceConfig(cfg) { await idb.setKv('deviceConfig', cfg); }
export async function removeTokens() {
  const cfg = (await idb.getKv('deviceConfig')) || {};
  if (cfg.github) delete cfg.github.token;
  if (cfg.rest) delete cfg.rest.token;
  await idb.setKv('deviceConfig', cfg);
}

export async function testConnection(cfg) {
  if (cfg.adapter === 'github') return new GitHubRemote(cfg.github).test();
  if (cfg.adapter === 'rest') return new RestRemote(cfg.rest).test();
  return { ok: true };
}

export async function createStorage(opts = {}) {
  const cfg = await getDeviceConfig();
  let store;
  if (cfg.adapter === 'github') store = new GitHubAdapter(cfg.github, opts);
  else if (cfg.adapter === 'rest') store = new RestApiAdapter(cfg.rest, opts);
  else store = new LocalAdapter();
  await store.init();
  return store;
}
