'use strict';
// A-0482 „Dein Fit-Inn-Jahr 2026“ (Jahresrückblick, Look C): Kennzahlen (Union Magicline + MyWellness), Trainingstyp, Rang nur
// Top-50 %, Datenschutz (unter 18, Gesundheit nur mit Einwilligung, Abmelden, Karte weglassen statt erfinden), verschlüsselter
// Speicher, Link (Aktion rueckblick, Link-Schutz, mehrfach), Endpunkt nur für die eigene Sitzung, Chat-Ablauf, Knöpfe, Menü,
// Tageslauf (gestaffelt, MyWellness-Schutz, Verteilung), Versand (Einwilligung, Ruhezeit, Minderjährige, ohne Vorlage nichts),
// Spiegel im Mitgliederbereich (Look C, keine Drittanbieter-Schrift, Teilen-Bild ohne Namen/Körperwerte). Nur erfundene Daten, kein Netz.
process.env.MAGICLINE_MODE = 'mock';
['WA_RUECKBLICK', 'WA_RUECKBLICK_NUR', 'RUECKBLICK_JAHR', 'RUECKBLICK_MIN_TAGE', 'RUECKBLICK_TTL_TAGE', 'WA_RUECKBLICK_SID', 'WA_MITGLIEDSDATEN', 'BERICHT_KEY', 'LINK_SCHUTZ', 'WA_MENUE', 'WA_MENUE_NUR', 'WA_LINK_FOLGE', 'ACTION_LINK_MEHRFACH']
  .forEach((k) => { delete process.env[k]; });
process.env.MAGICLINE_WEBHOOK_KEY = 'test-schluessel-nur-fuer-tests-0482';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
global.fetch = async () => { throw new Error('kein Netz im Test'); };

const RB = require('../lib/waRueckblick');
const SP = require('../lib/rueckblickSpeicher');
const LScope = require('../lib/linkScope');
const AL = require('../lib/actionlink');
const M = require('../lib/members');
const LF = require('../lib/linkFolge');
const LM = require('../lib/lenaMenue');

let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('OK  ' + m); };
const MID = 1299004748, PHONE = '4915100000482';
RB.D.now = () => new Date('2026-12-19T10:00:00Z');

// ── Erfundene Daten: 5 Dienstage nachmittags (Check-in), + 3 MyWellness-Tage (einer doppelt) ──
const CHECKINS = ['2026-03-03T16:10:00Z', '2026-03-10T16:20:00Z', '2026-03-17T16:05:00Z', '2026-03-24T16:30:00Z', '2026-03-31T15:10:00Z'].map((t) => ({ in: t }));
const MW_TAGE = ['2026-03-03', '2026-04-07', '2026-05-12'];
const WERTE = { koerper: { kategorien: [{ name: 'Körperzusammensetzung', werte: [
  { name: 'Skelettmuskelmasse', wert: '35,1 kg', datum: '2026-02-10' }, { name: 'Skelettmuskelmasse', wert: '37,2 kg', datum: '2026-11-05' },
  { name: 'Körperfettanteil', wert: '22,4 %', datum: '2026-02-10' }, { name: 'Körperfettanteil', wert: '19,0 %', datum: '2026-11-05' }] }] },
  rekorde: [{ rekord: 'Beinpresse', wert: '160 kg', wann: '2026-03-01' }, { rekord: 'Brustpresse', wert: '80 kg', wann: '2026-06-01' }, { rekord: 'Alt', wert: '1 kg', wann: '2025-01-01' }] };

