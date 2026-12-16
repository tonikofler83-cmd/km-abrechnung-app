// Zentrale Konfiguration. Hier wird der Standard-Speicher festgelegt.
// Die Oberfläche spricht nur mit der Storage-Schnittstelle (js/storage/index.js),
// ein Wechsel des Adapters erfordert keine Änderung an der Oberfläche.
//
//   'github' = Stufe 1: privates GitHub-Repo (Daten-Repo km-abrechnung-data)
//   'rest'   = Stufe 2: eigener Server (siehe docs/API.md, server-php/)
//   'local'  = nur lokal im Browser (Offline/Test)
//
// Pro Gerät kann der Speicherort zusätzlich unter Einstellungen > Speicherort
// überschrieben werden (z. B. zum Testen). Ohne Eintrag gilt dieser Standard.

export const CONFIG = {
  adapter: 'github',
  github: {
    owner: 'tonikofler83-cmd', // GitHub-Benutzer (Besitzer des Daten-Repos)
    repo: 'km-abrechnung-data',
    branch: 'main',
  },
  rest: {
    baseUrl: '',               // z. B. 'https://meine-domain.it/km-api/api.php'
  },
};
