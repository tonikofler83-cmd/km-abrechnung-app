# km-abrechnung-app

PWA für die monatliche Kilometerabrechnung (Außendienst Verwalter) mit Excel-Export im Format
„Kilometergeldentschädigung / Trasferte Verwalter“. Nur Code, **keine Daten, keine Zugangsdaten**.

Schritt-für-Schritt-Einrichtung: **[ANLEITUNG.md](ANLEITUNG.md)**

## Aufbau
```
index.html, css/, icons/, manifest.webmanifest, sw.js   PWA (offlinefähig)
js/app.js            Oberfläche (Start, Erfassen, Monat, Kunden, Einstellungen)
js/calc.js           Berechnung (ACI-Satz/Pauschale nach Gültig-ab, Tage, Summen)
js/export.js         Excel-Export: füllt assets/vorlage.xlsx (ExcelJS), echte Formeln
js/config.js         Standard-Speicher: 'github' | 'rest' | 'local'
js/storage/          Storage-Schnittstelle + Adapter
  local-adapter.js   IndexedDB (immer zuerst lokal speichern)
  sync-adapter.js    Abgleich, Konfliktprüfung über Version/SHA
  merge.js           Zusammenführen nach Datensatz-ID und Zeitstempel
  github-adapter.js  Stufe 1: GitHub Contents API, Fine-grained Token
  rest-adapter.js    Stufe 2: eigener Server (docs/API.md)
server-php/          Referenz-Server Stufe 2 (PHP 8, SQLite oder MySQL)
tools/migrate-to-server.js   JSON aus dem Daten-Repo in die Server-Datenbank
tests/               Export- und Merge-Tests, Testdaten Beispielmonat
vendor/exceljs.min.js        ExcelJS 4.4.0 (MIT)
```
Kein Build-Schritt nötig: der Ordner läuft so auf GitHub Pages oder jedem Webserver (z. B. Aruba).

## Export: Zellbelegung
| | Inland | Ausland |
|---|---|---|
| Monat | A3 „MONAT: Dezember 2026“ | A3 „Jahr: 2026 Monat: Dezember“ |
| Betrieb / Verwalter | B5 / B7 | B5 / B7 |
| Eigentum Verwalter / Firma | C9 „X“ / F9 „X“ | gleich |
| Modell / Kennzeichen | I9 / B11 | I9 / B11 |
| Datenzeilen | 23 bis 34 (12) | 23 bis 40 (18) |
| TOTALE KM | K35 `=SUM(J23:K34)` (korrigiert) | K41 `=SUM(J23:K40)` |
| ACI × km = Km-Geld | E39, H39 `=K35`, K39 `=E39*H39` | E45, H45 `=K41`, K45 |
| Belegspesen / TOTALE | K41:K46 / K47 `=SUM(K39:K46)` | K47:K52 / K53 |
| Pauschale × Tage | B52, H52, K52 `=B52*H52` | B58, H58, K58 |

Mehr Fahrten als Zeilen: Blätter „Inland (2)“ usw.; die km-Summe des Hauptblatts addiert die Folgeblätter,
die Abrechnung steht nur auf dem Hauptblatt. Druck: A4 hoch, eine Seite pro Blatt.

## Tests (optional, Node.js 18+)
```
npm install
npm test        # erzeugt tests/out/KM-Abrechnung_Max_Mustermann_2026-11.xlsx
```
