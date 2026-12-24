'use strict';
// A-0470 Antwort-Knöpfe (Markus 18.12.2026 ~22:25: „wenn Lena passende Antwortvorschläge mitliefert, ist es dem Kunden einfacher
// und besser zu antworten und kann sich Lena doch schon mal auf die Antwortmöglichkeiten vorbereiten … Und wenn der Kunde
// trotzdem mit einer eigenen Nachricht antwortet, dann geht es halt den normalen Lauf.“)
//
// 1. Absicherung: Stellt Lena eine Rückfrage OHNE Marker [[antworten: …]], ergänzt das System passende Knöpfe –
//    zuerst feste Vorschläge je Thema (ohne Modell), sonst EIN kurzer Modellaufruf (Werkzeug „knoepfe“, Zeitlimit).
//    Keine Knöpfe bei reinen Infos und bei Eingabe-Fragen (Name, Nummer, E-Mail, Datum, Code, freie Beschreibung).
// 2. Vorbereitung: Zu jeder angebotenen Option merkt sich das System den nächsten Schritt (KV, 2 h, einmalig):
//      antwort   – feste Antwort ohne Modell (z. B. „Nein, danke“ auf ein Angebot)
//      team      – direkt die Übergabe ans Team
//      werkzeug  – Hinweis an das Modell: welches Werkzeug mit welchen Angaben als Nächstes dran ist; Mitgliedsdaten vorgeladen
//      nachricht – der Knopf-Titel geht ohne Deutung direkt weiter
//    Knopf gedrückt (ID, exakter Titel oder Nummer) → genau dieser Schritt. Eigener Text → normaler Weg, Vorbereitung verworfen.
// 24-h-Fenster: außerhalb schickt studioReply die Auswahl als nummerierten Text (keine Knöpfe), hier wird dann nichts nachgeneriert.
// Schalter WA_ANTWORT_KNOEPFE=1 (Standard aus). Wirft nie.

const KV = require('./finn/kv');

const TTL_S = 2 * 3600;                 // Vorbereitung gilt 2 h
const MAX_OPT = 4, MAX_LEN = 20;        // Quick-Reply: höchstens 20 Zeichen je Titel
const KEY = (id) => 'waknopf:m:' + String(id);

function on() { return process.env.WA_ANTWORT_KNOEPFE === '1'; }
function zeitMs() { const n = Number(process.env.WA_KNOEPFE_MS); return n > 0 ? Math.max(300, Math.min(10000, n)) : 5000; }

// Regel für die Prompts (runtime + waAgent), nur mit Schalter.
const REGEL = 'ANTWORT-KNÖPFE (immer): Stellst du eine Rückfrage oder bietest du eine Wahl an (Ja/Nein, Terminart, Tag, Uhrzeit, Ziel, Erfahrung, Häufigkeit, Gründe …), '
  + 'hänge IMMER die passenden Antworten als Marker ans Ende: [[antworten: Option 1 | Option 2 | Option 3]] – 2 bis 4 Optionen, je höchstens 20 Zeichen, '
  + 'so formuliert, dass die Person sie wörtlich zurückschicken kann (z. B. Ja/Nein-Frage: [[antworten: Ja, gerne | Nein, danke]]). '
  + 'Zähl die Optionen im Text nicht noch einmal auf. Keine Knöpfe bei reinen Infos und wenn du nach Name, Nummer, E-Mail, Datum, Code oder einer freien Beschreibung fragst. '
  + 'Antwortet die Person mit eigenem Text statt Knopf, geh ganz normal darauf ein.';

function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[„“"”’'`´]/g, '').replace(/[^\p{L}\p{N}+ ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
function ohneMarker(t) { return String(t || '').replace(/\[\[[^\]]*\]\]/g, '').trim(); }

