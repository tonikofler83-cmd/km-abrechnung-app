// KM-Abrechnung: Oberfläche (Vanilla JS, Hash-Routing)
// Spricht ausschließlich mit der Storage-Schnittstelle (store), nie direkt mit GitHub oder Server.

import { createStorage, getDeviceConfig, saveDeviceConfig, removeTokens, testConnection } from './storage/index.js';
import { berechneMonat, aktiveFahrten, aciFor, pauschaleFor, SPESEN_FELDER, emptySpesen } from './calc.js';
import { buildWorkbook } from './export.js';
import * as lock from './lock.js';
import { rewriteAll, wipeDevice } from './storage/idb.js';
import { feiertagName, istWochenende, tageImMonat, wocheVon, wochentag } from './holidays.js';
import {
  euro, num, rate, parseNum, isoDate, currentYm, deDate, weekday, monthLabel, addMonths, addDays,
  uid, esc, ym as ymOf,
} from './util.js';

const $view = document.getElementById('view');
let store;
// Schutz vor verspätetem Neuzeichnen nach einem Seitenwechsel
let routeSeq = 0;
const onRoute = (...names) => names.includes(parseHash().parts[0] || '');

// ---------------------------------------------------------------- UI-Helfer
function toast(msg, ms = 2200) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

function modal(html, bind) {
  const m = document.getElementById('modal');
  m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  m.hidden = false;
  return new Promise((resolve) => {
    const close = (v) => { m.hidden = true; m.innerHTML = ''; resolve(v); };
    m.onclick = (e) => { if (e.target === m) close(null); };
    bind(m, close);
  });
}

function confirmDialog(text, okLabel = 'OK', danger = false) {
  return modal(`<p>${esc(text)}</p><div class="btnrow">
      <button class="btn" data-x="no">Abbrechen</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-x="yes">${esc(okLabel)}</button></div>`,
  (m, close) => {
    m.querySelector('[data-x=no]').onclick = () => close(false);
    m.querySelector('[data-x=yes]').onclick = () => close(true);
  });
}

/** Konflikt bei der Synchronisation: Nutzer entscheidet */
function resolveConflict({ kind, path, local, remote, suggestion }) {
  const label = (o) => {
    if (!o) return '(gelöscht)';
    if (o.deleted) return '(gelöscht)';
    if (kind === 'Fahrt') return `${deDate(o.datum)} | ${o.ort} | ${o.motiv} | ${num(o.km)} km`;
    if (kind === 'Kunde') return `${o.name} | ${num(o.km)} km | ${(o.motive || []).join(', ')}`;
    return JSON.stringify(o, null, 1).slice(0, 600);
  };
  return modal(`<h2>Konflikt beim Synchronisieren</h2>
    <p class="muted">${esc(kind)} in <b>${esc(path)}</b> wurde auf diesem Gerät und auf einem anderen Gerät unterschiedlich geändert.</p>
    <h3>Dieses Gerät</h3><pre class="diff">${esc(label(local))}</pre>
    <h3>Server / anderes Gerät</h3><pre class="diff">${esc(label(remote))}</pre>
    <div class="btnrow">
      <button class="btn ${suggestion === 'local' ? 'primary' : ''}" data-x="local">Dieses Gerät behalten</button>
      <button class="btn ${suggestion === 'remote' ? 'primary' : ''}" data-x="remote">Server-Version übernehmen</button>
    </div><p class="muted">Vorschlag (neuere Änderung) ist hervorgehoben.</p>`,
  (m, close) => {
    m.querySelector('[data-x=local]').onclick = () => close('local');
    m.querySelector('[data-x=remote]').onclick = () => close('remote');
  }).then((v) => v || suggestion);
}

const SYNC_TEXT = { ok: 'synchronisiert', ausstehend: 'ausstehend', sync: 'synchronisiere …', offline: 'offline', fehler: 'Fehler', lokal: 'nur lokal' };
function renderSyncPill(st) {
  const p = document.getElementById('syncPill');
  p.className = `pill ${st.state}`;
  p.textContent = SYNC_TEXT[st.state] + (st.pending && !['ok', 'lokal'].includes(st.state) ? ` (${st.pending})` : '');
  p.title = st.message || '';
}

function sortKunden(list) {
  return [...list].sort((a, b) => (b.favorit ? 1 : 0) - (a.favorit ? 1 : 0)
    || (b.lastUsed || '').localeCompare(a.lastUsed || '') || a.name.localeCompare(b.name, 'de'));
}

function tripRow(f, ymStr, locked) {
  return `<div class="trip">
    <div class="main">
      <div class="t">${esc(f.ort || '(ohne Ort)')}${f.ausland ? '<span class="tag aus">Ausland</span>' : ''}</div>
      <div class="s">${esc(f.motiv || '')}${f.notiz ? ' · ' + esc(f.notiz) : ''}</div>
    </div>
    <div class="km">${num(f.km)} km</div>
    <div class="acts">
    ${locked ? '' : `<button class="iconbtn" data-act="edit" data-id="${f.id}" data-ym="${ymStr}" title="Bearbeiten" aria-label="Bearbeiten">✎</button>`}
    <button class="iconbtn" data-act="dup" data-id="${f.id}" data-ym="${ymStr}" title="Duplizieren" aria-label="Duplizieren">⧉</button>
    ${locked ? '' : `<button class="iconbtn" data-act="del" data-id="${f.id}" data-ym="${ymStr}" title="Löschen" aria-label="Löschen">🗑</button>`}
    </div>
  </div>`;
}

function bindTripActions(root, rerender) {
  root.querySelectorAll('[data-act]').forEach((b) => {
    b.onclick = async () => {
      const { act, id, ym } = b.dataset;
      if (act === 'edit') location.hash = `#/fahrt/${ym}/${id}`;
      if (act === 'dup') location.hash = `#/fahrt/${ym}/${id}/kopie`;
      if (act === 'del') {
        if (!(await confirmDialog('Diese Fahrt löschen?', 'Löschen', true))) return;
        try { await store.deleteFahrt(ym, id); toast('Fahrt gelöscht'); rerender(); } catch (e) { toast(e.message, 4000); }
      }
    };
  });
}

// ---------------------------------------------------------------- Kalender
/** Monatskalender. opts: { kalender, info(iso) -> kurzer Text, selected: Set, primary, attr, disabled(iso) } */
function calendarHtml(ymStr, opts = {}) {
  const tage = tageImMonat(ymStr);
  const offset = (wochentag(tage[0]) + 6) % 7; // Montag zuerst
  const heute = isoDate();
  const kopf = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((t, i) => `<div class="wd ${i > 4 ? 'we' : ''}">${t}</div>`).join('');
  const leer = Array.from({ length: offset }, () => '<span class="d leer"></span>').join('');
  const zellen = tage.map((iso) => {
    const fei = feiertagName(iso, opts.kalender);
    const rot = fei || istWochenende(iso);
    const sel = opts.selected?.has(iso) || opts.primary === iso;
    const info = opts.info ? opts.info(iso) : '';
    const cls = ['d', rot ? 'rot' : '', fei ? 'fei' : '', iso === heute ? 'heute' : '', info ? 'hat' : '', sel ? 'sel' : ''].join(' ');
    const dis = opts.disabled?.(iso) ? 'disabled' : '';
    return `<button type="button" class="${cls}" ${opts.attr || 'data-cal'}="${iso}" title="${esc(fei || '')}" ${dis}>
      <span class="n">${Number(iso.slice(8))}</span>${info ? `<span class="k">${esc(info)}</span>` : ''}</button>`;
  }).join('');
  const feiListe = tage.filter((iso) => feiertagName(iso, opts.kalender))
    .map((iso) => `${deDate(iso).slice(0, 6)} ${esc(feiertagName(iso, opts.kalender))}`).join(' · ');
  return `<div class="cal">${kopf}${leer}${zellen}</div>${feiListe ? `<p class="feiliste">Feiertage: ${feiListe}</p>` : ''}`;
}

function dayHead(iso, kalender) {
  const fei = feiertagName(iso, kalender);
  return `<div class="daygroup ${fei || istWochenende(iso) ? 'rot' : ''}">${weekday(iso)} ${deDate(iso)}${fei ? ' · ' + esc(fei) : ''}</div>`;
}

