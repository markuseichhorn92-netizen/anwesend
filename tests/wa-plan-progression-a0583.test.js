'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0583 (Folge A-0566, Markus 22.12.2026 „Progression bauen“, Weg A): Lena steigert den Plan auf Wunsch – nur nach ausdrücklichem Ja.
// Teil 1 Regeln (lib/planSteigern), Teil 2 Erkennen, Teil 3 ganzer Weg durch handleInbound (Attrappen): gut und böse.
// Kein Netz, kein Schreiben in MyWellness, nichts gesendet.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_PROFIL', 'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT',
  'WA_PLAN_SCHUTZ', 'WA_PLAN_ZEIT_FEST', 'WA_MITGLIEDSDATEN', 'WA_UEBERLENA_MS', 'WA_UEBERLENA_STICHPROBE', 'WA_ECHTE_KI_MS', 'WA_STORNO_NACHFASSEN', 'WA_BETREUUNG',
  'WA_PLAN_ABLAUF', 'WA_EMPFEHLUNG', 'WA_BEWERTUNG', 'WA_SHOP_EMPFEHLUNG', 'WA_BESCHWERDEN', 'WA_KENNENLERNEN', 'WA_ANTWORT_KNOEPFE', 'WA_BERICHT', 'WA_BILDER', 'WA_RUECKBLICK',
  'WA_FEEDBACK', 'WA_GANZHEITLICH', 'WA_PLAN_BESCHWERDEN', 'WA_PLAN_AENDERN_IDS', 'WA_PLAN_AENDERN_KI', 'MW_BAU_URL', 'MW_KATALOG_URL', 'MW_PLAN_QR_URL', 'TWILIO_WA_QR1_SID', 'TWILIO_WA_MENUE_MITGLIED_SID'].forEach((k) => { delete process.env[k]; });
process.env.FINN_AGENTS = '1';
process.env.WA_ECHTE_KI = '1'; process.env.WA_UEBERLENA = 'an';
process.env.WA_PLAN_INDIVIDUELL = 'direkt'; process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
process.env.WA_PLAN_WARTEN = '1';
process.env.WA_PLAN_PROGRESSION = 'markus'; process.env.WA_PLAN_PROGRESSION_NUR = '+49 151 2044 2244'; process.env.WA_PLAN_VARIATION = '1';
process.env.WA_PLAN_AENDERN = 'markus'; process.env.WA_PLAN_AENDERN_NUR = '+49 151 2044 2244';
process.env.WA_KNOEPFE_REGEL = 'markus'; process.env.WA_KNOEPFE_NUR = '+49 151 2044 2244';
process.env.WA_MENUE = 'markus'; process.env.WA_MENUE_NUR = '+49 151 2044 2244';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1219792680, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
const MARKUS = 'whatsapp:+4915120442244', ANDERE = '4915199999999';
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER, findAllByPhone: async () => [] });
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/studioHours.js', { fetchHours: async () => ({ available: true, openingHours: [], closingHours: [] }) });
const notes = []; const alerts = [];
let vPhone = MARKUS;
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async (m, v, g) => { alerts.push(g); return {}; }, reply: async () => ({}), appendSend: async () => ({}),
  get: async () => ({ id: 'V1', phone: vPhone, takeover: null }), save: async () => ({}) });
inject('lib/journeys/window.js', { state: async () => 'open', isOpen: async () => true, touch: async () => {} });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
inject('lib/waBetreuung.js', { on: () => false, turn: async () => ({ handled: false, texts: [], buttons: [] }) });
inject('api/member/coach.js', { memberDetails: async () => ({ text: 'Vertrag: aktiv' }) });
// Concierge (alter Weg): antwortet wie am 19.12. mit Team-Übergabe – darf bei einem Planwunsch NIE gefragt werden
const agentFragen = [];
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async (o) => { agentFragen.push(o.text); return { handled: true, text: 'Das gebe ich ans Team weiter, jemand meldet sich hier bei dir. 💪', agent: 'concierge' }; } });

const AI = require('../lib/ai');
const AE = require('../lib/waPlanAendern');
const PF = require('../lib/waPlanFlow');
const PK = require('../lib/planKatalog');
const MP = require('../lib/mwPlan');
const WA = require('../lib/waAssistant');
const WAC = require('../lib/waContext');
const PS = require('../lib/waPlanSchutz');
const PH = require('../lib/planHinweis');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

const KATALOG_NAME = 'Fit-Inn · Abnehmen · Fortgeschritten · 30 Min';   // Markus' aktueller Plan (19.12.)
let aktuell = KATALOG_NAME;
MP.planFor = async () => (aktuell ? { ok: true, found: true, plan: { name: aktuell, stufe: 'f', proWoche: 2, gueltigBis: '2027-01-30' } } : { ok: true, found: false });

// Dienst-Attrappe: /mw-katalog, /mw-anlegen, /mw-zuweisen – nichts geht nach außen
const PROG = '0a0b0c0d-1111-4222-8333-444455556666';
let katalog = []; const calls = { anlegen: [], zuweisen: [], katalog: 0 };
global.fetch = async (u, o) => {
  u = String(u);
  if (/mw-katalog$/.test(u)) { calls.katalog++; return { status: 200, json: async () => ({ ok: true, plaene: katalog }) }; }
  if (/mw-anlegen$/.test(u)) {
    const b = JSON.parse(o.body); calls.anlegen.push(b);
    const da = katalog.find((e) => e.schluessel === b.schluessel);
    if (da) return { status: 200, json: async () => ({ ok: true, neu: false, eintrag: da }) };
    const e = { schluessel: b.schluessel, name: b.name, prog: PROG.slice(0, 24) + b.schluessel.slice(0, 12), plan: 'plan-1', ziel: b.ziel, niveau: b.niveau, min: b.min, at: '2026-12-19T16:00:00Z' };
    katalog.push(e); return { status: 200, json: async () => ({ ok: true, neu: true, eintrag: e }) };
  }
  if (/mw-zuweisen$/.test(u)) { calls.zuweisen.push(JSON.parse(o.body)); return { status: 200, json: async () => ({ ok: true, ersetzt: { name: KATALOG_NAME } }) }; }
  return { text: async () => JSON.stringify({ ok: true, answer: 'Coach-Antwort' }), status: 200, json: async () => ({ ok: true }) };
};

