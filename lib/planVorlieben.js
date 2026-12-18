'use strict';
// A-0435 (Markus 18.12.2026 16:20: „Und generell soll Lena bitte auch immer fragen, was für Präferenzen der Kunde hat,
// Freihantel, Geräte, was für ein Cardio-Gerät, damit der Plan individuell gestaltet werden kann, wenn denn ein
// individuell gestalteter Plan gewünscht ist. Das machst du ja abhängig von seinen Präferenzen und von seiner
// Trainingserfahrung, würde ich sagen.“)
//
// Wünscht ein Mitglied einen EIGENEN Plan (plan_custom mit WA_PLAN_INDIVIDUELL), fragt Lena vor dem Bauen – nur, was
// noch nicht bekannt ist (Werkzeug-Angaben, sonst Profil A-0418) – höchstens drei Schritte, je mit Knöpfen:
//   1) Erfahrung (nur falls unbekannt – zuerst, weil Anfänger keine freien Gewichte bekommen und dann nur
//      „Geräte"/„Gemischt" sehen),  2) Trainingsart: Freihanteln · Geräte · Gemischt,
//   3) Cardio-Gerät: nur Geräte, die es im Studio gibt UND für die es einen MyWellness-Baustein gibt, + „Kein Cardio".
// Freie Texte („lieber Hanteln, und ich laufe gern") werden verstanden; mehrere Angaben in einer Nachricht zählen alle.
// Die Antworten landen im Profil (planArt, planCardio, exp) und sind Teil der Plan-Identität (Name + Schlüssel),
// gleiche Vorlieben = gleicher Plan (keine Doppelten im Katalog).
// Der angefangene Wunsch (Ziel, Zeit, Split …) liegt 2 Tage unter tp:vl:<Mitglied>. Keine Gesundheitsdaten.
//
// Schalter: WA_PLAN_VORLIEBEN=1 (Standard AUS → Ablauf wie A-0433). Wirkt nur zusammen mit WA_PLAN_INDIVIDUELL.

const PI = require('./planIndividuell');

const NIV_MARK = 'Wie viel Trainingserfahrung hast du?';
const ART_MARK = 'Wie trainierst du am liebsten?';
const CARDIO_MARK = 'Welches Cardio-Gerät magst du am liebsten?';
const MARKS = [['niveau', NIV_MARK], ['art', ART_MARK], ['cardio', CARDIO_MARK]];

const NIV_OPT = [['Anfänger', 'a'], ['Fortgeschritten', 'f'], ['Profi', 'p']];
const ART_OPT = [['Freihanteln', 'freihantel'], ['Geräte', 'geraete'], ['Gemischt', 'standard']];
const ART_OPT_A = [['Geräte', 'geraete'], ['Gemischt', 'standard']];
const CARDIO_TITEL = { run: 'Laufband', bike: 'Fahrrad', recline: 'Liegerad', vario: 'Crosstrainer', skillrow: 'Rudergerät', climb: 'Climb (Stufen)', skillup: 'Skill Up' };
function cardioOpt() { return PI.CARDIO.map(function (k) { return [CARDIO_TITEL[k] || PI.CARDIO_DE[k], k]; }).concat([['Kein Cardio', 'kein']]); }
const ART_DE = { freihantel: 'Freihanteln', geraete: 'Geräte', standard: 'Gemischt', langhantel: 'Nur Langhantel' };
const EXP_TO_NIV = { einsteiger: 'a', gelegentlich: 'f', erfahren: 'p' };
const NIV_TO_EXP = { a: 'einsteiger', f: 'gelegentlich', p: 'erfahren' };
const ARTEN = ['freihantel', 'geraete', 'standard', 'langhantel'];
const PENDING_TTL = 2 * 86400;
const KEY = function (id) { return 'tp:vl:' + String(id); };
const FELDER = ['ziel', 'niveau', 'tage', 'minuten', 'art', 'geraete', 'split', 'fokus', 'cardio'];

function on() {
  if (process.env.WA_PLAN_VORLIEBEN !== '1' || process.env.WA_PLAENE === '0') return false;
  try { return !!require('./waTrainingsplan').indivMode(); } catch (e) { return false; }
}

// ── Reine Logik ──

