'use strict';

/**
 * A-0540 Anamnesebogen per Link (Variante B, Freigabe Markus 21.12.2026 W-0158).
 * -----------------------------------------------------------------------------
 * Erweiterter Bogen (ca. 4–5 Min.) für ALLE Termine mit Trainer (Probetraining, Trainingsplanung, Einführung, Beratung,
 * Personal Training, Check-up/InBody) – Interessenten UND Mitglieder. Link /b/<id> kommt aus der Termin-Bestätigung
 * (buchungsbestaetigung, Hook anamnese_hook.py → KV aw:k:<id>, kind 'anamnese').
 *
 * Abschnitte: 1 Ziele (+ Häufigkeit) · 2 Erfahrung (+ aktueller Sport) · 3 Gesundheit NUR mit Haken (Art. 9 DSGVO)
 *             · 4 Alltag (Arbeit, Schlaf, Stress, Ernährungstipps ja/nein) · 5 Abschluss.
 * Ampel (feste Regeln, keine Diagnose): rot / gelb / gruen / grau – siehe ampel().
 *
 * Ablage (gleicher Speicher wie Zentrale + Teambereich):
 *   an:bogen:<s>   Ergebnis VERSCHLÜSSELT (AES-256-GCM, Muster berichtSpeicher A-0474), Ablauf = Löschfrist
 *   an:liste       Tagesliste (verschlüsselt, ohne Antworten): { s, t, termin, art, ampel, kurz, at, loeschAm, mitglied }
 *   an:t:<t>       Trainer-Link-Token → s (nur mit Team-Anmeldung nutzbar), Ablauf = Löschfrist
 *   an:zugriff:<s> Zugriffsprotokoll (wer, wann, was) – für Auskunftsanfragen, 400 Tage
 *   s = 'c' + Magicline-Kunden-Id (nie Name/Nummer im Schlüssel)
 * Löschfrist: Interessent = Termin + 90 Tage · Mitglied = 15 Monate ab Ausfüllen (Löschlauf löscht früher:
 *   3 Monate nach Vertragsende) · Widerruf/„Angaben löschen“ = sofort (auch MyWellness-Vermerke + Magicline-Feld).
 * MyWellness (Entscheidung Markus 21.12.): Beschwerden mit Körperstelle + Vermerk „Laut Anamnesebogen vom … <Ampel> – Details: <Trainer-Link>“ –
 *   Herz/Medikamente/Schwangerschaft NIE. Magicline-Zusatzfeld nur optional (lib/anamneseMagicline, Schalter AUS, nur falls Notiz-Recht/Feld kommt).
 *
 * Schalter: ANAMNESE=1 (Standard AUS → alles antwortet „aus“), ANAMNESE_MW=1 (MyWellness, zusätzlich MW_BESCHWERDE_URL).
 * Schlüssel: ANAMNESE_KEY, sonst abgeleitet aus MAGICLINE_WEBHOOK_KEY + Speicher-Token (wie A-0474). Ohne Schlüssel: nichts speichern.
 * Wirft nie nach außen. Kein Gesundheitsinhalt im Log.
 */

const crypto = require('node:crypto');
const KV = require('./finn/kv');
const P = require('./waPtVorab');

const VERSION = 'anamnese-a0540-v1';
const TAG = 86400000;
const FRIST_INTERESSENT_TAGE = 90;
const FRIST_MITGLIED_TAGE = 456;           // 15 Monate
const NACH_VERTRAGSENDE_TAGE = 90;
const ZUGRIFF_TTL = 400 * 86400;
const LISTE_MAX = 600;
const K = {
  bogen: (s) => 'an:bogen:' + s,
  liste: 'an:liste',
  token: (t) => 'an:t:' + t,
  zugriff: (s) => 'an:zugriff:' + s,
  link: (id) => 'aw:k:' + id,
};

function on() { return process.env.ANAMNESE === '1'; }
function mwOn() { return on() && process.env.ANAMNESE_MW === '1' && !!process.env.MW_BESCHWERDE_URL; }
function log(o) { try { console.log('[anamnese] ' + JSON.stringify(o)); } catch (e) {} }

// ── Auswahlwerte (Wert → Anzeige) ──
const ZIELE = { fitter: 'Fitter/ausdauernder', kraft: 'Kraft/Muskeln', abnehmen: 'Abnehmen', ruecken: 'Rücken/Haltung', beweglich: 'Beweglichkeit',
  gesund: 'Gesund bleiben/älter werden', stress: 'Stress abbauen', reha: 'Nach Verletzung/Reha wieder rein' };