// Modell-Attrappe: „deutung“ (Echte KI) wird mitgeschrieben und antwortet wie am 19.12. („Ja, gern“); „urteil“ (Über-Lena) OK;
// „absicht“ (KI-Absicht) nach Skript; erzwungenes plan_aendern → Werkzeugaufruf aus dem Skript; sonst Text.
const deutAnfragen = []; const erzwungen = []; let absichtAntwort = null; const absichtAnfragen = []; let werkzeug = { aenderungen: [{ typ: 'cardio_aus' }] }; let modellKaputt = false;
AI.hasAI = true;
AI.messagesRaw = async (opts) => {
  const tool = opts.tools && opts.tools[0] && opts.tools[0].name;
  if (tool === 'deutung') { deutAnfragen.push(opts.messages[0].content); return { ok: true, content: [{ type: 'tool_use', id: 'd1', name: 'deutung', input: { art: 'option', option: 1, antwort: 'Alles klar!' } }] }; }
  if (tool === 'urteil') return { ok: true, content: [{ type: 'tool_use', id: 'u1', name: 'urteil', input: { ergebnis: 'OK', punkt: '-', grund: 'passt' } }] };
  if (tool === 'absicht') { absichtAnfragen.push(opts.messages[0].content); if (absichtAntwort == null) throw new Error('KI-Absicht ohne Skript gefragt'); return { ok: true, content: [{ type: 'tool_use', id: 'a1', name: 'absicht', input: absichtAntwort }] }; }
  if (modellKaputt) return { ok: false, error: 'ThrottlingException' };
  if (opts.tool_choice && opts.tool_choice.name) erzwungen.push(opts.tool_choice.name);
  if (opts.tool_choice && opts.tool_choice.name === 'plan_aendern') return { ok: true, content: [{ type: 'tool_use', id: 't1', name: 'plan_aendern', input: werkzeug }] };
  return { ok: true, content: [{ type: 'text', text: 'Alles klar.' }] };
};

