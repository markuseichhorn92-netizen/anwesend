'use strict';
// A-0456 (Markus 18.12.2026: „Lena hat angeblich einen Trainingsplan gemacht, der ist aber nicht drinnen"):
// Adrian wählte im Kennenlernen „Plan von Lena" → „Passt so" → „60 Minuten". Die Zeit-Antwort wurde nicht als
// Plan-Gespräch erkannt, ging an den allgemeinen Chat ohne Plan-Werkzeug, und der schrieb „Dein Plan ist fertig …
// in der App unter Trainingspläne" – ohne dass der Zuweisungs-Dienst je aufgerufen wurde. Zwei Schutzschichten:
//
// 1) Plan-Gespräch merken (KV tp:dlg:<id>, 30 Min): ab „Plan von Lena"/Plan-Wunsch gehen kurze Antworten fest an den
//    Plan-Weg (Aktions-Agent mit plan_send/plan_custom), egal wie das Modell die letzte Frage formuliert hat.
//    Endet mit eingetragenem Plan, einer Antwort ohne offene Frage oder nach 30 Minuten.
// 2) Ausgangsfilter: Behauptet eine Lena-Nachricht „Plan ist fertig/erstellt/jetzt in deiner App" und hat der Dienst
//    in diesem Durchlauf (bzw. in den letzten 6 h für Rückfragen) NICHT ok gemeldet, geht die Behauptung nicht raus.
//    waAssistant versucht dann den echten Plan-Weg; bleibt es bei der Behauptung, kommt eine ehrliche Meldung und das
//    Team bekommt eine Notiz zum Eintragen.
//
// Schalter: WA_PLAN_SCHUTZ=0 schaltet beides ab (alter Stand). Wirft nie. Keine Nachrichtentexte im Log.

const KV = require('./finn/kv');

const DLG_KEY = (id) => 'tp:dlg:' + String(id);
const OK_KEY = (id) => 'tp:okat:' + String(id);
const DLG_TTL = 1800;           // Plan-Gespräch gilt 30 Min ab der letzten Plan-Frage
const OK_TTL = 6 * 3600;        // echter Eintrag erlaubt Rückfragen („wo finde ich ihn?") noch 6 h
const TURN_MAX_MS = 5 * 60000;  // ein Durchlauf dauert nie länger (Zentrale-Zeitkette 170 s)

function on() { return process.env.WA_PLAN_SCHUTZ !== '0'; }

// ── Behauptung erkennen (reine Logik) ──
// Nur Sätze, die einen NEUEN Plan als fertig/eingetragen melden. Zukunft/Bedingung („ein Trainer hinterlegt ihn
// zeitnah", „findest du ihn dann", „ist er noch nicht da") und reine Auskunft über einen laufenden Plan
// („Du hast schon einen laufenden Trainingsplan in deiner App") sind KEINE Behauptung.
const PLAN_WORT = '(?:trainings)?plan|wunsch-?plan|split';
const CLAIMS = [
  new RegExp('\\b(?:dein|der|ihr|euer)\\s+(?:neuer?\\s+|erster?\\s+|individuelle[rs]?\\s+|persönliche[rs]?\\s+|eigene[rs]?\\s+)*(?:' + PLAN_WORT + ')\\b[^.!?\\n]{0,70}?\\b(?:ist|liegt|wurde|steht|wartet)\\b[^.!?\\n]{0,30}?\\b(?:fertig|erstellt|eingetragen|angelegt|zugewiesen|bereit|freigeschaltet|jetzt\\s+(?:auch\\s+|schon\\s+)?in\\s+deine[rm]?\\b)', 'i'),
  /\bplan\s+(?:ist|steht)\s+(?:jetzt\s+|schon\s+|bereits\s+)?fertig\b/i,
  /\b(?:hab|habe)\s+(?:ich\s+)?(?:dir\s+)?(?:jetzt\s+|gerade\s+|eben\s+)?(?:den|deinen|einen|dir\s+einen)\s+(?:neuen\s+|individuellen\s+|persönlichen\s+)?(?:trainings)?plan\b[^.!?\n]{0,40}?\b(?:erstellt|eingetragen|hinterlegt|zugewiesen|angelegt|freigeschaltet)\b/i,
  /\bfindest\s+(?:du\s+)?(?:ihn|den\s+plan|deinen\s+(?:neuen\s+)?(?:trainings)?plan)\b[^.!?\n]{0,25}?\b(?:in\s+der\s+app|in\s+deiner|unter)\b/i,
];
// Pläne gibt es nur in der Technogym-App – „kommt per E-Mail/Post" ist immer erfunden (Edina 18.12. 18:07), auch in der Zukunft.
const IMMER_FALSCH = /\bplan\b[^.!?\n]{0,60}?\b(?:kommt|bekommst|schicke|sende|erhältst|geht)\b[^.!?\n]{0,40}?\bper\s+(?:e-?mail|mail|post)\b|\b(?:schicke|sende)\s+(?:ich\s+)?(?:dir\s+)?(?:den|deinen)\s+(?:trainings)?plan\b[^.!?\n]{0,30}?\bper\s+(?:e-?mail|mail|post)\b/i;
// Zukunft/Bedingung/Verneinung im selben Satz → keine Behauptung
const ENTWARNUNG = /\b(?:dann|sobald|zeitnah|gleich|demnächst|bald|nachdem|wenn|falls|noch\s+nicht|nicht\s+direkt|nicht\s+geklappt|wird|werden|würde|kann|könnte|soll\s+ich|möchtest|willst)\b|\?/i;

