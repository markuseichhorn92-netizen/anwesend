'use strict';
// A-0384: WhatsApp-gerechte Formatierung + gemeinsamer Fit-Inn-Ton für ALLE Antwortwege.
// Reine Textlogik ohne Netz. WhatsApp kennt *fett* (ein Stern), _kursiv_, ~durchgestrichen~; keine Markdown-
// Überschriften, keine Tabellen, keine [Text](Link)-Syntax. Das Modell schreibt trotzdem oft **fett** und
// Nummernlisten – deshalb wird jede Lena-Antwort vor dem Senden einmal zentral bereinigt (waAssistant.ownerReply).

// Regeln für den System-Prompt (waAgent, finn/runtime, Coach). Eine Quelle, damit die Wege nicht auseinanderlaufen.
const STYLE_RULES = [
  'STIL (WhatsApp, Fit-Inn): per „du", freundlich, professionell, knapp (meist 2–4 Sätze, kein Roman), ein Gedanke pro Absatz, höchstens ein Emoji.',
  'FORMAT: *fett* nur mit EINEM Stern (nie **), keine #-Überschriften, keine Tabellen, keine Markdown-Links – Links einfach als Adresse. Aufzählungen mit „•".',
  'AUSWAHL: Wenn du dem Mitglied 2–10 Möglichkeiten zur Wahl stellst (Terminart, Uhrzeit, Ja/Nein), nie als Nummernliste im Text, sondern als Knöpfe (Werkzeug present_options bzw. – nur wenn du keine Werkzeuge hast – der Marker [[antworten: A | B]] am Ende).',
  'FAKTEN: Nenne Preise, Zeiten, Fristen, Termine und Leistungen nur, wenn sie aus einem Werkzeug, den Live-Daten oder dem GESPRÄCHSZUSTAND stammen – nie raten oder ausschmücken. Ist etwas unklar, stell eine kurze Rückfrage oder biete das Team an.',
  'KONTEXT: Beziehe dich auf das, was in diesem Chat gerade passiert ist. Rückfragen zu dem, was du zuletzt gesendet oder erledigt hast („ist der Plan in der App?“, „wann war der Termin?“), beantwortest du direkt anhand des GESPRÄCHSZUSTANDS und des Verlaufs – nicht mit einer Standardantwort oder einem Verweis auf Beratung.',
].join('\n');

// [[antworten: A | B]]-Marker (Lena-Agenten) → Knopf-Optionen; alle übrigen [[…]]-Marker werden entfernt, damit sie nie
// beim Mitglied ankommen (der Aktions-Agent versteht sie nicht, das Modell schreibt sie trotzdem gern).
function takeMarkers(text) {
  const choices = [];
  let t = str(text).replace(/\[\[\s*(?:antworten|optionen|auswahl|choices)\s*:\s*([^\]]*)\]\]/gi, function (m, list) {
    list.split('|').map(function (x) { return x.trim().replace(/^(?:[-–•]\s*|\d{1,2}[.)]\s+(?!\d|(?:jan|feb|m[aä]r|apr|mai|jun|jul|aug|sep|okt|nov|dez|woche|tag|mal)))/i, '').trim(); }).filter(Boolean).forEach(function (x) { if (choices.length < 10 && choices.indexOf(x) < 0) choices.push(x); });
    return '';
  });
  t = t.replace(/\[\[[^\]]*\]\]/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text: t, choices: choices };
}

function str(s) { return String(s == null ? '' : s); }