// ---------------------------------------------------------------- Start
async function viewStart() {
  const seq = routeSeq;
  if (!onRoute('')) return;
  const ymStr = currentYm();
  const [settings, monat] = await Promise.all([store.getSettings(), store.getMonat(ymStr)]);
  const c = berechneMonat(settings, monat);
  const dev = await getDeviceConfig();
  const fahrten = aktiveFahrten(monat).reverse().slice(0, 6);
  const hints = [];
  if (!settings.verwalter || !settings.betrieb) hints.push('Stammdaten fehlen (Betrieb, Verwalter, Fahrzeug). <a href="#/einstellungen">Jetzt ergänzen</a>');
  if (!aciFor(settings, ymStr)) hints.push('Kein ACI-Satz hinterlegt. <a href="#/einstellungen">Satz eintragen</a>');
  if (dev.adapter === 'github' && !(dev.github.owner && dev.github.token)) hints.push('GitHub-Speicher ist noch nicht eingerichtet. Daten liegen bis dahin nur auf diesem Gerät. <a href="#/einstellungen#speicher">Einrichten</a>');

  if (seq !== routeSeq) return; $view.innerHTML = `
    ${hints.map((h) => `<div class="card hint">${h}</div>`).join('')}
    <h1>${monthLabel(ymStr)}${monat.abgeschlossen ? ' <span class="tag">abgeschlossen</span>' : ''}</h1>
    <div class="stats">
      <div class="stat"><div class="v">${num(c.km)}</div><div class="l">km im Monat</div></div>
      <div class="stat"><div class="v">${euro(c.summe)}</div><div class="l">Summe (Km-Geld, Spesen, Pauschale)</div></div>
      <div class="stat"><div class="v">${c.inland.anzahl + c.ausland.anzahl}</div><div class="l">Fahrten</div></div>
      <div class="stat"><div class="v">${c.tage}</div><div class="l">Außendiensttage</div></div>
    </div>
    <a class="btn primary big" href="#/erfassen">＋ Fahrt erfassen</a>
    <h2>Letzte Fahrten</h2>
    <div class="card" id="recent">${fahrten.length ? fahrten.map((f) => `${dayHead(f.datum, settings.kalender)}${tripRow(f, ymStr, monat.abgeschlossen)}`).join('') : '<p class="muted">Noch keine Fahrten in diesem Monat.</p>'}</div>
    <a class="btn" href="#/monat/${ymStr}" style="width:100%">Monatsübersicht und Export</a>`;
  bindTripActions($view, viewStart);
}