// Die eigentliche Frage = letzter Satz mit „?“ im letzten Absatz (danach höchstens Emoji/Satzzeichen).
function letzteFrage(text) {
  const t = ohneMarker(text);
  if (!t) return '';
  const abs = t.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const last = abs[abs.length - 1] || '';
  if (!/\?[\s\p{Extended_Pictographic}‍️.!)]*$/u.test(last)) return '';
  const saetze = last.split(/(?<=[.!?])\s+/);
  for (let i = saetze.length - 1; i >= 0; i--) if (/\?/.test(saetze[i])) return saetze[i].trim();
  return '';
}

// Eingabe-Fragen: hier helfen keine Knöpfe (die Antwort ist ein Wert, kein Wahl-Ergebnis).
const EINGABE = /\b(vorname|nachname|name|handynummer|telefonnummer|nummer|mitgliedsnummer|e-?mail|mailadresse|adresse|geburtsdatum|geboren|code|iban|passwort|wie hei(ss|ß)t|beschreib\w*|erz(ä|ae)hl\w* (mir|uns)|schilder\w*|was genau|worum geht|wie kann ich (dir )?helfen|was kann ich (f(ü|ue)r dich )?tun)\b/i;

// Thema-Tabelle: Erkennungsmuster der Frage → Standard-Knöpfe (allgemeine Antworten, nichts Erfundenes)
const THEMEN = [
  { re: /\b(wie oft|wie viele tage|tage (pro|die|in der) woche|mal (pro|die|in der) woche)\b/i, opt: ['1–2× pro Woche', '3× pro Woche', '4× oder öfter'] },
  { re: /\b(trainingserfahrung|erfahrung|einsteiger|anf(ä|ae)nger\w*|fortgeschritten\w*|schon mal trainiert|vorher trainiert)\b/i, opt: ['Einsteiger', 'Etwas Erfahrung', 'Erfahren'] },
  { re: /\b(dein (\w*)ziel|deine (\w*)ziele|welches ziel|was m(ö|oe)chtest du erreichen|was willst du erreichen)\b/i, opt: ['Abnehmen', 'Muskelaufbau', 'Fitter werden', 'Rücken stärken'] },
  { re: /\b(tageszeit|welche uhrzeit|um wie viel uhr|wann passt|wann hast du zeit|wann (m(ö|oe)chtest|willst|kannst|w(ü|ue)rdest|trainierst|kommst|gehst) du|wann du)\b/i, opt: ['Vormittags', 'Nachmittags', 'Abends'] },
  { re: /\b(welcher tag|welchen tag|an welchem tag|welcher wochentag)\b/i, opt: ['Heute', 'Morgen', 'Diese Woche'] },
  { re: /\b(wie viel zeit hast du|wie lange (m(ö|oe)chtest|willst|kannst) du)\b/i, opt: ['30 Minuten', '45 Minuten', '60 Minuten'] },
  { re: /\b(hat (es|das) (dir )?geholfen|war das hilfreich|passt das( so)?|ist das ok(ay)?|konnte ich (dir )?helfen)\b/i, opt: ['Ja, passt', 'Nein, noch nicht'] },
  { re: /\b(noch (eine|weitere) frage\w*|sonst noch|noch etwas|kann ich (dir )?noch)\b/i, opt: ['Ja, eine Frage', 'Nein, alles klar'] },
];
// Ja/Nein-Fragen (Verb vorne) und Angebote (Lena würde etwas tun)
const JANEIN = /^(m(ö|oe)chtest|willst|magst|soll|sollen|darf|d(ü|ue)rfen|kann|kannst|k(ö|oe)nnen|hast|bist|ist|gibt|passt|w(ü|ue)rdest|w(ä|ae)re|f(ü|ue)hlst|nimmst|kommst|trainierst|brauchst|wei(ss|ß)t|hattest|warst|wollen|habt|hilft|reicht|geht)\b/i;
const ANGEBOT = /\b(interessiert dich|interessierst du dich|h(ä|ae)ttest du (lust|interesse)|soll ich|sollen wir|darf ich|m(ö|oe)chtest du,? dass ich|magst du,? dass ich|kann ich dir .{0,40}(schicken|senden|buchen|eintragen|zeigen|reservieren)|(m(ö|oe)chtest|willst|magst) du .{0,50}(buchen|haben|bekommen|vereinbaren|anmelden|ausprobieren|zugeschickt|termin|plan|kommen))/i;

