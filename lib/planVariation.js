'use strict';
// A-0557 (Markus 22.12.2026: „Lena soll niemals zweimal hintereinander den gleichen Trainingsplan machen. Sie soll sich
// immer den Verlauf anschauen, was hatte der Kunde schon für einen Trainingsplan, und Variationen reinbringen.“)
//   • Verlauf = eigener Merker je Mitglied (was wirklich in der App gelandet ist) + aktueller Plan aus MyWellness (nur lesen).
//     Ältere Programme gibt die Lese-Brücke nicht her – der Verlauf wächst also ab dem Einschalten.
//   • Gleicher Plan wie einer der letzten → Übungen tauschen und/oder Wiederholungen ändern. Ziel, Erfahrung, Zeit, Trainingsart,
//     Cardio-Gerät, Schonung und ausdrückliche Übungswünsche bleiben. Gebaut und geprüft wird nur mit lib/planIndividuell.
//   • Geht keine Abwechslung: ehrlicher Text, nie still derselbe Plan.
//   • Merker: nur Programm-Kennung, Plan-Schlüssel, Übungskennungen, Wiederholungen, Zeit – kein Name, keine Gesundheitsangabe.
// Schalter WA_PLAN_VARIATION=1 (Standard aus = Verhalten wie vorher).
const { redisPipeline, hasStore } = require('./store');
const PI = require('./planIndividuell');

const MAX = 8;                      // so viele Pläne merken
const TTL = 400 * 86400;
const LESE_MS = 8000;               // aktueller Plan aus MyWellness: kurz, das Mitglied wartet
const on = () => process.env.WA_PLAN_VARIATION === '1';
const KEY = (id) => 'tp:verlauf:' + String(id);
const TXT = {
  keine: 'Diesen Plan hattest du schon, und eine sinnvolle Abwechslung bekomme ich dafür gerade nicht hin. Einfach noch einmal denselben gebe ich dir nicht. Sag mir gern, was anders sein soll (z. B. Dauer, Geräte oder Schwerpunkt) – oder schreib „Termin Trainingsplanung“, dann suche ich dir einen Termin mit einem Trainer.',
  ungelesen: 'Welchen Plan du bisher hattest, konnte ich gerade nicht nachsehen. Falls er dir bekannt vorkommt, sag Bescheid – dann stelle ich dir einen anderen zusammen.',
};
const bump = async (k) => { try { await require('./opsStat').bump(k); } catch (e) {} };

// ── Inhalt eines gebauten Plans: Übungskennungen je Einheit + Wiederholungen je Übung ──
function inhalt(p) { return { u: p.einheiten.map((e) => e.uebungen.map((x) => x.key)), w: p.einheiten.map((e) => e.uebungen.map((x) => x.wdh)) }; }
const paare = (x) => { const o = []; ((x && x.u) || []).forEach((e, i) => e.forEach((k, j) => o.push(k + ':' + ((x.w && x.w[i] && x.w[i][j]) || '')))); return o.sort(); };
const alle = (x) => ((x && x.u) || []).reduce((l, e) => l.concat(e), []);
/** gleich = selbes Programm, selber Schlüssel oder dieselben Übungen mit denselben Wiederholungen (Reihenfolge zählt nicht) */
function gleich(a, b) {
  if (!a || !b) return false;
  if (a.prog && b.prog && String(a.prog).toLowerCase() === String(b.prog).toLowerCase()) return true;
  if (a.key && b.key && a.key === b.key) return true;
  const x = paare(a); const y = paare(b);
  return x.length > 0 && x.length === y.length && x.every((k, i) => k === y[i]);
}

// Übungen eines bekannten Programms (Katalog oder Lena-Plan); null = unbekannt (z. B. Plan vom Trainer)
async function inhaltVon(prog) {
  try {
    const TP = require('./waTrainingsplan'); const PK = require('./planKatalog'); const AE = require('./waPlanAendern');
    const kat = TP.KAT.individuell.find((e) => e.prog === prog);   // Terminal-Plan: genau so gebaut, wie er in MyWellness liegt
    if (kat) { const R = require('./planRegeln'); const l = R.lesen(kat.code); return l && l.a ? inhalt(R.planBauen(l.a)) : null; }
    const name = TP.planName(prog); if (!name) return null;
    const b = await AE.basis(name, { KAT: TP.katAlle(), PK: PK }); if (!b || !b.w) return null;
    const r = PI.erstellen(Object.assign(AE.alsEingabe(b.w), { katalogFehlt: true }));
    return r.ok && r.p ? inhalt(r.p) : null;
  } catch (e) { return null; }
}

