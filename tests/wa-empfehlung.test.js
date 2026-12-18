'use strict';
// Empfehlungen automatisch (A-0421, lib/waEmpfehlung.js + lib/empfehlungLog.js): Schalter, Knopf-Payloads der Vorlage
// fi_empfehlung_v1, persönlicher Link (bestehender Weg /einladung?ref=), Weiterleitungs-Text, Prämie korrekt,
// Nachverfolgung nur mit Werber-Code, Einbau in waAssistant / Probetraining / Online-Vertrag.

const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const EM = require(path.join(ROOT, 'lib/waEmpfehlung.js'));
const LOG = require(path.join(ROOT, 'lib/empfehlungLog.js'));
const FMT = require(path.join(ROOT, 'lib/waFormat.js'));

async function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

  delete process.env.WA_EMPFEHLUNG;
  ok('0 Schalter aus → nichts', !(await EM.turn({ text: 'Freund einladen', payload: 'fi_empfehlung_v1_1' })).handled);

  ok('1 Knopf 1 → einladen', EM.which({ payload: 'fi_empfehlung_v1_1' }) === 'einladen');
  ok('2 Knopf 2 → später', EM.which({ payload: 'fi_empfehlung_v1_2', text: 'Später' }) === 'spaeter');
  ok('3 Titel ohne Payload → einladen', EM.which({ text: 'Freund einladen!' }) === 'einladen');
  ok('4 „Später" als Text ohne Payload bleibt normal (kann anderes meinen)', EM.which({ text: 'Später' }) === null);
  ok('5 fremde Payloads ignoriert', EM.which({ payload: 'fi_plan_ablauf_v1_1', text: 'x' }) === null && EM.which({ payload: 'fi_empfehlung_v1_3' }) === null);

  const r = EM.replies('einladen', { firstName: 'anna maria', referralCode: 'MV3ZY' });
  ok('6 zwei Nachrichten: Dank + Weiterleitungs-Text', r.length === 2 && /Danke dir, Anna!/.test(r[0]));
  ok('7 Link = bestehender Einladungsweg mit Code + Vorname', r[1].indexOf('https://mitglieder.fit-inn-trier.de/einladung?ref=MV3ZY&name=Anna') > 0);
  ok('8 Prämie korrekt: Werber 4 Wochen ODER 50 Punkte, Geworbener nur kostenloses Probetraining', /4 Wochen beitragsfrei oder 50 Punkte/.test(r[0]) && /kostenloses Probetraining/.test(r[1]) && !/2 Wochen|gratis trainieren/i.test(r.join(' ')));
  ok('9 keine Gutschrift versprochen ohne Team', /Team meldet sich/.test(r[0]));
  ok('10 Weiterleitungs-Text ohne Lena/KI/Werber-Details (geht an Fremde)', !/Lena|KI|Punkte/.test(r[1]));
  const o = EM.replies('einladen', { firstName: 'Max', referralCode: '' });
  ok('11 ohne Code → Hinweis Mitgliederbereich, kein kaputter Link', o.length === 1 && !/ref=/.test(o[0]) && /Freunde werben/.test(o[0]));
  ok('12 später → eine kurze Nachricht', EM.replies('spaeter', null).length === 1);
  ok('13 WhatsApp-Format lässt den Link heil', FMT.toWhatsApp(r[1]).indexOf('einladung?ref=MV3ZY&name=Anna') > 0);
  ok('14 Knopftitel ≤ 20 Zeichen (Quick-Reply)', EM.TITLES.every((x) => x.length <= 20));

  process.env.WA_EMPFEHLUNG = '1';
  const t = await EM.turn({ memberId: null, payload: 'fi_empfehlung_v1_2', text: 'Später' });
  ok('15 Schalter an: Später → handled ohne Netz', t.handled && t.which === 'spaeter' && t.texts.length === 1);
  delete process.env.WA_EMPFEHLUNG;

  ok('16 Log: Code wird bereinigt', LOG.clean(' ab1c d<script> ') === 'AB1CDSCRIPT');
  ok('17 Log ohne Code/mit falscher Art → nichts', !(await LOG.record('probetraining', { code: '' })) && !(await LOG.record('x', { code: 'AB' })));

  const src = fs.readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  ok('18 waAssistant: Hook nach Plan-Ablauf, vor Kennenlernen', src.indexOf("require('./waEmpfehlung')") > src.indexOf("require('./waPlanAblauf')") && src.indexOf("require('./waEmpfehlung')") < src.indexOf("require('./waKennenlernen')"));
  const bk = fs.readFileSync(path.join(ROOT, 'api/trial/book.js'), 'utf8');
  const ct = fs.readFileSync(path.join(ROOT, 'api/contract/create.js'), 'utf8');
  ok('19 Probetraining + Vertrag merken nur mit Werber-Code, best effort', /if \(b\.referralCode\) \{ try \{ await require\('\.\.\/\.\.\/lib\/empfehlungLog'\)\.record\('probetraining'/.test(bk) && /if \(b\.referralCode\) \{ try \{[^\n]*record\('vertrag'/.test(ct));

  if (!pass) { console.log('wa-empfehlung: FEHLER'); process.exit(1); }
  console.log('wa-empfehlung: alle Prüfungen ok');
}
run().catch((e) => { console.log('FAIL', e && e.message); process.exit(1); });