function oderOptionen(frage) {
  // „Lieber vormittags oder abends?“ / „Geräte, Freihanteln oder beides?“ → Teile als Knöpfe (nur kurz und eindeutig)
  let q = frage.replace(/\?.*$/, '').replace(/^.*(?::|\s[–—-])\s*/, '').trim();
  if (!/\soder\s/i.test(q)) return null;
  // „Hast du Beschwerden oder Verletzungen?“ ist eine Ja/Nein-Frage – Verb vorne nur mit „lieber/eher“ als Wahl
  if (verbVorn(q) && !/\b(lieber|eher|bevorzugst)\b/i.test(q)) return null;
  q = q.replace(/^(m(ö|oe)chtest|willst|magst|trainierst|bist|hast|w(ä|ae)re|passt|bevorzugst|nimmst)\s+du\s+(es\s+|dir\s+)?/i, '').replace(/^(lieber|eher)\s+/i, '');
  const teile = q.split(/\s*,\s*|\s+oder\s+/i).map((x) => x.replace(/^(lieber|eher|doch|vielleicht)\s+/i, '').trim()).filter(Boolean);
  if (teile.length) teile[teile.length - 1] = teile[teile.length - 1].replace(/\s+(trainieren|kommen|machen|nehmen|haben|starten|anfangen)$/i, '');
  if (teile.length < 2 || teile.length > MAX_OPT) return null;
  if (teile.some((x) => x.length > MAX_LEN || x.split(' ').length > 3)) return null;
  return teile.map((x) => x.charAt(0).toUpperCase() + x.slice(1));
}
function verbVorn(f) { return JANEIN.test(String(f).replace(/^[^\p{L}]+/u, '')); }

/** Art der Rückfrage: null (keine Frage) | 'eingabe' | 'oder' | 'thema' | 'angebot' | 'janein' | 'offen' */
function art(text) {
  const f = letzteFrage(text);
  if (!f) return null;
  // „Wie kann ich dir helfen – interessierst du dich für ein Probetraining?“: zählt der Teil nach dem Gedankenstrich
  const tail = (f.split(/\s[–—]\s/).pop() || f).trim();
  if (tail !== f && !/\soder\s/i.test(tail)) { if (ANGEBOT.test(tail)) return 'angebot'; if (verbVorn(tail)) return 'janein'; }
  if (EINGABE.test(f)) return 'eingabe';
  if (oderOptionen(f)) return 'oder';
  if (THEMEN.some((t) => t.re.test(f))) return 'thema';
  if (ANGEBOT.test(f)) return 'angebot';
  if (verbVorn(f)) return 'janein';
  return 'offen';
}

/** Feste Knöpfe je Thema (ohne Modell) – [] wenn nichts Sicheres passt. */
function standardOptionen(text) {
  const a = art(text);
  if (!a || a === 'eingabe' || a === 'offen') return [];
  const f = letzteFrage(text);
  if (a === 'oder') return oderOptionen(f);
  if (a === 'thema') return THEMEN.find((t) => t.re.test(f)).opt.slice();
  return a === 'angebot' ? ['Ja, gerne', 'Nein, danke'] : ['Ja', 'Nein'];
}

const TOOL = {
  name: 'knoepfe',
  description: 'Antwort-Knöpfe zu Lenas Rückfrage',
  input_schema: { type: 'object', properties: { optionen: { type: 'array', items: { type: 'string' }, description: '2–4 kurze Antworten (je höchstens 20 Zeichen), die die Person wörtlich zurückschicken kann. Leer, wenn die Frage eine freie Eingabe braucht.' } }, required: ['optionen'] },
};
const SYSTEM = 'Du schlägst für eine WhatsApp-Rückfrage des Fitnessstudios Fit-Inn Trier passende Antwort-Knöpfe vor. '
  + 'Regeln: 2–4 Optionen, je höchstens 20 Zeichen, Deutsch, aus Sicht der antwortenden Person, keine Emojis. '
  + 'Nur Antworten, die zur Frage passen und nichts versprechen (keine Preise, Zeiten oder Leistungen erfinden). '
  + 'Braucht die Frage eine freie Eingabe (Name, Nummer, Datum, Beschreibung), gib eine leere Liste zurück.';

