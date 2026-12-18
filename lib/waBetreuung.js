'use strict';
// A-0385 Etappe 2: Antworten auf die Betreuungs-Nachrichten (Onboarding, Ernährungstipps, Pause/Rückkehr, Wochenrückblick).
// Der VPS-Dienst „betreuung" (Python, antwort_dienst.py im Netz wa-netz) kennt das Profil und die Regeln; hier wird nur gefragt und weitergereicht:
//   handled        → texts (+ buttons) senden, fertig
//   uebergabe      → Plan-/Termin-Weg (A-0379): mit dem Satz aus waKennenlernen normal weitermachen, prefix vorher senden
//   sonst          → Lena antwortet wie immer (STOP/Beschwerden/Freitext bleiben bei den bestehenden Wegen)
// Schalter: WA_BETREUUNG=1 (Standard aus), BETREUUNG_URL (z. B. http://172.16.28.1:8798), BETREUUNG_TOKEN. Fehler/Zeitüberschreitung = nicht zuständig.

const TIMEOUT_MS = 4000;

function on() { return process.env.WA_BETREUUNG === '1'; }

/** o: { memberId, text, payload } -> { handled, texts, buttons, aktion, question?, prefix? } */
async function turn(o) {
  o = o || {};
  const none = { handled: false, texts: [], buttons: [] };
  if (!on() || o.memberId == null || !String(o.text || '').trim()) return none;
  const base = String(process.env.BETREUUNG_URL || ''), token = String(process.env.BETREUUNG_TOKEN || '');
  if (!base || !token) return none;
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let j = null;
  try {
    const r = await fetch(base.replace(/\/+$/, '') + '/betreuung/antwort', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': token }, signal: ctl.signal,
      body: JSON.stringify({ cid: String(o.memberId), text: String(o.text), payload: String(o.payload || '') }),
    });
    if (!r.ok) return none;
    j = await r.json();
  } catch (e) { return none; } finally { clearTimeout(to); }
  if (!j || typeof j !== 'object') return none;
  const texts = Array.isArray(j.texte) ? j.texte.map(String).filter((t) => t.trim()) : [];   // A-0459: Leerzeilen zählen nicht als Antwort
  const buttons = Array.isArray(j.buttons) ? j.buttons.map(String).filter(Boolean).slice(0, 3) : [];
  const out = { handled: !!j.handled, texts, buttons, aktion: j.aktion || null };
  // A-0459 (Fund 18.12. 17:18: Knopf „Abnehmen“ blieb ohne Antwort): „erledigt“ ohne einen einzigen Text wäre Schweigen gegenüber dem
  // Mitglied → nicht zuständig, Lena antwortet normal. Der Aufrufer protokolliert das (stumm), damit der Dienst-Fehler sichtbar bleibt.
  if (out.handled && !texts.length) { out.handled = false; out.stumm = true; }
  if (!out.handled && (j.uebergabe === 'plan' || j.uebergabe === 'termin')) {
    const KL = require('./waKennenlernen');
    out.question = j.uebergabe === 'plan' ? KL.TXT.plan : KL.TXT.termin;
    if (j.prefix) out.prefix = String(j.prefix);
  }
  return out;
}

module.exports = { on, turn };
