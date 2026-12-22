'use strict';

/**
 * WhatsApp: Gesundheitsdaten nur nach einem ausdrücklichen „Ja" im Chat.
 * -----------------------------------------------------------------------------
 * Erkennt Lena ein Mitglied an der Nummer (lib/waIdentity), beantwortet sie Fragen zu
 * Vertrag, Terminen und Besuchen sofort. Körperwerte, Lebensstil-, Vital- und gemerkte
 * Lena-Angaben sind Gesundheitsdaten (Art. 9 DSGVO) und brauchen eine ausdrückliche
 * Einwilligung. Die holt dieses Modul im Chat – mit festem Text, nicht vom Modell:
 *
 *   Frage erkennbar zu eigenen Körper-/Gesundheitswerten, noch keine Einwilligung
 *     → feste Rückfrage (CONSENT_TEXT), ursprüngliche Frage 30 min gemerkt
 *   „Ja"   → Einwilligung gespeichert (wa:hc:<nummer>) + Nachweis (lib/privacy,
 *            Typ wa_ai_health), dann die ursprüngliche Frage MIT Gesundheitskontext
 *   „Nein" → ursprüngliche Frage OHNE Gesundheitskontext
 *   „Gesundheitsdaten aus" → Einwilligung zurückgenommen (+ Nachweis)
 *
 * Wer die Nummer über den Link (Geburtsdatum + E-Mail, lib/waAuth) bestätigt hat, hat
 * dort bereits eingewilligt (wa-finn-2026-07, inkl. Trainings-/Ernährungsdaten).
 */

const KV = require('./finn/kv');

const VERSION = 'wa-health-2026-09';
const HC_TTL = 400 * 86400;
const ASK_TTL = 30 * 60;

// Wortlaut = Nachweistext (lib/privacy DEFINITIONS.wa_ai_health), eine Quelle.
const CONSENT_TEXT = require('./privacy').definition('wa_ai_health').text;
const TXT = {
  off: 'Alles klar – ich nutze deine Körper- und Gesundheitsangaben hier nicht mehr. Mit „Ja" auf meine Nachfrage kannst du das jederzeit wieder erlauben.',
  rueckfrage: 'Nur damit ich es richtig mache: Darf ich deine Körper- und Gesundheitsangaben für die Antwort hier nutzen? Antworte bitte mit „Ja“ oder „Nein“.',
  no: 'Okay, dann antworte ich ohne deine Körper- und Gesundheitsangaben. 👍',
};

// Fragen, die erkennbar EIGENE Körper-/Gesundheitswerte brauchen.
const HEALTH_RE = /(inbody|k[öo]rper\s*(wert|fett|analyse|daten|zusammensetzung|zusammen)|muskelmasse|\bbmi\b|figur-?check|messwert|messung|vital\s*(wert|check|daten|status)|\bhrv\b|ruhepuls|blutdruck|lebensstil|meine?n?\s+(gewicht|werte|schlaf|puls|umf[äa]nge?|fortschritt))/i;
// A-0450: weitere Mess-/Gesundheitsangaben aus MyWellness (nur mit WA_MW_WERTE=1, sonst wie bisher).
const MW_HEALTH_RE = /(anamnese|gesundheits\s*(angaben|daten|fragebogen)|medikament|beweglichkeit|balance\s*(wert|test)|kognitiv|grundumsatz|herz[-\s]*kreislauf|viszeral|fettmasse|k[öo]rperwasser|meine?n?\s+(messwerte|biometr\w*|k[öo]rperdaten))/i;
// A-0576: Einwilligung nur bei eindeutigem Ja (lib/jaNein); „ok“/„klar“/„ja, aber …“ → 'unklar' → Rückfrage
function antwort(text) {
  if (/^\s*1\s*[.)]?\s*$/.test(text)) return 'ja';
  if (/^\s*2\s*[.)]?\s*$/.test(text)) return 'nein';
  return String(text).length <= 60 ? require('./jaNein').einwilligung(text) : null;
}
const OFF_RE = /^\s*(?:gesundheitsdaten\s+aus|einwilligung\s+widerrufen|gesundheitsdaten\s+widerrufen)\s*[.!]*\s*$/i;

