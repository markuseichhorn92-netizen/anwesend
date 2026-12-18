'use strict';
// Plan abgelaufen (A-0419, lib/waPlanAblauf.js): Schalter, Knopf-Payloads der Vorlage fi_plan_ablauf_v1,
// Titel ohne Payload, umgeschriebener Text führt in den Plan-Weg (Wer-Frage übersprungen) bzw. Termin-Weg.

const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const PA = require(path.join(ROOT, 'lib/waPlanAblauf.js'));
const KL = require(path.join(ROOT, 'lib/waKennenlernen.js'));
const PI = require(path.join(ROOT, 'lib/waPlanIntent.js'));

function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

  delete process.env.WA_PLAN_ABLAUF;
  ok('0 Schalter aus → nichts', !PA.turn({ text: 'Neuer Plan von Lena', payload: 'fi_plan_ablauf_v1_2' }).question);
  process.env.WA_PLAN_ABLAUF = '1';

  const t = PA.turn({ text: 'Termin buchen', payload: 'fi_plan_ablauf_v1_1' });
  ok('1 Knopf 1 → Termin', t.which === 'termin' && t.question === PA.TXT.termin && t.handled === false);
  const p = PA.turn({ text: 'Neuer Plan von Lena', payload: 'fi_plan_ablauf_v1_2' });
  ok('2 Knopf 2 → Plan-Text = Fragebogen-Text (Wer-Frage übersprungen)', p.which === 'plan' && p.question === KL.TXT.plan);
  ok('3 Titel ohne Payload → Plan', PA.turn({ text: 'neuer Plan von Lena!' }).which === 'plan');
  ok('4 „Termin buchen" als Text bleibt unverändert', !PA.turn({ text: 'Termin buchen' }).question);
  ok('5 fremde Payloads ignoriert', !PA.turn({ text: 'Los geht\'s', payload: 'fi_kl_hallo_v1_1' }).question && !PA.turn({ text: 'x', payload: 'fi_plan_ablauf_v1_3' }).question);
  ok('6 Plan-Text wird als Plan-Wunsch erkannt', PI.detect(p.question) === true);
  ok('7 Termin-Text ist KEIN Plan-Wunsch (geht an den Termin-Agenten)', PI.detect(t.question) === false && /trainingsplanung/i.test(t.question));
  ok('8 Knopftitel ≤ 20 Zeichen (Quick-Reply)', PA.TITLES.every((x) => x.length <= 20));
  const src = fs.readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  ok('9 waAssistant: Hook vor Kennenlernen + Plan-Wunsch aus umgeschriebenem Text', src.indexOf("require('./waPlanAblauf')") > 0 && src.indexOf("require('./waPlanAblauf')") < src.indexOf("require('./waKennenlernen')") && /planWish/.test(src));
  delete process.env.WA_PLAN_ABLAUF;
  if (!pass) { console.log('wa-plan-ablauf: FEHLER'); process.exit(1); }
  console.log('wa-plan-ablauf: alle Prüfungen ok');
}
run();