// ---------------------------------------------------------------- Fahrt erfassen / bearbeiten
async function viewErfassen(params = {}) {
  const seq = routeSeq;
  if (!onRoute('erfassen', 'fahrt')) return;
  const settings = await store.getSettings();
  const kunden = sortKunden(await store.getKunden({ mitArchiv: false }));
  const alleKunden = await store.getKunden();
  let fahrt = null; let altesYm = null; let titel = 'Fahrt erfassen';
  if (params.ym && params.id) {
    const m = await store.getMonat(params.ym);
    fahrt = m.fahrten.find((f) => f.id === params.id && !f.deleted);
    if (!fahrt) { if (seq !== routeSeq) return; $view.innerHTML = '<div class="card">Fahrt nicht gefunden.</div>'; return; }
    if (params.kopie) {
      fahrt = { ...fahrt, id: null, createdAt: null, datum: isoDate() };
      titel = 'Fahrt duplizieren';
    } else { altesYm = params.ym; titel = 'Fahrt bearbeiten'; }
  }

  // Zustand des Formulars
  const st = {
    datum: fahrt?.datum || params.datum || isoDate(),
    kundenIds: [...(fahrt?.kundenIds || [])],
    ort: fahrt?.ort || '',
    motiv: fahrt?.motiv || '',
    km: fahrt ? fahrt.km : '',
    ausland: !!fahrt?.ausland,
    notiz: fahrt?.notiz || '',
    kmManuell: !!fahrt, motivManuell: !!fahrt, ortManuell: !!fahrt, auslandManuell: !!fahrt,
    suche: '',
    extra: new Set(),          // weitere Tage (Mehrfacherfassung)
    calYm: null,
    mehrfach: !!params.kopie,
  };
  const kById = (id) => alleKunden.find((k) => k.id === id);

  function applyDefaults() {
    const sel = st.kundenIds.map(kById).filter(Boolean);
    if (!st.ortManuell) st.ort = sel.map((k) => k.name).join(' / ');
    if (!st.kmManuell) st.km = sel.length ? sel.reduce((a, k) => a + (Number(k.km) || 0), 0) : '';
    if (!st.motivManuell) st.motiv = [...new Set(sel.map((k) => k.motivStandard || k.motive?.[0] || '').filter(Boolean))].join(' / ');
    if (!st.auslandManuell) st.ausland = sel.some((k) => k.ausland);
  }

  async function render() {
    const m = await store.getMonat(ymOf(st.datum));
    const locked = m.abgeschlossen;
    const calYm = st.calYm || ymOf(st.datum);
    const sel = st.kundenIds.map(kById).filter(Boolean);
    const motive = [...new Set(sel.flatMap((k) => k.motive || []))];
    const q = st.suche.trim().toLowerCase();
    const liste = kunden.filter((k) => !q || k.name.toLowerCase().includes(q) || (k.adresse || '').toLowerCase().includes(q));
    const heute = isoDate(); const gestern = addDays(heute, -1);

    if (seq !== routeSeq) return; $view.innerHTML = `
      <h1>${titel}</h1>
      ${locked ? `<div class="card locked">Der Monat ${monthLabel(ymOf(st.datum))} ist abgeschlossen. <a href="#/monat/${ymOf(st.datum)}">Zum Entsperren</a></div>` : ''}
      <div class="card">
        <label for="f-datum">Datum: <b>${weekday(st.datum)} ${deDate(st.datum)}</b></label>
        <div class="row"><input type="date" id="f-datum" value="${st.datum}"></div>
        <div class="chips">
          <button class="chip ${st.datum === heute ? 'on' : ''}" data-d="${heute}">Heute</button>
          <button class="chip ${st.datum === gestern ? 'on' : ''}" data-d="${gestern}">Gestern</button>
          <button class="chip" data-d="${addDays(st.datum, -1)}">− 1 Tag</button>
          <button class="chip" data-d="${addDays(st.datum, 1)}">+ 1 Tag</button>
        </div>
      </div>

      <div class="card">
        <label for="f-suche">Kunde / Bestimmungsort ${sel.length > 1 ? '<span class="tag">Rundfahrt</span>' : ''}</label>
        <input type="search" id="f-suche" placeholder="Suchen …" value="${esc(st.suche)}" autocomplete="off">
        ${sel.length ? `<div class="chips">${sel.map((k) => `<button class="chip on" data-unsel="${k.id}">✓ ${esc(k.name)} ✕</button>`).join('')}</div>
          <p class="muted">Weitere Kunden antippen für eine Rundfahrt (km werden addiert und sind änderbar).</p>` : ''}
        <ul class="list" id="klist">
          ${liste.map((k) => `<li><button class="kbtn ${st.kundenIds.includes(k.id) ? 'on' : ''}" data-k="${k.id}">
            <span>${k.favorit ? '★' : ''}</span>
            <span class="main"><span class="t">${esc(k.name)}${k.ausland ? '<span class="tag aus">Ausland</span>' : ''}</span>
            <span class="s">${esc(k.motivStandard || (k.motive || [])[0] || '')}</span></span>
            <span class="km">${num(k.km)} km</span></button></li>`).join('') || '<li class="muted" style="padding:12px 0">Kein Kunde gefunden. <a href="#/kunde/neu">Neuen Kunden anlegen</a> oder unten Ort frei eintragen.</li>'}
        </ul>
      </div>

      <div class="card">
        <label for="f-motiv">Motiv</label>
        ${motive.length ? `<div class="chips">${motive.map((mo) => `<button class="chip ${st.motiv === mo ? 'on' : ''}" data-mo="${esc(mo)}">${esc(mo)}</button>`).join('')}</div>` : ''}
        <input type="text" id="f-motiv" value="${esc(st.motiv)}" placeholder="Motiv (Auswahl oder Freitext)">
        <div class="row">
          <div><label for="f-km">km (Hin und Rück)</label><input type="text" inputmode="decimal" id="f-km" value="${st.km === '' ? '' : esc(String(st.km).replace('.', ','))}"></div>
          <div><label>&nbsp;</label><label class="check"><input type="checkbox" id="f-ausland" ${st.ausland ? 'checked' : ''}> Ausland</label></div>
        </div>
        <details ${st.ortManuell && !sel.length ? 'open' : ''}><summary>Weitere Angaben</summary>
          <label for="f-ort">Bestimmungsort / Kunde (Text im Export)</label>
          <input type="text" id="f-ort" value="${esc(st.ort)}" placeholder="z. B. freier Ort ohne Kundenanlage">
          <label for="f-notiz">Notiz (nur in der App)</label>
          <input type="text" id="f-notiz" value="${esc(st.notiz)}">
        </details>
      </div>

      <div class="card">
        <details id="f-multi" ${st.mehrfach ? 'open' : ''}><summary>Für mehrere Tage erfassen ${st.extra.size ? `<span class="tag">+${st.extra.size} Tage</span>` : ''}</summary>
          <div class="monthbar" style="margin:8px 0 0">
            <button class="iconbtn" id="c-prev" aria-label="Vormonat">‹</button>
            <h3 style="flex:1;text-align:center;margin:0">${monthLabel(calYm)}</h3>
            <button class="iconbtn" id="c-next" aria-label="Folgemonat">›</button>
          </div>
          ${calendarHtml(calYm, { kalender: settings.kalender, selected: st.extra, primary: st.datum, attr: 'data-md' })}
          <div class="chips">
            <button class="chip" id="c-woche">Arbeitswoche</button>
            <button class="chip" id="c-monat">Alle Arbeitstage im Monat</button>
            <button class="chip" id="c-rest">Arbeitstage ab Datum bis Monatsende</button>
            <button class="chip" id="c-alle">Alle Tage im Monat</button>
            <button class="chip" id="c-leer">Auswahl leeren</button>
          </div>
          <p class="muted">Dunkel markiert = es wird je Tag eine eigene Fahrt angelegt. Rot = Wochenende oder Feiertag (nur Markierung). Die Schnellauswahl nimmt die eingestellten Arbeitstage (Standard Mo bis Fr), einzelne Tage lassen sich jederzeit an- und abwählen.</p>
        </details>
      </div>

      <div class="sticky-save">
        <button class="btn primary big" id="f-save" ${locked ? 'disabled' : ''}>${st.extra.size ? `Speichern (${st.extra.size + 1} Fahrten)` : 'Speichern'}</button>
      </div>`;

    const $ = (s) => $view.querySelector(s);
    $('#f-datum').onchange = (e) => { st.datum = e.target.value || isoDate(); render(); };
    $view.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => { st.datum = b.dataset.d; render(); }; });
    $('#f-suche').oninput = (e) => {
      st.suche = e.target.value;
      const pos = e.target.selectionStart;
      render().then(() => { const s = $view.querySelector('#f-suche'); s.focus(); s.setSelectionRange(pos, pos); });
    };
    $view.querySelectorAll('[data-k]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.k;
        st.kundenIds = st.kundenIds.includes(id) ? st.kundenIds.filter((x) => x !== id) : [...st.kundenIds, id];
        st.kmManuell = false; st.motivManuell = false; st.ortManuell = false; st.auslandManuell = false;
        st.suche = '';
        applyDefaults(); render();
      };
    });
    $view.querySelectorAll('[data-unsel]').forEach((b) => {
      b.onclick = () => { st.kundenIds = st.kundenIds.filter((x) => x !== b.dataset.unsel); st.kmManuell = st.motivManuell = st.ortManuell = st.auslandManuell = false; applyDefaults(); render(); };
    });
    $view.querySelectorAll('[data-mo]').forEach((b) => { b.onclick = () => { st.motiv = b.dataset.mo; st.motivManuell = true; render(); }; });
    $('#f-motiv').oninput = (e) => { st.motiv = e.target.value; st.motivManuell = true; };
    $('#f-km').oninput = (e) => { st.km = e.target.value; st.kmManuell = true; };
    $('#f-ausland').onchange = (e) => { st.ausland = e.target.checked; st.auslandManuell = true; };
    $('#f-ort').oninput = (e) => { st.ort = e.target.value; st.ortManuell = true; };
    $('#f-notiz').oninput = (e) => { st.notiz = e.target.value; };
    $('#f-save').onclick = save;
    $('#f-multi').ontoggle = (e) => { st.mehrfach = e.target.open; };
    const setCal = (ym) => { st.calYm = ym; render(); };
    $('#c-prev').onclick = () => setCal(addMonths(calYm, -1));
    $('#c-next').onclick = () => setCal(addMonths(calYm, 1));
    $view.querySelectorAll('[data-md]').forEach((b) => {
      b.onclick = () => {
        const iso = b.dataset.md;
        if (iso === st.datum) { toast('Das ist das Hauptdatum der Fahrt'); return; }
        st.extra.has(iso) ? st.extra.delete(iso) : st.extra.add(iso);
        render();
      };
    });
    // Schnellauswahl folgt den eingestellten Arbeitstagen; Feiertage werden nicht ausgeschlossen, nur rot markiert
    const arbeitstage = settings.kalender.arbeitstage || [1, 2, 3, 4, 5];
    const addAll = (list, alle = false) => { list.filter((iso) => iso !== st.datum && (alle || arbeitstage.includes(wochentag(iso)))).forEach((iso) => st.extra.add(iso)); render(); };
    $('#c-woche').onclick = () => addAll(wocheVon(calYm === ymOf(st.datum) ? st.datum : `${calYm}-01`));
    $('#c-monat').onclick = () => addAll(tageImMonat(calYm));
    $('#c-rest').onclick = () => addAll(tageImMonat(calYm).filter((iso) => iso > st.datum));
    $('#c-alle').onclick = () => addAll(tageImMonat(calYm), true);
    $('#c-leer').onclick = () => { st.extra.clear(); render(); };
  }

  async function save() {
    if (!st.ort.trim()) { toast('Bitte einen Kunden wählen oder einen Ort eintragen'); return; }
    const f = {
      ...(fahrt || {}), id: fahrt?.id || uid(), datum: st.datum, kundenIds: st.kundenIds, ort: st.ort.trim(),
      motiv: st.motiv.trim(), km: parseNum(st.km), ausland: st.ausland, notiz: st.notiz.trim(),
    };
    try {
      await store.saveFahrt(f, altesYm);
      let ok = 1; const gesperrt = [];
      for (const iso of [...st.extra].filter((d) => d !== f.datum).sort()) {
        try {
          await store.saveFahrt({ ...f, id: uid(), createdAt: null, datum: iso });
          ok++;
        } catch { gesperrt.push(deDate(iso)); }
      }
      if (st.kundenIds.length) await store.touchKunden(st.kundenIds);
      toast(ok > 1 ? `${ok} Fahrten gespeichert${gesperrt.length ? `, ${gesperrt.length} übersprungen (Monat abgeschlossen)` : ''}` : `Gespeichert: ${f.ort}, ${num(f.km)} km`, 3500);
      location.hash = altesYm ? `#/monat/${ymOf(f.datum)}` : '#/';
    } catch (e) { toast(e.message, 4000); }
  }

  if (!fahrt) applyDefaults();
  await render();
}

