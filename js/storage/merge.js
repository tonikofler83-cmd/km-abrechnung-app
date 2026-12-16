// Drei-Wege-Zusammenführung (Basis = letzter synchronisierter Stand).
// Datensätze werden nach ID verglichen. Haben beide Seiten denselben Datensatz
// unterschiedlich geändert, entscheidet der Nutzer (resolve) bzw. der neuere Zeitstempel.

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const newer = (l, r, field = 'updatedAt') => ((l?.[field] || '') >= (r?.[field] || '') ? 'local' : 'remote');

async function pick(b, l, r, ctx, resolve, field) {
  if (eq(l, r)) return l;
  if (eq(l, b)) return r;
  if (eq(r, b)) return l;
  const choice = resolve ? await resolve({ ...ctx, local: l, remote: r, suggestion: newer(l, r, field) }) : null;
  return (choice || newer(l, r, field)) === 'local' ? l : r;
}

// "zuletzt genutzt" ist kein Konfliktgrund: Felder ohne Inhalt vergleichen, danach den neueren Wert nehmen
const strip = (o) => { if (!o) return o; const { lastUsed, ...rest } = o; return rest; };
const maxStr = (a, b) => ((a || '') > (b || '') ? a : b) || null;

async function mergeRecords(baseList = [], localList = [], remoteList = [], ctx, resolve) {
  const byId = (list) => new Map((list || []).map((x) => [x.id, x]));
  const B = byId(baseList); const L = byId(localList); const R = byId(remoteList);
  const ids = [...new Set([...L.keys(), ...R.keys()])];
  const out = [];
  for (const id of ids) {
    const l = L.get(id); const r = R.get(id); const b = B.get(id);
    if (!l) { out.push(r); continue; }
    if (!r) { out.push(l); continue; }
    const chosen = await pick(strip(b), strip(l), strip(r), { ...ctx, id }, resolve);
    const lastUsed = maxStr(l.lastUsed, r.lastUsed);
    out.push(lastUsed ? { ...chosen, lastUsed } : chosen);
  }
  return out;
}

/**
 * @param {string} path Dateipfad (settings.json | kunden.json | fahrten/JJJJ-MM.json)
 * @param {object|null} base letzter gemeinsamer Stand
 * @param {object} local lokaler Stand
 * @param {object} remote Stand auf dem Server
 * @param {Function} [resolve] async ({path, kind, id, local, remote, suggestion}) => 'local'|'remote'
 */
export async function mergeDoc(path, base, local, remote, resolve) {
  if (!remote) return local;
  if (!local) return remote;
  if (eq(local, remote)) return local;
  base = base || {};

  if (path === 'settings.json') {
    return pick(base, local, remote, { path, kind: 'Einstellungen' }, resolve);
  }
  if (path === 'kunden.json') {
    return { ...remote, ...local, kunden: await mergeRecords(base.kunden, local.kunden, remote.kunden, { path, kind: 'Kunde' }, resolve) };
  }
  if (path.startsWith('fahrten/')) {
    const meta = (d) => ({ abgeschlossen: d.abgeschlossen, tageManuell: d.tageManuell, spesen: d.spesen, metaUpdatedAt: d.metaUpdatedAt });
    const m = await pick(meta(base), meta(local), meta(remote), { path, kind: 'Monatsdaten' }, resolve, 'metaUpdatedAt');
    const fahrten = await mergeRecords(base.fahrten, local.fahrten, remote.fahrten, { path, kind: 'Fahrt' }, resolve);
    return { ...remote, ...local, ...m, fahrten };
  }
  return pick(base, local, remote, { path, kind: 'Datei' }, resolve);
}
