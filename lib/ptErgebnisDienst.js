'use strict';

/**
 * A-0509/A-0512 Ergebnisse (Kraft + Körperanalyse) nach dem Probetraining – Versand-Dienst (Stufe 2 von A-0500). Schalter WA_PT_ERGEBNISSE=1 (Standard AUS).
 * -----------------------------------------------------------------------------------------------
 * Der Buchungs-Prüfer (pruefen.py + pt_report_hook.py, alle 5 Min.) meldet jedes abgeschlossene Probetraining eines Interessenten
 * signiert an POST /intern/pt-report (art 'ergebnis'). Hier:
 *   1. frühestens 2 Std. nach Terminende, spätestens 4 Tage danach, nur mit WhatsApp-Einwilligung und ohne STOP/„kein WhatsApp“;
 *   2. MyWellness (nur lesen, lib/mwWerte): neue Biostrength-Kraftwerte UND/ODER Körperanalyse (MyWellness-Körperwerte) vom Termintag. Nichts davon → warten, nach 4 Tagen aufgeben. NIE Ersatztext.
 *   3. Erst die FRAGE (Meta-Vorlage fi_pt_ergebnis_frage_v1, ohne Werte, Knöpfe Ja/Nein). Ohne genehmigte Vorlage (PT_ERGEBNIS_FRAGE_SID) nichts.
 *   4. Antwort „Ja“ (Knopf oder Text) = Einwilligung (Art. 9) → Nachweis wa_pt_ergebnisse mit Zeitstempel, dann Werte + persönlicher
 *      7-Tage-Link (Seite /e/<token>, Geburtsdatum jedes Mal). „Nein“ → merken, nie wieder. Keine Antwort → nichts (nach 5 Tagen erledigt).
 * Messwerte stehen nur in der WhatsApp-Nachricht an die Person und verschlüsselt im Link-Eintrag (7 Tage) – nie in Adressen, Logs, Karten,
 * Aufgaben oder im Posteingang (dort steht nur „Ergebnisse gesendet“).
 *
 * KV (alles ≤ 10 Tage): pter:<Buchung> { stage, ph, vn, ml, geb, terminTag, start, end, frageAt, jaAt, werteAt }, pter:ph:<Nummer> → Buchung.
 */

const KV = require('./finn/kv');
const Phone = require('./phone');
const JaNein = require('./jaNein');
const PE = require('./ptErgebnisse');

const H = 3600e3, D = 86400e3;
const TTL = 10 * 86400;
const ANTWORT_FRIST_MS = 5 * D;
const VORLAGE = Object.freeze({ name: 'fi_pt_ergebnis_frage_v1', category: 'UTILITY', body: PE.TEXT.frageVorlageBody, knoepfe: PE.TEXT.frageKnoepfe, beispiel: { 1: 'Anna' } });
const PAYLOAD = /^fi_pt_ergebnis_frage_v\d+_([12])$/;
const TERMINAL = ['werte', 'nein', 'keine_antwort'];
const K = { st: (b) => 'pter:' + b, ph: (p) => 'pter:ph:' + p };
const TXT = Object.freeze({
  ja_spaeter: 'Danke dir! Ich sehe deine Werte gerade noch nicht – sobald sie da sind, schicke ich sie dir hier. 🙂',
  nein: PE.TEXT.nein,
  // A-0576: unklare Antwort („ok“, „ja, aber …“) ist keine Einwilligung → einmal nachfragen
  rueckfrage: 'Nur damit ich nichts falsch mache: Soll ich dir deine Ergebnisse aus dem Probetraining hier schicken? Antworte bitte mit „Ja, schick sie mir“ oder „Nein danke“. 🙂',
});

function mobilOk(p) { return /^491[567]\d{8,9}$/.test(p) || (p.indexOf('49') !== 0 && p.length >= 10); }
function log(o) { try { console.log('[pt-ergebnis] ' + JSON.stringify(o)); } catch (e) {} }
function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
function berlinTag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }
function deDatum(tag) { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(tag || ''); return m ? m[3] + '.' + m[2] + '.' + m[1] : ''; }

function frageSid() { const s = String(process.env.PT_ERGEBNIS_FRAGE_SID || '').trim(); return /^HX[0-9a-f]{32}$/i.test(s) ? s : ''; }
async function load(bid) { return (await KV.getJSON(K.st(bid)).catch(() => null)) || null; }
async function save(st) { await KV.set(K.st(st.bid), st, TTL).catch(() => {}); }