// ---------------------------------------------------------------- Monatsübersicht
async function viewMonat(ymStr = currentYm()) {
  const seq = routeSeq;
  if (!onRoute('monat')) return;
  const [settings, monat] = await Promise.all([store.getSettings(), store.getMonat(ymStr)]);
  const c = berechneMonat(settings, monat);
  const locked = monat.abgeschlossen;
  const fahrten = aktiveFahrten(monat);
  const hatAusland = c.ausland.anzahl > 0 || Object.values(monat.spesen?.ausland || {}).some((v) => Number(v));

  const teilTabelle = (key, title) => {
    const t = c[key];
    return `<h3>${title}</h3><table class="sum">
      <tr><td>Kilometer</td><td>${num(t.km)} km</td></tr>
      <tr><td>Km-Geld (${num(t.km)} km × ${rate(c.aci)} €/km)</td><td>${euro(t.kmGeld)}</td></tr>
      <tr><td>Belegspesen</td><td>${euro(t.spesen)}</td></tr>
      <tr><td>Außendiensttage
        <div class="row" style="margin-top:4px"><input type="text" inputmode="numeric" data-tage="${key}" value="${t.tageManuell ? t.tage : ''}" placeholder="automatisch: ${t.tageAuto}" ${locked ? 'disabled' : ''} style="min-height:40px;max-width:180px"></div></td>
        <td>${t.tage} × ${euro(c.pauschaleSatz)}<br>${euro(t.pauschale)}</td></tr>
      <tr class="total"><td>Summe ${title}</td><td>${euro(t.summe)}</td></tr></table>`;
  };

  const spesenForm = (key, title) => `<h3>${title}</h3>${SPESEN_FELDER.map(([f, l]) => `
      <label for="sp-${key}-${f}">${esc(l)} (€)</label>
      <input type="text" inputmode="decimal" id="sp-${key}-${f}" data-sp="${key}.${f}" value="${monat.spesen?.[key]?.[f] ? String(monat.spesen[key][f]).replace('.', ',') : ''}" ${locked ? 'disabled' : ''}>`).join('')}`;

  let lastDay = '';
  if (seq !== routeSeq) return; $view.innerHTML = `
    <div class="monthbar">
      <a class="iconbtn btn small" href="#/monat/${addMonths(ymStr, -1)}" aria-label="Vormonat">‹</a>
      <h1>${monthLabel(ymStr)}</h1>
      <a class="iconbtn btn small" href="#/monat/${addMonths(ymStr, 1)}" aria-label="Folgemonat">›</a>
    </div>
    ${locked ? '<div class="card locked">Monat abgeschlossen (schreibgeschützt).</div>' : ''}
    <div class="card">
      ${calendarHtml(ymStr, { kalender: settings.kalender, info: (iso) => { const k = fahrten.filter((f) => f.datum === iso).reduce((a, f) => a + (Number(f.km) || 0), 0); return k ? num(k) : ''; } })}
      <p class="muted">Tag antippen: Fahrt für diesen Tag erfassen. Zahl = km des Tages.</p>
    </div>
    <div class="card">
      ${teilTabelle('inland', 'Inland')}
      ${hatAusland ? teilTabelle('ausland', 'Ausland') : ''}
      <table class="sum"><tr class="total"><td>Gesamtsumme</td><td>${euro(c.summe)}</td></tr></table>
      <p class="muted">ACI-Satz ${rate(c.aci)} €/km und Tagespauschale ${euro(c.pauschaleSatz)} gelten laut Einstellungen ab Monatsbeginn. Tage leer lassen = automatisch (Anzahl Tage mit Fahrten).</p>
    </div>

    <div class="card">
      <label class="check"><input type="checkbox" id="m-zus" ${settings.export.zusammenfassen ? 'checked' : ''}> Fahrten gleicher Kunden pro Tag zusammenfassen</label>
      <div class="btnrow">
        <button class="btn primary" id="m-export">⬇ Excel exportieren</button>
        ${navigator.canShare ? '<button class="btn" id="m-share">Teilen …</button>' : ''}
      </div>
      <div class="btnrow">
        <button class="btn" id="m-lock">${locked ? '🔓 Monat entsperren' : '🔒 Monat abschließen'}</button>
        ${locked ? '' : `<a class="btn" href="#/erfassen?datum=${ymStr === currentYm() ? isoDate() : ymStr + '-01'}">＋ Fahrt</a>`}
      </div>
    </div>

    <h2>Fahrten (${fahrten.length})</h2>
    <div class="card" id="mlist">${fahrten.length ? fahrten.map((f) => {
      const head = f.datum !== lastDay ? dayHead(f.datum, settings.kalender) : '';
      lastDay = f.datum; return head + tripRow(f, ymStr, locked);
    }).join('') : '<p class="muted">Keine Fahrten in diesem Monat.</p>'}</div>

    <div class="card"><details ${c.spesen ? 'open' : ''}><summary>Belegspesen (optional)</summary>
      ${spesenForm('inland', 'Inland')}
      <details ${hatAusland ? 'open' : ''}><summary>Belegspesen Ausland</summary>${spesenForm('ausland', 'Ausland')}</details>
      ${locked ? '' : '<div class="btnrow"><button class="btn primary" id="m-sp-save">Spesen speichern</button></div>'}
    </details></div>`;

  bindTripActions($view, () => viewMonat(ymStr));
  const $ = (s) => $view.querySelector(s);
  $view.querySelectorAll('[data-cal]').forEach((b) => {
    b.onclick = () => {
      if (locked) { toast('Monat ist abgeschlossen'); return; }
      location.hash = `#/erfassen?datum=${b.dataset.cal}`;
    };
  });

  $view.querySelectorAll('[data-tage]').forEach((inp) => {
    inp.onchange = async () => {
      const v = inp.value.trim();
      const tageManuell = { ...(monat.tageManuell || {}), [inp.dataset.tage]: v === '' ? null : Math.max(0, Math.round(parseNum(v))) };
      try { await store.saveMonatMeta(ymStr, { tageManuell }); viewMonat(ymStr); } catch (e) { toast(e.message, 4000); }
    };
  });
  $('#m-sp-save')?.addEventListener('click', async () => {
    const spesen = { inland: emptySpesen(), ausland: emptySpesen() };
    $view.querySelectorAll('[data-sp]').forEach((i) => { const [k, f] = i.dataset.sp.split('.'); spesen[k][f] = parseNum(i.value); });
    try { await store.saveMonatMeta(ymStr, { spesen }); toast('Spesen gespeichert'); viewMonat(ymStr); } catch (e) { toast(e.message, 4000); }
  });
  $('#m-lock').onclick = async () => {
    const neu = !locked;
    if (neu && !(await confirmDialog(`${monthLabel(ymStr)} abschließen? Danach sind keine Änderungen mehr möglich, bis der Monat entsperrt wird.`, 'Abschließen'))) return;
    await store.saveMonatMeta(ymStr, { abgeschlossen: neu });
    toast(neu ? 'Monat abgeschlossen' : 'Monat entsperrt');
    viewMonat(ymStr);
  };
  const doExport = async (share) => {
    try {
      toast('Excel wird erstellt …');
      const { blob, filename } = await createExcel(settings, await store.getMonat(ymStr), $('#m-zus').checked);
      if (share) {
        const file = new File([blob], filename, { type: blob.type });
        if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: filename }); return; }
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast(`Gespeichert: ${filename}`);
    } catch (e) { if (e.name !== 'AbortError') { console.error(e); toast('Export fehlgeschlagen: ' + e.message, 5000); } }
  };
  $('#m-export').onclick = () => doExport(false);
  $('#m-share')?.addEventListener('click', () => doExport(true));
}

let excelJsPromise = null;
function loadExcelJs() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  excelJsPromise ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/exceljs.min.js';
    s.onload = () => resolve(window.ExcelJS);
    s.onerror = () => reject(new Error('ExcelJS konnte nicht geladen werden'));
    document.head.appendChild(s);
  });
  return excelJsPromise;
}
async function createExcel(settings, monat, zusammenfassen) {
  const [ExcelJS, tpl] = await Promise.all([loadExcelJs(), fetch('assets/vorlage.xlsx').then((r) => r.arrayBuffer())]);
  const { workbook, filename } = await buildWorkbook(ExcelJS, tpl, settings, monat, { zusammenfassen });
  const buf = await workbook.xlsx.writeBuffer();
  return { blob: new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename };
}

