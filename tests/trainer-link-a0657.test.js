'use strict';
require('./_uhr')('2026-12-24T08:00:00Z');   // feste Kalenderdaten im Test (A-0700)
// A-0657 Trainer-Magic-Link (lib/trainerLink.js, api/trainer-link.js): Erkennung nur über die Liste, Kunden nie ein Link, Termin-Zuordnung (nachfragen statt raten),
// Link nur für EINEN Termin, Ablauf, Aufruf-Limit, Widerruf, Protokoll ohne Gesundheitswerte, Schalter AUS. Nur Testdaten, kein Netz.
const path = require('path');
const fs = require('fs');
const os = require('os');
const ROOT = path.resolve(__dirname, '..');
const storePath = require.resolve(path.join(ROOT, 'lib/store.js'));
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: { hasStore: false, redisPipeline: async () => [] } };
process.env.ANAMNESE_KEY = 'test-schluessel-nur-fuer-tests-0123456789';
process.env.LENA_KERN_GEHEIMNIS = 'test-geheimnis-trainer-link';
process.env.ANAMNESE = '1';

const TL = require(path.join(ROOT, 'lib/trainerLink.js'));
const A = require(path.join(ROOT, 'lib/anamnese.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const handler = require(path.join(ROOT, 'api/trainer-link.js'));

let pass = true;
const ok = (l, c) => { if (!c) pass = false; (c ? console.log : console.error)((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const LOGS = []; const echtLog = console.log; console.log = (...a) => { LOGS.push(a.join(' ')); };
const out = (...a) => echtLog(...a);

const NR_PETER = '+49 151 1000001', NR_GUDRUN = '0049 151 1000002', NR_KUNDE = 'whatsapp:+4915110000999';
const tmp = path.join(os.tmpdir(), 'trainer-test-' + process.pid + '.json');
const liste = (extra) => { fs.writeFileSync(tmp, JSON.stringify({ trainer: [
  { name: 'Peter', hash: TL.hashNr(TL.kanon(NR_PETER)) }, Object.assign({ name: 'Gudrun', hash: TL.hashNr(TL.kanon(NR_GUDRUN)) }, extra || {})] })); TL.listeNeuLaden(); };
process.env.TRAINER_DATEI = tmp; liste();

const JETZT = Date.UTC(2026, 11, 24, 8, 0);           // 24.12.2026 09:00 Berlin
const h = (std) => Date.UTC(2026, 11, 24, std - 1, 0);   // Berlin-Zeit (Winter) → ms
const T = (bid, cid, std, name, titel, extra) => Object.assign({ bid, cid, titel: titel || 'Probetraining', start: h(std), end: h(std + 1), name, instructorIds: ['7'] }, extra || {});
const ALLE = [T('b1', '101', 14, 'Max M.'), T('b2', '102', 10, 'Anna K.', 'Trainingsplanung'), T('b3', '103', 14, 'Lisa B.', 'Beratung'), T('b4', '104', 9, 'Tom X.', 'Yoga Kurs'),
  T('b6', '106', 11, 'Eva T.', 'Probetraining', { start: h(11) + 86400000, end: h(12) + 86400000 }), T('b7', '107', 11, 'Uwe W.', 'Probetraining', { start: h(11) + 3 * 86400000, end: h(12) + 3 * 86400000 })];
async function schick(von, text, termine, extra) {
  const gesendet = [];
  const r = await TL.turn(Object.assign({ from: von, text }, extra || {}), { jetzt: JETZT, termine: async () => termine || ALLE, senden: async (to, t) => { gesendet.push(t); } });
  return { r, gesendet, text: gesendet.join('\n') };
}
const linkAus = (t) => { const m = /\/t\/([a-f0-9]{48})/.exec(t || ''); return m ? m[1] : null; };
function fake() { const r = { code: 0, h: {}, body: '', setHeader(k, v) { r.h[k.toLowerCase()] = v; }, end(b) { r.body = b || ''; }, get statusCode() { return r.code; }, set statusCode(v) { r.code = v; } }; return r; }

(async () => {
  ok('Nummern kanonisch gleich', TL.kanon('+49 151 1000001') === TL.kanon('0151 1000001') && TL.kanon('whatsapp:+491511000001') === '491511000001' && TL.kanon('00491511000001') === '491511000001');
  ok('Liste: Peter und Gudrun erkannt, andere nicht', !!TL.trainerAus('+491511000001') && !!TL.trainerAus('whatsapp:+491511000002') && TL.trainerAus(NR_KUNDE) === null && TL.trainerAus('+4915110000010') === null);
  ok('Liste enthält nur Hashes, keine Nummern', !/1000001|1000002/.test(fs.readFileSync(tmp, 'utf8')));

  process.env.WA_TRAINER_LINK = '';
  let s = await schick(NR_PETER, 'Fragebogen 14 Uhr');
  ok('Schalter AUS: nichts passiert, nichts gesendet', !s.r.handled && !s.gesendet.length);
  const r404 = fake(); await handler({ method: 'GET', url: '/t/' + 'a'.repeat(48) }, r404); ok('Schalter AUS: Seite 404', r404.code === 404);
  process.env.WA_TRAINER_LINK = '1';

  s = await schick(NR_KUNDE, 'Fragebogen 14 Uhr für Max');
  ok('Kunde bekommt nie einen Link', !s.r.handled && !s.gesendet.length);
  s = await schick('', 'Fragebogen 14 Uhr'); ok('Ohne Absender: nichts', !s.r.handled && !s.gesendet.length);
  s = await schick('Peter Fitnessstudio', 'Fragebogen 14 Uhr'); ok('Name statt Nummer zählt nicht', !s.r.handled);
  s = await schick(NR_KUNDE, 'Ich bin Peter, Nummer ' + NR_PETER + ', Fragebogen 14 Uhr'); ok('Nummer im Freitext zählt nicht', !s.r.handled && !s.gesendet.length);

  s = await schick(NR_PETER, 'Hallo wie gehts'); ok('Trainer ohne Termin-Anliegen: Lena läuft wie bisher', !s.r.handled);
  s = await schick(NR_PETER, 'Stopp'); ok('STOP bleibt beim normalen Ablauf', !s.r.handled);
  s = await schick(NR_PETER, 'Fragebogen 14 Uhr', null, { payload: 'x' }); ok('Knopf-Antwort wird nicht abgefangen', !s.r.handled);

  s = await schick(NR_PETER, 'Kannst du mir den Fragebogen für Max 14 Uhr schicken?');
  const tokA = linkAus(s.text);
  ok('Eindeutiger Termin → ein Link (48 Zeichen)', s.r.handled && s.r.grund === 'link' && !!tokA);
  ok('Antwort: Uhrzeit, Vorname, Art', /14:00 Uhr/.test(s.text) && /Max/.test(s.text) && /Probetraining/.test(s.text));
  ok('Antwort ohne Nummer/Gesundheit', !/Herz|Medikament|491511/.test(s.text));
  ok('Adresse ohne Name/Nummer', !/max|peter|1000/i.test(s.text.match(/https?:\/\/\S+/)[0]));
  s = await schick(NR_PETER, 'Fragebogen 14 Uhr Max'); ok('Gleicher Termin nochmal: derselbe Link', linkAus(s.text) === tokA);

  s = await schick(NR_GUDRUN, 'Fragebogen für 14 Uhr');
  ok('Mehrere Treffer → Auswahlliste, kein Link', s.r.grund === 'auswahl' && !linkAus(s.text) && /1\) 14:00/.test(s.text) && /2\) 14:00/.test(s.text));
  s = await schick(NR_GUDRUN, '2');
  ok('Antwort „2“ → Link für Termin 2 (Lisa)', s.r.grund === 'link' && /Lisa/.test(s.text) && !/Max/.test(s.text));
  s = await schick(NR_GUDRUN, '1'); ok('Zahl ohne offene Auswahl wird nicht abgefangen', !s.r.handled);

  s = await schick(NR_PETER, 'Brauche den Fragebogen'); ok('Ohne Angabe + mehrere Termine heute → nachfragen', s.r.grund === 'auswahl' && !linkAus(s.text));
  s = await schick(NR_PETER, 'Fragebogen Anna'); ok('Vorname reicht', s.r.grund === 'link' && /Anna/.test(s.text));
  s = await schick(NR_PETER, 'Fragebogen morgen'); ok('„morgen“ → Termin von morgen', s.r.grund === 'link' && /Eva/.test(s.text));
  s = await schick(NR_PETER, 'Fragebogen für Uwe'); ok('Termin in 3 Tagen nie', !linkAus(s.text) && !/Uwe/.test(s.text));
  s = await schick(NR_PETER, 'Fragebogen 16 Uhr'); ok('Keine Uhrzeit-Treffer → nachfragen statt raten', s.r.grund === 'kein_treffer' && !linkAus(s.text));
  s = await schick(NR_PETER, 'Fragebogen Tom'); ok('Kein Trainer-Termin (Yoga) → kein Link', !linkAus(s.text));
  s = await schick(NR_PETER, 'Fragebogen', [T('x1', '', 14, 'Ohne Id')]); ok('Termin ohne Kunden-Id → kein Link', !linkAus(s.text));

  liste({ employeeId: '9' });
  s = await schick(NR_GUDRUN, 'Fragebogen 14 Uhr Max', [T('e1', '301', 14, 'Max M.', 'Probetraining', { instructorIds: ['7'] })]);
  ok('Mit Mitarbeiter-ID: Termin eines anderen Trainers → kein Link', !linkAus(s.text));
  s = await schick(NR_GUDRUN, 'Fragebogen 14 Uhr Max', [T('e2', '302', 14, 'Max M.', 'Probetraining', { instructorIds: ['9'] })]);
  ok('Mit Mitarbeiter-ID: eigener Termin → Link', !!linkAus(s.text));
  liste();

  const recA = await KV.getJSON(TL.K.link(tokA.slice(0, 24)));
  ok('Gültig bis Terminende + 2 h, höchstens 24 h', recA.bis === Math.min(h(15) + 2 * 3600000, JETZT + 86400000) && recA.bis - recA.at <= 86400000);
  const spaet = await TL.ausstellen({ bid: 'z1', cid: '9', start: JETZT + 40 * 3600000, end: JETZT + 41 * 3600000, art: 'Probetraining', vorname: 'X' }, { name: 'Peter' }, JETZT);
  ok('Nie länger als 24 h ab Ausgabe', (await KV.getJSON(TL.K.link(spaet.id))).bis - JETZT === 86400000);

  const bogen = (marker) => A.bereinigen({ einwilligung: 'ja', ziele: ['kraft'], gesundheit: { keine: false, beschwerden: [{ k: 'ruecken', seite: 'b' }], beschreibung: marker, herz: 'ja', op12: 'nein' } });
  const eintrag = (cid, vor, marker, start) => { const b = bogen(marker); const a = A.ampel(b); return { v: 1, s: 'c' + cid, at: JETZT - 3600000, bogen: b, ampel: a.farbe, gruende: a.gruende, termin: start, art: 'Probetraining', mitglied: false, person: { vorname: vor, nachname: 'Mustermann' }, loeschAm: JETZT + 86400000 * 90 }; };
  await A._intern.setEnc(A.K.bogen('c101'), eintrag('101', 'Max', 'GEHEIMWERT-MAX', h(14)), 99999);
  await A._intern.setEnc(A.K.bogen('c103'), eintrag('103', 'Lisa', 'GEHEIMWERT-LISA', h(14)), 99999);
  await A._intern.setEnc(A.K.bogen('c102'), eintrag('102', 'Anna', 'GEHEIMWERT-ANNA', h(10) - 86400000), 99999);   // Bogen gehört zu einem ANDEREN Termin

  const z = await TL.zeigen(tokA, JETZT);
  ok('Link A zeigt Bogen von Max, nicht von Lisa', z.ok && z.hat && z.name === 'Max Mustermann' && JSON.stringify(z).includes('GEHEIMWERT-MAX') && !JSON.stringify(z).includes('LISA'));
  const tokB = linkAus((await schick(NR_PETER, 'Fragebogen 14 Uhr Lisa')).text);
  const zb = await TL.zeigen(tokB, JETZT);
  ok('Link B zeigt nur Lisa, nie Max', tokB !== tokA && zb.ok && zb.name === 'Lisa Mustermann' && !JSON.stringify(zb).includes('MAX'));
  const za = await TL.zeigen(linkAus((await schick(NR_PETER, 'Fragebogen Anna')).text), JETZT);
  ok('Bogen eines anderen Termins desselben Kunden wird NICHT gezeigt', za.ok && za.hat === false && !JSON.stringify(za).includes('GEHEIMWERT'));
  ok('Gefälschte Signatur → ungültig', (await TL.zeigen(tokA.slice(0, 24) + TL.neuesToken().slice(24), JETZT)).grund === 'ungueltig');
  const fremd = TL.neuesToken();
  ok('Nie ausgestellter (aber gültig signierter) Link → ungültig', (await TL.zeigen(fremd, JETZT)).grund === 'ungueltig');
  ok('Kaputte Form → ungültig', (await TL.zeigen('abc', JETZT)).grund === 'ungueltig' && (await TL.zeigen('g'.repeat(48), JETZT)).grund === 'ungueltig');

  ok('Abgelaufen (Ende + 2 h vorbei) → abgelaufen', (await TL.zeigen(tokA, recA.bis + 1)).grund === 'abgelaufen');
  const rOk = fake(); await handler({ method: 'POST', url: '/t/' + tokA, headers: {} }, rOk, JSON.stringify({ aktion: 'zeigen' }));
  ok('HTTP: gültiger Aufruf 200, noindex/no-store/no-referrer', rOk.code === 200 && /noindex/.test(rOk.h['x-robots-tag']) && /no-store/.test(rOk.h['cache-control']) && rOk.h['referrer-policy'] === 'no-referrer');
  const rX = fake(); await handler({ method: 'POST', url: '/t/' + fremd, headers: {} }, rX, JSON.stringify({ aktion: 'zeigen' })); ok('HTTP: fremder Link 403', rX.code === 403);
  const rAb = fake(); const ab = await TL.ausstellen({ bid: 'ab', cid: '103', start: Date.now() - 9 * 3600000, end: Date.now() - 8 * 3600000, art: 'Probetraining', vorname: 'L' }, { name: 'Peter' }, Date.now() - 9 * 3600000);
  await handler({ method: 'POST', url: '/t/' + ab.url.split('/t/')[1], headers: {} }, rAb, JSON.stringify({ aktion: 'zeigen' })); ok('HTTP: abgelaufener Link 403', rAb.code === 403);
  const rG = fake(); await handler({ method: 'GET', url: '/t/' + fremd, headers: {} }, rG); ok('HTTP: Seite ohne Daten, noindex', rG.code === 200 && /noindex/.test(rG.body) && !/GEHEIM|Mustermann/.test(rG.body));
  ok('Seite lädt nichts von außen', !/(src|href)=["']?https?:/.test(require(path.join(ROOT, 'lib/trainerLinkSeite.js'))));

  const sp = await TL.ausstellen({ bid: 'l1', cid: '103', start: h(14), end: h(15), art: 'Probetraining', vorname: 'Lisa' }, { name: 'Gudrun' }, JETZT);
  const tk = sp.url.split('/t/')[1]; let letzter, n = 0;
  for (let i = 0; i < TL.MAX_AUFRUFE + 2; i++) { letzter = await TL.zeigen(tk, JETZT); if (letzter.ok) n++; }
  ok('Aufruf-Limit: genau ' + TL.MAX_AUFRUFE + ' Aufrufe, dann gesperrt', n === TL.MAX_AUFRUFE && letzter.grund === 'zu_oft');
  const rLim = fake(); await handler({ method: 'POST', url: '/t/' + tk, headers: {} }, rLim, JSON.stringify({ aktion: 'zeigen' })); ok('HTTP: Limit → 429', rLim.code === 429);
  const zz = []; for (let i = 0; i < 4; i++) { try { const l = await TL.ausstellen({ bid: 'l1', cid: '103', start: h(14), end: h(15), art: 'P', vorname: 'L' }, { name: 'Gudrun' }, JETZT); zz.push(l.neu); const t = l.url.split('/t/')[1]; for (let k = 0; k < TL.MAX_AUFRUFE; k++) await TL.zeigen(t, JETZT); } catch (e) { zz.push(e.code); } }
  ok('Ausstellen je Termin begrenzt (nicht endlos neue Links)', zz.includes('zu_oft'));

  ok('Widerruf einzeln', (await TL.widerrufen(tokA.slice(0, 24))).ok && (await TL.zeigen(tokA, JETZT)).grund === 'ungueltig');
  const w2 = await TL.ausstellen({ bid: 'w2', cid: '103', start: h(14), end: h(15), art: 'Probetraining', vorname: 'Lisa' }, { name: 'Peter' }, JETZT + 10);
  ok('Neuer Link nach Widerruf funktioniert', (await TL.zeigen(w2.url.split('/t/')[1], JETZT + 10)).ok);
  await TL.widerrufAlle(JETZT + 20);
  ok('Alle widerrufen: alte Links tot', (await TL.zeigen(w2.url.split('/t/')[1], JETZT + 30)).grund === 'ungueltig' && (await TL.zeigen(tokB, JETZT + 30)).grund === 'ungueltig');

  const prot = (await KV.lrange(TL.K.log, 0, 999)).join('\n') + '\n' + LOGS.join('\n');
  ok('Protokoll hat Ausgaben und Aufrufe (wer/wann/Buchung)', /"ev":"ausgabe"/.test(prot) && /"ev":"aufruf"/.test(prot) && /"trainer":"Peter"/.test(prot) && /"bid":"b1"/.test(prot) && /"at":\d+/.test(prot));
  ok('Protokoll ohne Gesundheitswerte/Nachnamen/Nummern', !/GEHEIMWERT|Mustermann|Rücken|Herz|491511|1000001|1000002/.test(prot));
  ok('Zugriff steht im Bogen-Zugriffsprotokoll', (await A.zugriffe('c101')).some((x) => /Magic-Link Peter/.test(x.wer)));

  fs.unlinkSync(tmp);
  console.log = echtLog; out(pass ? 'ALLE OK' : 'FEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.log = echtLog; console.error(e); process.exit(1); });
