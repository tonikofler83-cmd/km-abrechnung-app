// Migration Stufe 1 -> Stufe 2: überträgt alle JSON-Dateien aus dem Daten-Repo
// (Ordner km-abrechnung-data) über die REST-API in die Server-Datenbank.
//
// Aufruf (Windows PowerShell oder Eingabeaufforderung):
//   node tools/migrate-to-server.js "C:\Pfad\km-abrechnung-data" "https://domain.it/km-api/api.php" "API-SCHLUESSEL"
//
// Bereits vorhandene Dokumente auf dem Server werden überschrieben (Option --force),
// ohne --force wird bei vorhandenen Dokumenten abgebrochen.

import fs from 'node:fs';
import path from 'node:path';

const [dataDir, baseUrl, apiKey] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const force = process.argv.includes('--force');
if (!dataDir || !baseUrl || !apiKey) {
  console.log('Aufruf: node tools/migrate-to-server.js <Daten-Ordner> <API-URL> <API-Schlüssel> [--force]');
  process.exit(1);
}
const base = baseUrl.replace(/\/+$/, '');
const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };

const files = ['settings.json', 'kunden.json'];
const fdir = path.join(dataDir, 'fahrten');
if (fs.existsSync(fdir)) fs.readdirSync(fdir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort().forEach((f) => files.push(`fahrten/${f}`));

const remote = await (await fetch(`${base}/docs`, { headers })).json();
const versions = Object.fromEntries((remote || []).map((r) => [r.path, r.version]));

let ok = 0;
for (const p of files) {
  const full = path.join(dataDir, ...p.split('/'));
  if (!fs.existsSync(full)) { console.log(`übersprungen (fehlt): ${p}`); continue; }
  if (versions[p] && !force) { console.error(`ABBRUCH: ${p} existiert bereits auf dem Server. Mit --force überschreiben.`); process.exit(2); }
  const content = JSON.parse(fs.readFileSync(full, 'utf8'));
  const res = await fetch(`${base}/doc?path=${encodeURIComponent(p)}`, {
    method: 'PUT', headers, body: JSON.stringify({ content, baseVersion: versions[p] || null, message: 'Migration' }),
  });
  if (!res.ok) { console.error(`FEHLER ${res.status} bei ${p}: ${await res.text()}`); process.exit(3); }
  console.log(`importiert: ${p}`); ok++;
}
console.log(`\nFertig: ${ok} Datei(en) importiert. In der App unter Einstellungen > Speicherort "Eigener Server" wählen.`);