// ---------------------------------------------------------------- Kunden
async function viewKunden(state = { suche: '', archiv: false }) {
  const seq = routeSeq;
  if (!onRoute('kunden')) return;
  const alle = await store.getKunden();
  const q = state.suche.trim().toLowerCase();
  const liste = sortKunden(alle.filter((k) => !!k.archiviert === state.archiv && (!q || k.name.toLowerCase().includes(q) || (k.adresse || '').toLowerCase().includes(q))));
  const nArchiv = alle.filter((k) => k.archiviert).length;
  if (seq !== routeSeq) return; $view.innerHTML = `
    <h1>Kunden / Bestimmungsorte</h1>
    <a class="btn primary big" href="#/kunde/neu">＋ Neuer Kunde</a>
    <div class="card" style="margin-top:12px">
      <input type="search" id="k-suche" placeholder="Suchen …" value="${esc(state.suche)}">
      <div class="chips">
        <button class="chip ${!state.archiv ? 'on' : ''}" data-arch="0">Aktiv (${alle.length - nArchiv})</button>
        <button class="chip ${state.archiv ? 'on' : ''}" data-arch="1">Archiv (${nArchiv})</button>
      </div>
      <ul class="list">${liste.map((k) => `<li style="display:flex;align-items:center">
        <button class="star ${k.favorit ? '' : 'off'}" data-fav="${k.id}" aria-label="Favorit">★</button>
        <a class="kbtn" href="#/kunde/${k.id}" style="text-decoration:none">
          <span class="main"><span class="t">${esc(k.name)}${k.ausland ? '<span class="tag aus">Ausland</span>' : ''}</span>
          <span class="s">${esc((k.motive || []).join(', '))}</span></span>
          <span class="km">${num(k.km)} km</span></a></li>`).join('') || '<li class="muted" style="padding:12px 0">Keine Einträge.</li>'}</ul>
    </div>`;
  const s = $view.querySelector('#k-suche');
  s.oninput = () => { const pos = s.selectionStart; viewKunden({ ...state, suche: s.value }).then(() => { const n = $view.querySelector('#k-suche'); n.focus(); n.setSelectionRange(pos, pos); }); };
  $view.querySelectorAll('[data-arch]').forEach((b) => { b.onclick = () => viewKunden({ ...state, archiv: b.dataset.arch === '1' }); });
  $view.querySelectorAll('[data-fav]').forEach((b) => {
    b.onclick = async () => { const k = alle.find((x) => x.id === b.dataset.fav); await store.saveKunde({ ...k, favorit: !k.favorit }); viewKunden(state); };
  });
}

async function viewKunde(id) {
  const seq = routeSeq;
  if (!onRoute('kunde')) return;
  const neu = id === 'neu';
  const k = neu ? { name: '', adresse: '', km: '', motive: [], motivStandard: '', notiz: '', ausland: false, favorit: false, archiviert: false } : await store.getKunde(id);
  if (!k) { if (seq !== routeSeq) return; $view.innerHTML = '<div class="card">Kunde nicht gefunden.</div>'; return; }
  const st = { ...k, motive: [...(k.motive || [])] };

  function render() {
    if (seq !== routeSeq) return; $view.innerHTML = `
      <h1>${neu ? 'Neuer Kunde' : 'Kunde bearbeiten'}</h1>
      <div class="card">
        <label for="k-name">Name / Bestimmungsort</label>
        <input type="text" id="k-name" value="${esc(st.name)}" placeholder="z. B. Autohaus Rossi, Bozen">
        <label for="k-km">Standard-km (Hin- und Rückfahrt)</label>
        <input type="text" inputmode="decimal" id="k-km" value="${st.km === '' ? '' : esc(String(st.km).replace('.', ','))}">
        <label for="k-adr">Adresse (optional)</label>
        <input type="text" id="k-adr" value="${esc(st.adresse || '')}">
        <label class="check"><input type="checkbox" id="k-aus" ${st.ausland ? 'checked' : ''}> Ausland (Export auf Blatt „Ausland“)</label>
        <label class="check"><input type="checkbox" id="k-fav" ${st.favorit ? 'checked' : ''}> Favorit (oben in der Liste)</label>
      </div>
      <div class="card">
        <label>Standard-Motive (● = Vorauswahl)</label>
        <ul class="list">${st.motive.map((m, i) => `<li class="trip">
          <button class="iconbtn" data-std="${i}" title="Als Vorauswahl" aria-label="Als Vorauswahl">${st.motivStandard === m ? '●' : '○'}</button>
          <div class="main">${esc(m)}</div>
          <button class="iconbtn" data-rm="${i}" aria-label="Entfernen">✕</button></li>`).join('')}</ul>
        <div class="row" style="margin-top:8px"><input type="text" id="k-newmot" placeholder="Neues Motiv, z. B. Kundenbesuch"><button class="btn" id="k-addmot" style="flex:0 0 auto">Hinzufügen</button></div>
      </div>
      <div class="card">
        <label for="k-notiz">Notiz</label>
        <textarea id="k-notiz">${esc(st.notiz || '')}</textarea>
      </div>
      <div class="sticky-save"><button class="btn primary big" id="k-save">Speichern</button></div>
      ${neu ? '' : `<div class="btnrow">
        <button class="btn" id="k-arch">${st.archiviert ? 'Wiederherstellen' : 'Archivieren'}</button>
        <button class="btn danger" id="k-del">Löschen</button></div>
        <p class="muted">Archivierte Kunden erscheinen nicht mehr in der Schnellerfassung. Bereits erfasste Fahrten bleiben beim Löschen unverändert.</p>`}`;

    const $ = (s) => $view.querySelector(s);
    const read = () => {
      st.name = $('#k-name').value; st.km = $('#k-km').value; st.adresse = $('#k-adr').value;
      st.ausland = $('#k-aus').checked; st.favorit = $('#k-fav').checked; st.notiz = $('#k-notiz').value;
    };
    const addMotiv = () => {
      read();
      const v = $('#k-newmot').value.trim();
      if (v && !st.motive.includes(v)) { st.motive.push(v); if (!st.motivStandard) st.motivStandard = v; }
      render(); $view.querySelector('#k-newmot').focus();
    };
    $('#k-addmot').onclick = addMotiv;
    $('#k-newmot').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addMotiv(); } };
    $view.querySelectorAll('[data-std]').forEach((b) => { b.onclick = () => { read(); st.motivStandard = st.motive[b.dataset.std]; render(); }; });
    $view.querySelectorAll('[data-rm]').forEach((b) => {
      b.onclick = () => { read(); const [m] = st.motive.splice(b.dataset.rm, 1); if (st.motivStandard === m) st.motivStandard = st.motive[0] || ''; render(); };
    });
    $('#k-save').onclick = async () => {
      read();
      const pending = $('#k-newmot').value.trim();
      if (pending && !st.motive.includes(pending)) { st.motive.push(pending); if (!st.motivStandard) st.motivStandard = pending; }
      if (!st.name.trim()) { toast('Bitte einen Namen eingeben'); return; }
      await store.saveKunde({ ...st, name: st.name.trim(), km: parseNum(st.km) });
      toast('Kunde gespeichert');
      history.length > 1 ? history.back() : (location.hash = '#/kunden');
    };
    $('#k-arch')?.addEventListener('click', async () => {
      read(); await store.saveKunde({ ...st, km: parseNum(st.km), archiviert: !st.archiviert });
      toast(st.archiviert ? 'Wiederhergestellt' : 'Archiviert'); location.hash = '#/kunden';
    });
    $('#k-del')?.addEventListener('click', async () => {
      if (!(await confirmDialog(`„${st.name}“ endgültig löschen?`, 'Löschen', true))) return;
      await store.deleteKunde(st.id); toast('Kunde gelöscht'); location.hash = '#/kunden';
    });
  }
  render();
}

