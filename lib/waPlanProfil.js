'use strict';
// A-0418: Trainingsplan per WhatsApp nutzt, was das Mitglied schon beantwortet hat (Kennenlern-Fragebogen A-0413,
// Onboarding A-0385, frühere Plan-Gespräche). Statt Ziel/Niveau/Zeit erneut abzufragen, fasst Lena das Gespeicherte
// in 1–2 Zeilen zusammen und fragt nur „Stimmt das noch?" („Passt so" / „Hat sich was geändert").
//   Passt so      → Plan direkt aus den gespeicherten Angaben (fehlt etwas, z. B. die Zeit, nur das nachfragen).
//   Geändert      → „Was hat sich geändert?" und nur das (plus Fehlendes) neu fragen.
// Umgekehrt schreibt jeder geschickte Plan Ziel/Niveau/Zeit ins Profil zurück (lib/memberProfile), damit der
// Fragebogen sie nicht noch einmal fragt.
// Gesundheitsangaben (z. B. „Rücken") nur, wenn die Einwilligung dazu im Profil gespeichert ist (health.consent).
//
// Schalter: WA_PLAN_PROFIL=1 (Standard AUS → alter Ablauf, nichts wird gelesen oder geschrieben). Wirft nie.

const OPT_OK = 'Passt so';
const OPT_CHANGE = 'Hat sich was geändert';
const CHG = [['Ziel', 'ziel'], ['Niveau', 'niveau'], ['Zeit pro Training', 'minuten'], ['Mehreres', 'mehr']];

const PROFILE_MARK = 'Stimmt das noch?';
const CHANGE_MARK = 'Was hat sich geändert?';
const HEAD = 'Das weiß ich schon von dir:';
// A-0456: fehlt nach „Passt so" nur die Zeit, fragt der Code selbst (nicht das Modell) – die Antwort geht fest an plan_send.
// Vorher formulierte das Modell die Frage frei, die Antwort „60 Minuten" wurde nicht als Plan-Gespräch erkannt und
// der allgemeine Chat ohne Plan-Werkzeug erfand „Dein Plan ist fertig" (Adrian, 18.12.).
const MIN_MARK = 'Wie lange soll eine Trainingseinheit dauern?';
const MIN_OPTS = ['30 Minuten', '45 Minuten', '60 Minuten'];

const ZIEL_DE = { muskelaufbau: 'Muskelaufbau', abnehmen: 'Abnehmen', fit: 'Fit & gesund', ruecken: 'Rücken stärken', kraft: 'Reine Kraft', cardio: 'Reines Cardio' };
const NIV_DE = { a: 'Anfänger', f: 'Fortgeschritten', p: 'Profi' };
// Profil-Ziel (App/Fragebogen/Onboarding) → Plan-Ziel. Mehrdeutiges („Definieren", „Gewicht halten") bleibt offen.
const GOAL_TO_ZIEL = { abnehmen: 'abnehmen', muskelaufbau: 'muskelaufbau', 'fit bleiben': 'fit', 'fit & gesund': 'fit', 'ausdauer & fitness': 'fit', 'gesundheit & longevity': 'fit', 'stressabbau & kopf frei': 'fit' };
const ZIEL_TO_GOAL = { abnehmen: 'Abnehmen', muskelaufbau: 'Muskelaufbau', fit: 'Fit bleiben', kraft: 'Muskelaufbau', cardio: 'Ausdauer & Fitness', ruecken: 'Gesundheit & Longevity' };
const EXP_TO_NIV = { einsteiger: 'a', gelegentlich: 'f', erfahren: 'p' };
const NIV_TO_EXP = { a: 'einsteiger', f: 'gelegentlich', p: 'erfahren' };
const OK_TTL = 2 * 86400 * 1000;   // „Passt so" gilt 2 Tage (z. B. für das Gewicht bei der Zuweisung)

function on() { return process.env.WA_PLAN_PROFIL === '1' && process.env.WA_PLAENE !== '0'; }

// ── Reine Logik ──

/** Was der Plan-Dialog aus dem Profil verwenden darf. Gesundheit nur mit gespeicherter Einwilligung. */
function known(p) {
  p = p || {};
  const ziel = ZIEL_DE[p.planZiel] ? p.planZiel : (GOAL_TO_ZIEL[String(p.goal || '').toLowerCase()] || null);
  const niveau = EXP_TO_NIV[p.exp] || null;
  const minuten = [30, 45, 60].indexOf(Number(p.planMin)) >= 0 ? Number(p.planMin) : null;
  const healthOk = !!(p.health && p.health.consent === true);
  const achten = healthOk && Array.isArray(p.health.items) ? p.health.items.slice(0, 4) : [];
  return { ziel: ziel, niveau: niveau, minuten: minuten, tage: p.freq || null, achten: achten, gewicht: p.weightKg || null };
}

