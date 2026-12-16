# REST-API für Stufe 2 (eigener Server)

Die App arbeitet mit **Dokumenten** in derselben Struktur wie das GitHub-Daten-Repo
(`settings.json`, `kunden.json`, `fahrten/JJJJ-MM.json`). Der Server darf sie intern beliebig speichern;
die Referenz `server-php/api.php` bildet sie auf relationale Tabellen ab (`server-php/schema.sql`).

Authentifizierung: Header `Authorization: Bearer <API-Schlüssel>`.

| Methode | Pfad | Antwort |
|---|---|---|
| GET | `/docs` | `[{ "path": "kunden.json", "version": "a1b2…" }, …]` |
| GET | `/doc?path=<pfad>` | `{ "content": {…}, "version": "…" }` oder 404 |
| PUT | `/doc?path=<pfad>` mit `{ "content": {…}, "baseVersion": "…" \| null }` | `{ "version": "neu" }` oder **409** wenn `baseVersion` nicht mehr aktuell ist |

Die 409-Antwort entspricht dem SHA-Konflikt bei GitHub: die App holt den aktuellen Stand,
führt nach Datensatz-ID und Zeitstempel zusammen und fragt im Zweifel nach.

## Umstieg von GitHub auf eigenen Server
1. `server-php/` per FTP auf den Webspace kopieren (z. B. `/km-api/`), `config.sample.php` nach `config.php` kopieren, Datenbank und `api_key` eintragen.
2. Daten-Repo als ZIP von GitHub herunterladen und entpacken.
3. Migration (Windows-Eingabeaufforderung, Node.js installiert):
   `node tools\migrate-to-server.js "C:\…\km-abrechnung-data" "https://domain.it/km-api/api.php" "API-SCHLUESSEL"`
4. In der App: Einstellungen > Speicherort > „Eigener Server“, API-Adresse und Schlüssel eintragen.
   Dauerhaft für alle Geräte: in `js/config.js` `adapter: 'rest'` und `rest.baseUrl` setzen.
