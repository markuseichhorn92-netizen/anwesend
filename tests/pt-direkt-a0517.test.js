'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0517 Teil 2: Ergebnisse nach dem Probetraining ohne vorherige Frage (lib/ptDirekt). Nur erfundene Werte und Nummern;
// Ersatz-Speicher; MyWellness, WhatsApp, E-Mail sind ersetzt – es geht nichts nach außen.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto'; delete process.env.JOURNEYS_TEST_NUMBERS;
process.env.BERICHT_KEY = 'test-schluessel-fuer-bericht-0123456789';
delete process.env.WA_PT_ERGEBNISSE; delete process.env.WA_PT_ERGEBNISSE_DIREKT; delete process.env.PT_ERGEBNIS_DIREKT_SID; delete process.env.WA_KEIN_WHATSAPP_MERKEN; delete process.env.PT_ERGEBNIS_BASE;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const SENT = [];
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, { hasWhatsApp: true, hasTwilio: true, hasMeta: false, hasWaButtons: false,
  sendText: async (to, t) => { SENT.push({ k: 'text', to: to, text: t }); return { ok: true, id: 'SMt' + SENT.length }; },
  twilioSendTemplate: async (to, sid, vars) => { SENT.push({ k: 'tpl', to: to, sid: sid, vars: vars }); return { ok: true, id: 'SMv' + SENT.length }; } }));
const MW = { calls: 0, antwort: null };
inject('lib/mwWerte.js', { werteFor: async (p) => { MW.calls++; MW.last = p; return MW.antwort; }, on: () => true, configured: () => true });
const MAILS = [];
const AW = { mailAn: () => true, STUDIO_TEL: '0651 308524', sendMail: async (o) => { MAILS.push(o); return { ok: true }; } };
const LOGS = [];
const origLog = console.log; console.log = function () { LOGS.push(Array.prototype.slice.call(arguments).join(' ')); };