// ---------------------------------------------------------------- Einstellungen
async function viewEinstellungen() {
  const seq = routeSeq;
  if (!onRoute('einstellungen')) return;
  const s = await store.getSettings();
  const dev = await getDeviceConfig();
  const lockCfg = await lock.getLockConfig();
  const ymStr = currentYm();

  const satzRows = (list, field, prefix) => list.map((x, i) => `<tr>
      <td><input type="date" data-${prefix}-ab="${i}" value="${x.gueltigAb}"></td>
      <td><input type="text" inputmode="decimal" data-${prefix}-v="${i}" value="${String(x[field]).replace('.', ',')}"></td>
      <td><button class="iconbtn" data-${prefix}-rm="${i}" aria-label="Entfernen">✕</button></td></tr>`).join('');

  if (seq !== routeSeq) return; $view.innerHTML = `
    <h1>Einstellungen</h1>
    <div class="card">
      <h2 style="margin-top:0">Stammdaten</h2>
      <label for="s-betrieb">Betrieb</label><input type="text" id="s-betrieb" value="${esc(s.betrieb)}">
      <label for="s-verw">Verwalter (Name)</label><input type="text" id="s-verw" value="${esc(s.verwalter)}">
      <label>Fahrzeug</label>
      <div class="chips">
        <label class="check" style="margin:0 12px 0 0"><input type="radio" name="s-eig" value="verwalter" ${s.fahrzeug.eigentum !== 'firma' ? 'checked' : ''}> Eigentum Verwalter</label>
        <label class="check" style="margin:0"><input type="radio" name="s-eig" value="firma" ${s.fahrzeug.eigentum === 'firma' ? 'checked' : ''}> Eigentum Firma</label>
      </div>
      <div class="row">
        <div><label for="s-mod">Modell</label><input type="text" id="s-mod" value="${esc(s.fahrzeug.modell)}"></div>
        <div><label for="s-kz">Kennzeichen</label><input type="text" id="s-kz" value="${esc(s.fahrzeug.kennzeichen)}"></div>
      </div>
    </div>

    <div class="card">
      <h2 style="margin-top:0">Km-Geld lt. ACI-Tarif (€/km)</h2>
      <p class="muted">Jeder Satz gilt ab dem Monat seines Gültig-ab-Datums. Alte Monate behalten ihren Satz. Aktuell: <b>${rate(aciFor(s, ymStr))} €/km</b></p>
      <table class="grid"><tr><th>Gültig ab</th><th>€/km</th><th></th></tr>${satzRows(s.aciSaetze, 'satz', 'aci')}</table>
      <button class="btn small" id="s-aci-add">＋ Neuer Satz</button>
    </div>

    <div class="card">
      <h2 style="margin-top:0">Tagespauschale pro Außendiensttag (€)</h2>
      <p class="muted">Aktuell: <b>${euro(pauschaleFor(s, ymStr))}</b></p>
      <table class="grid"><tr><th>Gültig ab</th><th>€/Tag</th><th></th></tr>${satzRows(s.pauschalen, 'betrag', 'pau')}</table>
      <button class="btn small" id="s-pau-add">＋ Neuer Betrag</button>
    </div>

    <div class="card">
      <h2 style="margin-top:0">Export</h2>
      <label class="check"><input type="checkbox" id="s-zus" ${s.export.zusammenfassen ? 'checked' : ''}> Standard: Fahrten gleicher Kunden pro Tag zusammenfassen</label>
      <label class="check"><input type="checkbox" id="s-ausleer" ${s.export.auslandLeerBehalten !== false ? 'checked' : ''}> Blatt „Ausland“ auch ohne Auslandsfahrten mitliefern</label>
      <p class="muted">Mehr als 12 Inlands- bzw. 18 Auslandsfahrten: zusätzliche Blätter „Inland (2)“ usw. im gleichen Layout.</p>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Kalender und Feiertage</h2>
      <label>Arbeitstage (für Schnellauswahl „Arbeitswoche“ und „Monat“)</label>
      <div class="chips">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((t, i) => { const wd = (i + 1) % 7; return `<label class="chip ${s.kalender.arbeitstage.includes(wd) ? 'on' : ''}"><input type="checkbox" data-wd="${wd}" ${s.kalender.arbeitstage.includes(wd) ? 'checked' : ''} hidden> ${t}</label>`; }).join('')}</div>
      <label class="check"><input type="checkbox" id="s-pfingst" ${s.kalender.pfingstmontag !== false ? 'checked' : ''}> Pfingstmontag als Feiertag (Südtirol)</label>
      <p class="muted">Italienische Feiertage sind hinterlegt (inkl. 4. Oktober ab 2026). Eigene Feiertage, z. B. Patronatsfest:</p>
      <table class="grid"><tr><th>Datum</th><th>Bezeichnung</th><th>jährl.</th><th></th></tr>
        ${s.kalender.eigene.map((e, i) => `<tr><td><input type="date" data-fe-d="${i}" value="${e.datum}"></td><td><input type="text" data-fe-n="${i}" value="${esc(e.name)}"></td>
          <td><input type="checkbox" data-fe-j="${i}" ${e.jaehrlich ? 'checked' : ''} style="width:24px;height:24px"></td><td><button class="iconbtn" data-fe-rm="${i}" aria-label="Entfernen">✕</button></td></tr>`).join('')}
      </table>
      <button class="btn small" id="s-fe-add">＋ Eigener Feiertag</button>
    </div>
    <div class="sticky-save"><button class="btn primary big" id="s-save">Stammdaten speichern</button></div>

    <div class="card" id="speicher">
      <h2 style="margin-top:0">Speicherort und Synchronisation (dieses Gerät)</h2>
      <label for="d-adapter">Speicher</label>
      <select id="d-adapter">
        <option value="github" ${dev.adapter === 'github' ? 'selected' : ''}>GitHub (privates Daten-Repo)</option>
        <option value="rest" ${dev.adapter === 'rest' ? 'selected' : ''}>Eigener Server (REST-API)</option>
        <option value="local" ${dev.adapter === 'local' ? 'selected' : ''}>Nur lokal (dieses Gerät)</option>
      </select>
      <div id="d-gh" ${dev.adapter === 'github' ? '' : 'hidden'}>
        <div class="row">
          <div><label for="d-owner">GitHub-Benutzer</label><input type="text" id="d-owner" value="${esc(dev.github.owner)}" autocapitalize="off"></div>
          <div><label for="d-repo">Daten-Repo</label><input type="text" id="d-repo" value="${esc(dev.github.repo)}" autocapitalize="off"></div>
        </div>
        <label for="d-branch">Branch</label><input type="text" id="d-branch" value="${esc(dev.github.branch)}" autocapitalize="off">
        <label for="d-token">Fine-grained Token ${dev.github.token ? '<span class="tag">gespeichert</span>' : ''}</label>
        <input type="password" id="d-token" placeholder="${dev.github.token ? '•••••••• (leer lassen = unverändert)' : 'github_pat_…'}" autocomplete="off">
      </div>
      <div id="d-rest" ${dev.adapter === 'rest' ? '' : 'hidden'}>
        <label for="d-url">API-Adresse</label><input type="text" id="d-url" value="${esc(dev.rest.baseUrl)}" placeholder="https://…/api.php">
        <label for="d-rtoken">API-Schlüssel ${dev.rest.token ? '<span class="tag">gespeichert</span>' : ''}</label>
        <input type="password" id="d-rtoken" autocomplete="off" placeholder="${dev.rest.token ? '•••••••• (leer lassen = unverändert)' : ''}">
      </div>
      <p class="muted">Token und Schlüssel werden nur auf diesem Gerät gespeichert, nie im Code oder Repo.</p>
      <div class="btnrow">
        <button class="btn primary" id="d-save">Speichern und verbinden</button>
        <button class="btn" id="d-test">Verbindung testen</button>
      </div>
      <div class="btnrow">
        <button class="btn" id="d-sync">Jetzt synchronisieren</button>
        <button class="btn danger" id="d-rmtoken">Token entfernen</button>
      </div>
      <p id="d-msg" class="muted"></p>
    </div>

    <div class="card" id="sperre">
      <h2 style="margin-top:0">App-Sperre (dieses Gerät)</h2>
      ${lockCfg?.enabled ? `
        <p class="ok">Aktiv: Daten und Token auf diesem Gerät sind verschlüsselt.</p>
        <label for="l-auto">Automatisch sperren nach</label>
        <select id="l-auto">${[[0, 'sofort beim Verlassen der App'], [5, '5 Minuten'], [15, '15 Minuten'], [60, '1 Stunde']].map(([v, t]) => `<option value="${v}" ${lockCfg.autoLockMin === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <label for="l-pw1">Neues Passwort</label><input type="password" id="l-pw1" autocomplete="new-password">
        <label for="l-pw2">Neues Passwort wiederholen</label><input type="password" id="l-pw2" autocomplete="new-password">
        <div class="btnrow"><button class="btn" id="l-change">Passwort ändern</button><button class="btn danger" id="l-off">Sperre ausschalten</button></div>
        ${lock.bioAvailable() ? `<div class="btnrow">${lockCfg.bio ? '<button class="btn" id="l-bio-off">Fingerabdruck entfernen</button>' : '<button class="btn" id="l-bio">Fingerabdruck / Windows Hello einrichten</button>'}</div>` : ''}
      ` : `
        <p class="muted">Schützt die App mit einem Passwort. Daten und Token auf diesem Gerät werden verschlüsselt. Auf jedem Gerät separat einrichten.</p>
        <label for="l-pw1">Passwort (mind. 6 Zeichen)</label><input type="password" id="l-pw1" autocomplete="new-password">
        <label for="l-pw2">Passwort wiederholen</label><input type="password" id="l-pw2" autocomplete="new-password">
        <div class="btnrow"><button class="btn primary" id="l-on">App-Sperre einschalten</button></div>`}
      <p id="l-msg" class="muted"></p>
    </div>

    <div class="card">
      <h2 style="margin-top:0">Datensicherung</h2>
      <div class="btnrow">
        <button class="btn" id="b-export">⬇ JSON-Export (alle Daten)</button>
        <label class="btn" style="margin:0">⬆ JSON-Import<input type="file" id="b-import" accept="application/json,.json" hidden></label>
      </div>
      <p class="muted">Der Import übernimmt die Dateien aus der Sicherung und synchronisiert sie anschließend.</p>
    </div>
    <p class="muted">KM-Abrechnung <span id="appver"></span> · Speicher: ${esc(store.name)} · <a href="#/info">Info</a></p>`;
  appVersion().then((v) => { const el = $view.querySelector('#appver'); if (el && v) el.textContent = v.replace('km-app-', ''); });

  const $ = (q) => $view.querySelector(q);
  const readList = (prefix, field) => [...$view.querySelectorAll(`[data-${prefix}-ab]`)].map((inp, i) => ({
    id: (prefix === 'aci' ? s.aciSaetze : s.pauschalen)[i]?.id || uid(), gueltigAb: inp.value,
    [field]: parseNum($view.querySelector(`[data-${prefix}-v="${i}"]`).value),
  })).filter((x) => x.gueltigAb);
  const collect = () => ({
    ...s,
    betrieb: $('#s-betrieb').value.trim(), verwalter: $('#s-verw').value.trim(),
    fahrzeug: { eigentum: $view.querySelector('input[name=s-eig]:checked').value, modell: $('#s-mod').value.trim(), kennzeichen: $('#s-kz').value.trim().toUpperCase() },
    aciSaetze: readList('aci', 'satz'), pauschalen: readList('pau', 'betrag'),
    export: { zusammenfassen: $('#s-zus').checked, auslandLeerBehalten: $('#s-ausleer').checked },
    kalender: {
      arbeitstage: [...$view.querySelectorAll('[data-wd]')].filter((c) => c.checked).map((c) => Number(c.dataset.wd)),
      pfingstmontag: $('#s-pfingst').checked,
      eigene: [...$view.querySelectorAll('[data-fe-d]')].map((inp, i) => ({
        id: s.kalender.eigene[i]?.id || uid(), datum: inp.value, name: $view.querySelector(`[data-fe-n="${i}"]`).value.trim(),
        jaehrlich: $view.querySelector(`[data-fe-j="${i}"]`).checked,
      })).filter((e) => e.datum),
    },
  });
  const addRow = async (key, field) => {
    const cur = collect();
    cur[key] = [...cur[key], { id: uid(), gueltigAb: `${currentYm()}-01`, [field]: field === 'betrag' ? 15.49 : 0 }];
    await store.saveSettings(cur); viewEinstellungen();
  };
  $('#s-aci-add').onclick = () => addRow('aciSaetze', 'satz');
  $view.querySelectorAll('[data-wd]').forEach((c) => { c.onchange = () => c.parentElement.classList.toggle('on', c.checked); });
  $('#s-fe-add').onclick = async () => {
    const cur = collect();
    cur.kalender.eigene.push({ id: uid(), datum: isoDate(), name: 'Patronatsfest', jaehrlich: true });
    await store.saveSettings(cur); viewEinstellungen();
  };
  $view.querySelectorAll('[data-fe-rm]').forEach((b) => {
    b.onclick = async () => { const cur = collect(); cur.kalender.eigene.splice(Number(b.dataset.feRm), 1); await store.saveSettings(cur); viewEinstellungen(); };
  });
  $('#s-pau-add').onclick = () => addRow('pauschalen', 'betrag');
  $view.querySelectorAll('[data-aci-rm],[data-pau-rm]').forEach((b) => {
    b.onclick = async () => {
      const cur = collect();
      const key = b.dataset.aciRm != null ? 'aciSaetze' : 'pauschalen';
      const i = Number(b.dataset.aciRm ?? b.dataset.pauRm);
      if (cur[key].length <= 1) { toast('Mindestens ein Eintrag wird benötigt'); return; }
      cur[key].splice(i, 1); await store.saveSettings(cur); viewEinstellungen();
    };
  });
  $('#s-save').onclick = async () => { await store.saveSettings(collect()); toast('Einstellungen gespeichert'); viewEinstellungen(); };

  // Speicherort
  $('#d-adapter').onchange = (e) => { $('#d-gh').hidden = e.target.value !== 'github'; $('#d-rest').hidden = e.target.value !== 'rest'; };
  const readDev = () => ({
    adapter: $('#d-adapter').value,
    github: { owner: $('#d-owner').value.trim(), repo: $('#d-repo').value.trim(), branch: $('#d-branch').value.trim() || 'main', token: $('#d-token').value.trim() || dev.github.token },
    rest: { baseUrl: $('#d-url').value.trim(), token: $('#d-rtoken').value.trim() || dev.rest.token },
  });
  const msg = (t, cls = 'muted') => { const m = $('#d-msg'); m.className = cls; m.textContent = t; };
  $('#d-test').onclick = async () => {
    msg('Teste Verbindung …');
    try {
      const r = await testConnection(readDev());
      if (r.privat === false) msg('Verbunden, ACHTUNG: Das Daten-Repo ist öffentlich! Bitte auf privat stellen.', 'err');
      else if (r.schreiben === false) msg('Verbunden, aber ohne Schreibrecht. Token-Recht „Contents: Read and write“ prüfen.', 'err');
      else msg('Verbindung erfolgreich.', 'ok');
    } catch (e) { msg(e.message, 'err'); }
  };
  $('#d-save').onclick = async () => {
    await saveDeviceConfig(readDev());
    await restartStorage();
    toast('Speicherort gespeichert');
    store.sync?.();
    viewEinstellungen();
  };
  $('#d-sync').onclick = async () => { msg('Synchronisiere …'); const st = await store.sync(); msg(st.message, st.state === 'fehler' ? 'err' : 'ok'); };
  $('#d-rmtoken').onclick = async () => {
    if (!(await confirmDialog('Token/Schlüssel von diesem Gerät entfernen? Lokale Daten bleiben erhalten, synchronisiert wird erst nach erneuter Eingabe.', 'Entfernen', true))) return;
    await removeTokens(); await restartStorage(); toast('Token entfernt'); viewEinstellungen();
  };

  // App-Sperre
  const lmsg = (t, cls = 'muted') => { const m = $('#l-msg'); m.className = cls; m.textContent = t; };
  const neuesPw = () => {
    const a = $('#l-pw1').value; const b = $('#l-pw2').value;
    if (a.length < 6) { lmsg('Passwort mindestens 6 Zeichen.', 'err'); return null; }
    if (a !== b) { lmsg('Passwörter stimmen nicht überein.', 'err'); return null; }
    return a;
  };
  $('#l-on')?.addEventListener('click', async () => {
    const pw = neuesPw(); if (!pw) return;
    lmsg('Verschlüssele …');
    await lock.enable(pw, rewriteAll);
    toast('App-Sperre eingeschaltet'); viewEinstellungen(); updateLockBtn();
  });
  $('#l-change')?.addEventListener('click', async () => {
    const pw = neuesPw(); if (!pw) return;
    await lock.changePassword(pw); toast('Passwort geändert'); viewEinstellungen();
  });
  $('#l-off')?.addEventListener('click', async () => {
    if (!(await confirmDialog('App-Sperre ausschalten? Daten auf diesem Gerät werden wieder unverschlüsselt gespeichert.', 'Ausschalten', true))) return;
    await lock.disable(rewriteAll); toast('App-Sperre ausgeschaltet'); viewEinstellungen(); updateLockBtn();
  });
  $('#l-auto')?.addEventListener('change', async (e) => { await lock.setAutoLock(Number(e.target.value)); toast('Gespeichert'); });
  $('#l-bio')?.addEventListener('click', async () => {
    try { await lock.enableBio(); toast('Fingerabdruck eingerichtet'); viewEinstellungen(); } catch (e) { lmsg(e.message, 'err'); }
  });
  $('#l-bio-off')?.addEventListener('click', async () => { await lock.disableBio(); toast('Fingerabdruck entfernt'); viewEinstellungen(); });

  // Datensicherung
  $('#b-export').onclick = async () => {
    const data = await store.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `KM-Abrechnung_Sicherung_${isoDate()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
  };
  $('#b-import').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!(await confirmDialog(`Sicherung vom ${data.exportiertAm ? deDate(data.exportiertAm.slice(0, 10)) : '?'} importieren? Bestehende Dateien mit gleichem Namen werden überschrieben.`, 'Importieren'))) return;
      await store.importAll(data); toast('Import abgeschlossen'); viewEinstellungen();
    } catch (err) { toast('Import fehlgeschlagen: ' + err.message, 5000); }
  };
}

