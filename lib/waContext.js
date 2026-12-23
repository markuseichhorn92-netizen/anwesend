'use strict';
// A-0384: EIN Gesprächs-Zustand je WhatsApp-Mitglied, den alle Antwortwege lesen und schreiben
// (Aktions-Agent waAgent, Lena-Agenten finn/runtime, Coach, feste Abläufe in waAssistant).
// Vorher kannte jeder Weg nur den Verlauf (letzte 8 Nachrichten) – was Lena gesendet oder erledigt hatte
// (Plan, Termin, Link) und welche Frage gerade offen war, ging beim Wechsel zwischen den Wegen verloren.
//
// Gespeichert (KV, 48 h, nur Steuerdaten – keine Gesundheitsdaten, keine Nummern):
//   open   – die zuletzt gestellte Frage mit Knöpfen { label, body, options[], free, resume, at }
//   parked – eine durch eine freie Frage unterbrochene Frage (wird nach der Antwort zum Weitermachen angeboten)
//   recent – zuletzt gesendete/erledigte Inhalte [{ kind, text, at }] (max. 8)
// Alle Funktionen werfen nie; ohne KV bleibt der Zustand leer und der Verlauf trägt wie bisher.

const KV = require('./finn/kv');

const TTL = 48 * 3600;
const RECENT_MAX = 8;
const OPEN_MAX_AGE = 3 * 3600 * 1000;   // eine offene Frage gilt 3 h
const RESUME_YES = 'Ja, weiter';
const RESUME_NO = 'Später';

const keyOf = (memberId) => 'wactx:m:' + String(memberId);
const empty = () => ({ open: null, parked: null, recent: [] });

async function load(memberId) {
  if (memberId == null) return empty();
  try {
    const v = await KV.getJSON(keyOf(memberId));
    if (!v || typeof v !== 'object') return empty();
    return { open: v.open || null, parked: v.parked || null, recent: Array.isArray(v.recent) ? v.recent : [], neu: Number(v.neu) || 0 };
  } catch (e) { return empty(); }
}
async function save(memberId, st) {
  if (memberId == null) return false;
  try { await KV.set(keyOf(memberId), { open: st.open || null, parked: st.parked || null, recent: (st.recent || []).slice(-RECENT_MAX), neu: Number(st.neu) || 0 }, TTL); return true; } catch (e) { return false; }
}

// A-0446 (Markus 18.12.: „Ich will, dass man neue Gespräche starten kann“): „neu“ / „neues Gespräch“ setzt den
// Gesprächs-Zustand zurück; der Verlauf davor geht nicht mehr ans Modell (buildHistory mit Zeitpunkt `neu`).
const NEU_RE = /^\s*(neu|neustart|reset|neues?\s+(gespr(?:ä|ae|a)ch|thema|chat)|neu\s+(anfangen|starten|beginnen)|von\s+vorne?(\s+(anfangen|beginnen))?|nochmal\s+von\s+vorne?)\s*[.!]*\s*$/i;
function istNeu(text) { return NEU_RE.test(String(text || '')); }
async function neuStart(memberId, now) {
  return save(memberId, { open: null, parked: null, recent: [], neu: now || Date.now() });
}

// Was ist das für ein Ablauf? (für „Sollen wir bei … weitermachen?")
function labelFor(body, options) {
  const t = String(body || '') + ' ' + (options || []).join(' ');
  if (/trainingsplan|plan\b|technogym|niveau|\bziel\b/i.test(t)) return 'deinem Trainingsplan';
  if (/begleit|mitbring/i.test(t)) return 'der Begleitperson';
  if (/stornier|absag/i.test(t)) return 'der Terminabsage';
  if (/probetraining|termin|\buhr|slot|buchen|buchung/i.test(t)) return 'deiner Terminbuchung';
  return 'dem, was wir gerade besprochen haben';
}

// A-0464 (18.12. 10:36: „Sollen wir bei betreuung weitermachen?“): technische Ablauf-Namen bekommen einen Satzteil in Alltagssprache.
const ABLAUF_TEXT = { betreuung: 'deinen Start-Fragen', kennenlernen: 'dem Kennenlern-Fragebogen', code: 'der Code-Abfrage', plan: 'deinem Trainingsplan', storno: 'deinem Termin', termin: 'deiner Terminbuchung', empfehlung: 'der Einladung', bewertung: 'der Bewertung' };
function ablaufLabel(label) {
  const l = String(label || '').trim(); if (!l) return '';
  if (ABLAUF_TEXT[l.toLowerCase()]) return ABLAUF_TEXT[l.toLowerCase()];
  return /^[a-z_-]+$/.test(l) ? 'dem, was wir gerade besprochen haben' : l;   // ein technischer Bezeichner ohne Leerzeichen → neutraler Text
}