const HAEUFIG = { '1': '1× pro Woche', '2': '2× pro Woche', '3': '3× pro Woche', mehr: 'öfter als 3× pro Woche' };
const ERFAHRUNG = { neu: 'neu dabei', frueher: 'früher mal trainiert', regel: 'trainiert regelmäßig' };
const ARBEIT = { sitzend: 'sitzend', stehend: 'stehend', koerperlich: 'körperlich' };
const DREI = { schlaf: { gut: 'gut', geht: 'geht so', schlecht: 'schlecht' }, stress: { wenig: 'wenig', mittel: 'mittel', viel: 'viel' } };
const BESCHW = P.BESCHW.map((b) => b[1]);   // gleiche Körperstellen wie A-0478 (MyWellness-Zuordnung)
const JN = { ja: 1, nein: 1 };
const SCHWANGER = { ja: 1, nein: 1, keine_angabe: 1 };

const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const jn = (v) => (JN[v] ? v : '');

/** Eingabe der Seite → bereinigter Bogen (nur erlaubte Werte, Texte gekürzt). Ohne Haken: KEINE Gesundheitsfelder. */
function bereinigen(e) {
  e = e && typeof e === 'object' ? e : {};
  const b = { v: VERSION };
  b.ziele = (Array.isArray(e.ziele) ? e.ziele : []).map(String).filter((x, i, a) => ZIELE[x] && a.indexOf(x) === i);
  b.zielFrei = clip(e.zielFrei, 200);
  b.haeufigkeit = HAEUFIG[e.haeufigkeit] ? String(e.haeufigkeit) : '';
  b.erfahrung = ERFAHRUNG[e.erfahrung] ? e.erfahrung : '';
  b.sportAktuell = clip(e.sportAktuell, 120);
  b.einwilligung = e.einwilligung === 'ja' ? 'ja' : 'nein';
  if (b.einwilligung === 'ja') {
    const g = e.gesundheit && typeof e.gesundheit === 'object' ? e.gesundheit : {};
    const o = { keine: g.keine === true, beschwerden: [] };
    if (!o.keine) {
      for (const x of (Array.isArray(g.beschwerden) ? g.beschwerden : [])) {
        const d = BESCHW.find((m) => m.k === (x && x.k)); if (!d || o.beschwerden.some((y) => y.k === d.k)) continue;
        const it = { k: d.k, name: d.name };
        if (d.seite) it.seite = ['l', 'r', 'b'].indexOf(x.seite) >= 0 ? x.seite : '?';
        o.beschwerden.push(it);
      }
    }
    o.beschreibung = clip(g.beschreibung, 300);
    o.op12 = jn(g.op12); o.opText = o.op12 === 'ja' ? clip(g.opText, 160) : '';
    o.gelenkersatz = jn(g.gelenkersatz);
    o.herz = jn(g.herz);
    o.belastung = jn(g.belastung);            // Brustschmerz/Schwindel/Ohnmacht bei Belastung
    o.chronisch = jn(g.chronisch); o.chronischText = o.chronisch === 'ja' ? clip(g.chronischText, 160) : '';
    o.medis = jn(g.medis); o.medisText = o.medis === 'ja' ? clip(g.medisText, 160) : '';
    o.schwanger = SCHWANGER[g.schwanger] ? g.schwanger : '';
    o.arztAbgeraten = jn(g.arztAbgeraten);
    b.gesundheit = o;
  }
  const a = e.alltag && typeof e.alltag === 'object' ? e.alltag : {};
  b.alltag = { arbeit: ARBEIT[a.arbeit] ? a.arbeit : '', schlaf: DREI.schlaf[a.schlaf] ? a.schlaf : '', stress: DREI.stress[a.stress] ? a.stress : '', ernaehrungTipps: jn(a.ernaehrungTipps) };
  return b;
}

function leer(b) {
  const al = b.alltag || {};
  return !b.ziele.length && !b.zielFrei && !b.haeufigkeit && !b.erfahrung && !b.sportAktuell && b.einwilligung !== 'ja' && !al.arbeit && !al.schlaf && !al.stress && !al.ernaehrungTipps;
}

