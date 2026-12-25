'use strict';
// A-0455: Nachfassen nach Terminabsage – Knöpfe der WhatsApp-Vorlagen fi_storno_probe_v1 (Probetraining) und
// fi_storno_termin_v1 (andere Termine). Der VPS-Dienst storno-nachfassen schickt sie 2 Tage nach einer Absage,
// wenn bis dahin kein neuer Termin gleicher Art gebucht ist.
//   Knopf 1 „Ja, Termin finden"
//      Probetraining  → feste Antwort mit dem Buchungslink (Konfigurator) + „schreib mir einfach, wann es dir passt“.
//                       Bewusst ohne KI-Umweg: Interessenten aus Magicline würden sonst erst nach dem Geburtsdatum gefragt.
//      anderer Termin → als normale Nachricht an Lena weiter („Ich möchte gern einen neuen Termin … buchen“)
//                       → bestehender Termin-Weg (freie Zeiten anbieten, buchen).
//   Knopf 2 „Später"  → kurze feste Bestätigung, sonst nichts (der Dienst fragt je Absage nur einmal).
// Freitext auf die Vorlage geht ganz normal an Lena. Der Klick wird ohne Namen gemerkt (sn:klick:<Nummer>, 90 Tage).
// Hinweis vom VPS-Dienst je Nummer (sn:wa:<Nummer>, 7 Tage): { t:'probe'|'termin', titel } – nur für den Termin-Text.
// A-0594: dazu die Knöpfe der Hunter-Vorlagen (Probetraining verpasst) fi_trial_noshow_1/_2 bzw. fi_trial_noshow(2)_v<N>_1/_2:
//   „Neuer Termin"    → wie „Ja, Termin finden" beim Probetraining (Buchungslink).
//   „Kein Interesse"  → kurze Bestätigung UND Widerruf der Nachfass- und Werbe-Einwilligung dieser Nummer (Termin-Hinweise bleiben).
// Schalter: WA_STORNO_NACHFASSEN=1 (Standard aus).

const TITLES = ['Ja, Termin finden', 'Später'];
const PAYLOAD = /^fi_storno_(probe|termin)_v\d+_([12])$/;
// A-0717: Sofort-Nachricht nach einer Absage (fi_storno_v<N>, Knöpfe „Neuen Termin buchen“ / „Nein danke“). Terminart, Trainer und alter
// Termin stehen in sn:wa:<Nummer> (schreibt der Bestätigungsdienst, 7 Tage). „Nein danke“ widerruft KEINE Einwilligung (which ist nie 'kein').
const SOFORT = /^fi_storno_v\d+_([12])$/;
const NOSHOW = /^fi_trial_noshow(?:2?_v\d+)?_([12])$/;
const PROBE_URL = () => String(process.env.STORNO_PROBE_URL || 'https://angebot.fit-inn-trier.de/konfigurator');

const TXT = {
  probe: 'Super, das freut mich! 🙌 Hier kannst du dir direkt einen neuen Termin für dein kostenloses Probetraining aussuchen:\n{link}\n\nOder schreib mir einfach, wann es dir am besten passt (z. B. „Dienstag ab 17 Uhr“) – dann schaue ich nach freien Zeiten.',
  termin: 'Ich möchte gern einen neuen Termin buchen{art}. Welche Zeiten sind frei?',
  kein: 'Alles klar, danke für deine Rückmeldung! Dann frage ich nicht weiter nach. Falls du es dir anders überlegst, schreib mir einfach.',
  nein: 'Alles klar, danke für die Rückmeldung! Wenn du später einen Termin möchtest, schreib mir einfach.',
  spaeter: 'Alles klar, kein Problem! 🙂 Wenn du wieder Lust hast, schreib mir einfach „Termin“ – dann suchen wir zusammen einen passenden.',
};

