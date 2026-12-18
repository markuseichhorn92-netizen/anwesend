'use strict';
// A-0423: Google-Bewertung per WhatsApp – Knöpfe der Vorlage fi_bewertung_v1 (VPS-Dienst bewertung schickt sie zu einem
// neutralen Treue-Meilenstein: Mitglieds-Jubiläum 3/6/12/… Monate, NICHT nach Zufriedenheit ausgewählt – kein „Review-Gating").
//   Knopf 1 „Jetzt bewerten" → Dank + direkter Google-Link (writereview). Keine Gegenleistung, kein Druck.
//   Knopf 2 „Später"         → kurze Bestätigung (der VPS-Dienst fragt frühestens nach 180 Tagen wieder)
// Ohne Payload zählen nur die genauen Texte „Jetzt bewerten" / „Bewertung" / „Google Bewertung".
// Der Klick wird ohne Namen gemerkt (bw:klick:<memberId>, 1 Jahr) – wer den Link bekam, wird nicht erneut gefragt.
// Schalter: WA_BEWERTUNG=1 (Standard aus).

const TITLES = ['Jetzt bewerten', 'Später'];
const PAYLOAD = /^fi_bewertung_v\d+_([12])$/;
const LINK = () => String(process.env.BEWERTUNG_URL || 'https://search.google.com/local/writereview?placeid=ChIJsa_xgxR7lUcRhz81J-YmAj8');
const TEXTE = ['jetzt bewerten', 'bewertung', 'google bewertung'];

const TXT = {
  link: 'Danke dir, {name}! 🙏 Hier geht\'s direkt zur Bewertung bei Google:\n{link}\n\nSchreib einfach ehrlich, wie es dir bei uns gefällt – Lob hilft uns genauso wie Kritik.',
  spaeter: 'Alles klar, kein Problem! 🙂 Falls du später Lust hast: Schreib mir einfach „Bewertung“, dann schicke ich dir den Link.',
};

function on() { return process.env.WA_BEWERTUNG === '1'; }
function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
function vorname(n) { n = (String(n || '').trim().split(/\s+/)[0] || ''); return n ? n.charAt(0).toUpperCase() + n.slice(1) : ''; }

/** Welcher Knopf? -> 'bewerten' | 'spaeter' | null. Payload zählt sicher; ohne Payload nur die genauen Texte. */
function which(o) {
  o = o || {};
  const m = PAYLOAD.exec(String(o.payload || ''));
  if (m) return m[1] === '1' ? 'bewerten' : 'spaeter';
  if (TEXTE.indexOf(norm(o.text)) >= 0) return 'bewerten';
  return null;
}

/** Antworten (reine Textlogik). member: { firstName } oder null. -> [text] */
function replies(w, member) {
  if (w === 'spaeter') return [TXT.spaeter];
  const name = vorname(member && member.firstName);
  return [TXT.link.replace(name ? '{name}' : ', {name}', name).replace('{link}', LINK())];
}

/**
 * Nach den Empfehlungen (lib/waAssistant 1a-0c) aufrufen.
 * o: { memberId, text, payload } -> { handled:false } | { handled:true, which, texts:[…] }
 */
async function turn(o) {
  o = o || {};
  if (!on()) return { handled: false };
  const w = which(o);
  if (!w) return { handled: false };
  let m = null;
  if (w === 'bewerten' && o.memberId != null) { try { m = await require('./members').getMember(o.memberId); } catch (e) { m = null; } }
  try {
    const S = require('./store');
    if (S.hasStore && o.memberId != null) await S.redisPipeline([['SET', 'bw:klick:' + String(o.memberId), JSON.stringify({ k: w, at: Date.now() }), 'EX', String(365 * 86400)]]);
  } catch (e) { /* Auswertung ist optional */ }
  return { handled: true, which: w, texts: replies(w, m) };
}

module.exports = { on, turn, which, replies, LINK, TITLES, TXT, PAYLOAD };