function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[„“"”!]+/g, ' ').replace(/\s+/g, ' ').trim(); }
const has = function (re, t) { return re.test(t); };

/** Trainingsart aus freiem Text: freihantel | geraete | standard (gemischt) | langhantel | null */
function parseArt(t) {
  if (has(/\bnur\s+(mit\s+(der\s+)?)?langhantel/, t)) return 'langhantel';
  if (has(/gemischt|beides|\bmix|kombi|abwechslung|sowohl/, t)) return 'standard';
  const frei = has(/frei\s*-?\s*hantel|freie\w* gewicht|freigewicht|kurzhantel|langhantel|hantel|dumbbell|barbell|scheiben/, t);
  const ger = has(/gerat|maschine|biostrength|biocircuit|artis|kraftstation/, t);
  if (frei && ger) return 'standard';
  if (frei) return 'freihantel';
  if (ger) return 'geraete';
  return null;
}
/** Cardio-Gerät aus freiem Text: run | bike | … | kein | null (nur Geräte aus PI.CARDIO) */
function parseCardio(t) {
  let c = null;
  if (has(/kein\w*\s+(cardio|ausdauer)|ohne\s+(cardio|ausdauer)|nur\s+kraft|(brauch|will|mag|mocht)\w*\s+(ich\s+)?(hier\s+)?(keins|keines|keinen|nicht)\b|\bkeins\b|drau(ss|ß)en|kein bedarf|^(nein|nichts|ohne)$/, t)) return 'kein';
  if (has(/skill\s*-?\s*up/, t)) c = 'skillup';
  else if (has(/liegerad|liegefahrrad|recline|liegend\w* rad/, t)) c = 'recline';
  else if (has(/laufband|\blauf(e|en)?\b|joggen|\brennen|treadmill|\brun\b/, t)) c = 'run';
  else if (has(/crosstrainer|cross-trainer|cross trainer|ellipt|\bvario\b/, t)) c = 'vario';
  else if (has(/ruder|skillrow|\brow(ing)?\b/, t)) c = 'skillrow';
  else if (has(/climb|treppe|stufen|stepper|stair/, t)) c = 'climb';
  else if (has(/fahrrad|\brad\b|radfahren|radeln|ergometer|\bbike\b|spinning/, t)) c = 'bike';
  return c && PI.CARDIO.indexOf(c) >= 0 ? c : null;
}
/** Erfahrung aus freiem Text: a | f | p | null */
function parseNiveau(t) {
  if (has(/anfang|anfanger|einsteiger|neuling|\bneu\b|noch nie|lange (pause|nicht mehr)|wiedereinsteig|blutig/, t)) return 'a';
  if (has(/profi|sehr erfahren|wettkampf|leistungssport|experte/, t)) return 'p';
  const m = /seit\s+(?:ca\.?\s+|etwa\s+|uber\s+)?(\d+|einem|einer|zwei|drei|vier|funf|sechs|zehn)\s+(monat|jahr)/.exec(t);
  if (m) {
    const n = ({ einem: 1, einer: 1, zwei: 2, drei: 3, vier: 4, funf: 5, sechs: 6, zehn: 10 })[m[1]] || Number(m[1]);
    if (m[2] === 'monat') return n < 3 ? 'a' : 'f';
    return n >= 5 ? 'p' : 'f';
  }
  if (has(/fortgeschritten|regelmassig|erfahren|schon (eine weile|lange|langer|ein paar)|mittel/, t)) return 'f';
  return null;
}
/** Alle Angaben aus einer Nachricht; `feld` = gerade gefragtes Feld (Knopf-Titel, Nummer, „egal"). */
function parse(text, feld) {
  const t = norm(text);
  const out = {};
  if (!t) return out;
  const opts = feld === 'niveau' ? NIV_OPT : feld === 'art' ? ART_OPT : feld === 'cardio' ? cardioOpt() : null;
  if (opts) {
    const i = opts.findIndex(function (o) { return norm(o[0]) === t; });
    const nr = /^(\d{1,2})\.?$/.exec(t);
    if (i >= 0) out[feld] = opts[i][1];
    else if (nr && Number(nr[1]) >= 1 && Number(nr[1]) <= opts.length) out[feld] = opts[Number(nr[1]) - 1][1];
    else if (feld !== 'niveau' && /^(egal|ist mir egal|keine (vorliebe|ahnung)|weiss nicht|beliebig|du entscheidest|such du aus)\b/.test(t)) out[feld] = feld === 'art' ? 'standard' : 'bike';
  }
  if (!out.art) { const a = parseArt(t); if (a) out.art = a; }
  if (!out.cardio) { const c = parseCardio(t); if (c) out.cardio = c; }
  if (!out.niveau) { const n = parseNiveau(t); if (n) out.niveau = n; }
  return out;
}

function lastAssistant(history) {
  const h = Array.isArray(history) ? history : [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i] && h[i].role === 'assistant') return String(h[i].text || '');
  return '';
}
/** Steht unsere Vorlieben-Frage als letzte Lena-Nachricht im Verlauf? */
function offen(history) { const last = lastAssistant(history); return MARKS.some(function (x) { return last.indexOf(x[1]) >= 0; }); }
/** Antwort auf eine unserer Vorlieben-Fragen? (Verlauf OHNE aktuelle Nachricht) → { feld, werte } | null */
function route(history, text) {
  const last = lastAssistant(history);
  const m = MARKS.find(function (x) { return last.indexOf(x[1]) >= 0; });
  if (!m) return null;
  const raw = String(text || '').trim();
  if (!raw || raw.length > 200 || /\?\s*$/.test(raw)) return null;   // Rückfrage („Was ist Skill Up?") → normal beantworten
  return { feld: m[0], werte: parse(raw, m[0]) };
}

