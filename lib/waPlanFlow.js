'use strict';
// A-0379: Trainingsplan per WhatsApp – erst fragen, WER ihn erstellt (Lena oder Trainer), dann Plan-Vorschlag
// mit ausdrücklichem OK („Ja, in Technogym-App") bevor etwas im Technogym-Konto landet.
// Reine Textlogik ohne Netz: erkennt anhand des Verlaufs, auf welche unserer Fragen die Nachricht antwortet.
// Der Zustand steckt im Verlauf (Wortlaut der letzten Lena-Nachricht), nicht im Speicher – wie bei den
// übrigen WhatsApp-Werkzeugen (jede Nachricht ist ein neuer Schritt).
//
// Schalter: WA_PLAN_WHO=0 → keine Wer-Frage (alter Ablauf: Lena fragt Ziel/Niveau/Zeit und schickt QR),
//           WA_PLAN_CONFIRM=0 → kein Vorschlag mit „Ja"-Knopf (Plan + QR sofort).

const PI = require('./waPlanIntent');

const OPT_LENA = 'Lena erstellt Plan';
const OPT_TRAINER = 'Termin mit Trainer';
const OPT_YES = 'Ja, in Technogym-App';
const OPT_QR = 'Lieber per QR-Code';

const WHO_MARK = 'Wer soll deinen Trainingsplan erstellen?';
const CONFIRM_MARK = 'Mein Vorschlag für dich:';
const WEIGHT_MARK = 'fehlt in deinem Technogym-Konto noch dein Gewicht';
const QR_MARK = 'schreib mir einfach „QR"';   // Hinweis nach Zeitüberschreitung (waTrainingsplan ASSIGN_TEXT.bridge_timeout)

function whoOn() { return process.env.WA_PLAN_WHO !== '0' && process.env.WA_PLAENE !== '0'; }
function confirmOn() { return process.env.WA_PLAN_CONFIRM !== '0'; }

function numbered(body, options) { return body + '\n\n' + options.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'); }
function choice(body, titles) {
  const options = titles.map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; });
  return { text: numbered(body, titles), buttons: { body: body, options: options } };
}

function whoChoice() {
  return choice('Gern! ' + WHO_MARK + '\n\nLena: Ich frage dich kurz nach Ziel, Niveau und Zeit. Den fertigen Plan lege ich dir nach deinem OK direkt in deine Technogym-App.\nTrainer: Du buchst einen Termin „Trainingsplanung" und bekommst den Plan persönlich.', [OPT_LENA, OPT_TRAINER]);
}

// Plan-Vorschlag: Name, Ziel/Niveau/Zeit; der „Ja"-Knopf ist das ausdrückliche OK für die Zuweisung.
// plan = { name, zielDe, niveauDe, min }
function confirmChoice(plan) {
  return choice(CONFIRM_MARK + ' ' + plan.name + '\n' + plan.zielDe + ' · ' + plan.niveauDe + ' · ' + plan.min + ' Min\n\nSoll ich ihn jetzt direkt in deine Technogym-App legen? Mit „Ja" erlaubst du mir, den Plan in deinem Technogym-Konto zu hinterlegen. Alternativ bekommst du einen QR-Code zum Selbst-Laden.', [OPT_YES, OPT_QR]);
}

function weightAsk(name) {
  return 'Für „' + name + '" ' + WEIGHT_MARK + '. Schick mir es bitte in kg (z. B. 78). Ich nutze es nur dafür, den Plan in deiner Technogym-App anzulegen. Lieber selbst laden? Dann schreib „QR".';
}

function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[„“"”.!,]+/g, '').trim(); }

function lastAssistantText(history) {
  const h = Array.isArray(history) ? history : [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i] && h[i].role === 'assistant') return String(h[i].text || '');
  return '';
}

function recentAssistant(history, max) {
  const out = [];
  const h = Array.isArray(history) ? history : [];
  for (let i = h.length - 1; i >= 0 && out.length < max; i--) if (h[i] && h[i].role === 'assistant') out.push(String(h[i].text || ''));
  return out;
}

// Antwort auf eine unserer Knopf-Fragen: Titel, Nummer („1"/„2") oder ein klares Stichwort.
function pick(text, titles, words) {
  const t = norm(text);
  if (!t || t.length > 40) return -1;
  for (let i = 0; i < titles.length; i++) if (t === norm(titles[i])) return i;
  const n = /^(\d)$/.exec(t);
  if (n && Number(n[1]) >= 1 && Number(n[1]) <= titles.length) return Number(n[1]) - 1;
  for (let i = 0; i < words.length; i++) if (words[i] && words[i].test(t)) return i;
  return -1;
}

