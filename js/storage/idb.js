// Minimaler IndexedDB-Wrapper (Promise-basiert)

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

export const idb = {
  getDoc: (path) => tx('docs', 'readonly', (s) => s.get(path)),
  putDoc: (rec) => tx('docs', 'readwrite', (s) => s.put(rec)),
  deleteDoc: (path) => tx('docs', 'readwrite', (s) => s.delete(path)),
  allDocs: () => tx('docs', 'readonly', (s) => s.getAll()),
  clearDocs: () => tx('docs', 'readwrite', (s) => s.clear()),
  getKv: (key) => tx('kv', 'readonly', (s) => s.get(key)),
  setKv: (key, value) => tx('kv', 'readwrite', (s) => s.put(value, key)),
  delKv: (key) => tx('kv', 'readwrite', (s) => s.delete(key)),
};