// A-0454: Beschwerden im Profil hinterlegen/ändern/lesen braucht ebenfalls die Einwilligung (nur mit WA_BESCHWERDEN).
function beschwerdeWunsch(text) { try { const B = require('./waBeschwerden'); return B.on() && B.detect(text); } catch (e) { return false; } }
// A-0474: der persönliche Bericht enthält Körperwerte/Beschwerden → vorher dieselbe Einwilligungsfrage („Nein“ = Bericht ohne Gesundheitsteil).
function berichtWunsch(text) { try { const W = require('./waBericht'); return W.on() && W.detect(text); } catch (e) { return false; } }

function digitsOf(p) { return String(p == null ? '' : p).replace(/[^\d]/g, ''); }

async function has(phone, memberId) {
  const v = await KV.getJSON('wa:hc:' + digitsOf(phone)).catch(() => null);
  return !!(v && String(v.memberId) === String(memberId));
}

async function record(memberId, granted) {
  try { await require('./privacy').recordConsent(String(memberId), 'wa_ai_health', !!granted, { version: VERSION, source: 'whatsapp' }); } catch (e) {}
}

/**
 * Vor der KI-Antwort aufrufen.
 * o: { phone, memberId, text, verified }
 * -> { reply?, stop?, question, health }
 *    reply: Systemnachricht an das Mitglied (vorher senden)
 *    stop:  nichts weiter tun (Rückfrage gestellt / Widerruf bestätigt)
 *    question: was beantwortet werden soll (bei Ja/Nein die gemerkte Frage)
 *    health: Gesundheitskontext erlaubt?
 */
async function turn(o) {
  o = o || {};
  const d = digitsOf(o.phone);
  const text = String(o.text || '').trim();
  const allowed = !!o.verified || (await has(o.phone, o.memberId));
  if (OFF_RE.test(text)) {
    await KV.del('wa:hc:' + d).catch(() => {}); await KV.del('wa:hcask:' + d).catch(() => {});
    // A-0576: Widerruf löscht auch die gemerkten Beschwerden (sonst 400 Tage Laufzeit)
    try { const B = require('./waBeschwerden'); await KV.del(B.stKey(o.memberId)); await KV.del(B.vsKey(o.memberId)); } catch (e) {}
    await record(o.memberId, false);
    return { reply: TXT.off, stop: true, question: text, health: false };
  }
  const ask = await KV.getJSON('wa:hcask:' + d).catch(() => null);
  const aw = ask && String(ask.memberId) === String(o.memberId) ? antwort(text) : null;
  if (aw === 'unklar' && !ask.rf) {
    await KV.set('wa:hcask:' + d, Object.assign({}, ask, { rf: true }), ASK_TTL);
    return { reply: TXT.rueckfrage, stop: true, question: text, health: false };
  }
  if (aw === 'ja' || aw === 'nein') {
    await KV.del('wa:hcask:' + d).catch(() => {});
    if (aw === 'ja') {
      await KV.set('wa:hc:' + d, { memberId: String(o.memberId), v: VERSION, at: Date.now() }, HC_TTL);
      await record(o.memberId, true);
      return { question: ask.q || text, health: true };
    }
    return { reply: TXT.no, question: ask.q || text, health: false };
  }
  if (!allowed && (HEALTH_RE.test(text) || (process.env.WA_MW_WERTE === '1' && MW_HEALTH_RE.test(text)) || beschwerdeWunsch(text) || berichtWunsch(text))) {
    await KV.set('wa:hcask:' + d, { memberId: String(o.memberId), q: text.slice(0, 1000), at: Date.now() }, ASK_TTL);
    return { reply: CONSENT_TEXT, stop: true, question: text, health: false };
  }
  return { question: text, health: allowed };
}

async function forget(phone) { const d = digitsOf(phone); if (!d) return; await KV.del('wa:hc:' + d).catch(() => {}); await KV.del('wa:hcask:' + d).catch(() => {}); }

module.exports = { turn, has, forget, CONSENT_TEXT, VERSION, HEALTH_RE, MW_HEALTH_RE, TXT };
