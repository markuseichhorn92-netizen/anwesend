'use strict';

/**
 * A-0517 Ergebnisse nach dem Probetraining OHNE vorherige Frage (Markus 19.12.2026: „Wir haben immer die Einwilligung vorliegen bei uns … für die Zukunft
 * auch immer zusenden. Er kann es ja dann immer noch ablehnen.“). Schalter WA_PT_ERGEBNISSE_DIREKT=1 (Standard AUS; zusätzlich WA_PT_ERGEBNISSE=1).
 * -----------------------------------------------------------------------------------------------
 * Gleicher Eingang wie lib/ptErgebnisDienst (Prüfer meldet signiert an /intern/pt-report, art 'ergebnis'); bei eingeschaltetem Schalter übernimmt dieses Modul:
 *   1. frühestens 2 Std. nach Terminende, spätestens 4 Tage danach; nur Interessenten (keine Mitglieder), nie STOP/Abgemeldete, nie Nummern mit Vermerk „kein WhatsApp“.
 *   2. MyWellness (nur lesen): Kraft (Biostrength vom Termintag) und/oder Körperanalyse. Nichts davon → warten, nach 4 Tagen aufgeben. NIE Ersatztext.
 *   3. Persönlicher 7-Tage-Link (Geburtsdatum-Abfrage, Werte verschlüsselt im Link-Eintrag, nie in Adresse/Log). Nachricht OHNE Messwerte, mit Hinweis zum Ablehnen.
 *   4. Weg in dieser Reihenfolge: WhatsApp (24-h-Fenster offen → freier Text; zu → genehmigte Vorlage PT_ERGEBNIS_DIREKT_SID mit {{1}} Vorname, {{2}} Link)
 *      → sonst E-Mail (Ausweichweg A-0477, Adresse aus Magicline) → sonst nichts. Genau EIN Versand je Buchung (Sperre + Zustand).
 *   5. „Nein danke“/Ablehnen (WhatsApp-Antwort) → Link wird gelöscht, nichts Weiteres, Ablehnung als Nachweis-Vermerk.
 * Nachweis: Zeitstempel + Quelle „Probetraining-Einwilligung laut Studio“ (Privacy.recordConsent wa_pt_ergebnisse). Keine Messwerte/Nummern/Adressen/Links in Logs.
 *
 * KV (≤ 10 Tage): ptdir:<Buchung> { stage:'gesendet'|'abgelehnt', weg, at, tok? }, ptdir:ph:<Nummer> → Buchung, ptdir:lock:<Buchung>.
 */

const KV = require('./finn/kv');
const Phone = require('./phone');
const PE = require('./ptErgebnisse');

const H = 3600e3, D = 86400e3;
const TTL = 10 * 86400;
const QUELLE = 'Probetraining-Einwilligung laut Studio (Markus 19.12.2026)';
const NEIN_RX = /^(bitte )?(ablehnen|abgelehnt|loeschen|löschen|link löschen)( bitte| danke)?$/;
// A-0576: gemeinsame Deutung („kein Problem“ löscht den Link nicht, „ok, lieber nicht“ schon). „Stop“ läuft vorher als Abmeldung (lib/abmeldung).
function istNein(text) { return NEIN_RX.test(norm(text)) || require('./jaNein').deute(text) === 'nein'; }
const TXT = Object.freeze({
  nein: 'Alles klar, ich habe deinen Link gelöscht und schicke dir nichts weiter. Wenn du es dir anders überlegst, schreib mir einfach „Meine Ergebnisse“. 🙂',
});
const HINWEIS = 'Das sind Messwerte aus deinem Probetraining – keine ärztliche Beratung und kein Ersatz für deinen Trainer. '
  + 'Die Gewichte sind nur Schätzwerte für eine einzelne Wiederholung, keine Trainingsgewichte: Starte beim Training bitte deutlich leichter.';
const K = { st: (b) => 'ptdir:' + b, ph: (p) => 'ptdir:ph:' + p, lock: (b) => 'ptdir:lock:' + b };

