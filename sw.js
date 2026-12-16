// Service Worker: App-Shell offline verfügbar machen.
// Bei jeder neuen Version VERSION erhöhen, damit Geräte die Aktualisierung laden.
const VERSION = 'km-app-v1.2.1';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/util.js', 'js/calc.js', 'js/holidays.js', 'js/lock.js', 'js/export.js', 'js/config.js',
  'js/storage/index.js', 'js/storage/idb.js', 'js/storage/merge.js', 'js/storage/local-adapter.js',
  'js/storage/sync-adapter.js', 'js/storage/github-adapter.js', 'js/storage/rest-adapter.js',
  'vendor/exceljs.min.js', 'assets/vorlage.xlsx', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => { if (e.data === 'version') e.source.postMessage({ version: VERSION }); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Nur eigene Dateien cachen, API-Aufrufe (GitHub, Server) immer direkt
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Netzwerk zuerst, bei Offline aus dem Cache (so kommen Updates sofort an)
  e.respondWith(
    // no-cache: immer beim Server nachfragen (umgeht den 10-Minuten-HTTP-Cache von GitHub Pages)
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
