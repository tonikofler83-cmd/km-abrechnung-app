<?php
// Referenz-Server Stufe 2 für die KM-Abrechnung (PHP 8 + PDO, SQLite oder MySQL).
// Endpunkte (siehe docs/API.md):
//   GET  api.php/docs              -> [{path, version}]
//   GET  api.php/doc?path=...      -> {content, version}
//   PUT  api.php/doc?path=...      <- {content, baseVersion}  -> {version} | 409 bei Konflikt
// Die Dokumente werden auf relationale Tabellen abgebildet (schema.sql).

declare(strict_types=1);
$cfg = require __DIR__ . '/config.php';

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: ' . $cfg['cors_origin']);
header('Access-Control-Allow-Headers: Authorization, Content-Type');
header('Access-Control-Allow-Methods: GET, PUT, OPTIONS');
header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

function out(int $code, $data): never { http_response_code($code); echo json_encode($data, JSON_UNESCAPED_UNICODE); exit; }

$auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
if (!hash_equals('Bearer ' . $cfg['api_key'], $auth)) out(401, ['error' => 'unauthorized']);

if (str_starts_with($cfg['dsn'], 'sqlite:')) @mkdir(dirname(substr($cfg['dsn'], 7)), 0700, true);
$db = new PDO($cfg['dsn'], $cfg['user'], $cfg['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
foreach (array_filter(array_map('trim', explode(';', preg_replace('/--.*$/m', '', file_get_contents(__DIR__ . '/schema.sql'))))) as $sql) $db->exec($sql);

$route = trim($_SERVER['PATH_INFO'] ?? ($_GET['r'] ?? ''), '/');
$path = $_GET['path'] ?? '';
if ($route === 'doc' && !preg_match('#^(settings\.json|kunden\.json|fahrten/\d{4}-\d{2}\.json)$#', $path)) out(400, ['error' => 'invalid path']);

function version(PDO $db, string $path): ?string {
  $st = $db->prepare('SELECT version FROM doc_versions WHERE path = ?'); $st->execute([$path]);
  $v = $st->fetchColumn(); return $v === false ? null : (string)$v;
}
$b = fn($v) => $v ? 1 : 0;
$num = fn($v) => $v === null ? null : (float)$v;

// ---------- Dokument aus Tabellen lesen ----------
function readDoc(PDO $db, string $path): ?array {
  if ($path === 'settings.json') {
    $s = $db->query('SELECT * FROM settings WHERE id = 1')->fetch();
    if (!$s) return null;
    $sz = $db->query('SELECT * FROM saetze ORDER BY gueltig_ab')->fetchAll();
    return [
      'betrieb' => $s['betrieb'], 'verwalter' => $s['verwalter'],
      'fahrzeug' => ['eigentum' => $s['fz_eigentum'], 'modell' => $s['fz_modell'], 'kennzeichen' => $s['fz_kennzeichen']],
      'aciSaetze' => array_values(array_map(fn($r) => ['id' => $r['id'], 'gueltigAb' => $r['gueltig_ab'], 'satz' => (float)$r['wert']], array_filter($sz, fn($r) => $r['typ'] === 'aci'))),
      'pauschalen' => array_values(array_map(fn($r) => ['id' => $r['id'], 'gueltigAb' => $r['gueltig_ab'], 'betrag' => (float)$r['wert']], array_filter($sz, fn($r) => $r['typ'] === 'pauschale'))),
      'export' => json_decode($s['export_json'] ?: '{}', true), 'updatedAt' => $s['updated_at'],
    ];
  }
  if ($path === 'kunden.json') {
    $rows = $db->query('SELECT * FROM kunden ORDER BY name')->fetchAll();
    return ['kunden' => array_map(fn($k) => array_filter([
      'id' => $k['id'], 'name' => $k['name'], 'adresse' => $k['adresse'], 'km' => (float)$k['km'],
      'motive' => json_decode($k['motive_json'] ?: '[]', true), 'motivStandard' => $k['motiv_standard'], 'notiz' => $k['notiz'],
      'ausland' => (bool)$k['ausland'], 'favorit' => (bool)$k['favorit'], 'archiviert' => (bool)$k['archiviert'],
      'deleted' => $k['deleted'] ? true : null, 'lastUsed' => $k['last_used'], 'createdAt' => $k['created_at'], 'updatedAt' => $k['updated_at'],
    ], fn($v) => $v !== null), $rows)];
  }
  $monat = substr($path, 8, 7);
  $st = $db->prepare('SELECT * FROM monate WHERE monat = ?'); $st->execute([$monat]); $m = $st->fetch();
  if (!$m) return null;
  $st = $db->prepare('SELECT * FROM fahrten WHERE monat = ? ORDER BY datum, created_at'); $st->execute([$monat]);
  return [
    'monat' => $monat, 'abgeschlossen' => (bool)$m['abgeschlossen'],
    'tageManuell' => ['inland' => $m['tage_inland'] === null ? null : (int)$m['tage_inland'], 'ausland' => $m['tage_ausland'] === null ? null : (int)$m['tage_ausland']],
    'spesen' => json_decode($m['spesen_json'] ?: '{}', true),
    'fahrten' => array_map(fn($f) => array_filter([
      'id' => $f['id'], 'datum' => $f['datum'], 'kundenIds' => json_decode($f['kunden_ids_json'] ?: '[]', true), 'ort' => $f['ort'],
      'motiv' => $f['motiv'], 'km' => (float)$f['km'], 'ausland' => (bool)$f['ausland'], 'notiz' => $f['notiz'],
      'deleted' => $f['deleted'] ? true : null, 'createdAt' => $f['created_at'], 'updatedAt' => $f['updated_at'],
    ], fn($v) => $v !== null), $st->fetchAll()),
    'metaUpdatedAt' => $m['meta_updated_at'],
  ];
}

// ---------- Dokument in Tabellen schreiben ----------
function writeDoc(PDO $db, string $path, array $c, callable $b, callable $num): void {
  if ($path === 'settings.json') {
    $db->exec('DELETE FROM settings'); $db->exec('DELETE FROM saetze');
    $db->prepare('INSERT INTO settings (id, betrieb, verwalter, fz_eigentum, fz_modell, fz_kennzeichen, export_json, updated_at) VALUES (1,?,?,?,?,?,?,?)')
      ->execute([$c['betrieb'] ?? '', $c['verwalter'] ?? '', $c['fahrzeug']['eigentum'] ?? 'verwalter', $c['fahrzeug']['modell'] ?? '', $c['fahrzeug']['kennzeichen'] ?? '', json_encode($c['export'] ?? new stdClass()), $c['updatedAt'] ?? null]);
    $ins = $db->prepare('INSERT INTO saetze (id, typ, gueltig_ab, wert) VALUES (?,?,?,?)');
    foreach ($c['aciSaetze'] ?? [] as $s) $ins->execute([$s['id'] ?? uniqid('aci'), 'aci', $s['gueltigAb'], (float)$s['satz']]);
    foreach ($c['pauschalen'] ?? [] as $s) $ins->execute([$s['id'] ?? uniqid('pau'), 'pauschale', $s['gueltigAb'], (float)$s['betrag']]);
    return;
  }
  if ($path === 'kunden.json') {
    $db->exec('DELETE FROM kunden');
    $ins = $db->prepare('INSERT INTO kunden (id,name,adresse,km,motive_json,motiv_standard,notiz,ausland,favorit,archiviert,deleted,last_used,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    foreach ($c['kunden'] ?? [] as $k) $ins->execute([$k['id'], $k['name'] ?? '', $k['adresse'] ?? null, $num($k['km'] ?? 0), json_encode($k['motive'] ?? [], JSON_UNESCAPED_UNICODE), $k['motivStandard'] ?? null, $k['notiz'] ?? null,
      $b($k['ausland'] ?? false), $b($k['favorit'] ?? false), $b($k['archiviert'] ?? false), $b($k['deleted'] ?? false), $k['lastUsed'] ?? null, $k['createdAt'] ?? null, $k['updatedAt'] ?? null]);
    return;
  }
  $monat = substr($path, 8, 7);
  $db->prepare('DELETE FROM monate WHERE monat = ?')->execute([$monat]);
  $db->prepare('DELETE FROM fahrten WHERE monat = ?')->execute([$monat]);
  $db->prepare('INSERT INTO monate (monat, abgeschlossen, tage_inland, tage_ausland, spesen_json, meta_updated_at) VALUES (?,?,?,?,?,?)')
    ->execute([$monat, $b($c['abgeschlossen'] ?? false), $c['tageManuell']['inland'] ?? null, $c['tageManuell']['ausland'] ?? null, json_encode($c['spesen'] ?? new stdClass()), $c['metaUpdatedAt'] ?? null]);
  $ins = $db->prepare('INSERT INTO fahrten (id,monat,datum,kunden_ids_json,ort,motiv,km,ausland,notiz,deleted,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  foreach ($c['fahrten'] ?? [] as $f) $ins->execute([$f['id'], $monat, $f['datum'], json_encode($f['kundenIds'] ?? []), $f['ort'] ?? '', $f['motiv'] ?? '', $num($f['km'] ?? 0),
    $b($f['ausland'] ?? false), $f['notiz'] ?? null, $b($f['deleted'] ?? false), $f['createdAt'] ?? null, $f['updatedAt'] ?? null]);
}