function on() { return process.env.WA_PT_ERGEBNISSE === '1' && process.env.WA_PT_ERGEBNISSE_DIREKT === '1'; }
function sid() { const s = String(process.env.PT_ERGEBNIS_DIREKT_SID || '').trim(); return /^HX[0-9a-f]{32}$/i.test(s) ? s : ''; }
function mobilOk(p) { return /^491[567]\d{8,9}$/.test(p) || (p.indexOf('49') !== 0 && p.length >= 10); }
function log(o) { try { console.log('[pt-direkt] ' + JSON.stringify(o)); } catch (e) {} }
function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
function berlinTag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }
function deDatum(tag) { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(tag || ''); return m ? m[3] + '.' + m[2] + '.' + m[1] : ''; }
function tokenAus(url) { const m = /\/([a-f0-9]{48})\/?$/.exec(String(url || '')); return m ? m[1] : ''; }
async function load(bid) { return (await KV.getJSON(K.st(bid)).catch(() => null)) || null; }
async function save(bid, st) { await KV.set(K.st(bid), st, TTL).catch(() => {}); }

/** Text für WhatsApp (Freitext im offenen Fenster) – ohne Messwerte. */
function textWa(vorname, url) {
  return 'Hi ' + (vorname || 'du') + ', danke für dein Probetraining bei Fit-Inn! 💪 Hier sind deine Ergebnisse – mit einer einfachen Erklärung zu jedem Wert:\n' + url + '\n\n'
    + 'Der Link ist ' + PE.LINK_TAGE + ' Tage gültig und fragt zur Sicherheit dein Geburtsdatum ab. Wenn du die Ergebnisse nicht möchtest, antworte einfach mit „Nein danke“ – dann lösche ich den Link.\n\n' + HINWEIS;
}
/** Vorlage (Entwurf, NICHT eingereicht): {{1}} Vorname, {{2}} Link. */
const VORLAGE = Object.freeze({
  name: 'fi_pt_ergebnis_direkt_v1', category: 'UTILITY',
  body: 'Hi {{1}}, danke für dein Probetraining bei Fit-Inn! Hier sind deine Ergebnisse: {{2}} – der Link gilt 7 Tage und fragt dein Geburtsdatum ab. Möchtest du sie nicht, antworte einfach mit „Nein danke“.',
  beispiel: { 1: 'Anna', 2: 'https://wa.fit-inn-trier.de/e/…' },
});

async function holeErgebnisse(p, terminTag) {
  const MW = require('./mwWerte');
  const r = await MW.werteFor({ id: p.ml, firstName: p.vn, lastName: p.nn, dateOfBirth: p.geb, email: p.em });
  if (!r || r.ok !== true) return { ok: false, grund: 'werte_nicht_lesbar' };
  if (!r.found) return { ok: true, kraft: [], koerper: null };
  return { ok: true, kraft: PE.kraftFuerTermin(r.werte, terminTag), koerper: PE.koerperFuerTermin(r.werte, terminTag) };
}

async function sendeWa(phone, vorname, url) {
  const WA = require('./whatsapp');
  let fensterOffen = false;
  try { fensterOffen = await require('./journeys/window').isOpen(phone); } catch (e) { fensterOffen = false; }
  let r = null;
  if (fensterOffen) {
    try { r = await WA.sendText('+' + phone, require('./waFormat').toWhatsApp(textWa(vorname, url))); } catch (e) { r = null; }
    return { ok: !!(r && r.ok !== false), weg: 'whatsapp_text' };
  }
  const s = sid();
  if (!s || !WA.hasTwilio) return { ok: false, weg: 'whatsapp_vorlage', grund: 'ohne_vorlage' };
  try { r = await WA.twilioSendTemplate(phone, s, { 1: vorname || 'du', 2: url }); } catch (e) { r = null; }
  return { ok: !!(r && r.ok !== false), weg: 'whatsapp_vorlage' };
}

