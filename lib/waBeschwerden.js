'use strict';

/**
 * A-0454: Lena hinterlegt körperliche Beschwerden in der MyWellness-Anamnese des Mitglieds – nur nach seinem „Ja“.
 * -----------------------------------------------------------------------------
 * Anlass 18.12.2026: Christopher fragte „Kannst du in meinem Profil Beschwerden hinterlegen? Ich habe an der rechten
 * Schulter ein Impingement-Syndrom seit August 2024.“ – Lena hat nur ans Team weitergeleitet.
 *
 * Ablauf (WhatsApp und angemeldeter Web-/Portal-Chat über lib/kanal, derselbe Weg lib/waAssistant.handleInbound):
 *   1. Absicht erkannt (detect) → Aktions-Agent (lib/waAgent) mit den Werkzeugen dieses Moduls (nicht Concierge/Team).
 *   2. Das Modell kann NUR vorschlagen (beschwerde_vorschlagen) oder lesen (beschwerden_lesen). Der Vorschlag zeigt
 *      Bereich + Stelle + Vermerk-Wortlaut und fragt „Soll ich das so in deinem Profil hinterlegen? Deine Trainer sehen
 *      es dann.“ mit Knöpfen [Ja, hinterlegen] [Nein] (Entfernen: [Ja, entfernen] [Nein]). Vorschlag im KV bs:vs:<id> (1 Tag).
 *   3. Nur der Knopf „Ja …“ bzw. ein eindeutiges Ja direkt auf genau diese Frage (step) ruft den Schreib-Dienst
 *      (MW_BESCHWERDE_URL, Bearer MW_BESCHWERDE_TOKEN) auf – mit Zwischenmeldung, Zeitlimit 110 s wie die Plan-Zuweisung.
 *      Magicline-ID, Vor- und Nachname kommen immer serverseitig aus dem erkannten Mitglied, nie vom Modell.
 *   4. Erfolg: kurze Bestätigung + Team-Notiz (ohne Vermerk). Fehler: ehrlicher Hinweis + Team-Notiz mit Bitte zum Eintragen.
 *
 * Voraussetzungen (wie lib/waMitgliedsdaten): sicher erkanntes Mitglied, E-Mail-Code (lib/waMdCode, Web: Sitzung),
 * Gesundheits-Einwilligung (lib/waHealth). Nur Bereiche 'gelenk' (Knochen- und Gelenkprobleme) und 'muskel'
 * (Muskelprobleme); Herz/Atemwege/Sonstiges/Medikamente trägt nur ein Trainer ein.
 * Protokoll md:log ohne Gesundheitsinhalt (wer, wann, Aktion, Kanal, ok). Hinterlegte Stellen (ohne Vermerk) werden
 * für Plan-Vorschläge gemerkt (KV bs:st:<id>, nur mit Einwilligung genutzt).
 * Schalter: WA_BESCHWERDEN=1 UND MW_BESCHWERDE_URL gesetzt (sonst alter Stand, nichts sichtbar).
 */

const KAT = require('./data/mw-koerperstellen.json');

const BEREICH = { gelenk: 'Knochen- und Gelenkprobleme', muskel: 'Muskelprobleme' };
const OPT_JA = 'Ja, hinterlegen';
const OPT_JA_WEG = 'Ja, entfernen';
const OPT_NEIN = 'Nein';
const FRAGE = 'Soll ich das so in deinem Profil hinterlegen? Deine Trainer sehen es dann.';
const FRAGE_WEG = 'Soll ich das so aus deinem Profil entfernen?';
const VS_TTL = 86400;
const ST_TTL = 400 * 86400;
const MAX_VERMERK = 1000;
const MAX_WEITERE = 3;
const PRO_TAG = 12;

function on() { return process.env.WA_BESCHWERDEN === '1' && !!process.env.MW_BESCHWERDE_URL; }

// Abhängigkeiten (für Tests austauschbar).
const D = {
  KV: function () { return require('./finn/kv'); },
  ML: function () { return require('./finn/magicline'); },
  MD: function () { return require('./waMitgliedsdaten'); },
  inbox: function () { return require('./inbox'); },
  members: function () { return require('./members'); },
  now: function () { return new Date(); },
};

