'use strict';
// A-0371: Trainingsplan-Wunsch auf WhatsApp erkennen. Der Router der Lena-Agenten kennt nur
// „Trainingsplanung" (Termin) – „Erstelle mir einen Trainingsplan …" landete beim Concierge,
// der auf eine persönliche Beratung verwies. Wunsch (und die Folgeantworten auf unsere
// Plan-Fragen) gehen deshalb direkt an den Aktions-Agenten mit plan_send/plan_custom.

const PLAN = /(trainings?\s*-?\s*pl[aä]n(?!ung)|\btrainingsplan\b|(?:^|[^a-zäöü])pl[aä]ne?\s+(f[uü]r|zum|zur|gegen|zu)\b|\bplan\s+(f[uü]r|zum|zur|gegen)\s+(mus|abn|ruck|rück|kraft|cardio|fit|gewicht|fett|bauch|rumpf|beine|po\b|schulter|nacken|ausdauer|definition)|\bwie\s+(soll|kann)\s+ich\s+(trainieren|anfangen)|(abnehmen|muskel\w*|zunehmen).{0,40}\bplan\b|\bplan\b.{0,40}(abnehmen|muskel\w*|fettreduk\w*|rücken|ruecken))/i;
// Terminwunsch „Trainingsplanung buchen" bleibt beim Termin-Agenten.
const TERMIN = /(trainingsplanung|termin\s*(f[uü]r|zur|zum)?\s*(die\s*)?trainingsplan|plan\w*\s+(buchen|vereinbaren)|buch\w+.{0,30}plan)/i;
// Frage-Wörter unserer eigenen Plan-Rückfragen (Ziel / Niveau / Zeit / Tage / Schwerpunkt).
const FLOW = /(trainingsplan|fertigen plan|plan aus unserer|\bziel\b.*\bniveau\b|wie viel zeit|30\s*\/?\s*45|minuten pro (einheit|training)|tage pro woche|schwerpunkt|qr-code.*technogym|technogym.*qr|wer soll deinen trainingsplan|mein vorschlag für dich|dein gewicht|laufenden trainingsplan|soll ich ihn durch|was soll an deinem plan anders sein|ist jetzt in deiner technogym-app|hinterlegt dir „|einen qr-code brauchst du|trainierst du am liebsten|welches cardio-gerät|wie viel trainingserfahrung|wie lange soll\w*\s+(eine\s+|deine\s+|die\s+)?(trainings)?einheit|30 minuten[\s\S]{0,30}45 minuten)/i;   // A-0456: Zeit-Frage (fest oder vom Modell frei formuliert); A-0429: Ersetzen-Frage; A-0436: Anderer Plan, Erfolg/Trainer-Hinweis, QR-Antwort; A-0435: Vorlieben-Fragen

function detect(text) {
  const t = String(text || '');
  if (TERMIN.test(t) && !/(erstell|mach|schreib|brauch|will|möcht|moecht|hätte|haette)/i.test(t)) return false;
  return PLAN.test(t);
}

// Läuft gerade ein Plan-Gespräch? Letzte Lena-Nachricht war eine Plan-Rückfrage und die neue
// Nachricht eine kurze Antwort (Button-Titel, „2", „Anfänger" …).
// A-0418: Antworten auf den Profil-Abgleich („Stimmt das noch?" / „Was hat sich geändert?") dürfen länger sein.
// A-0435: Antworten auf die Vorlieben-Fragen („lieber Hanteln, Laufband und ich trainiere seit 2 Jahren") ebenso.
const PROF = /(stimmt das noch\?|was hat sich geändert\?|trainierst du am liebsten\?|welches cardio-gerät magst du|wie viel trainingserfahrung hast du\?)/i;
const VL = /(trainierst du am liebsten\?|welches cardio-gerät magst du|wie viel trainingserfahrung hast du\?)/i;
// A-0456: reiner Dank („Viel Dank", „Super, danke 👍") beantwortet keine Plan-Frage. Vorher galt „Viel Dank" nach Lenas
// Plan-Text als Plan-Antwort → Werkzeug erzwungen → Mitgliedsdaten-Werkzeug → grundlose E-Mail-Code-Abfrage (Edina 18.12.).
const DANK = /^(?:(?:ok(?:ay)?|super|top|perfekt|cool|klasse|prima|alles\s+klar|gut)[\s,!.]*)?(?:(?:viel(?:en)?|tausend|herzlichen?|besten)\s+)?(?:dank(?:e|eschön)?|merci|thx|thanks?)(?:\s+(?:dir|schön|sehr|lena|euch|vielmals))*[\s!.,😊🙏💪👍❤️🥰☺️]*$/i;   // ein einzelnes 👍 bleibt eine Antwort (kann „Ja“ heißen)
function dank(text) { return DANK.test(String(text || '').trim()); }
function inFlow(history, text) {
  const t = String(text || '').trim();
  if (t.length > 200 || dank(t)) return false;
  const h = Array.isArray(history) ? history : [];
  for (let i = h.length - 1; i >= 0; i--) {
    if (h[i] && h[i].role === 'assistant') { const a = String(h[i].text || ''); return t.length <= 60 ? (FLOW.test(a) || PROF.test(a)) : (t.length <= 120 || VL.test(a)) && PROF.test(a); }
  }
  return false;
}

// Verlauf OHNE die aktuelle Nachricht. Der Vorgang im Webhook ist vor dem Protokollieren der neuen
// Nachricht geladen (A-0379: sie fehlt dort) – nur dann wegwerfen, wenn sie wirklich am Ende steht.
function prior(history, text) {
  const h = Array.isArray(history) ? history : [];
  const l = h[h.length - 1];
  if (l && l.role === 'user' && String(l.text || '').trim() === String(text || '').trim()) return h.slice(0, -1);
  return h;
}

function wanted(history, text) {
  if (process.env.WA_PLAENE === '0') return false;
  return detect(text) || inFlow(history, text);
}

module.exports = { detect, inFlow, wanted, prior, dank };
