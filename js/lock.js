// App-Sperre: Passwort und optional Fingerabdruck / Windows Hello (WebAuthn PRF).
// Alle lokalen Daten und der Token werden mit einem zufälligen Datenschlüssel (AES-GCM 256) verschlüsselt.
// Der Datenschlüssel liegt nur "eingepackt" auf dem Gerät:
//   - mit einem aus dem Passwort abgeleiteten Schlüssel (PBKDF2-SHA256, 310.000 Runden)
//   - optional mit einem Schlüssel aus dem Fingerabdruck-Passkey (WebAuthn-Erweiterung PRF)
// Ohne Passwort bzw. Fingerabdruck sind die lokalen Daten nicht lesbar.

const ITER = 310000;
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));

let dataKey = null;          // CryptoKey, nur im Arbeitsspeicher
let kvRaw = null;            // Zugriff auf den unverschlüsselten kv-Speicher (wird von idb.js gesetzt)

export function _bindKv(getter, setter, deleter) { kvRaw = { get: getter, set: setter, del: deleter }; }
export const isUnlocked = () => !!dataKey;
export async function getLockConfig() { return (await kvRaw.get('lock')) || null; }
export async function isEnabled() { return !!(await getLockConfig())?.enabled; }

async function kekFromPassword(pw, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function kekFromSecret(bytes) {
  const base = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('km-app-bio') }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function wrap(kek, rawKey) {
  const iv = rnd(12);
  return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, rawKey)) };
}
async function unwrap(kek, w) {
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(w.iv) }, kek, unb64(w.ct));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
}

// ---------- Ver- und Entschlüsseln von Werten (für idb.js) ----------
export async function encryptValue(value) {
  if (!dataKey) return value;
  const iv = rnd(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dataKey, enc.encode(JSON.stringify(value ?? null)));
  return { __enc: 1, iv: b64(iv), ct: b64(ct) };
}
export async function decryptValue(value) {
  if (!value || value.__enc !== 1) return value;
  if (!dataKey) throw new Error('App ist gesperrt');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(value.iv) }, dataKey, unb64(value.ct));
  return JSON.parse(dec.decode(pt));
}

// ---------- Entsperren ----------
export async function unlockWithPassword(pw) {
  const cfg = await getLockConfig();
  try {
    dataKey = await unwrap(await kekFromPassword(pw, unb64(cfg.salt)), cfg.wrapPw);
    return true;
  } catch { dataKey = null; return false; }
}
export function lockNow() { dataKey = null; }

// ---------- Einrichten / Ändern / Ausschalten ----------
/** rewriteAll(): liest alle Daten mit altem Zustand und schreibt sie mit neuem Zustand (von idb.js) */
export async function enable(pw, rewriteAll) {
  const snapshot = await rewriteAll.read();
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const raw = await crypto.subtle.exportKey('raw', key);
  const salt = rnd(16);
  const cfg = { enabled: true, salt: b64(salt), iter: ITER, wrapPw: await wrap(await kekFromPassword(pw, salt), raw), autoLockMin: 5 };
  dataKey = key;
  await rewriteAll.write(snapshot);
  await kvRaw.set('lock', cfg);
}
export async function changePassword(pw) {
  const cfg = await getLockConfig();
  const raw = await crypto.subtle.exportKey('raw', dataKey);
  const salt = rnd(16);
  await kvRaw.set('lock', { ...cfg, salt: b64(salt), wrapPw: await wrap(await kekFromPassword(pw, salt), raw) });
}
export async function disable(rewriteAll) {
  const snapshot = await rewriteAll.read();
  dataKey = null;
  await rewriteAll.write(snapshot);
  await kvRaw.del('lock');
}
export async function setAutoLock(min) {
  const cfg = await getLockConfig();
  await kvRaw.set('lock', { ...cfg, autoLockMin: min });
}
/** "Passwort vergessen": Sperre entfernen, verschlüsselte Daten sind danach unbrauchbar und werden gelöscht */
export async function forget() { dataKey = null; await kvRaw.del('lock'); }

// ---------- Fingerabdruck / Windows Hello (WebAuthn PRF) ----------
export const bioAvailable = () => !!(window.PublicKeyCredential && navigator.credentials?.create);

export async function enableBio() {
  const prfSalt = rnd(32);
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'KM-Abrechnung' },
      user: { id: rnd(16), name: 'km-app', displayName: 'KM-Abrechnung' },
      challenge: rnd(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      extensions: { prf: { eval: { first: prfSalt } } },
    },
  });
  const ext = cred.getClientExtensionResults()?.prf;
  if (!ext?.enabled) throw new Error('Fingerabdruck-Entsperrung wird von diesem Gerät bzw. Browser nicht unterstützt');
  // Manche Geräte liefern das PRF-Ergebnis erst bei der Anmeldung
  const secret = ext.results?.first || await bioSecret(b64(cred.rawId), prfSalt);
  const cfg = await getLockConfig();
  const raw = await crypto.subtle.exportKey('raw', dataKey);
  await kvRaw.set('lock', { ...cfg, bio: { credId: b64(cred.rawId), prfSalt: b64(prfSalt), wrap: await wrap(await kekFromSecret(secret), raw) } });
}
async function bioSecret(credId, prfSalt) {
  const a = await navigator.credentials.get({
    publicKey: {
      challenge: rnd(32), userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id: unb64(credId) }],
      extensions: { prf: { eval: { first: prfSalt } } },
    },
  });
  const r = a.getClientExtensionResults()?.prf?.results?.first;
  if (!r) throw new Error('Fingerabdruck lieferte keinen Schlüssel');
  return r;
}
export async function unlockWithBio() {
  const cfg = await getLockConfig();
  if (!cfg?.bio) return false;
  const secret = await bioSecret(cfg.bio.credId, unb64(cfg.bio.prfSalt));
  dataKey = await unwrap(await kekFromSecret(secret), cfg.bio.wrap);
  return true;
}
export async function disableBio() {
  const cfg = await getLockConfig();
  delete cfg.bio;
  await kvRaw.set('lock', cfg);
}
