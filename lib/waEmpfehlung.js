'use strict';
// A-0421: Empfehlungen automatisch – Knöpfe der WhatsApp-Vorlage fi_empfehlung_v1 (VPS-Dienst empfehlung schickt sie
// im guten Moment: nach Lob der Betreuung, nach dem Kennenlern-Fragebogen oder nach 4 Wochen regelmäßigem Training).
//   Knopf 1 „Freund einladen" → zwei Nachrichten: kurzer Dank + Prämie, dann ein fertiger Text zum Weiterleiten
//                                mit dem persönlichen Einladungslink (bestehender Weg /einladung?ref=<Code>&name=<Vorname>)
//   Knopf 2 „Später"          → kurze Bestätigung (der VPS-Dienst fragt frühestens nach 90 Tagen wieder)
// Der Klick wird ohne Namen gemerkt (emp:klick:<memberId>, 1 Jahr) – nur für die Auswertung.
// Schalter: WA_EMPFEHLUNG=1 (Standard aus).

const TITLES = ['Freund einladen', 'Später'];
// Twilio liefert bei Quick-Reply-Vorlagen ButtonPayload = id aus der Vorlage (<Name>_<Nr>).
const PAYLOAD = /^fi_empfehlung_v\d+_([12])$/;
const BASE = () => String(process.env.EINLADUNG_BASE_URL || 'https://mitglieder.fit-inn-trier.de').replace(/\/+$/, '');

const TXT = {
  danke: 'Danke dir, {name}! 🙌 Gleich kommt eine fertige Nachricht mit deinem persönlichen Link – einfach gedrückt halten und an deinen Freund oder deine Freundin weiterleiten.\n\nÜber den Link gibt\'s ein kostenloses Probetraining. Wird daraus eine Mitgliedschaft, bekommst du wahlweise 4 Wochen beitragsfrei oder 50 Punkte in der Fit-Inn-App – das Team meldet sich dann bei dir.',
  weiter: 'Hey! 👋 Ich trainiere im Fit-Inn Trier und fühl mich da richtig wohl. Hast du Lust, mal mitzukommen? Über meinen Link kannst du dir ein kostenloses Probetraining buchen: {link}',
  ohneCode: 'Danke dir, {name}! 🙌 Deinen persönlichen Einladungslink finde ich gerade nicht. Im Mitgliederbereich unter „Freunde werben" ist er immer zu finden – oder frag einfach kurz an der Theke. Über deinen Code gibt\'s für deinen Freund oder deine Freundin ein kostenloses Probetraining.',
  spaeter: 'Alles klar, kein Problem! 🙂 Falls du doch mal jemanden mitbringen möchtest: Schreib mir einfach „Freund einladen“.',
};

function on() { return process.env.WA_EMPFEHLUNG === '1'; }
function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
function vorname(n) { n = (String(n || '').trim().split(/\s+/)[0] || ''); return n ? n.charAt(0).toUpperCase() + n.slice(1) : ''; }

function link(code, firstName) {
  const c = String(code || '').trim();
  if (!c) return null;
  const n = vorname(firstName);
  return BASE() + '/einladung?ref=' + encodeURIComponent(c) + (n ? ('&name=' + encodeURIComponent(n)) : '');
}

/** Welcher Knopf? -> 'einladen' | 'spaeter' | null. Payload zählt sicher; ohne Payload nur der genaue Titel „Freund einladen". */
function which(o) {
  o = o || {};
  const m = PAYLOAD.exec(String(o.payload || ''));
  if (m) return m[1] === '1' ? 'einladen' : 'spaeter';
  if (norm(o.text) === norm(TITLES[0])) return 'einladen';
  return null;
}

/** Antworten (reine Textlogik). member: { firstName, referralCode } oder null. -> [text, …] */
function replies(w, member) {
  const name = vorname(member && member.firstName) || 'du';
  if (w === 'spaeter') return [TXT.spaeter];
  const l = link(member && member.referralCode, member && member.firstName);
  if (!l) return [TXT.ohneCode.replace('{name}', name)];
  return [TXT.danke.replace('{name}', name), TXT.weiter.replace('{link}', l)];
}

/**
 * Vor dem Kennenlern-Hook (lib/waAssistant 1a-0b) aufrufen.
 * o: { memberId, text, payload } -> { handled:false } | { handled:true, which, texts:[…] }
 */
async function turn(o) {
  o = o || {};
  if (!on()) return { handled: false };
  const w = which(o);
  if (!w) return { handled: false };
  let m = null;
  if (w === 'einladen') { try { m = await require('./members').getMember(o.memberId); } catch (e) { m = null; } }
  try {
    const S = require('./store');
    if (S.hasStore && o.memberId != null) await S.redisPipeline([['SET', 'emp:klick:' + String(o.memberId), JSON.stringify({ k: w, at: Date.now() }), 'EX', String(365 * 86400)]]);
  } catch (e) { /* Auswertung ist optional */ }
  return { handled: true, which: w, texts: replies(w, m) };
}

module.exports = { on, turn, which, replies, link, TITLES, TXT, PAYLOAD };