// opts.frage (A-0571): kurze Fassung der Frage – nur sie wird später wiederholt, nie der Hinweistext davor.
// Lena hat eine Frage mit Knöpfen gestellt → merken. opts.free: auch freie Kurzantworten (Zahl, Wort) gelten als Antwort.
async function setOpen(memberId, body, options, opts) {
  opts = opts || {};
  const st = await load(memberId);
  const titles = (options || []).map((o) => String((o && o.title) || o || '')).filter(Boolean);
  const tech = /^[a-z_-]+$/i.test(String(opts.label || '').trim()) ? String(opts.label).trim().toLowerCase() : '';   // A-0463: technischer Ablauf-Name für die Weiche, label bleibt Alltagssprache (A-0464)
  st.open = { label: ablaufLabel(opts.label) || labelFor(body, titles), ablauf: tech, body: String(opts.frage || body || '').slice(0, 600), options: titles.slice(0, 10), free: !!opts.free, resume: !!opts.resume, at: Date.now() };
  if (!opts.resume) st.parked = null;   // neue eigene Frage ersetzt eine alte Unterbrechung
  await save(memberId, st);
  return st.open;
}
async function clearOpen(memberId) {
  const st = await load(memberId);
  if (!st.open) return;
  st.open = null; await save(memberId, st);
}

// Zuletzt gesendeten/erledigten Inhalt festhalten (Plan, Termin, Link …).
async function note(memberId, kind, text, data) {
  if (memberId == null || !text) return false;
  const st = await load(memberId);
  const tx = String(text).slice(0, 260);
  st.recent = (st.recent || []).filter((r) => !(r.kind === kind && r.text === tx));
  st.recent.push({ kind: String(kind || 'info').slice(0, 30), text: tx, at: Date.now(), data: data && typeof data === 'object' ? data : undefined });
  await save(memberId, st);
  return true;
}