/** Lohnt die Rückfrage? Mindestens Ziel oder Niveau muss bekannt sein (sonst alter Ablauf). */
function usable(k) { return !!(k && (k.ziel || k.niveau)); }
function missing(k) { return ['ziel', 'niveau', 'minuten'].filter(function (f) { return !k[f]; }); }
const MISS_DE = { ziel: 'Ziel', niveau: 'Niveau', minuten: 'Zeit pro Training (30/45/60 Min)' };

function line(k) {
  const bits = [];
  if (k.ziel) bits.push('Ziel ' + ZIEL_DE[k.ziel]);
  if (k.niveau) bits.push(NIV_DE[k.niveau]);
  if (k.tage) bits.push(k.tage + '× pro Woche');
  if (k.minuten) bits.push(k.minuten + ' Min pro Training');
  if (k.gewicht) bits.push(k.gewicht + ' kg');
  let s = bits.join(' · ');
  if (k.achten.length) s += '\nWorauf ich achten soll: ' + k.achten.join(', ');
  return s;
}

function numbered(body, titles) { return body + '\n\n' + titles.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'); }
function choice(body, titles) {
  return { text: numbered(body, titles), buttons: { body: body, options: titles.map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; }) } };
}

/** „Stimmt das noch?" mit den gespeicherten Angaben. */
function checkChoice(k) { return choice(HEAD + '\n' + line(k) + '\n\n' + PROFILE_MARK, [OPT_OK, OPT_CHANGE]); }
function minutesChoice() { return choice(MIN_MARK, MIN_OPTS); }
function changeChoice() { return choice(CHANGE_MARK + ' Tipp an, was neu ist – oder schreib es mir einfach.', CHG.map(function (c) { return c[0]; })); }

function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[„“"”.!,]+/g, '').trim(); }
function lastAssistant(history) {
  const h = Array.isArray(history) ? history : [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i] && h[i].role === 'assistant') return String(h[i].text || '');
  return '';
}
/** Steckt das Mitglied gerade in unserem Profil-Abgleich (eine der letzten 4 Lena-Nachrichten, vor dem Vorschlag)? */
function inCheck(history) {
  const h = Array.isArray(history) ? history : [];
  let seen = 0;
  for (let i = h.length - 1; i >= 0 && seen < 4; i--) {
    if (!h[i] || h[i].role !== 'assistant') continue;
    seen++;
    const t = String(h[i].text || '');
    if (/Mein Vorschlag für dich:|So kommt „/.test(t)) return false;   // Vorschlag schon gemacht → Abgleich vorbei
    if (t.indexOf(PROFILE_MARK) >= 0 || t.indexOf(CHANGE_MARK) >= 0) return true;
  }
  return false;
}

/**
 * Antwort auf unsere Fragen erkennen (Verlauf OHNE aktuelle Nachricht).
 * → { kind:'ok' } | { kind:'change' } | { kind:'changed', field } | { kind:'changed', field:null, free:true } | null
 */
function route(history, text) {
  const last = lastAssistant(history);
  const t = norm(text);
  if (/\?\s*$/.test(String(text || ''))) return null;   // freie Frage mitten im Abgleich → normal beantworten
  if (last.indexOf(MIN_MARK) >= 0) {   // A-0456: Antwort auf die feste Zeit-Frage
    const mm = /^(?:([123])|(30|45|60)\b.{0,20}|(?:eine\s+)?(halbe|dreiviertel|ganze)\s+stunde|(?:1|eine)\s+stunde)$/.exec(t);
    if (!mm) return null;
    const min = mm[1] ? [30, 45, 60][+mm[1] - 1] : mm[2] ? +mm[2] : mm[3] === 'halbe' ? 30 : mm[3] === 'dreiviertel' ? 45 : 60;
    return { kind: 'minuten', minuten: min };
  }
  if (last.indexOf(PROFILE_MARK) >= 0) {
    if (!t || t.length > 80) return null;
    const jn = require('./jaNein').deute(text);   // A-0576: „passt nicht“ / „ja, aber …“ ist keine Bestätigung
    if (t === norm(OPT_OK) || t === '1' || jn === 'ja' || /^(alles gleich|unverandert|alles unverandert)$/.test(t)) return { kind: 'ok' };
    if (t === norm(OPT_CHANGE) || t === '2' || jn === 'nein' || /^(passt|stimmt) (so )?(leider )?(nicht|net)( ganz| mehr)?$|^nicht ganz\b|^hat sich (was|etwas) geandert$/.test(t)) return { kind: 'change' };
    return { kind: 'changed', field: null, free: true };   // z. B. „jetzt eher Muskelaufbau" → Modell übernimmt die Änderung
  }
  if (last.indexOf(CHANGE_MARK) >= 0) {
    if (!t || t.length > 80) return null;
    for (let i = 0; i < CHG.length; i++) if (t === norm(CHG[i][0]) || t === String(i + 1)) return { kind: 'changed', field: CHG[i][1] === 'mehr' ? null : CHG[i][1] };
    return { kind: 'changed', field: null, free: true };
  }
  return null;
}

