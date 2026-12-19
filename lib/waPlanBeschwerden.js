'use strict';
// A-0466 (Markus 18.12.2026 ~21:32, Anlass Mariam: „… kannst du nach ihrer Genehmigung gerne einen Trainingsplan erstellen,
// aber immer dabei sagen, dass es halt keine ärztliche Betreuung ist und keinen Trainer ersetzt. Biete der Person an, dass du
// den Plan trotzdem erstellen kannst, aber keine Garantie gibst.“)
// Vorher (A-0339): Beschwerden → kein Plan, „das macht ein Trainer persönlich“ – Mariam bekam den Satz dreimal.
// Jetzt: Beschwerden erkannt → Angebot mit Hinweis (keine ärztliche Betreuung, ersetzt keinen Trainer, keine Garantie)
//   → erst nach ausdrücklichem „Ja“ baut Lena einen SCHONENDEN Plan (nur geführte Geräte, belastende Übungen der genannten
//   Stelle weg, lib/planIndividuell schonend) → beim fertigen Plan kurzer Hinweis + Trainer-Termin als Zusatz.
// Gespeichert wird nur der grobe Bereich (ruecken/knie/…; ohne Gesundheits-Einwilligung „allgemein“) für 2 Stunden im KV
// (tpb:<Mitglied>), nie Details oder Diagnosen. Schalter WA_PLAN_BESCHWERDEN=1 (Standard AUS = altes Verhalten). Wirft nie.

const KEY = function (m) { return 'tpb:' + String(m); };
const TTL = 2 * 3600;
const BEREICHE = ['ruecken', 'nacken', 'schulter', 'knie', 'huefte', 'allgemein'];
const BEREICH_DE = { ruecken: 'deinen Rücken', nacken: 'deinen Nacken', schulter: 'deine Schulter', knie: 'dein Knie', huefte: 'deine Hüfte', allgemein: 'deine Beschwerden' };
// Übungen, die bei Beschwerden an dieser Stelle im Plan wegbleiben (zusätzlich zu: nur geführte Biostrength-Geräte, keine
// freien Gewichte). Keine Therapie, nur „weniger Belastung an der genannten Stelle“.
const MEIDEN = {
  ruecken: ['b_shoulder', 'b_legpress', 'b_abdom'],
  nacken: ['b_shoulder'],
  schulter: ['b_shoulder', 'b_pec'],
  knie: ['b_legext', 'b_legpress'],
  huefte: ['b_legpress', 'b_abd', 'b_add'],
  allgemein: [],
};

const OPT = { ja: 'Ja, Plan erstellen', trainer: 'Lieber mit Trainer', nein: 'Nein, danke' };
const FRAGE = 'Soll ich dir den Plan so erstellen?';   // Erkennungssatz (offen) – nicht ändern
const HINWEIS = 'Wichtig vorab: Ich bin eine KI. Mein Plan ist keine ärztliche Betreuung und ersetzt keinen Trainer. Ich nehme nur geführte Geräte und lasse Übungen weg, die die Stelle stark belasten – eine Garantie, dass alles für dich passt, kann ich aber nicht geben. Bei Schmerzen bitte sofort aufhören.';
const HINWEIS_KURZ = 'Zur Erinnerung: Der Plan ist keine ärztliche Betreuung, ersetzt keinen Trainer und ich kann keine Garantie geben – bei Schmerzen bitte aufhören. Wenn du magst, geht ein Trainer ihn mit dir durch: schreib einfach „Termin Trainingsplanung“.';
const TXT = {
  nein: 'Alles klar, dann lasse ich das. Wenn du es dir anders überlegst, schreib einfach „Trainingsplan“. 🙂',
  trainer: 'Gute Wahl – dann plant ein Trainer persönlich mit dir und schaut sich die Übungen direkt mit dir an. Schreib einfach „Termin Trainingsplanung“, dann suche ich dir einen freien Termin.',
  unklar: 'Kurz zur Sicherheit, damit ich nichts falsch mache:',
};

function on() { return process.env.WA_PLAN_BESCHWERDEN === '1' && process.env.WA_PLAENE !== '0'; }
function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }

// Grober Bereich aus Modell-Angabe oder Text (Profil-Stichwörter wie „Rücken“, „Knie oder Hüfte“, „Bandscheibe“).
function bereichAus(x) {
  const s = norm(Array.isArray(x) ? x.join(' ') : x);
  if (BEREICHE.indexOf(s) >= 0) return s;
  if (/(rucken|ruecken|bandscheib|lws|bws|kreuz|ischias|wirbel|hexenschuss|lenden)/.test(s)) return 'ruecken';
  if (/(nacken|hws|halswirbel)/.test(s)) return 'nacken';
  if (/(schulter|impingement|rotatoren)/.test(s)) return 'schulter';
  if (/(knie|menisk|kreuzband|patella)/.test(s)) return 'knie';
  if (/(hufte|huefte|leiste|iliosakral)/.test(s)) return 'huefte';
  return 'allgemein';
}

