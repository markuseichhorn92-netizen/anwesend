'use strict';
// A-0481 Stoffwechselanalyse per WhatsApp (lib/waStoffwechsel.js, api/stoffwechsel-intern.js): Schalter (aus/markus/alle),
// Terminart-Erkennung, feste Texte mit Links aus dem Hilfe-Center, Paket bei offenem Fenster sofort, sonst bei der ersten Antwort,
// Danke → nur Paket, Frage → Paket vorab + Lena antwortet normal, Knöpfe, Termin verschieben → Termin-Weg, Erinnerung → Checkliste,
// kein Doppelversand, Chat-Buchung, signierter interner Endpunkt, Einbau im Webhook/Werkzeug, Knopf-Längen.

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');

const storePath = require.resolve(path.join(ROOT, 'lib/store.js'));
const DB = new Map();
function fakePipeline(cmds) {
  return Promise.resolve((cmds || []).map((c) => {
    const op = String(c[0]).toUpperCase();
    if (op === 'GET') return DB.has(c[1]) ? DB.get(c[1]) : null;
    if (op === 'SET') { DB.set(c[1], c[2]); return 'OK'; }
    if (op === 'DEL') { const had = DB.delete(c[1]); return had ? 1 : 0; }
    if (op === 'EXPIRE') return 1;
    return null;
  }));
}
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: { hasStore: true, redisPipeline: fakePipeline } };

const SW = require(path.join(ROOT, 'lib/waStoffwechsel.js'));

let pass = true;
const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (!c && x !== undefined ? ' → ' + JSON.stringify(x).slice(0, 300) : '')); };

const MARKUS = '+4915120442244', FREMD = '+4917612345678';
const AT = Date.parse('2026-12-22T16:00:00Z');   // Di 22.12. 17:00 Berlin