// ── Katalog ──
function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/[„“"”.!?,:;()]+/g, ' ').replace(/\s+/g, ' ').trim(); }
/** Stelle (Schlüssel wie 'ShoulderRight' oder deutscher Name wie 'Rechte Schulter') → { art, stelle, name } | null. */
function stelleAus(art, stelle) {
  const arten = art && KAT[art] ? [art] : ['gelenk', 'muskel'];
  const s = String(stelle || '').trim();
  if (!s) return null;
  for (const a of arten) {
    if (Object.prototype.hasOwnProperty.call(KAT[a], s)) return { art: a, stelle: s, name: KAT[a][s] };
  }
  const n = norm(s);
  for (const a of arten) {
    const k = Object.keys(KAT[a]).find(function (x) { return norm(x) === n || norm(KAT[a][x]) === n; });
    if (k) return { art: a, stelle: k, name: KAT[a][k] };
  }
  return null;
}
const ALLE_STELLEN = Array.from(new Set(Object.keys(KAT.gelenk).concat(Object.keys(KAT.muskel))));
function katalogText() {
  return ['gelenk', 'muskel'].map(function (a) { return a + ': ' + Object.keys(KAT[a]).map(function (k) { return k + '=' + KAT[a][k]; }).join(', '); }).join(' | ');
}

// ── Absicht (A-0371: neue Funktionen brauchen die Umleitung vor Concierge/Team) ──
const KOERPER = 'schulter|knie|r(ü|ue|u)cken|h(ü|ue)fte|nacken|ellbogen|ellenbogen|handgelenk|sprunggelenk|knöchel|knoechel|fu(ß|ss)|ferse|wirbel|bandscheibe|lws|hws|bws|sehne|achilles|muskel|gelenk|meniskus|kreuzband|rotatorenmanschette|bizeps|trizeps|wade|oberschenkel|leiste|becken|unterarm|oberarm';
const LEIDEN_RE = new RegExp('(beschwerden|\\b\\w*(probleme?|schmerz(en)?|beschwerden|verletzung(en)?)\\b|schmerz|verletz|impingement|arthrose|bandscheibenvorfall|zerrung|riss\\b|entz(ü|ue)ndung|einschr(ä|ae)nkung|operiert|\\bop\\b|\\b(' + KOERPER + '))', 'i');
const KOERPER_RE = new RegExp('\\b(' + KOERPER + ')', 'i');
const TUN_RE = /(hinterleg|eintrag|eintrage|einzutragen|\btr(a|ä)g\w*\b.{0,60}\bein\b|vermerk|speicher|notier|aufnehm|ins\s+profil|in\s+(meinem|mein|meinen)\s+profil|in\s+meine\s+anamnese|im\s+profil)/i;
const WEG_RE = /(entfern|l(ö|oe)sch|streich|austrag|rausnehm|raus\s*nehm|nicht\s+mehr\s+(hinterlegt|drin|eingetragen))/i;
const LESEN_RE = /((was|welche)\s.{0,40}(hinterlegt|gespeichert|eingetragen|vermerkt|notiert)|(meine|meinen)\s+(hinterlegten\s+)?beschwerden\b|steht\s.{0,30}(beschwerde|anamnese|profil))/i;
const BESCHWERDE_WORT_RE = /beschwerde/i;
// „Was ist bei mir hinterlegt?“ meint sonst Kontakt-/Bank-/Vertragsdaten oder den Plan – das gehört nicht hierher.
const ANDERES_RE = /(iban|bank|konto|adresse|e-?mail|telefon|handy|nummer|tarif|beitrag|plan|termin|zahlung|lastschrift)/i;
// Echte Beschwerde über Studio/Personal (Team, nicht dieses Werkzeug).
const KLAGE_RE = /(beschweren|beschwere\s+mich|beschwerde\s+(über|ueber|gegen)|unfreundlich|unversch(ä|ae)mt|personal|mitarbeiter(in)?\s+(war|ist|hat)|service|abbuchung|vertrag|k(ü|ue)ndig)/i;
// „Probleme mit der App/beim Login/mit der Zahlung … bitte vermerken“ ist kein Gesundheitsthema.
const TECHNIK_RE = /(\bapp\b|login|anmeld|passwort|zahlung|rechnung|e-?mail|nummer|adresse|iban|bank|chip|karte|ger(ä|ae)t\s+(ist|geht)|kaputt|defekt)/i;
function detect(text) {
  const t = String(text || '');
  if (!t || t.length > 600) return false;
  if (KLAGE_RE.test(t)) return false;
  if (LESEN_RE.test(t) && /beschwerde|anamnese|gesundheit|profil|bei\s+mir|(ü|ue)ber\s+mich/i.test(t) && !ANDERES_RE.test(t)) return true;
  if (WEG_RE.test(t) && (BESCHWERDE_WORT_RE.test(t) || KOERPER_RE.test(t))) return true;
  return TUN_RE.test(t) && LEIDEN_RE.test(t) && !TECHNIK_RE.test(t);
}

// ── Werkzeuge (nur Vorschlag + Lesen – Schreiben löst nie das Modell aus) ──
const EINTRAG = { type: 'object', properties: { art: { type: 'string', enum: ['gelenk', 'muskel'] }, stelle: { type: 'string', enum: ALLE_STELLEN }, vermerk: { type: 'string' } }, required: ['art', 'stelle'] };
const TOOLS = [
  { name: 'beschwerde_vorschlagen', description: 'Schlägt dem Mitglied vor, eine körperliche Beschwerde in SEINEM Profil (MyWellness-Anamnese, sehen die Trainer) zu hinterlegen, zu ändern (aktion setzen mit neuem Vermerk) oder zu entfernen (aktion entfernen). Das Werkzeug zeigt den Vorschlag mit Knöpfen „Ja …“/„Nein“ und beendet deinen Zug – eingetragen wird erst nach dem Ja des Mitglieds, nie durch dich. art: gelenk = Knochen-/Gelenkprobleme (Standard, z. B. Schulter, Knie, Rücken/Wirbel), muskel = Muskelprobleme (nur, wenn das Mitglied ausdrücklich einen Muskel oder eine Sehne nennt). stelle: Schlüssel aus dem Katalog. vermerk: NUR die Worte des Mitglieds, kurz und sachlich (z. B. „Impingement-Syndrom an der rechten Schulter seit August 2024“) – keine Deutung, keine Diagnose, keine Begriffe, die das Mitglied nicht genannt hat; ohne Datum/Präfix (setzt das System). weitere: zusätzliche Stellen derselben Aktion (werden danach einzeln gefragt). Katalog – ' + katalogText(),
    input_schema: { type: 'object', properties: { aktion: { type: 'string', enum: ['setzen', 'entfernen'] }, art: EINTRAG.properties.art, stelle: EINTRAG.properties.stelle, vermerk: { type: 'string', description: 'Wortlaut des Mitglieds, kurz (bei entfernen leer lassen)' }, weitere: { type: 'array', items: EINTRAG, description: 'Weitere Stellen (max. 3), z. B. beide Seiten' } }, required: ['aktion', 'art', 'stelle'] } },
  { name: 'beschwerden_lesen', description: 'Liest, welche körperlichen Beschwerden (Knochen-/Gelenk- und Muskelprobleme) im EIGENEN Profil in MyWellness hinterlegt sind, je Stelle mit Vermerk. Nur lesen. Wörtlich wiedergeben, nichts deuten.', input_schema: { type: 'object', properties: {}, required: [] } },
];
const TOOL_NAMES = TOOLS.map(function (t) { return t.name; });

function identified(opts) { try { return D.MD().identified(opts); } catch (e) { return false; } }
function available(name, opts) { return on() && TOOL_NAMES.indexOf(name) >= 0 && identified(opts) && !!(opts && opts.health === true); }
function tools(opts) { return TOOLS.filter(function (t) { return available(t.name, opts); }); }

function sysLine() {
  return '– Beschwerden im Profil (NUR für dieses Mitglied, mit seiner Einwilligung): Möchte das Mitglied körperliche Beschwerden in seinem Profil hinterlegen, ändern oder entfernen, rufst du beschwerde_vorschlagen auf – das Werkzeug zeigt den Vorschlag mit Knöpfen, eingetragen wird nur nach dem „Ja“ des Mitglieds, nie durch dich. Leite das NICHT ans Team weiter und sag nicht, dass das nur ein Trainer kann. '
    + 'Der Vermerk enthält nur, was das Mitglied selbst sagt (kurz, sachlich, seine Begriffe) – du deutest nichts, stellst keine Diagnose, ergänzt keine medizinischen Begriffe und gibst keine Therapie- oder Medikamenten-Ratschläge. '
    + 'Stelle aus dem Katalog nach seinen Worten: Gelenke/Knochen als art gelenk (Schulter → ShoulderRight/ShoulderLeft, Knie → KneeRight/KneeLeft, unterer Rücken → LumbarVertebra, Nacken → CervicalVertebra); art muskel nur, wenn es ausdrücklich einen Muskel oder eine Sehne nennt (z. B. Rotatorenmanschette, Achillessehne). Ist die Seite unklar, frag erst mit present_options (Rechts/Links/Beide). Mehrere Stellen: die erste als stelle, die übrigen in weitere. '
    + 'Ändern = aktion setzen mit neuem Vermerk (ersetzt nur den Vermerk dieser Stelle), Entfernen = aktion entfernen (nur diese Stelle; andere Einträge bleiben). Herz-Kreislauf-, Atemwegs- und sonstige Probleme sowie Medikamente trägst du NICHT ein – das macht ein Trainer im Studio. Was hinterlegt ist, liest du mit beschwerden_lesen.';
}

// ── Hilfen ──
function datumDe(d) { try { return new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }).format(d); } catch (e) { return ''; } }
function kanalName() { try { const K = require('./kanal'); return K.web() ? K.name() : 'whatsapp'; } catch (e) { return 'whatsapp'; } }
function kanalDe() { const k = kanalName(); return k === 'web' ? 'Website-Chat' : (k === 'portal' ? 'Chat im Mitgliederbereich' : 'WhatsApp'); }
function praefix() { return 'Laut Mitglied (' + kanalDe() + ', ' + datumDe(D.now()) + '): '; }
// Wortlaut des Mitglieds säubern (keine Steuerzeichen, kein doppeltes Präfix), Länge inkl. Präfix ≤ 1000.
function vermerkAus(v) {
  let t = String(v || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^laut mitglied\s*\([^)]*\)\s*:\s*/i, '').replace(/^[„“"]+|[„“"]+$/g, '').trim();
  const p = praefix();
  if (t.length < 2) return null;
  if (p.length + t.length > MAX_VERMERK) t = t.slice(0, MAX_VERMERK - p.length - 1).trim() + '…';
  return p + t;
}
function choice(body, titles) {
  return { text: body + '\n\n' + titles.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'), buttons: { body: body, options: titles.map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; }) } };
}
function vorschlagText(p) {
  if (p.aktion === 'entfernen') return choice('Das würde ich aus deinem Profil entfernen:\n\nBereich: ' + BEREICH[p.art] + '\nStelle: ' + p.name + '\n\nAndere Einträge in deinem Profil bleiben, wie sie sind.\n\n' + FRAGE_WEG, [OPT_JA_WEG, OPT_NEIN]);
  return choice('Das würde ich in deinem Profil hinterlegen:\n\nBereich: ' + BEREICH[p.art] + '\nStelle: ' + p.name + '\nVermerk: „' + p.vermerk + '“\n\n' + FRAGE, [OPT_JA, OPT_NEIN]);
}
const vsKey = function (id) { return 'bs:vs:' + String(id); };
const stKey = function (id) { return 'bs:st:' + String(id); };

async function protokoll(memberId, aktion, ok) { try { await D.MD().protokoll(memberId, 'beschwerde_' + aktion, kanalName(), ok); } catch (e) {} }

// Zugang wie die Mitgliedsdaten-Werkzeuge: erkannt + Einwilligung + Code (Web: Sitzung). null = frei.
async function zugang(memberId, opts) {
  opts = opts || {};
  if (!on()) return { ok: false, error: 'not_enabled' };
  if (memberId == null || !identified(opts)) return { ok: false, message: 'Ich kann dich gerade nicht eindeutig deinem Mitgliedskonto zuordnen – deshalb trage ich hier nichts in dein Profil ein. Das Team hilft dir gern weiter.' };
  if (opts.health !== true) return { ok: false, message: 'Für Gesundheitsangaben brauche ich erst deine Zustimmung – schreib mir einfach nochmal, was ich hinterlegen soll, dann kommt die kurze Rückfrage.' };
  const g = await D.MD().gate(memberId, opts);
  if (g) return g;
  return null;
}

/** Vorschlag (Modell-Werkzeug): prüft, merkt im KV, liefert feste Antwort mit Knöpfen. Schreibt NICHTS in MyWellness. */
async function vorschlagen(memberId, input, opts) {
  input = input || {};
  const z = await zugang(memberId, opts);
  if (z) { await protokoll(memberId, 'vorschlag', false); return z; }
  const aktion = input.aktion === 'entfernen' ? 'entfernen' : 'setzen';
  const liste = [{ art: input.art, stelle: input.stelle, vermerk: input.vermerk }].concat((Array.isArray(input.weitere) ? input.weitere : []).slice(0, MAX_WEITERE));
  const eintraege = [];
  for (const e of liste) {
    const s = stelleAus(e && e.art, e && e.stelle);
    if (!s) return { ok: false, message: 'Diese Stelle kenne ich nicht – nimm eine Stelle aus dem Katalog oder frag das Mitglied genauer, wo die Beschwerden sind.' };
    if (aktion === 'setzen') {
      const v = vermerkAus(e.vermerk);
      if (!v) return { ok: false, message: 'Es fehlt der Vermerk: übernimm kurz die Worte des Mitglieds (was, seit wann), ohne etwas zu ergänzen.' };
      eintraege.push(Object.assign(s, { vermerk: v }));
    } else eintraege.push(s);
  }
  const erst = Object.assign({ aktion: aktion }, eintraege[0]);
  const p = Object.assign({}, erst, { rest: eintraege.slice(1), at: Date.now() });
  const gesetzt = await D.KV().set(vsKey(memberId), p, VS_TTL);
  if (!gesetzt) return { ok: false, message: 'Das kann ich gerade nicht vorbereiten – ein Trainer trägt es dir gern im Studio ein.' };
  await protokoll(memberId, 'vorschlag', true);
  try { await require('./opsStat').bump('wa_bs_vorschlag'); } catch (e) {}
  const c = vorschlagText(erst);
  return { ok: true, vorschlag: true, fest: { text: c.text, buttons: c.buttons } };
}

// ── Schreib-/Lese-Dienst (VPS) ──
function timeoutMs() { return Number(process.env.MW_BESCHWERDE_TIMEOUT_MS) || (process.env.VERCEL ? 48000 : 110000); }
async function person(memberId) {
  const r = await D.ML().customer.get(memberId).catch(function () { return null; });
  return r && r.ok && r.data ? r.data : null;
}
async function dienst(memberId, body) {
  const m = await person(memberId);
  if (!m) return { ok: false, error: 'no_member' };
  const ctl = new AbortController();
  const timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, timeoutMs());
  try {
    // ml/vorname/nachname IMMER vom Server (erkanntes Mitglied), nie vom Modell.
    const r = await fetch(process.env.MW_BESCHWERDE_URL, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + String(process.env.MW_BESCHWERDE_TOKEN || '') },
      body: JSON.stringify(Object.assign({ ml: String(memberId), vorname: String(m.firstName || ''), nachname: String(m.lastName || '') }, body)),
    });
    let j = null; try { j = await r.json(); } catch (e) {}
    if (j && j.ok === true) return { ok: true, eintraege: Array.isArray(j.eintraege) ? j.eintraege : [], person: m };
    return { ok: false, error: j && j.error ? String(j.error).slice(0, 30) : 'bridge_' + (r && r.status), person: m };
  } catch (e) {
    return { ok: false, error: e && e.name === 'AbortError' ? 'bridge_timeout' : 'bridge_unreachable', person: m };
  } finally { clearTimeout(timer); }
}
// Stand nach der Aktion merken – nur Stellen, KEIN Vermerk (für den Plan-Hinweis).
async function merken(memberId, eintraege) {
  const l = (Array.isArray(eintraege) ? eintraege : []).map(function (e) { return e && stelleAus(e.art, e.stelle); }).filter(Boolean).slice(0, 40)
    .map(function (s) { return { art: s.art, stelle: s.stelle, name: s.name }; });
  try { await D.KV().set(stKey(memberId), { l: l, at: Date.now() }, ST_TTL); } catch (e) {}
  try { require('./mwWerte').forget(memberId); } catch (e) {}   // 30-Min-Speicher der Werte verwerfen (neuer Stand)
}