const PE = require(path.join(ROOT, 'lib/ptErgebnisse.js'));
const PD = require(path.join(ROOT, 'lib/ptDirekt.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const KW = require(path.join(ROOT, 'lib/keinWhatsapp.js'));
const Privacy = require(path.join(ROOT, 'lib/privacy.js'));
const Window = require(path.join(ROOT, 'lib/journeys/window.js'));

const H = 3600e3, D = 86400e3;
const START = Date.parse('2026-12-19T13:30:00Z'), END = START + 3600e3;   // 14:30–15:30 Berlin
const JETZT = END + 3 * H;
const NR = '4915111110077', GEB = '1990-05-17', MAIL = 'anna.test@example.invalid';
// Werte wie MyWellness sie wirklich liefert: Datum JJJJ-MM-TT (A-0517 Befund)
function werte(datum) { return { ok: true, found: true, werte: { tests: { ergebnisse: [
  { test: '1RM Leg Press Biostrength', geraet: 'Leg Press', ergebnis: '117 kg', datum: datum, bewertung: 'Gut' },
  { test: '1RM Chest Press Biostrength', geraet: 'Chest Press', ergebnis: '43,5 kg', datum: datum },
  { test: '1RM Low Row Biostrength', geraet: 'Low Row', ergebnis: '52 kg', datum: '2025-06-24' } ] } } }; }
const O = (x) => Object.assign({ phone: NR, vorname: 'Anna', nachname: 'Muster', geburt: GEB, email: MAIL, customerId: '900001', bid: 'D9001', start: START, end: END, jetzt: JETZT }, x || {});

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; origLog((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const D0 = { ausweich: AW };
  MW.antwort = werte('2026-12-19');

  // 1. Schalter aus → null (alter Weg zuständig), nichts gesendet
  let r = await PD.pruefen(O(), D0);
  ok('1. Schalter aus: null, MyWellness nicht gefragt', r === null && MW.calls === 0 && SENT.length === 0 && MAILS.length === 0);
  process.env.WA_PT_ERGEBNISSE = '1';
  ok('1a. nur WA_PT_ERGEBNISSE reicht nicht', (await PD.pruefen(O(), D0)) === null);
  process.env.WA_PT_ERGEBNISSE_DIREKT = '1';

  // 2. Zeitfenster, Mitglied, Nummer
  r = await PD.pruefen(O({ jetzt: END + 1 * H }), D0);
  ok('2. weniger als 2 Std. nach Ende: warten', r.status === 'warten' && r.grund === 'zu_frisch' && SENT.length === 0);
  r = await PD.pruefen(O({ jetzt: END + 5 * D }), D0);
  ok('2a. mehr als 4 Tage: aufgegeben', r.status === 'aufgegeben' && SENT.length === 0);
  r = await PD.pruefen(O({ kind: 'MEMBER' }), D0);
  ok('2b. Mitglied: nichts', r.grund === 'mitglied' && SENT.length === 0);
  r = await PD.pruefen(O({ phone: '4965130852' }), D0);
  ok('2c. Festnetz: nichts', r.grund === 'keine_mobilnummer' && SENT.length === 0);

  // 3. STOP und „kein WhatsApp“
  await Consent.suppress(NR);
  r = await PD.pruefen(O(), D0);
  ok('3. STOP: nichts (auch keine E-Mail)', r.grund === 'stop' && SENT.length === 0 && MAILS.length === 0 && MW.calls === 0);
  await Consent.unsuppress(NR); process.env.WA_KEIN_WHATSAPP_MERKEN = '1'; await KW.merke(NR, 63024);
  r = await PD.pruefen(O(), D0);
  ok('3a. Vermerk „kein WhatsApp“: nichts', r.grund === 'kein_whatsapp' && SENT.length === 0 && MAILS.length === 0);
  await KW.loesche(NR);

  // 4. keine Werte → nichts, nie Ersatztext
  MW.antwort = { ok: true, found: true, werte: { tests: { ergebnisse: [{ test: '1RM Leg Press Biostrength', geraet: 'Leg Press', ergebnis: '100 kg', datum: '2025-03-01' }] } } };
  r = await PD.pruefen(O(), D0);
  ok('4. nur alte Werte: warten, nichts gesendet', r.status === 'warten' && r.grund === 'keine_werte' && SENT.length === 0 && MAILS.length === 0);
  MW.antwort = { ok: true, found: false };
  r = await PD.pruefen(O(), D0);
  ok('4a. kein MyWellness-Profil: warten', r.grund === 'keine_werte' && SENT.length === 0);
  MW.antwort = { ok: false, error: 'bridge_400' };
  r = await PD.pruefen(O(), D0);
  ok('4b. Lese-Dienst nicht lesbar: warten', r.grund === 'werte_nicht_lesbar' && SENT.length === 0);
  ok('4c. nichts gespeichert', (await R.store.redisPipeline([['GET', 'ptdir:D9001']]))[0] == null);

  // 5. Werte da (JJJJ-MM-TT) → Trockenlauf, dann WhatsApp-Freitext bei offenem Fenster
  MW.antwort = werte('2026-12-19');
  r = await PD.pruefen(O({ trocken: true }), D0);
  ok('5. Trockenlauf: würde senden, nichts gesendet/gespeichert', r.status === 'wuerde_senden' && SENT.length === 0 && MAILS.length === 0);
  ok('5a. MyWellness bekommt Nachname und E-Mail mit (sonst 400)', MW.last.lastName === 'Muster' && MW.last.email === MAIL && MW.last.dateOfBirth === GEB);
  await Window.touch(NR, Date.now() - 3600e3);
  r = await PD.pruefen(O(), D0);
  const w = SENT[0];
  ok('5b. Fenster offen: ein Freitext an die Nummer, keine Mail', r.status === 'werte_gesendet' && r.weg === 'whatsapp_text' && SENT.length === 1 && w.k === 'text' && MAILS.length === 0, JSON.stringify(r));
  ok('5c. Text ohne Messwerte, mit Link, Ablehnen-Hinweis und Haftungshinweis', !/117|43,5/.test(w.text.replace(/\/e\/[a-f0-9]{48}/g, '')) && /https:\/\/wa\.fit-inn-trier\.de\/e\/[a-f0-9]{48}/.test(w.text) && /Nein danke/.test(w.text) && /keine ärztliche Beratung/.test(w.text) && /Schätzwerte/.test(w.text), w.text);
  const m = /\/e\/([a-f0-9]{48})/.exec(w.text);
  const rec = await R.store.redisPipeline([['GET', 'ptergebnis:' + m[1]]]);
  // A-0576: Zufallstext (Verschlüsselung) und Zeitstempel ausblenden – darin stand in rund 2 % der Läufe zufällig „117“
  const klar = String(rec[0] || '').replace(/"v1\.[^"]*"/g, '""').replace(/\d{10,}/g, '');
  ok('5d. Link-Eintrag vorhanden, Werte nur verschlüsselt', rec[0] && !/117|43[.,]5/.test(klar) && rec[0].indexOf('"d":"v1.') > 0, klar);
  const lk = await PE.linkLesen(m[1], GEB);
  ok('5e. Link zeigt Kraftwerte vom Termintag (2), alte Messung fehlt', lk.ok === true && lk.daten.kraft.length === 2 && JSON.stringify(lk.daten).indexOf('"wert":52') < 0, JSON.stringify(lk).slice(0, 200));
  ok('5f. Nachweis-Vermerk mit Quelle „Probetraining-Einwilligung laut Studio“', /Probetraining-Einwilligung laut Studio/.test(JSON.stringify(await Privacy.listConsents('wa' + NR))) && /wa_pt_ergebnisse/.test(JSON.stringify(await Privacy.currentConsents('wa' + NR))));

  // 6. kein Doppelversand
  r = await PD.pruefen(O({ jetzt: JETZT + 600e3 }), D0);
  ok('6. zweite Meldung: nur Status, kein zweiter Versand', r.status === 'werte_gesendet' && SENT.length === 1 && MAILS.length === 0);
  const vor6 = SENT.length + MAILS.length;
  const P2 = O({ bid: 'D9002', phone: '4915111110078' });
  const par = await Promise.all([PD.pruefen(P2, D0), PD.pruefen(P2, D0)]);
  ok('6a. gleichzeitig zwei Meldungen derselben Buchung: genau ein Versand', SENT.length + MAILS.length === vor6 + 1 && par.filter((x) => x.status === 'werte_gesendet').length >= 1, JSON.stringify(par));

  // 7. Ablehnen
  ok('7. andere Nachricht („Danke“) wird nicht verschluckt', (await PD.turn({ phone: NR, text: 'Danke dir' })).handled === false);
  ok('7a. fremde Nummer: unbehandelt', (await PD.turn({ phone: '4915100000001', text: 'Nein danke' })).handled === false);
  const vorher = SENT.length, mvor = MAILS.length;
  const t = await PD.turn({ phone: NR, text: 'Nein danke' }, { senden: async (to, text) => { SENT.push({ k: 'text', to: to, text: text }); return { ok: true }; } });
  ok('7b. „Nein danke“: behandelt, Bestätigung ohne Link', t.handled === true && SENT.length === vorher + 1 && !/\/e\//.test(SENT[vorher].text) && /gelöscht/.test(SENT[vorher].text));
  ok('7c. Link ist gelöscht (öffnet nicht mehr)', (await PE.linkLesen(m[1], GEB)).ok === false);
  r = await PD.pruefen(O({ jetzt: JETZT + 2 * H }), D0);
  ok('7d. danach nie wieder etwas für diese Buchung', r.status === 'nein' && SENT.length === vorher + 1 && MAILS.length === mvor, JSON.stringify(r));
  ok('7e. Ablehnung als Nachweis vermerkt', /whatsapp_antwort_nein/.test(JSON.stringify(await Privacy.listConsents('wa' + NR))));
  ok('7f. weiteres „Nein“ löst nichts mehr aus', (await PD.turn({ phone: NR, text: 'Nein' })).handled === false);

  // 8. Kanal-Reihenfolge: Fenster zu → Vorlage (wenn genehmigt) → sonst E-Mail → sonst nichts
  const s0 = SENT.length, m0 = MAILS.length;
  r = await PD.pruefen(O({ phone: '4915111110099', bid: 'D9010', customerId: '900002' }), D0);
  ok('8. Fenster zu, keine Vorlage: E-Mail', r.status === 'werte_gesendet' && r.weg === 'email' && SENT.length === s0 && MAILS.length === m0 + 1 && MAILS[m0].to === MAIL);
  const ab = JSON.stringify(MAILS[m0].absaetze);
  ok('8a. Mail: kein Messwert, Link, Ablehn-Weg, Hinweis', !/117|43,5/.test(ab.replace(/\/e\/[a-f0-9]{48}/g, '')) && /\/e\/[a-f0-9]{48}/.test(ab) && /antworte einfach/.test(ab) && /keine ärztliche Beratung/.test(ab));
  const SIDX = 'HX' + 'c'.repeat(32); process.env.PT_ERGEBNIS_DIREKT_SID = SIDX;
  r = await PD.pruefen(O({ phone: '4915111110055', bid: 'D9011', customerId: '900003' }), D0);
  const tp = SENT[SENT.length - 1];
  ok('8b. Fenster zu, Vorlage genehmigt: WhatsApp-Vorlage (Vorname + Link), keine Mail', r.weg === 'whatsapp_vorlage' && tp.k === 'tpl' && tp.sid === SIDX && tp.vars[1] === 'Anna' && /\/e\/[a-f0-9]{48}$/.test(tp.vars[2]) && MAILS.length === m0 + 1);
  delete process.env.PT_ERGEBNIS_DIREKT_SID;
  const s1 = SENT.length, m1 = MAILS.length;
  r = await PD.pruefen(O({ phone: '4915111110033', bid: 'D9012', customerId: '900004', email: '' }), D0);
  ok('8c. Fenster zu, keine Vorlage, keine Adresse: nichts gesendet, später erneut möglich', r.status === 'warten' && r.grund === 'kein_weg' && SENT.length === s1 && MAILS.length === m1);
  r = await PD.pruefen(O({ phone: '4915111110033', bid: 'D9012', customerId: '900004', email: MAIL }), D0);
  ok('8d. Adresse später da: geht per E-Mail raus', r.weg === 'email' && MAILS.length === m1 + 1);
  r = await PD.pruefen(O({ phone: '4915111110022', bid: 'D9013', customerId: '900005' }), { ausweich: Object.assign({}, AW, { mailAn: () => false }) });
  ok('8e. E-Mail-Weg ausgeschaltet: nichts', r.grund === 'kein_weg');

  // 9. Protokoll: keine Namen, Nummern, Adressen, Werte, Codes
  console.log = origLog;
  const alle = LOGS.join('\n');
  ok('9. Protokoll ohne Nummern, Vornamen, Mail, Messwerte, Geburtsdatum, Codes', !/4915111|Anna|Muster|example|117|43,5|1990-05-17|\b[a-f0-9]{48}\b/.test(alle) && /\[pt-direkt\]/.test(alle), alle.slice(0, 300));
  ok('9a. Vorlagen-Entwurf: Utility, {{1}} Vorname, {{2}} Link, keine Werte', PD.VORLAGE.category === 'UTILITY' && /\{\{1\}\}/.test(PD.VORLAGE.body) && /\{\{2\}\}/.test(PD.VORLAGE.body) && !/\d{3}\s?kg/.test(PD.VORLAGE.body));

  origLog(pass ? '\nA-0517 Direktversand: alle Prüfungen grün' : '\nA-0517 Direktversand: FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.log = console.error; console.error(e); process.exit(1); });