const req = { headers: { host: 'x.test' } };
const V1 = { id: 'V1', messages: [] };
const S = require('../lib/planSteigern'); const PG = require('../lib/planProgression'); const PI = require('../lib/planIndividuell'); const R = require('../lib/planRegeln');
const TP = require('../lib/waTrainingsplan'); const VA = require('../lib/planVariation'); const KV = require('../lib/finn/kv');
const TAG = 86400000; const WOCHE = 7 * TAG;
// ───────── 1) Regeln ─────────
{
  const alle = TP.KAT.basis.concat(TP.KAT.individuell); const ids = alle.map(S.basisId).filter(Boolean);
  ok(ids.length >= 300, 'fast alle Katalog-Pläne mit festem Inhalt: ' + ids.length);
  ok(!S.basisId(alle.find((e) => /Reine Kraft/.test(e.name))) && !S.basisId(alle.find((e) => /Rücken stärken · Anfänger · 45 Min/.test(e.name))), 'nicht nachbaubare Pläne werden nicht geraten');
  for (const id of ids) {
    const alt = S.basisPlan(id); const niv = alt.niveau; const w = { basis: id };
    ok(!S.unterschied(alt, S.plan(w)).length, 'Ausgangsplan bleibt Übung für Übung: ' + id);
    for (const art of ['offen', 'wdh', 'saetze', 'gewicht', 'pause']) for (const key of [null].concat(S.uebungen(alt).map((x) => x.key))) {
      const v = S.vorschlag({ w, key, art, kg: 40 });
      if (v.typ !== 'plan') { ok(v.typ === 'tipp' || v.typ === 'nein', 'typ'); continue; }
      const r = PI.erstellen(v.w); if (!r.ok) assert.fail('baut nicht: ' + id);
      const d = S.unterschied(alt, r.p); if (!d || !d.length) assert.fail('keine/fremde Änderung ' + id);
      if (new Set(d.map((x) => x.feld)).size !== 1) assert.fail('mehr als eine Sache: ' + id);
      if (key && d.some((x) => x.key !== key)) assert.fail('andere Übung geändert: ' + id);
      for (const x of d) {
        if (x.feld === 'last') assert.fail('Last im Plan geändert');
        if (x.feld === 'wdh') { const e = S.uebungen(alt).find((y) => y.key === x.key); const p = e.last ? e.last / (1.0278 - 0.0278 * x.neu) : 0; if (x.neu > 15 || x.neu - x.alt > (niv === 'p' ? 1 : 2) || p > (niv === 'p' ? 100 : 95)) assert.fail('Wdh-/Reserve-Regel: ' + id + JSON.stringify(x)); }
        if (x.feld === 'saetze' && (x.neu !== x.alt + 1 || x.neu > { a: 3, f: 4, p: 4 }[niv])) assert.fail('Satz-Grenze');
        if (x.feld === 'pause' && (x.alt - x.neu !== 15 || x.neu < 30)) assert.fail('Pausen-Grenze');
      }
      if (r.p.einheiten.some((e, i) => e.max > Math.max(r.p.zeit, alt.einheiten[i].max))) assert.fail('Trainingszeit gesprengt: ' + id);
    }
  }
  n += 1;
  // „mehr Sätze“ senkt nie irgendwo Sätze – auch nicht nach mehreren Schritten an verschiedenen Übungen (Befund Durchsicht)
  for (const id of ids) { let kw = { basis: id }; const ue = S.uebungen(S.basisPlan(id)); for (let i = 0; i < 2 * ue.length; i++) {
    const v = S.vorschlag({ w: kw, key: ue[(i * 2 + 1) % ue.length].key, art: 'saetze' }); if (v.typ !== 'plan') continue;
    const d = S.unterschied(S.plan(kw), S.plan(v.w)); if (d.some((x) => x.feld !== 'pause' && x.neu < x.alt)) assert.fail('leichter statt schwerer: ' + id + ' ' + v.zeilen); kw = v.w; } }
  n += 1;
  // Kette: so lange steigern, bis nichts mehr geht – nie über die Grenzen, immer baubar
  const erreicht = { saetze: {}, pause: {}, wdh: {} };
  for (const id of ids.filter((x) => x[0] === 'g')) for (const art of ['saetze', 'pause', 'wdh']) for (const u of S.uebungen(S.basisPlan(id))) {
    let kw = { basis: id }; const niv = S.basisPlan(id).niveau; let i = 0;
    for (; i < 12; i++) { const v = S.vorschlag({ w: kw, key: u.key, art }); if (v.typ !== 'plan') break; kw = v.w; }
    if (i >= 12) assert.fail('Kette endet nicht: ' + id + art);
    const e = S.uebungen(S.plan(kw)).find((x) => x.key === u.key); const satzMax = { a: 3, f: 4, p: 4 }[niv];
    if (e.saetze > Math.max(satzMax, u.saetze) || e.wdh > Math.max(15, u.wdh) || e.pause < Math.min(30, u.pause)) assert.fail('Grenze überschritten: ' + id + ' ' + u.key + ' ' + JSON.stringify(e));
    if (!PI.erstellen(kw).ok) assert.fail('Ende der Kette baut nicht: ' + id);
    erreicht[art][niv] = art === 'pause' ? Math.min(erreicht.pause[niv] || 999, e.pause) : Math.max(erreicht[art][niv] || 0, e[art]);
  }
  n += 1; console.log('Grenzen erreicht: ' + JSON.stringify(erreicht));
  const lp = (id, o) => S.vorschlag(Object.assign({ w: { basis: id }, key: 'b_legpress', art: 'offen' }, o));
  ok(lp('g:muskelaufbau-a-45').zeilen[0] === 'Beinpresse: 14 statt 12 Wiederholungen', 'Anfänger: +2');
  ok(lp('g:muskelaufbau-f-45').zeilen[0] === 'Beinpresse: 12 statt 10 Wiederholungen', 'Fortgeschritten: +2');
  const f12 = lp('g:fit-f-45', { kg: 80 }); ok(f12.typ === 'tipp' && f12.kg.bis === 84, 'Reserve-Regel 95 %: 65 % × 12 → Gewicht höchstens +5 %');
  const p8 = Object.keys(require('../lib/data/plan-basis-inhalt.json')).find((k) => /^muskelaufbau-p/.test(k)); const pk = S.uebungen(S.basisPlan('g:' + p8)).find((x) => x.wdh === 8).key;
  ok(/: 9 statt 8 Wiederholungen/.test(S.vorschlag({ w: { basis: 'g:' + p8 }, key: pk, art: 'offen' }).zeilen[0]), 'Profi: nur +1');
  ok(S.vorschlag({ w: { basis: 'g:' + p8 }, key: pk, art: 'gewicht', kg: 60 }).kg.bis === 63, 'Profi: auf Wunsch gleich Gewicht');
  ok(lp('g:abnehmen-a-45', { kg: 40 }).kg.bis === 41, 'Anfänger bei 15 Wdh: Gewicht höchstens +2,5 %');
  ok(lp('g:muskelaufbau-a-45', { art: 'gewicht', kg: 40 }).hinweis === 'erst_wdh', 'Anfänger: erst Wiederholungen, dann Gewicht');
  ok(lp('g:abnehmen-a-45', { kg: null }).typ !== 'tipp', 'ohne Angabe nie ein Gewicht');
  ok(S.kgSchritt(12, 'a') === null && S.kgSchritt('x', 'f') === null, 'zu kleiner oder unbekannter Schritt → kein Gewicht');
  // zurück auf Start: 12 + 2 + 1 = 15, dann Gewicht hoch und Wiederholungen zurück
  let w = lp('g:muskelaufbau-a-45').w; w = S.vorschlag({ w, key: 'b_legpress', art: 'offen' }).w; ok(w.progression.b_legpress.wdh === 3, 'zweiter Schritt nur bis 15');
  const z = S.vorschlag({ w, key: 'b_legpress', art: 'offen', kg: 100 }); ok(z.typ === 'plan' && z.kg.bis === 102.5 && !z.w.progression && z.zeilen[0] === 'Beinpresse: 12 statt 15 Wiederholungen', 'Obergrenze: Gewicht +2,5 %, Wiederholungen zurück');
  ok(S.vorschlag({ w: { basis: 'g:muskelaufbau-a-45' }, key: null, art: 'gewicht' }).grund === 'eine_uebung', 'Gewicht nie für alle Übungen');
  ok(S.saubern({ b_legpress: { wdh: 99 }, fremd: { wdh: 2 }, __proto__: { wdh: 1 } }) === null && S.basisPlan('g:__proto__') === null && S.basisPlan('c:quatsch.a') === null, 'fremde Eingaben verworfen');
  const a = PI.erstellen({ basis: 'g:muskelaufbau-a-45' }); const b = PI.erstellen(lp('g:muskelaufbau-a-45').w); ok(a.schluessel !== b.schluessel && a.name !== b.name && /Stufe [0-9a-f]{4}/.test(b.name), 'neue Fassung hat eigenen Schlüssel und Namen');
  ok(JSON.stringify(b.body).indexOf('NaN') < 0 && b.body.workoutSessions[0].physicalActivities.length === S.uebungen(b.p).length + 4, 'Speicherform vollständig (Aufwärmen, Übungen, Cardio, 2× Dehnen)');
  ok(AE.ausName(b.name).angepasst === true, 'Planänderung rät eine Stufe nie aus dem Namen');
}
// ───────── 2) Erkennen ─────────
{
  const ja = { 'Ich möchte bei der Beinpresse mehr Wiederholungen machen': 'wdh', 'Kann ich im Plan mehr Gewicht nehmen?': 'gewicht', 'Mein Trainingsplan ist mir zu leicht': 'offen', 'Plan steigern': 'offen', 'Mach mir bitte einen Satz mehr bei der Beinpresse': 'saetze', 'Ich hätte gern kürzere Pausen': 'pause', 'Der Plan fordert mich nicht mehr, ich will steigern im Training': 'offen', 'weniger Pause zwischen den Sätzen bitte': 'pause' };
  Object.keys(ja).forEach((t) => ok(PG.detect(t) === ja[t], 'erkannt: ' + t + ' → ' + PG.detect(t)));
  ['Wann sollte ich mehr Gewicht nehmen?', 'Ich habe mehr Gewicht auf der Waage', 'Ich will nicht steigern im Training', 'Der Beitrag steigt, mein Plan ist zu teuer', 'Weniger Wiederholungen bitte', 'Das Gewicht ist zu schwer', 'Nimm das Cardio raus', 'Hallo', 'Meine Kraft hat sich gesteigert, Training läuft', 'Was bringt mehr Gewicht im Training?', 'Die App ist zu einfach', 'Ich will abnehmen und mehr Gewicht verlieren im Training'].forEach((t) => ok(PG.detect(t) === null, 'nicht erkannt: ' + t + ' → ' + PG.detect(t)));
  ['Mein Knie tut weh', 'habe Rückenschmerzen', 'Schulter zwickt beim Drücken', 'bin in Physio', 'Probleme mit dem Knie'].forEach((t) => ok(PG.beschwerdeText(t), 'Beschwerde: ' + t));
  ['keine Schmerzen', 'alles schmerzfrei', 'ohne Probleme geschafft', 'Ja, alle sauber'].forEach((t) => ok(!PG.beschwerdeText(t), 'keine Beschwerde: ' + t));
  ['war zwei Wochen krank', 'nach der Pause wieder angefangen', 'hatte eine längere Pause'].forEach((t) => ok(PG.pauseText(t), 'Pause: ' + t));
  ok(!PG.pauseText('kürzere Pausen bitte'), 'Satzpause ist keine Trainingspause');
  ok(PG.kgAus('so 42,5 kg') === 42.5 && PG.kgAus('80') === 80 && PG.kgAus('3 Sätze mit 12') === null && PG.kgAus('9999') === null, 'Gewicht lesen');
  // Befunde der unabhängigen Durchsicht (22.12.)
  ['Mein Knie macht Probleme', 'ich hab Rücken', 'Hexenschuss', 'Knie ist geschwollen', 'Schulter ist blockiert', 'Herzprobleme', 'Arm gebrochen', 'bin noch nicht schmerzfrei', 'nicht ohne Schmerzen', 'noch nicht beschwerdefrei', 'habe es im Kreuz', 'Ich habe Bluthochdruck', 'Fuß verstaucht', 'Ich habe einen Tennisarm', 'Probleme mit den Knien'].forEach((t) => ok(PG.beschwerdeText(t), 'Beschwerde: ' + t));
  ['Die Beinpresse ist kaputt', 'Abbruch gestern, Handy leer', 'Probleme an der Beinpresse', 'Herzlichen Dank', 'ich habe heute Rücken trainiert', 'Beinpresse', 'keine Probleme', 'Rückenstreckung', 'Plan steigern', 'ganz ohne Schmerzen', 'Ja, 1–2 gingen noch'].forEach((t) => ok(!PG.beschwerdeText(t), 'keine Beschwerde: ' + t));
  ['Ich möchte meine Pause verkürzen', 'Ich will mehr Gewicht verlieren, hilft Training?', 'Kann ich die Pause im Vertrag verkürzen'].forEach((t) => ok(PG.detect(t) === null, 'nicht erkannt: ' + t));
  ['Wie lange Pause soll ich zwischen den Sätzen machen?', 'Reicht eine längere Pause zwischen den Sätzen?'].forEach((t) => ok(!PG.pauseText(t), 'Satzpause: ' + t));
  const st = PG.stufe; process.env.WA_PLAN_PROGRESSION = '0'; ok(st() === 'aus' && !PG.on(MARKUS), '0 = aus'); delete process.env.WA_PLAN_PROGRESSION; ok(!PG.on(MARKUS), 'Standard = aus'); process.env.WA_PLAN_PROGRESSION = 'markus'; ok(PG.on(MARKUS) && !PG.on(ANDERE) && !PG.on(''), 'nur die eine Nummer');
  Object.keys(PG.OPT).forEach((k) => ok(PG.OPT[k].length <= 20, 'Knopf höchstens 20 Zeichen: ' + PG.OPT[k]));
}
// ───────── 3) Ganzer Weg ─────────
const PLAN = 'Fit-Inn · Muskelaufbau · Anfänger · 45 Min'; const PROG0 = TP.KAT.basis.find((e) => e.name === PLAN).prog;
let tage = 5; let tageSicher = true; let ruhe = false; let bs = false; let uhr = 0;
const echt = { beschwerden: PG.D.beschwerden };
PG.D.tage = async () => (tage == null ? null : { tage: Array.from({ length: tage }, (_, i) => new Date(Date.now() + uhr - (i + 1) * 2 * TAG).toISOString().slice(0, 10)), sicher: tageSicher });
PG.D.ruhezeit = async () => ruhe; PG.D.jetzt = () => Date.now() + uhr;
const verlaufSetzen = (prog, wochen) => KV.set(VA.KEY(MEMBER.id), [{ prog, at: Date.now() + uhr - wochen * WOCHE }], 86400);
async function reset(o) {
  o = o || {}; [sent, notes, alerts, stats, deutAnfragen, agentFragen, erzwungen, absichtAnfragen, calls.anlegen, calls.zuweisen].forEach((l) => { l.length = 0; });
  absichtAntwort = { aendern: false, neu: false }; V1.messages = []; aktuell = o.plan || PLAN; vPhone = MARKUS; katalog = o.katalog || []; PK._leeren(); tage = o.tage === undefined ? 5 : o.tage; tageSicher = o.sicher !== false; ruhe = !!o.ruhe; bs = o.bs || false; uhr = 0;
  PG.D.beschwerden = o.echt ? echt.beschwerden : async () => { if (bs === 'kaputt') throw new Error('x'); return bs; };
  const keys = await MR.store.redisPipeline([['KEYS', '*']]); for (const k of (keys[0] || [])) await MR.store.redisPipeline([['DEL', k]]);
  if (o.wochen !== null) await verlaufSetzen(o.prog || PROG0, o.wochen === undefined ? 6 : o.wochen);
}
async function sag(text, from, extra) {
  const vor = sent.length; await WA.handleInbound({ req, memberId: MEMBER.id, msg: Object.assign({ from: from || MARKUS, text, id: 'm' + Math.random(), payload: '' }, extra || {}), vorgang: { id: 'V1', messages: V1.messages.slice() } });
  V1.messages.push({ from: 'member', text, at: Date.now() }); const neu = sent.slice(vor); neu.forEach((s) => V1.messages.push({ from: 'team', text: s.text, at: Date.now() })); return neu;
}
const letzte = () => sent[sent.length - 1] || { text: '' }; const titel = () => ((letzte().buttons || {}).options || []).map((o) => o.title).join('|');
const nichts = (m) => ok(!calls.anlegen.length && !calls.zuweisen.length, 'nichts angelegt, nichts zugewiesen: ' + m);
const bis = async (kg) => { await sag('Ich möchte bei der Beinpresse steigern im Training'); await sag('Ja, alle sauber'); await sag(kg || '80 kg'); await sag('Ja, 1–2 gingen noch'); };

