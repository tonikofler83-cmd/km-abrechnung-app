// Minimaler IndexedDB-Wrapper (Promise-basiert), mit optionaler Verschlüsselung (App-Sperre)

import * as lock from '../lock.js';

const DB_NAME = 'km-abrechnung';
const DB_VERSION = 1;

let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // docs: { path, content, base, version, dirty, localUpdatedAt }
      if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'path' });
      // kv: Geräteeinstellungen (Token, Adapterwahl, ...)
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const raw = {
  getDoc: (path) => tx('docs', 'readonly', (s) => s.get(path)),
  putDoc: (rec) => tx('docs', 'readwrite', (s) => s.put(rec)),
  allDocs: () => tx('docs', 'readonly', (s) => s.getAll()),
  getKv: (key) => tx('kv', 'readonly', (s) => s.get(key)),
  setKv: (key, value) => tx('kv', 'readwrite', (s) => s.put(value, key)),
  delKv: (key) => tx('kv', 'readwrite', (s) => s.delete(key)),
};
lock._bindKv(raw.getKv, raw.setKv, raw.delKv);

// Verschlüsselung (App-Sperre): Inhalt der Dokumente und vertrauliche Geräteeinstellungen
const SECRET_KV = ['deviceConfig'];
async function encDoc(rec) {
  if (!rec) return rec;
  return { ...rec, content: await lock.encryptValue(rec.content), base: await lock.encryptValue(rec.base) };
}
async function decDoc(rec) {
  if (!rec) return rec;
  return { ...rec, content: await lock.decryptValue(rec.content), base: await lock.decryptValue(rec.base) };
}

export const idb = {
  getDoc: async (path) => decDoc(await raw.getDoc(path)),
  putDoc: async (rec) => raw.putDoc(await encDoc(rec)),
  deleteDoc: (path) => tx('docs', 'readwrite', (s) => s.delete(path)),
  allDocs: async () => Promise.all((await raw.allDocs()).map(decDoc)),
  clearDocs: () => tx('docs', 'readwrite', (s) => s.clear()),
  getKv: async (key) => (SECRET_KV.includes(key) ? lock.decryptValue(await raw.getKv(key)) : raw.getKv(key)),
  setKv: async (key, value) => raw.setKv(key, SECRET_KV.includes(key) ? await lock.encryptValue(value) : value),
  delKv: (key) => raw.delKv(key),
};

/** Für App-Sperre: alle Daten lesen und im neuen Verschlüsselungszustand zurückschreiben */
export const rewriteAll = {
  read: async () => ({ docs: await idb.allDocs(), kv: Object.fromEntries(await Promise.all(SECRET_KV.map(async (k) => [k, await idb.getKv(k)]))) }),
  write: async (snap) => {
    for (const d of snap.docs) await idb.putDoc(d);
    for (const [k, v] of Object.entries(snap.kv)) if (v !== undefined) await idb.setKv(k, v);
  },
};

/** Passwort vergessen: alles auf diesem Gerät löschen (Daten auf GitHub/Server bleiben erhalten) */
export async function wipeDevice() {
  await tx('docs', 'readwrite', (s) => s.clear());
  await tx('kv', 'readwrite', (s) => s.clear());
}