async function merker(memberId) {
  if (!hasStore || !memberId) return { ok: false, liste: [] };
  try {
    const [v] = await redisPipeline([['GET', KEY(memberId)]]);
    const l = v ? JSON.parse(v) : [];
    return { ok: true, liste: Array.isArray(l) ? l.filter((e) => e && e.prog).slice(0, MAX) : [] };
  } catch (e) { return { ok: false, liste: [] }; }
}

/** Erst aufrufen, wenn der Plan wirklich in der App ist. Wirft nie. */
async function merken(memberId, prog) {
  if (!on() || !hasStore || !memberId || !prog) return false;
  try {
    const PK = require('./planKatalog'); try { await PK.laden(); } catch (e) {}
    const alt = await merker(memberId); if (!alt.ok) return false;   // nicht lesbar → Verlauf nicht überschreiben
    const l = PK.nachProg(String(prog).toLowerCase());
    const e = Object.assign({ prog: String(prog), key: (l && l.schluessel) || null, at: Date.now() }, (await inhaltVon(prog)) || {});
    const rest = alt.liste.filter((x, i) => !(i === 0 && x.prog === e.prog));   // Wiederholung desselben Auftrags zählt nicht doppelt
    await redisPipeline([['SET', KEY(memberId), JSON.stringify([e].concat(rest).slice(0, MAX)), 'EX', String(TTL)]]);
    await bump('wa_plan_verlauf_gemerkt');
    return true;
  } catch (e) { return false; }
}

/** Verlauf, neuester zuerst: { gelesen, liste:[{prog,key,u,w}] } – gelesen=false: MyWellness gab gerade keine Auskunft */
async function verlauf(memberId) {
  const m = await merker(memberId); let liste = m.liste.slice(); let gelesen = false;
  try {
    const MW = require('./mwPlan');
    if (MW.configured()) {
      const person = await require('./members').getMember(memberId);
      const r = person ? await MW.planFor(person, LESE_MS) : { ok: false };
      gelesen = r.ok === true;
      if (r.ok && r.found && r.plan && r.plan.name) {
        const TP = require('./waTrainingsplan'); const PK = require('./planKatalog'); try { await PK.laden(); } catch (e) {}
        const kat = TP.katAlle(); const alleP = kat.basis.concat(kat.individuell);
        const passt = (n) => TP.gleicherPlan(n, r.plan.name);
        const i = liste.findIndex((e) => passt(TP.planName(e.prog)));
        if (i >= 0) liste = [liste[i]].concat(liste.filter((e, j) => j !== i));   // läuft gerade → zählt als letzter
        else {
          // Die Brücke kürzt lange Namen: passen mehrere, gelten alle als „läuft gerade“ – lieber einen zu viel meiden als einen wiederholen
          const genau = alleP.filter((e) => e.name === r.plan.name); const da = genau.length ? genau : alleP.filter((e) => passt(e.name));
          const jetzt = [];
          for (const k of da.slice(0, MAX)) { const l = PK.nachProg(String(k.prog).toLowerCase()); jetzt.push(Object.assign({ prog: k.prog, key: (l && l.schluessel) || null, aktuell: true }, (await inhaltVon(k.prog)) || {})); }
          liste = jetzt.concat(liste);
        }
      }
    }
  } catch (e) { gelesen = false; }
  return { gelesen: gelesen, merker: m.ok, liste: liste.slice(0, 2 * MAX) };
}
const letzter = (v, x) => !!v && v.liste.some((e, i) => (i === 0 || e.aktuell) && gleich(e, x));   // nur der zuletzt vergebene
const kennt = (v, x) => !!v && v.liste.some((e) => gleich(e, x));