try {
  if ($route === 'docs' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    out(200, $db->query('SELECT path, version FROM doc_versions ORDER BY path')->fetchAll());
  }
  if ($route === 'doc' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    $v = version($db, $path);
    $doc = $v === null ? null : readDoc($db, $path);
    if ($doc === null) out(404, ['error' => 'not found']);
    out(200, ['content' => $doc, 'version' => $v]);
  }
  if ($route === 'doc' && $_SERVER['REQUEST_METHOD'] === 'PUT') {
    $body = json_decode(file_get_contents('php://input'), true);
    if (!is_array($body) || !is_array($body['content'] ?? null)) out(400, ['error' => 'invalid body']);
    $db->beginTransaction();
    $cur = version($db, $path);
    if ($cur !== ($body['baseVersion'] ?? null)) { $db->rollBack(); out(409, ['error' => 'conflict', 'version' => $cur]); }
    writeDoc($db, $path, $body['content'], $b, $num);
    $new = bin2hex(random_bytes(10));
    $db->prepare('DELETE FROM doc_versions WHERE path = ?')->execute([$path]);
    $db->prepare('INSERT INTO doc_versions (path, version) VALUES (?, ?)')->execute([$path, $new]);
    $db->commit();
    out(200, ['version' => $new]);
  }
  out(404, ['error' => 'unknown route']);
} catch (Throwable $e) {
  if ($db->inTransaction()) $db->rollBack();
  error_log('km-api: ' . $e->getMessage());
  out(500, ['error' => 'server error']);
}
