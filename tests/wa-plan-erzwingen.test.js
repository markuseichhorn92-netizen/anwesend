'use strict';
// A-0376: Plan-Wunsch (auch als Sprachnachricht „🎤 abgeschrieben: …") darf nie ohne Werkzeug beim Coach
// enden. tryAction erzwingt im ersten Schritt present_options (neuer Wunsch) bzw. ein Werkzeug (Folgeantwort).
delete process.env.WA_PLAENE; process.env.WA_PLAN_WHO = '0';   // A-0379: dieser Test prüft den Zwang ohne Wer-Frage
const assert = require('assert');
const AI = require('../lib/ai');
const M = require('../lib/members');
const WAAgent = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };
const Q = '🎤 abgeschrieben: Erstell mir mal bitte einen Trainingsplan in meiner TechnoGym App, ein Zweiersplit Oberkörper, Unterkörper, Ziel, Muskelaufbau.';

(async () => {
  AI.hasAI = true;
  M.createSession = async () => 'tok'; M.destroySession = async () => {};
  const calls = [];
  let script = [];
  AI.messagesRaw = async (o) => { calls.push(o); return script.shift(); };

  // 1) Modell antwortet nur mit Text: früher handled:false (-> Coach-Hinweis „Trainer erstellt“), jetzt behandelt
  calls.length = 0; script = [{ ok: true, content: [{ type: 'text', text: 'Gern! Welches Niveau hast du?' }] }];
  let r = await WAAgent.tryAction({ req, memberId: 1, question: Q, history: [{ role: 'user', text: Q }], health: false, verified: true });
  ok(r.handled === true && /Niveau/.test(r.text), 'Text-Antwort bei Plan-Wunsch wird behandelt');
  ok(calls[0].tool_choice && calls[0].tool_choice.name === 'present_options', 'neuer Wunsch erzwingt present_options');

  // 2) Modell fragt per Buttons
  calls.length = 0; script = [{ ok: true, content: [{ type: 'tool_use', id: 't1', name: 'present_options', input: { text: 'Welches Niveau?', options: ['Anfänger', 'Fortgeschritten', 'Profi'] } }] }];
  r = await WAAgent.tryAction({ req, memberId: 1, question: Q, history: [{ role: 'user', text: Q }], health: false, verified: true });
  ok(r.handled && r.buttons && r.buttons.options.length === 3, 'Rückfrage mit Buttons');

  // 3) Folgeantwort im Plan-Gespräch: Werkzeugzwang „any", nicht present_options
  calls.length = 0; script = [{ ok: true, content: [{ type: 'text', text: 'Alles klar.' }] }];
  const h = [{ role: 'user', text: 'Trainingsplan bitte' }, { role: 'assistant', text: 'Welches Ziel hast du für deinen Trainingsplan?' }, { role: 'user', text: 'Muskelaufbau' }];
  r = await WAAgent.tryAction({ req, memberId: 1, question: 'Muskelaufbau', history: h, health: false, verified: true });
  ok(calls[0].tool_choice && calls[0].tool_choice.type === 'any', 'Folgeantwort erzwingt irgendein Werkzeug');

  // 4) Kein Plan-Wunsch: unverändert (kein Zwang, Text ohne Werkzeug -> Coach)
  calls.length = 0; script = [{ ok: true, content: [{ type: 'text', text: 'Hi' }] }];
  r = await WAAgent.tryAction({ req, memberId: 1, question: 'Wie lange läuft mein Vertrag?', history: [], health: false, verified: true });
  ok(r.handled === false && !calls[0].tool_choice, 'anderes Thema unverändert');

  // 5) WA_PLAENE=0: kein Zwang
  process.env.WA_PLAENE = '0'; calls.length = 0; script = [{ ok: true, content: [{ type: 'text', text: 'Hi' }] }];
  r = await WAAgent.tryAction({ req, memberId: 1, question: Q, history: [], health: false, verified: true });
  ok(r.handled === false && !calls[0].tool_choice, 'Schalter aus = wie früher');
  console.log('wa-plan-erzwingen: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
