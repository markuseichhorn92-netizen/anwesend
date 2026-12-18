'use strict';
// A-0427: WhatsApp-Lena versteht bei der Terminfrage angetippte Listeneinträge UND getippte Zeitangaben.
// Markus-Test 18.12.2026: Liste „Heute | Morgen | Nächste Woche | Später“ angetippt → bei Lena kam „finn:q:0“ an,
// der Concierge (ohne Slot-Werkzeug) antwortete „Ich verstehe deine Eingabe nicht“. Gefälschte KI, Mock-Magicline, KV im Speicher.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
process.env.MAGICLINE_MODE = 'mock';
delete process.env.KV_REST_API_URL; delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.STORAGE_REST_API_URL;
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test'; delete process.env.FINN_LLM_ROUTER;
global.fetch = async function () { throw new Error('NETZ VERBOTEN im Mock-Test'); };

let pass = true;
const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

const calls = [];
let script = [];
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
inject('lib/ai.js', {
  hasAI: true, MODEL: 'test-model', MODEL_PLAN: 'test-model', MODEL_ANALYSIS: 'test-model',
  async messagesRaw(o) {
    calls.push({ tools: (o.tools || []).map((t) => t.name), system: String(Array.isArray(o.system) ? o.system.map((s) => s.text).join('\n') : o.system || ''), last: o.messages[o.messages.length - 1] });
    const next = script.shift();
    if (!next) return { ok: true, content: [{ type: 'text', text: 'Alles klar.' }], stopReason: 'end_turn' };
    return { ok: true, content: next.content, stopReason: 'end_turn' };
  },
  cacheBlocks: (a, b) => [{ type: 'text', text: a }, { type: 'text', text: b }],
});
const X = (text) => ({ type: 'text', text: text });
const lastText = () => { const l = calls[calls.length - 1] && calls[calls.length - 1].last; return l ? (typeof l.content === 'string' ? l.content : JSON.stringify(l.content)) : ''; };

const WA = require(path.join(ROOT, 'lib/whatsapp.js'));
const WAC = require(path.join(ROOT, 'lib/waContext.js'));
const Router = require(path.join(ROOT, 'lib/finn/router.js'));
const Orc = require(path.join(ROOT, 'lib/finn/orchestrator.js'));
const Channels = require(path.join(ROOT, 'lib/finn/channels.js'));