/** Kraft UND Körperanalyse vom Termintag (nur lesen). → { ok, kraft:[], koerper:null|{datum,werte} } */
async function holeErgebnisse(st) {
  const MW = require('./mwWerte');
  const r = await MW.werteFor({ id: st.ml, firstName: st.vn, lastName: st.nn || '', dateOfBirth: st.geb, email: st.em || '' });
  if (!r || r.ok !== true) return { ok: false, grund: 'werte_nicht_lesbar' };
  if (!r.found) return { ok: true, kraft: [], koerper: null };
  return { ok: true, kraft: PE.kraftFuerTermin(r.werte, st.terminTag), koerper: PE.koerperFuerTermin(r.werte, st.terminTag) };
}

/** Nachricht schicken; im Posteingang steht nur ein Vermerk (nie Messwerte). */
async function senden(phone, text, vermerk, ctx) {
  const WA = require('./whatsapp');
  let r = null;
  try { r = await WA.sendText('+' + phone, require('./waFormat').toWhatsApp(text)); } catch (e) { r = null; }
  const gut = !!(r && r.ok !== false);
  try {
    if (ctx && ctx.memberId != null && ctx.vorgangId) {
      const Inbox = require('./inbox');
      const v = await Inbox.get(ctx.memberId, ctx.vorgangId);
      if (v) { const at = Date.now(); v.messages = v.messages || []; v.messages.push({ from: 'team', text: String(vermerk).slice(0, 200), at: at, author: 'Lena', ch: 'whatsapp', st: gut ? 'sent' : 'failed' }); v.updatedAt = at; await Inbox.save(ctx.memberId, v); }
    }
  } catch (e) {}
  return gut;
}

async function sendeFrage(st, phone) {
  const WA = require('./whatsapp');
  const sid = frageSid();
  if (!sid || !WA.hasTwilio) return { ok: false, grund: 'ohne_vorlage' };
  let r = null;
  try { r = await WA.twilioSendTemplate(phone, sid, { 1: st.vn || 'du' }); } catch (e) { r = null; }
  if (!r || r.ok === false) return { ok: false, grund: r && r.status && r.status < 500 && r.status !== 429 ? 'abgelehnt' : 'spaeter' };
  return { ok: true };
}

/** Nach „Ja“ bzw. beim Nachversuch: Werte holen, Link erzeugen, senden. → { status } */
async function sendeWerte(st, phone, ctx, jetzt) {
  const k = await holeErgebnisse(st);
  if (!k.ok) return { status: 'warten', grund: k.grund };
  if (!k.kraft.length && !k.koerper) return { status: 'warten', grund: 'keine_werte' };
  const daten = PE.seitenDaten({ vorname: st.vn, termin: deDatum(st.terminTag), kraft: k.kraft, koerper: k.koerper });
  const url = await PE.linkErzeugen({ nr: st.ml, geburt: st.geb, daten: daten }, process.env.PT_ERGEBNIS_BASE);
  if (!url) return { status: 'warten', grund: 'link_fehlt' };
  const text = PE.nachricht({ vorname: st.vn, kraft: k.kraft, koerper: k.koerper, url: url });
  if (!text) return { status: 'warten', grund: 'ohne_text' };
  const gut = await senden(phone, text, 'Ergebnisse vom Probetraining + persönlicher Link gesendet (Werte nicht im Posteingang)', ctx);
  if (!gut) return { status: 'warten', grund: 'versand' };
  st.stage = 'werte'; st.werteAt = jetzt; delete st.geb; delete st.ml; delete st.vn; delete st.nn; delete st.em;
  await save(st); await KV.del(K.ph(phone)).catch(() => {});
  log({ ev: 'werte_gesendet', kraft: k.kraft.length, koerper: k.koerper ? k.koerper.werte.length : 0 });
  return { status: 'werte_gesendet' };
}

/**
 * Meldung des Prüfers für ein abgeschlossenes Probetraining.
 * o: { phone, vorname, nachname, geburt (ISO), email, customerId, bid, start, end (ms), trocken, jetzt }
 * → { ok, status, grund? }   (nie Name/Nummer/Mail/Werte)
 */