/** Ampel nach festen Regeln (keine Diagnose). → { farbe: 'rot'|'gelb'|'gruen'|'grau', gruende: [] } */
function ampel(b) {
  if (!b || b.einwilligung !== 'ja' || !b.gesundheit) return { farbe: 'grau', gruende: [b ? 'Gesundheit nicht angegeben' : 'nicht ausgefüllt'] };
  const g = b.gesundheit, rot = [], gelb = [];
  if (g.herz === 'ja') rot.push('Herz-Kreislauf');
  if (g.belastung === 'ja') rot.push('Beschwerden bei Belastung');
  if (g.schwanger === 'ja') rot.push('Schwangerschaft/kurz nach Geburt');
  if (g.op12 === 'ja') rot.push('OP/Verletzung < 12 Monate');
  if (g.arztAbgeraten === 'ja') rot.push('Arzt hat abgeraten');
  const frei = [g.beschreibung, g.opText, g.chronischText, g.medisText].filter(Boolean).join(' ');
  if (P.WARN_RE.test(frei)) rot.push('Hinweis in eigenen Worten');
  if (!g.keine && g.beschwerden.length) gelb.push('Beschwerden');
  if (g.medis === 'ja') gelb.push('Medikamente');
  if (g.chronisch === 'ja') gelb.push('chronische Erkrankung');
  if (g.gelenkersatz === 'ja') gelb.push('künstliches Gelenk');
  if (rot.length) return { farbe: 'rot', gruende: rot.concat(gelb) };
  if (gelb.length) return { farbe: 'gelb', gruende: gelb };
  return { farbe: 'gruen', gruende: [] };
}
const AMPEL_ZEICHEN = { rot: '🔴', gelb: '🟡', gruen: '🟢', grau: '⚪' };

function beschwName(x) { return x.name + (x.seite === 'l' ? ' links' : x.seite === 'r' ? ' rechts' : x.seite === 'b' ? ' beidseitig' : ''); }
function datumKurz(ms) { try { return new Date(Number(ms)).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' }); } catch (e) { return ''; } }
function datumLang(ms) { try { return new Date(Number(ms)).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }); } catch (e) { return ''; } }

/** 1-Zeilen-Kurzvermerk für die Trainer-Liste (nur im Teambereich, nie Magicline/MyWellness). */
function kurzvermerk(b) {
  const a = ampel(b);
  if (a.farbe === 'grau') return AMPEL_ZEICHEN.grau + ' ' + (b && b.einwilligung === 'nein' ? 'Gesundheit nicht angegeben – vor Ort fragen' : 'kein Bogen');
  if (a.farbe === 'gruen') return AMPEL_ZEICHEN.gruen + ' keine Gesundheits-Hinweise';
  const g = b.gesundheit, teile = [];
  if (!g.keine && g.beschwerden.length) teile.push(g.beschwerden.map(beschwName).join(', '));
  a.gruende.filter((x) => x !== 'Beschwerden').forEach((x) => teile.push(x));
  return (AMPEL_ZEICHEN[a.farbe] + ' ' + teile.join(', ') + (a.farbe === 'rot' ? ' – vor dem Training ansprechen' : ' – vorher lesen')).slice(0, 200);
}

/** Alle Antworten als Zeilen für Trainer-Seite/Ausdruck. */
function trainerZeilen(b) {
  const z = [];
  const al = b.alltag || {};
  z.push(['Ziele', b.ziele.map((x) => ZIELE[x]).concat(b.zielFrei ? ['„' + b.zielFrei + '“'] : []).join(', ') || '–']);
  z.push(['Wie oft trainieren', HAEUFIG[b.haeufigkeit] || '–']);
  z.push(['Erfahrung', ERFAHRUNG[b.erfahrung] || '–']);
  z.push(['Sport aktuell', b.sportAktuell || '–']);
  if (b.einwilligung !== 'ja') z.push(['Gesundheit', 'keine Einwilligung – bitte vor Ort fragen']);
  else {
    const g = b.gesundheit; const t = (v) => ({ ja: 'JA', nein: 'nein', keine_angabe: 'keine Angabe' }[v] || '–');
    z.push(['Beschwerden/alte Verletzungen', g.keine ? 'keine' : (g.beschwerden.map(beschwName).join(', ') || '–') + (g.beschreibung ? ' – „' + g.beschreibung + '“' : '')]);
    z.push(['OP/Verletzung letzte 12 Monate', t(g.op12) + (g.opText ? ' – „' + g.opText + '“' : '')]);
    z.push(['Künstliches Gelenk', t(g.gelenkersatz)]);
    z.push(['Herz-Kreislauf', t(g.herz)]);
    z.push(['Brustschmerz/Schwindel/Ohnmacht bei Belastung', t(g.belastung)]);
    z.push(['Diabetes/Asthma/chronisch', t(g.chronisch) + (g.chronischText ? ' – „' + g.chronischText + '“' : '')]);
    z.push(['Medikamente (fürs Training wichtig)', t(g.medis) + (g.medisText ? ' – „' + g.medisText + '“' : '')]);
    z.push(['Schwanger/kurz nach Geburt', t(g.schwanger)]);
    z.push(['Arzt hat von Sport abgeraten', t(g.arztAbgeraten)]);
  }
  z.push(['Arbeit', ARBEIT[al.arbeit] || '–']);
  z.push(['Schlaf', DREI.schlaf[al.schlaf] || '–']);
  z.push(['Stress', DREI.stress[al.stress] || '–']);
  z.push(['Ernährungstipps gewünscht', { ja: 'ja', nein: 'nein' }[al.ernaehrungTipps] || '–']);
  return z;
}

