'use strict';
// A-0474 „Mein Fit-Inn-Bericht“: Erkennung, Bauen mit Leitplanken (keine Diagnosen, Richtbereich nur sachlich, Angebote aus
// der Wissensdatei), Gesundheitsteil nur mit Einwilligung, verschlüsselter Speicher, Einmal-Link (Aktion report, Link-Schutz),
// Endpunkt nur für die eigene Sitzung, Werkzeug für Lena, Einwilligungsfrage, Spiegel im Mitgliederbereich.
// Nur erfundene Testdaten, kein Netz, Speicher im Arbeitsspeicher.
process.env.MAGICLINE_MODE = 'mock';
['WA_BERICHT', 'WA_BERICHT_KI', 'WA_MITGLIEDSDATEN', 'WA_MW_WERTE', 'WA_GANZHEITLICH', 'WA_MD_CODE', 'LINK_SCHUTZ', 'BERICHT_KEY'].forEach((k) => { delete process.env[k]; });
process.env.MAGICLINE_WEBHOOK_KEY = 'test-schluessel-nur-fuer-tests-0474';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
inject('lib/opsStat.js', { bump: async () => {} });
global.fetch = async () => { throw new Error('kein Netz im Test'); };

const WB = require('../lib/waBericht');
const SP = require('../lib/berichtSpeicher');
const LScope = require('../lib/linkScope');
const AL = require('../lib/actionlink');
const M = require('../lib/members');

let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('OK  ' + m); };
const MID = 1299004740;
const HEUTE = '2026-12-18';
WB.D.now = () => new Date(HEUTE + 'T10:00:00Z');

// ── Erfundene Daten (Form wie waGanzheitlich.sammeln) ──
const DATEN = {
  ueberblick: { ok: true, vertrag: { mitgliedSeit: '01.03.2026' }, trainingsplan: { vorhanden: true, name: 'Testplan Ganzkörper', einheitenProWoche: 3, gueltigBis: '30.12.2026', abgelaufen: false } },
  verlauf: { ok: true, besuche: { trainingstageGesamt: 30, letzte4Wochen: 6, vorherige4Wochen: 9, trend: 'weniger als davor', wochenInFolgeAktuell: 4, laengsteSerieWochen: 6, schnittProWoche: 1.2, letzterBesuch: '17.12.2026' } },
  plan: null, einheiten: null,
  tests: { ok: true, alterMonate: 14, letzterTest: '01.10.2025', ergebnisse: [
    { test: 'Biostrength Test', geraet: 'Leg Press Biostrength', ergebnis: '150 kg', datum: '01.10.2025', bewertung: 'Mittel', alterMonate: 14 },
    { test: 'Fitnesstest', geraet: 'Bike', ergebnis: '35 ml/Min./kg', datum: '01.10.2025', bewertung: 'Mittel', alterMonate: 14 }] },
  koerper: { ok: true, kategorien: [
    { kategorie: 'Körperzusammensetzung', werte: [
      { name: 'Gewicht', wert: '80 kg', datum: '15.12.2026', alterMonate: 0 },
      { name: '% Fettmasse', wert: '24 %', datum: '15.11.2026', idealbereich: '10 – 20', vorher: { wert: '26 %', datum: '15.08.2026' }, verlauf: [{ datum: '15.05.2026', wert: '27' }, { datum: '15.08.2026', wert: '26' }, { datum: '15.11.2026', wert: '24' }], alterMonate: 1, bewertung: 'Übergewichtig' },
      { name: 'Skelettmuskelmasse (SMM)', wert: '35 kg', datum: '15.11.2026', idealbereich: '30 – 40', vorher: { wert: '34 kg', datum: '15.08.2026' }, verlauf: [{ datum: '15.08.2026', wert: '34' }, { datum: '15.11.2026', wert: '35' }], alterMonate: 1 },
      { name: 'Viszeralfettanteil', wert: '9', datum: '15.01.2026', verlauf: [{ datum: '15.01.2026', wert: '9' }], alterMonate: 11 }] },
    { kategorie: 'Leistung', werte: [
      { name: '1RM Leg Press Biostrength', wert: '160 kg', datum: '01.10.2025', verlauf: [{ datum: '01.03.2025', wert: '120' }, { datum: '01.10.2025', wert: '160' }], alterMonate: 14 }] }] },
  vertrag: { ok: true, zusatzmodule: [] },
  profil: { goal: 'Abnehmen', freq: 3, exp: 'gelegentlich', trainTime: 'abends', likes: ['Cardio'], dislikes: ['volle Zeiten'], diet: 'alles', allergies: [], targetWeight: 75,
    lifestyle: { consent: true, sleep: 'wenig', stress: 'hoch', sitting: 'viel' }, health: { consent: true, items: ['Knie'], note: '' } },
};
const CHECKINS = ['2026-12-17', '2026-12-15', '2026-12-10', '2026-11-20', '2026-10-01', '2026-08-01'].map((d) => ({ in: d + 'T17:00:00+01:00' }));
const alleTexte = (b) => JSON.stringify([b.fazit, b.werte.map((w) => w.einordnung), b.staerken, b.baustellen, b.tun, b.angebote.map((a) => a.text + a.titel)]);
const VERBOTEN = /(diagnos(?!e\b)|krankheit|adipos|fettleib|übergewicht|ungesund|gefährlich|garantiert|heilt)/i;