async function pruefen(o) {
  o = o || {};
  if (!PE.on()) return { ok: true, status: 'aus' };
  const jetzt = Number(o.jetzt) || Date.now();
  const bid = String(o.bid || '');
  const phone = Phone.canon(o.phone);
  const start = Number(o.start), end = Number(o.end) || start;
  if (!bid || !isFinite(start) || start <= 0) return { ok: false, grund: 'eingabe' };
  if (!phone || !mobilOk(phone)) return { ok: true, status: 'uebersprungen', grund: 'keine_mobilnummer' };
  const seit = jetzt - end;
  if (seit < 2 * H) return { ok: true, status: 'warten', grund: 'zu_frisch', ab: end + 2 * H };
  if (seit > 4 * D) return { ok: true, status: 'aufgegeben', grund: 'zu_alt' };
  const st = await load(bid);
  if (st && TERMINAL.indexOf(st.stage) >= 0) return { ok: true, status: st.stage };

  const Consent = require('./journeys/consent');
  let con = { service: false, marketing: false, suppressed: false };
  try { con = await Consent.get(phone); } catch (e) { return { ok: false, grund: 'einwilligung_unlesbar' }; }
  if (con.suppressed) return { ok: true, status: 'uebersprungen', grund: 'stop' };
  // PT_ERGEBNIS_OHNE_HAKEN=1 (Standard AUS, nur auf Markus' Ok): die FRAGE (keine Werbung, keine Werte) geht wie die Bestätigung (A-0380,
  // „wir haben in der Regel die Einwilligung“) auch an Interessenten ohne ausdrücklichen Haken. STOP und „kein WhatsApp“ gelten immer.
  if (!(con.service || con.marketing) && process.env.PT_ERGEBNIS_OHNE_HAKEN !== '1') return { ok: true, status: 'uebersprungen', grund: 'keine_einwilligung' };
  try { if (await require('./keinWhatsapp').istVermerkt(phone, jetzt)) return { ok: true, status: 'uebersprungen', grund: 'kein_whatsapp' }; } catch (e) {}

  if (st && st.stage === 'frage') {
    if (jetzt - Number(st.frageAt || 0) > ANTWORT_FRIST_MS) { st.stage = 'keine_antwort'; await save(st); await KV.del(K.ph(phone)).catch(() => {}); return { ok: true, status: 'keine_antwort' }; }
    return { ok: true, status: 'wartet_auf_antwort' };
  }
  if (st && st.stage === 'ja') {   // Einwilligung liegt vor, Werte fehlten beim letzten Mal
    if (o.trocken) return { ok: true, status: 'wuerde_werte_senden' };
    const r = await sendeWerte(st, phone, null, jetzt);
    return { ok: true, status: r.status, grund: r.grund };
  }

  if (!frageSid()) return { ok: true, status: 'ohne_vorlage' };   // vor dem Lesen von MyWellness: ohne genehmigte Frage-Vorlage nichts tun
  const neu = { bid: bid, stage: 'offen', ph: phone, vn: String(o.vorname || '').trim().split(/\s+/)[0].slice(0, 40), ml: o.customerId != null ? String(o.customerId) : '',
    nn: String(o.nachname || '').trim().slice(0, 60), em: String(o.email || '').trim().slice(0, 120), geb: String(o.geburt || '').slice(0, 10), terminTag: berlinTag(start), start: start, end: end };
  if (!neu.ml || !neu.geb) return { ok: true, status: 'uebersprungen', grund: 'ohne_zuordnung' };
  const k = await holeErgebnisse(neu);
  if (!k.ok) return { ok: true, status: 'warten', grund: k.grund };
  const d = PE.entscheide({ schalter: true, kand: { ok: true }, kraft: k.kraft, koerper: k.koerper, einwilligung: null, stop: false, schon: {} });
  if (d.aktion !== 'frage') return { ok: true, status: 'warten', grund: d.grund };
  if (o.trocken) return { ok: true, status: 'wuerde_fragen', ab: end + 2 * H, werte_da: true };
  const s = await sendeFrage(neu, phone);
  if (!s.ok) return { ok: true, status: s.grund === 'ohne_vorlage' ? 'ohne_vorlage' : 'warten', grund: s.grund };
  neu.stage = 'frage'; neu.frageAt = jetzt;
  await save(neu); await KV.set(K.ph(phone), bid, TTL).catch(() => {});
  try { await require('./journeys/kpi').bump('lead', 'pt_ergebnis_frage'); } catch (e) {}
  log({ ev: 'frage_gesendet' });
  return { ok: true, status: 'frage_gesendet' };
}