/** Werkzeug-Angaben (Modell) → Wunsch; nur bekannte Werte. geraete 'gemischt' = 'standard'. */
function ausInput(input) {
  const i = input || {};
  const w = {};
  FELDER.forEach(function (f) { if (i[f] != null && i[f] !== '') w[f] = i[f]; });
  if (w.geraete === 'gemischt') w.geraete = 'standard';
  else if (w.geraete === 'standard') delete w.geraete;   // A-0433-Standardwert vom Modell gilt NICHT als Vorliebe
  if (ARTEN.indexOf(w.geraete) < 0) delete w.geraete;
  if (w.cardio !== 'kein' && PI.CARDIO.indexOf(w.cardio) < 0) delete w.cardio;
  if (['a', 'f', 'p'].indexOf(w.niveau) < 0) delete w.niveau;
  if (w.ziel === 'kraft') { w.ziel = 'muskelaufbau'; w.art = 'kraft'; }
  if (w.art === 'kraft') w.cardio = 'kein';
  return w;
}
/** Fehlendes aus dem Profil ergänzen (Werkzeug-Angaben haben Vorrang). */
function mitProfil(w, p) {
  const o = Object.assign({}, w);
  p = p || {};
  let artAusProfil = false;
  if (!o.niveau && EXP_TO_NIV[p.exp]) o.niveau = EXP_TO_NIV[p.exp];
  if (!o.geraete && ARTEN.indexOf(p.planArt) >= 0) { o.geraete = p.planArt; artAusProfil = true; }
  if (!o.cardio && (p.planCardio === 'kein' || PI.CARDIO.indexOf(p.planCardio) >= 0)) o.cardio = p.planCardio;
  // Anfänger + freie Gewichte aus einem älteren Profil-Eintrag → neu fragen statt still umlenken
  if (artAusProfil && anfaengerKonflikt(o)) delete o.geraete;
  if (o.cardio === 'kein') o.art = 'kraft';
  return o;
}
function fehlt(w) {
  const f = [];
  if (!w.niveau) f.push('niveau');
  if (!w.geraete) f.push('art');
  if (!w.cardio && w.art !== 'kraft') f.push('cardio');
  return f;
}
function choice(body, opts) {
  const titles = opts.map(function (o) { return o[0]; });
  return { text: body + '\n\n' + titles.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'), buttons: { body: body, options: titles.map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; }) } };
}
/** Frage für ein Feld (mit Knöpfen). vorab = optionaler Satz davor (z. B. Anfänger-Hinweis, „nicht verstanden"). */
function frage(feld, w, vorab) {
  const pre = vorab ? vorab + '\n\n' : '';
  if (feld === 'niveau') return choice(pre + 'Damit ich deinen Plan passend baue: ' + NIV_MARK + '\nAnfänger = neu oder nach langer Pause · Fortgeschritten = trainierst seit einigen Monaten regelmäßig · Profi = seit Jahren, sichere Technik', NIV_OPT);
  if (feld === 'art') {
    if (w && w.niveau === 'a') return choice(pre + ART_MARK + '\nFür den Einstieg planen wir mit unseren Biostrength-Geräten (sie führen die Bewegung sicher), freie Gewichte kommen ab „Fortgeschritten" dazu.\nGeräte = nur Geräte · Gemischt = Geräte + Übungen mit eigenem Körpergewicht', ART_OPT_A);
    return choice(pre + ART_MARK + '\nFreihanteln = Kurz- und Langhantel · Geräte = Biostrength & Co. · Gemischt = beides', ART_OPT);
  }
  return choice(pre + CARDIO_MARK + ' Das nehme ich fürs Aufwärmen und den Cardio-Teil.', cardioOpt());
}
/** Kurzer Satz für den Vorschlag: nach welchen Vorlieben gebaut wurde (ändern geht jederzeit). */
function zeile(input) {
  const w = input || {};
  const b = [];
  if (ART_DE[w.geraete]) b.push(ART_DE[w.geraete]);
  if (w.art === 'kraft' || w.cardio === 'kein') b.push('ohne Cardio-Teil');
  else if (PI.CARDIO_DE[w.cardio]) b.push('Cardio: ' + PI.CARDIO_DE[w.cardio]);
  if (!b.length) return '';
  return 'Gebaut nach deinen Vorlieben: ' + b.join(' · ') + ' – wenn du etwas anders möchtest, schreib es mir einfach.';
}
/** Wunsch → Werkzeug-Eingabe für planIndividuell */
function alsInput(w) {
  const o = {};
  FELDER.forEach(function (f) { if (w[f] != null) o[f] = w[f]; });
  if (o.cardio === 'kein') { o.art = 'kraft'; delete o.cardio; }
  o.beschwerden = false;
  return o;
}
/** Profil-Änderung (Rohform für memberProfile.sanitize). Verändert `p` nicht. */
function applyProfil(p, w) {
  const o = JSON.parse(JSON.stringify(p || {}));
  if (ARTEN.indexOf(w.geraete) >= 0 && !w._schonend) o.planArt = w.geraete;   // A-0466: „nur Geräte“ wegen Beschwerden ist keine Vorliebe
  if (w.cardio === 'kein' || PI.CARDIO.indexOf(w.cardio) >= 0) o.planCardio = w.cardio;
  if (NIV_TO_EXP[w.niveau]) o.exp = NIV_TO_EXP[w.niveau];
  return o;
}

// ── KV-gebunden (ohne Store No-Op) ──
async function kv(cmds) { try { return await require('./store').redisPipeline(cmds); } catch (e) { return [null]; } }
async function ladeOffen(memberId) { const [v] = await kv([['GET', KEY(memberId)]]); try { return v ? JSON.parse(v) : null; } catch (e) { return null; } }
async function speichereOffen(memberId, w) { await kv([['SET', KEY(memberId), JSON.stringify(w), 'EX', String(PENDING_TTL)]]); }
async function loesche(memberId) { await kv([['DEL', KEY(memberId)]]); }
async function profil(memberId) { try { return await require('./memberProfile').get(memberId); } catch (e) { return null; } }
async function merke(memberId, w) {
  try { const P = require('./memberProfile'); await P.save(memberId, applyProfil(await P.get(memberId), w)); } catch (e) {}
}
async function bump(k) { try { await require('./opsStat').bump(k); } catch (e) {} }

// Anfänger + freie Gewichte → Trainingsart neu fragen (Sicherheitsregel A-0433, hier schon im Dialog)
function anfaengerKonflikt(w) { return w.niveau === 'a' && (w.geraete === 'freihantel' || w.geraete === 'langhantel'); }
// Umlenken statt nochmal fragen (höchstens 3 Frage-Schritte): Anfänger mit Hantel-Wunsch bekommen „Gemischt" (Geräte + Eigengewicht).
const ANFAENGER_TEXT = 'Mit freien Gewichten (Lang- oder Kurzhantel) plane ich erst ab „Fortgeschritten" – für den Einstieg nehme ich deshalb „Gemischt": Biostrength-Geräte, die die Bewegung sicher führen, plus Übungen mit eigenem Körpergewicht. Ein Trainer zeigt dir die Hantel-Technik gern bei einem Termin „Trainingsplanung".';

/** plan_custom wurde aufgerufen: fehlt eine Vorliebe → { ask } (Wunsch gemerkt), sonst { input, w } zum Bauen. */
async function start(memberId, input, opt) {
  const w = mitProfil(ausInput(input), await profil(memberId));
  if (opt && opt.schonend) { w.geraete = 'geraete'; w._schonend = 1; }   // A-0466: Trainingsart steht fest (geführte Geräte), nicht fragen
  let vorab = '';
  if (anfaengerKonflikt(w)) { w.geraete = 'standard'; vorab = ANFAENGER_TEXT; await bump('wa_plan_vl_anfaenger'); }   // Modell hat „Freihantel" mitgegeben, Mitglied ist Anfänger
  const f = fehlt(w);
  if (f.length) { await speichereOffen(memberId, w); await bump('wa_plan_vl_frage_' + f[0]); return { ask: frage(f[0], w, vorab) }; }
  await merke(memberId, w);
  return { input: alsInput(w), w: w, vorab: vorab };
}

/** Antwort auf eine Vorlieben-Frage. → { ask } | { input, w } | null (kein offener Wunsch → normaler Ablauf) */
async function answer(memberId, a) {
  const w = await ladeOffen(memberId);
  const werte = (a && a.werte) || {};
  if (!w) { if (Object.keys(werte).length) await merke(memberId, { geraete: werte.art, cardio: werte.cardio, niveau: werte.niveau }); return null; }
  if (!Object.keys(werte).length) {
    w._nv = (w._nv || 0) + 1;
    if (w._nv > 1) { await loesche(memberId); await bump('wa_plan_vl_unverstanden'); return null; }   // zweimal nicht verstanden → Modell übernimmt
    await speichereOffen(memberId, w);
    return { ask: frage(a.feld, w, 'Das habe ich nicht ganz verstanden – tipp einfach eine Antwort an oder schreib sie mir.') };
  }
  w._nv = 0;
  if (werte.niveau) w.niveau = werte.niveau;
  if (werte.art) w.geraete = werte.art;
  if (werte.cardio) { w.cardio = werte.cardio; if (werte.cardio === 'kein') w.art = 'kraft'; }
  let vorab = '';
  if (anfaengerKonflikt(w)) { w.geraete = 'standard'; vorab = ANFAENGER_TEXT; await bump('wa_plan_vl_anfaenger'); }
  await merke(memberId, w);
  const f = fehlt(w);
  if (f.length) { await speichereOffen(memberId, w); await bump('wa_plan_vl_frage_' + f[0]); return { ask: frage(f[0], w, vorab) }; }
  await loesche(memberId);
  await bump('wa_plan_vl_fertig');
  return { input: alsInput(w), w: w, vorab: vorab };
}

// Wunsch nach einem EIGENEN Plan im Text (Hinweis ans Modell: plan_custom statt fertigem Plan)
const WUNSCH = /(individuell|eigene[nmrs]?\s+(trainings)?plan|auf mich (zu)?geschnitten|personlich\w*\s+(trainings)?plan|massgeschneidert|nach meinen (wunschen|vorlieben)|speziell fur mich)/;
function wunsch(text) { return WUNSCH.test(norm(text)); }
const HINWEIS = 'Das Mitglied wünscht einen EIGENEN (individuellen) Plan: nutze plan_custom, nicht plan_send. Frag vorher nur Ziel und Zeit pro Training (falls noch offen) – Trainingserfahrung, Trainingsart (Freihantel/Geräte/Gemischt) und Cardio-Gerät fragt das Werkzeug selbst, frag sie NICHT und rate sie nicht; gib niveau/geraete/cardio nur mit, wenn das Mitglied sie selbst genannt hat.';

module.exports = {
  NIV_MARK, ART_MARK, CARDIO_MARK, MARKS, NIV_OPT, ART_OPT, ART_OPT_A, ART_DE, CARDIO_TITEL, ANFAENGER_TEXT, HINWEIS, PENDING_TTL, KEY,
  on, offen, norm, parseArt, parseCardio, parseNiveau, parse, route, ausInput, mitProfil, fehlt, frage, cardioOpt, zeile, alsInput, applyProfil,
  anfaengerKonflikt, start, answer, wunsch, ladeOffen,
};
