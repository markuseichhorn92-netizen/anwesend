'use strict';
// A-0540 Anamnesebogen (lib/anamnese.js, lib/anamneseMagicline.js, api/anamnese-intern.js, api/team/anamnese.js):
// Bogen bereinigen, Einwilligung (ohne Haken keine Gesundheitsdaten, Nachweis), Ampel, Verschlüsselung (nichts im Klartext im Speicher),
// Löschfrist (Interessent/Mitglied/Vertragsende), Link-Gültigkeit, MyWellness nur Beschwerden, Magicline nur Ampel+Link,
// Löschen (alles weg), Trainer-Zugriff (nur Team, nie Lena-Schlüssel, protokolliert), Schalter AUS = nichts.
// Nur Testdaten, kein Netz.

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');

// Speicher: Arbeitsspeicher-Modus (kein Upstash)
const storePath = require.resolve(path.join(ROOT, 'lib/store.js'));
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: { hasStore: false, redisPipeline: async () => [] } };
// Einwilligungs-Nachweis mitschreiben
const privPath = require.resolve(path.join(ROOT, 'lib/privacy.js'));
const echtPriv = require(privPath);
const CONSENTS = [];
require.cache[privPath].exports = Object.assign({}, echtPriv, { recordConsent: async (id, typ, granted, meta) => { echtPriv.definition(typ); CONSENTS.push({ id, typ, granted, meta }); return {}; } });
// Posteingang ersetzen
const inboxPath = require.resolve(path.join(ROOT, 'lib/inbox.js'));
const NOTES = [], ALERTS = [];
require.cache[inboxPath] = { id: inboxPath, filename: inboxPath, loaded: true, exports: {
  list: async () => [], addVorgang: async () => ({ id: 'v1' }),
  addNote: async (m, v, n) => { NOTES.push(n.text); return {}; }, alertTeam: async (m, v, g) => { ALERTS.push(g); return {}; },
} };

process.env.ANAMNESE_KEY = 'test-schluessel-nur-fuer-tests-0123456789';
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const TTL = [];
const kvSet = KV.set;
KV.set = function (k, v, ttl) { TTL.push({ k, ttl }); return kvSet.apply(KV, arguments); };
const A = require(path.join(ROOT, 'lib/anamnese.js'));
const ML = require(path.join(ROOT, 'lib/anamneseMagicline.js'));

let pass = true;
const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const TAG = 86400000;
const JETZT = Date.UTC(2026, 11, 21, 9, 0);
const BOGEN_JS = path.join(ROOT, 'tests/fixtures/anamnese-bogen.js');

const VOLL = { ziele: ['kraft', 'ruecken', 'quatsch'], zielFrei: 'Wieder wandern <script>', haeufigkeit: '2', erfahrung: 'frueher', sportAktuell: 'Radfahren',
  einwilligung: 'ja', gesundheit: { beschwerden: [{ k: 'knie', seite: 'r' }, { k: 'ruecken' }, { k: 'fremd' }], beschreibung: 'Knie seit Skiunfall',
    op12: 'nein', gelenkersatz: 'nein', herz: 'nein', belastung: 'nein', chronisch: 'nein', medis: 'ja', medisText: 'Blutdrucksenker', schwanger: 'nein', arztAbgeraten: 'nein' },
  alltag: { arbeit: 'sitzend', schlaf: 'geht', stress: 'viel', ernaehrungTipps: 'ja' } };