(async () => {
  // 1 Schalter
  delete process.env.WA_STOFFWECHSEL;
  ok('1a aus ohne Schalter', !SW.on() && !SW.fuer(MARKUS));
  ok('1b aus → buchung tut nichts', (await SW.buchung({ phone: MARKUS, at: AT, titel: 'Beratung Stoffwechsel-Coaching' })).grund === 'aus');
  ok('1c aus → turn nichts', !(await SW.turn({ phone: MARKUS, text: 'Stoffwechsel' })).handled);
  process.env.WA_STOFFWECHSEL = 'markus'; process.env.WA_STOFFWECHSEL_NUR = '4915120442244';
  ok('1d markus: nur Markus', SW.fuer(MARKUS) && SW.fuer('015120442244') && !SW.fuer(FREMD));
  process.env.WA_STOFFWECHSEL = '1';
  ok('1e alle', SW.fuer(FREMD));
  process.env.WA_STOFFWECHSEL = 'markus';

  // 2 Terminart
  ok('2a Magicline-Titel erkannt', SW.istStoffwechsel('Beratung Stoffwechsel-Coaching') && SW.istStoffwechsel('Stoffwechselanalyse') && SW.istStoffwechsel('uVida Analyse'));
  ok('2b andere nicht', !SW.istStoffwechsel('Trainingsplanung') && !SW.istStoffwechsel('Gesundheits-Check-Up / Inbody Analyse') && !SW.istStoffwechsel('Probetraining'));
  ok('2c andere Terminart → nichts gemerkt', (await SW.buchung({ phone: MARKUS, at: AT, titel: 'Trainingsplanung' })).grund === 'andere_terminart' && !DB.has('sw:4915120442244'));

  // 3 Zeit + Texte
  ok('3a Termintext Berlin', SW.terminText(AT) === ' am Di, 22.12. um 17:00 Uhr', SW.terminText(AT));
  const st0 = { vorname: 'Markus', at: AT };
  const info = SW.infoReply(st0, MARKUS);
  ok('3b Paket: Name, Termin, Adresse', /^Hi Markus, /.test(info.body) && info.body.indexOf('am Di, 22.12. um 17:00 Uhr') > 0 && info.body.indexOf('Auf Hirtenberg 8') > 0);
  ok('3c Paket: Vorbereitung aus dem Hilfe-Center', /2 Stunden vorher nichts essen/.test(info.body) && /Koffein/.test(info.body) && /Wasser ist erlaubt/.test(info.body) && /intensives Training/.test(info.body));
  ok('3d Paket: uVida-Registrier-Link + Artikel-Link (fest)', info.body.indexOf(SW.LINKS.uvida) > 0 && info.body.indexOf(SW.LINKS.artikel) > 0);
  ok('3e Links exakt wie im Hilfe-Artikel', SW.LINKS.uvida === 'https://my.uvida.app/#/register/ceef9ed1-f553-4a30-b0e4-ef2c50eceb7d' && SW.LINKS.artikel === 'https://hilfe.fit-inn-trier.de/artikel/stoffwechselanalyse-coaching');
  ok('3f kein Preis/keine erfundenen Angaben', !/€|Preis|kostenlos/.test(info.body + SW.TXT.checkliste));
  const ids = info.options.map((o) => o.id);
  ok('3g Knöpfe: Frage, Verschieben', ids[0] === 'sw:frage' && ids[1] === 'sw:verschieben');
  ok('3h Knopftitel ≤ 20 Zeichen', info.options.every((o) => o.title.length <= 20));
  ok('3i ohne Name/Zeit sauber', /^Hi, /.test(SW.infoReply({}, MARKUS).body) && SW.infoReply({}, MARKUS).body.indexOf('Dein Termin ist eingetragen') > 0);
  const chk = SW.checkReply(st0, MARKUS);
  ok('3j Checkliste morgen + Uhrzeit + uVida', /morgen um 17:00 Uhr/.test(chk.body) && (chk.body.match(/☐/g) || []).length === 4 && chk.body.indexOf(SW.LINKS.uvida) > 0);
  process.env.WA_MENUE = 'markus'; process.env.WA_MENUE_NUR = '4915120442244';
  ok('3k Menü-Knopf nur wenn Menü an', SW.infoReply(st0, MARKUS).options.length === 3 && SW.infoReply(st0, MARKUS).options[2].id === 'menu:open');
  delete process.env.WA_MENUE;

  // 4 Buchung außerhalb des Fensters → wartet; erste Antwort „Danke“ → Paket, erledigt
  DB.clear();
  const SENT = []; const send = async (to, r) => { SENT.push({ to, r }); return true; };
  let r = await SW.buchung({ phone: MARKUS, vorname: 'Markus Eichhorn', at: AT, bid: '9001', titel: 'Beratung Stoffwechsel-Coaching', send });
  ok('4a ohne Fenster: nichts gesendet, offen', r.status === 'offen' && SENT.length === 0);
  let t = await SW.turn({ phone: MARKUS, text: 'Danke!' });
  ok('4b „Danke“ → Paket als Antwort', t.handled && t.reply && t.reply.body.indexOf(SW.LINKS.uvida) > 0 && /^Hi Markus,/.test(t.reply.body), t);
  t = await SW.turn({ phone: MARKUS, text: 'Danke' });
  ok('4c danach nicht nochmal', !t.handled && !t.vorab);

  // 5 Erste Antwort ist eine Frage → Paket vorab, Lena antwortet normal
  DB.clear();
  await SW.buchung({ phone: MARKUS, at: AT, bid: '9002', titel: 'Stoffwechselanalyse', send });
  t = await SW.turn({ phone: MARKUS, text: 'Muss ich nüchtern kommen?' });
  ok('5a Frage → vorab Paket, nicht erledigt', !t.handled && t.vorab && t.vorab.body.indexOf(SW.LINKS.artikel) > 0);
  ok('5b danach normal', !(await SW.turn({ phone: MARKUS, text: 'Und Kaffee?' })).vorab);

  // 6 Fenster offen → sofort senden, kein Doppelversand
  DB.clear(); SENT.length = 0;
  r = await SW.buchung({ phone: MARKUS, vorname: 'Markus', at: AT, bid: '9003', titel: 'Stoffwechselanalyse', fensterOffen: true, send });
  ok('6a Fenster offen → gesendet', r.status === 'gesendet' && SENT.length === 1 && SENT[0].to === MARKUS && SENT[0].r.body.indexOf(SW.LINKS.uvida) > 0);
  r = await SW.buchung({ phone: MARKUS, vorname: 'Markus', at: AT, bid: '9003', titel: 'Stoffwechselanalyse', fensterOffen: true, send });
  ok('6b gleiche Buchung nochmal → kein Doppelversand', r.status === 'schon_gesendet' && SENT.length === 1);
  ok('6c Antwort danach → kein Paket mehr', !(await SW.turn({ phone: MARKUS, text: 'ok' })).handled);
  ok('6d fremde Nummer bei Schalter markus → nichts', (await SW.buchung({ phone: FREMD, at: AT, titel: 'Stoffwechselanalyse', fensterOffen: true, send })).grund === 'aus' && SENT.length === 1);

  // 7 Knöpfe
  t = await SW.turn({ phone: MARKUS, payload: 'sw:frage', text: 'Frage Vorbereitung' });
  ok('7a Frage-Knopf → fester Text', t.handled && t.reply.body === SW.TXT.frage);
  t = await SW.turn({ phone: MARKUS, payload: 'sw:verschieben', text: 'Termin verschieben' });
  ok('7b Verschieben → Termin-Weg mit Datum', !t.handled && t.question === 'Ich möchte meinen Termin zur Stoffwechselanalyse am Di, 22.12. um 17:00 Uhr verschieben.', t);
  t = await SW.turn({ phone: MARKUS, payload: 'fi_stoffwechsel_v1_2' });
  ok('7c Vorlagen-Knopf 2 → verschieben', !t.handled && /verschieben/.test(t.question));
  t = await SW.turn({ phone: MARKUS, payload: 'fi_stoffwechsel_v1_1' });
  ok('7d Vorlagen-Knopf 1 → Paket', t.handled && t.reply.body.indexOf(SW.LINKS.uvida) > 0);
  t = await SW.turn({ phone: MARKUS, text: 'Stoffwechsel' });
  ok('7e Stichwort → Paket', t.handled && t.reply.body.indexOf(SW.LINKS.artikel) > 0);
  DB.clear();
  t = await SW.turn({ phone: MARKUS, text: 'uVida App' });
  ok('7f Stichwort ohne Buchung → allgemeine Infos', t.handled && t.reply.body.indexOf(SW.LINKS.uvida) > 0 && !/Dein Termin/.test(t.reply.body));
  ok('7g sonstige Nachricht ohne Buchung → nichts', !(await SW.turn({ phone: MARKUS, text: 'Wie voll ist es?' })).handled);

  // 8 Erinnerung Vortag → Checkliste auf die Antwort
  DB.clear();
  await SW.buchung({ phone: MARKUS, vorname: 'Markus', at: AT, bid: '9004', titel: 'Stoffwechselanalyse', fensterOffen: true, send });
  r = await SW.erinnert({ phone: MARKUS, at: AT, bid: '9004' });
  ok('8a Erinnerung gemerkt (Fenster zu)', r.status === 'wartet');
  t = await SW.turn({ phone: MARKUS, text: 'Danke, bis morgen' });
  ok('8b Antwort → Checkliste (vorab, Lena antwortet auf den Rest)', !t.handled && t.vorab && /Checkliste/.test(t.vorab.body), t);
  ok('8c Checkliste nur einmal', !(await SW.turn({ phone: MARKUS, text: 'ok' })).handled);
  ok('8d „danke 👍“ zählt als Danke-Form', SW.RX.danke.test('danke 👍'));
  SENT.length = 0;
  r = await SW.erinnert({ phone: MARKUS, at: AT, bid: '9004', fensterOffen: true, send });
  ok('8e Erinnerung bei offenem Fenster → Checkliste sofort', r.status === 'checkliste_gesendet' && SENT.length === 1 && /Checkliste/.test(SENT[0].r.body));

  // 9 Chat-Buchung (Werkzeug book_appointment) – Versand abgefangen
  DB.clear(); SENT.length = 0;
  const WA = require(path.join(ROOT, 'lib/whatsapp.js'));
  const altBtn = WA.sendButtons, altTxt = WA.sendText;
  WA.sendButtons = async (to, c) => { SENT.push({ to, r: c }); return { ok: true }; };
  WA.sendText = async (to, x) => { SENT.push({ to, r: { body: x } }); return { ok: true }; };
  r = await SW.nachChatBuchung({ channel: 'whatsapp', phone: '4915120442244' }, { title: 'Beratung Stoffwechsel-Coaching', start: '2026-12-22T16:00:00.000Z' }, { ok: true });
  ok('9a Chat-Buchung → Paket sofort', r && r.status === 'gesendet' && SENT.length === 1 && String(SENT[0].r.body).indexOf(SW.LINKS.uvida) > 0, { r, n: SENT.length });
  ok('9b andere Terminart im Chat → nichts', (await SW.nachChatBuchung({ channel: 'whatsapp', phone: MARKUS }, { title: 'Trainingsplanung', start: '2026-12-22T16:00:00.000Z' }, { ok: true })) === null);
  ok('9c fehlgeschlagene Buchung → nichts', (await SW.nachChatBuchung({ channel: 'whatsapp', phone: MARKUS }, { title: 'Stoffwechselanalyse' }, { ok: false })) === null);
  ok('9d Website-Chat → nichts', (await SW.nachChatBuchung({ channel: 'web', phone: MARKUS }, { title: 'Stoffwechselanalyse' }, { ok: true })) === null);
  WA.sendButtons = altBtn; WA.sendText = altTxt;

  // 10 Interner Endpunkt: nur signiert
  process.env.LENA_KERN_GEHEIMNIS = 'test-geheimnis-a0481';
  const H = require(path.join(ROOT, 'api/stoffwechsel-intern.js'));
  function fakeRes() { const o = { statusCode: 0, body: '', headers: {} }; o.setHeader = (k, v) => { o.headers[k] = v; }; o.end = (b) => { o.body = b; }; return o; }
  DB.clear();
  const body = JSON.stringify({ art: 'buchung', phone: MARKUS, vorname: 'Markus', at: AT, bid: '9005', titel: 'Beratung Stoffwechsel-Coaching', trocken: true });
  let res = fakeRes();
  await H({ method: 'POST', headers: {} }, res, body);
  ok('10a ohne Signatur → 403', res.statusCode === 403);
  const zeit = Date.now();
  const sig = crypto.createHmac('sha256', 'test-geheimnis-a0481').update(zeit + '.' + body).digest('hex');
  res = fakeRes();
  await H({ method: 'POST', headers: { 'x-lena-zeit': String(zeit), 'x-lena-signatur': sig } }, res, body);
  const jb = JSON.parse(res.body || '{}');
  ok('10b signiert → gemerkt, Wortlaut im Probelauf', res.statusCode === 200 && jb.ok && jb.status === 'offen' && jb.reply && jb.reply.body.indexOf(SW.LINKS.uvida) > 0, jb);
  ok('10c gespeichert unter sw:<Nummer>', DB.has('sw:4915120442244'));

  // 11 Einbau
  const hook = fs.readFileSync(path.join(ROOT, 'api/whatsapp-twilio.js'), 'utf8');
  const iSw = hook.indexOf("require('../lib/waStoffwechsel').turn"), iJr = hook.indexOf('await Journeys.onInbound(');
  ok('11a Webhook: vor Journeys.onInbound, nicht bei Team-Übernahme', iSw > 0 && iSw < iJr && /WA_STOFFWECHSEL[^\n]*takeover/.test(hook));
  const tools = fs.readFileSync(path.join(ROOT, 'lib/finn/tools.js'), 'utf8');
  ok('11b book_appointment ruft nachChatBuchung', /waStoffwechsel'\)\.nachChatBuchung\(ctx, a, r\)/.test(tools));
  const src = fs.readFileSync(path.join(ROOT, 'lib/waStoffwechsel.js'), 'utf8');
  ok('11c Texte/Links ohne Modell', !/require\('\.\/ai'\)|messagesRaw|bedrock/i.test(src));

  console.log(pass ? '\nwa-stoffwechsel-a0481: alle Prüfungen bestanden' : '\nwa-stoffwechsel-a0481: FEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
