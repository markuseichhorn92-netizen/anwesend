'use strict';
// Betreuung per WhatsApp (A-0385 Etappe 2, lib/waBetreuung.js): Schalter, Weitergabe an den VPS-Dienst, Übergabe an den Plan-/Termin-Weg,
// Fehler = nicht zuständig, Einbau in waAssistant (vor Kennenlernen).

const path = require('path');
const fs = require('fs');
const http = require('http');
const ROOT = path.resolve(__dirname, '..');
const BT = require(path.join(ROOT, 'lib/waBetreuung.js'));
const KL = require(path.join(ROOT, 'lib/waKennenlernen.js'));

async function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
  let last = null, answer = { handled: false };
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; });
    req.on('end', () => {
      last = { url: req.url, token: req.headers['x-token'], body: b ? JSON.parse(b) : null };
      if (req.headers['x-token'] !== 'tok') { res.writeHead(401); return res.end('{}'); }
      if (answer === 'haengt') return;
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port;

  delete process.env.WA_BETREUUNG;
  ok('0 Schalter aus → nichts, kein Netz', !(await BT.turn({ memberId: 1, text: 'Tipp zeigen' })).handled && last === null);
  process.env.WA_BETREUUNG = '1';
  ok('1 ohne URL/Token → nichts', !(await BT.turn({ memberId: 1, text: 'Tipp zeigen' })).handled && last === null);
  process.env.BETREUUNG_URL = url; process.env.BETREUUNG_TOKEN = 'tok';
  ok('2 ohne Mitglied/Text → nichts', !(await BT.turn({ memberId: null, text: 'x' })).handled && !(await BT.turn({ memberId: 1, text: '  ' })).handled && last === null);

  answer = { handled: true, texte: ['Hier dein Tipp'], buttons: [], aktion: 'tipp', uebergabe: null };
  let r = await BT.turn({ memberId: 42, text: 'Tipp zeigen', payload: 'fi_bet_tipp_v1_1' });
  ok('3 handled → Text, Aktion', r.handled && r.texts[0] === 'Hier dein Tipp' && r.aktion === 'tipp');
  ok('4 Anfrage: Pfad, Token, Mitglied, Text, Payload', last.url === '/betreuung/antwort' && last.token === 'tok' && last.body.cid === '42' && last.body.text === 'Tipp zeigen' && last.body.payload === 'fi_bet_tipp_v1_1');

  // A-0459: „erledigt“ ohne Text darf nie Schweigen bedeuten → nicht zuständig + stumm-Markierung
  answer = { handled: true, texte: [], buttons: [], aktion: 'onb', uebergabe: null };
  r = await BT.turn({ memberId: 1, text: 'Abnehmen', payload: 'fi_bet_tag0_v1' });
  ok('3b handled ohne Text → nicht zuständig, stumm markiert', r.handled === false && r.stumm === true && r.aktion === 'onb' && !r.question);
  answer = { handled: true, texte: ['', '  '], buttons: ['x'], aktion: 'ok' };
  r = await BT.turn({ memberId: 1, text: 'Alles gut' });
  ok('3c nur leere Texte → ebenfalls nicht zuständig', r.handled === false && r.stumm === true);
  answer = { handled: true, texte: ['Super!'], buttons: [], aktion: 'ok' };
  r = await BT.turn({ memberId: 1, text: 'Alles gut' });
  ok('3d mit Text bleibt zuständig, kein stumm', r.handled === true && !r.stumm);

  answer = { handled: true, texte: ['Wie oft?'], buttons: ['1–2 Tage', '3 Tage', '4+ Tage', 'zu viel'], aktion: 'onb' };
  r = await BT.turn({ memberId: 1, text: 'Abnehmen' });
  ok('5 Knöpfe, höchstens 3', r.buttons.length === 3 && r.buttons[0] === '1–2 Tage');

  answer = { handled: false, uebergabe: 'plan', prefix: 'Alles klar.', texte: [], buttons: [] };
  r = await BT.turn({ memberId: 1, text: 'Plan von Lena' });
  ok('6 Übergabe Plan → Satz aus Kennenlernen + prefix', !r.handled && r.question === KL.TXT.plan && r.prefix === 'Alles klar.');
  answer = { handled: false, uebergabe: 'termin', texte: [], buttons: [] };
  r = await BT.turn({ memberId: 1, text: 'Termine zeigen' });
  ok('7 Übergabe Termin ohne prefix', !r.handled && r.question === KL.TXT.termin && !r.prefix);
  answer = { handled: false, uebergabe: 'quatsch', texte: [], buttons: [] };
  r = await BT.turn({ memberId: 1, text: 'x' });
  ok('8 unbekannte Übergabe → nichts', !r.handled && !r.question);

  process.env.BETREUUNG_TOKEN = 'falsch';
  ok('9 401 → nicht zuständig', !(await BT.turn({ memberId: 1, text: 'Tipp zeigen' })).handled);
  process.env.BETREUUNG_TOKEN = 'tok';
  process.env.BETREUUNG_URL = 'http://127.0.0.1:1';
  ok('10 Dienst nicht erreichbar → nicht zuständig', !(await BT.turn({ memberId: 1, text: 'Tipp zeigen' })).handled);
  process.env.BETREUUNG_URL = url; answer = 'haengt';
  const t0 = Date.now(); r = await BT.turn({ memberId: 1, text: 'Tipp zeigen' });
  ok('11 Dienst hängt → nach ~4 s nicht zuständig', !r.handled && Date.now() - t0 < 6000);
  srv.closeAllConnections && srv.closeAllConnections(); srv.close();

  const src = fs.readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  const iB = src.indexOf("require('./waBetreuung')");
  ok('12 waAssistant: Hook nach Bewertung, vor Kennenlernen', iB > src.indexOf("require('./waBewertung')") && iB < src.indexOf("require('./waKennenlernen')"));

  if (!pass) { console.log('wa-betreuung: FEHLER'); process.exit(1); }
  console.log('wa-betreuung: alle Prüfungen ok');
}
run().catch((e) => { console.log('FAIL', e && e.message); process.exit(1); });