function sentences(text) { return String(text || '').split(/(?<=[.!?])\s+|\n+|\s*[✅;]\s*|\s+[–—]\s+/).map(function (s) { return s.trim(); }).filter(Boolean); }
/** true, wenn der Text behauptet, ein (neuer) Plan sei fertig/eingetragen. */
function claims(text) {
  if (!text) return false;
  return sentences(text).some(function (s) { return IMMER_FALSCH.test(s) || (!ENTWARNUNG.test(s) && CLAIMS.some(function (rx) { return rx.test(s); })); });
}

// ── Durchlauf (nur im Speicher dieses Prozesses; Skripte außerhalb von handleInbound sind nie betroffen) ──
const turns = new Map();   // memberId → { start, ok }
function beginTurn(id) { if (id == null) return; turns.set(String(id), { start: Date.now(), ok: false }); }
function endTurn(id) { if (id != null) turns.delete(String(id)); }
function turn(id) {
  const t = id == null ? null : turns.get(String(id));
  if (!t) return null;
  if (Date.now() - t.start > TURN_MAX_MS) { turns.delete(String(id)); return null; }
  return t;
}
/** Dienst hat den Plan eingetragen (bzw. der gleiche Plan läuft schon) → Behauptung in diesem Durchlauf erlaubt. */
async function markOk(id) {
  if (id == null) return;
  const t = turn(id); if (t) t.ok = true;
  try { await KV.set(OK_KEY(id), String(Date.now()), OK_TTL); } catch (e) {}
  await closeDialog(id);
}
async function okRecently(id) {
  const t = turn(id); if (t && t.ok) return true;
  try { const v = await KV.get(OK_KEY(id)); return !!(v && Date.now() - Number(v) <= OK_TTL * 1000); } catch (e) { return false; }
}

// ── Plan-Gespräch ──
async function openDialog(id, quelle) { if (!on() || id == null) return; try { await KV.set(DLG_KEY(id), JSON.stringify({ at: Date.now(), q: String(quelle || '').slice(0, 20) }), DLG_TTL); } catch (e) {} }
async function closeDialog(id) { if (id == null) return; try { await KV.del(DLG_KEY(id)); } catch (e) {} }
async function dialogOpen(id) { if (!on() || id == null) return false; try { return !!(await KV.get(DLG_KEY(id))); } catch (e) { return false; } }
/** Kurze Antwort im offenen Plan-Gespräch (Knopf, Zahl, „60 Minuten") – keine neue Frage, kein Themenwechsel. */
function kurzeAntwort(text) {
  const t = String(text || '').trim();
  return !!t && t.length <= 80 && !/\?\s*$/.test(t) && !require('./waPlanIntent').dank(t);
}

// ── Ehrliche Meldung statt Behauptung ──
const EHRLICH = 'Ehrlich gesagt ist dein Plan noch nicht in deiner Technogym-App – das Eintragen hat gerade nicht geklappt. Ein Trainer hinterlegt ihn dir zeitnah, ich habe dem Team schon Bescheid gegeben. Entschuldige bitte! 🙏';
const NOTIZ = 'Lena wollte „Trainingsplan ist fertig/in der App" schreiben, ohne dass der Plan eingetragen war – vom System gestoppt, Mitglied bekam stattdessen den Trainer-Hinweis. Bitte Plan in MyWellness prüfen und zuweisen (Wunsch steht im Verlauf).';

/**
 * Ausgangsfilter für Lena-Nachrichten im laufenden Durchlauf. → { text, blocked }
 * Außerhalb eines Durchlaufs (Skripte, Team-Antworten) oder mit gültigem Dienst-ok bleibt der Text unverändert.
 */
async function guard(memberId, vorgangId, text) {
  const s = String(text == null ? '' : text);
  if (!on() || !turn(memberId) || !claims(s)) return { text: s, blocked: false };
  if (await okRecently(memberId)) return { text: s, blocked: false };
  try { await require('./opsStat').bump('wa_plan_claim_blocked'); } catch (e) {}
  try { console.log('[wa-assist] ' + JSON.stringify({ path: 'plan_claim_blocked' })); } catch (e) {}
  if (vorgangId != null) { try { await require('./inbox').addNote(memberId, vorgangId, { author: 'Lena', text: NOTIZ }); } catch (e) {} }
  try { await require('./waContext').note(memberId, 'plan', 'Lena hätte fast „Plan fertig" geschrieben, ohne Eintrag – Mitglied hat den Trainer-Hinweis bekommen, Team ist informiert'); } catch (e) {}
  await closeDialog(memberId);
  return { text: EHRLICH, blocked: true };
}

module.exports = { on, claims, sentences, beginTurn, endTurn, turn, markOk, okRecently, openDialog, closeDialog, dialogOpen, kurzeAntwort, guard, EHRLICH, NOTIZ, DLG_KEY, OK_KEY };