/** Zusammenfassung für den Kunden (ohne Ampel-Wort, ohne Diagnose). */
function kundenText(b) {
  const z = ['Das hat dein Trainer jetzt vorliegen:'];
  z.push('• Ziele: ' + (b.ziele.map((x) => ZIELE[x]).concat(b.zielFrei ? [b.zielFrei] : []).join(', ') || '–'));
  z.push('• Erfahrung: ' + (ERFAHRUNG[b.erfahrung] || '–'));
  if (b.einwilligung === 'ja') {
    const g = b.gesundheit;
    z.push('• Beschwerden: ' + (g.keine ? 'keine' : (g.beschwerden.map(beschwName).join(', ') || '–')));
    const s = [];
    if (g.herz === 'ja') s.push('Herz-Kreislauf');
    if (g.medis === 'ja') s.push('Medikamente');
    if (g.chronisch === 'ja') s.push('chronische Erkrankung');
    if (g.op12 === 'ja') s.push('OP/Verletzung');
    if (g.schwanger === 'ja') s.push('Schwangerschaft');
    if (s.length) z.push('• Außerdem: ' + s.join(', '));
  } else z.push('• Gesundheit: nicht angegeben – dein Trainer fragt vor Ort');
  return z.join('\n');
}
const TXT = {
  keineDiagnose: 'Das ist keine ärztliche Untersuchung und keine Diagnose.',
  rot: 'Bitte klär das vor dem Training kurz mit deinem Arzt – dein Trainer weiß Bescheid und nimmt Rücksicht.',
};

// ── Verschlüsselung (Muster lib/berichtSpeicher, eigener Zweck-Salz) ──
function schluessel() {
  const roh = process.env.ANAMNESE_KEY || [process.env.MAGICLINE_WEBHOOK_KEY, process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN].filter(Boolean).join('|');
  if (!roh || roh.length < 16) return null;
  return crypto.createHash('sha256').update('fitinn-anamnese-a0540|' + roh).digest();
}
function verschluesseln(obj, k) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const d = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return 'a1.' + iv.toString('base64') + '.' + c.getAuthTag().toString('base64') + '.' + d.toString('base64');
}
function entschluesseln(s, k) {
  try {
    const t = String(s || '').split('.');
    if (t.length !== 4 || t[0] !== 'a1') return null;
    const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(t[1], 'base64'));
    d.setAuthTag(Buffer.from(t[2], 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(t[3], 'base64')), d.final()]).toString('utf8'));
  } catch (e) { return null; }
}
async function setEnc(key, obj, ttlSec) { const k = schluessel(); if (!k) throw new Error('kein_schluessel'); await KV.set(key, verschluesseln(obj, k), Math.max(60, Math.floor(ttlSec))); }
async function getEnc(key) { const k = schluessel(); if (!k) return null; const v = await KV.get(key).catch(() => null); return v ? entschluesseln(v, k) : null; }

// ── Löschfrist ──
/** → Zeitpunkt (ms), an dem der Bogen spätestens gelöscht wird. */
function loeschAm(rec, jetzt) {
  jetzt = jetzt || Date.now();
  if (rec && rec.mitglied) return jetzt + FRIST_MITGLIED_TAGE * TAG;
  const termin = Number(rec && rec.termin) || jetzt;
  return Math.max(termin, jetzt) + FRIST_INTERESSENT_TAGE * TAG;
}
/**
 * Muss ein Mitglieder-Bogen vorzeitig weg? status = { status:'MEMBER'|'FORMER_MEMBER'|'PROSPECT'|…, vertragsEnde?: ms } aus Magicline.
 * Regel: solange Mitglied → bleibt; sonst 3 Monate nach Vertragsende (ohne Datum: ab Feststellung) weg.
 */