(async () => {
  // gut: Fragen → Vorschlag → Ja → anlegen + ersetzen + Notiz
  await reset(); await sag('Ich möchte bei der Beinpresse mehr Wiederholungen machen');
  ok(/„Beinpresse“.*alle Wiederholungen sauber/.test(letzte().text) && titel() === 'Ja, alle sauber|Nicht ganz|Abbrechen', '1. Frage: sauber geschafft? ' + letzte().text + titel());
  await sag('Ja, alle sauber'); ok(/Mit welchem Gewicht/.test(letzte().text), '2. Frage: Gewicht');
  await sag('80 kg'); ok(/1–2 Wiederholungen mehr/.test(letzte().text), '3. Frage: Reserve');
  await sag('1'); ok(/Beinpresse: 14 statt 12 Wiederholungen/.test(letzte().text) && /Soll ich das in deinen Plan übernehmen/.test(letzte().text) && titel() === 'Ja, übernehmen|Lieber so lassen', 'Vorschlag mit zwei Knöpfen: ' + letzte().text);
  ok(/notier sie dir kurz/.test(letzte().text), 'Hinweis auf eigene Gewichte vor dem Ja'); nichts('vor dem Ja'); ok(!deutAnfragen.length && !agentFragen.length && !erzwungen.length, 'fester Ablauf ohne Modell');
  await sag('Ja, übernehmen');
  ok(calls.anlegen.length === 1 && calls.zuweisen.length === 1, 'nach dem Ja: einmal angelegt, einmal zugewiesen'); const an = calls.anlegen[0];
  const reps = an.body.workoutSessions[0].physicalActivities.map((x) => (((x.physicalActivityData.steps || [])[0] || {}).stepData || []).filter((d) => d.n === 'IsoReps').map((d) => d.v)[0]).filter(Boolean);
  ok(reps[0] === 14 && reps.slice(1).every((x) => x === 12) && reps.length === S.uebungen(S.basisPlan('g:muskelaufbau-a-45')).length, 'nur die Beinpresse geändert: ' + reps);
  ok(calls.zuweisen[0].ersetzen === true || JSON.stringify(calls.zuweisen[0]).indexOf('true') >= 0, 'ersetzt den laufenden Plan');
  ok(/in deiner Technogym-App/.test(letzte().text) && /14 statt 12/.test(letzte().text), 'ehrliche Erfolgsmeldung: ' + letzte().text);
  const no = notes.find((t) => /auf Wunsch gesteigert/.test(t)); ok(no && /ausdrücklich Ja/.test(no) && !/80|kg|schmerz|beschwerd/i.test(no), 'Trainer-Notiz ohne Gewicht und Gesundheit: ' + no);
  // direkt danach nochmal → Frist; nach 4 Wochen baut der nächste Schritt auf dem neuen Plan auf
  aktuell = an.name; await sag('Plan steigern'); ok(/frühestens nach vier Wochen/.test(letzte().text) && calls.anlegen.length === 1, 'gleich nochmal steigern: Frist');
  uhr = 5 * WOCHE; V1.messages = []; await bis(); ok(/Beinpresse: 15 statt 14 Wiederholungen/.test(letzte().text), 'nächster Schritt auf der neuen Fassung: ' + letzte().text);
  await sag('Lieber so lassen'); ok(letzte().text === PG.TXT.ende && calls.anlegen.length === 1, 'Nein → nichts');
  await sag('Ja, übernehmen'); ok(letzte().text === PG.TXT.veraltet && calls.anlegen.length === 1, 'alter Knopf → kein Ja');

  // böse: nie ohne eindeutiges Ja
  for (const t of ['ok', 'passt', '👍', 'ja, aber lieber später', 'hmm', 'bitte nicht', 'nein danke', 'Ja, alle sauber']) { await reset(); await bis(); ok(/14 statt 12/.test(letzte().text), 'Vorschlag steht'); await sag(t); nichts('„' + t + '“'); }
  await reset(); await bis(); await sag('ok'); await sag('Ja, übernehmen'); ok(calls.zuweisen.length === 1, 'nach Rückfrage zählt das klare Ja');
  // eine andere Frage von Lena dazwischen: „Ja“ gehört zu der, nicht zum Plan
  const dazwischen = (t) => V1.messages.push({ from: 'team', text: t, at: Date.now() });
  for (const t of ['Ja', 'ja bitte', '1', 'Ja gerne', 'ja mach das']) { await reset(); await bis(); dazwischen('Möchtest du einen Termin zur Körperanalyse?'); await sag(t); nichts('„' + t + '“ auf eine andere Frage'); }
  await reset(); await bis(); dazwischen('Unsere Öffnungszeiten findest du auf der Website.'); await sag('Ja, übernehmen'); ok(calls.zuweisen.length === 1, 'der eindeutige Knopf gilt weiter');
  await reset(); await bis(); await sag('Ja'); ok(calls.zuweisen.length === 1, 'direkt auf den Vorschlag reicht ein klares Ja');
  await reset(); await bis(); V1.messages = []; await sag('Ja'); nichts('Verlauf nicht lesbar → getipptes Ja zählt nicht');
  await reset(); await bis(); await Promise.all([sag('Ja, übernehmen'), sag('Ja, übernehmen')]); ok(calls.zuweisen.length === 1 && calls.anlegen.length === 1, 'doppelt getippt → nur einmal');
  await reset(); await bis(); aktuell = 'Fit-Inn · Abnehmen · Anfänger · 45 Min'; await sag('Ja, übernehmen'); nichts('Plan inzwischen gewechselt'); ok(letzte().text === PG.TXT.geaendert, 'Plan gewechselt');

  // böse: Beschwerden
  await reset(); await sag('Mein Plan ist zu leicht, aber mein Knie schmerzt'); ok(letzte().text === PG.TXT.beschwerden, 'Schmerz im Wunsch'); nichts('Schmerz');
  await reset(); V1.messages.push({ from: 'member', text: 'Ich habe Rückenschmerzen', at: Date.now() - 3 * TAG }); await sag('Plan steigern'); ok(letzte().text === PG.TXT.beschwerden, 'Schmerz vor drei Tagen im Chat');
  await reset(); V1.messages.push({ from: 'member', text: 'Ich habe Rückenschmerzen', at: Date.now() - 40 * TAG }); await sag('Plan steigern'); ok(letzte().text !== PG.TXT.beschwerden, 'alter Chat (40 Tage) blockiert nicht dauerhaft');
  await reset({ bs: true }); await sag('Plan steigern'); ok(letzte().text === PG.TXT.beschwerden, 'hinterlegte Beschwerden');
  await reset({ bs: 'kaputt' }); await sag('Plan steigern'); ok(letzte().text === PG.TXT.unklar, 'nicht prüfbar → nicht steigern, nichts behaupten');
  await reset(); await bis(); bs = true; await sag('Ja, übernehmen'); ok(letzte().text === PG.TXT.beschwerden, 'Beschwerden erst nach dem Vorschlag bekannt'); nichts('Beschwerden vor dem Ja');
  await reset(); await sag('Bei der Beinpresse mehr Gewicht'); await sag('ja aber die Schulter tut weh'); ok(letzte().text === PG.TXT.beschwerden, 'Schmerz mitten im Dialog');
  await reset({ echt: true }); await KV.set('pt:vorab:4915120442244', { einwilligung: 'ja', gesundheit: { beschwerden: [{ name: 'x' }] }, warn: [] }, 999); await sag('Plan steigern'); ok(letzte().text === PG.TXT.beschwerden, 'Vorab-Angaben mit Einwilligung');
  await reset({ echt: true }); await KV.set('pt:vorab:4915120442244', { einwilligung: 'nein', gesundheit: { beschwerden: [{ name: 'x' }] }, warn: [] }, 999); await sag('Plan steigern'); ok(letzte().text !== PG.TXT.beschwerden, 'ohne Einwilligung nicht ausgewertet');

  // böse: Pause und Frist
  await reset(); await sag('Bin nach der Pause wieder da, Plan steigern'); ok(letzte().text === PG.TXT.pause, 'Pause genannt');
  await reset({ tage: 1 }); await sag('Plan steigern'); ok(letzte().text === PG.TXT.pause, 'kaum trainiert');
  await reset({ ruhe: true }); await sag('Plan steigern'); ok(letzte().text === PG.TXT.pause, 'Ruhezeit im Vertrag');
  await reset({ tage: null }); await sag('Beinpresse steigern im Plan'); ok(/zweimal trainiert/.test(letzte().text), 'Trainingstage unbekannt → fragen'); await sag('Nein'); ok(letzte().text === PG.TXT.pause, 'Nein → Pause');
  for (const [plan, frist] of [[PLAN, 4], ['Fit-Inn · Muskelaufbau · Fortgeschritten · 45 Min', 3], ['Fit-Inn · Muskelaufbau · Profi · 45 Min', 2]]) {
    const prog = TP.KAT.basis.find((e) => e.name === plan).prog;
    await reset({ plan, prog, wochen: frist - 0.2 }); await sag('Beinpresse steigern im Plan'); ok(/frühestens nach/.test(letzte().text), frist + ' Wochen: zu früh'); nichts('Frist');
    await reset({ plan, prog, wochen: frist + 0.1 }); await sag('Plan steigern'); ok(/Bei welcher Übung/.test(letzte().text), frist + ' Wochen: jetzt möglich');
  }
  await reset({ wochen: null }); await sag('Beinpresse steigern im Plan'); ok(/mindestens vier Wochen/.test(letzte().text), 'Start unbekannt → fragen'); await sag('Noch nicht so lange'); ok(/noch etwas bei deinem jetzigen Plan/.test(letzte().text), 'zu früh laut Mitglied');

  // Befunde der unabhängigen Durchsicht, ganzer Weg
  await reset(); V1.messages.push({ from: 'member', text: 'Mein Knie macht Probleme', at: Date.now() - TAG }); await sag('Plan steigern'); ok(letzte().text === PG.TXT.beschwerden, 'Knieprobleme im Verlauf');
  for (const t of ['Könnt ihr mal schauen, das Knie tut total weh', 'Habt ihr was gegen Schulterschmerzen']) { await reset(); V1.messages.push({ from: 'member', text: t, at: Date.now() - TAG }); await sag('Plan steigern'); ok(letzte().text === PG.TXT.beschwerden, 'Beschwerde als Frage ans Studio: ' + t); }
  for (const t of ['Die Beinpresse ist kaputt', 'Wie lange Pause soll ich zwischen den Sätzen machen?', 'Wie lange Pause habt ihr über Weihnachten?']) { await reset(); V1.messages.push({ from: 'member', text: t, at: Date.now() - TAG }); await sag('Plan steigern'); ok(/Bei welcher Übung/.test(letzte().text), 'sperrt nicht: ' + t + ' → ' + letzte().text); }
  await reset(); V1.messages.push({ from: 'member', text: 'Ich war 3 Wochen krank', at: Date.now() - TAG }); await sag('Plan steigern'); ok(letzte().text === PG.TXT.pause, 'Krankheit im Verlauf');
  await reset(); V1.messages.push({ from: 'member', text: 'Bietet ihr auch Physio an?', at: Date.now() - TAG }); await sag('Plan steigern'); ok(letzte().text !== PG.TXT.beschwerden, 'Frage ans Studio ist keine Beschwerde');
  await reset({ wochen: null }); await KV.set(PG.ZKEY(MEMBER.id), { letzte: Date.now() - 10 * WOCHE }, 9999); await sag('Beinpresse steigern im Plan'); ok(/mindestens vier Wochen/.test(letzte().text), 'Planbeginn unbekannt, alter Schritt bekannt → trotzdem fragen');
  await sag('Ja, seit einer Woche'); ok(!/sauber geschafft/.test(letzte().text), '„Ja, seit einer Woche“ ist kein Ja');
  await reset({ tage: null }); await sag('Beinpresse steigern im Plan'); await sag('Ja, einmal'); ok(!/sauber geschafft/.test(letzte().text), '„Ja, einmal“ ist kein Ja');
  await reset(); await sag('Beinpresse steigern im Plan'); await sag('Ja, bis auf den letzten Satz'); ok(!/Mit welchem Gewicht/.test(letzte().text), '„bis auf den letzten Satz“ ist kein Ja');
  const offen = () => PG.eingang({ memberId: MEMBER.id, phone: MARKUS, vorgangId: 'V1', verified: true, messages: V1.messages, text: offen.t });
  for (const t of ['Ich hatte Grippe, bitte sag meinen Termin morgen ab', 'Wie lange Pause habt ihr über Weihnachten?', 'Bietet ihr auch Physio an?', 'Ich will meinen Vertrag kündigen']) for (const zw of [false, true]) { await reset(); await sag('Beinpresse steigern im Plan'); if (zw) dazwischen('Gern, bis dann!'); offen.t = t; ok((await offen()) === null, 'geht den normalen Weg: ' + t); }
  for (const re of [/^(tpb|bs:st):/, /^member:profile:/]) { const St = require('../lib/store'); const alt = St.redisPipeline; await reset({ echt: true }); St.redisPipeline = async (c) => { if (c.some((x) => re.test(String(x[1])))) throw new Error('weg'); return alt(c); }; await sag('Plan steigern'); St.redisPipeline = alt; ok(letzte().text === PG.TXT.unklar, 'Speicher nicht lesbar → unklar: ' + letzte().text); }

  // Antworten, die den Plan stehen lassen
  await reset(); await sag('Beinpresse steigern im Plan'); await sag('Nicht ganz'); ok(letzte().text === PG.TXT.nicht1, 'nicht geschafft: Plan bleibt'); await sag('Beinpresse steigern im Plan'); await sag('Nicht ganz'); ok(/5–10 % weniger/.test(letzte().text), 'zweites Mal: leichter'); nichts('nicht geschafft');
  await reset(); await sag('Beinpresse steigern im Plan'); await sag('ja'); await sag('weiß ich nicht'); await sag('nein, war am Limit'); ok(letzte().text === PG.TXT.limit, 'am Limit → bleibt'); nichts('Limit');
  await reset(); await sag('Beinpresse steigern im Plan'); await sag('Abbrechen'); ok(letzte().text === PG.TXT.ende, 'Abbrechen');

  // Gewicht nur als Tipp
  const FIT = 'Fit-Inn · Fit & gesund · Fortgeschritten · 45 Min'; const FP = TP.KAT.basis.find((e) => e.name === FIT).prog;
  await reset({ plan: FIT, prog: FP }); await bis(); ok(/von 80 kg auf höchstens 84 kg/.test(letzte().text) && /an deinem Plan ändert sich nichts/.test(letzte().text), 'Gewicht als Tipp: ' + letzte().text); nichts('Gewichts-Tipp');
  await sag('Plan steigern'); ok(/letzter Schritt ist noch frisch/.test(letzte().text), 'auch nach einem Gewichts-Tipp gilt die Frist');
  await reset({ plan: FIT, prog: FP, wochen: 9 }); await bis(); ok(/leichtere Woche/.test(letzte().text), 'nach über 8 Wochen: Tipp leichtere Woche');
  // alle Übungen
  await reset(); await sag('Plan steigern'); ok(/Bei welcher Übung/.test(letzte().text) && titel() === 'Alle Übungen|Abbrechen', 'Übung erfragen'); await sag('Alle Übungen'); await sag('Ja, alle sauber'); await sag('Ja, 1–2 gingen noch'); ok(/Übungen: 14 statt 12 Wiederholungen/.test(letzte().text), 'alle Übungen: ' + letzte().text);

  // Trainer-Pläne und Unbekanntes
  for (const plan of ['Kevins Spezialplan', 'Fit-Inn · Reine Kraft · Profi · 45 Min', 'Fit-Inn · Muskelaufbau · Anfänger · Stufe abcd · 45 Min']) { await reset({ plan }); await sag('Plan steigern'); ok(letzte().text === PG.TXT.trainer && alerts.length === 1 && notes.length === 1, 'ans Team: ' + plan + ' ' + letzte().text); nichts(plan); }
  await reset(); aktuell = null; await sag('Plan steigern'); ok(letzte().text === PG.TXT.keinPlan, 'kein Plan sichtbar');

  // Lena-Plan, dessen Inhalt nicht mehr passt → nicht anfassen
  const lw = PI.erstellen({ ziel: 'fit', niveau: 'f', minuten: 45, geraete: 'geraete' }); const eintrag = { schluessel: lw.schluessel, name: lw.name, prog: PROG.slice(0, 24) + 'aaaaaaaaaaaa', plan: 'p', ziel: 'fit', niveau: 'f', min: 45, at: '2026-12-01T00:00:00Z' };
  await reset({ plan: lw.name, prog: eintrag.prog, katalog: [eintrag] }); await AE.merke(lw.schluessel, lw.w); await bis(); ok(/Beinpresse|Gewicht/.test(letzte().text) && letzte().text !== PG.TXT.trainer, 'Lena-Plan mit gemerktem Wunsch: ' + letzte().text);
  await reset({ plan: lw.name, prog: eintrag.prog, katalog: [eintrag] }); await AE.merke(lw.schluessel, Object.assign({}, lw.w, { zeit: 60 })); await sag('Plan steigern'); ok(letzte().text === PG.TXT.trainer, 'gemerkter Wunsch ergibt anderen Plan → Team');

  // Schalter aus / fremde Nummer: alter Weg, kein Dialog
  await reset(); process.env.WA_PLAN_PROGRESSION = '0'; await sag('Ich möchte mehr Wiederholungen im Plan'); ok(!/sauber geschafft|Bei welcher Übung/.test(sent.map((s) => s.text).join()) && !(await KV.get(PG.KEY(MEMBER.id))), 'Schalter aus = wie vorher'); process.env.WA_PLAN_PROGRESSION = 'markus';
  await reset(); vPhone = 'whatsapp:+' + ANDERE; await sag('Ich möchte mehr Wiederholungen im Plan', 'whatsapp:+' + ANDERE); ok(!(await KV.get(PG.KEY(MEMBER.id))) && !/Bei welcher Übung/.test(sent.map((s) => s.text).join()), 'andere Nummer = wie vorher');
  // Cardio-Wunsch geht weiter an die Planänderung
  await reset(); await sag('Nimm bitte das Cardio aus meinem Plan raus'); ok(erzwungen.indexOf('plan_aendern') >= 0, 'Planänderung A-0519 unberührt');
  // Protokoll: keine Texte, keine Werte
  ok(require('../lib/privacy') && /'tpg:', 'tpgz:'/.test(require('fs').readFileSync(path.resolve(ROOT, 'lib/privacy.js'), 'utf8')), 'Auskunft/Löschung kennt die neuen Schlüssel');
  console.log('wa-plan-progression-a0583: ' + n + ' Prüfungen ok'); process.exit(0);
})().catch((e) => { console.error(e && e.message, (e && e.stack || '').split('\n').filter((l) => /a0583\.test/.test(l)).slice(0, 3).join('\n')); process.exit(1); });