(async () => {
  // ── Bogen bereinigen + Einwilligung ──
  const b = A.bereinigen(VOLL);
  ok('Ziele nur erlaubte Werte', JSON.stringify(b.ziele) === '["kraft","ruecken"]');
  ok('Freitext ohne spitze Klammern', !/[<>]/.test(b.zielFrei));
  ok('Beschwerden: unbekannte Stelle verworfen, Seite übernommen', b.gesundheit.beschwerden.length === 2 && b.gesundheit.beschwerden[0].seite === 'r');
  ok('Alltag übernommen', b.alltag.arbeit === 'sitzend' && b.alltag.schlaf === 'geht' && b.alltag.ernaehrungTipps === 'ja');
  const ohne = A.bereinigen(Object.assign({}, VOLL, { einwilligung: 'nein' }));
  ok('ohne Haken: KEINE Gesundheitsdaten gespeichert', !ohne.gesundheit && ohne.einwilligung === 'nein');
  ok('leer erkannt', A.leer(A.bereinigen({})) && !A.leer(ohne));
  ok('Einwilligungstext Seite = Nachweistext (eine Quelle)', (() => {
    if (!fs.existsSync(BOGEN_JS)) return false;
    const m = /var EINW_TEXT = '([^']+)';/.exec(fs.readFileSync(BOGEN_JS, 'utf8')); return !!m && m[1] === echtPriv.definition('anamnese_link').text;
  })());

  // ── Ampel ──
  ok('Ampel grau ohne Einwilligung', A.ampel(ohne).farbe === 'grau');
  ok('Ampel gelb bei Beschwerden + Medikamenten', A.ampel(b).farbe === 'gelb');
  const gruen = A.bereinigen({ einwilligung: 'ja', gesundheit: { keine: true, herz: 'nein' } });
  ok('Ampel grün ohne Hinweise', A.ampel(gruen).farbe === 'gruen');
  for (const [feld, wert] of [['herz', 'ja'], ['belastung', 'ja'], ['schwanger', 'ja'], ['op12', 'ja'], ['arztAbgeraten', 'ja']]) {
    const x = A.bereinigen({ einwilligung: 'ja', gesundheit: { [feld]: wert } });
    ok('Ampel rot bei ' + feld, A.ampel(x).farbe === 'rot');
  }
  ok('Ampel rot bei Warnwort im Freitext', A.ampel(A.bereinigen({ einwilligung: 'ja', gesundheit: { beschreibung: 'akuter Bandscheibenvorfall' } })).farbe === 'rot');
  ok('Ampel gelb bei künstlichem Gelenk / chronisch', A.ampel(A.bereinigen({ einwilligung: 'ja', gesundheit: { gelenkersatz: 'ja' } })).farbe === 'gelb' && A.ampel(A.bereinigen({ einwilligung: 'ja', gesundheit: { chronisch: 'ja' } })).farbe === 'gelb');
  ok('Kurzvermerk gelb nennt Stelle', /🟡 Knie rechts/.test(A.kurzvermerk(b)));

  // ── Link-Gültigkeit ──
  const REC = { kind: 'anamnese', cid: '900000001', vorname: 'Testa', nachname: 'Probe', art: 'Trainingsplanung', termin: JETZT + 3 * TAG, bis: JETZT + 5 * TAG, mitglied: false };
  ok('Link gültig → Schlüssel c<Kunden-Id>', A.pruefeLink(REC, JETZT).s === 'c900000001');
  ok('Link abgelaufen (Termin + 2 Tage vorbei)', A.pruefeLink(REC, JETZT + 6 * TAG).grund === 'abgelaufen');
  ok('fremder Link-Typ (vorab) gilt nicht', A.pruefeLink(Object.assign({}, REC, { kind: 'vorab' }), JETZT).grund === 'unbekannt');
  ok('ohne Kunden-Id ungültig', A.pruefeLink(Object.assign({}, REC, { cid: '' }), JETZT).grund === 'unbekannt');
  ok('ungültige Link-Id', (await A.zuordnen('../x')).grund === 'unbekannt');

  // ── Löschfrist ──
  ok('Interessent: Termin + 90 Tage', A.loeschAm(REC, JETZT) === REC.termin + 90 * TAG);
  ok('Mitglied: 15 Monate ab Ausfüllen', A.loeschAm(Object.assign({}, REC, { mitglied: true }), JETZT) === JETZT + 456 * TAG);
  ok('Mitglied bleibt, solange Mitglied', !A.vorzeitigLoeschen({ mitglied: true }, { status: 'MEMBER' }, JETZT));
  ok('Ehemalig: erst 3 Monate nach Vertragsende', !A.vorzeitigLoeschen({ mitglied: true }, { status: 'FORMER_MEMBER', vertragsEnde: JETZT - 30 * TAG }, JETZT)
    && A.vorzeitigLoeschen({ mitglied: true }, { status: 'FORMER_MEMBER', vertragsEnde: JETZT - 91 * TAG }, JETZT));

  // ── Schalter AUS ──
  delete process.env.ANAMNESE;
  ok('Schalter aus → speichern „aus“', (await A.speichern({ s: 'c900000001', rec: REC }, VOLL)).grund === 'aus');

  // ── Speichern (verschlüsselt) ──
  process.env.ANAMNESE = '1'; process.env.ANAMNESE_MW = '1'; process.env.MW_BESCHWERDE_URL = 'http://mw.test/beschwerde';
  process.env.ANAMNESE_ML_FELD = '1'; process.env.ANAMNESE_ML_FELD_ID = '4711';
  const MW = [], MLR = [], MLGET = { fehler: false, felder: [{ additionalInformationFieldId: 11, value: 'Allergie X' }, { additionalInformationFieldId: 4711, value: 'alt' }] };
  const fakeFetch = async (url, opt) => {
    if (String(url).startsWith('magicline:GET')) return MLGET.fehler ? { ok: false, status: 500 } : { ok: true, status: 200, json: { additionalInformationFieldAssignments: MLGET.felder } };
    if (String(url).startsWith('magicline:')) { MLR.push({ url, body: JSON.parse(opt.body) }); return { ok: true, status: 200 }; }
    MW.push(JSON.parse(opt.body)); return { status: 200, json: async () => ({ ok: true }) };
  };
  TTL.length = 0;
  const z = A.pruefeLink(REC, JETZT);
  const r = await A.speichern(z, VOLL, { fetchFn: fakeFetch, warte: true, jetzt: JETZT });
  ok('speichern ok + Zusammenfassung', r.ok && /Knie rechts/.test(r.text) && !r.rot);
  const roh = await KV.get('an:bogen:c900000001');
  ok('Speicher verschlüsselt (a1.…), kein Klartext', /^a1\./.test(roh) && !/Knie|Blutdruck|Testa|Radfahren/.test(roh));
  ok('Liste verschlüsselt', /^a1\./.test(await KV.get('an:liste')) && !/Testa|Knie/.test(await KV.get('an:liste')));
  const t1 = TTL.find((x) => x.k === 'an:bogen:c900000001');
  ok('Ablauf im Speicher = Löschfrist (Termin + 90 Tage)', t1 && Math.abs(t1.ttl - (REC.termin + 90 * TAG - JETZT) / 1000) < 2);
  const falsch = A._intern.entschluesseln(roh, crypto.createHash('sha256').update('anderer').digest());
  ok('falscher Schlüssel → nichts lesbar', falsch === null);
  ok('Einwilligung nachgewiesen (anamnese_link, ja)', CONSENTS.some((c) => c.typ === 'anamnese_link' && c.granted === true && c.id === 'c900000001'));
  ok('MyWellness: nur Beschwerden (Knie re + Rücken), Vermerk mit Datum + Ampel + Trainer-Link', MW.length === 2 && MW.every((x) => x.aktion === 'setzen' && /^Laut Anamnesebogen vom 21\.12\.2026 🟡 – Details: https:\/\/.+team-anamnese\.html\?b=[a-zA-Z0-9]{16}\. Keine ärztliche Angabe\.$/.test(x.vermerk)));
  ok('MyWellness: nie Medikamente/Herz/Schwangerschaft', MW.every((x) => !/Blutdruck|Medikament|Herz|schwanger/i.test(JSON.stringify(x))));
  ok('Magicline: nur Ampel + Datum + Trainer-Link', MLR.length === 1 && /^🟡 Anamnese 21\.12\. · https:\/\/.+team-anamnese\.html\?b=[a-zA-Z0-9]{16}$/.test(MLR[0].body.find((x) => x.additionalInformationFieldId === 4711).value) && MLR[0].body.some((x) => x.additionalInformationFieldId === 11));
  ok('Magicline: keine Krankheitsangabe im Feld', !/Knie|Rücken|Medikament|Blutdruck/.test(MLR[0].body[0].value));
  ok('gelb → keine Team-Meldung', ALERTS.length === 0);

  // ── Trainer-Sicht ──
  const liste = await A.tagesliste(REC.termin - TAG, REC.termin + TAG);
  ok('Tagesliste: Ampel + Kurzvermerk + Token, ohne Antworten', liste.length === 1 && liste[0].ampel === 'gelb' && /^[a-zA-Z0-9]{16}$/.test(liste[0].t) && !liste[0].zeilen);
  const tb = await A.trainerBogen(liste[0].t, 'Trainer Test');
  ok('Trainer-Bogen: alle Antworten', tb.ok && tb.zeilen.some((z2) => z2[0] === 'Medikamente (fürs Training wichtig)' && /Blutdrucksenker/.test(z2[1])) && tb.zeilen.some((z2) => z2[0] === 'Schlaf' && z2[1] === 'geht so'));
  const prot = await A.zugriffe('c900000001');
  ok('Zugriffsprotokoll: ausgefüllt + geöffnet (wer, wann)', prot.some((p) => p.was === 'geoeffnet' && p.wer === 'Trainer Test') && prot.some((p) => p.was === 'ausgefuellt'));
  ok('falsches Token → unbekannt', (await A.trainerBogen('xxxxxxxxxxxxxxxx', 'x')).ok === false);

  // ── Team-API: Anmeldung nötig, Lena-Schlüssel gesperrt ──
  const taPath = require.resolve(path.join(ROOT, 'lib/teamAuth.js'));
  let SESS = null;
  require.cache[taPath] = { id: taPath, filename: taPath, loaded: true, exports: { requireTeam: async () => SESS, roleOf: (s) => (s && s.role) || 'trainer' } };
  const API = require(path.join(ROOT, 'api/team/anamnese.js'));
  const rufe = (url) => new Promise((res) => { const o = { statusCode: 0, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b2) { res({ code: this.statusCode, h: this.h, j: JSON.parse(b2) }); } }; API({ method: 'GET', url, headers: {} }, o); });
  ok('Team-API ohne Anmeldung → 401', (await rufe('/api/team/anamnese')).code === 401);
  SESS = { role: 'lena', name: 'Lena' };
  ok('Team-API mit Lena-Schlüssel → 403 (Gesundheitsdaten nie an die KI)', (await rufe('/api/team/anamnese?b=' + liste[0].t)).code === 403);
  SESS = { role: 'trainer', name: 'Trainer Test' };
  const tag = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(REC.termin));
  const tl = await rufe('/api/team/anamnese?tag=' + tag);
  ok('Team-API Tagesliste für Trainer, no-store', tl.code === 200 && tl.j.liste.length === 1 && tl.h['Cache-Control'] === 'no-store');

  // ── Rot → Team-Meldung ohne Gesundheitsinhalt ──
  const REC2 = Object.assign({}, REC, { cid: '900000002', mitglied: true });
  const r2 = await A.speichern(A.pruefeLink(REC2, JETZT), { einwilligung: 'ja', gesundheit: { herz: 'ja' } }, { fetchFn: fakeFetch, warte: true, jetzt: JETZT });
  ok('rot → Arzt-Hinweis an Kunden', r2.rot && /Arzt/.test(r2.hinweis));
  ok('rot → Team-Meldung + Notiz mit Link, ohne Krankheitsangabe', ALERTS.length === 1 && NOTES.some((n) => /🔴/.test(n) && /team-anamnese/.test(n) && !/Herz/.test(n)));
  ok('Mitglied → 15-Monats-Frist im Speicher', TTL.some((x) => x.k === 'an:bogen:c900000002' && Math.abs(x.ttl - 456 * 86400) < 2));

  // ── Löschen (Widerruf) ──
  MW.length = 0; MLR.length = 0;
  const lo = await A.loeschen('c900000001', { fetchFn: fakeFetch }, 'Kunde');
  ok('löschen: MyWellness-Vermerke entfernt, Magicline-Feld geleert', lo.ok && lo.geloescht && lo.mw === 2 && MW.every((x) => x.aktion === 'entfernen') && MLR.length === 1 && MLR[0].body.find((x) => x.additionalInformationFieldId === 4711).value === '' && MLR[0].body.some((x) => x.additionalInformationFieldId === 11));
  ok('löschen: Bogen + Token + Listeneintrag weg', !(await KV.get('an:bogen:c900000001')) && !(await KV.get('an:t:' + liste[0].t)) && (await A.tagesliste(0, Infinity)).every((x) => x.t !== liste[0].t));
  ok('löschen: Widerruf nachgewiesen', CONSENTS.some((c) => c.id === 'c900000001' && c.granted === false));

  // ── Löschlauf ──
  const lauf = await A.aufraeumen(async () => ({ status: 'FORMER_MEMBER', vertragsEnde: JETZT - 100 * TAG }), JETZT);
  ok('Löschlauf: ehemaliges Mitglied > 3 Monate → gelöscht', lauf.geloescht === 1 && !(await KV.get('an:bogen:c900000002')));
  await A.speichern(A.pruefeLink(REC, JETZT), { erfahrung: 'neu' }, { jetzt: JETZT, warte: true });
  const lauf2 = await A.aufraeumen(null, REC.termin + 91 * TAG);
  ok('Löschlauf: Interessent nach Frist → gelöscht', lauf2.abgelaufen === 1);

  // ── Magicline-Modul: Schalter, Testkunde ──
  process.env.ANAMNESE_ML_FELD = '1';
  process.env.ANAMNESE_ML_NUR = '123';
  ok('Magicline nur Testkunde', (await ML.setzen('999', 'x', fakeFetch)).grund === 'nicht_testkunde');
  // A-0610: PUT ersetzt ALLE Zusatzfelder → bestehende werden mitgesendet, unser Feld ersetzt; Lesefehler = nichts schreiben
  MLR.length = 0; MLGET.fehler = false;
  const rml = await ML.setzen('123', '🟡 Anamnese 21.12. · https://x', fakeFetch);
  ok('Magicline: bestehende Zusatzfelder bleiben, unser Feld ersetzt', rml.ok && MLR.length === 1 && MLR[0].body.length === 2 && MLR[0].body.some((x) => x.additionalInformationFieldId === 11 && x.value === 'Allergie X') && MLR[0].body.filter((x) => x.additionalInformationFieldId === 4711).length === 1 && MLR[0].body.find((x) => x.additionalInformationFieldId === 4711).value.startsWith('🟡'));
  MLR.length = 0; MLGET.fehler = true;
  const rml2 = await ML.setzen('123', 'x', fakeFetch);
  ok('Magicline: Lesen fehlgeschlagen → nichts geschrieben', !rml2.ok && rml2.grund === 'lesen' && MLR.length === 0);
  MLGET.fehler = false; MLGET.felder = [{ foo: 1 }]; MLR.length = 0;
  ok('Magicline: unbekanntes Format → nichts geschrieben', (await ML.setzen('123', 'x', fakeFetch)).grund === 'unbekanntes_format' && MLR.length === 0);
  delete process.env.ANAMNESE_ML_FELD;
  ok('Magicline-Schalter aus → nichts', !ML.on() && (await ML.setzen('123', 'x', fakeFetch)).grund === 'aus');

  // ── Intern-Schnittstelle: ohne Signatur kein Zugriff ──
  const IA = require(path.join(ROOT, 'api/anamnese-intern.js'));
  const ia = await new Promise((res) => { const o = { statusCode: 0, setHeader() {}, end(b2) { res({ code: this.statusCode, j: JSON.parse(b2) }); } }; IA({ method: 'POST', headers: {} }, o, '{"aktion":"laden","id":"abcdefabcdef"}'); });
  ok('Intern ohne Signatur → abgewiesen', ia.code === 403 || ia.code === 503);

  // ── Kein Gesundheitsinhalt im Log ──
  const src = fs.readFileSync(path.join(ROOT, 'lib/anamnese.js'), 'utf8');
  ok('Log nur Zahlen/Farben (kein bogen/gesundheit im log())', !/log\(\{[^}]*(bogen|gesundheit|text)/.test(src));

  console.log(pass ? '\nA-0540 Anamnesebogen: alle Prüfungen grün' : '\nA-0540 Anamnesebogen: FEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.log('FAIL Ausnahme', e && e.stack); process.exit(1); });