function vorzeitigLoeschen(eintrag, status, jetzt) {
  jetzt = jetzt || Date.now();
  if (!eintrag || !eintrag.mitglied || !status) return false;
  if (status.status === 'MEMBER') return false;
  const ende = Number(status.vertragsEnde) || Number(eintrag.nichtMitgliedSeit) || 0;
  return !!ende && ende + NACH_VERTRAGSENDE_TAGE * TAG < jetzt;
}

// ── Link-Gültigkeit ──
const ID_RE = /^[a-zA-Z0-9]{12}$/;
/** Link-Eintrag aw:k:<id> → { s, rec } | { grund }. Gültig bis Termin + 2 Tage (rec.bis), nur kind 'anamnese'. */
async function zuordnen(id, jetzt) {
  if (!ID_RE.test(String(id || ''))) return { grund: 'unbekannt' };
  const rec = await KV.getJSON(K.link(id)).catch(() => null);
  return pruefeLink(rec, jetzt);
}
function pruefeLink(rec, jetzt) {
  jetzt = jetzt || Date.now();
  if (!rec || rec.kind !== 'anamnese') return { grund: 'unbekannt' };
  const bis = Number(rec.bis) || (Number(rec.termin) ? Number(rec.termin) + 2 * TAG : 0);
  if (!bis || bis < jetzt) return { grund: 'abgelaufen' };
  const cid = String(rec.cid || '').replace(/[^0-9]/g, '');
  if (!cid) return { grund: 'unbekannt' };
  return { s: 'c' + cid, rec: rec };
}

// ── Liste + Token + Protokoll ──
async function listeLesen() { const l = await getEnc(K.liste); return Array.isArray(l) ? l : []; }
async function listeSchreiben(l) { await setEnc(K.liste, l.slice(-LISTE_MAX), FRIST_MITGLIED_TAGE * 86400); }
async function listeSetzen(eintrag) { const l = (await listeLesen()).filter((x) => x && x.s !== eintrag.s); l.push(eintrag); await listeSchreiben(l); }
async function listeEntfernen(s) { const l = await listeLesen(); const n = l.filter((x) => x && x.s !== s); if (n.length !== l.length) await listeSchreiben(n); }
function neuesToken() { return crypto.randomBytes(24).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 16).padEnd(16, 'x'); }
async function protokoll(s, wer, was) {
  try { await KV.lpush(K.zugriff(s), JSON.stringify({ wer: clip(wer, 60), was: clip(was, 40), at: Date.now() }), 200, ZUGRIFF_TTL); } catch (e) {}
}
async function zugriffe(s) { try { return ((await KV.lrange(K.zugriff(s), 0, 199)) || []).map((x) => { try { return typeof x === 'string' ? JSON.parse(x) : x; } catch (e) { return null; } }).filter(Boolean); } catch (e) { return []; } }

/** Trainer-Link (Teambereich, öffnet nur nach Team-Anmeldung). */
function trainerUrl(t) { return String(process.env.ANAMNESE_TEAM_URL || 'https://mitglieder.fit-inn-trier.de/team-anamnese.html').replace(/\/$/, '') + '?b=' + encodeURIComponent(t); }

