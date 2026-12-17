'use strict';
// A-0371: Trainingsplan-Wunsch auf WhatsApp wird erkannt und geht an den Aktions-Agenten.
delete process.env.WA_PLAENE;
const assert = require('assert');
const PI = require('../lib/waPlanIntent');
const Router = require('../lib/finn/router');
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };

// 1) Wünsche, die vorher beim Concierge landeten
[
  'Erstelle mir einen Trainingsplan für Muskelaufbau und Fett Reduktion',
  'Erstelle mir einen Trainingsplan',
  'ich brauche einen trainingsplan',
  'Kannst du mir einen Trainings-Plan machen?',
  'Plan für Rücken',
  'ich will abnehmen und Muskeln aufbauen, hast du einen Plan für mich?',
  'Hast du einen Plan zum Abnehmen?',
  'Ich möchte einen Trainingsplan für Muskelaufbau',
].forEach((t) => ok(PI.detect(t), 'Plan erkannt: ' + t));

// 2) Termin „Trainingsplanung" und Alltag bleiben unberührt
[
  'Ich möchte einen Termin zur Trainingsplanung buchen',
  'Trainingsplanung buchen',
  'Wie lange läuft mein Vertrag?',
  'Wann habt ihr geöffnet?',
  'Ich möchte meinen Termin morgen absagen',
  'Plan B: ich komme später',
].forEach((t) => ok(!PI.detect(t), 'kein Plan: ' + t));

// 3) Folgeantworten auf unsere Plan-Fragen
const hist = [
  { role: 'user', text: 'Erstelle mir einen Trainingsplan' },
  { role: 'assistant', text: 'Gern! Welches Ziel hast du für deinen Trainingsplan?\n\n1. Muskelaufbau\n2. Abnehmen' },
];
ok(PI.inFlow(hist, 'Muskelaufbau'), 'Folgeantwort im Plan-Gespräch');
ok(PI.inFlow(hist, '2'), 'Zahl im Plan-Gespräch');
ok(!PI.inFlow([{ role: 'assistant', text: 'Dein Termin ist morgen um 15:00.' }], 'Danke'), 'anderes Gespräch');
ok(!PI.inFlow([], 'Muskelaufbau'), 'ohne Verlauf kein Gespräch');
ok(!PI.inFlow(hist, 'Ich möchte außerdem meine Kündigungsfrist wissen, wie lange läuft das noch ungefähr so?'), 'lange neue Frage = neues Thema');

// 4) Schalter
process.env.WA_PLAENE = '0';
ok(!PI.wanted([], 'Erstelle mir einen Trainingsplan'), 'WA_PLAENE=0 aus');
delete process.env.WA_PLAENE;
ok(PI.wanted([], 'Erstelle mir einen Trainingsplan für Muskelaufbau und Fett Reduktion'), 'wanted an');

// 5) Der Router hätte den Wunsch tatsächlich falsch geroutet (Beleg für die Ursache)
ok(Router.route('Erstelle mir einen Trainingsplan für Muskelaufbau und Fett Reduktion', { actor: { kind: 'member' } }).agent === 'concierge', 'Router: Concierge (Ursache)');

// 6) Verdrahtung in waAssistant
const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'waAssistant.js'), 'utf8');
ok(/waPlanIntent'\)\.wanted/.test(src) && /agentsOn\(\) && \(interrupted \|\| !/.test(src), 'waAssistant überspringt Agenten bei Plan-Wunsch');
console.log('wa-plan-intent: ' + n + ' ✓');