function viewInfo() {
  const seq = routeSeq;
  if (!onRoute('info')) return;
  if (seq !== routeSeq) return; $view.innerHTML = `<h1>Info</h1><div class="card">
    <p><b>Installation Android:</b> In Chrome öffnen, Menü ⋮ &gt; „Zum Startbildschirm hinzufügen“ bzw. „App installieren“.</p>
    <p><b>Windows:</b> In Edge oder Chrome öffnen, in der Adressleiste auf das Installieren-Symbol klicken.</p>
    <p><b>Datenhaltung:</b> Alle Änderungen werden sofort lokal gespeichert und automatisch synchronisiert, sobald eine Verbindung besteht. Jede Speicherung auf GitHub ist ein Commit und damit wiederherstellbar.</p>
    <p class="muted">Excel-Export: ExcelJS (MIT-Lizenz).</p></div>`;
}

// ---------------------------------------------------------------- Router
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, query = ''] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  const params = Object.fromEntries(new URLSearchParams(query));
  return { parts, params };
}

async function route() {
  routeSeq++;
  const { parts, params } = parseHash();
  const [p0, p1, p2, p3] = parts;
  document.querySelectorAll('.bottomnav a').forEach((a) => a.classList.toggle('active',
    a.dataset.nav === (p0 === 'fahrt' ? 'erfassen' : p0 === 'kunde' ? 'kunden' : p0 === 'info' ? 'einstellungen' : (p0 || 'start'))));
  try {
    if (!p0) await viewStart();
    else if (p0 === 'erfassen') await viewErfassen({ datum: params.datum });
    else if (p0 === 'fahrt') await viewErfassen({ ym: p1, id: p2, kopie: p3 === 'kopie' });
    else if (p0 === 'monat') await viewMonat(p1 || currentYm());
    else if (p0 === 'kunden') await viewKunden();
    else if (p0 === 'kunde') await viewKunde(p1);
    else if (p0 === 'einstellungen') await viewEinstellungen();
    else if (p0 === 'info') viewInfo();
    else location.hash = '#/';
  } catch (e) {
    console.error(e);
    $view.innerHTML = `<div class="card err">Fehler: ${esc(e.message)}</div>`;
  }
  if (!['erfassen', 'fahrt'].includes(p0)) window.scrollTo(0, 0);
}