// ── MyWellness (nur Beschwerden + Vermerk; Dienst A-0454/A-0502) ──
// Markus 21.12. 08:15: Ampel + Trainer-Link ins MyWellness-Profil (statt Magicline-Zusatzfeld). Der vorhandene Dienst kann nur
// Beschwerden mit Vermerk schreiben → Ampel + Link stehen im Vermerk jeder Beschwerde (nie Krankheiten, nie Herz/Medikamente).
function mwEintraege(b, at, url) {
  if (!b || b.einwilligung !== 'ja' || !b.gesundheit || b.gesundheit.keine) return [];
  const farbe = ampel(b).farbe;
  const vermerk = ('Laut Anamnesebogen vom ' + datumLang(at || Date.now()) + ' ' + AMPEL_ZEICHEN[farbe] + ' – Details' + (url ? ': ' + url : ' im Fit-Inn-Teambereich') + '. Keine ärztliche Angabe.').slice(0, 1000);
  const out = [];
  for (const x of b.gesundheit.beschwerden) {
    const m = BESCHW.find((d) => d.k === x.k); if (!m || !m.art) continue;
    if (m.stelle) out.push({ art: m.art, stelle: m.stelle, vermerk });
    else if (m.seite) {
      if (x.seite === 'l' || x.seite === 'b') out.push({ art: m.art, stelle: m.seite.l, vermerk });
      if (x.seite === 'r' || x.seite === 'b') out.push({ art: m.art, stelle: m.seite.r, vermerk });
    }
  }
  return out;
}
async function mwRufen(pers, body, fetchFn) {
  const f = fetchFn || fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => { try { ctl.abort(); } catch (x) {} }, Number(process.env.MW_BESCHWERDE_TIMEOUT_MS) || 110000);
  try {
    const res = await f(process.env.MW_BESCHWERDE_URL, { method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + String(process.env.MW_BESCHWERDE_TOKEN || '') },
      body: JSON.stringify(Object.assign({ ml: String(pers.ml), vorname: pers.vorname, nachname: pers.nachname }, body)) });
    let j = null; try { j = await res.json(); } catch (x) {}
    return j && j.ok === true ? { ok: true } : { ok: false, error: j && j.error ? String(j.error).slice(0, 30) : 'http_' + (res && res.status) };
  } catch (x) { return { ok: false, error: x && x.name === 'AbortError' ? 'timeout' : 'unreachable' }; } finally { clearTimeout(timer); }
}
async function mwSchreiben(b, pers, at, fetchFn, url) {
  if (!mwOn() || !pers || !pers.ml || !pers.vorname || !pers.nachname) return [];
  const out = [];
  for (const e of mwEintraege(b, at, url)) { const r = await mwRufen(pers, { aktion: 'setzen', art: e.art, stelle: e.stelle, vermerk: e.vermerk }, fetchFn); out.push({ art: e.art, stelle: e.stelle, ok: r.ok, error: r.error }); }
  log({ ev: 'mw', n: out.length, ok: out.filter((x) => x.ok).length });
  return out;
}
async function mwEntfernen(mw, pers, fetchFn) {
  if (!process.env.MW_BESCHWERDE_URL || !Array.isArray(mw) || !pers || !pers.ml) return 0;
  let n = 0;
  for (const e of mw.filter((x) => x.ok)) { const r = await mwRufen(pers, { aktion: 'entfernen', art: e.art, stelle: e.stelle }, fetchFn); if (r.ok) n++; }
  return n;
}

// ── Kunde: laden / speichern / zeigen / löschen (über /intern/anamnese, signiert von lena-webchat) ──
function personAus(rec) { return { ml: String(rec.cid || ''), vorname: String(rec.vorname || '').slice(0, 60), nachname: String(rec.nachname || '').slice(0, 60) }; }
const ART_SICHER = /^(einf[üu]hrungstraining|einweisung|trainingsplanung|probetraining|personal ?training|beratung|check-?up|inbody.*)$/i;

async function laden(z) {
  const alt = await getEnc(K.bogen(z.s));
  const r = z.rec;
  return { ok: true, vorname: String(r.vorname || '').slice(0, 40), art: ART_SICHER.test(String(r.art || '').trim()) ? String(r.art).trim() : 'Termin',
    termin: Number(r.termin) || null, mitglied: !!r.mitglied, hat: !!alt, at: alt ? alt.at : null, bisher: alt ? alt.bogen : null };
}

/**
 * Speichern: Einwilligung nachweisen, verschlüsselt ablegen, Liste + Token, Magicline-Feld, MyWellness, Team-Meldung bei Rot.
 * ctx: { fetchFn, magicline (Ersatz für Tests), inbox (Ersatz), warte (Hintergrundteile abwarten), jetzt }
 */