/** Lesen (Modell-Werkzeug): hinterlegte Gelenk-/Muskelbeschwerden mit Vermerk. */
async function lesen(memberId, opts) {
  opts = opts || {};
  const z = await zugang(memberId, opts);
  if (z) { await protokoll(memberId, 'lesen', false); return z; }
  if (opts.vorgangId && process.env.WA_BESCHWERDEN_WARTEN !== '0') { try { await require('./waAssistant').ownerReply(memberId, opts.vorgangId, 'Ich schau kurz in deinem Profil nach – das dauert etwa eine Minute.', 'System'); } catch (e) {} }
  const r = await dienst(memberId, { aktion: 'lesen' });
  await protokoll(memberId, 'lesen', r.ok);
  if (r.ok) {
    await merken(memberId, r.eintraege);
    return { ok: true, quelle: 'MyWellness (Anamnese, Knochen-/Gelenk- und Muskelprobleme)', eintraege: r.eintraege.map(function (e) { const s = stelleAus(e.art, e.stelle); return { bereich: BEREICH[e.art] || e.art, stelle: (s && s.name) || e.name || e.stelle, vermerk: e.vermerk || '' }; }),
      hinweis: r.eintraege.length ? 'Wörtlich wiedergeben, nichts deuten, keine Diagnose. Ändern/entfernen geht mit beschwerde_vorschlagen.' : 'Es sind keine Knochen-/Gelenk- oder Muskelbeschwerden hinterlegt. Das so sagen.' };
  }
  // Rückfall: Gesundheitsangaben aus dem Lese-Dienst (A-0450), wenn eingeschaltet.
  try { const MD = D.MD(); if (MD.mwOn()) { const g = await MD.run(memberId, 'gesundheitsangaben', {}, opts); if (g && g.ok) return g; } } catch (e) {}
  return { ok: false, message: 'Ich komme gerade nicht an dein Profil in MyWellness. Versuch es gleich nochmal – oder frag einen Trainer im Studio.' };
}