let unsubscribe = null;
async function restartStorage() {
  unsubscribe?.();
  store = await createStorage({ resolveConflict });
  unsubscribe = store.onStatus((st) => {
    renderSyncPill(st);
    // Neue Daten vom Server: aktuelle Ansicht neu zeichnen (außer während der Eingabe)
    const { parts } = parseHash();
    if (st.dataChanged && !['erfassen', 'fahrt', 'kunde', 'einstellungen'].includes(parts[0])) route();
  });
}

// ---------------------------------------------------------------- Automatische Updates
// Neue Version auf GitHub Pages: der Service Worker wird beim Start, beim Zurückkehren in die App
// und stündlich geprüft. Ist eine neue Version aktiv, lädt die App sich einmal neu.
function setupUpdates() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const hatteVersion = !!navigator.serviceWorker.controller;
  let neuGeladen = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hatteVersion || neuGeladen) return;
    neuGeladen = true;
    const eingabe = ['erfassen', 'fahrt', 'kunde', 'einstellungen'].includes(parseHash().parts[0]);
    if (eingabe) { toast('Neue App-Version geladen. Wird beim nächsten Öffnen aktiv.', 4000); return; }
    sessionStorage.setItem('km-updated', '1');
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 60 * 60 * 1000);
  }).catch((e) => console.warn('Service Worker:', e));
  if (sessionStorage.getItem('km-updated')) { sessionStorage.removeItem('km-updated'); setTimeout(() => toast('App wurde aktualisiert'), 500); }
}

async function appVersion() {
  const sw = navigator.serviceWorker?.controller;
  if (!sw) return '';
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(''), 1000);
    navigator.serviceWorker.addEventListener('message', (e) => { clearTimeout(t); resolve(e.data?.version || ''); }, { once: true });
    sw.postMessage('version');
  });
}

// ---------------------------------------------------------------- Sperrbildschirm
async function showLockScreen() {
  const cfg = await lock.getLockConfig();
  document.body.classList.add('gesperrt');
  return new Promise((resolve) => {
    const done = () => { document.body.classList.remove('gesperrt'); resolve(); };
    $view.innerHTML = `
      <div class="card" style="margin-top:12vh;text-align:center">
        <div style="font-size:3rem">🔒</div>
        <h1>KM-Abrechnung gesperrt</h1>
        <form id="u-form">
          <input type="password" id="u-pw" placeholder="Passwort" autocomplete="current-password" style="text-align:center">
          <button class="btn primary big" style="margin-top:12px" type="submit">Entsperren</button>
        </form>
        ${cfg.bio ? '<button class="btn big" id="u-bio" style="margin-top:10px">Mit Fingerabdruck entsperren</button>' : ''}
        <p id="u-msg" class="err"></p>
        <button class="btn small" id="u-forgot" style="margin-top:20px">Passwort vergessen?</button>
      </div>`;
    const msg = (t) => { $view.querySelector('#u-msg').textContent = t; };
    $view.querySelector('#u-form').onsubmit = async (e) => {
      e.preventDefault();
      msg('');
      if (await lock.unlockWithPassword($view.querySelector('#u-pw').value)) done();
      else { msg('Passwort falsch'); $view.querySelector('#u-pw').select(); }
    };
    const bio = async () => { try { if (await lock.unlockWithBio()) done(); } catch (e) { msg(e.name === 'NotAllowedError' ? '' : e.message); } };
    $view.querySelector('#u-bio')?.addEventListener('click', bio);
    $view.querySelector('#u-forgot').onclick = async () => {
      const ok = await confirmDialog('Passwort vergessen: Alle Daten und der Token auf DIESEM Gerät werden gelöscht. Was bereits synchronisiert ist, bleibt auf GitHub erhalten und wird nach erneuter Token-Eingabe wieder geladen. Nicht synchronisierte Änderungen gehen verloren. Fortfahren?', 'Gerät zurücksetzen', true);
      if (!ok) return;
      await lock.forget(); await wipeDevice();
      location.hash = '#/einstellungen'; location.reload();
    };
    if (cfg.bio) bio(); else $view.querySelector('#u-pw').focus();
  });
}

let hiddenAt = 0;
async function setupAutoLock() {
  document.addEventListener('visibilitychange', async () => {
    const cfg = await lock.getLockConfig();
    if (!cfg?.enabled) return;
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt >= (cfg.autoLockMin ?? 5) * 60000) { lock.lockNow(); location.reload(); }
  });
}
async function updateLockBtn() {
  document.getElementById('lockBtn').hidden = !(await lock.isEnabled());
}

async function main() {
  if (await lock.isEnabled()) await showLockScreen();
  setupAutoLock();
  updateLockBtn();
  document.getElementById('lockBtn').onclick = () => { lock.lockNow(); location.reload(); };
  await restartStorage();
  document.getElementById('syncPill').onclick = () => { store.sync(); toast(store.status.message || 'Synchronisiere …'); };
  window.addEventListener('hashchange', route);
  await route();
  store.sync();
  setupUpdates();
}

main();