async function speichern(z, eingabe, ctx) {
  ctx = ctx || {};
  if (!on()) return { ok: false, grund: 'aus' };
  if (!schluessel()) return { ok: false, grund: 'fehler' };
  const jetzt = ctx.jetzt || Date.now();
  const b = bereinigen(eingabe);
  if (leer(b)) return { ok: false, grund: 'leer' };
  const rec = z.rec, s = z.s, pers = personAus(rec);
  const alt = await getEnc(K.bogen(s));
  if (alt && Array.isArray(alt.mw)) await mwEntfernen(alt.mw, pers, ctx.fetchFn);   // Neuaufnahme ersetzt, nie doppelt
  const a = ampel(b);
  const frist = loeschAm(rec, jetzt);
  const token = (alt && alt.token) || neuesToken();
  const eintrag = { v: VERSION, s, at: jetzt, bogen: b, ampel: a.farbe, gruende: a.gruende, termin: Number(rec.termin) || null, art: String(rec.art || ''), mitglied: !!rec.mitglied,
    person: pers, token, loeschAm: frist, quelle: 'link' };
  const ttl = (frist - jetzt) / 1000;
  await setEnc(K.bogen(s), eintrag, ttl);
  await KV.set(K.token(token), s, ttl).catch(() => {});
  await listeSetzen({ s, t: token, termin: eintrag.termin, art: eintrag.art, ampel: a.farbe, kurz: kurzvermerk(b), vorname: pers.vorname, nachname: pers.nachname, at: jetzt, loeschAm: frist, mitglied: eintrag.mitglied });
  try { await require('./privacy').recordConsent(s, 'anamnese_link', b.einwilligung === 'ja', { version: VERSION, source: 'link-anamnesebogen' }); } catch (e) {}
  await protokoll(s, 'Kunde', alt ? 'geaendert' : 'ausgefuellt');
  // Hintergrund: Magicline-Feld (nur Ampel + Datum + Link) und MyWellness (nur Beschwerden + Vermerk), Team-Meldung bei Rot
  const jobs = [];
  const ML = ctx.magicline || require('./anamneseMagicline');
  if (ML.on()) jobs.push(ML.setzen(rec.cid, ML.wert(a.farbe, jetzt, trainerUrl(token)), ctx.fetchFn).then((r) => { eintrag.ml = { ok: !!(r && r.ok), at: jetzt }; }).catch(() => {}));
  if (mwOn() && b.einwilligung === 'ja' && mwEintraege(b, jetzt).length) jobs.push(mwSchreiben(b, pers, jetzt, ctx.fetchFn, trainerUrl(token)).then((r) => { eintrag.mw = r; }));
  if (a.farbe === 'rot') jobs.push(teamMeldung(pers, eintrag, ctx).catch(() => {}));
  const alle = Promise.all(jobs).then(() => (jobs.length ? setEnc(K.bogen(s), eintrag, ttl) : null)).catch(() => {});
  if (ctx.warte) await alle;
  log({ ev: 'gespeichert', ampel: a.farbe, neu: !alt, mitglied: eintrag.mitglied });
  return { ok: true, text: kundenText(b), rot: a.farbe === 'rot', hinweis: a.farbe === 'rot' ? TXT.rot : '', keineDiagnose: TXT.keineDiagnose, erneut: !!alt };
}

/** Team-Meldung bei Rot (Posteingang, wie A-0478) – ohne Gesundheitsinhalt in der Meldung selbst. */
async function teamMeldung(pers, eintrag, ctx) {
  const Inbox = ctx.inbox || require('./inbox');
  const memberId = 'c' + pers.ml;
  const l = await Inbox.list(memberId).catch(() => []);
  let v = (l || []).find((x) => x.status !== 'abgeschlossen');
  if (!v) v = await Inbox.addVorgang(memberId, { type: 'allgemein', channel: 'portal', subject: 'Anamnesebogen · ' + (pers.vorname || 'Kunde'), systemText: 'Anamnesebogen über den persönlichen Link.', notifyTeam: false });
  if (!v) return;
  await Inbox.addNote(memberId, v.id, { author: 'Lena', text: 'Anamnesebogen (' + (eintrag.art || 'Termin') + (eintrag.termin ? ', ' + datumKurz(eintrag.termin) : '') + '): 🔴 bitte vor dem Termin im Teambereich lesen: ' + trainerUrl(eintrag.token) });
  await Inbox.alertTeam(memberId, v.id, { code: 'mensch', notiz: 'Anamnesebogen: Gesundheits-Hinweis – bitte vor dem Termin lesen' });
}

async function zeigen(z) { const e = await getEnc(K.bogen(z.s)); return e ? { ok: true, hat: true, text: kundenText(e.bogen) } : { ok: true, hat: false }; }

/** Widerruf / „Angaben löschen“: Bogen, Token, Liste, MyWellness-Vermerke, Magicline-Feld – sofort. */
async function loeschen(s, ctx, wer) {
  ctx = ctx || {};
  const e = await getEnc(K.bogen(s));
  let mw = 0, ml = false;
  if (e) {
    mw = await mwEntfernen(e.mw, e.person, ctx.fetchFn);
    const ML = ctx.magicline || require('./anamneseMagicline');
    if (ML.on() && e.person && e.person.ml) { const r = await ML.setzen(e.person.ml, '', ctx.fetchFn).catch(() => null); ml = !!(r && r.ok); }
    if (e.token) await KV.del(K.token(e.token)).catch(() => {});
  }
  await KV.del(K.bogen(s)).catch(() => {});
  await listeEntfernen(s);
  try { await require('./privacy').recordConsent(s, 'anamnese_link', false, { version: VERSION, source: 'link-anamnesebogen-loeschen' }); } catch (x) {}
  await protokoll(s, wer || 'Kunde', 'geloescht');
  log({ ev: 'geloescht', hatte: !!e, mw, ml });
  return { ok: true, geloescht: !!e, mw, ml };
}