/** Werkzeug ausführen. null = kein Werkzeug dieses Moduls. */
async function run(memberId, name, input, opts) {
  if (TOOL_NAMES.indexOf(name) < 0) return null;
  if (name === 'beschwerde_vorschlagen') return vorschlagen(memberId, input, opts);
  return lesen(memberId, opts);
}

// ── Antwort auf den Vorschlag (fest, ohne Modell) ──
function lastAssistant(history) {
  const h = Array.isArray(history) ? history : [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i] && h[i].role === 'assistant') return String(h[i].text || '');
  return '';
}
// A-0576: Ja/Nein über lib/jaNein – Nein zuerst, „bitte nicht“ und „ok, aber nicht so“ sind nie ein Ja (unklar → null, Lena klärt es im Gespräch)
const JaNein = require('./jaNein');
function antwortAuf(text, p) {
  const t = norm(text);
  if (!t || t.length > 40) return null;
  const jn = JaNein.deute(text);
  if (t === norm(OPT_NEIN) || t === '2' || jn === 'nein') return 'nein';
  if (t === norm(OPT_JA) || t === norm(OPT_JA_WEG) || t === '1' || jn === 'ja') {
    // „Ja, entfernen“ passt nicht auf einen Hinterlegen-Vorschlag (und umgekehrt) → nicht raten
    if (p.aktion === 'setzen' && /entfern/.test(t)) return null;
    if (p.aktion === 'entfernen' && /hinterleg/.test(t)) return null;
    return 'ja';
  }
  return null;
}
function hatVorschlag(last, p) {
  return !!(p && last && last.indexOf(p.aktion === 'entfernen' ? FRAGE_WEG : FRAGE) >= 0 && last.indexOf('Stelle: ' + p.name) >= 0);
}
function bestaetigung(p, rest) {
  if (p.aktion === 'entfernen') return 'Ist entfernt ✅ ' + p.name + ' (' + BEREICH[p.art] + ') steht nicht mehr in deinem Profil. Alles andere bleibt, wie es ist.';
  return 'Ist hinterlegt ✅ ' + p.name + ' (' + BEREICH[p.art] + ') steht jetzt mit deinem Vermerk in deinem Profil. Deine Trainer sehen es in deinem Profil.' + (rest ? '' : ' Sprich es beim nächsten Training trotzdem kurz an, damit dein Plan dazu passt. 💪');
}
const FEHLER_TEXT = 'Das hat gerade nicht geklappt – ich gebe es an das Team weiter, ein Trainer trägt es ein.';
function wer(m) { return m ? (((m.firstName || '') + ' ' + (m.lastName || '')).trim() || 'Mitglied') : 'Mitglied'; }

