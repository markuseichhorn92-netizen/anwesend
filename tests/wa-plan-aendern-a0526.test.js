'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0526 (Markus 19.12.2026 19:44): „Ich will in meinem Trainingsplan keine Cardioübungen haben. Mach die bitte raus.“ → Lena gab wieder „ans Team“.
// Zwei Ursachen: (1) die Echte-KI-Deutung lief VOR der Planänderungs-Erkennung und machte aus dem Satz den Knopf „Ja, gern“ der alten Team-Frage;
// (2) die Wortliste kannte weder „Kardio“ noch zusammengesetzte Wörter (Cardioübungen, Kardiogeräte, Laufbandübung) noch „löschen“.
// Geprüft wird der GANZE Weg durch handleInbound (wie der Twilio-Webhook): offene Knopf-Frage/Plan-Dialog davor, alle Varianten, Knopf-Pfad,
// KI-Absicht als zweiter Weg, fremde Nummer bleibt beim alten Weg, dann Vorschlag → „Ja, so einstellen“ → Zuweisung (Attrappe) + Gewichte-Hinweis,
// „Ändern“ → Folgewunsch, „Nein“ → nichts. Kein Netz, kein Schreiben in MyWellness, nichts gesendet.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_PROFIL', 'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT',
  'WA_PLAN_SCHUTZ', 'WA_PLAN_ZEIT_FEST', 'WA_MITGLIEDSDATEN', 'WA_UEBERLENA_MS', 'WA_UEBERLENA_STICHPROBE', 'WA_ECHTE_KI_MS', 'WA_STORNO_NACHFASSEN', 'WA_BETREUUNG',
  'WA_PLAN_ABLAUF', 'WA_EMPFEHLUNG', 'WA_BEWERTUNG', 'WA_SHOP_EMPFEHLUNG', 'WA_BESCHWERDEN', 'WA_KENNENLERNEN', 'WA_ANTWORT_KNOEPFE', 'WA_BERICHT', 'WA_BILDER', 'WA_RUECKBLICK',
  'WA_FEEDBACK', 'WA_GANZHEITLICH', 'WA_PLAN_BESCHWERDEN', 'WA_PLAN_AENDERN_IDS', 'WA_PLAN_AENDERN_KI', 'MW_BAU_URL', 'MW_KATALOG_URL', 'MW_PLAN_QR_URL', 'TWILIO_WA_QR1_SID', 'TWILIO_WA_MENUE_MITGLIED_SID'].forEach((k) => { delete process.env[k]; });
process.env.FINN_AGENTS = '1';
process.env.WA_ECHTE_KI = '1'; process.env.WA_UEBERLENA = 'an';
process.env.WA_PLAN_INDIVIDUELL = 'direkt'; process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
process.env.WA_PLAN_WARTEN = '1';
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
async function reset() {
  sent.length = 0; notes.length = 0; alerts.length = 0; stats.length = 0; deutAnfragen.length = 0; agentFragen.length = 0; erzwungen.length = 0; absichtAnfragen.length = 0;
  absichtAntwort = null; modellKaputt = false; werkzeug = { aenderungen: [{ typ: 'cardio_aus' }] }; V1.messages = []; aktuell = KATALOG_NAME; vPhone = MARKUS;
  katalog = []; calls.anlegen.length = 0; calls.zuweisen.length = 0; calls.katalog = 0; PK._leeren();
  const keys = await MR.store.redisPipeline([['KEYS', '*']]);
  for (const k of (keys[0] || [])) await MR.store.redisPipeline([['DEL', k]]);
}
async function inbound(text, from, payload) {
  const before = sent.length;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: from || MARKUS, text, id: 'm' + Math.random(), payload: payload || '' }, vorgang: { id: V1.id, messages: V1.messages.slice() } });
  V1.messages.push({ from: 'member', text, at: Date.now() });
  sent.slice(before).forEach((s) => V1.messages.push({ from: 'team', text: s.text, at: Date.now() }));
  return sent.slice(before);
}
// Lenas Frage von 19:07 (Team-Übergabe mit „Ja, gern / Nein, danke“) als offene Knopf-Frage + im Verlauf
const TEAM_FRAGE = 'Ich verstehe dich – du möchtest, dass ich das Cardio aus deinem aktuellen Plan rausnehme und mehr Kraft dazunehme. Das gebe ich ans Team weiter, jemand meldet sich hier bei dir. 💪';
async function alteTeamFrage() {
  V1.messages.push({ from: 'member', text: 'Bist du dran ?', at: Date.now() - 60000 });
  V1.messages.push({ from: 'team', text: TEAM_FRAGE + '\n\n1. Ja, gern\n2. Nein, danke', at: Date.now() - 50000 });
  await WAC.setOpen(MEMBER.id, TEAM_FRAGE, ['Ja, gern', 'Nein, danke'], {});
}
const letzte = () => sent[sent.length - 1];
const titel = (s) => (s && s.buttons && s.buttons.options ? s.buttons.options.map((o) => o.title).join('|') : '');
function istVorschlag(out, satz) {
  const l = letzte();
  ok(deutAnfragen.length === 0, 'keine Echte-KI-Deutung bei Planwunsch: ' + satz);
  ok(agentFragen.length === 0, 'Concierge (alter Team-Weg) wird nicht gefragt: ' + satz);
  ok(alerts.length === 0, 'keine Team-Übergabe: ' + satz);
  ok(erzwungen.indexOf('plan_aendern') >= 0, 'plan_aendern erzwungen: ' + satz);
  ok(l && l.buttons && titel(l) === 'Ja, so einstellen|Ändern|Nein', 'Vorschlag mit „Ja, so einstellen · Ändern · Nein“ (ohne Menü-Knopf): ' + satz + ' → ' + titel(l));
  ok(/Cardio: fällt weg/.test(l.text) && l.text.indexOf(PF.CONFIRM_MARK) >= 0 && /erst nach deinem Ja/.test(l.text), 'Zusammenfassung nennt die Änderung: ' + satz);
  ok(!/ans Team|Team weiter|Trainer passt/i.test(l.text), 'nie „ans Team“: ' + satz);
  ok(calls.zuweisen.length === 0, 'NICHTS zugewiesen vor dem Ja (neue Version = Katalog-Plan „Nur Kraft“ oder neu angelegt): ' + satz);
  ok(stats.indexOf('wa_plan_aendern_wish') >= 0, 'Zähler ohne Inhalt: ' + satz);
}