(async function () {
  // ── 1. Twilio-Listenantwort: Body = Eintrags-ID → Titel ──
  const von = { From: 'whatsapp:+4915100000000', MessageSid: 'SMx' };
  let p = WA.parseTwilioInbound(Object.assign({ Body: 'finn:q:0', ListId: 'finn:q:0', ListTitle: 'Heute' }, von))[0];
  ok('1. Liste: Body=ID + ListTitle → Text „Heute“, Payload bleibt die ID', p.text === 'Heute' && p.payload === 'finn:q:0', JSON.stringify(p));
  p = WA.parseTwilioInbound(Object.assign({ Body: 'finn:q:1', ListId: 'finn:q:1' }, von))[0];
  ok('1a. Liste ohne Titel: ID bleibt (wird später über die offene Frage übersetzt)', p.text === 'finn:q:1' && p.payload === 'finn:q:1');
  p = WA.parseTwilioInbound(Object.assign({ Body: 'Termin 2', ListId: 'finn:q:1' }, von))[0];
  ok('1b. Liste mit Titel im Body bleibt unverändert', p.text === 'Termin 2');
  p = WA.parseTwilioInbound(Object.assign({ Body: 'Morgen', ButtonPayload: 'opt_2', ButtonText: 'Morgen' }, von))[0];
  ok('1c. Quick-Reply unverändert', p.text === 'Morgen' && p.payload === 'opt_2');
  p = WA.parseTwilioInbound(Object.assign({ Body: 'Heute' }, von))[0];
  ok('1d. Getippter Text unverändert', p.text === 'Heute' && p.payload === '');

  // ── 2. Rückfall: ID über die offene Frage (waContext) ──
  const open = { options: ['Heute', 'Morgen', 'Nächste Woche', 'Später'] };
  ok('2. finn:q:1 → „Morgen“, opt_1 → „Heute“', WAC.choiceTitle('finn:q:1', open) === 'Morgen' && WAC.choiceTitle('opt_1', open) === 'Heute');
  ok('2a. Unbekannte ID / normaler Text → null', WAC.choiceTitle('finn:q:7', open) === null && WAC.choiceTitle('Heute', open) === null && WAC.choiceTitle('finn:q:0', null) === null);

  // ── 3. Router: Zeitangaben gehen an den Termin-Agenten (der Concierge kann keine Slots suchen) ──
  const R = (t, memo) => Router.route(t, { actor: { kind: 'member', id: '1' } }, memo || { agent: 'concierge' }).agent;
  ['Heute', 'Morgen', 'Freitag 18 Uhr', 'nachmittags', 'Nächste Woche', 'morgen ab 17 Uhr', 'Am Do um 10', 'so gegen 18:30', '24.12.', 'heute abend']
    .forEach((t) => ok('3. „' + t + '“ nach Concierge → Termine', R(t) === 'appointment', R(t)));
  ok('3a. Ohne Vorgeschichte: „Morgen“ → Termine', R('Morgen', {}) === 'appointment');
  ['Ja', 'Danke', 'Passt so', '1–2 Tage', 'Gerne'].forEach((t) => ok('3b. „' + t + '“ bleibt beim Concierge', R(t) === 'concierge', R(t)));
  ok('3c. Vertragsfrage bleibt Vertrag', R('Wie lange läuft mein Vertrag?') === 'contract');
  ok('3d. Andere Agenten behalten ihre Folgeantwort', R('Morgen', { agent: 'contract' }) === 'contract' && R('Morgen 10 Uhr', { agent: 'appointment' }) === 'appointment');
  ok('3e. Interessent bleibt beim Lead-Agenten', Router.route('Morgen', { actor: { kind: 'lead', id: 'x' } }, { agent: 'lead' }).agent === 'lead');

  // ── 4. Ablauf wie im Markus-Test: Concierge fragt mit Liste, Antwort per Liste und per Text ──
  const wa = () => ({ actor: { kind: 'member', id: '1001' }, channel: 'whatsapp', securityScope: 'member' });
  calls.length = 0;
  script = [{ content: [X('Du hast gerade keine Termine gebucht. Wann passt es dir? [[antworten: Heute | Morgen | Nächste Woche | Später]]')] }];
  const q = await Orc.handle(wa(), { message: 'Ich will trainieren', conversationId: 'wa:t1' });
  const wo = Channels.__waOut(q);
  ok('4. Rückfrage → 4 Einträge als Liste mit IDs finn:q:0..3', wo.buttons && wo.buttons.options.length === 4 && wo.buttons.options[1].id === 'finn:q:1' && wo.buttons.options[1].title === 'Morgen', JSON.stringify(wo.buttons));
  script = [{ content: [X('Für morgen habe ich 10:00 und 17:30 frei.')] }];
  const a = await Orc.handle(wa(), { message: 'finn:q:1', payload: 'finn:q:1', conversationId: 'wa:t1' });
  const c1 = calls[calls.length - 1];
  ok('4a. Listentipp „finn:q:1“ → Modell bekommt „Morgen“, nicht die ID', /Morgen/.test(lastText()) && !/finn:q/.test(lastText()), lastText());
  ok('4b. … beim Termin-Agenten mit find_appointment_slots', a.agent === 'appointment' && c1.tools.indexOf('find_appointment_slots') >= 0, a.agent + ' ' + JSON.stringify(c1.tools));
  ok('4c. Prompt verbietet „Ich verstehe deine Eingabe nicht“ und erklärt Freitext-Zeiten', /NIE „Ich verstehe deine Eingabe nicht“/.test(c1.system) && /nachmittags 12–17/.test(c1.system));

  // Index 3 (vierte Option) muss auch klappen – vorher wurden nur 3 Optionen gemerkt.
  script = [{ content: [X('Wann passt es dir? [[antworten: Heute | Morgen | Nächste Woche | Später]]')] }];
  await Orc.handle(wa(), { message: 'Ich will trainieren', conversationId: 'wa:t2' });
  script = [{ content: [X('Okay, sag Bescheid.')] }];
  await Orc.handle(wa(), { message: 'finn:q:3', payload: 'finn:q:3', conversationId: 'wa:t2' });
  ok('4d. Vierter Listeneintrag („Später“) wird übersetzt', /Später/.test(lastText()) && !/finn:q/.test(lastText()), lastText());

  // Getippt statt angetippt
  for (const t of ['Heute', 'Morgen', 'Freitag 18 Uhr']) {
    script = [{ content: [X('Wann passt es dir? [[antworten: Heute | Morgen | Nächste Woche | Später]]')] }];
    await Orc.handle(wa(), { message: 'Ich will trainieren', conversationId: 'wa:t3' + t });
    script = [{ content: [X('Ich schaue nach freien Zeiten.')] }];
    const r = await Orc.handle(wa(), { message: t, conversationId: 'wa:t3' + t });
    const c = calls[calls.length - 1];
    ok('4e. Getippt „' + t + '“ → Termin-Agent mit Slot-Werkzeug', r.agent === 'appointment' && c.tools.indexOf('find_appointment_slots') >= 0 && lastText().indexOf(t) >= 0, r.agent);
  }

  // Frage vor dem Werkzeugaufruf, danach nur Knöpfe (Trockenlauf-Fund mit echtem Modell): Frage bleibt erhalten
  script = [{ content: [X('Morgen ist Samstag. Welche Terminart interessiert dich?'), { type: 'tool_use', id: 'tu_t', name: 'list_appointment_types', input: {} }] },
    { content: [X('[[antworten: Stoffwechselanalyse | Einführungstraining]]')] }];
  const f = await Orc.handle(wa(), { message: 'Morgen', conversationId: 'wa:t11' });
  ok('4h. Frage vor Werkzeug + nur Knöpfe danach → Frage bleibt, Knöpfe da', /Welche Terminart/.test(f.text) && !/nicht weiter/.test(f.text) && f.choicesExplicit && f.choices.length === 2, JSON.stringify({ t: f.text, c: f.choices }));

  // ID ohne gemerkte Optionen: nie als Text ans Modell
  calls.length = 0;
  const e = await Orc.handle(wa(), { message: 'finn:q:2', payload: 'finn:q:2', conversationId: 'wa:t9' });
  ok('4f. Unbekannte ID ohne Optionen → kein Modellaufruf mit der ID', calls.every((c) => !/finn:q/.test(JSON.stringify(c.last))) && e.error === 'empty', JSON.stringify(e));
  // Aus dem Verlauf („1) … 4) …“) als Rückfall
  script = [{ content: [X('Ich schaue nach.')] }];
  await Orc.handle(wa(), { message: 'finn:q:0', payload: 'finn:q:0', conversationId: 'wa:t10', history: [{ role: 'user', text: 'x' }, { role: 'assistant', text: 'Wann passt es dir?\n\n1) Heute\n2) Morgen\n3) Nächste Woche\n4) Später' }] });
  ok('4g. ID über den Verlauf übersetzt („Heute“)', /Heute/.test(lastText()) && !/finn:q/.test(lastText()), lastText());

  console.log(pass ? '\nwa-termin-freitext: alle Prüfungen grün' : '\nwa-termin-freitext: FEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