function sauber(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((x) => {
    const t = String(x == null ? '' : x).replace(/[\r\n]+/g, ' ').replace(/^(?:[-–•]\s*|\d{1,2}[.)]\s+(?!\d|(?:jan|feb|m[aä]r|apr|mai|jun|jul|aug|sep|okt|nov|dez|woche|tag|mal)))/i, '').replace(/\s+/g, ' ').trim();
    if (t && t.length <= MAX_LEN && out.length < MAX_OPT && !out.some((o) => norm(o) === norm(t))) out.push(t);
  });
  return out.length >= 2 ? out : [];
}

/** Kurzer Nachgenerier-Schritt per Modell (Zeitlimit) → [] bei Ausfall. */
async function nachgenerieren(text, verlauf) {
  const AI = require('./ai');
  if (!AI.hasAI) return [];
  const v = (Array.isArray(verlauf) ? verlauf : []).slice(-4).map((h) => (h.role === 'user' ? 'Mitglied' : 'Lena') + ': ' + String(h.text || '').replace(/\s+/g, ' ').slice(0, 200)).join('\n');
  const anfrage = { system: SYSTEM, messages: [{ role: 'user', content: (v ? 'VERLAUF:\n' + v + '\n\n' : '') + 'RÜCKFRAGE VON LENA:\n' + ohneMarker(text).slice(-600) }],
    tools: [TOOL], tool_choice: { type: 'tool', name: 'knoepfe' }, maxTokens: 150, temperature: 0, model: process.env.WA_KNOEPFE_MODELL || undefined };
  let timer = null;
  try {
    const aufruf = async () => {
      let r0 = await AI.messagesRaw(anfrage).catch(() => null);
      // Bedrock drosselt direkt nach Lenas Antwort oft (wie A-0463) → einmal kurz nachfassen, das Zeitlimit läuft weiter
      if (r0 && !r0.ok && /throttl|429|too\s*many/i.test(String(r0.error || '') + String(r0.status || ''))) { await new Promise((res) => setTimeout(res, 900)); r0 = await AI.messagesRaw(anfrage).catch(() => null); }
      return r0;
    };
    const r = await Promise.race([
      aufruf(),
      new Promise((res) => { timer = setTimeout(() => res(null), zeitMs()); }),
    ]);
    if (!r || !r.ok) return [];
    const tu = (r.content || []).find((b) => b && b.type === 'tool_use' && b.name === 'knoepfe');
    return sauber(tu && tu.input && tu.input.optionen);
  } catch (e) { return []; } finally { if (timer) clearTimeout(timer); }
}

/**
 * Knöpfe für eine Lena-Nachricht ohne Marker ergänzen.
 * o: { verlauf, fensterOffen (false = außerhalb 24 h → nichts nachgenerieren), modell (false = nur Standard) }
 * → { optionen: string[], quelle: 'standard'|'modell'|null, art }
 */
async function ergaenzen(text, o) {
  o = o || {};
  const a = art(text);
  if (!on() || !a || a === 'eingabe') return { optionen: [], quelle: null, art: a };
  const st = standardOptionen(text);
  if (st.length >= 2) return { optionen: st, quelle: 'standard', art: a };
  if (o.fensterOffen === false || o.modell === false) return { optionen: [], quelle: null, art: a };
  const m = await nachgenerieren(text, o.verlauf);
  return { optionen: m, quelle: m.length ? 'modell' : null, art: a };
}