(async () => {
  // ════════ 1. Markus' echter Verlauf 19:44: offene Team-Frage („Ja, gern / Nein, danke“) + Satz mit „Cardioübungen“ ════════
  await reset(); await alteTeamFrage();
  const S1 = 'Ich will in meinem Trainingsplan keine Cardioübungen haben. Mach die bitte raus.';
  ok(AE.on(MEMBER.id, { phone: MARKUS }) && !AE.on(MEMBER.id, { phone: ANDERE }), 'Schalter „markus“: Nummer in Twilio-Form erkannt, fremde nicht');
  await inbound(S1);
  istVorschlag(null, S1);
  ok(stats.indexOf('wa_plan_aendern_wish') >= 0 && !(await WAC.load(MEMBER.id)).parked, 'alte Team-Frage nicht geparkt (kein „Sollen wir weitermachen?“)');
  const st1 = await WAC.load(MEMBER.id);
  ok(st1.open && (st1.open.options || []).indexOf('Ja, so einstellen') >= 0, 'offene Frage ist jetzt der Vorschlag');
  ok(!/weitermachen\?/.test(letzte().text), 'kein Weitermachen-Angebot angehängt');

  // ════════ 2. Markus 19:07: „Nein du sollst cardio aus meinem Plan nehmen“ als Antwort auf eine Ja/Nein-Frage ════════
  await reset();
  V1.messages.push({ from: 'team', text: 'Aber ich kann dir gern einen *neuen* Plan nach deinen Wünschen bauen: ohne Cardio, dafür mit mehr Kraftübungen. Sollen wir das machen? 💪\n\n1. Ja, gern\n2. Nein, danke', at: Date.now() - 50000 });
  await WAC.setOpen(MEMBER.id, 'Aber ich kann dir gern einen neuen Plan nach deinen Wünschen bauen. Sollen wir das machen?', ['Ja, gern', 'Nein, danke'], {});
  const S2 = 'Nein du sollst cardio aus meinem Plan nehmen';
  await inbound(S2);
  istVorschlag(null, S2);

  // ════════ 3. Varianten – jeweils mit offenem Plan-Gespräch (A-0456) UND offener Knopf-Frage davor ════════
  const VARIANTEN = ['Kardiogeräte rausnehmen', 'Nimm die Kardiogeräte raus', 'Kardio raus', 'ohne Cardiogeraete', 'ich will kein Cardio mehr', 'lass die Laufbandübung weg', 'mehr Kraft statt Cardio',
    'Kannst du Cardio aus meinem Trainingsplan löschen und stattdessen noch ein paar Kraftübungen mit reinnehmen?', 'Ich möchte aber kein cardio drinnen haben', 'Nimm das Cardio raus', 'Cardio raus, dafür Übungen rein'];
  for (const s of VARIANTEN) {
    await reset(); await alteTeamFrage(); await PS.openDialog(MEMBER.id, 'test');
    await inbound(s);
    istVorschlag(null, s);
    ok(!sent.some((x) => /Wer soll deinen Trainingsplan erstellen|Stimmt das noch\?|Passt so/.test(x.text)), 'keine Wer-Frage / kein Profil-Abgleich davor: ' + s);
  }

  // ════════ 4. Knopf-Pfad: nur die Kennung des Knopfs kommt an („opt_1“ = erste Option) → gilt als Knopf, kein Planwunsch, keine Deutung ════════
  await reset(); await alteTeamFrage();
  await inbound('opt_2');
  ok(deutAnfragen.length === 0 && erzwungen.indexOf('plan_aendern') < 0, 'Knopf „Nein, danke“ per Kennung: kein Planwunsch, keine Deutung');

  // ════════ 5. Zweiter Weg: KI-Absicht, wenn die Wortliste nichts findet, der Satz aber vom Plan handelt ════════
  await reset(); await alteTeamFrage();
  const S5 = 'Mein Programm bitte so umgestalten, dass ich am Ende nicht mehr so außer Atem bin';
  ok(!AE.detect(S5, []) && AE.bezug(S5), 'Vorbedingung: Wortliste findet nichts, Plan-Bezug ja');
  absichtAntwort = { aendern: true, neu: false };
  await inbound(S5);
  ok(absichtAnfragen.length === 1 && /NACHRICHT DES MITGLIEDS/.test(absichtAnfragen[0]), 'KI-Absicht einmal gefragt');
  istVorschlag(null, S5 + ' (KI-Absicht)');
  // KI sagt „kein Änderungswunsch“ → alter Weg (Deutung der offenen Frage)
  await reset(); await alteTeamFrage();
  absichtAntwort = { aendern: false };
  await inbound('Mein Programm passt mir eigentlich ganz gut so wie es ist');
  ok(absichtAnfragen.length === 1 && erzwungen.indexOf('plan_aendern') < 0, 'KI-Absicht nein → kein plan_aendern');
  // Ausdrücklich neuer Plan → kein Änderungswunsch
  await reset();
  absichtAntwort = { aendern: true, neu: true };
  await inbound('Ich hätte gern ein ganz anderes Programm für den Winter');
  ok(erzwungen.indexOf('plan_aendern') < 0, 'KI „neu“ → kein plan_aendern');
  // KI-Weg abschaltbar, Ausfall → false (alter Weg, kein Absturz)
  await reset(); process.env.WA_PLAN_AENDERN_KI = '0';
  await inbound(S5);
  ok(absichtAnfragen.length === 0 && erzwungen.indexOf('plan_aendern') < 0, 'WA_PLAN_AENDERN_KI=0: kein Modellaufruf, alter Weg');
  delete process.env.WA_PLAN_AENDERN_KI;
  ok((await AE.absicht('Nein, danke', [])) === false && (await AE.absicht('', [])) === false, 'KI-Absicht: ohne Plan-Bezug nie ein Modellaufruf');
  // Antwort auf die offene Frage (Knopftitel frei getippt) → keine KI-Absicht
  await reset(); await alteTeamFrage();
  await inbound('Nein, danke');
  ok(absichtAnfragen.length === 0 && erzwungen.indexOf('plan_aendern') < 0, '„Nein, danke“ auf die Frage: kein Planwunsch');

  // ════════ 6. Fremde Nummer: bisheriger Weg (Deutung + Concierge), nichts erzwungen, nichts gebaut ════════
  await reset(); vPhone = ANDERE; await alteTeamFrage();
  await inbound(S1, ANDERE);
  ok(erzwungen.indexOf('plan_aendern') < 0 && calls.anlegen.length === 0 && calls.zuweisen.length === 0, 'fremde Nummer: kein plan_aendern, nichts gebaut');
  ok(deutAnfragen.length === 1 || agentFragen.length === 1, 'fremde Nummer: Deutung bzw. Concierge wie bisher');

  // ════════ 7. Ganze Kette: Vorschlag → „Ja, so einstellen“ → Zuweisung (Attrappe) → Bestätigung mit Gewichte-Hinweis ════════
  await reset(); await alteTeamFrage();
  await inbound(S1);
  istVorschlag(null, 'Kette');
  const vorschlag = letzte();
  await inbound('Ja, so einstellen');
  ok(calls.zuweisen.length === 1 && calls.zuweisen[0].ersetzen === true, 'Ja → genau eine Zuweisung, mit Ersetzen: ' + JSON.stringify(Object.keys(calls.zuweisen[0] || {})));
  ok(calls.zuweisen[0].prog && /Nur Kraft/.test(vorschlag.text), 'zugewiesen wird die NEUE Version (Nur Kraft) aus dem Vorschlag: ' + vorschlag.text.split('\n')[0]);
  const best = letzte();
  ok(/ist jetzt in deiner Technogym-App/.test(best.text) && best.text.indexOf(PH.MARKER) >= 0, 'Bestätigung + Gewichte-Hinweis (A-0504): ' + best.text.slice(0, 90).replace(/\n/g, ' '));
  ok(/ersetzt deinen bisherigen Plan/.test(best.text), 'sagt, dass der alte Plan ersetzt wurde');
  ok(alerts.length === 0, 'Kette ohne Team-Übergabe');
  // Knopf-Kennung statt Titel: „opt_1“ = Ja
  await reset(); await inbound(S1); await inbound('opt_1');
  ok(calls.zuweisen.length === 1, 'Ja per Knopf-Kennung opt_1 → Zuweisung');

  // ════════ 8. „Ändern“ → Rückfrage → Folgewunsch (Wortliste erkennt die Antwort auf die Rückfrage) ════════
  await reset(); await inbound(S1);
  await inbound('Ändern');
  ok(/Was soll an deinem Plan anders sein\?/.test(letzte().text) && calls.zuweisen.length === 0, '„Ändern“ → „Was soll an deinem Plan anders sein?“, nichts zugewiesen');
  werkzeug = { aenderungen: [{ typ: 'cardio_aus' }, { typ: 'zeit', wert: '45' }] }; erzwungen.length = 0;
  await inbound('45 Minuten');
  ok(erzwungen.indexOf('plan_aendern') >= 0 && /Dauer: 45 statt 30 Minuten/.test(letzte().text) && titel(letzte()) === 'Ja, so einstellen|Ändern|Nein', 'Folgewunsch → neuer Vorschlag mit 45 Minuten');
  ok(calls.zuweisen.length === 0, 'weiter nichts zugewiesen');

  // ════════ 9. „Nein“ → nichts ════════
  await reset(); await inbound(S1);
  await inbound('Nein');
  ok(/trage ich nichts ein/.test(letzte().text) && calls.zuweisen.length === 0, '„Nein“ → nichts eingetragen');

  // ════════ 10. Trainer-Plan / kein Plan: ehrlich, ohne Knöpfe, ohne „ans Team“ ════════
  await reset(); aktuell = 'Maria Trainerplan Oberkörper'; await alteTeamFrage();
  await inbound(S1);
  const nurMenue = (x) => !x.buttons || titel(x) === '' || titel(x) === '☰ Menü';   // A-0475: an eine Antwort ohne Frage darf nur der Menü-Knopf hängen
  ok(/persönlicher Plan von unserem Team/.test(letzte().text) && nurMenue(letzte()) && !alerts.length && !/ans Team weiter/.test(letzte().text), 'Trainer-Plan: nie anfassen, ehrlich erklären, neuen Plan anbieten (höchstens Menü-Knopf)');
  await reset(); aktuell = null;
  await inbound(S1);
  ok(/aktuellen Plan kann ich gerade nicht sehen/.test(letzte().text) && !alerts.length, 'kein Plan sichtbar: ehrlich');

  // ════════ 11. Modell-Ausfall beim Werkzeug: ehrliche Bitte, nochmal zu schreiben – nicht „ans Team“ ════════
  await reset(); modellKaputt = true;
  await inbound(S1);
  ok(/noch einmal/.test(letzte().text) && !/Team/.test(letzte().text) && alerts.length === 0, 'Ausfall: ehrlich, nochmal schreiben');

  // ════════ 12. Kein Planwunsch: Frage geht wie bisher (Concierge) ════════
  await reset();
  await inbound('Wann habt ihr am Sonntag geöffnet?');
  ok(agentFragen.length === 1 && erzwungen.indexOf('plan_aendern') < 0, 'normale Frage: Concierge wie bisher');

  console.log('wa-plan-aendern-a0526: ' + n + ' ✓');
})().catch((e) => { console.error(e); process.exit(1); });
