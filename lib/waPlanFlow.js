'use strict';
// A-0379: Trainingsplan per WhatsApp – erst fragen, WER ihn erstellt (Lena oder Trainer), dann Plan-Vorschlag
// mit ausdrücklichem OK („Ja, in Technogym-App") bevor etwas im Technogym-Konto landet.
// Reine Textlogik ohne Netz: erkennt anhand des Verlaufs, auf welche unserer Fragen die Nachricht antwortet.
// Der Zustand steckt im Verlauf (Wortlaut der letzten Lena-Nachricht), nicht im Speicher – wie bei den
// übrigen WhatsApp-Werkzeugen (jede Nachricht ist ein neuer Schritt).
//
// Schalter: WA_PLAN_WHO=0 → keine Wer-Frage (Lena fragt gleich Ziel/Niveau/Zeit),
//           WA_PLAN_CONFIRM=0 → kein Vorschlag mit „Ja"-Knopf (ein Trainer hinterlegt den Plan).
// A-0436 (Markus 18.12.: „Prinzipiell lässt Lena immer die Frage nach dem QR-Code weg, weil das funktioniert ja nicht"):
// kein QR-Code, keine Plan-Links mehr – nur „Ja, in meine App" / „Anderen Plan" / „Nein, danke".
// A-0445 (Markus 18.12.: „Die Sperre … ist doof! Hebe die auf generell"): Wünscht das Mitglied SELBST einen Plan,
// ist der Wunsch die Zustimmung – Lena legt ihn direkt in die App und ersetzt einen laufenden Plan (kein Ja-Knopf,
// keine Ersetzen-Frage). Nur wenn Lena von sich aus etwas vorschlägt, bleibt der Ja-Knopf; das Ja gilt dann auch fürs Ersetzen.
// Schalter: WA_PLAN_DIREKT=0 → alter Ablauf (Ja-Knopf + Ersetzen-Frage).

const PI = require('./waPlanIntent');

const OPT_LENA = 'Lena erstellt Plan';
const OPT_TRAINER = 'Termin mit Trainer';
const OPT_YES = 'Ja, in meine App';
const OPT_OTHER = 'Anderen Plan';
const OPT_NO = 'Nein, danke';

const WHO_MARK = 'Wer soll deinen Trainingsplan erstellen?';
const CONFIRM_MARK = 'Mein Vorschlag für dich:';
const WEIGHT_MARK = 'fehlt in deinem Technogym-Konto noch dein Gewicht';
const QR_MARK = 'schreib mir einfach „QR"';   // nur noch in alten Verläufen (vor A-0436)
const OTHER_MARK = 'Was soll an deinem Plan anders sein?';
const NO_QR = 'Einen QR-Code brauchst du dafür nicht 🙂 Ich lege dir den Plan direkt in deine Technogym-App.';
// A-0436: Lena-Nachrichten, nach denen „QR" sich auf einen bestimmten Plan bezieht (auch alte Texte vor A-0436).
const PLAN_CTX = [CONFIRM_MARK, WEIGHT_MARK, QR_MARK, 'So kommt „', 'Dein Plan ist jetzt in deiner Technogym-App', 'ist jetzt in deiner Technogym-App'];
// A-0429 (Markus 18.12.): läuft schon ein Plan (nicht abgelaufen), fragt Lena, bevor sie ihn ersetzt.
const OPT_REPLACE = 'Ja, ersetzen';
const OPT_KEEP = 'Nein, behalten';
const REPLACE_MARK = 'Du hast schon einen laufenden Trainingsplan';
const REPLACE_NEW = 'Soll ich ihn durch „';
const REPLACE_NOTE = 'statt deines bisherigen Plans';   // Hinweis nach Zeitüberschreitung (waTrainingsplan ASSIGN_TEXT.bridge_timeout)

function whoOn() { return process.env.WA_PLAN_WHO !== '0' && process.env.WA_PLAENE !== '0'; }
function confirmOn() { return process.env.WA_PLAN_CONFIRM !== '0'; }
function replaceOn() { return process.env.WA_PLAN_ERSETZEN !== '0'; }   // A-0429: =0 → alter Text „ersetze ich nicht einfach" (Trainer)
function directOn() { return process.env.WA_PLAN_DIREKT !== '0'; }   // A-0445