// ── Vorbereitung je Option ──
const RX = {
  team: /\b(team|mensch|mitarbeiter\w*|kollege\w*|r(ü|ue)ckruf|anrufen)\b/i,
  ablehnen: /^(nein|ne|nee|nein danke|spater|lieber nicht|erstmal nicht|jetzt nicht|nicht notig|danke nein)\b/,
  termin: /\b(termin\w*|probetraining|einf(ü|ue)hrung\w*|trainingsplanung|buchen|heute|morgen|(ü|ue)bermorgen|diese woche|n(ä|ae)chste woche|vormittags?|nachmittags?|abends?|morgens|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|\d{1,2}(:\d{2})? ?uhr)\b/i,
  vertrag: /\b(vertrag\w*|k(ü|ue)ndig\w*|laufzeit|ruhezeit|pause|beitrag|tarif)\b/i,
  werte: /\b(werte|inbody|k(ö|oe)rperanalyse|kraftwerte|messung)\b/i,
  plan: /\b(trainingsplan|plan|(ü|ue)bungen|freihantel\w*|split|ganzk(ö|oe)rper)\b/i,
};
const TXT = {
  ablehnen: 'Alles klar – sag einfach Bescheid, wenn du es dir anders überlegst. 🙂',
  team: 'Ich möchte bitte mit jemandem aus dem Team sprechen.',
};

/** Nächster Schritt für eine Option (rein, ohne Netz). frage = Lenas Frage, a = art(frage). */
function schrittFuer(titel, frage, a) {
  const t = String(titel || '').trim();
  if (RX.team.test(t)) return { art: 'team', text: TXT.team };
  const nein = RX.ablehnen.test(norm(t));
  if (nein && (a || art(frage)) === 'angebot') return { art: 'antwort', text: TXT.ablehnen };
  if (nein) return { art: 'nachricht' };
  const f = letzteFrage(frage) + ' ' + t;
  if (RX.termin.test(f)) return { art: 'werkzeug', werkzeug: 'find_appointment_slots', args: { wunsch: t }, vorladen: 'mitglied' };
  if (RX.vertrag.test(f)) return { art: 'werkzeug', werkzeug: 'get_contract', args: {}, vorladen: 'mitglied' };
  if (RX.werte.test(f)) return { art: 'werkzeug', werkzeug: 'koerperanalyse_verlauf', args: {}, vorladen: null };
  if (RX.plan.test(f)) return { art: 'werkzeug', werkzeug: 'plan_send', args: { wunsch: t }, vorladen: null };
  return { art: 'nachricht' };
}

// Vorgeladene Mitgliedsdaten (Vertrag, Termine, Besuche) – nur im Prozess, 10 Min.
const vorrat = new Map();
const VORRAT_MS = 10 * 60 * 1000;
async function vorladen(memberId) {
  if (memberId == null || /^wa/i.test(String(memberId))) return false;
  const k = String(memberId); const alt = vorrat.get(k);
  if (alt && Date.now() - alt.at < VORRAT_MS) return true;
  try {
    const Coach = require('../api/member/coach');
    const d = await Coach.memberDetails(memberId);
    if (d && d.text) { vorrat.set(k, { text: String(d.text), at: Date.now() }); return true; }
  } catch (e) {}
  return false;
}
function vorgeladen(memberId) {
  const k = String(memberId); const v = vorrat.get(k);
  if (!v) return null;
  if (Date.now() - v.at >= VORRAT_MS) { vorrat.delete(k); return null; }
  return v.text;
}

// Optionen, die nicht zu Lenas freier Frage gehören (Bestätigen/Abbrechen, Weitermachen) → nicht vorbereiten
const FREMD_ID = /^(finn:(ok|no):|wa:resume:)/;

/**
 * Angebotene Optionen + vorbereitete Schritte merken (2 h). options: [{id,title}] wie an ownerChoice.
 * meta: { fest, resume } – feste Abläufe (Kennenlernen, Betreuung, Code …) führen ihre Knöpfe selbst → nicht merken.
 */