async function sendeMail(email, vorname, url, deps) {
  const AW = (deps && deps.ausweich) || require('./ausweich');
  if (!AW.mailAn() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || ''))) return { ok: false, weg: 'email' };
  const fertig = require('./ptErgebnisMail').ergebnisMail({ vorname: vorname, url: url, hinweis: HINWEIS });
  const r = await AW.sendMail({
    to: email, vorname: vorname, anlass: 'pt_ergebnis', betreff: fertig.betreff, eyebrow: 'Dein Probetraining', fertig: fertig,
    absaetze: ['danke für dein Probetraining bei Fit-Inn! Hier ist der Link zu deinen Ergebnissen (' + PE.LINK_TAGE + ' Tage gültig, er fragt zur Sicherheit dein Geburtsdatum ab):', url,
      'Wenn du die Ergebnisse nicht möchtest, antworte einfach kurz auf diese E-Mail oder ruf uns an (' + AW.STUDIO_TEL + ') – dann ist der Link erledigt.', HINWEIS],
  });
  return { ok: !!(r && r.ok), weg: 'email' };
}

async function loescheLink(tok) {
  if (!tok) return false;
  try { await require('./store').redisPipeline([['DEL', 'ptergebnis:' + tok]]); return true; } catch (e) { return false; }
}

/**
 * o: { phone, vorname, nachname, geburt, email, customerId, bid, start, end, kind?, trocken?, jetzt? } → { ok, status, grund? } | null (Schalter aus → alter Weg)
 * Status-Kürzel passen zum Prüfer (pt_report_hook.ERG_FERTIG): 'werte_gesendet', 'nein', 'aufgegeben' = erledigt. Nie Name/Nummer/Mail/Werte/Link.
 */
async function pruefen(o, deps) {
  o = o || {}; deps = deps || {};
  if (!on()) return null;
  const jetzt = Number(o.jetzt) || Date.now();
  const bid = String(o.bid || '');
  const start = Number(o.start), end = Number(o.end) || start;
  if (!bid || !isFinite(start) || start <= 0) return { ok: false, grund: 'eingabe' };
  if (String(o.kind || '').toUpperCase() === 'MEMBER') return { ok: true, status: 'uebersprungen', grund: 'mitglied' };
  const phone = Phone.canon(o.phone);
  if (!phone || !mobilOk(phone)) return { ok: true, status: 'uebersprungen', grund: 'keine_mobilnummer' };
  const seit = jetzt - end;
  if (seit < 2 * H) return { ok: true, status: 'warten', grund: 'zu_frisch', ab: end + 2 * H };
  if (seit > 4 * D) return { ok: true, status: 'aufgegeben', grund: 'zu_alt' };
  const st = await load(bid);
  if (st) return { ok: true, status: st.stage === 'gesendet' ? 'werte_gesendet' : 'nein' };

  try { if ((await require('./journeys/consent').get(phone)).suppressed) return { ok: true, status: 'uebersprungen', grund: 'stop' }; } catch (e) { return { ok: false, grund: 'einwilligung_unlesbar' }; }
  try { if (await require('./keinWhatsapp').istVermerkt(phone, jetzt)) return { ok: true, status: 'uebersprungen', grund: 'kein_whatsapp' }; } catch (e) {}
  const person = { ml: o.customerId != null ? String(o.customerId) : '', vn: String(o.vorname || '').trim().split(/\s+/)[0].slice(0, 40),
    nn: String(o.nachname || '').trim().slice(0, 60), em: String(o.email || '').trim().slice(0, 120), geb: String(o.geburt || '').slice(0, 10) };
  if (!person.ml || !person.geb) return { ok: true, status: 'uebersprungen', grund: 'ohne_zuordnung' };

  const terminTag = berlinTag(start);
  const k = await (deps.holeErgebnisse || holeErgebnisse)(person, terminTag);
  if (!k.ok) return { ok: true, status: 'warten', grund: k.grund };
  if (!k.kraft.length && !k.koerper) return { ok: true, status: 'warten', grund: 'keine_werte' };
  if (o.trocken) return { ok: true, status: 'wuerde_senden', werte_da: true };

  // Genau ein Versand: Sperre je Buchung (wer sie nicht bekommt, tut nichts)
  const n = await KV.incr(K.lock(bid), TTL).catch(() => 0);
  if (Number(n) !== 1) return { ok: true, status: 'warten', grund: 'laeuft_schon' };
  const frei = async () => { await KV.del(K.lock(bid)).catch(() => {}); };
  try {
    const daten = PE.seitenDaten({ vorname: person.vn, termin: deDatum(terminTag), kraft: k.kraft, koerper: k.koerper });
    const url = await PE.linkErzeugen({ nr: person.ml, geburt: person.geb, daten: daten }, process.env.PT_ERGEBNIS_BASE);
    if (!url) { await frei(); return { ok: true, status: 'warten', grund: 'link_fehlt' }; }
    let r = await (deps.sendeWa || sendeWa)(phone, person.vn, url);
    if (!r.ok) r = await (deps.sendeMail || sendeMail)(person.em, person.vn, url, deps);
    if (!r.ok) { await loescheLink(tokenAus(url)); await frei(); return { ok: true, status: 'warten', grund: 'kein_weg' }; }
    const t = Date.now();
    await save(bid, { stage: 'gesendet', weg: r.weg, at: t, tok: tokenAus(url) });
    await KV.set(K.ph(phone), bid, TTL).catch(() => {});
    try { await require('./privacy').recordConsent('wa' + phone, 'wa_pt_ergebnisse', true, { source: QUELLE, at: t }); } catch (e) {}
    try { await require('./journeys/kpi').bump('lead', 'pt_ergebnis_direkt_' + r.weg); } catch (e) {}
    log({ ev: 'gesendet', weg: r.weg, kraft: k.kraft.length, koerper: k.koerper ? k.koerper.werte.length : 0 });
    return { ok: true, status: 'werte_gesendet', weg: r.weg };
  } catch (e) { await frei(); log({ ev: 'fehler' }); return { ok: false, grund: 'fehler' }; }
}