(async () => {
  // ── 1) Erkennung ──
  ['Schick mir meinen Bericht', 'Kann ich einen Bericht bekommen?', 'Bericht', 'meine Auswertung bitte', 'Wie stehe ich gerade da?', 'Zeig mir eine Übersicht meiner Werte',
    'Hätte gern meinen Fitnessbericht', 'Bericht mit Körperwerten', 'berciht bitte'].forEach((t) => ok(WB.detect(t), 'erkannt: ' + t));
  ['Wann habt ihr geöffnet?', 'Kursübersicht bitte', 'Ich brauche einen Arztbericht', 'Teilnahmebestätigung für die Krankenkasse', 'Übersicht meiner Termine', 'Ich will kündigen', 'Danke!', 'Wie war das Training?']
    .forEach((t) => ok(!WB.detect(t), 'nicht erkannt: ' + t));

  // ── 2) Bauen mit Gesundheitsteil ──
  const b = WB.bauen(DATEN, { health: true, checkins: CHECKINS, vorname: 'Testa Muster', heute: HEUTE });
  ok(b.v === 1 && b.stand === '18.12.2026' && b.name === 'Testa', 'Kopf: Stand + nur Vorname');
  ok(b.gesundheit === true && b.werte.length === 4, '4 Kernwerte mit Einwilligung');
  const kfa = b.werte.find((w) => w.key === 'kfa');
  ok(kfa.ampel === 'weg' && kfa.ampelWort === 'Auf dem Weg' && /Etwas über dem Richtbereich des Messgeräts \(10–20 %\)/.test(kfa.einordnung), 'Körperfett: über Richtbereich, aber auf dem Weg (sachlich)');
  ok(/−2 %-Punkte/.test(kfa.einordnung) && kfa.reihe.length === 3, 'Körperfett: Veränderung + Verlauf');
  ok(b.werte.find((w) => w.key === 'muskel').ampel === 'gut', 'Muskelmasse im Richtbereich = grün');
  ok(/11 Monate alt/.test(b.werte.find((w) => w.key === 'visz').einordnung), 'alter Wert wird als alt benannt');
  ok(!/Übergewicht/i.test(JSON.stringify(b)), 'Gerätebewertung „Übergewichtig“ taucht nirgends auf');
  ok(!VERBOTEN.test(alleTexte(b)), 'keine Diagnose-/Krankheitswörter in den Texten');
  ok(b.kraft.length === 1 && b.kraft[0].name === 'Beinpresse' && b.kraft[0].prozent === 33, 'Kraft: 1RM-Verlauf Start → heute');
  ok(b.ausdauer.length === 1 && b.ausdauer[0].name === 'Ausdauertest', 'Ausdauertest getrennt');
  ok(b.training.kalender.wochen.length === 14 && b.training.kalender.wochen.every((w) => w.length === 7), 'Kalender 14 × 7');
  ok(b.training.kalender.besuche === 5, 'Kalender zählt nur die letzten 14 Wochen (5 von 6 Besuchen)');
  ok(b.staerken.length >= 1 && b.staerken.length <= 3 && b.baustellen.length >= 1 && b.baustellen.length <= 3, 'Erfolge/Baustellen 1–3');
  ok(b.baustellen.some((x) => /unter Plan/.test(x.titel)), 'Baustelle: Training unter Plan');
  ok(b.tun.training.length && b.tun.ernaehrung.length && b.tun.erholung.length, 'Tipps in allen drei Bereichen');
  ok(b.tun.erholung.some((t) => /Schlaf/.test(t)), 'Erholungstipp aus Lebensstil (mit Einwilligung)');
  ok(b.angebote.length >= 1 && b.angebote.length <= 3 && b.angebote.every((a) => /^https:\/\/wa\.me\/17756184723\?text=/.test(a.link)), 'Angebote 1–3, Knopf nur zu Lena');
  const namen = require('../lib/data/studio-portfolio.json').angebote.map((a) => a.name);
  ok(b.angebote.every((a) => namen.indexOf(a.titel) >= 0), 'Angebote nur aus der Wissensdatei');
  ok(!b.angebote.some((a) => /Coaching/.test(a.titel)), 'Coaching (199 €) nicht ungefragt');
  ok(b.anamnese.some((a) => a.frage === 'Beschwerden' && a.gesundheit) && b.anamnese.some((a) => a.frage === 'Alltag' && a.gesundheit), 'Beschwerden/Alltag mit Einwilligung, markiert');
  ok(/keine Diagnose/.test(b.hinweis) && /ärztliche/.test(b.hinweis), 'Pflicht-Hinweis');
  ok(b.fazit.eckdaten.length === 3 && b.fazit.satz && b.fazit.quelle === 'fest', 'Kurzfazit mit 3 Eckdaten (fest)');

  // ── 3) Ohne Gesundheits-Einwilligung ──
  const o = WB.bauen(DATEN, { health: false, checkins: CHECKINS, heute: HEUTE });
  ok(o.gesundheit === false && o.werte.length === 0, 'ohne Einwilligung keine Körperwerte');
  ok(!o.anamnese.some((a) => a.gesundheit) && !/Wunschgewicht/.test(JSON.stringify(o.anamnese)), 'ohne Einwilligung keine Beschwerden/Alltag/Wunschgewicht');
  ok(o.kraft.length === 1 && o.kraft[0].von === null && o.kraft[0].bis.wert === 150, 'Kraft dann aus den Tests (ohne Körperwerte-Verlauf)');
  ok(!o.tun.erholung.some((t) => /Schlaf anpeilen/.test(t)), 'kein Lebensstil-Tipp ohne Einwilligung');
  const leer = WB.bauen({}, { health: true, heute: HEUTE });
  ok(leer.staerken.length === 1 && leer.fazit.satz && Array.isArray(leer.werte), 'leere Daten: Bericht trotzdem stabil');

  // ── 4) KI-Kurzfazit wird geprüft ──
  const fakten = { eckdaten: [{ wert: '30' }], trainingProWoche: 1.5 };
  ok(WB.kiPruefen({ satz: 'Starke Basis!', text: 'Du warst 30 Tage im Studio, zuletzt 1,5 Mal pro Woche. Bleib dran.' }, fakten), 'KI-Text mit Fakten-Zahlen ok');
  ok(!WB.kiPruefen({ satz: 'Super', text: 'Du hast 5 kg verloren.' }, fakten), 'KI-Text mit erfundener Zahl abgelehnt');
  ok(!WB.kiPruefen({ satz: 'Achtung', text: 'Dein Übergewicht ist ein Risiko.' }, fakten), 'KI-Text mit Krankheitswort abgelehnt');
  ok(!WB.kiPruefen({ satz: 'Hi', text: 'Mehr unter https://x.de' }, fakten), 'KI-Text mit Link abgelehnt');

  // ── 5) Speicher: verschlüsselt, nur mit Schlüssel lesbar ──
  const befehle = []; const echtPipe = MR.store.redisPipeline; MR.store.redisPipeline = async (c) => { befehle.push(c); return echtPipe(c); };
  ok(await SP.speichern(MID, b), 'Bericht gespeichert');
  MR.store.redisPipeline = echtPipe;
  const roh = (await MR.store.redisPipeline([['GET', 'bericht:' + MID]]))[0];
  ok(/^v1\./.test(roh) && roh.indexOf('Körperfett') < 0 && roh.indexOf('Testa') < 0, 'im Speicher nur verschlüsselt (kein Klartext)');
  const set = befehle[0][0];
  ok(set[0] === 'SET' && set[3] === 'EX' && set[4] === String(7 * 86400) && SP.TTL_SEC === 7 * 86400, 'läuft nach 7 Tagen ab (A-0480: so lange wie der Link)');
  ok(JSON.stringify(await SP.lesen(MID)) === JSON.stringify(b), 'entschlüsselt identisch');
  process.env.BERICHT_KEY = 'ein-ganz-anderer-schluessel-0474';
  const webhookAlt = process.env.MAGICLINE_WEBHOOK_KEY; process.env.MAGICLINE_WEBHOOK_KEY = 'auch-ein-ganz-anderer-schluessel';   // A-0560: Lesen probiert auch den abgeleiteten Schlüssel
  ok((await SP.lesen(MID)) === null, 'falscher Schlüssel → nichts lesbar');
  delete process.env.BERICHT_KEY; process.env.MAGICLINE_WEBHOOK_KEY = webhookAlt;

  // ── 6) Einzelseite: Aktion report nur für me + report ──
  ok(AL.actionMeta('report') && AL.actionMeta('report').screen === 'report', 'actionlink kennt report');
  ok(LScope.isScope('report') && LScope.allows('report', 'report') && LScope.allows('report', 'me'), 'Scope report erlaubt me + report');
  ok(!LScope.allows('report', 'checkins') && !LScope.allows('report', 'update') && !LScope.allows('pause', 'report'), 'Scope report sonst zu, andere Scopes dürfen report nicht');

  // ── 7) Endpunkt ──
  const handler = require('../api/member/report');
  const call = async (tok, method) => { const res = { h: {}, statusCode: 0, body: '', setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(x) { this.body = x || ''; return this; } };
    await handler({ method: method || 'GET', headers: tok ? { authorization: 'Bearer ' + tok } : {} }, res); return { s: res.statusCode, j: res.body ? JSON.parse(res.body) : null, h: res.h }; };
  const tRep = await M.createSession(MID, 1800, { scope: 'report' });
  let r = await call(tRep);
  ok(r.s === 200 && r.j.ok && r.j.bericht.stand === '18.12.2026', 'Endpunkt liefert eigenen Bericht');
  ok(r.h['cache-control'] === 'private, no-store' && /noindex/.test(r.h['x-robots-tag']), 'no-store + noindex');
  const tPause = await M.createSession(MID, 1800, { scope: 'pause' });
  ok((await call(tPause)).s === 401, 'fremder Aufgaben-Link → 401');
  ok((await call(null)).s === 401, 'ohne Anmeldung → 401');
  ok((await call(tRep, 'POST')).s === 405, 'nur GET');
  const tAnder = await M.createSession(MID + 1, 1800, { scope: 'report' });
  r = await call(tAnder);
  ok(r.s === 200 && r.j.ok === false && r.j.error === 'kein_bericht', 'anderes Mitglied sieht nichts (eigene ID)');

  // ── 8) Ablauf anfordern ──
  ok((await WB.anfordern(MID, { verified: true })) === null, 'Schalter aus → nichts');
  process.env.WA_BERICHT = '1';
  const MDstub = { gateErg: null, on: () => true, identified: (x) => !!(x && (x.verified || x.planOk)), gate: async () => MDstub.gateErg, vorladen: () => {}, protokoll: async () => {} };
  WB.D.MD = () => MDstub;
  WB.D.GZ = () => Object.assign({}, require('../lib/waGanzheitlich'), { sammeln: async () => DATEN });
  WB.D.M = () => ({ checkinHistory: async () => CHECKINS, getMember: async () => ({ firstName: 'Testa' }) });
  r = await WB.anfordern(MID, {});
  ok(r.ok === false && /nicht eindeutig/.test(r.text), 'nicht erkannt → kein Bericht');
  MDstub.gateErg = { ok: false, codeNoetig: true, fest: { text: 'Code-Text (Test)' } };
  r = await WB.anfordern(MID, { planOk: true });
  ok(r.ok === false && r.code && r.text === 'Code-Text (Test)', 'Code-Schritt zuerst');
  MDstub.gateErg = null;
  const zw = [];
  r = await WB.anfordern(MID, { verified: true, health: true }, async (t) => { zw.push(t); });
  ok(zw.length === 1 && /zusammen/.test(zw[0]), 'Zwischenmeldung');
  ok(r.ok && r.fest && /\/mitglieder\?alt=[0-9a-f]{48}/.test(r.text) && r.url && r.text.indexOf(r.url) >= 0, 'fester Text mit echtem Einmal-Link');
  ok(!/Körperwerte habe ich weggelassen/.test(r.text) && /Geburtsdatum/.test(r.text), 'Text mit Einwilligung: Hinweis Geburtsdatum, kein Weglass-Satz');
  const tok = /alt=([0-9a-f]{48})/.exec(r.text)[1];
  const rec = await AL.get(tok);
  ok(rec && rec.action === 'report' && String(rec.id) === String(MID), 'Link-Datensatz: Aktion report, eigenes Mitglied');
  const LSch = require('../lib/linkSchutz');
  const gs = await LSch.sichern(r.text, { memberId: MID });
  ok(!gs.geaendert, 'Link-Schutz lässt den echten Bericht-Link durch');
  r = await WB.anfordern(MID, { verified: true, health: false });
  ok(r.ok && /Körperwerte habe ich weggelassen/.test(r.text), 'ohne Einwilligung: Hinweis im Text');
  const gesp = await SP.lesen(MID);
  ok(gesp && gesp.gesundheit === false && gesp.werte.length === 0, 'gespeicherter Bericht ohne Gesundheitsteil');
  r = await WB.anfordern(MID, { verified: true });
  ok(r.ok, '3. Bericht am Tag ok');
  r = await WB.anfordern(MID, { verified: true });
  ok(!r.ok && r.text === WB.TEXT.limit, '4. Bericht am Tag → Grenze');

  // ── 9) Werkzeug für Lena ──
  const WAG = require('../lib/waAgent');
  ok(WB.available({ verified: true }) && !WB.available({}), 'Werkzeug nur bei sicher erkanntem Mitglied');
  const quelle = fs.readFileSync(path.join(ROOT, 'lib/waAgent.js'), 'utf8');
  ok(/'self_service_link', 'shop_orders', 'send_document', 'mein_bericht'\]/.test(quelle), 'Werkzeug-Ergebnis geht als fester Text raus (Modell tippt Link nie ab)');
  ok(typeof WAG.tryAction === 'function' && /WB\.available\(opts\)/.test(quelle) && /WB\.run\(memberId, input, opts\)/.test(quelle), 'Werkzeug in activeTools + execInfoTool');
  process.env.WA_BERICHT = '0';
  ok(!WB.available({ verified: true }), 'Schalter aus → Werkzeug weg');
  process.env.WA_BERICHT = '1';

  // ── 10) Einwilligungsfrage vor dem Bericht ──
  const WH = require('../lib/waHealth');
  const t1 = await WH.turn({ phone: '49151000474', memberId: MID, text: 'Schick mir meinen Bericht', verified: false });
  ok(t1.stop && t1.reply === WH.CONSENT_TEXT, 'ohne Einwilligung: erst die bekannte Einwilligungsfrage');
  const t2 = await WH.turn({ phone: '49151000474', memberId: MID, text: 'Nein', verified: false });
  ok(t2.question === 'Schick mir meinen Bericht' && t2.health === false, '„Nein“ → Bericht ohne Gesundheitsteil');
  const t3 = await WH.turn({ phone: '49151000474', memberId: MID, text: 'Bericht bitte', verified: true });
  ok(!t3.stop && t3.health === true, 'mit Einwilligung (bestätigt) keine Frage');

  // ── 11) Mitgliederbereich-Spiegel ──
  const html = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');
  const te = JSON.parse(/var TASK_EPS=(\{.*?\});/.exec(html)[1]);
  ok(JSON.stringify(te.report) === JSON.stringify(LScope.SCOPES.report.eps), 'TASK_EPS.report = linkScope.report');
  ok(/function reportPage\(\)/.test(html) && /else if\(sc==='report'\) loadReport\(\)/.test(html) && /TASK\.scope==='report'/.test(html), 'Ansicht, Laden und Weiche im Portal');
  ok(/@media print\{ body\.taskmode \.rpNoPrint\{display:none!important\}/.test(html) && /rpPrint:function\(\)\{ try\{ window\.print\(\); \}/.test(html), 'Druckansicht/PDF');
  ok(html.indexOf("(/^https:\\/\\/wa\\.me\\//.test(a.link||'')") >= 0, 'Angebots-Knöpfe nur zu wa.me (kein fremder Link aus Daten)');

  console.log('\nbericht-a0474: ' + n + ' Prüfungen grün');
})().catch((e) => { console.error('FEHLER', e && e.stack || e); process.exit(1); });