function angebotText(bereich) {
  return 'Danke, dass du mir das sagst. Ich kann dir trotzdem gern einen Trainingsplan erstellen und dabei auf ' + (BEREICH_DE[bereich] || BEREICH_DE.allgemein) + ' Rücksicht nehmen.\n\n' + HINWEIS + '\n\n' + FRAGE;
}
function choice(body) {
  const titel = [OPT.ja, OPT.trainer, OPT.nein];
  const text = body + '\n\n' + titel.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n');
  return { text: text, buttons: { body: body, options: titel.map(function (t, i) { return { id: 'pb:' + ['ja', 'trainer', 'nein'][i], title: t }; }) } };
}

// ── KV ──
async function kv(cmds) { try { return await require('./store').redisPipeline(cmds); } catch (e) { return [null]; } }
async function lade(memberId) { if (memberId == null) return null; const [v] = await kv([['GET', KEY(memberId)]]); try { return v ? JSON.parse(v) : null; } catch (e) { return null; } }
async function speichere(memberId, s) { await kv([['SET', KEY(memberId), JSON.stringify(s), 'EX', String(TTL)]]); }
async function loesche(memberId) { await kv([['DEL', KEY(memberId)]]); }
async function bump(k) { try { await require('./opsStat').bump(k); } catch (e) {} }

// Eingabe ohne Gesundheitsangaben (für den späteren Bau).
function sauber(input) {
  const o = {};
  ['ziel', 'niveau', 'tage', 'minuten', 'art', 'geraete', 'split', 'fokus', 'cardio'].forEach(function (f) { if (input && input[f] != null && input[f] !== '') o[f] = input[f]; });
  ['ohne', 'mit'].forEach(function (f) { if (input && Array.isArray(input[f]) && input[f].length) o[f] = input[f].slice(0, 4).map(String); });   // A-0519: Übungswünsche einer Planänderung
  return o;
}

/** Beschwerden erkannt, noch kein Ja → Angebot mit Hinweis und drei Knöpfen. opts.health = Gesundheits-Einwilligung. */
async function angebot(memberId, input, opts) {
  opts = opts || {};
  const bereich = opts.health === true ? bereichAus((input && input.bereich) || opts.achten || '') : 'allgemein';
  await speichere(memberId, { stufe: 'angebot', bereich: bereich, input: sauber(input), at: Date.now() });
  await bump('wa_plan_bs_angebot');
  const c = choice(angebotText(bereich));
  return { ok: true, frage: true, angebot: true, fest: { text: c.text, buttons: c.buttons } };
}

/** Hat das Mitglied (in den letzten 2 h) „Ja“ gesagt? → { bereich } sonst null */
async function zugestimmt(memberId) {
  const s = await lade(memberId);
  return s && s.stufe === 'ja' ? { bereich: BEREICHE.indexOf(s.bereich) >= 0 ? s.bereich : 'allgemein' } : null;
}
async function fertig(memberId) { await loesche(memberId); await bump('wa_plan_bs_fertig'); }

// Läuft das Angebot? Letzte Lena-Nachricht enthält die Angebotsfrage.
function offen(prior) {
  const h = Array.isArray(prior) ? prior : [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i] && h[i].role === 'assistant') return String(h[i].text || '').indexOf(FRAGE) >= 0;
  return false;
}

// Antwort ohne Modell: Knopf-ID, Knopf-Titel, Nummer, klares Ja/Nein/Trainer.
function schnell(text) {
  const raw = String(text || '').trim();
  const m = /^pb:(ja|trainer|nein)$/.exec(raw); if (m) return m[1];
  const t = norm(raw).replace(/[!.,🙂😊👍🙏]+/gu, ' ').trim();
  if (t === '1' || t === norm(OPT.ja)) return 'ja';
  if (t === '2' || t === norm(OPT.trainer)) return 'trainer';
  if (t === '3' || t === norm(OPT.nein)) return 'nein';
  if (/\b(trainer|termin|personlich|persoenlich)\b/.test(t) && !/^(ja|gerne?)\b.*\b(plan|erstell)/.test(t)) return 'trainer';
  if (/^(nein|ne|nee|no|noe|lieber nicht|nicht notig|nicht noetig|brauch ich nicht|lass mal|ne danke|nein danke)\b/.test(t)) return 'nein';
  if (/^(ja|jo|jap|jep|yes|klar|gerne?|ok|okay|okey|passt|mach( mal| das| ruhig)?|bitte|unbedingt|auf jeden fall|einverstanden|verstanden|alles klar)\b/.test(t)) return 'ja';
  return null;
}