function numbered(body, options) { return body + '\n\n' + options.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'); }
function choice(body, titles) {
  const options = titles.map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; });
  return { text: numbered(body, titles), buttons: { body: body, options: options } };
}

function whoChoice() {
  return choice('Gern! ' + WHO_MARK + '\n\nLena: Ich frage dich kurz nach Ziel, Niveau und Zeit. Den fertigen Plan lege ich dir ' + (directOn() ? '' : 'nach deinem OK ') + 'direkt in deine Technogym-App.\nTrainer: Du buchst einen Termin „Trainingsplanung" und bekommst den Plan persönlich.', [OPT_LENA, OPT_TRAINER]);
}

// Plan-Vorschlag: Name, Ziel/Niveau/Zeit; der „Ja"-Knopf ist das ausdrückliche OK für die Zuweisung.
// plan = { name, zielDe, niveauDe, min }
// A-0433: plan.details (optional) = Übungen je Einheit eines individuellen Plans, plan.hinweis = kurzer Zusatz.
// A-0436: plan.vorab (optional) = Satz vor dem Vorschlag (z. B. Antwort auf „QR").
function confirmChoice(plan) {
  return choice((plan.vorab ? plan.vorab + '\n\n' : '') + CONFIRM_MARK + ' ' + plan.name + (plan.details ? '\n\n' + plan.details : '') + (plan.hinweis ? '\n\n' + plan.hinweis : '') + '\n\nSoll ich ihn jetzt direkt in deine Technogym-App legen? Mit „Ja" erlaubst du mir, den Plan in deinem Technogym-Konto zu hinterlegen.', [OPT_YES, OPT_OTHER, OPT_NO]);
}
// A-0436: Kunde schreibt von sich aus „QR" → kurz erklären und das Eintragen anbieten (gleiche Knöpfe).
// A-0519: Planänderung als neue Version – Zusammenfassung (3–5 Zeilen) + „Ja, so einstellen · Ändern · Nein“. Die Antworten laufen über
// dieselbe Weiche wie der Vorschlag (CONFIRM_MARK + Plan-Name im Text): Ja → eintragen und ersetzen, Ändern → „Was soll anders sein?“, Nein → nichts.
const AE_TITEL = ['Ja, so einstellen', 'Ändern', 'Nein'];
function aendernChoice(plan) {
  return choice(CONFIRM_MARK + ' ' + plan.name + '\n\n' + plan.text + '\n\nSoll ich das so einstellen?', AE_TITEL);
}
function qrChoice(plan) { return confirmChoice({ name: plan.name, vorab: NO_QR }); }
function otherText() { return 'Klar! ' + OTHER_MARK + ' Schreib mir einfach, was du dir wünschst – z. B. ein anderes Ziel, ein anderes Niveau oder mehr bzw. weniger Zeit pro Training.'; }
function noText() { return 'Alles klar, dann trage ich nichts ein. 👍 Wenn du später einen Plan möchtest, schreib mir einfach.'; }

// A-0429: replace=true → Gewicht für einen Plan, der den laufenden ersetzen soll (Mitglied hat „Ja, ersetzen" gesagt).
function weightAsk(name, replace) {
  return 'Für „' + name + '"' + (replace ? ' (' + REPLACE_NOTE + ')' : '') + ' ' + WEIGHT_MARK + '. Schick mir es bitte in kg (z. B. 78). Ich nutze es nur dafür, den Plan in deiner Technogym-App anzulegen.';
}