async function teamNotiz(memberId, vorgangId, text, alarm) {
  if (!vorgangId) return;
  try { await D.inbox().addNote(memberId, vorgangId, { author: 'Lena', text: text }); } catch (e) {}
  if (alarm) { try { await D.inbox().alertTeam(memberId, vorgangId, { code: 'fehler', notiz: 'Beschwerde in MyWellness eintragen' }); } catch (e) {} }
}

/**
 * Antwort des Mitglieds auf einen offenen Vorschlag (handleInbound, vor Concierge/Team).
 * o: { memberId, text, history (OHNE aktuelle Nachricht), vorgangId, health, verified, planOk, angemeldet, mdOk, phone, say(text) }
 * → null (keine Antwort auf unseren Vorschlag) | { handled:true, text, buttons? }
 */
async function step(o) {
  o = o || {};
  if (!on() || o.memberId == null || !o.text) return null;
  const KV = D.KV();
  const p = await KV.getJSON(vsKey(o.memberId)).catch(function () { return null; });
  if (!p || !p.aktion || !p.stelle) return null;
  if (!hatVorschlag(lastAssistant(o.history), p)) return null;   // nur ein Ja auf GENAU diese Frage
  const a = antwortAuf(o.text, p);
  if (!a) return null;
  await KV.del(vsKey(o.memberId)).catch(function () {});   // einmal einlösbar
  const rest = Array.isArray(p.rest) ? p.rest : [];
  const naechster = async function (vorText) {
    if (!rest.length) return { handled: true, text: vorText };
    const n = Object.assign({ aktion: p.aktion }, rest[0]);
    await KV.set(vsKey(o.memberId), Object.assign({}, n, { rest: rest.slice(1), at: Date.now() }), VS_TTL).catch(function () {});
    const c = vorschlagText(n);
    const body = vorText + '\n\n' + c.buttons.body;
    return { handled: true, text: vorText + '\n\n' + c.text, buttons: { body: body, options: c.buttons.options } };
  };
  if (a === 'nein') {
    await protokoll(o.memberId, 'abgelehnt', true);
    try { await require('./waContext').note(o.memberId, 'beschwerde', 'Mitglied wollte die vorgeschlagene Beschwerde nicht ' + (p.aktion === 'entfernen' ? 'entfernen' : 'hinterlegen') + ' lassen – nichts geändert'); } catch (e) {}
    return naechster(p.aktion === 'entfernen' ? 'Alles klar, dann bleibt alles, wie es ist. 👍' : 'Alles klar, dann trage ich nichts ein. 👍');
  }
  // Ja → Voraussetzungen erneut prüfen (Einwilligung/Code könnten inzwischen fehlen)
  const z = await zugang(o.memberId, o);
  if (z) { await protokoll(o.memberId, p.aktion, false); return { handled: true, text: (z.fest && z.fest.text) || z.message || FEHLER_TEXT }; }
  let erlaubt = true;
  try { erlaubt = await D.members().rateLimit('wa-beschwerde:' + o.memberId, PRO_TAG, 86400); } catch (e) { erlaubt = true; }
  if (!erlaubt) { await protokoll(o.memberId, p.aktion, false); return { handled: true, text: 'Heute habe ich schon einiges in deinem Profil geändert – den Rest trägt dir gern ein Trainer ein oder wir machen morgen weiter. 🙏' }; }
  if (typeof o.say === 'function' && process.env.WA_BESCHWERDEN_WARTEN !== '0') { try { await o.say(p.aktion === 'entfernen' ? 'Alles klar 👍 Ich entferne das gerade – dauert etwa eine Minute.' : 'Ich trage das gerade ein – dauert etwa eine Minute.'); } catch (e) {} }
  const body = { aktion: p.aktion, art: p.art, stelle: p.stelle };
  if (p.aktion === 'setzen') body.vermerk = String(p.vermerk || '').slice(0, MAX_VERMERK);
  const r = await dienst(o.memberId, body);
  await protokoll(o.memberId, p.aktion, r.ok);
  try { await require('./opsStat').bump('wa_bs_' + p.aktion + '_' + (r.ok ? 'ok' : 'fehler')); } catch (e) {}
  if (r.ok) {
    await merken(o.memberId, r.eintraege);
    await teamNotiz(o.memberId, o.vorgangId, 'Lena hat auf Wunsch von ' + wer(r.person) + ' eine Beschwerde in MyWellness ' + (p.aktion === 'entfernen' ? 'entfernt' : 'hinterlegt') + ': ' + p.name + ' (' + BEREICH[p.art] + '). Mitglied hat im Chat ausdrücklich zugestimmt.', false);
    try { await require('./waContext').note(o.memberId, 'beschwerde', 'Beschwerde ' + (p.aktion === 'entfernen' ? 'aus dem Profil entfernt' : 'im Profil hinterlegt') + ': ' + p.name); } catch (e) {}
    return naechster(bestaetigung(p, rest.length > 0));
  }
  await teamNotiz(o.memberId, o.vorgangId, 'Lena konnte eine Beschwerde NICHT in MyWellness ' + (p.aktion === 'entfernen' ? 'entfernen' : 'eintragen') + ' (' + p.name + ', ' + BEREICH[p.art] + '; Fehler: ' + (r.error || 'unbekannt') + '). Mitglied wurde informiert, dass ein Trainer es ' + (p.aktion === 'entfernen' ? 'entfernt' : 'einträgt') + ' – bitte in MyWellness unter Anamnese erledigen' + (p.aktion === 'setzen' ? ' (Wortlaut steht oben im Chat bzw. beim Mitglied erfragen)' : '') + '.', true);
  try { await require('./waContext').note(o.memberId, 'beschwerde', 'Beschwerde (' + p.name + ') konnte nicht automatisch ' + (p.aktion === 'entfernen' ? 'entfernt' : 'hinterlegt') + ' werden – Team ist informiert'); } catch (e) {}
  return naechster(FEHLER_TEXT);
}

// ── Plan-Vorschläge: hinterlegte Stellen erwähnen (nur mit Einwilligung, keine Übungsänderung) ──
async function gemerkt(memberId) {
  if (!on() || memberId == null) return [];
  const v = await D.KV().getJSON(stKey(memberId)).catch(function () { return null; });
  return v && Array.isArray(v.l) ? v.l : [];
}
async function planHinweis(memberId, opts) {
  if (!on() || !(opts && opts.health === true)) return '';
  const l = await gemerkt(memberId);
  if (!l.length) return '';
  const namen = Array.from(new Set(l.map(function (e) { return e.name; }))).slice(0, 4);
  return 'Du hast in deinem Profil Beschwerden hinterlegt (' + namen.join(', ') + ') – geh die Übungen dafür bitte einmal mit einem Trainer durch.';
}

module.exports = { on, detect, TOOLS, TOOL_NAMES, tools, available, sysLine, run, step, vorschlagen, lesen, stelleAus, vermerkAus, planHinweis, gemerkt, antwortAuf,
  OPT_JA, OPT_JA_WEG, OPT_NEIN, FRAGE, FRAGE_WEG, BEREICH, FEHLER_TEXT, D, vsKey, stKey };