(async () => {
  // ── 1) Kennzahlen ──
  const k = RB.kennzahlen(CHECKINS.map((c) => c.in), MW_TAGE, 2026);
  ok(k.tage === 7, 'Trainingstage = Vereinigung Check-ins + MyWellness ohne Doppelte (5 + 2)');
  ok(k.lieblingstag === 'Dienstag' && k.wochentage[1] === 7 && k.wochentage.reduce((a, b) => a + b, 0) === 7, 'Lieblingstag Dienstag, Wochentage zählen Tage');
  ok(k.monate[2] === 5 && k.monate[3] === 1 && k.monate[4] === 1 && k.staerkst === 'März' && k.staerkstTage === 5, 'Monate + stärkster Monat');
  ok(k.serie === 6 && k.wochen === 7, 'längste Serie 6 Wochen in Folge (März bis 7. April), 7 Wochen mit Besuch');
  ok(k.zeitband === 'nachmittags' && k.stunde === '17–18 Uhr' && k.typ === 'stratege', 'Uhrzeit (Berliner Zeit, Sommer-/Winterzeit) → Nachmittags-Stratege');
  const k0 = RB.kennzahlen([], [], 2026);
  ok(k0.leer === true && k0.tage === 0, 'keine Besuche → leer (nichts erfunden)');
  const kAlt = RB.kennzahlen(['2025-12-30T10:00:00Z'], ['2025-05-05'], 2026);
  ok(kAlt.leer === true, 'Besuche aus anderen Jahren zählen nicht');
  const kOhneZeit = RB.kennzahlen([], ['2026-02-02', '2026-02-09', '2026-02-16'], 2026);
  ok(kOhneZeit.zeitband === null && kOhneZeit.stunde === null && kOhneZeit.typ === 'flexibel', 'nur MyWellness-Tage: keine Uhrzeit erfunden, Typ „Flexibel“');
  const zwei = RB.kennzahlen(['2026-07-06T09:00:00Z', '2026-11-02T09:00:00Z', '2026-07-07T09:00:00Z', '2026-11-03T09:00:00Z', '2026-07-08T09:00:00Z', '2026-11-04T09:00:00Z'], [], 2026);
  ok(zwei.staerkst === 'Juli und November', 'Gleichstand: zwei Monate genannt');
  const wk = RB.kennzahlen(['2026-03-07T10:00:00Z', '2026-03-08T10:00:00Z', '2026-03-14T10:00:00Z', '2026-03-15T10:00:00Z', '2026-03-21T10:00:00Z', '2026-03-22T10:00:00Z', '2026-03-28T10:00:00Z', '2026-03-29T10:00:00Z'], [], 2026);
  ok(wk.typ === 'wochenende', 'Samstag/Sonntag überwiegen → Wochenend-Held');
  ok(Object.keys(RB.TYPEN).every((t) => RB.TYPEN[t].name && RB.TYPEN[t].satz && /^#[0-9A-F]{6}$/i.test(RB.TYPEN[t].farbe)), 'alle Typen mit Name, Satz, Farbe');
  ok(!Object.keys(RB.TYPEN).some((t) => /(faul|schlecht|schwach|dick|unsportlich)/i.test(RB.TYPEN[t].name + RB.TYPEN[t].satz)), 'Typen bewerten die Person nie negativ');

  // ── 2) Rang: nur Top 50 %, nie „unten“ ──
  const pop = { z: Array.from({ length: 100 }, (_, i) => i) };
  ok(RB.rangProzent(80, pop) === 19, 'Rang: 80 Tage von 0–99 → Top 19 %');
  ok(RB.rangProzent(7, pop) === null && RB.rangProzent(50, pop) === 49 && RB.rangProzent(49, pop) === 50 && RB.rangProzent(48, pop) === null, 'Rang unterhalb Top 50 % → keine Angabe');
  ok(RB.rangProzent(99, pop) === 1, 'Spitze → Top 1 %');
  ok(RB.rangProzent(80, { z: Array.from({ length: 30 }, (_, i) => i) }) === null && RB.rangProzent(80, null) === null, 'zu wenig Vergleichsmitglieder / keine Verteilung → keine Angabe');
  ok(RB.zielFuer(47) === 60 && RB.zielFuer(118) === 130 && RB.zielFuer(7) >= 12, 'Ziel für nächstes Jahr: ein Stück mehr, erreichbar');

  // ── 3) Körper-/Kraft-Karte: nur mit ≥ 2 Werten im Jahr ──
  const g = RB.gesundheitAus(WERTE, 2026);
  ok(g.koerper && g.koerper.zeilen[0].wert === '+2,1 kg' && g.koerper.zeilen[1].wert === '−3,4 %' && g.koerper.von === 'Februar' && g.koerper.bis === 'November', 'Körper-Verlauf: Muskelmasse +2,1 kg, Körperfett −3,4 %');
  ok(g.kraft && g.kraft.rekorde === 2 && g.kraft.top === 'Brustpresse', 'Kraft: nur Rekorde aus 2026 (2), Alt-Rekord nicht');
  const g1 = RB.gesundheitAus({ koerper: { kategorien: [{ name: 'K', werte: [{ name: 'Körperfettanteil', wert: '20 %', datum: '2025-05-28' }] }] }, rekorde: [{ rekord: 'X', wann: '2026-01-01' }] }, 2026);
  ok(g1.koerper === null && g1.kraft === null && g1.letzteMessung === 'Mai 2025', 'wenig/alte Werte: keine Karte, stattdessen „Neue Messung?“ (letzte Messung Mai 2025)');
  ok(RB.gesundheitAus({ koerper: { kategorien: [{ name: 'K', werte: [{ name: 'Körperfettanteil', wert: '20 %', datum: '2026-12-05' }] }] } }, 2026, '2026-12-19').letzteMessung === null, 'frische Messung (unter 90 Tage): kein „Neue Messung?“-Anstoß');
  ok(RB.gesundheitAus({ koerper: { kategorien: [{ name: 'K', werte: [{ name: 'Körperfettanteil', wert: '20 %', datum: '2026-05-05' }] }] } }, 2026, '2026-12-19').letzteMessung === 'Mai 2026', 'alte Messung (über 90 Tage): Anstoß „Neue Messung?“');
  const knapp = RB.kennzahlen(['2026-03-03T06:00:00Z', '2026-03-10T06:00:00Z', '2026-03-17T11:00:00Z', '2026-03-24T11:00:00Z', '2026-03-31T19:00:00Z'], [], 2026);
  ok(knapp.typ === 'flexibel', 'kein klares Zeitmuster (2 : 2 : 1) → flexibel');
  ok(RB.gesundheitAus(null).koerper === null && RB.gesundheitAus({}).kraft === null, 'ohne Werte: nichts erfunden');

  // ── 4) Bauen: Datenschutzregeln ──
  const voll = RB.bauen(k, { jahr: 2026, vorname: 'Testa', rang: 12, mwOk: true, gesundheit: true, g: g, jetzt: new Date('2026-12-19T10:00:00Z') });
  ok(voll.rang === 12 && voll.kraft && voll.koerper && voll.ziel === RB.zielFuer(7) && voll.typName === 'Der Nachmittags-Stratege', 'Erwachsene mit Einwilligung: Rang, Kraft, Körper, Ziel');
  const ohneEinw = RB.bauen(k, { jahr: 2026, vorname: 'Testa', rang: 12, mwOk: true, gesundheit: false, g: g });
  ok(ohneEinw.kraft === null && ohneEinw.koerper === null && ohneEinw.letzteMessung === null, 'ohne Einwilligung: keine Gesundheitskarten, auch kein „Neue Messung?“');
  const jung = RB.bauen(k, { jahr: 2026, vorname: 'Jo', minderj: true, rang: 5, mwOk: true, gesundheit: true, g: g });
  ok(jung.minderj && jung.rang === null && jung.kraft === null && jung.koerper === null && jung.letzteMessung === null && jung.ziel === null && jung.tage === 7 && jung.serie === 6 && jung.typ === 'stratege',
    'unter 18: nur Besuche, Serie, Typ – kein Rang, keine Körper-/Kraftwerte, kein Ziel');
  const vorl = RB.bauen(k, { jahr: 2026, rang: 12, mwOk: false });
  ok(vorl.rangVorlaeufig === true, 'MyWellness nicht erreichbar → Rang „vorläufig“');

  // ── 5) Speicher ──
  ok(await SP.speichern(MID, voll), 'gespeichert');
  const roh = (await MR.store.redisPipeline([['GET', 'rueckblick:' + MID]]))[0];
  ok(/^v1\./.test(roh) && roh.indexOf('Stratege') < 0 && roh.indexOf('Testa') < 0, 'im Speicher nur verschlüsselt');
  ok(JSON.stringify(await SP.lesen(MID)) === JSON.stringify(voll), 'entschlüsselt identisch');
  process.env.BERICHT_KEY = 'ein-ganz-anderer-schluessel-0482';
  const webhookAlt = process.env.MAGICLINE_WEBHOOK_KEY; process.env.MAGICLINE_WEBHOOK_KEY = 'auch-ein-ganz-anderer-schluessel';   // A-0560: Lesen probiert auch den abgeleiteten Schlüssel
  ok((await SP.lesen(MID)) === null, 'falscher Schlüssel → nichts lesbar');
  delete process.env.BERICHT_KEY; process.env.MAGICLINE_WEBHOOK_KEY = webhookAlt;
  ok(!(await SP.istAbgemeldet(MID)), 'zuerst nicht abgemeldet');
  ok(await SP.abmelden(MID) && (await SP.lesen(MID)) === null && (await SP.istAbgemeldet(MID)), '„Keinen Rückblick mehr“: gelöscht + Merker');
  ok((await MR.store.redisPipeline([['GET', 'rueckblick:aus:' + MID]]))[0] === '1', 'Merker ohne Inhalt');
  ok(await SP.wiederAn(MID) && !(await SP.istAbgemeldet(MID)), 'wieder an auf ausdrücklichen Wunsch');

  // ── 6) erzeugen (Quellen ausgetauscht) ──
  const member = { id: MID, firstName: 'Testa', lastName: 'Muster', dateOfBirth: '1990-05-05', email: 'a@b.de', createdDateTime: '2025-03-10T10:00:00Z' };
  let mwAufrufe = 0, einw = true, mwHaengt = false;
  RB.D.M = () => ({ getMember: async () => member, checkinHistory: async () => CHECKINS });
  RB.D.mwTage = () => ({ configured: () => true, fetchTrainingDays: async () => { mwAufrufe++; return mwHaengt ? { ok: false, error: 'bridge_unreachable' } : { ok: true, found: true, dates: MW_TAGE }; } });
  RB.D.mwWerte = () => ({ configured: () => true, werteFor: async () => ({ ok: true, found: true, werte: WERTE }) });
  RB.D.privacy = () => ({ currentConsents: async () => (einw ? { wa_ai_health: { granted: true } } : {}) });
  let r = await RB.erzeugen(MID, { pop: pop });
  ok(r.ok && r.rb.tage === 7 && r.rb.name === 'Testa' && r.rb.seit === 'März 2025' && r.rb.koerper && r.rb.kraft && r.seit90 && !r.minderj, 'erzeugen: Union, Name, seit, Gesundheit mit Einwilligung');
  ok(r.rb.rang === null, 'wenige Tage → kein Rang (nicht unter Top 50 %)');
  ok((await SP.lesen(MID)).tage === 7, 'erzeugen speichert');
  einw = false;
  r = await RB.erzeugen(MID, { pop: pop });
  ok(r.ok && r.rb.kraft === null && r.rb.koerper === null, 'ohne gespeicherte Einwilligung keine Körper-/Kraftkarte');
  einw = true; mwHaengt = true;
  r = await RB.erzeugen(MID, { pop: pop });
  ok(r.ok && r.mwFehler === true && r.rb.tage === 5 && r.mwOk === false, 'MyWellness-Ausfall: nur Check-ins, Fehler gemeldet');
  mwHaengt = false;
  const aufr0 = mwAufrufe; r = await RB.erzeugen(MID, { pop: pop, mwSkip: true });
  ok(mwAufrufe === aufr0 && r.ok && r.rb.tage === 5, 'mwSkip: MyWellness wird nicht gefragt');
  member.dateOfBirth = '2012-02-02';
  r = await RB.erzeugen(MID, { pop: pop });
  ok(r.ok && r.rb.minderj === true && r.rb.rang === null && r.rb.kraft === null && r.rb.ziel === null && r.minderj, 'Mitglied unter 18: Minimal-Rückblick');
  member.dateOfBirth = '';
  r = await RB.erzeugen(MID, { pop: pop });
  ok(r.ok && r.rb.minderj === true, 'Geburtsdatum unbekannt → vorsichtig wie unter 18');
  member.dateOfBirth = '1990-05-05';
  await SP.abmelden(MID);
  r = await RB.erzeugen(MID, {});
  ok(!r.ok && r.grund === 'abgemeldet', 'Abgemeldete bekommen nie einen');
  await SP.wiederAn(MID);
  RB.D.M = () => ({ getMember: async () => member, checkinHistory: async () => [{ in: '2026-05-05T10:00:00Z' }] });
  r = await RB.erzeugen(MID, { pop: pop, mwSkip: true });
  ok(!r.ok && r.grund === 'zu_wenig', 'unter 3 Trainingstage: kein Rückblick');
  RB.D.M = () => ({ getMember: async () => null, checkinHistory: async () => [] });
  ok((await RB.erzeugen(MID, {})).grund === 'kein_mitglied', 'unbekanntes Mitglied');
  RB.D.M = () => ({ getMember: async () => member, checkinHistory: async () => CHECKINS });

  // ── 7) Erkennen + Schalter ──
  ok(RB.detect('Mein Jahresrückblick') && RB.detect('Kann ich meinen Jahresrückblick sehen?') && RB.detect('Zeig mir mein Fit-Inn-Jahr') && RB.detect('wrapped'), 'Erkennung: Jahresrückblick, Fit-Inn-Jahr, Wrapped');
  ok(!RB.detect('Wann habt ihr geöffnet?') && !RB.detect('Mein Bericht') && !RB.detect('Keinen Rückblick mehr') && !RB.detect('Rückblick wieder an'), 'keine Fehltreffer (Bericht, Öffnungszeiten, Abmelden)');
  ok(RB.detectAus('Keinen Rückblick mehr') && RB.detectAus('keinen jahresrückblick mehr bitte') && RB.detectAus('Ich möchte nie wieder einen Rückblick') && RB.detectAus('Rückblick abmelden') && !RB.detectAus('Mein Jahresrückblick'), 'Abmelden erkannt');
  ok(RB.detectAn('Rückblick wieder an') && !RB.detectAn('Rückblick aus'), 'Wieder-an erkannt');
  ok(RB.knopfText('fi_rueckblick_v1_1') === 'Mein Jahresrückblick' && RB.knopfText('fi_rueckblick_v1_3') === 'Keinen Rückblick mehr' && /Lena/.test(RB.knopfText('fi_rueckblick_v1_2')) && RB.knopfText('fi_storno_probe_v1_1') === null, 'Vorlagen-Knöpfe → feste Auslöser-Sätze');
  ok(!RB.on() && !RB.an(PHONE), 'Standard: aus (WA_RUECKBLICK=0)');
  process.env.WA_RUECKBLICK = 'markus'; process.env.WA_RUECKBLICK_NUR = '0151 000 00482, 4915199999999';
  ok(RB.on() && RB.an('+49 151 00000482') && RB.an('4915199999999') && !RB.an('4915111111111') && !RB.an(''), 'markus: nur die genannten Nummern');
  process.env.WA_RUECKBLICK = '1';
  ok(RB.an('4915111111111'), 'WA_RUECKBLICK=1: alle');
  process.env.WA_RUECKBLICK = 'markus';

  // ── 8) Link: Aktion rueckblick, Einzelseite, mehrfach ──
  ok(AL.actionMeta('rueckblick') && AL.actionMeta('rueckblick').screen === 'rueckblick' && AL.MEHRFACH.has('rueckblick'), 'actionlink kennt rueckblick, mehrfach nutzbar');
  ok(LScope.isScope('rueckblick') && LScope.allows('rueckblick', 'rueckblick') && LScope.allows('rueckblick', 'me'), 'Scope rueckblick erlaubt me + rueckblick');
  ok(!LScope.allows('rueckblick', 'report') && !LScope.allows('rueckblick', 'update') && !LScope.allows('rueckblick', 'checkins') && !LScope.allows('report', 'rueckblick') && !LScope.allows('pause', 'rueckblick'), 'sonst alles zu, andere Scopes dürfen den Rückblick nicht lesen');
  ok(LScope.SCOPES.rueckblick.eps.indexOf('update') < 0 && !LScope.SCOPES.rueckblick.update, 'keine Schreibrechte');

  // ── 9) Endpunkt ──
  const handler = require('../api/member/rueckblick');
  const call = async (tok, method, body) => { const res = { h: {}, statusCode: 0, body: '', setHeader(k2, v) { this.h[k2.toLowerCase()] = v; }, end(x) { this.body = x || ''; return this; } };
    await handler({ method: method || 'GET', headers: tok ? { authorization: 'Bearer ' + tok } : {}, body: body }, res); return { s: res.statusCode, j: res.body ? JSON.parse(res.body) : null, h: res.h }; };
  await SP.speichern(MID, voll);
  const tok1 = await M.createSession(MID, 1800, { scope: 'rueckblick' });
  r = await call(tok1);
  ok(r.s === 200 && r.j.ok && r.j.rueckblick.tage === 7 && r.h['cache-control'] === 'private, no-store' && /noindex/.test(r.h['x-robots-tag']), 'Endpunkt liefert eigenen Rückblick (no-store, noindex)');
  ok((await call(await M.createSession(MID, 1800, { scope: 'pause' }))).s === 401 && (await call(await M.createSession(MID, 1800, { scope: 'report' }))).s === 401 && (await call(null)).s === 401, 'fremde Aufgaben-Links und ohne Anmeldung → 401');
  r = await call(await M.createSession(MID + 1, 1800, { scope: 'rueckblick' }));
  ok(r.s === 200 && r.j.ok === false && r.j.error === 'kein_rueckblick', 'anderes Mitglied sieht nichts');
  ok((await call(tok1, 'DELETE')).s === 405 && (await call(tok1, 'POST', { foo: 1 })).s === 400, 'nur GET und POST {aus}');
  r = await call(tok1, 'POST', { aus: true });
  ok(r.s === 200 && r.j.ok && (await SP.lesen(MID)) === null && (await SP.istAbgemeldet(MID)), 'POST aus: gelöscht + abgemeldet');
  r = await call(tok1);
  ok(r.j.ok === false && r.j.error === 'abgemeldet', 'danach: „abgemeldet“');
  await SP.wiederAn(MID);

  // ── 10) Ablauf anfordern (Chat) ──
  const MDstub = { gateErg: null, on: () => true, identified: (x) => !!(x && (x.verified || x.planOk)), gate: async () => MDstub.gateErg, vorladen: () => {}, protokoll: async () => {} };
  RB.D.MD = () => MDstub;
  process.env.WA_RUECKBLICK = '0';
  ok((await RB.anfordern(MID, { verified: true, phone: PHONE })) === null && (await RB.eingang(MID, 'Mein Jahresrückblick', { verified: true, phone: PHONE })) === null, 'Schalter aus → nichts');
  process.env.WA_RUECKBLICK = 'markus';
  ok((await RB.anfordern(MID, { verified: true, phone: '4915111111111' })) === null, 'Nummer nicht freigeschaltet → nichts');
  r = await RB.anfordern(MID, { phone: PHONE });
  ok(r.ok === false && /nicht eindeutig/.test(r.text), 'nicht erkannt → kein Rückblick');
  MDstub.gateErg = { ok: false, codeNoetig: true, fest: { text: 'Code-Text (Test)' } };
  r = await RB.anfordern(MID, { planOk: true, phone: PHONE });
  ok(r.ok === false && r.code && r.text === 'Code-Text (Test)', 'Code-Schritt zuerst');
  MDstub.gateErg = null;
  const zw = [];
  r = await RB.anfordern(MID, { verified: true, phone: PHONE }, async (t) => { zw.push(t); });
  ok(zw.length === 1 && /zusammen/.test(zw[0]), 'Zwischenmeldung');
  ok(r.ok && r.fest && /\/mitglieder\?alt=[0-9a-f]{48}/.test(r.text) && r.text.indexOf(r.url) >= 0, 'fester Text mit echtem Link');
  ok(/Testa, dein Fit-Inn-Jahr 2026 ist da/.test(r.text) && /7 Tagen/.test(r.text) && /Nachmittags-Stratege/.test(r.text) && /7 Tage/.test(r.text) && /Geburtsdatum/.test(r.text) && /Keinen Rückblick mehr/.test(r.text) && /nur, wenn du selbst/.test(r.text), 'Text: Name, Tage, Typ, 7 Tage, Geburtsdatum, Standard privat, Abmelde-Hinweis');
  ok(!/kg|%|Körperfett|Muskel/.test(r.text), 'Text enthält keine Körper-/Kraftwerte');
  const tok = /alt=([0-9a-f]{48})/.exec(r.text)[1];
  const rec = await AL.get(tok);
  ok(rec && rec.action === 'rueckblick' && String(rec.id) === String(MID) && rec.mehrfach === true, 'Link-Datensatz: Aktion rueckblick, eigenes Mitglied, mehrfach');
  const LSch = require('../lib/linkSchutz');
  ok(!(await LSch.sichern(r.text, { memberId: MID })).geaendert, 'Link-Schutz lässt den echten Link durch');
  const falsch = r.text.replace(tok, 'a'.repeat(48));
  ok((await LSch.sichern(falsch, { memberId: MID })).geaendert, 'Link-Schutz fängt einen vom Modell erfundenen Link');
  const w2 = await RB.anfordern(MID, { verified: true, phone: PHONE }); const w3 = await RB.anfordern(MID, { verified: true, phone: PHONE }); const w4 = await RB.anfordern(MID, { verified: true, phone: PHONE });
  ok(w2.ok && w3.ok && !w4.ok && w4.text === RB.TEXT.limit, 'höchstens 3 Links pro Tag');
  r = await RB.eingang(MID, 'Keinen Rückblick mehr', { verified: true, phone: PHONE });
  ok(r.ok && r.text === RB.TEXT.aus && (await SP.istAbgemeldet(MID)) && (await SP.lesen(MID)) === null, 'Chat „Keinen Rückblick mehr“: abgemeldet + gelöscht');
  r = await RB.eingang(MID, 'Mein Jahresrückblick', { verified: true, phone: PHONE });
  ok(!r.ok && r.text === RB.TEXT.abgemeldet, 'danach kein Link mehr (nur Hinweis auf „Rückblick wieder an“)');
  r = await RB.eingang(MID, 'Rückblick wieder an', { verified: true, phone: PHONE });
  ok(r.ok && r.text === RB.TEXT.wiederAn && !(await SP.istAbgemeldet(MID)), '„Rückblick wieder an“');
  const mwAlt = RB.D.mwTage; RB.D.mwTage = () => ({ configured: () => false });
  RB.D.M = () => ({ getMember: async () => member, checkinHistory: async () => [{ in: '2026-05-05T10:00:00Z' }] });
  r = await RB.anfordern(MID + 5, { verified: true, phone: PHONE });
  ok(!r.ok && r.text === RB.TEXT.zuWenig, 'zu wenige Tage → freundlicher Hinweis, kein Link');
  RB.D.M = () => ({ getMember: async () => member, checkinHistory: async () => CHECKINS }); RB.D.mwTage = mwAlt;
  ok(RB.available({ verified: true, phone: PHONE }) && !RB.available({ phone: PHONE }) && !RB.available({ verified: true, phone: '4915111111111' }), 'Werkzeug nur bei sicher erkanntem Mitglied und freigeschalteter Nummer');
  const quelle = fs.readFileSync(path.join(ROOT, 'lib/waAgent.js'), 'utf8');
  ok(/tu\.name === 'mein_jahresrueckblick' && out && out\.ok && out\.antwortText\) return \{ handled: true, fest: 'Rückblick'/.test(quelle) && /WRB\.available\(opts\)/.test(quelle) && /WRB\.run\(memberId, input, opts\)/.test(quelle), 'Werkzeug: Ergebnis geht als fester Text raus, in activeTools + execInfoTool');
  const wass = fs.readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  ok(/waRueckblick/.test(wass) && /RB\.eingang\(memberId, text/.test(wass) && /fest: rr\.code \? 'Code' : \(rr\.url \? 'Rückblick'/.test(wass), 'Chat-Weg eingebaut (fester Ablauf vor dem Bericht)');
  ok(/waRueckblick'\)\.knopfText\(msg\.payload\)/.test(fs.readFileSync(path.join(ROOT, 'api/whatsapp-twilio.js'), 'utf8')), 'Vorlagen-Knöpfe im Webhook');

  // ── 11) Folge-Knöpfe + Menü ──
  const th = LF.thema('Dein Fit-Inn-Jahr 2026 ist da! https://mitglieder.fit-inn-trier.de/mitglieder?alt=' + tok);
  ok(th === 'rueckblick', 'Link-Thema rueckblick erkannt');
  const kn = LF.knoepfe('rueckblick', { typ: 'mitglied' });
  ok(kn.length === 2 && kn[0].title === 'Mit Lena sprechen' && kn[1].title === 'Kein Rückblick mehr' && kn.every((x) => x.title.length <= 20), 'Folge-Knöpfe: Mit Lena sprechen / Kein Rückblick mehr (Ansehen = der Link selbst), Titel ≤ 20 Zeichen');
  ok(LF.passt('Hallo https://mitglieder.fit-inn-trier.de/mitglieder?alt=abc', { author: 'Lena', fest: 'Rückblick' }), 'feste Antwort „Rückblick“ bekommt Folge-Knöpfe');
  const e1 = await LF.eingang({ payload: 'folge:rb_aus' }); const e2 = await LF.eingang({ payload: 'folge:mit_lena_rb' });
  ok(e1 && e1.text === 'Keinen Rückblick mehr' && e2 && /Jahresrückblick/.test(e2.text) && RB.detectAus(e1.text), 'Folge-Knöpfe lösen die festen Sätze aus (Abmelden greift)');
  ok(LM.punkte('mitglied').length === 10 && !LM.punkte('mitglied').some((p) => p.id === 'menu:rueckblick'), 'Menü ohne Freischaltung unverändert (10 Punkte)');
  const mp = LM.punkte('mitglied', PHONE);
  ok(mp.length === 10 && mp.some((p) => p.id === 'menu:rueckblick') && !mp.some((p) => p.id === 'menu:zeiten') && mp.every((p) => p.title.length <= 24 && p.beschreibung.length <= 72), 'Menü mit Freischaltung: „🎉 Mein Fit-Inn-Jahr“ statt Öffnungszeiten, höchstens 10 Punkte, Längen ok');
  ok(!LM.punkte('mitglied', '4915111111111').some((p) => p.id === 'menu:rueckblick') && !LM.punkte('lead', PHONE).some((p) => p.id === 'menu:rueckblick'), 'andere Nummern / Interessenten ohne Eintrag');
  const ex = await LM.ausfuehren('rueckblick', { typ: 'mitglied', memberId: MID, phone: PHONE });
  ok(ex.art === 'weiter' && ex.text === 'Mein Jahresrückblick' && RB.detect(ex.text), 'Menüpunkt löst den Jahresrückblick aus');
  ok((await LM.ausfuehren('rueckblick', { typ: 'mitglied', memberId: MID, phone: '4915111111111' })).art === 'text', 'Menüpunkt bei nicht freigeschalteter Nummer: nur Hinweis');

  // ── 12) Tageslauf (gestaffelt, Last gering, Verteilung) ──
  const Lauf = require('../lib/rueckblickLauf');
  const ids = Array.from({ length: 60 }, (_, i) => String(5000 + i));
  const profile = {};
  ids.forEach((id, i) => { profile[id] = { tage: i < 3 ? 0 : 1 + (i % 12) * 3, jung: i === 10, mwAus: false }; });
  const mkTage = (c, jahr) => Array.from({ length: c }, (_, j) => new Date(Date.UTC(jahr, 0, 5 + j * 2)).toISOString().slice(0, 10));
  let folge = 0;
  RB.D.M = () => ({
    getMember: async (id) => ({ id: id, firstName: 'T' + id, dateOfBirth: profile[id] && profile[id].jung ? '2012-01-01' : '1985-01-01', createdDateTime: '2025-01-01T00:00:00Z' }),
    checkinHistory: async () => [],
  });
  RB.D.mwTage = () => ({ configured: () => true, fetchTrainingDays: async (p) => { if (profile[p.id].mwAus) { folge++; return { ok: false, error: 'bridge_503' }; } return { ok: true, found: true, dates: mkTage(profile[p.id].tage, 2026) }; } });
  RB.D.mwWerte = () => ({ configured: () => false });
  RB.D.privacy = () => ({ currentConsents: async () => ({}) });
  const logZ = []; const t0 = Date.now();
  let e = await Lauf.lauf({ ids: ids, alle: true, pause: 15, log: (t) => logZ.push(t) });
  ok(Date.now() - t0 >= 15 * (ids.length - 1) - 30, 'gestaffelt: Pause zwischen den Mitgliedern, nie parallel');
  ok(e.gesamt === 60 && e.zuWenig >= 3 && e.minderj === 1 && e.ok + e.zuWenig + e.fehler + e.abgemeldet === 60 && e.fehler === 0, 'Lauf: Zähler stimmen (' + JSON.stringify(e) + ')');
  const popGesp = await SP.popLesen();
  ok(popGesp && popGesp.n === e.popN && popGesp.z.length === e.popN && popGesp.z.every((z) => typeof z === 'number') && JSON.stringify(popGesp).indexOf('T50') < 0, 'Verteilung gespeichert: nur Zahlen, keine Namen');
  ok(e.popN === e.ok - e.minderj + e.zuWenig, 'Vergleich: Erwachsene (ohne Minderjährige), Mitglieder ohne Trainingstag zählen als 0');
  const top = await SP.lesen('5059'), tief = await SP.lesen('5004');
  ok(top && top.rang != null && top.rang <= 50 && tief && tief.rang === null, 'Spitze: Top-X-%, weit unten: keine Angabe');
  const alleRb = []; for (const id of ids) { const x = await SP.lesen(id); if (x) alleRb.push(x); }
  ok(alleRb.length === e.ok && alleRb.every((x) => x.rang === null || (x.rang >= 1 && x.rang <= 50)), 'alle gespeicherten Rückblicke: Rang leer oder 1–50 %');
  ok(alleRb.filter((x) => x.minderj).length === 1 && alleRb.filter((x) => x.minderj).every((x) => x.rang === null && x.kraft === null && x.koerper === null && x.ziel === null), 'gespeicherte Minderjährige ohne Rang/Gesundheit/Ziel');
  const idsListe = JSON.parse((await MR.store.redisPipeline([['GET', 'rueckblick:ids']]))[0]);
  ok(idsListe.ids.length === e.ok, 'Liste der fertigen Rückblicke (nur IDs) für den Versand');
  const ids2 = ids.slice(0, 20); ids2.forEach((id) => { profile[id].mwAus = true; }); folge = 0;
  e = await Lauf.lauf({ ids: ids2, alle: false, pause: 0, trocken: true, log: (t) => logZ.push(t) });
  ok(e.mwAus === true && folge === 5 && logZ.some((t) => /5× in Folge/.test(t)), 'Schutz: nach 5 Fehlern in Folge keine MyWellness-Abfragen mehr (' + folge + ' Aufrufe)');
  const vorher = await SP.lesen('5059');
  await Lauf.lauf({ ids: ['5059'], pause: 0, trocken: true });
  ok(JSON.stringify(await SP.lesen('5059')) === JSON.stringify(vorher), 'Trockenlauf speichert nichts');
  await SP.abmelden('5030');
  e = await Lauf.lauf({ ids: ['5030', '5031'], pause: 0 });
  ok(e.abgemeldet === 1 && (await SP.lesen('5030')) === null, 'Lauf überspringt Abgemeldete');
  const a = Lauf.argsLesen(['--alle', '--pause', '2500', '--max', '10', '--trocken', '--nur', '1212753500,abc;77']);
  const popF = '/tmp/rb-pop-test-0482.json'; fs.writeFileSync(popF, JSON.stringify({ zaehlungen: Array.from({ length: 100 }, (_, i) => i) }));
  ok(Lauf.argsLesen(['--nur', '1', '--pop-datei', popF]).popDatei === popF, 'Probelauf-Verteilung aus Datei');
  const nurRang = await Lauf.lauf({ ids: ['5059'], pause: 0, trocken: true, popDatei: popF, log: () => {} });
  ok(nurRang.gesamt === 1 && nurRang.ok === 1, 'Lauf mit Verteilung aus Datei (nichts gespeichert)');
  fs.unlinkSync(popF);
  ok(a.alle && a.pause === 2500 && a.max === 10 && a.trocken && a.ids.join() === '1212753500,77', 'Aufruf-Argumente (nur Ziffern als ID)');

  // Rückweg: löscht Rückblicke + Verteilung, Abmeldungen bleiben
  await SP.abmelden('5031'); await SP.speichern('5032', voll); await MR.store.redisPipeline([['SET', 'rueckblick:gesendet:5032', '1']]);
  const geloescht = await SP.alleLoeschen();
  ok(geloescht > 10 && (await SP.lesen('5032')) === null && (await SP.popLesen()) === null && (await MR.store.redisPipeline([['GET', 'rueckblick:ids']]))[0] === null, 'Rückweg: Rückblicke, Verteilung und ID-Liste gelöscht (' + geloescht + ')');
  ok((await SP.istAbgemeldet('5031')) && (await MR.store.redisPipeline([['GET', 'rueckblick:gesendet:5032']]))[0] === '1', 'Rückweg: Abmeldungen und gesendet-Merker bleiben');
  // Liste für den Versand-Test neu aufbauen
  for (const id of ['5059', '5058', '5057', '5056', '5055', '5054', '5053', '5052']) await SP.speichern(id, Object.assign({}, voll, { name: 'T' + id }));
  await SP.speichern('5010', Object.assign({}, voll, { minderj: true }));
  await MR.store.redisPipeline([['SET', 'rueckblick:ids', JSON.stringify({ at: 1, ids: ['5010', '5059', '5058', '5057', '5056', '5055', '5054', '5053', '5052'] })]]);

  // ── 13) Versand (nur nach Freigabe, ohne Vorlage nichts) ──
  const V = require('../lib/rueckblickVersand');
  const gesendet = []; let consent = { marketing: true, suppressed: false }; let zeit = Date.parse('2026-12-31T18:00:00+01:00');
  V.D.M = () => ({ getMember: async (id) => ({ phoneMobile: '0151 ' + String(id).padStart(7, '0') }) });
  V.D.WA = () => ({ sendContentTemplate: async (to, sid, vars) => { gesendet.push({ to, sid, vars }); return { ok: true }; } });
  V.D.Consent = () => ({ get: async () => consent });
  V.D.now = () => zeit;
  const ohneSid = await V.versenden({ pro: 5, abstand: 0 });
  ok(ohneSid.grund === 'keine_vorlage' && gesendet.length === 0, 'ohne genehmigte Vorlage (SID) wird nichts gesendet');
  const trocken = await V.versenden({ trocken: true, pro: 100, abstand: 0 });
  ok(gesendet.length === 0 && trocken.gesendet > 0 && trocken.uebersprungen.minderj === 1, 'Trockenlauf: zählt, sendet nichts, Minderjährige übersprungen');
  zeit = Date.parse('2026-12-31T22:00:00+01:00');
  ok((await V.versenden({ sid: 'HXtest', pro: 5, abstand: 0 })).grund === 'ruhezeit' && gesendet.length === 0, 'Ruhezeit (Werbung nur 9–19:30 Uhr) respektiert');
  zeit = Date.parse('2027-01-01T12:00:00+01:00');
  ok((await V.versenden({ sid: 'HXtest', pro: 5, abstand: 0 })).grund === 'ruhezeit', 'Neujahr (Feiertag): kein Versand');
  zeit = Date.parse('2026-12-31T18:00:00+01:00');
  const v1 = await V.versenden({ sid: 'HXtest', pro: 3, abstand: 0 });
  ok(v1.gesendet === 3 && gesendet.length === 3 && gesendet.every((x) => x.sid === 'HXtest' && /^491\d{9,10}$/.test(x.to) && x.vars[1]), 'gestaffelt: höchstens 3 pro Lauf, Vorlage mit Vorname');
  const v2 = await V.versenden({ sid: 'HXtest', pro: 3, abstand: 0 });
  ok(gesendet.length === 6 && new Set(gesendet.map((x) => x.to)).size === 6 && v2.uebersprungen.schonGesendet >= 3, 'niemand bekommt es zweimal (gesendet-Merker)');
  consent = { marketing: false, suppressed: false }; const n0 = gesendet.length;
  await V.versenden({ sid: 'HXtest', pro: 50, abstand: 0 });
  ok(gesendet.length === n0, 'ohne WhatsApp-Werbe-Einwilligung nichts');
  consent = { marketing: true, suppressed: true };
  await V.versenden({ sid: 'HXtest', pro: 50, abstand: 0 });
  ok(gesendet.length === n0, 'STOP-Sperre respektiert');
  ok(V.nummerVon({ phoneMobile: '0151 2345 6789' }) === '4915123456789' && V.nummerVon({ phonePrivate: '0651 123456' }) === '', 'nur Mobilnummern');

  // ── 14) Mitgliederbereich-Spiegel (Look C) ──
  const html = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');
  const te = JSON.parse(/var TASK_EPS=(\{.*?\});/.exec(html)[1]);
  ok(JSON.stringify(te.rueckblick) === JSON.stringify(LScope.SCOPES.rueckblick.eps), 'TASK_EPS.rueckblick = linkScope.rueckblick');
  ok(/function rueckblickPage\(\)/.test(html) && /else if\(sc==='rueckblick'\) loadRueckblick\(\)/.test(html) && /TASK\.scope==='rueckblick'/.test(html) && /rbMount\(\);/.test(html), 'Ansicht, Laden, Weiche und Einbau im Portal');
  const rbCss = html.slice(html.indexOf('A-0482 „Dein Fit-Inn-Jahr“ (Look C'), html.indexOf('.rpSek{margin-top'));
  const rbJs = html.slice(html.indexOf('function loadRueckblick('), html.indexOf('var RB_ACT='));
  ok(rbCss.length > 500 && !/fonts\.googleapis|fonts\.gstatic|@import|url\(http/.test(rbCss + rbJs), 'keine Drittanbieter-Schrift/-Adresse im Rückblick');
  const teilen = html.slice(html.indexOf('function rbBild('), html.indexOf('var RB_ACT='));
  ok(/B\.tage/.test(teilen) && /B\.typName/.test(teilen) && !/B\.name|koerper|kraft|rang|letzteMessung|vorname/i.test(teilen), 'Teilen-Bild: nur Tage + Typ, nie Name oder Körper-/Kraftwerte');
  ok(/data-act="rbAus"/.test(html) && /Keinen Rückblick mehr/.test(html) && /Wirklich\? Tippe noch einmal/.test(html), '„Keinen Rückblick mehr“ mit Rückfrage auf der letzten Karte');
  const karten = html.slice(html.indexOf('function rbKarten('), html.indexOf('function rueckblickPage('));
  ok(/!B\.minderj && B\.rang/.test(karten) && /!B\.minderj && B\.kraft/.test(karten) && /!B\.minderj && B\.koerper/.test(karten) && /!B\.minderj && B\.ziel/.test(karten), 'Ansicht blendet Rang/Kraft/Körper/Ziel für unter 18 zusätzlich aus');
  ok(/B\.serie>=2/.test(karten) && /B\.zeitband&&B\.stunde/.test(karten), 'fehlende Daten → Karte/Zeile weglassen');
  ok(/prefers-reduced-motion:reduce\)\{\.rbK/.test(rbCss) && /aria-hidden="true"/.test(rbJs), 'Bewegung reduzierbar, Maskottchen dekorativ');
  ok(/data-act="rbTeilen"/.test(html) && /navigator\.canShare/.test(html), 'Teilen auf dem Gerät (Teilen-Menü oder Download)');
  ok(!/rueckblick/i.test(fs.readFileSync(path.join(ROOT, 'lib/waBericht.js'), 'utf8')), 'Bericht (A-0474) unverändert');

  console.log('\nrueckblick-a0482: ' + n + ' Prüfungen grün');
})().catch((e) => { console.error('FEHLER', e && e.stack || e); process.exit(1); });
