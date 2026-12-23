'use strict';
// A-0448: Lena liest Mitgliedsdaten (Magicline, MyWellness, Fit-Inn-App) – nur lesen, nur für das sicher
// erkannte Mitglied, Körperanalyse nur mit Einwilligung, Zugriffs-Protokoll ohne Werte. Keine Netzaufrufe.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.WA_MITGLIEDSDATEN;
process.env.WA_MD_CODE = '0';   // Abschnitte 1–10 ohne Code-Schritt; Abschnitt 11 prüft ihn
delete process.env.WA_MD_CODE_ALLE;
delete process.env.MW_BRIDGE_URL; delete process.env.MW_BRIDGE_TOKEN;

const MD = require('../lib/waMitgliedsdaten');
const KAT = require('../lib/data/trainingsplaene.json');

const HEUTE = new Date('2026-12-18T10:00:00Z');
const LOG = [];
const calls = [];
let PLAN = { ok: true, found: true, plan: { name: KAT.individuell[0].name, stufe: 'Anfänger', proWoche: 2, gueltigBis: '2027-02-01' } };
const MW = { ok: true, found: true, match: 'externalId', dates: ['2026-12-16', '2026-12-17'] };
let INBODY = [];
let ACCOUNT = { ok: true, data: { available: true, openTotal: 0, openCount: 0 } };
const tage = (list) => list.map((d) => ({ in: d + 'T16:00:00Z' }));
const CHECKINS = tage(['2026-12-15', '2026-12-10', '2026-12-08', '2026-12-01', '2026-11-24', '2026-11-20', '2026-11-12', '2026-10-30', '2026-10-02', '2026-07-01']);

