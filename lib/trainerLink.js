'use strict';
/**
 * A-0657 Trainer-Magic-Link: Ein Trainer schreibt Lena auf WhatsApp und bekommt den Fragebogen (Anamnese) GENAU des Termins,
 * den er meint, als persönlichen Kurzzeit-Link – ohne Passwort.
 *
 * Sicherheitsregeln (alle mit Tests):
 *  - Erkennung NUR über die Trainer-Liste (Datei mit Namen + Hash der Nummer, nie Klartext-Nummern). Nie aus Freitext. Kunden/Unbekannte: nie ein Link.
 *  - Ein Link gilt für EINEN Termin (Buchung) und nur für die Trainer-Ansicht. Adresse: /t/<48 Zeichen> (24 Zufall + 24 HMAC), kein Name, keine Nummer.
 *  - Gültig bis Terminende + 2 Stunden, höchstens 24 Stunden ab Ausgabe; höchstens MAX_AUFRUFE Aufrufe; Widerruf (einzeln/alle); Schalter AUS = alles 404.
 *  - Jede Ausgabe und jeder Aufruf wird protokolliert (wer, wann, welche Buchung) – nie Gesundheitswerte.
 *  - Termine nur heute/morgen (Studio-Zeit), Art mit Trainer, nicht storniert, (wenn bekannt) dem Trainer zugeordnet.
 *  - Unklar → nachfragen (Liste zur Auswahl), nie raten.
 * Schalter: WA_TRAINER_LINK=1 (Standard AUS).
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const KV = require('./finn/kv');

const MAX_AUFRUFE = Number(process.env.TRAINER_LINK_MAX_AUFRUFE) || 8;
const NACH_ENDE_MS = 2 * 3600000;
const MAX_GUELTIG_MS = 24 * 3600000;
const MAX_AUSGABEN_PRO_TERMIN = 3;
const MAX_AUSGABEN_PRO_TAG = 30;
const WAHL_TTL = 20 * 60;
const LOG_TTL = 120 * 86400;
const TZ = 'Europe/Berlin';

/** Termine mit Trainer – gleiche Regel wie der Buchungsprüfer (buchungsbestaetigung/anamnese_hook.py). */
const TRAINER_ART = /^\s*(probetraining|trainingsplanung|einf[üu]hrungstraining|einweisung|beratung[^a-z]*|personal ?training|check-?up.*|inbody.*)\s*$/i;
const STOP_RE = /^\s*(?:stop+|stopp|abmelden|abbestellen|abmeldung|unsubscribe|keine\s+nachrichten(?:\s+mehr)?)\s*[.!]*\s*$/i;

function an() { return process.env.WA_TRAINER_LINK === '1'; }
function basis() { return String(process.env.TRAINER_LINK_BASIS || 'https://wa.fit-inn-trier.de').replace(/\/$/, ''); }
function log(o) { try { console.log('[trainer-link] ' + JSON.stringify(o)); } catch (e) {} }

// ── Nummern ──
/** Kanonische Nummer: nur Ziffern, Ländervorwahl 49 (0151… → 49151…, 0049… → 49…, 4901… → 491…). */
function kanon(nr) {
  let d = String(nr == null ? '' : nr).replace(/^whatsapp:/i, '').replace(/[^0-9+]/g, '');
  const plus = d.startsWith('+'); d = d.replace(/\+/g, '');
  if (!d) return '';
  if (!plus && d.startsWith('00')) d = d.slice(2);
  else if (!plus && d.startsWith('0')) d = '49' + d.slice(1);
  if (d.startsWith('490')) d = '49' + d.slice(3);
  return d;
}
function hashNr(k) { return crypto.createHash('sha256').update('trainer-nr-v1:' + k).digest('hex'); }

let _liste = { at: 0, mt: 0, l: [] };
function listeLesen() {
  const datei = process.env.TRAINER_DATEI || '/config/trainer.json';
  try {
    const st = fs.statSync(datei);
    if (_liste.mt === st.mtimeMs && Date.now() - _liste.at < 60000) return _liste.l;
    const j = JSON.parse(fs.readFileSync(datei, 'utf8'));
    const l = (Array.isArray(j.trainer) ? j.trainer : []).filter((t) => t && /^[a-f0-9]{64}$/.test(String(t.hash || '')) && String(t.name || '').trim())
      .map((t) => ({ name: String(t.name).trim().slice(0, 30), hash: String(t.hash), employeeId: /^\d{1,20}$/.test(String(t.employeeId || '')) ? String(t.employeeId) : null }));
    _liste = { at: Date.now(), mt: st.mtimeMs, l };
    return l;
  } catch (e) { return []; }
}
/** → { name, hash, employeeId } | null. Nur Vergleich der Hashes (zeitkonstant). */
function trainerAus(from) {
  const k = kanon(from); if (!k || k.length < 8) return null;
  const h = Buffer.from(hashNr(k), 'hex');
  for (const t of listeLesen()) { if (crypto.timingSafeEqual(h, Buffer.from(t.hash, 'hex'))) return t; }
  return null;
}