/** Eingehende Nachricht: Ablehnen nach dem Direktversand? → { handled } (Antwort ist schon verschickt). o: { phone, text, payload, memberId, vorgangId } */
async function turn(o, deps) {
  o = o || {}; deps = deps || {};
  if (!on()) return { handled: false };
  const phone = Phone.canon(o.phone); if (!phone) return { handled: false };
  try {
    const bid = await KV.get(K.ph(phone)); if (!bid) return { handled: false };
    const st = await load(String(bid)); if (!st || st.stage !== 'gesendet') return { handled: false };
    if (o.payload || !istNein(o.text)) return { handled: false };
    await loescheLink(st.tok);
    await save(String(bid), { stage: 'abgelehnt', at: Date.now() });
    await KV.del(K.ph(phone)).catch(() => {});
    try { await require('./privacy').recordConsent('wa' + phone, 'wa_pt_ergebnisse', false, { source: 'whatsapp_antwort_nein' }); } catch (e) {}
    try { if (o.memberId != null && o.vorgangId) await require('./inbox').reply(o.memberId, o.vorgangId, String(o.text || 'Nein danke'), null, { notifyTeam: false }); } catch (e) {}
    try { await (deps.senden || require('./whatsapp').sendText)('+' + phone, TXT.nein); } catch (e) {}
    log({ ev: 'abgelehnt' });
    return { handled: true };
  } catch (e) { log({ ev: 'fehler' }); return { handled: false }; }
}

/** Abmeldung per STOP: offenen Ergebnis-Link still löschen (ohne eigene Nachricht). */
async function abmelden(p) {
  const phone = Phone.canon(p); if (!phone) return false;
  const bid = await KV.get(K.ph(phone)); if (!bid) return false;
  const st = await load(String(bid)); if (!st || st.stage !== 'gesendet') return false;
  await loescheLink(st.tok);
  await save(String(bid), { stage: 'abgelehnt', at: Date.now() });
  await KV.del(K.ph(phone)).catch(() => {});
  return true;
}

module.exports = { on, sid, pruefen, turn, abmelden, textWa, VORLAGE, TXT, QUELLE, K, _intern: { tokenAus, NEIN_RX, istNein, norm } };