function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[„“"”.!,?:;]+/g, ' ').replace(/\s+/g, ' ').trim(); }
const YESNO = /^(ja|jo|jep|nein|ne|nee|nope|ok|okay|klar|gerne|gern|bitte|passt|stimmt|genau|abbrechen|stop|doch|nicht)\b/;

// Ist die Nachricht eine Antwort auf die offene Frage? (Knopf-Titel, Nummer, Ja/Nein, kurze Aussage)
function answersOpen(text, open) {
  if (!open) return false;
  const t = norm(text);
  if (!t) return true;
  const opts = (open.options || []).map(norm);
  if (opts.indexOf(t) >= 0) return true;
  const n = /^([1-9]|10)$/.exec(t);
  if (n && Number(n[1]) <= opts.length) return true;
  if (t.length >= 4 && opts.some((o) => o.indexOf(t) >= 0 || (o.length >= 6 && t.indexOf(o) >= 0))) return true;
  if (YESNO.test(t) && t.split(' ').length <= 4) return true;
  if (open.free && t.length <= 40 && !/\?/.test(String(text))) return true;
  // Kurze Aussage ohne Fragezeichen (Ziel, Niveau, Zeit, Tag …) beantwortet die offene Frage fast immer
  if (!/\?/.test(String(text)) && t.split(' ').length <= 3) return true;
  return false;
}

// A-0427: Angetippter Knopf/Listeneintrag, von dem nur die interne ID ankam („finn:q:0“ 0-basiert, „opt_1“ 1-basiert)
// → Titel der Option aus der offenen Frage. Sonst null (dann bleibt der Text, wie er ist).
const CHOICE_ID = /^\s*(?:finn:q:(\d{1,2})|opt_(\d{1,2}))\s*$/;
function choiceTitle(text, open) {
  const m = CHOICE_ID.exec(String(text || ''));
  if (!m || !open || !Array.isArray(open.options)) return null;
  const i = m[1] != null ? parseInt(m[1], 10) : parseInt(m[2], 10) - 1;
  return i >= 0 && open.options[i] ? String(open.options[i]) : null;
}

// Freie Frage? (Fragezeichen oder Fragewort am Anfang, mindestens 3 Wörter)
function looksLikeQuestion(text) {
  const raw = String(text || '').trim();
  if (raw.split(/\s+/).length < 3) return false;
  if (/\?/.test(raw)) return true;
  // A-0463: auch „habt ihr …“, „könnt ihr …“, „seid ihr …“, „gibts …“ (vorher nur Einzahl-Formen)
  return /^(was|wie|wo|wann|warum|wieso|weshalb|wer|welche[rsmn]?|kann|kannst|k[oö]nnt|k[oö]nnte[n]?|ist|sind|gibts?|hab|habe|habt|hast|haben|muss|m[uü]ssen|darf|d[uü]rfen|d[uü]rft|wird|werden|w[aä]re|steht|geht|brauche|brauch|seid|bist|bietet|machst|macht)\b/i.test(norm(raw));
}

// Unterbricht die Nachricht eine offene Frage? (Zustand + Text → ja/nein)
function isInterruption(st, text, now) {
  const o = st && st.open;
  if (!o || o.resume) return false;
  if ((now || Date.now()) - (o.at || 0) > OPEN_MAX_AGE) return false;
  if (answersOpen(text, o)) return false;
  return looksLikeQuestion(text);
}

function ago(at, now) {
  const m = Math.max(0, Math.round(((now || Date.now()) - at) / 60000));
  if (m < 1) return 'gerade eben';
  if (m < 60) return 'vor ' + m + ' Min.';
  const h = Math.round(m / 60);
  return h < 24 ? ('vor ' + h + ' Std.') : ('vor ' + Math.round(h / 24) + ' Tg.');
}

// Textblock für ALLE Modell-Prompts. opts: { voice, now }
function render(st, opts) {
  opts = opts || {};
  const now = opts.now || Date.now();
  const lines = [];
  const o = st && st.open;
  if (o && !o.resume && now - (o.at || 0) <= OPEN_MAX_AGE) {
    let festAblauf = false; try { festAblauf = require('./waVerstehen').fest(o.ablauf || o.label); } catch (e) {}   // A-0463
    lines.push('• OFFENE FRAGE (' + ago(o.at, now) + ', ' + o.label + '): „' + String(o.body).replace(/\s+/g, ' ').slice(0, 220) + '“ – Knöpfe: ' + (o.options || []).join(' | ') + '. '
      + 'Antwortet das Mitglied darauf, mach genau an dieser Stelle weiter. Stellt es stattdessen eine andere Frage, beantworte nur diese – stell die offene Frage NICHT selbst noch einmal und schreib keine Antwort-Marker; das System hängt danach das Angebot an, weiterzumachen.'
      // A-0463 (18.12.: nach einer freien Antwort erfand das Modell eigene „Frage 7/13 …“ und führte den Fragebogen am Code vorbei weiter)
      + (festAblauf ? ' Diese Fragerunde führt das SYSTEM: Erfinde KEINE eigenen Fragen dieser Runde (kein „Frage X/13“), zähle nichts durch und wiederhole die offene Frage nicht – nach deiner Antwort stellt das System sie selbst wieder.' : ''));
  }
  const rec = (st && st.recent || []).filter((r) => now - r.at < 48 * 3600 * 1000).slice(-RECENT_MAX);
  if (rec.length) {
    lines.push('• ZULETZT GESENDET/ERLEDIGT (neueste zuletzt):');
    rec.forEach((r) => lines.push('   – ' + ago(r.at, now) + ': ' + r.text));
    lines.push('   Fragt das Mitglied dazu etwas („ist das schon in der App?“, „wann war das?“, „kannst du das nochmal schicken?“), antworte konkret mit diesen Angaben.');
  }
  if (opts.voice) lines.push('• Die aktuelle Nachricht ist eine SPRACHNACHRICHT (automatische Abschrift, kann Hörfehler enthalten). Antworte so, als hättest du sie gehört – nenne die Abschrift nicht. Bei unklaren Wörtern oder Zahlen kurz nachfragen statt raten.');
  if (!lines.length) return '';
  return 'GESPRÄCHSZUSTAND (vom System geführt, verlässlicher als der Verlauf):\n' + lines.join('\n');
}

// A-0463: die offene Frage, wenn sie noch gilt (frisch, kein Weitermachen-Angebot) – sonst null.
function offeneFrage(st, now) {
  const o = st && st.open;
  if (!o || o.resume) return null;
  if ((now || Date.now()) - (o.at || 0) > OPEN_MAX_AGE) return null;
  return o.ablauf ? Object.assign({}, o, { label: o.ablauf }) : o;
}

function resumeOffer(parked) {
  const label = (parked && parked.label) || 'dem, was wir gerade besprochen haben';
  return { text: 'Sollen wir bei ' + label + ' weitermachen?', options: [RESUME_YES, RESUME_NO] };
}

// Nach einer Unterbrechung: Frage merken, damit „Ja, weiter" sie erneut stellen kann.
async function park(memberId) {
  const st = await load(memberId);
  if (!st.open || st.open.resume) return null;
  st.parked = st.open;
  await save(memberId, st);
  return st.parked;
}
async function takeParked(memberId) {
  const st = await load(memberId);
  const p = st.parked || null;
  if (p) { st.parked = null; st.open = null; await save(memberId, st); }
  return p;
}

module.exports = { istNeu, neuStart, CHOICE_ID, choiceTitle, load, save, setOpen, clearOpen, note, render, answersOpen, looksLikeQuestion, isInterruption, offeneFrage, resumeOffer, park, takeParked, labelFor, ablaufLabel, RESUME_YES, RESUME_NO, OPEN_MAX_AGE, TTL };