// ── Trainer (Teambereich api/team/anamnese, nur mit Team-Anmeldung) ──
/** Tagesliste: Termine im Zeitraum mit Ampel + Kurzvermerk + Token (ohne Antworten). */
async function tagesliste(von, bis) {
  const l = await listeLesen();
  return l.filter((x) => x && x.termin && x.termin >= von && x.termin <= bis).sort((a, b) => a.termin - b.termin)
    .map((x) => ({ t: x.t, termin: x.termin, art: x.art, ampel: x.ampel, kurz: x.kurz, name: [x.vorname, x.nachname].filter(Boolean).join(' '), mitglied: !!x.mitglied }));
}
/** Bogen per Trainer-Token, mit Zugriffsprotokoll. → { ok, … } | { ok:false, grund } */
async function trainerBogen(t, wer) {
  if (!/^[a-zA-Z0-9]{16}$/.test(String(t || ''))) return { ok: false, grund: 'unbekannt' };
  const s = await KV.get(K.token(t)).catch(() => null);
  if (!s) return { ok: false, grund: 'unbekannt' };
  const e = await getEnc(K.bogen(String(s)));
  if (!e) return { ok: false, grund: 'unbekannt' };
  await protokoll(e.s, wer, 'geoeffnet');
  return { ok: true, name: [e.person.vorname, e.person.nachname].filter(Boolean).join(' '), art: e.art, termin: e.termin, at: e.at, ampel: e.ampel, gruende: e.gruende,
    kurz: kurzvermerk(e.bogen), zeilen: trainerZeilen(e.bogen), loeschAm: e.loeschAm, mitglied: e.mitglied,
    mw: Array.isArray(e.mw) ? { ok: e.mw.filter((x) => x.ok).length, n: e.mw.length } : null, ml: e.ml || null };
}

/** Löschlauf (täglich): abgelaufene + ehemalige Mitglieder (3 Monate nach Vertragsende) löschen. statusFn(cid) → { status, vertragsEnde } */
async function aufraeumen(statusFn, jetzt) {
  jetzt = jetzt || Date.now();
  const l = await listeLesen();
  let geloescht = 0, abgelaufen = 0;
  const behalten = [];
  for (const x of l) {
    if (!x) continue;
    if (x.loeschAm && x.loeschAm < jetzt) { await loeschen(x.s, {}, 'Löschlauf'); abgelaufen++; continue; }
    if (x.mitglied && statusFn) {
      const st = await Promise.resolve(statusFn(x.s.slice(1))).catch(() => null);
      if (st && st.status !== 'MEMBER' && !x.nichtMitgliedSeit) x.nichtMitgliedSeit = Number(st.vertragsEnde) || jetzt;
      if (st && st.status === 'MEMBER') delete x.nichtMitgliedSeit;
      if (vorzeitigLoeschen(x, st, jetzt)) { await loeschen(x.s, {}, 'Löschlauf'); geloescht++; continue; }
    }
    behalten.push(x);
  }
  await listeSchreiben(behalten);
  log({ ev: 'aufraeumen', geloescht, abgelaufen, rest: behalten.length });
  return { geloescht, abgelaufen, rest: behalten.length };
}

module.exports = {
  on, mwOn, VERSION, K, TAG, ZIELE, HAEUFIG, ERFAHRUNG, ARBEIT, DREI, TXT, AMPEL_ZEICHEN, FRIST_INTERESSENT_TAGE, FRIST_MITGLIED_TAGE,
  bereinigen, leer, ampel, kurzvermerk, trainerZeilen, kundenText, mwEintraege, loeschAm, vorzeitigLoeschen, pruefeLink, zuordnen,
  laden, speichern, zeigen, loeschen, tagesliste, trainerBogen, aufraeumen, zugriffe, trainerUrl,
  _intern: { schluessel, verschluesseln, entschluesseln, getEnc, setEnc, listeLesen },
};
