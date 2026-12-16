<?php
// Kopieren nach config.php und anpassen. config.php NIE ins Repo einchecken.
return [
  // SQLite (Datei außerhalb des Web-Verzeichnisses ablegen, falls möglich):
  'dsn'  => 'sqlite:' . __DIR__ . '/data/km.sqlite',
  'user' => null,
  'pass' => null,
  // MySQL/MariaDB (z. B. Aruba):
  // 'dsn'  => 'mysql:host=localhost;dbname=km_abrechnung;charset=utf8mb4',
  // 'user' => 'db_user',
  // 'pass' => 'db_passwort',

  // Langer zufälliger Schlüssel; wird in der App unter Einstellungen > Speicherort eingetragen
  'api_key' => 'BITTE-AENDERN-' . 'mindestens-32-zeichen',
  // Erlaubte Herkunft der App (CORS), z. B. 'https://tonikofler83-cmd.github.io'
  'cors_origin' => '*',
];