/**
 * Eingehende Nachricht: Antwort auf die Frage? → { handled:true } (Antwort ist schon verschickt) | { handled:false }
 * o: { phone, text, payload, memberId, vorgangId }
 */
async function turn(o) {
  o = o || {};
  if (!PE.on()) return { handled: false };
  const phone = Phone.canon(o.phone); if (!phone) return { handled: false };
  try {
    const bid = await KV.get(K.ph(phone)); if (!bid) return { handled: false };
    const st = await load(String(bid)); if (!st || st.stage !== 'frage') return { handled: false };
    const jetzt = Date.now();
    if (jetzt - Number(st.frageAt || 0) > ANTWORT_FRIST_MS) return { handled: false };
    const payload = String(o.payload || '');
    const m = PAYLOAD.exec(payload);
    // A-0576: Gesundheitswerte nur nach eindeutigem Ja (Nein zuerst; „ok, lieber nicht“ = Nein, „ok“ allein = Rückfrage)
    const antwort = m ? (m[1] === '1' ? 'ja' : 'nein') : (payload ? null : JaNein.einwilligung(o.text));
    if (!antwort) return { handled: false };
    if (antwort === 'unklar') {
      if (st.rueckfrageAt) return { handled: false };   // schon einmal nachgefragt → normal antworten lassen, nichts senden
      st.rueckfrageAt = jetzt; await save(st);
      try { if (o.memberId != null && o.vorgangId) await require('./inbox').reply(o.memberId, o.vorgangId, String(o.text || ''), null, { notifyTeam: false }); } catch (e) {}
      await senden(phone, TXT.rueckfrage, 'Antwort war nicht eindeutig – noch einmal nachgefragt', o);
      log({ ev: 'rueckfrage' });
      return { handled: true };
    }
    try { if (o.memberId != null && o.vorgangId) await require('./inbox').reply(o.memberId, o.vorgangId, String(o.text || (antwort === 'ja' ? 'Ja, schick sie mir' : 'Nein danke')), null, { notifyTeam: false }); } catch (e) {}
    const Privacy = require('./privacy');
    const meta = { source: 'whatsapp_antwort_' + antwort };
    if (antwort === 'nein') {
      await Privacy.recordConsent('wa' + phone, 'wa_pt_ergebnisse', false, meta).catch(() => {});
      st.stage = 'nein'; st.neinAt = jetzt; delete st.geb; delete st.ml; delete st.vn; delete st.nn; delete st.em; await save(st); await KV.del(K.ph(phone)).catch(() => {});
      await senden(phone, TXT.nein, 'Ergebnisse abgelehnt (Nein danke)', o);
      log({ ev: 'nein' });
      return { handled: true };
    }
    await Privacy.recordConsent('wa' + phone, 'wa_pt_ergebnisse', true, meta).catch(() => {});   // Antwort = Einwilligung, mit Zeitstempel
    st.stage = 'ja'; st.jaAt = jetzt; await save(st);
    const r = await sendeWerte(st, phone, o, jetzt);
    if (r.status !== 'werte_gesendet') await senden(phone, TXT.ja_spaeter, 'Ja erhalten, Werte folgen', o);
    return { handled: true };
  } catch (e) { log({ ev: 'fehler', m: String(e && e.message).slice(0, 80) }); return { handled: false }; }
}

/** Abmeldung per STOP: offene Frage still als Nein schließen, Personenangaben entfernen (ohne eigene Nachricht). */
async function abmelden(p) {
  const phone = Phone.canon(p); if (!phone) return false;
  const bid = await KV.get(K.ph(phone)); if (!bid) return false;
  const st = await load(String(bid)); if (!st || TERMINAL.indexOf(st.stage) >= 0) return false;
  st.stage = 'nein'; st.neinAt = Date.now(); ['geb', 'ml', 'vn', 'nn', 'em'].forEach((k) => { delete st[k]; });
  await save(st); await KV.del(K.ph(phone)).catch(() => {});
  return true;
}

module.exports = { pruefen, turn, abmelden, sendeWerte, frageSid, VORLAGE, PAYLOAD, TXT, K, _intern: { norm, berlinTag, deDatum } };