// Markdown → WhatsApp. Idempotent (zweimal angewendet = gleiches Ergebnis).
function toWhatsApp(text) {
  let t = str(text).replace(/\r\n?/g, '\n');
  // Code-Zäune und Inline-Code: Inhalt behalten, Zeichen weg (WhatsApp zeigt sie als Text)
  t = t.replace(/```[a-z]*\n?([\s\S]*?)```/gi, '$1').replace(/`([^`\n]+)`/g, '$1');
  // Markdown-Links [Text](https://…) → Text: https://…
  t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, function (m, a, u) { return a.trim() === u ? u : (a.trim() + ': ' + u); });
  // Überschriften # … → *…*
  t = t.replace(/^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, function (m, h) { return '*' + h.replace(/\*+/g, '').trim() + '*'; });
  // **fett** / __fett__ → *fett*  (auch ***x***)
  t = t.replace(/\*{2,3}([^*\n]+?)\*{2,3}/g, '*$1*').replace(/__([^_\n]+?)__/g, '_$1_');
  // Listen: „- x" / „* x" → „• x" (Nummernlisten bleiben stehen – sie sind der Rückfall ohne Knöpfe)
  t = t.replace(/^[ \t]*[-*][ \t]+(?=\S)/gm, '• ');
  // Horizontale Linien, HTML-Zeilenumbrüche
  t = t.replace(/^[ \t]*([-*_]){3,}[ \t]*$/gm, '').replace(/<br\s*\/?>/gi, '\n');
  // Tabellen-Zeilen (| a | b |) → „a · b"; Trennzeile (|---|---|) fällt weg
  t = t.replace(/^[ \t]*\|[ \t:|-]*-[ \t:|-]*\|[ \t]*\n?/gm, '');
  t = t.replace(/^\s*\|(.+)\|\s*$/gm, function (m, row) {
    const cells = row.split('|').map(function (c) { return c.trim(); }).filter(Boolean);
    return cells.every(function (c) { return /^:?-{2,}:?$/.test(c); }) ? '' : cells.join(' · ');
  });
  t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  // A-0428: ausgedachte Plan-Links/QR-Codes (nicht im Katalog) nie an Mitglieder schicken.
  try { t = require('./waTrainingsplan').scrubPlanLinks(t).text; } catch (e) {}
  return t;
}

// Endet der Text mit einer Nummernliste (2–10 Punkte) nach einer Frage? → { body, options } für Knöpfe.
// Nur wenn jede Option knopftauglich ist (WhatsApp: Titel ≤ 20 Zeichen bei bis zu 3, sonst ≤ 24).
function trailingChoices(text) {
  const lines = str(text).replace(/\r\n?/g, '\n').split('\n');
  let i = lines.length - 1;
  while (i >= 0 && !lines[i].trim()) i--;
  const items = [];
  while (i >= 0) {
    const m = /^\s*(\d{1,2})[.)]\s+(\S.*?)\s*$/.exec(lines[i]);
    if (!m) break;
    items.unshift({ n: Number(m[1]), t: m[2].replace(/\*+/g, '').trim() });
    i--;
  }
  if (items.length < 2 || items.length > 10) return null;
  if (items.some(function (it, k) { return it.n !== k + 1; })) return null;
  const lim = items.length > 3 ? 24 : 20;
  if (items.some(function (it) { return !it.t || it.t.length > lim; })) return null;
  const body = lines.slice(0, i + 1).join('\n').trim();
  if (!body || !/[?:]\s*$/.test(body.split('\n').filter(Boolean).pop() || '')) return null;
  return { body: body, options: items.map(function (it, k) { return { id: 'opt_' + (k + 1), title: it.t }; }) };
}

// Prüfungen für Tests und die Qualitätskontrolle (modellunabhängig): Verstöße gegen das WhatsApp-Format.
function violations(text) {
  const t = str(text);
  const v = [];
  if (/\*\*/.test(t)) v.push('doppelter Stern');
  if (/^[ \t]{0,3}#{1,6}\s/m.test(t)) v.push('Markdown-Überschrift');
  if (/\[[^\]\n]+\]\(https?:/.test(t)) v.push('Markdown-Link');
  if (/^\s*\|.+\|\s*$/m.test(t)) v.push('Tabelle');
  if (/^[ \t]*[-*][ \t]+\S/m.test(t)) v.push('Strich-/Sternliste');
  if (/```/.test(t)) v.push('Code-Block');
  return v;
}

module.exports = { STYLE_RULES, toWhatsApp, trailingChoices, violations, takeMarkers };
