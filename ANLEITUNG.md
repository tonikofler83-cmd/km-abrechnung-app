# Anleitung: KM-Abrechnung einrichten (Windows und Android)

Dauer: ca. 20 Minuten. Benötigt: GitHub-Konto (`tonikofler83-cmd`), PC mit Edge oder Chrome, Android-Handy mit Chrome.

---

## 1. Repo für den App-Code anlegen (`km-abrechnung-app`, öffentlich)

1. Am PC https://github.com/new öffnen.
2. **Repository name:** `km-abrechnung-app`, **Public** wählen, Haken bei **Add a README file** setzen, **Create repository**.
   Hinweis: GitHub Pages ist im kostenlosen Tarif nur für öffentliche Repos verfügbar ([GitHub Docs](https://docs.github.com/get-started/learning-about-github/githubs-products)). Das Code-Repo enthält keine Daten und keine Zugangsdaten.
3. Im Repo **Add file > Upload files** klicken.
4. Im Windows-Explorer den entpackten Ordner `km-abrechnung-app` öffnen, **alle Dateien und Ordner darin** markieren (Strg+A) und in das Browserfenster ziehen. Ordner `node_modules` und `tests/out` nicht mit hochladen, falls vorhanden.
5. Unten **Commit changes** klicken. Warten, bis alle Dateien hochgeladen sind.

## 2. GitHub Pages aktivieren

1. Im Repo `km-abrechnung-app`: **Settings > Pages**.
2. **Source:** „Deploy from a branch“, **Branch:** `main`, Ordner `/ (root)`, **Save**.
3. Nach 1 bis 2 Minuten erscheint oben die Adresse:
   **https://tonikofler83-cmd.github.io/km-abrechnung-app/**
   ([GitHub Docs: Pages-Site erstellen](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site))

## 3. Privates Daten-Repo anlegen (`km-abrechnung-data`)

1. https://github.com/new öffnen.
2. **Repository name:** `km-abrechnung-data`, **Private** wählen, Haken bei **Add a README file**, **Create repository**.
3. **Add file > Upload files**, den Inhalt des Ordners `km-abrechnung-data` (README.md, settings.json, kunden.json, Ordner `fahrten`) hineinziehen, **Commit changes**.
   (Optional. Die App legt fehlende Dateien beim ersten Speichern selbst an.)

## 4. Fine-grained Token erstellen (Schlüssel nur für das Daten-Repo)

1. GitHub > Profilbild oben rechts > **Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token**.
2. **Token name:** `KM-App`, **Expiration:** z. B. 1 Jahr (Ablaufdatum im Kalender notieren).
3. **Repository access:** „Only select repositories“ > `km-abrechnung-data`.
4. **Permissions > Repository permissions > Contents:** „Read and write“. („Metadata: Read-only“ setzt GitHub automatisch.)
5. **Generate token**, Token (`github_pat_…`) kopieren. Er wird nur einmal angezeigt.
   ([GitHub Docs: Personal Access Tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens))

Sicherheit: Der Token gehört in kein Repo, keine Mail und keinen Chat. Er wird pro Gerät einmal in der App eingegeben und bleibt nur dort gespeichert. Bei Verlust des Handys: Token auf GitHub unter „Fine-grained tokens“ löschen.

## 5. App auf Android einrichten

1. In **Chrome** die Adresse aus Schritt 2 öffnen.
2. Unten **Mehr (⚙) > Speicherort und Synchronisation**:
   - Speicher: „GitHub (privates Daten-Repo)“
   - GitHub-Benutzer: `tonikofler83-cmd`, Daten-Repo: `km-abrechnung-data`, Branch: `main`
   - Token einfügen > **Verbindung testen** (muss „Verbindung erfolgreich“ zeigen) > **Speichern und verbinden**.
3. Oben **Stammdaten** ausfüllen: Betrieb, Verwalter, Fahrzeug, ACI-Satz mit Gültig-ab, Tagespauschale > **Stammdaten speichern**.
4. Installieren: Chrome-Menü **⋮ > Zum Startbildschirm hinzufügen** (bzw. „App installieren“) > **Installieren**. Die App startet danach wie eine normale App vom Startbildschirm.

## 6. App am Windows-PC nutzen

1. Adresse aus Schritt 2 in **Edge** oder **Chrome** öffnen.
2. Wie auf dem Handy unter **Mehr > Speicherort** Benutzer, Repo und Token eintragen (der Token muss pro Gerät einmal eingegeben werden).
3. Installieren (optional):
   - **Edge:** Menü **… > Apps > Diese Website als App installieren**.
   - **Chrome:** Installieren-Symbol rechts in der Adressleiste bzw. Menü **⋮ > Streamen, speichern und teilen > Seite als App installieren**.
4. Die Stammdaten und Kunden erscheinen automatisch, sobald synchronisiert ist (oben rechts „synchronisiert“).

## 7. Tägliche Nutzung

- **Fahrt erfassen (3 Klicks):** ＋ > Kunde antippen > Speichern. Datum ist heute, Motiv und km kommen vom Kunden und sind änderbar.
- **Rundfahrt:** mehrere Kunden antippen, km werden addiert und können überschrieben werden.
- **Bearbeiten, Duplizieren, Löschen:** Symbole ✎ ⧉ 🗑 neben jeder Fahrt.
- **Offline:** alles wird lokal gespeichert und beim nächsten Online-Gehen hochgeladen. Status oben rechts: synchronisiert / ausstehend / offline / Fehler. Antippen = sofort synchronisieren.
- **Konflikt** (gleiche Fahrt auf zwei Geräten unterschiedlich geändert): Die App zeigt beide Versionen, Sie wählen.

## 8. Monatsende

1. **Monat** öffnen, Belegspesen eintragen (optional), Außendiensttage prüfen (Feld leer = automatisch).
2. **Excel exportieren** > Datei `KM-Abrechnung_<Verwalter>_<JJJJ-MM>.xlsx` landet unter Android in „Downloads“, unter Windows im Download-Ordner. Mit **Teilen …** direkt per Mail versenden (Android).
3. **Monat abschließen** (Schreibschutz). Entsperren jederzeit mit demselben Button.
4. Falls `.xls` benötigt wird: Datei in Excel öffnen > **Datei > Speichern unter > Excel 97-2003-Arbeitsmappe (*.xls)**.

## 9. Datensicherung und Wiederherstellung

- Jede Speicherung ist ein Commit im Daten-Repo. Alten Stand ansehen: Datei auf GitHub öffnen > **History**.
- Zusätzlich: **Mehr > Datensicherung > JSON-Export** (Datei z. B. auf OneDrive ablegen). Import über **JSON-Import**.

## 10. App aktualisieren

Geänderte Dateien im Repo `km-abrechnung-app` hochladen und in `sw.js` die Zeile `VERSION` hochzählen (z. B. `km-app-v1.2.2`). Die installierte App prüft beim Öffnen, beim Zurückkehren in die App und stündlich auf eine neue Version und lädt sich dann selbst neu (Meldung „App wurde aktualisiert“). Läuft gerade eine Eingabe, wird die neue Version erst beim nächsten Öffnen aktiv. Die aktuelle Version steht unten unter **Mehr**. Neu installieren ist nur nötig, wenn sich das App-Icon oder der Name ändern sollen und Android das nicht von selbst übernimmt.

## 11. Später: eigener Server (Stufe 2)

Siehe [docs/API.md](docs/API.md). Kurz: Ordner `km-abrechnung-app` per FTP auf den Webspace (z. B. Aruba) kopieren, `server-php` als `/km-api/` ablegen und konfigurieren, Migrationsskript ausführen, in der App „Eigener Server“ wählen. Die Oberfläche bleibt unverändert.

## 12. Token erneuern (aktueller Token läuft am 16.12.2027 ab)

Spätestens bis zum Ablaufdatum erledigen. Danach meldet die App „Token ungültig oder abgelaufen (401)“. Daten gehen nicht verloren: Bis zur Erneuerung wird lokal gespeichert, danach wird alles automatisch hochgeladen.

**Variante A: Token verlängern (empfohlen, ca. 2 Minuten)**
1. Am PC https://github.com/settings/personal-access-tokens öffnen.
2. Token **KM-App** anklicken > **Regenerate token**.
3. Neues Ablaufdatum wählen (z. B. 1 Jahr) > **Regenerate token** > neuen Token kopieren. Der alte Token ist damit sofort ungültig.
4. **Am Handy:** App öffnen > **Mehr > Speicherort** > neuen Token einfügen > **Verbindung testen** > **Speichern und verbinden**.
5. **Am PC:** in Edge dieselben Schritte wie am Handy.
6. Oben rechts muss „synchronisiert“ stehen.

**Variante B: neuen Token anlegen**
Wie Schritt 4 dieser Anleitung (Only select repositories > km-abrechnung-data, Contents: Read and write). Danach den alten Token auf GitHub löschen und auf allen Geräten den neuen eintragen (wie in Variante A, Schritte 4 bis 6).

Das neue Ablaufdatum im Kalender eintragen, mit Erinnerung eine Woche vorher.

## 13. App-Sperre (Passwort, Fingerabdruck)

1. **Mehr > App-Sperre** öffnen, Passwort zweimal eingeben (mind. 6 Zeichen) > **App-Sperre einschalten**.
   Ab dann sind alle Daten und der Token auf diesem Gerät verschlüsselt (AES-256). Auf jedem Gerät einzeln einrichten, das Passwort darf je Gerät verschieden sein.
2. **Automatisch sperren nach:** sofort, 5 Minuten (Standard), 15 Minuten oder 1 Stunde im Hintergrund. Das Schloss 🔒 oben rechts sperrt sofort.
3. **Fingerabdruck (Android) bzw. Windows Hello (PC):** in **Mehr > App-Sperre** auf **Fingerabdruck / Windows Hello einrichten** tippen. Funktioniert nur, wenn Gerät und Browser die WebAuthn-Erweiterung „PRF“ unterstützen; sonst erscheint ein Hinweis und das Passwort bleibt der Weg.
4. **Passwort vergessen:** Auf dem Sperrbildschirm **Passwort vergessen?** > **Gerät zurücksetzen**. Alle Daten und der Token auf diesem Gerät werden gelöscht. Danach unter **Mehr > Speicherort** den Token neu eintragen: alles, was synchronisiert war, wird von GitHub neu geladen. Nur nicht synchronisierte Änderungen gehen verloren (vorher prüfen: Status oben rechts „synchronisiert“).

Hinweis: Die Sperre schützt die Daten auf dem Gerät. Die Daten auf GitHub schützt das private Repo und der Token. Ein Login mit Benutzer und Passwort auf Serverseite kommt mit Stufe 2 (eigener Server).