// ── Zeit (Studio-Zeit) ──
function berlinTag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: TZ }); }
function berlinUhr(ms) { return new Date(ms).toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }); }
function berlinStundeMin(ms) { const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ms)); return [Number(p.find((x) => x.type === 'hour').value) % 24, Number(p.find((x) => x.type === 'minute').value)]; }
function versatz(ms) { const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(new Date(ms)); return (Number(p) % 24) - new Date(ms).getUTCHours(); }
/** ISO-Text → ms. Ohne Zeitzone = Studio-Zeit. */
function studioMs(iso) {
  const s = String(iso || ''); if (!s) return NaN;
  if (/(Z|[+-]\d\d:?\d\d)$/.test(s)) return Date.parse(s);
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?/.exec(s); if (!m) return NaN;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  let off = versatz(guess); if (off < -12) off += 24; if (off > 12) off -= 24;
  return guess - off * 3600000;
}
function tagPlus(tag, n) { const [y, m, d] = tag.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
function wochentag(ms) { return new Date(ms).toLocaleDateString('de-DE', { timeZone: TZ, weekday: 'short' }).replace('.', ''); }

// ── Link ──
function geheim() { return String(process.env.TRAINER_LINK_KEY || process.env.LENA_KERN_GEHEIMNIS || ''); }
function sig(id) { return crypto.createHmac('sha256', geheim()).update('trainer-link-v1:' + id).digest('hex').slice(0, 24); }
function neuesToken() { const id = crypto.randomBytes(12).toString('hex'); return id + sig(id); }
/** → id | null (nur Form + Signatur; kein Speicherzugriff) */
function tokenId(t) {
  const s = String(t || ''); if (!/^[a-f0-9]{48}$/.test(s) || !geheim()) return null;
  const id = s.slice(0, 24), g = Buffer.from(sig(id)), b = Buffer.from(s.slice(24));
  return g.length === b.length && crypto.timingSafeEqual(g, b) ? id : null;
}
const K = { link: (id) => 'tl:l:' + id, n: (id) => 'tl:n:' + id, termin: (bid, tr) => 'tl:bk:' + bid + ':' + tr, ausg: (bid, tr) => 'tl:a:' + bid + ':' + tr,
  tag: (tr, tag) => 'tl:d:' + tr + ':' + tag, wahl: (h) => 'tl:w:' + h, log: 'tl:log', sperre: 'tl:sperre', zugriff: (s) => 'an:zugriff:' + s };

async function protokollieren(o) {
  const e = Object.assign({ at: Date.now() }, o);
  log(e);
  try { await KV.lpush(K.log, JSON.stringify(e), 1000, LOG_TTL); } catch (x) {}
}
async function gesperrt(rec) { try { const s = Number(await KV.get(K.sperre)) || 0; return s > 0 && rec.at <= s; } catch (e) { return false; } }

/** Link für EINEN Termin ausstellen. t = { bid, cid, start, end, art, vorname }, trainer = { name }. → { url, bis, neu, id } */
async function ausstellen(t, trainer, jetzt) {
  jetzt = jetzt || Date.now();
  const bid = String(t.bid || ''), cid = String(t.cid || '').replace(/[^0-9]/g, '');
  if (!bid || !cid) throw new Error('termin_unvollstaendig');
  const tr = String(trainer.name).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'x';
  const tag = berlinTag(jetzt);
  // schon ein gültiger Link dieses Trainers für diesen Termin? → denselben nochmal schicken
  try {
    const alt = await KV.get(K.termin(bid, tr));
    if (alt) {
      const rec = await KV.getJSON(K.link(String(alt)));
      const n = Number(await KV.get(K.n(String(alt)))) || 0;
      if (rec && !rec.widerrufen && rec.bis > jetzt && n < MAX_AUFRUFE && !(await gesperrt(rec))) return { url: basis() + '/t/' + rec.token, bis: rec.bis, neu: false, id: String(alt) };
    }
  } catch (e) {}
  const nT = await KV.incr(K.ausg(bid, tr), 2 * 86400);
  if (nT && nT > MAX_AUSGABEN_PRO_TERMIN) { await protokollieren({ ev: 'ausgabe', ok: false, grund: 'zu_oft_termin', trainer: trainer.name, bid }); const e = new Error('zu_oft'); e.code = 'zu_oft'; throw e; }
  const nD = await KV.incr(K.tag(tr, tag), 2 * 86400);
  if (nD && nD > MAX_AUSGABEN_PRO_TAG) { await protokollieren({ ev: 'ausgabe', ok: false, grund: 'zu_oft_tag', trainer: trainer.name, bid }); const e = new Error('zu_oft'); e.code = 'zu_oft'; throw e; }
  const ende = Number(t.end) || (Number(t.start) + 3600000);
  const bis = Math.min(ende + NACH_ENDE_MS, jetzt + MAX_GUELTIG_MS);
  const token = neuesToken(), id = token.slice(0, 24);
  const rec = { token, bid, cid, start: Number(t.start), end: ende, art: String(t.art || '').slice(0, 40), vorname: String(t.vorname || '').slice(0, 40), trainer: trainer.name, at: jetzt, bis, max: MAX_AUFRUFE };
  const ttl = Math.max(600, Math.ceil((bis - jetzt) / 1000) + 86400);
  await KV.set(K.link(id), JSON.stringify(rec), ttl);
  await KV.set(K.termin(bid, tr), id, ttl);
  await protokollieren({ ev: 'ausgabe', ok: true, trainer: trainer.name, bid, tid: id.slice(0, 8), bis });
  return { url: basis() + '/t/' + token, bis, neu: true, id };
}

/** Einen Link widerrufen (volle 24-stellige Kennung, steht in der Adresse an Stelle 1–24). */
async function widerrufen(id) {
  const p = String(id || '').toLowerCase(); if (!/^[a-f0-9]{24}$/.test(p)) return { ok: false, grund: 'eingabe' };
  const rec = await KV.getJSON(K.link(p)); if (!rec) return { ok: false, grund: 'unbekannt' };
  rec.widerrufen = true; await KV.set(K.link(p), JSON.stringify(rec), 3 * 86400);
  await protokollieren({ ev: 'widerruf', tid: p.slice(0, 8) });
  return { ok: true };
}
/** Alle bisher ausgestellten Links ungültig machen. */
async function widerrufAlle(jetzt) { jetzt = jetzt || Date.now(); await KV.set(K.sperre, String(jetzt), 3 * 86400); await protokollieren({ ev: 'widerruf_alle' }); return { ok: true, ab: jetzt }; }

/** Aufruf der Trainer-Ansicht. → { ok, … } | { ok:false, grund: 'aus'|'ungueltig'|'abgelaufen'|'zu_oft'|'fehler' } */
async function zeigen(token, jetzt) {
  jetzt = jetzt || Date.now();
  if (!an()) return { ok: false, grund: 'aus' };
  const id = tokenId(token);
  if (!id) { await protokollieren({ ev: 'aufruf', ok: false, grund: 'ungueltig' }); return { ok: false, grund: 'ungueltig' }; }
  try {
    const rec = await KV.getJSON(K.link(id));
    if (!rec || rec.token !== String(token)) { await protokollieren({ ev: 'aufruf', ok: false, grund: 'unbekannt', tid: id.slice(0, 8) }); return { ok: false, grund: 'ungueltig' }; }
    if (rec.widerrufen || await gesperrt(rec)) { await protokollieren({ ev: 'aufruf', ok: false, grund: 'widerrufen', trainer: rec.trainer, bid: rec.bid, tid: id.slice(0, 8) }); return { ok: false, grund: 'ungueltig' }; }
    if (rec.bis <= jetzt) { await protokollieren({ ev: 'aufruf', ok: false, grund: 'abgelaufen', trainer: rec.trainer, bid: rec.bid, tid: id.slice(0, 8) }); return { ok: false, grund: 'abgelaufen' }; }
    const n = await KV.incr(K.n(id), Math.max(600, Math.ceil((rec.bis - jetzt) / 1000) + 3600));
    if (n && n > (rec.max || MAX_AUFRUFE)) { await protokollieren({ ev: 'aufruf', ok: false, grund: 'zu_oft', trainer: rec.trainer, bid: rec.bid, tid: id.slice(0, 8) }); return { ok: false, grund: 'zu_oft' }; }
    const A = require('./anamnese');
    const s = 'c' + String(rec.cid).replace(/[^0-9]/g, '');
    const e = await A._intern.getEnc(A.K.bogen(s));
    // der Bogen muss zu GENAU diesem Termin gehören (gleicher Start), sonst „noch nicht ausgefüllt“
    const passt = !!(e && Math.abs(Number(e.termin) - Number(rec.start)) < 120000);
    const basisAntwort = { ok: true, vorname: rec.vorname, art: rec.art, termin: rec.start, ende: rec.end, bis: rec.bis, uebrig: Math.max(0, (rec.max || MAX_AUFRUFE) - (n || 0)) };
    await protokollieren({ ev: 'aufruf', ok: true, trainer: rec.trainer, bid: rec.bid, tid: id.slice(0, 8), n, bogen: passt });
    try { await KV.lpush(K.zugriff(s), JSON.stringify({ wer: 'Magic-Link ' + rec.trainer, was: 'geoeffnet', at: jetzt }), 200, 400 * 86400); } catch (x) {}
    if (!passt) return Object.assign(basisAntwort, { hat: false });
    return Object.assign(basisAntwort, { hat: true, name: [e.person.vorname, e.person.nachname].filter(Boolean).join(' '), at: e.at, ampel: e.ampel, gruende: e.gruende,
      kurz: A.kurzvermerk(e.bogen), zeilen: A.trainerZeilen(e.bogen) });
  } catch (err) { log({ ev: 'fehler', name: String(err && err.name) }); return { ok: false, grund: 'fehler' }; }
}

// ── Termin-Zuordnung ──
const norm = (t) => String(t || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9:. ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOPP = new Set(['der', 'die', 'das', 'den', 'dem', 'ein', 'eine', 'einen', 'mein', 'meine', 'meinen', 'meinem', 'bitte', 'mir', 'ich', 'brauche', 'brauch', 'schick', 'schicke', 'sende', 'link', 'fragebogen',
  'anamnese', 'bogen', 'termin', 'termine', 'heute', 'morgen', 'uhr', 'um', 'fuer', 'von', 'vom', 'zum', 'zur', 'und', 'mit', 'hallo', 'hi', 'hey', 'moin', 'danke', 'gesundheit', 'vorab', 'naechste', 'naechsten', 'kunde', 'kundin', 'trainingsplanung', 'probetraining', 'beratung']);
const SCHLUESSEL = /(fragebogen|anamnese|\bbogen\b|gesundheitsbogen|gesundheitsangaben|vorab|\blink\b|\btermin)/;

function zeitenAus(n) {
  const out = []; let m;
  const r1 = /\b(\d{1,2})[:.](\d{2})\b/g; while ((m = r1.exec(n))) { if (+m[1] < 24 && +m[2] < 60) out.push([+m[1], +m[2]]); }
  const r2 = /\b(\d{1,2})\s*uhr\b(?:\s*(\d{2}))?/g; while ((m = r2.exec(n))) { if (+m[1] < 24) out.push([+m[1], m[2] != null ? +m[2] : null]); }
  const r3 = /\bum\s+(\d{1,2})\b(?![:.]\d)/g; while ((m = r3.exec(n))) { if (+m[1] < 24) out.push([+m[1], null]); }
  const seen = new Set(); return out.filter((z) => { const k = z.join(':'); if (seen.has(k)) return false; seen.add(k); return true; });
}
function tageAus(n) { return { morgen: /(^|\s)morgen(\s|$)/.test(n), heute: /(^|\s)heute(\s|$)/.test(n) }; }

/** Termine aus dem Magicline-Feed (heute + morgen) → einheitliche Form. */
async function termineLaden(jetzt) {
  const MlEvents = require('./mlEvents'); const B = require('./mlBooking');
  if (!MlEvents.hasStore) return [];
  const heute = berlinTag(jetzt);
  let liste = await MlEvents.listAppointmentsSpan(heute, 2);
  const offen = liste.filter((a) => !a.detailAt || !Array.isArray(a.instructorIds) || !a.memberName).slice(0, 25);
  if (offen.length) { try { const neu = await B.enrichMany(offen, 25, 4); liste = liste.map((a) => neu.get(String(a.bookingId)) || a); } catch (e) {} }
  return liste.filter((a) => !B.isCancelled(a)).map((a) => ({ bid: String(a.bookingId), cid: String(a.customerId || '').replace(/[^0-9]/g, ''), titel: a.title || '', start: studioMs(a.start), end: studioMs(a.end),
    name: String(a.memberName || '').trim(), instructorIds: Array.isArray(a.instructorIds) ? a.instructorIds.map(String) : null }));
}
/** Welche Termine darf dieser Trainer jetzt überhaupt bekommen? */
function kandidaten(termine, trainer, jetzt) {
  const heute = berlinTag(jetzt), morgen = tagPlus(heute, 1);
  return termine.filter((t) => t.bid && t.cid && Number.isFinite(t.start) && TRAINER_ART.test(t.titel)
    && [heute, morgen].includes(berlinTag(t.start))
    && ((Number.isFinite(t.end) ? t.end : t.start + 3600000) + NACH_ENDE_MS) > jetzt
    && (!trainer.employeeId || (t.instructorIds && t.instructorIds.includes(trainer.employeeId))))
    .sort((a, b) => a.start - b.start);
}
/** Filtert die Kandidaten nach Tag / Uhrzeit / Vorname aus dem Text. → { treffer, hatHinweis } */
function suche(text, kand, jetzt) {
  const n = norm(text); const heute = berlinTag(jetzt), morgen = tagPlus(heute, 1);
  let l = kand.slice(), hat = false;
  const { morgen: m, heute: h } = tageAus(n);
  if (m && !h) { l = l.filter((t) => berlinTag(t.start) === morgen); hat = true; }
  else if (h && !m) { l = l.filter((t) => berlinTag(t.start) === heute); hat = true; }
  const zeiten = zeitenAus(n);
  if (zeiten.length) { hat = true; l = l.filter((t) => { const [hh, mm] = berlinStundeMin(t.start); return zeiten.some((z) => z[0] === hh && (z[1] == null || z[1] === mm)); }); }
  const tokens = n.split(' ').filter((w) => w.length >= 3 && !/\d/.test(w) && !STOPP.has(w));
  if (tokens.length && l.length) {
    const fn = (t) => norm(String(t.name || '').split(' ')[0] || '');
    const mit = l.filter((t) => { const v = fn(t); return v.length >= 3 && tokens.some((w) => v === w || (w.length >= 4 && (v.startsWith(w) || w.startsWith(v)))); });
    if (mit.length) { l = mit; hat = true; }
  }
  if (!hat) { const hl = l.filter((t) => berlinTag(t.start) === heute); l = hl.length ? hl : l; }   // keine Angabe: heute, sonst morgen
  return { treffer: l, hatHinweis: hat };
}
const vorn = (t) => (String(t.name || '').split(' ')[0] || 'Kunde');
function zeile(t, jetzt) { const tagTxt = berlinTag(t.start) === berlinTag(jetzt) ? '' : (' ' + wochentag(t.start)); return berlinUhr(t.start) + ' Uhr' + tagTxt + ' · ' + vorn(t) + ' · ' + String(t.titel).trim(); }
const HILFE = 'Schreib mir einfach die Uhrzeit oder den Vornamen, z. B. „14 Uhr“ oder „Max morgen 10 Uhr“.';

/**
 * Eine eingehende WhatsApp-Nachricht prüfen. → { handled:false } (alles läuft wie bisher) | { handled:true, grund }
 * deps (nur Tests): termine(jetzt), senden(to, text), jetzt
 */
async function turn(msg, deps) {
  deps = deps || {};
  if (!an()) return { handled: false };
  const trainer = trainerAus(msg && msg.from);
  if (!trainer) return { handled: false };            // Kunden und Unbekannte: nie
  const text = String((msg && msg.text) || '').trim();
  if (!text || msg.payload || msg.voice || (msg.media && msg.media.length) || msg.image || STOP_RE.test(text) || text.length > 400) return { handled: false };
  const jetzt = deps.jetzt || Date.now();
  const senden = deps.senden || ((to, t) => require('./whatsapp').sendText(to, t));
  const wahlKey = K.wahl(crypto.createHash('sha256').update('w:' + kanon(msg.from)).digest('hex').slice(0, 24));
  let wahl = null; try { wahl = await KV.getJSON(wahlKey); } catch (e) {}
  const n = norm(text);
  const wahlAktiv = !!(wahl && Array.isArray(wahl.ids) && wahl.bis > jetzt);
  const schluessel = SCHLUESSEL.test(n);
  if (!schluessel && !wahlAktiv && !(zeitenAus(n).length || tageAus(n).heute || tageAus(n).morgen)) return { handled: false };

  let termine;
  for (let versuch = 0; versuch < 2 && !termine; versuch++) {   // A-0671: eine Wiederholung (Aussetzer direkt nach Neustart)
    try { termine = await (deps.termine ? deps.termine(jetzt) : termineLaden(jetzt)); } catch (e) { termine = null; if (versuch === 0) await new Promise((r) => setTimeout(r, deps.wartenMs != null ? deps.wartenMs : 700)); }
  }
  if (!termine) { if (!schluessel && !wahlAktiv) return { handled: false }; await senden(msg.from, 'Gerade komme ich nicht an den Terminkalender. Bitte versuch es in ein paar Minuten nochmal.'); return { handled: true, grund: 'kalender' }; }
  const kand = kandidaten(termine, trainer, jetzt);

  let gewaehlt = null;
  if (wahlAktiv && /^\d{1,2}$/.test(n)) {   // Antwort auf die Auswahlliste
    const bid = wahl.ids[Number(n) - 1];
    gewaehlt = bid ? kand.find((t) => t.bid === bid) : null;
    if (!gewaehlt) { await senden(msg.from, 'Diese Nummer gibt es nicht (mehr). ' + HILFE); return { handled: true, grund: 'nummer' }; }
  } else {
    const r = suche(text, kand, jetzt);
    if (!schluessel && !wahlAktiv && !r.treffer.length) return { handled: false };   // nur Uhrzeit ohne Treffer: kein Trainer-Anliegen
    if (!r.treffer.length) {
      await senden(msg.from, 'Dazu finde ich heute oder morgen keinen Termin mit Fragebogen. ' + HILFE);
      return { handled: true, grund: 'kein_treffer' };
    }
    if (r.treffer.length === 1 && (r.hatHinweis || kand.length === 1)) gewaehlt = r.treffer[0];
    else {
      if (r.treffer.length > 6) { await senden(msg.from, 'Das sind ' + r.treffer.length + ' Termine. ' + HILFE); return { handled: true, grund: 'zu_viele' }; }
      try { await KV.set(wahlKey, JSON.stringify({ ids: r.treffer.map((t) => t.bid), bis: jetzt + WAHL_TTL * 1000 }), WAHL_TTL); } catch (e) {}
      await senden(msg.from, 'Welchen Termin meinst du?\n' + r.treffer.map((t, i) => (i + 1) + ') ' + zeile(t, jetzt)).join('\n') + '\n\nAntworte mit der Nummer.');
      return { handled: true, grund: 'auswahl', n: r.treffer.length };
    }
  }
  try { await KV.del(wahlKey); } catch (e) {}
  let l;
  try { l = await ausstellen({ bid: gewaehlt.bid, cid: gewaehlt.cid, start: gewaehlt.start, end: gewaehlt.end, art: gewaehlt.titel, vorname: vorn(gewaehlt) }, trainer, jetzt); }
  catch (e) {
    await senden(msg.from, e && e.code === 'zu_oft' ? 'Für diesen Termin habe ich dir schon mehrmals einen Link geschickt. Bitte melde dich kurz bei Markus.' : 'Das hat gerade nicht geklappt. Bitte versuch es gleich nochmal.');
    return { handled: true, grund: 'fehler' };
  }
  const gueltig = (berlinTag(l.bis) === berlinTag(jetzt) ? 'heute' : wochentag(l.bis)) + ' bis ' + berlinUhr(l.bis) + ' Uhr';
  await senden(msg.from, zeile(gewaehlt, jetzt) + '\nFragebogen: ' + l.url + '\n\nDer Link gilt nur für diesen Termin, ' + gueltig + ', und lässt sich nur wenige Male öffnen. Bitte nicht weiterleiten.');
  return { handled: true, grund: 'link', neu: l.neu };
}

module.exports = { an, listeNeuLaden: () => { _liste = { at: 0, mt: 0, l: [] }; }, kanon, hashNr, trainerAus, listeLesen, tokenId, neuesToken, ausstellen, zeigen, widerrufen, widerrufAlle, turn, suche, kandidaten, termineLaden, studioMs,
  MAX_AUFRUFE, TRAINER_ART, K, berlinUhr, _intern: { norm, zeitenAus, berlinTag } };