// ── Abwechslung suchen ──
function abstand(a, b) {   // 0 = gleich, 1 = keine gemeinsame Übung; andere Wiederholungen zählen ein wenig
  const x = new Set(alle(a)); const y = new Set(alle(b)); if (!x.size || !y.size) return 0.5;
  let s = 0; x.forEach((k) => { if (y.has(k)) s++; });
  const px = new Set(paare(a)); let sp = 0; paare(b).forEach((k) => { if (px.has(k)) sp++; });
  return 0.85 * (1 - s / (x.size + y.size - s)) + 0.15 * (1 - sp / Math.max(x.size, y.size));
}
const MUSTER = ['beine', 'druck', 'zug', 'rumpf', 'arme'];
function jeMuster(p) { const o = {}; alle(inhalt(p)).forEach((k) => { const m = PI.UEB[k].muster; (o[m] = o[m] || []).push(k); }); return o; }
/** ausgewogen wie der Wunschplan: je Muskelbereich höchstens eine Übung weniger, keiner fällt ganz weg */
function ausgewogen(p, soll) {
  const a = jeMuster(p); const n = (l) => (l ? l.length : 0);
  if (alle(inhalt(p)).length < alle(inhalt(soll)).length - 1) return false;
  const s = jeMuster(soll); return MUSTER.every((m) => !n(s[m]) || (n(a[m]) >= 1 && n(a[m]) >= n(s[m]) - 1));
}
function kandidaten(r, liste) {
  const mit = r.w.mit || []; const frei = (l) => l.filter((k, i, a) => PI.UEB[k] && mit.indexOf(k) < 0 && a.indexOf(k) === i);
  const s = jeMuster(r.p); const raus = [[]]; const dazu = (l) => { const x = frei(l).sort(); if (x.length && !raus.some((y) => y.join() === x.join())) raus.push(x); };
  const spalte = (i, n) => MUSTER.reduce((l, m) => l.concat((s[m] || []).slice(i, i + n)), []);
  for (let i = 0; i < 3; i++) { dazu(spalte(i, 1)); dazu(spalte(i, 2)); }
  MUSTER.forEach((m) => { dazu(s[m] || []); (s[m] || []).forEach((k) => dazu([k])); });
  for (let n = 1; n <= Math.min(3, liste.length); n++) {   // möglichst nichts aus den letzten Plänen
    const alt = liste.slice(0, n).reduce((l, e) => l.concat(alle(e)), []); dazu(alt);
    MUSTER.forEach((m) => { dazu(alt.filter((k) => PI.UEB[k] && PI.UEB[k].muster === m)); dazu(alt.filter((k) => PI.UEB[k] && PI.UEB[k].muster !== m)); });
  }
  return raus;
}
/**
 * input = Wunsch (plan_custom-Form), r = PI.erstellen(input) mit Plan, v = verlauf()
 * → { ok:true, r, geaendert, hinweis } | { ok:false } (keine Abwechslung möglich)
 */
// Zuerst anders als alle gemerkten; sind alle Möglichkeiten durch, darf ein älterer wiederkommen – der letzte nie.
function variieren(input, r, v) {
  const fest = Math.max(1, v.liste.filter((e) => e.aktuell).length);
  for (let n = v.liste.length; n >= fest; n--) { const x = suchen(input, r, { liste: v.liste.slice(0, n) }); if (x.ok) return x; }
  return v.liste.length ? { ok: false } : { ok: true, r: r, geaendert: false, hinweis: null };
}
function suchen(input, r, v) {
  const neu = (x) => Object.assign({ key: x.schluessel }, inhalt(x.p));
  if (!kennt(v, neu(r))) return { ok: true, r: r, geaendert: false, hinweis: null };
  const eingaben = [input];
  // Aufbau nur wechseln, wenn das Mitglied oft genug kommt und selbst keinen genannt hat
  if (!input.split && Number(input.tage) >= 4 && r.w.split === 'ganz') eingaben.push(Object.assign({}, input, { split: 'ober-unter' }));
  let best = null;
  for (const e of eingaben) {
    for (const raus of kandidaten(r, v.liste)) for (const schema of ['', 'wdh_plus', 'wdh_minus']) {
      if (!raus.length && !schema && e === input) continue;
      const k = PI.erstellen(Object.assign({}, e, { katalogFehlt: true, variante: { raus: raus, schema: schema } }));
      if (!k.ok || !k.p || k.w.zeit !== r.w.zeit) continue;
      const x = neu(k); if (kennt(v, x)) continue;
      if (e === input && !ausgewogen(k.p, r.p)) continue;
      const alt = v.liste.slice(0, 3); const d = alt.map((a) => abstand(x, a));
      const punkte = 0.6 * d[0] + 0.4 * Math.min.apply(null, d) - (schema === 'wdh_minus' ? 0.05 : 0);
      if (!best || punkte > best.punkte + 1e-9) best = { punkte: punkte, r: k };
    }
  }
  return best ? { ok: true, r: best.r, geaendert: true, hinweis: hinweis(best.r) } : { ok: false };
}
// Nur was sicher stimmt: es gab einen Plan, dieser ist anders. Keine Einzelheiten zum alten (den kann ein Trainer angepasst haben).
function hinweis(r) {
  const s = r.w.variante && r.w.variante.schema;
  return 'Damit du nicht zweimal denselben Plan bekommst, habe ich Abwechslung reingebracht: ' + (r.w.variante && r.w.variante.raus ? 'andere Übungen' + (s ? ' und andere Wiederholungen' : '') : s ? 'andere Wiederholungen' : 'ein anderer Aufbau') + '. Ziel und Dauer sind so, wie du sie wolltest.';
}

module.exports = { on, KEY, MAX, TXT, inhalt, gleich, kennt, letzter, inhaltVon, merker, merken, verlauf, abstand, variieren, bump };
