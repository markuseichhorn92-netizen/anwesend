'use strict';
// Google-Bewertung per WhatsApp (A-0423, lib/waBewertung.js): Schalter, Knopf-Payloads der Vorlage fi_bewertung_v1,
// Google-writereview-Link, keine Gegenleistung/kein Druck, Einbau in waAssistant.

const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const BW = require(path.join(ROOT, 'lib/waBewertung.js'));
const FMT = require(path.join(ROOT, 'lib/waFormat.js'));

async function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

  delete process.env.WA_BEWERTUNG;
  ok('0 Schalter aus → nichts', !(await BW.turn({ text: 'Jetzt bewerten', payload: 'fi_bewertung_v1_1' })).handled);

  ok('1 Knopf 1 → bewerten', BW.which({ payload: 'fi_bewertung_v1_1' }) === 'bewerten');
  ok('2 Knopf 2 → später', BW.which({ payload: 'fi_bewertung_v1_2', text: 'Später' }) === 'spaeter');
  ok('3 Titel/„Bewertung" ohne Payload → bewerten', BW.which({ text: 'Jetzt bewerten!' }) === 'bewerten' && BW.which({ text: 'Bewertung' }) === 'bewerten' && BW.which({ text: 'Google-Bewertung' }) === 'bewerten');
  ok('4 „Später" als Text ohne Payload bleibt normal', BW.which({ text: 'Später' }) === null);
  ok('5 fremde Payloads/Sätze ignoriert', BW.which({ payload: 'fi_empfehlung_v1_1', text: 'x' }) === null && BW.which({ payload: 'fi_bewertung_v1_3' }) === null && BW.which({ text: 'Ich will eine schlechte Bewertung schreiben, weil' }) === null);

  const r = BW.replies('bewerten', { firstName: 'anna maria' });
  ok('6 eine Nachricht mit Vornamen', r.length === 1 && /Danke dir, Anna!/.test(r[0]));
  ok('7 Google-writereview-Link', r[0].indexOf('https://search.google.com/local/writereview?placeid=ChIJsa_xgxR7lUcRhz81J-YmAj8') > 0);
  ok('8 keine Gegenleistung, kein Sterne-Wunsch (Google-Regeln)', !/Punkte|Gutschein|Prämie|gratis|beitragsfrei|5 ?Sterne|fünf Sterne/i.test(r[0] + BW.TXT.spaeter));
  ok('9 Kritik ausdrücklich willkommen', /Kritik/.test(r[0]));
  ok('10 ohne Namen sauber', /^Danke dir! /.test(BW.replies('bewerten', null)[0]));
  ok('11 später → eine kurze Nachricht mit Rückweg „Bewertung"', BW.replies('spaeter', null).length === 1 && /Bewertung/.test(BW.TXT.spaeter));
  ok('12 WhatsApp-Format lässt den Link heil', FMT.toWhatsApp(r[0]).indexOf('writereview?placeid=ChIJsa_xgxR7lUcRhz81J-YmAj8') > 0);
  ok('13 Knopftitel ≤ 20 Zeichen (Quick-Reply)', BW.TITLES.every((x) => x.length <= 20));

  process.env.WA_BEWERTUNG = '1';
  const t = await BW.turn({ memberId: null, payload: 'fi_bewertung_v1_2', text: 'Später' });
  ok('14 Schalter an: Später → handled ohne Netz', t.handled && t.which === 'spaeter' && t.texts.length === 1);
  const t2 = await BW.turn({ memberId: null, payload: 'fi_bewertung_v1_1', text: 'Jetzt bewerten' });
  ok('15 Schalter an: Bewerten → Link', t2.handled && t2.texts[0].indexOf('writereview') > 0);
  delete process.env.WA_BEWERTUNG;

  const src = fs.readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  ok('16 waAssistant: Hook nach Empfehlung, vor Kennenlernen', src.indexOf("require('./waBewertung')") > src.indexOf("require('./waEmpfehlung')") && src.indexOf("require('./waBewertung')") < src.indexOf("require('./waKennenlernen')"));

  if (!pass) { console.log('wa-bewertung: FEHLER'); process.exit(1); }
  console.log('wa-bewertung: alle Prüfungen ok');
}
run().catch((e) => { console.log('FAIL', e && e.message); process.exit(1); });