function planInText(KAT, text) {
  const all = KAT.basis.concat(KAT.individuell);
  // längster Name zuerst (Namen können Teile anderer Namen sein)
  const hit = all.filter(function (p) { return text.indexOf(p.name) >= 0; }).sort(function (a, b) { return b.name.length - a.name.length; })[0];
  return hit || null;
}

function parseWeight(text) {
  const m = /^\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*(?:kg|kilo)?\s*$/i.exec(String(text || ''));
  if (!m) return null;
  const kg = Number(m[1].replace(',', '.'));
  return kg >= 30 && kg <= 250 ? kg : null;
}

// history = Verlauf OHNE die aktuelle Nachricht. Liefert null, wenn die Nachricht keine Antwort auf einen
// unserer Plan-Schritte ist (dann entscheidet der bisherige Ablauf).
function route(history, text, KAT) {
  if (process.env.WA_PLAENE === '0') return null;
  const last = lastAssistantText(history);
  if (last.indexOf(WHO_MARK) >= 0) {
    const i = pick(text, [OPT_LENA, OPT_TRAINER], [/\blena\b|selbst|^du$|^ja$/, /trainer|termin|persoenlich|studio/]);
    if (i === 0) return { kind: 'who', who: 'lena' };
    if (i === 1) return { kind: 'who', who: 'trainer' };
    return null;
  }
  if (last.indexOf(CONFIRM_MARK) >= 0) {
    const plan = planInText(KAT, last);
    if (!plan) return null;
    const i = pick(text, [OPT_YES, OPT_QR], [/^(ja|jo|klar|ok|okay|gerne|bitte|mach|leg)\b/, /\bqr\b|selbst|scan/]);
    if (i === 0) return { kind: 'confirm', mode: 'assign', prog: plan.prog, name: plan.name };
    if (i === 1) return { kind: 'confirm', mode: 'qr', prog: plan.prog, name: plan.name };
    return null;
  }
  // Gewichts-Rückfrage bzw. QR-Hinweis: auch noch, wenn dazwischen eine Zwischenfrage beantwortet wurde (die letzten 3 Lena-Nachrichten)
  const recent = recentAssistant(history, 3).filter(function (t) { return t.indexOf(WEIGHT_MARK) >= 0 || t.indexOf(QR_MARK) >= 0; })[0];
  if (recent) {
    const plan = planInText(KAT, recent);
    if (!plan) return null;
    if (/^\s*qr\b/i.test(String(text))) return { kind: 'confirm', mode: 'qr', prog: plan.prog, name: plan.name };
    const kg = recent.indexOf(WEIGHT_MARK) >= 0 ? parseWeight(text) : null;
    if (kg != null) return { kind: 'confirm', mode: 'assign', prog: plan.prog, name: plan.name, gewicht: kg };
    return null;
  }
  return null;
}

// Neuer Plan-Wunsch (kein laufendes Plan-Gespräch) → Wer-Frage.
function askWho(history, text) {
  if (!whoOn()) return false;
  return PI.detect(text) && !PI.inFlow(history, text);
}

const HINT = {
  lena: 'Das Mitglied hat gewählt, dass DU (Lena) den Plan erstellst. Frag nacheinander per present_options nur, was noch fehlt: Ziel, Niveau, Zeit (30/45/60 Min) – je eine Frage, bereits genannte Angaben nicht erneut. Sind alle drei klar, rufe plan_send auf (das Werkzeug zeigt den Vorschlag selbst, schreib nichts dazu).',
  trainer: 'Das Mitglied möchte den Plan mit einem Trainer erstellen. Buche einen Termin der Art „Trainingsplanung": list_bookable_types → passende Terminart (Trainingsplanung) → find_appointment_slots → present_options mit bis zu 6 freien Zeiten (Label z. B. „Di 05.08. 14:00"). Nach der Wahl book_appointment. Kein plan_send/plan_custom, keine Pläne selbst erstellen.',
};

module.exports = { OPT_LENA, OPT_TRAINER, OPT_YES, OPT_QR, WHO_MARK, CONFIRM_MARK, WEIGHT_MARK, whoOn, confirmOn, whoChoice, confirmChoice, weightAsk, route, askWho, parseWeight, HINT, numbered };