async function merken(memberId, frage, options, meta) {
  meta = meta || {};
  if (!on() || memberId == null) return null;
  const op = (Array.isArray(options) ? options : []).filter((o) => o && o.title && !FREMD_ID.test(String(o.id || '')));
  if (meta.fest || meta.resume || op.length < 2) { await vergessen(memberId); return null; }
  const a = art(frage);
  const eintrag = { at: Date.now(), frage: ohneMarker(frage).slice(0, 400), optionen: op.slice(0, 10).map((o, i) => ({ id: String(o.id || ('opt_' + (i + 1))), title: String(o.title).slice(0, 40), schritt: schrittFuer(o.title, frage, a) })) };
  try { await KV.set(KEY(memberId), eintrag, TTL_S); } catch (e) { return null; }
  if (eintrag.optionen.some((x) => x.schritt.vorladen === 'mitglied')) vorladen(memberId).catch(() => {});
  return eintrag;
}
async function laden(memberId) {
  try { const v = await KV.getJSON(KEY(memberId)); return v && Array.isArray(v.optionen) ? v : null; } catch (e) { return null; }
}
async function vergessen(memberId) { try { await KV.del(KEY(memberId)); } catch (e) {} }

/**
 * Eingehende Nachricht gegen die vorbereiteten Optionen prüfen. Einmalig: danach ist die Vorbereitung verbraucht.
 * msg: { text, payload } → { option, frage, schritt, wie: 'id'|'titel'|'nummer' } | null (Freitext/abgelaufen/nichts gemerkt)
 */
async function treffer(memberId, msg, now) {
  if (!on() || memberId == null) return null;
  const e = await laden(memberId);
  if (!e) return null;
  await vergessen(memberId);
  if ((now || Date.now()) - Number(e.at || 0) > TTL_S * 1000) return null;   // alte Optionen verwerfen
  const text = String((msg && msg.text) || '').trim(), payload = String((msg && msg.payload) || '').trim();
  let o = null, wie = null;
  const mId = /^(?:opt_(\d{1,2})|finn:q:(\d{1,2}))$/.exec(payload) || /^(?:opt_(\d{1,2})|finn:q:(\d{1,2}))$/.exec(text);
  if (mId) {
    const id = mId[0];
    const i = mId[1] != null ? parseInt(mId[1], 10) - 1 : parseInt(mId[2], 10);
    o = e.optionen.find((x) => x.id === id) || e.optionen[i] || null; if (o) wie = 'id';
  }
  if (!o && text) { o = e.optionen.find((x) => norm(x.title) === norm(text)) || null; if (o) wie = 'titel'; }
  if (!o && /^([1-9]|10)$/.test(text)) { o = e.optionen[parseInt(text, 10) - 1] || null; if (o) wie = 'nummer'; }
  if (!o) return null;
  return { option: o, frage: e.frage, schritt: o.schritt || { art: 'nachricht' }, wie: wie };
}

/** Hinweis für den Modell-Prompt (Gesprächszustand), damit Lena ohne Umweg den vorbereiteten Schritt nimmt. */
function kontext(tr) {
  if (!tr || !tr.option) return '';
  const s = tr.schritt || {};
  let z = '• KNOPF GEDRÜCKT: Die Person hat auf deine Frage „' + String(tr.frage || '').replace(/\s+/g, ' ').slice(0, 200) + '“ den Knopf „' + tr.option.title + '“ gewählt – das ist ihre Antwort, frag nicht nach, was gemeint ist.';
  if (s.art === 'werkzeug' && s.werkzeug) z += ' Vorbereiteter nächster Schritt: ' + s.werkzeug + (s.args && Object.keys(s.args).length ? ' mit ' + JSON.stringify(s.args) : '') + ' (falls du dieses Werkzeug hast), dann direkt antworten.';
  return z;
}

function _vorratLeeren() { vorrat.clear(); }   // nur Tests

module.exports = { _vorratLeeren, on, zeitMs, REGEL, art, letzteFrage, standardOptionen, oderOptionen, nachgenerieren, ergaenzen, schrittFuer, merken, laden, vergessen, treffer, kontext, vorladen, vorgeladen, norm, TXT, TTL_S, SYSTEM, TOOL };