// A-0429: Rückfrage vor dem Ersetzen. cur = { name|null, bis:'YYYY-MM-DD'|null } aus MyWellness (fehlt → ohne Name/Datum).
function dateDe(ymd) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '')); return m ? m[3] + '.' + m[2] + '.' + m[1] : ''; }
function replaceChoice(cur, neu) {
  cur = cur || {};
  const n = cur.name && cur.name !== 'persönlich' ? ': „' + cur.name + '“' : (cur.name === 'persönlich' ? ': deinen persönlichen Plan' : '');
  const bis = dateDe(cur.bis);
  return choice(REPLACE_MARK + ' in deiner Technogym-App' + n + (bis ? ' (läuft bis ' + bis + ')' : '') + '.\n\n' + REPLACE_NEW + neu + '“ ersetzen? Dein bisheriger Plan ist dann nicht mehr aktiv. Ohne dein „Ja" ändere ich nichts.', [OPT_REPLACE, OPT_KEEP]);
}
function sameText(cur, neu) {
  const bis = dateDe(cur && cur.bis);
  return 'Du hast genau diesen Plan („' + neu + '“) schon in deiner Technogym-App ✅' + (bis ? ' Er läuft noch bis ' + bis + '.' : '') + ' Da muss ich nichts ändern – viel Spaß beim Training! 💪';
}
// A-0432: Zwischenmeldung, bevor der Dienst ~1 Minute braucht.
function waitText(name, replace) { return 'Alles klar 👍 Ich ' + (replace ? 'tausche deinen Plan jetzt gegen' : 'lege jetzt') + ' „' + name + '“' + (replace ? '' : ' in deine Technogym-App') + ' – das dauert etwa eine Minute. Ich melde mich gleich.'; }
function keepText() {
  return 'Alles klar, dein bisheriger Plan bleibt in deiner Technogym-App – ich ändere nichts. 👍 Wenn du später wechseln möchtest, schreib mir einfach.';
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
// A-0576: gemeinsame Ja/Nein-Deutung (Nein zuerst, Verneinung ist nie ein Ja). Form wie ein RegExp, damit pick() sie benutzen kann.
const JaNein = require('./jaNein');
const JN_JA = { test: function (t, roh) { return JaNein.deute(roh == null ? t : roh) === 'ja'; } };
const JN_NEIN = { test: function (t, roh) { return JaNein.deute(roh == null ? t : roh) === 'nein'; } };
function ohneNicht(re) { return { test: function (t) { return re.test(t) && !/\b(nicht|nich|net|kein\w*)\b/.test(t); } }; }   // „lieber nicht Lena“
function pick(text, titles, words) {
  const t = norm(text);
  if (!t || t.length > 40) return -1;
  for (let i = 0; i < titles.length; i++) if (t === norm(titles[i])) return i;
  const n = /^(\d)$/.exec(t);
  if (n && Number(n[1]) >= 1 && Number(n[1]) <= titles.length) return Number(n[1]) - 1;
  for (let i = 0; i < words.length; i++) if (words[i] && words[i].test(t, text)) return i;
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
    const i = pick(text, [OPT_LENA, OPT_TRAINER], [ohneNicht(/\blena\b|selbst|^du$|^ja$/), ohneNicht(/trainer|termin|persoenlich|studio/)]);
    if (i === 0) return { kind: 'who', who: 'lena' };
    if (i === 1) return { kind: 'who', who: 'trainer' };
    return null;
  }
  // A-0429: Antwort auf die Ersetzen-Frage. Neuer Plan = Name hinter „Soll ich ihn durch „" (der alte kann auch im Katalog stehen).
  if (last.indexOf(REPLACE_MARK) >= 0 && last.indexOf(REPLACE_NEW) >= 0) {
    const plan = planInText(KAT, last.slice(last.indexOf(REPLACE_NEW)));
    if (!plan) return null;
    const t = norm(text);
    if (!t || t.length > 40) return null;
    if (t === norm(OPT_KEEP) || t === '2' || JaNein.deute(text) === 'nein' || /^(bitte )?behalt|\bnicht ersetzen\b/.test(t)) return { kind: 'confirm', mode: 'keep', prog: plan.prog, name: plan.name };
    if (t === norm(OPT_REPLACE) || t === '1' || JaNein.deute(text) === 'ja') return { kind: 'confirm', mode: 'replace', prog: plan.prog, name: plan.name };
    return null;
  }
  if (last.indexOf(CONFIRM_MARK) >= 0) {
    const plan = planInText(KAT, last);
    if (!plan) return null;
    if (wantsQr(text)) return { kind: 'confirm', mode: 'qr', prog: plan.prog, name: plan.name };
    // A-0436: „Ja, in meine App" | „Anderen Plan" | „Nein, danke" (alter Knopf „Ja, in Technogym-App" beginnt auch mit „ja")
    const i = pick(text, [OPT_YES, OPT_OTHER, OPT_NO], [JN_JA, /\b(anderen?|andere[rs]?)\b|aender|änder|^andern\b/, JN_NEIN]);
    if (i === 0) return { kind: 'confirm', mode: directOn() ? 'direct' : 'assign', prog: plan.prog, name: plan.name };   // A-0445: Ja gilt auch fürs Ersetzen
    if (i === 1) return { kind: 'confirm', mode: 'other', prog: plan.prog, name: plan.name };
    if (i === 2) return { kind: 'confirm', mode: 'no', prog: plan.prog, name: plan.name };
    return null;
  }
  // Gewichts-Rückfrage bzw. „QR" nach einem Plan-Schritt: auch noch, wenn dazwischen eine Zwischenfrage beantwortet wurde (die letzten 3 Lena-Nachrichten)
  const recent = recentAssistant(history, 3).filter(function (t) { return PLAN_CTX.some(function (m) { return t.indexOf(m) >= 0; }); })[0];
  if (recent) {
    const plan = planInText(KAT, recent);
    if (!plan) return null;
    if (wantsQr(text)) return { kind: 'confirm', mode: 'qr', prog: plan.prog, name: plan.name };
    const kg = recent.indexOf(WEIGHT_MARK) >= 0 ? parseWeight(text) : null;
    if (kg != null) return { kind: 'confirm', mode: recent.indexOf(REPLACE_NOTE) >= 0 ? 'replace' : (directOn() ? 'direct' : 'assign'), prog: plan.prog, name: plan.name, gewicht: kg };   // A-0429: Ja zum Ersetzen gilt weiter; A-0445: Wunsch gilt weiter
    return null;
  }
  return null;
}