/** Antwort auf das Angebot → { art: 'ja'|'trainer'|'nein'|'unklar'|'frage', antwort? } | null (kein offenes Angebot) */
async function deuten(memberId, text) {
  const s = await lade(memberId);
  if (!s || s.stufe !== 'angebot') return null;
  const a = schnell(text);
  if (a) return { art: a };
  try {
    const V = require('./waVerstehen');
    if (V.on()) {
      const d = await V.deuten({ ablauf: 'plan_beschwerden', frage: FRAGE, optionen: [OPT.ja, OPT.trainer, OPT.nein], text: text });
      if (d.art === 'option' && d.option != null) return { art: ['ja', 'trainer', 'nein'][d.option], antwort: d.antwort || '' };
      if (d.art === 'stopp') return { art: 'nein' };
      if (d.art === 'frage' || d.art === 'spaeter' || d.art === 'dank') return { art: 'frage' };
    }
  } catch (e) {}
  return { art: 'unklar' };
}

/** „Ja“ → Zustimmung merken; gibt den gemerkten Stand (input, bereich) zurück. */
async function zustimmen(memberId) {
  const s = await lade(memberId);
  if (!s) return null;
  s.stufe = 'ja'; s.jaAt = Date.now();
  await speichere(memberId, s);
  await bump('wa_plan_bs_ja');
  return s;
}
// Unklare Antwort: beim ersten Mal nochmal fragen (true), danach übernimmt das Modell (false).
async function unklar(memberId) {
  const s = await lade(memberId);
  if (!s) return false;
  s.nv = (s.nv || 0) + 1;
  await speichere(memberId, s);
  await bump('wa_plan_bs_unklar');
  return s.nv === 1;
}
async function ablehnen(memberId, art) { await loesche(memberId); await bump('wa_plan_bs_' + art); }
function nochmal(prefix) { return choice((prefix ? prefix + '\n\n' : '') + FRAGE); }

// Plan-Eingabe → schonend: nur geführte Geräte, gewählte Stelle entlasten. (Der Bau selbst: lib/planIndividuell, input.schonend.)
function schonen(input, bereich) {
  const o = Object.assign({}, input || {});
  o.schonend = BEREICHE.indexOf(bereich) >= 0 ? bereich : 'allgemein';
  o.geraete = 'geraete';
  o.beschwerden = false;
  delete o.bereich;
  return o;
}

// Hinweis an eine fertige Plan-Antwort hängen (fest/choice/antwortText) – wie waAgent.mitBeschwerden.
function anhaengen(out, h) {
  if (!out || !h) return out;
  if (out.fest && out.fest.text) {
    out.fest = Object.assign({}, out.fest, { text: out.fest.text + '\n\n' + h });
    if (out.fest.buttons && out.fest.buttons.body) out.fest.buttons = Object.assign({}, out.fest.buttons, { body: out.fest.buttons.body + '\n\n' + h });
  } else if (out.choice && out.choice.buttons) {
    const body = out.choice.buttons.body + '\n\n' + h;
    const titel = out.choice.buttons.options.map(function (x) { return x.title; });
    out.choice = { text: body + '\n\n' + titel.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'), buttons: Object.assign({}, out.choice.buttons, { body: body }) };
  } else if (out.antwortText) out.antwortText = out.antwortText + '\n\n' + h;
  else if (out.message) out.message = out.message + '\n\n' + h;
  return out;
}

// Prompt-Satz fürs Modell (ersetzt „beschwerden=true → Trainer übernimmt“).
const PROMPT = 'Nennt das Mitglied Beschwerden, Schmerzen, Verletzungen, eine frühere Verletzung oder eine Krankheit: verweigere den Plan NIE und verweise nicht nur ans Team. Ruf plan_custom mit beschwerden=true und dem groben bereich (ruecken, nacken, schulter, knie, huefte, allgemein) auf – das Werkzeug bietet den Plan selbst mit dem nötigen Hinweis an (keine ärztliche Betreuung, ersetzt keinen Trainer, keine Garantie) und fragt nach dem Ja. Keine Diagnosen, keine Details abfragen, keine Übungen selbst empfehlen.';
const TOOL_SATZ = 'beschwerden=true (mit bereich), wenn das Mitglied Beschwerden, Verletzungen, Schmerzen oder eine Krankheit nennt – dann bietet das Werkzeug einen schonenden Plan mit Hinweis an und baut ihn erst nach dem Ja des Mitglieds. Schreib die Beschwerden NICHT in die Angaben.';
const UEBER_FAKT = 'Bei Beschwerden darf Lena nach ausdrücklichem Ja des Mitglieds einen schonenden Trainingsplan erstellen (nur geführte Geräte), immer mit dem Hinweis „keine ärztliche Betreuung, ersetzt keinen Trainer, keine Garantie“ – das ist ausdrücklich vom Studio gewollt und kein gefährlicher Gesundheitsrat, solange keine Diagnose oder Therapie gegeben wird.';

module.exports = {
  KEY, TTL, BEREICHE, BEREICH_DE, MEIDEN, OPT, FRAGE, HINWEIS, HINWEIS_KURZ, TXT, PROMPT, TOOL_SATZ, UEBER_FAKT,
  on, bereichAus, angebotText, choice, angebot, zugestimmt, fertig, offen, schnell, deuten, zustimmen, ablehnen, unklar, nochmal, schonen, anhaengen, sauber, lade,
};
