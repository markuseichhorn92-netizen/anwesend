'use strict';
// A-0419: Trainingsplan abgelaufen – Knöpfe der WhatsApp-Vorlage fi_plan_ablauf_v1 (VPS-Dienst plan-ablauf schickt sie).
//   Knopf 1 „Termin buchen"        → normaler Termin-Weg (Terminart „Trainingsplanung" mit Trainer)
//   Knopf 2 „Neuer Plan von Lena"  → Plan-Dialog wie „Plan von Lena" aus dem Fragebogen (A-0418: „Stimmt das noch?")
// Reine Textlogik ohne Netz/Speicher: übersetzt den Knopf in eine normale Nachricht, der Rest läuft wie gewohnt.
// Schalter: WA_PLAN_ABLAUF=1 (Standard aus).

const TITLES = ['Termin buchen', 'Neuer Plan von Lena'];
// Twilio liefert bei Quick-Reply-Vorlagen ButtonPayload = id aus der Vorlage (<Name>_<Nr>).
const PAYLOAD = /^fi_plan_ablauf_v\d+_([12])$/;

// Termin: bewusst ohne „Trainingsplan" (sonst Plan-Wunsch-Erkennung) → Termin-Agent, Terminart Trainingsplanung.
const TXT = {
  termin: 'Ich möchte einen Termin zur Trainingsplanung mit einem Trainer buchen.',
};

function on() { return process.env.WA_PLAN_ABLAUF === '1'; }
function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }

// = waKennenlernen.TXT.plan: waAgent überspringt dafür die Wer-Frage (A-0418), weil der Knopf sie schon beantwortet.
function planText() { return require('./waKennenlernen').TXT.plan; }

/**
 * Vor dem Kennenlern-Hook (lib/waAssistant 1a) aufrufen.
 * o: { text, payload } -> { handled:false } | { handled:false, question, which:'termin'|'plan' }
 *   question: mit diesem Text normal weitermachen (wie waKennenlernen „Plan von Lena"/„Trainer-Termin").
 * Der Knopf (Payload) zählt sicher; der reine Titel „Neuer Plan von Lena" ebenfalls (falls Twilio ohne Payload),
 * „Termin buchen" als Text geht ohnehin an den Termin-Weg und wird nicht umgeschrieben.
 */
function turn(o) {
  o = o || {};
  if (!on()) return { handled: false };
  const m = PAYLOAD.exec(String(o.payload || ''));
  let which = m ? (m[1] === '1' ? 'termin' : 'plan') : null;
  if (!which && norm(o.text) === norm(TITLES[1])) which = 'plan';
  if (!which) return { handled: false };
  return { handled: false, which: which, question: which === 'termin' ? TXT.termin : planText() };
}

module.exports = { on, turn, TITLES, TXT, PAYLOAD, planText };