MD.D.now = () => HEUTE;
MD.D.ML = () => ({
  contract: { get: async () => { calls.push('contract'); return { ok: true, data: { contractId: 5001, rateName: 'Flex 12', startDate: '01.10.2025', endDate: '30.09.2027', cancelled: false, cancellationPeriod: '1 Monat', nextCancellationDate: '30.09.2027', active: true, fee: { amount: 9.9, label: 'pro Woche' }, ibanMasked: 'DE12…3456' } }; } },
  checkins: { recent: async () => { calls.push('checkins'); return { ok: true, data: CHECKINS }; } },
  appointments: { mine: async () => ({ ok: true, data: [{ title: 'Trainingsplanung', start: '2026-12-22T15:00:00Z' }, { title: 'InBody', start: '2026-12-20T09:00:00Z' }] }) },
  customer: { get: async () => ({ ok: true, data: { firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01', email: 't@example.invalid', ibanMasked: 'DE12…3456' } }) },
  pause: { list: async () => ({ ok: true, data: { current: [], past: [{ startDate: '2026-08-01', endDate: '2026-08-31' }] } }) },
  modules: { list: async () => ({ ok: true, data: { booked: [{ name: 'Getränke-Flat' }] } }) },
  account: { summary: async () => ACCOUNT },
});
MD.D.mwPlan = () => ({ planFor: async (p) => { calls.push('mwplan:' + p.id); return PLAN; } });
MD.D.mwTage = () => ({ configured: () => true, fetchTrainingDays: async () => { calls.push('mwtage'); return MW; } });
MD.D.inbody = () => ({
  list: async () => INBODY,
  hasAny: (m) => !!(m && (m.weightKg != null || m.pbf != null || m.smmKg != null)),
  trend: (arr) => (arr.length < 2 ? null : { sinceFirst: { weightKg: arr[0].weightKg - arr[arr.length - 1].weightKg, pbf: arr[0].pbf - arr[arr.length - 1].pbf, smmKg: +(arr[0].smmKg - arr[arr.length - 1].smmKg).toFixed(1) }, sincePrev: { weightKg: arr[0].weightKg - arr[1].weightKg, pbf: arr[0].pbf - arr[1].pbf, smmKg: +(arr[0].smmKg - arr[1].smmKg).toFixed(1) }, prevDate: arr[1].date, firstDate: arr[arr.length - 1].date }),
});
MD.D.store = () => ({ hasStore: true, redisPipeline: async (cmds) => { cmds.forEach((c) => { if (c[0] === 'RPUSH') LOG.push({ key: c[1], e: JSON.parse(c[2]) }); }); return []; } });

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
  const ERK = { planOk: true, health: false, kanal: 'whatsapp' };

  // 1) Schalter aus → nichts
  ok('1. Schalter aus: keine Werkzeuge', MD.tools(ERK).length === 0);
  let r = await MD.run(1001, 'mitglied_ueberblick', {}, ERK);
  ok('1a. Schalter aus: run liefert not_enabled, kein Magicline-Aufruf', r.ok === false && r.error === 'not_enabled' && calls.length === 0);
  ok('1b. Fremde Werkzeugnamen gehen nicht durch dieses Modul', (await MD.run(1001, 'contract_info', {}, ERK)) === null);

  process.env.WA_MITGLIEDSDATEN = '1';
  // 2) Erkennung / Einwilligung
  ok('2. Nicht sicher erkannt: keine Werkzeuge', MD.tools({ health: true }).length === 0 && MD.tools({ planOk: false, verified: false }).length === 0);
  r = await MD.run(1001, 'vertrag_details', {}, { health: true });
  ok('2a. Nicht erkannt: keine Daten, ehrlicher Hinweis, kein Abruf', r.ok === false && /nicht eindeutig/.test(r.message) && calls.length === 0, JSON.stringify(r));
  ok('2b. Erkannt ohne Einwilligung: 4 Werkzeuge, keine Körperanalyse', MD.tools(ERK).length === 4 && !MD.tools(ERK).some((t) => t.name === 'koerperanalyse_verlauf'));
  ok('2c. Erkannt + Einwilligung: alle 5', MD.tools(Object.assign({}, ERK, { health: true })).length === 5);
  ok('2d. Web-Sitzung angemeldet (A-0446) zählt als erkannt', MD.tools({ angemeldet: true }).length === 4);
  r = await MD.run(1001, 'koerperanalyse_verlauf', {}, ERK);
  ok('2e. Körperanalyse ohne Einwilligung → Zustimmungs-Hinweis, keine Werte', r.ok === false && /Zustimmung/.test(r.message));
  const props = MD.TOOLS.map((t) => Object.keys(t.input_schema.properties || {})).flat();
  ok('2f. Kein Werkzeug nimmt eine Mitglieds-/Kunden-ID vom Modell', !props.some((p) => /id|kunde|customer|member|nummer/i.test(p)), props.join(','));

  // 3) Verlauf (reine Funktion)
  const v = MD.verlaufAus(['2026-12-15', '2026-12-10', '2026-12-08', '2026-12-01', '2026-11-24', '2026-11-20', '2026-11-12', '2026-10-30'], '2026-12-18', 3);
  ok('3. Trainingstage je Monat inkl. laufendem Monat', v.jeMonat.some((m) => m.monat === 'Dezember 2026' && m.trainingstage === 4 && m.laufend) && v.jeMonat.some((m) => m.monat === 'November 2026' && m.trainingstage === 3), JSON.stringify(v.jeMonat));
  ok('3a. Wochen in Folge (laufende Woche ohne Training bricht nicht)', v.wochenInFolgeAktuell === 6 && v.laengsteSerieWochen === 6, String(v.wochenInFolgeAktuell));
  ok('3b. Trend letzte 4 Wochen vs. davor', v.letzte4Wochen === 5 && v.vorherige4Wochen === 3 && v.trend === 'mehr als davor', JSON.stringify(v));
  ok('3c. Monate ohne Besuch werden mit 0 gezeigt', MD.verlaufAus(['2026-09-01'], '2026-12-18', 4).jeMonat.filter((m) => m.trainingstage === 0).length >= 2);

  // 4) Überblick
  calls.length = 0; LOG.length = 0;
  r = await MD.run(1001, 'mitglied_ueberblick', {}, ERK);
  ok('4. Überblick: Vertrag, Besuche, Termin, Plan', r.ok && r.vertrag.tarif === 'Flex 12' && r.vertrag.mitgliedSeit === '01.10.2025' && r.vertrag.beitrag === '9,90 € pro Woche'
    && r.besuche.diesenMonat === 4 && r.besuche.letzterBesuch === '15.12.2026' && r.termine.naechster.titel === 'InBody' && r.trainingsplan.name === KAT.individuell[0].name, JSON.stringify(r));
  ok('4a. Überblick enthält nie IBAN', !/DE12|iban/i.test(JSON.stringify(r)));
  ok('4b. MyWellness-Abfrage mit der Mitglieds-ID vom Server', calls.indexOf('mwplan:1001') >= 0, calls.join(','));
  ok('4c. Protokoll: wer/wann/Werkzeug/Kanal/ok – ohne Werte', LOG.length === 1 && Object.keys(LOG[0].e).sort().join() === 'k,m,ok,t,w' && LOG[0].e.w === 'mitglied_ueberblick' && LOG[0].e.m === '1001' && /^md:log:2026-12-18$/.test(LOG[0].key) && !/Flex|9,90|Muster/.test(JSON.stringify(LOG)), JSON.stringify(LOG));

  // 5) Plan mit Übungen
  r = await MD.run(1001, 'trainingsplan_details', {}, ERK);
  const ueb = r.aufbau && r.aufbau.einheiten[0].uebungen;
  ok('5. Katalog-Plan: Übungen mit Sätzen×Wdh. und Pause', r.ok && Array.isArray(ueb) && ueb.length >= 3 && ueb.every((u) => /\d+×\d+/.test(u) && /Pause \d+ s/.test(u)), JSON.stringify(r).slice(0, 400));
  ok('5a. Hinweis: kg-Gewichte kennt Lena nicht', /kg/.test(r.hinweis) && /kennst du nicht/.test(r.hinweis));
  PLAN = { ok: true, found: true, plan: { name: 'Persönlicher Trainingsplan', stufe: null, proWoche: 3, gueltigBis: '2026-08-04' } };
  r = await MD.run(1001, 'trainingsplan_details', {}, ERK);
  ok('5b. Fremder Plan: keine erfundenen Übungen, ehrlicher Hinweis + abgelaufen', r.ok && r.aufbau === null && /nicht einsehen/.test(r.hinweis) && r.plan.abgelaufen === true && /abgelaufen/.test(r.hinweis));
  PLAN = { ok: true, found: false };
  r = await MD.run(1001, 'trainingsplan_details', {}, ERK);
  ok('5c. Kein Plan: Angebot statt leerer Antwort', r.ok && r.plan === null && /erstellen/.test(r.hinweis));
  PLAN = { ok: false, error: 'bridge_unreachable' };
  r = await MD.run(1001, 'trainingsplan_details', {}, ERK);
  ok('5d. Dienst weg: ok=false mit Hinweis auf die App', r.ok === false && /Technogym-App/.test(r.message));

  // 6) Verlauf / Erfolge
  calls.length = 0;
  r = await MD.run(1001, 'trainingsverlauf', { monate: 6 }, ERK);
  ok('6. Verlauf aus Check-ins, ohne MyWellness-Aufruf', r.ok && r.besuche.trainingstageGesamt === 10 && calls.indexOf('mwtage') < 0 && r.nichtAbrufbar.some((x) => /Gewichte/.test(x)), JSON.stringify(r).slice(0, 300));
  r = await MD.run(1001, 'trainingsverlauf', { monate: 3, geraete: true }, ERK);
  ok('6a. Mit Geräten: MyWellness-Tage zusammengeführt', r.ok && r.mitTechnogym && r.mitTechnogym.trainingstageGesamt === r.besuche.trainingstageGesamt + 2 && /MyWellness/.test(r.quelle), JSON.stringify(r).slice(0, 300));
  calls.length = 0;
  await MD.run(1001, 'trainingsverlauf', { monate: 3, geraete: true }, ERK);
  ok('6b. MyWellness-Tage im Prozess gemerkt (keine zweite Anmeldung)', calls.indexOf('mwtage') < 0);
  r = await MD.run(1001, 'trainingsverlauf', { monate: 99 }, ERK);
  ok('6c. Zeitraum auf 12 Monate begrenzt', r.ok && r.besuche.jeMonat.length <= 13);

  // 7) Vertrag
  r = await MD.run(1001, 'vertrag_details', {}, ERK);
  ok('7. Vertrag ausführlich inkl. Ruhezeit, Modul, Konto ausgeglichen', r.ok && r.vertrag.kuendigungsfrist === '1 Monat' && r.ruhezeiten.vergangen[0].von === '01.08.2026' && r.zusatzmodule[0] === 'Getränke-Flat' && r.beitragskonto.ausgeglichen === true, JSON.stringify(r));
  ACCOUNT = { ok: true, data: { available: true, openTotal: 19.8, openCount: 2, dunningLevel: 1 } };
  r = await MD.run(1001, 'vertrag_details', {}, ERK);
  ok('7a. Offener Betrag + Zahlungserinnerung → Team-Hinweis', r.beitragskonto.ausgeglichen === false && r.beitragskonto.offenerBetrag === '19,80 €' && /Team/.test(r.beitragskonto.hinweis));
  ok('7c. Restlaufzeit fertig gerechnet', r.vertrag.restlaufzeit === 'noch 9 Monate' && MD.restlaufzeit({ endDate: '08.11.2028' }, '2026-12-18') === 'noch 22 Monate' && MD.restlaufzeit({ endDate: '01.01.2027' }, '2026-12-18') === 'noch 14 Tage' && MD.restlaufzeit({ endDate: '01.01.2020' }, '2026-12-18') === null && MD.restlaufzeit({ endDate: '01.03.2029' }, '2026-12-18') === 'noch 2 Jahre und 2 Monate', r.vertrag.restlaufzeit);
  ok('7b. Vertrag ohne IBAN-Wert', !/DE12/.test(JSON.stringify(r)));

  // 8) Körperanalyse (mit Einwilligung)
  const MIT = Object.assign({}, ERK, { health: true });
  r = await MD.run(1001, 'koerperanalyse_verlauf', {}, MIT);
  ok('8. Keine Messung: ehrlicher Hinweis', r.ok && r.messungen.length === 0 && /Noch keine/.test(r.hinweis));
  INBODY = [{ date: '2026-12-01', weightKg: 80, pbf: 20, smmKg: 36.5 }, { date: '2026-10-01', weightKg: 82, pbf: 22, smmKg: 36 }, { date: '2026-08-01', weightKg: 84, pbf: 24, smmKg: 35.5 }];
  r = await MD.run(1001, 'koerperanalyse_verlauf', {}, MIT);
  ok('8a. Verlauf: 3 Messungen, seit erster −4 kg / +1 kg Muskel', r.ok && r.anzahl === 3 && r.messungen[0].datum === '01.12.2026' && r.seitErsterMessung.gewichtKg === -4 && r.seitErsterMessung.muskelmasseKg === 1 && r.seitErsterMessung.seit === '01.08.2026', JSON.stringify(r));
  ok('8b. Hinweis: keine Diagnose', /keine Diagnose/.test(r.hinweis));
  ok('8c. Protokoll enthält keine Körperwerte', LOG.every((x) => Object.keys(x.e).sort().join() === 'k,m,ok,t,w') && !/80|36\.5/.test(JSON.stringify(LOG.map((x) => [x.e.w, x.e.k, x.e.ok]))));

  // 9) Erkennung der Fragen
  const ja = ['Was weißt du über mich?', 'Welche Übungen sind in meinem Plan?', 'Was steht in meinem Trainingsplan drin?', 'Wie sind meine Erfolge?', 'Zeig mir meinen Fortschritt', 'Wie oft war ich dieses Jahr da?', 'Seit wann bin ich Mitglied?', 'Meine Körperanalyse bitte', 'Wie läuft es bei mir?', 'Was steht in Magicline über mich?', 'Hab ich noch offene Beiträge auf meinem Beitragskonto?'];
  const nein = ['Wann habt ihr offen?', 'Ich will kündigen', 'Erstelle mir einen Trainingsplan', 'Habt ihr Kreatin?', 'Welche Übung ist gut für den Rücken?', 'Wie voll ist es gerade?', 'Was weiß man über Kreatin?'];
  const f1 = ja.filter((t) => !MD.detect(t)), f2 = nein.filter((t) => MD.detect(t));
  ok('9. Eigene-Daten-Fragen werden erkannt', f1.length === 0, f1.join(' | '));
  const zj = ['Zeig mir meinen Trainingsplan mit den Übungen', 'Was steht in meinem Plan drin?', 'Welche Übungen sind in meinem Trainingsplan?', 'Wie sieht mein aktueller Plan aus?'];
  const zn = ['Erstell mir einen neuen Trainingsplan', 'Ich will einen anderen Plan', 'Zeig mir einen Plan für den Rücken', 'Mach mir einen Plan, meiner ist abgelaufen', 'Welche Übungen sind gut für den Bauch?'];
  ok('9b. Plan ANSEHEN wird erkannt (kein neues Plan-Gespräch)', zj.every(MD.zeigtPlan), zj.filter((t) => !MD.zeigtPlan(t)).join(' | '));
  ok('9c. Wunsch nach NEUEM Plan bleibt Plan-Gespräch', !zn.some(MD.zeigtPlan), zn.filter(MD.zeigtPlan).join(' | '));
  ok('9a. Andere Fragen nicht', f2.length === 0, f2.join(' | '));

  // 10) Einbau in den Aktions-Agenten
  const WAG = require('../lib/waAgent');
  const names = (o) => WAG.activeTools(o).map((t) => t.name);
  ok('10. activeTools: mit Nummer erkannt → Mitgliedsdaten-Werkzeuge da', ['mitglied_ueberblick', 'trainingsplan_details', 'trainingsverlauf', 'vertrag_details'].every((n) => names({ planOk: true }).indexOf(n) >= 0) && names({ planOk: true }).indexOf('koerperanalyse_verlauf') < 0);
  ok('10a. activeTools: nicht erkannt → keine', names({}).filter((n) => MD.TOOL_NAMES.indexOf(n) >= 0).length === 0);
  ok('10b. INFO_TOOLS kennt die neuen Werkzeuge', MD.TOOL_NAMES.every((n) => WAG.INFO_TOOLS.indexOf(n) >= 0));
  r = await WAG.execInfoTool(1001, 'vertrag_details', {}, { planOk: true });
  const ci = await WAG.execInfoTool(1001, 'contract_info', {}, { planOk: true });
  ok('10j. contract_info bekommt mit Schalter die fertige Restlaufzeit', ci && (ci.ok === false || 'restlaufzeit' in ci.vertrag), JSON.stringify(ci).slice(0, 200));
  ok('10c. execInfoTool leitet weiter', r && r.ok && r.vertrag && r.vertrag.tarif === 'Flex 12');
  const sys = WAG.buildSys(false, '', '', true);
  ok('10d. Systemtext: aktiv + persönlich, nichts erfinden, ehrlich bei Lücken, keine Fremddaten', /aktiv und persönlich/.test(sys) && /erfinde nichts/.test(sys) && /ehrlich/.test(sys) && /anderer Personen/.test(sys) && /trainingsplan_details/.test(sys) && !/koerperanalyse_verlauf/.test(sys));
  ok('10e. Systemtext mit Einwilligung nennt Körperanalyse ohne Diagnose', /koerperanalyse_verlauf.*ohne Diagnose/.test(WAG.buildSys(true, '', '', true)));
  ok('10f. Schalter aus: Systemtext ohne Mitgliedsdaten-Zeile', !/Mitgliedsdaten/.test(WAG.buildSys(false, '', '', false)) && /nur Name\/Stufe\/Gültigkeit/.test(WAG.buildSys(false, '', '', false)));
  process.env.WA_MITGLIEDSDATEN = '0';
  ok('10g. Schalter 0: activeTools ohne neue Werkzeuge', names({ planOk: true, health: true }).filter((n) => MD.TOOL_NAMES.indexOf(n) >= 0).length === 0);
  const fs = require('fs'); const path = require('path');
  const src = fs.readFileSync(path.resolve(__dirname, '../lib/waAssistant.js'), 'utf8');
  ok('10h. WhatsApp-Weg: Daten-Frage geht am Concierge vorbei (nur erkannt + Schalter)', /if \(MD\.on\(\) && \(planOk \|\| verified\)\) \{ if \(MD\.detect\(text\)\) dataWish = true;/.test(src) && /!dataWish && !shopWish\) \{/.test(src));
  const modSrc = fs.readFileSync(path.resolve(__dirname, '../lib/waMitgliedsdaten.js'), 'utf8');
  ok('10i. Nur lesen: keine Schreib-Aufrufe im Modul', !/\.(cancel|create|book|update\w*|withdraw|block|unblock|checkin|checkout|add|remove|clear)\(/.test(modSrc.replace(/mwCache\.clear\(\)/g, '')));

  // 11) Nachtrag Markus 18.12.: Code per E-Mail (bzw. Geburtsdatum) vor persönlichen Daten auf WhatsApp
  process.env.WA_MITGLIEDSDATEN = '1'; delete process.env.WA_MD_CODE;
  const C = require('../lib/waMdCode');
  const sent = []; let EMAIL = 'test.muster@example.invalid';
  C.D.ML = () => ({ customer: { get: async () => ({ ok: true, data: { firstName: 'Test', email: EMAIL, dateOfBirth: '1990-01-01' } }) } });
  C.D.mail = () => ({ hasMail: true, sendMailRaw: async (o) => { sent.push(o); return { ok: true }; } });
  C.D.code = () => '123456';
  const TEL = '+49 151 0000001';
  const WAO = { planOk: true, phone: TEL, frage: 'Wie sind meine Erfolge?', kanal: 'whatsapp' };
  calls.length = 0;
  r = await MD.run(1001, 'trainingsverlauf', {}, WAO);
  ok('11. Ohne Bestätigung: Code-Mail statt Daten, fester Text ohne Modell', r.ok === false && r.codeNoetig && /6-stelligen Code an te…@e….invalid/.test(r.fest.text) && calls.length === 0 && !r.besuche, JSON.stringify(r));
  ok('11a. Mail geht an die Magicline-Adresse und enthält den Code', sent.length === 1 && sent[0].to === EMAIL && /123456/.test(sent[0].text));
  // A-0558: Knopf „In WhatsApp einfügen“
  const link = (/https:\/\/wa\.me\/\d+\?text=[^\s"<]+/.exec(sent[0].html) || [''])[0];
  const vorbefuellt = decodeURIComponent(link.split('?text=')[1] || '');
  ok('11a1. Mail hat Knopf, Klartext-Link und sichtbaren Code', />In WhatsApp einfügen<\/a>/.test(sent[0].html) && sent[0].html.split('href="' + link + '"').length === 3 && />123456<\/div>/.test(sent[0].html) && sent[0].text.includes(link), link);
  ok('11a2. Link führt zu Lena und enthält nur den Code', link === 'https://wa.me/17756184723?text=123456' && vorbefuellt === '123456', link);
  const KVm = require('../lib/finn/kv');
  const merk = await KVm.getJSON('md:pend:491510000001');
  for (const v of [vorbefuellt, ' ' + vorbefuellt + ' ', vorbefuellt + '\n', '123 456']) {
    await KVm.set('md:pend:491510000001', merk, C.PEND_TTL);
    const e = await C.turn({ phone: TEL, memberId: 1001, text: v });
    ok('11a3. Vorbefüllter Text wird erkannt: ' + JSON.stringify(v), e.bestaetigt === true);
  }
  await KVm.del('md:ok:491510000001'); await KVm.set('md:pend:491510000001', merk, C.PEND_TTL);
  const pend = await KVm.getJSON('md:pend:491510000001');
  ok('11b. Gespeichert nur Hash, nicht der Code', pend && pend.h && pend.h !== '123456' && !/123456/.test(JSON.stringify(pend)) && pend.q === 'Wie sind meine Erfolge?');
  let t = await C.turn({ phone: TEL, memberId: 1001, text: 'Wann habt ihr offen?' });
  ok('11c. Andere Frage während offener Rückfrage: normal weiter, nicht freigegeben', !t.reply && t.question === 'Wann habt ihr offen?' && t.ok === false);
  r = await MD.run(1001, 'trainingsverlauf', {}, WAO);
  ok('11d. Erneute Daten-Frage: kein zweiter Code, nur Erinnerung', sent.length === 1 && /noch den 6-stelligen Code/.test(r.fest.text));
  t = await C.turn({ phone: TEL, memberId: 1001, text: '000000' });
  ok('11e. Falscher Code → nochmal, nichts freigegeben', t.stop && /passt leider nicht/.test(t.reply) && !(await C.ok(TEL, 1001)));
  t = await C.turn({ phone: TEL, memberId: 1001, text: '123 456' });
  ok('11f. Richtiger Code → „Danke, passt“ + ursprüngliche Frage wird beantwortet', t.ok && t.bestaetigt && t.reply === 'Danke, passt ✅' && t.question === 'Wie sind meine Erfolge?' && await C.ok(TEL, 1001));
  r = await MD.run(1001, 'trainingsverlauf', {}, WAO);
  ok('11g. Danach (7 Tage) Daten ohne neuen Code', r.ok && r.besuche && sent.length === 1);
  ok('11h. Freigabe gilt nur für dieses Mitglied an dieser Nummer', !(await C.ok(TEL, 1002)) && !(await C.ok('+49 151 0000002', 1001)) && C.OK_TTL === 7 * 86400);
  // ohne E-Mail → Geburtsdatum
  EMAIL = ''; const TEL2 = '+49 151 0000003';
  r = await MD.run(1001, 'vertrag_details', {}, Object.assign({}, WAO, { phone: TEL2, frage: 'Wie lange läuft mein Vertrag?' }));
  ok('11i. Ohne E-Mail: Rückfrage Geburtsdatum, keine Mail', r.codeNoetig && /Geburtsdatum/.test(r.fest.text) && sent.length === 1);
  t = await C.turn({ phone: TEL2, memberId: 1001, text: '02.01.1990' });
  ok('11j. Falsches Geburtsdatum → nochmal', t.stop && !(await C.ok(TEL2, 1001)));
  t = await C.turn({ phone: TEL2, memberId: 1001, text: '1.1.1990' });
  ok('11k. Richtiges Geburtsdatum → freigegeben, Frage geht weiter', t.ok && t.question === 'Wie lange läuft mein Vertrag?' && await C.ok(TEL2, 1001));
  // zu viele Versuche
  EMAIL = 'x@example.invalid'; const TEL3 = '+49 151 0000004';
  await MD.run(1001, 'vertrag_details', {}, Object.assign({}, WAO, { phone: TEL3 }));
  for (let i = 0; i < 4; i++) await C.turn({ phone: TEL3, memberId: 1001, text: '999999' });
  t = await C.turn({ phone: TEL3, memberId: 1001, text: '999999' });
  ok('11l. 5 Fehlversuche → Abbruch, Rückfrage gelöscht', /mehrmals nicht gepasst/.test(t.reply) && !(await KVm.getJSON('md:pend:491510000004')));
  // Tageslimit
  for (let i = 0; i < 3; i++) { await KVm.del('md:pend:491510000004'); await MD.run(1001, 'vertrag_details', {}, Object.assign({}, WAO, { phone: TEL3 })); }
  await KVm.del('md:pend:491510000004');
  r = await MD.run(1001, 'vertrag_details', {}, Object.assign({}, WAO, { phone: TEL3 }));
  ok('11m. Höchstens 3 Codes je Nummer und Tag', /schon mehrere Codes/.test(r.fest.text), r.fest && r.fest.text);
  // stärkere Wege ohne Code
  r = await MD.run(1001, 'vertrag_details', {}, { verified: true, phone: '+49 151 0000009' });
  ok('11n. Bestätigungs-Link (verified) braucht keinen Code', r.ok && r.vertrag);
  r = await MD.run(1001, 'vertrag_details', {}, { angemeldet: true });
  ok('11o. Angemeldete Web-Sitzung braucht keinen Code', r.ok && r.vertrag);
  { const vorher = MD.D.kanal; let web = true;
    MD.D.kanal = () => ({ web: () => web, name: () => 'portal' });
    LOG.length = 0;
    r = await MD.run(1001, 'vertrag_details', {}, { planOk: true, phone: '9990001001' });
    ok('11u. Web-/Portal-Chat (angemeldet, A-0446): kein zweiter Code, Protokoll mit Kanal', r.ok && r.vertrag && LOG.length === 1 && LOG[0].e.k === 'portal', JSON.stringify(LOG));
    web = false; MD.D.kanal = vorher; }
  r = await MD.run(1001, 'vertrag_details', {}, { planOk: true });
  ok('11p. Ohne Nummer und ohne Anmeldung: nichts', r.ok === false && /Anmeldung/.test(r.message));
  // alte Kurzauskünfte nur mit WA_MD_CODE_ALLE=1
  const WAG2 = require('../lib/waAgent');
  r = await WAG2.execInfoTool(1001, 'visits_summary', {}, { planOk: true, phone: '+49 151 0000010' });
  ok('11q. Ohne WA_MD_CODE_ALLE: alte Kurzauskunft wie bisher ohne Code', !(r && r.codeNoetig));
  process.env.WA_MD_CODE_ALLE = '1';
  r = await WAG2.execInfoTool(1001, 'visits_summary', {}, { planOk: true, phone: '+49 151 0000010' });
  ok('11r. Mit WA_MD_CODE_ALLE=1: auch alte Kurzauskunft erst nach Code', r && r.codeNoetig && r.fest && r.fest.text);
  delete process.env.WA_MD_CODE_ALLE;
  process.env.WA_MD_CODE = '0';
  t = await C.turn({ phone: '+49 151 0000011', memberId: 1001, text: '123456' });
  ok('11s. Schalter WA_MD_CODE=0: kein Code-Schritt', t.ok === true && !t.reply);
  const asrc = fs.readFileSync(path.resolve(__dirname, '../lib/waAssistant.js'), 'utf8');
  ok('11t. WhatsApp-Weg prüft die Antwort vor allem anderen (nach Einwilligung), nur Nummern-Erkennung', /if \(text && planOk && !verified\)/.test(asrc) && /waMdCode'\)\.turn/.test(asrc) && /mdOk: mdOk/.test(asrc));

  console.log(pass ? 'WA MITGLIEDSDATEN PASS' : 'WA MITGLIEDSDATEN FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