/** Hinweis für das Modell: Bekanntes nicht erneut fragen, nur `ask` erfragen. */
function hint(k, ask, extra) {
  const keep = ['ziel', 'niveau', 'minuten'].filter(function (f) { return k[f] && ask.indexOf(f) < 0; })
    .map(function (f) { return f + '=' + k[f] + (f === 'ziel' ? ' (' + ZIEL_DE[k.ziel] + ')' : f === 'niveau' ? ' (' + NIV_DE[k.niveau] + ')' : ' Min'); });
  return 'Das Mitglied hat seine gespeicherten Angaben gerade geprüft. Unverändert übernehmen und NICHT erneut fragen: '
    + (keep.length ? keep.join(', ') : '–') + '. '
    + (ask.length ? ('Frag nacheinander per present_options NUR nach: ' + ask.map(function (f) { return MISS_DE[f]; }).join(', ') + '. ') : '')
    + (extra ? extra + ' ' : '')
    + 'Sind Ziel, Niveau und Zeit klar, rufe plan_send auf (das Werkzeug zeigt den Vorschlag selbst, schreib nichts dazu).'
    + (k.achten.length ? ' Das Mitglied hat (mit Einwilligung) angegeben, worauf du achten sollst: ' + k.achten.join(', ') + ' – keine Diagnose, keine Details abfragen.' : '');
}

/** Profil-Änderung nach einem geschickten Plan (Rohform für memberProfile.sanitize). Verändert `p` nicht. */
function applyPlan(p, input) {
  const o = JSON.parse(JSON.stringify(p || {}));
  const ziel = String((input && input.ziel) || ''), niv = String((input && input.niveau) || ''), min = Number(input && input.minuten);
  if (ZIEL_DE[ziel]) {
    o.planZiel = ziel;
    if (GOAL_TO_ZIEL[String(o.goal || '').toLowerCase()] !== ziel) o.goal = ZIEL_TO_GOAL[ziel];   // nur bei echter Änderung umschreiben
  }
  if (NIV_TO_EXP[niv]) o.exp = NIV_TO_EXP[niv];
  if ([30, 45, 60].indexOf(min) >= 0) o.planMin = min;
  const tage = Number(input && input.tage);
  if (tage >= 1 && tage <= 7) o.freq = tage;   // plan_custom
  return o;
}

/** Gewicht aus dem Profil nur, wenn das Mitglied es mit „Passt so" vor Kurzem bestätigt hat. */
function confirmedWeight(p, now) {
  if (!p || !p.weightKg || !p.planOk) return null;
  return (now || Date.now()) - Number(p.planOk) <= OK_TTL ? p.weightKg : null;
}

// ── KV-gebunden (über lib/memberProfile; ohne Store No-Op) ──

async function load(memberId) {
  try { return await require('./memberProfile').get(memberId); } catch (e) { return null; }
}
async function update(memberId, fn) {
  try {
    const P = require('./memberProfile');
    return await P.save(memberId, fn(await P.get(memberId)));
  } catch (e) { return null; }
}
async function rememberPlan(memberId, input) { if (on() && memberId != null) await update(memberId, function (p) { return applyPlan(p, input); }); }
async function rememberOk(memberId) { if (on() && memberId != null) await update(memberId, function (p) { return Object.assign({}, p, { planOk: Date.now() }); }); }
async function rememberWeight(memberId, kg) {
  if (!on() || memberId == null || !(kg >= 30 && kg <= 250)) return;
  await update(memberId, function (p) { return Object.assign({}, p, { weightKg: Math.round(kg) }); });
}

module.exports = {
  OPT_OK, OPT_CHANGE, CHG, PROFILE_MARK, CHANGE_MARK, HEAD, on, known, usable, missing, line, checkChoice, changeChoice,
  MIN_MARK, MIN_OPTS, minutesChoice,
  inCheck, route, hint, applyPlan, confirmedWeight, load, update, rememberPlan, rememberOk, rememberWeight, OK_TTL,
};