function on() { return process.env.WA_STORNO_NACHFASSEN === '1'; }
function digits(p) { return String(p == null ? '' : p).replace(/\D/g, ''); }
// Terminart aus Magicline (z. B. „Trainingsplanung mit Trainer“) – nur Buchstaben/Ziffern/Leerzeichen, kurz.
function artText(titel) {
  const t = String(titel || '').replace(/[^\p{L}\p{N} +&-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!t || /probe/i.test(t)) return '';
  return ' (' + t + ')';
}

/** Welcher Knopf? -> { typ:'probe'|'termin', which:'ja'|'spaeter' } | null. Nur über die Payload (Titel allein ist zu unsicher). */
function which(o) {
  const n = NOSHOW.exec(String((o && o.payload) || ''));
  if (n) return { typ: 'noshow', which: n[1] === '1' ? 'ja' : 'kein' };
  const s = SOFORT.exec(String((o && o.payload) || ''));
  if (s) return { typ: 'sofort', which: s[1] === '1' ? 'ja' : 'nein' };
  const m = PAYLOAD.exec(String((o && o.payload) || ''));
  if (!m) return null;
  return { typ: m[1], which: m[2] === '1' ? 'ja' : 'spaeter' };
}

/** Reine Textlogik. -> { reply } (feste Antwort, fertig) | { question } (als normale Nachricht weiter an Lena) */
function plan(w, hint) {
  if (!w) return {};
  if (w.which === 'spaeter') return { reply: TXT.spaeter };
  if (w.which === 'kein') return { reply: TXT.kein };
  if (w.which === 'nein') return { reply: TXT.nein };
  if (w.typ === 'sofort' && hint && hint.t === 'probe') return { reply: TXT.probe.replace('{link}', PROBE_URL()) };
  if (w.typ === 'probe' || w.typ === 'noshow') return { reply: TXT.probe.replace('{link}', PROBE_URL()) };
  const tr = String((hint && hint.q === 'sofort' && hint.trainer) || '').replace(/[^\p{L} ,'-]/gu, '').trim().slice(0, 40);   // bisheriger Trainer, nur als Wunsch
  return { question: TXT.termin.replace('{art}', artText(hint && hint.titel)) + (tr ? ' Wenn möglich wieder bei ' + tr + '.' : '') };
}

/**
 * Im Webhook VOR Journeys.onInbound aufrufen (sonst könnte „Ja, …" als Antwort auf eine offene Journey-Frage zählen).
 * o: { phone, payload } -> { handled:false } | { handled:true, typ, which, reply?, question? }
 */
// A-0463: freie Antwort statt Knopf („ja gerne“, „später“) – nur wenn der Dienst für diese Nummer in den letzten 7 Tagen
// eine Nachfass-Vorlage geschickt hat (sn:wa:<Nummer>) und kein anderer Ablauf dazwischen eine Frage gestellt hat.
const FREI_JA = /^(?:ja|jo|jep|klar|gern|gerne|ja gerne|ja bitte|ok|okay|sehr gern|unbedingt)\W*$/i;
const FREI_SPAETER = /^(?:sp[aä]ter|jetzt nicht|noch nicht|erstmal nicht|melde mich|ich melde mich|nicht jetzt)\W*$/i;
const FREI_MAX_ALTER = 36 * 3600 * 1000;   // nur kurz nach der Vorlage – danach meint „ja“ sicher etwas anderes
function freiWhich(text, hint, now) {
  if (process.env.WA_ECHTE_KI !== '1' || !hint || !hint.t) return null;
  if (!(Number(hint.at) > 0) || (now || Date.now()) - Number(hint.at) > FREI_MAX_ALTER) return null;
  const t = String(text || '').trim();
  if (FREI_JA.test(t)) return { typ: hint.t, which: 'ja', frei: true };
  if (FREI_SPAETER.test(t)) return { typ: hint.t, which: 'spaeter', frei: true };
  return null;
}

// „Kein Interesse“ (A-0594): Nachfass- und Werbe-Einwilligung widerrufen und nachlesen. false = nicht gespeichert → Team warnen.
async function keinInteresse(phone) {
  try {
    const C = require('./journeys/consent');
    await C.withdraw(phone, ['nachfassen', 'marketing'], { src: 'kein_interesse' });
    const r = await require('./finn/kv').getJSON('jr:con:' + require('./phone').canon(phone));
    return !!(r && r.nachfassen && r.nachfassen.g === false && r.marketing && r.marketing.g === false);
  } catch (e) { return false; }
}

async function turn(o) {
  o = o || {};
  if (!on()) return { handled: false };
  let hint = null;
  const KV = require('./finn/kv');
  let w = which(o);
  if (!w) {
    if (!o.text || o.payload) return { handled: false };
    try { hint = await KV.getJSON('sn:wa:' + digits(o.phone)); } catch (e) { hint = null; }
    w = freiWhich(o.text, hint);
    if (!w) return { handled: false };
    try { await KV.del('sn:wa:' + digits(o.phone)); } catch (e) {}   // einmalig: danach ist „ja“ wieder eine normale Nachricht
  }
  const widerruf = w.which === 'kein' ? await keinInteresse(o.phone) : undefined;
  if (hint === null) { try { hint = await KV.getJSON('sn:wa:' + digits(o.phone)); } catch (e) { hint = null; } }
  try { await KV.set('sn:klick:' + digits(o.phone), JSON.stringify({ k: w.which, t: w.typ, at: Date.now() }), 90 * 86400); } catch (e) { /* Auswertung optional */ }
  return Object.assign({ handled: true, typ: w.typ, which: w.which, widerruf }, plan(w, hint));
}

/** Feste Antwort senden + im Posteingang protokollieren (Eingang still, Antwort als Lena). */
async function answer(memberId, vorgangId, phone, inText, text) {
  const Inbox = require('./inbox');
  try { await Inbox.reply(memberId, vorgangId, inText || '', null, { notifyTeam: false }); } catch (e) {}
  let r = null;
  try { r = await require('./whatsapp').sendText(phone, text); } catch (e) { r = null; }
  try {
    const v = await Inbox.get(memberId, vorgangId);
    if (v) {
      const at = Date.now();
      v.messages = v.messages || [];
      v.messages.push({ from: 'team', text: String(text).slice(0, 4000), at: at, author: 'Lena', ch: 'whatsapp', st: r && r.ok !== false ? 'sent' : 'failed' });
      v.updatedAt = at;
      await Inbox.save(memberId, v);
      if (r && r.id) { try { await require('./receipts').track(r.id, { m: memberId, v: vorgangId, at: at }); } catch (e) {} }
    }
  } catch (e) {}
  return !!(r && r.ok !== false);
}

module.exports = { on, turn, keinInteresse, which, freiWhich, plan, answer, artText, TITLES, TXT, PAYLOAD, SOFORT, NOSHOW, PROBE_URL };