// A-0436: Frage nach dem QR-Code („QR", „Kannst du mir den QR-Code schicken?") – kurz, damit normale Sätze nicht hängen bleiben.
function wantsQr(text) { const t = String(text || ''); return t.length <= 80 && /\bqr\b|qr-?code/i.test(t); }

// Neuer Plan-Wunsch (kein laufendes Plan-Gespräch) → Wer-Frage.
function askWho(history, text) {
  if (!whoOn()) return false;
  return PI.detect(text) && !PI.inFlow(history, text);
}

const HINT = {
  lena: 'Das Mitglied hat gewählt, dass DU (Lena) den Plan erstellst. Frag nacheinander per present_options nur, was noch fehlt: Ziel, Niveau, Zeit (30/45/60 Min) – je eine Frage, bereits genannte Angaben nicht erneut. Sind alle drei klar, rufe plan_send auf (das Werkzeug zeigt den Vorschlag selbst, schreib nichts dazu).',
  trainer: 'Das Mitglied möchte den Plan mit einem Trainer erstellen. Buche einen Termin der Art „Trainingsplanung": list_bookable_types → passende Terminart (Trainingsplanung) → find_appointment_slots → present_options mit bis zu 6 freien Zeiten (Label z. B. „Di 05.08. 14:00"). Nach der Wahl book_appointment. Kein plan_send/plan_custom, keine Pläne selbst erstellen.',
};

module.exports = { aendernChoice, AE_TITEL, directOn, OPT_LENA, OPT_TRAINER, OPT_YES, OPT_OTHER, OPT_NO, OTHER_MARK, NO_QR, qrChoice, otherText, noText, wantsQr, OPT_REPLACE, OPT_KEEP, WHO_MARK, CONFIRM_MARK, WEIGHT_MARK, REPLACE_MARK, whoOn, confirmOn, replaceOn, whoChoice, confirmChoice, replaceChoice, sameText, keepText, waitText, weightAsk, route, askWho, parseWeight, HINT, numbered };
