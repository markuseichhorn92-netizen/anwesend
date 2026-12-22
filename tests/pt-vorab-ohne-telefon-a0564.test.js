'use strict';
// A-0564 Vorab-Link ohne Handynummer: Angaben müssen im MyWellness-Profil, in der Trainer-Notiz (mit Name + Termin) und in der
// Trainer-Liste ankommen. Ganze Strecke über api/pt-vorab-form mit echtem lib/inbox, Redis-Nachbau und gefaktem MyWellness-Dienst.
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
Object.assign(process.env, { LENA_KERN_GEHEIMNIS: 'kerngeheim', PT_VORAB_FORM: '1', WA_PT_VORAB: '1', WA_PT_VORAB_MW: '1', MW_BESCHWERDE_URL: 'http://mw.test/x', MW_BESCHWERDE_TOKEN: 't' });

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const MW = [];
global.fetch = async (url, o) => {
  if (String(url) !== 'http://mw.test/x') throw new Error('unerwarteter Aufruf im Test');
  MW.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) };
};
const PV = require(path.join(ROOT, 'lib/waPtVorab.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const API = require(path.join(ROOT, 'api/pt-vorab-form.js'));

let pass = true;
const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
function aufruf(body) {
  const raw = JSON.stringify(body); const zeit = String(Date.now());
  const sig = crypto.createHmac('sha256', 'kerngeheim').update(zeit + '.' + raw).digest('hex');
  return new Promise((resolve) => {
    const res = { statusCode: 0, setHeader() {}, end(t) { resolve({ code: this.statusCode, j: JSON.parse(t) }); } };
    API({ method: 'POST', headers: { 'x-lena-zeit': zeit, 'x-lena-signatur': sig } }, res, raw);
  });
}
const TERMIN = Date.now() + 3 * 86400000;
const link = (id, o) => KV.set('aw:k:' + id, Object.assign({ kind: 'vorab', cid: '7001', phone: '', vorname: 'Mara', nachname: 'Test', trialAt: TERMIN, bis: TERMIN + 2 * 86400000 }, o || {}), 3600);
const daten = (k) => ({ ziele: ['Abnehmen'], zielFrei: '', erfahrung: 'etwas', einwilligung: 'ja', gesundheit: { keine: false, beschwerden: [{ k: k || 'ruecken' }], beschreibung: '', herz: 'nein', medis: 'nein', schwanger: 'nein' } });
const ruhe = () => new Promise((r) => setTimeout(r, 60));   // der MyWellness-Eintrag läuft im Hintergrund nach
const kurz = () => MW.map((m) => m.aktion + ':' + m.ml).join();

async function run() {
  // Ohne Nummer
  await link('OhneNummer01');
  let r = await aufruf({ aktion: 'speichern', id: 'OhneNummer01', daten: daten() }); await ruhe();
  ok('1 ohne Nummer: gespeichert', r.j.ok === true);
  ok('2 ohne Nummer: Rücken im MyWellness-Profil der richtigen Person', kurz() === 'setzen:7001' && MW[0].stelle === 'LowerBack');
  const info = await KV.getJSON('pt:vorab:c7001');
  ok('3 ohne Nummer: Zuordnung und Termin am Eintrag', info && info.ml === '7001' && info.trialAt === TERMIN && Array.isArray(info.mw) && info.mw.length === 1);
  ok('4 Hinweis liegt unter demselben Schlüssel, nicht unter den Ziffern', !!(await KV.getJSON('pt:vorab:hint:c7001')) && !(await KV.getJSON('pt:vorab:hint:7001')));
  const v = (await Inbox.list('ptc7001'))[0];
  ok('5 Trainer-Notiz im Posteingang, Vorgang mit Namen', v && (v.notes || []).length === 1 && v.member && v.member.name === 'Mara Test');
  const l = await PV.liste(TERMIN - 86400000, TERMIN + 86400000);
  ok('6 steht in der Trainer-Liste zum Termin', l.length === 1);

  // Neuaufnahme + Löschen
  MW.length = 0;
  await aufruf({ aktion: 'speichern', id: 'OhneNummer01', daten: daten() }); await ruhe();
  ok('7 Neuaufnahme: erst entfernen, dann setzen', kurz() === 'entfernen:7001,setzen:7001');
  MW.length = 0;
  r = await aufruf({ aktion: 'loeschen', id: 'OhneNummer01' }); await ruhe();
  ok('8 Löschen entfernt Vermerk und Angaben', r.j.ok && kurz() === 'entfernen:7001' && !(await KV.getJSON('pt:vorab:c7001')));

  // Ohne Einwilligung geht nie etwas ins Profil
  MW.length = 0; await link('OhneJa000001', { cid: '7002' });
  r = await aufruf({ aktion: 'speichern', id: 'OhneJa000001', daten: Object.assign(daten(), { einwilligung: 'nein' }) }); await ruhe();
  ok('9 ohne Einwilligung: nichts in MyWellness', r.j.ok && MW.length === 0);

  // Mit Nummer
  await link('MitNummer001', { cid: '5001', phone: '4915100000093' });
  await aufruf({ aktion: 'speichern', id: 'MitNummer001', daten: daten() }); await ruhe();
  ok('10 mit Nummer: weiterhin im Profil', kurz() === 'setzen:5001');

  // Mit Nummer, Hinweis schon da, aber ohne Kunden-Id/Name
  MW.length = 0; await PV.merkeBuchung('4915100000094', { offen: true, trialAt: TERMIN });
  await link('HinweisLeer1', { cid: '5002', phone: '4915100000094', trialAt: null });
  await aufruf({ aktion: 'speichern', id: 'HinweisLeer1', daten: daten() }); await ruhe();
  const i2 = await KV.getJSON('pt:vorab:4915100000094');
  ok('11 lückenhafter Hinweis wird aus dem Link ergänzt, Termin bleibt', kurz() === 'setzen:5002' && i2.trialAt === TERMIN);

  // Gleiche Nummer in der Familie: der Link entscheidet, wessen Profil es ist
  MW.length = 0; await PV.merkeBuchung('4915100000095', { ml: '5003', vorname: 'Tom', nachname: 'Test', trialAt: TERMIN - 86400000 });
  await link('Familie00001', { cid: '5004', phone: '4915100000095', trialAt: null });
  await aufruf({ aktion: 'speichern', id: 'Familie00001', daten: daten() }); await ruhe();
  const i3 = await KV.getJSON('pt:vorab:4915100000095');
  ok('12 gemeinsame Nummer: nie im Profil der anderen Person, kein fremder Termin', kurz() === 'setzen:5004' && !i3.trialAt);

  // Rufnummern in jeder Schreibweise bleiben beim Ziffern-Schlüssel
  await PV.merkeBuchung('+49 151 00000096', { ml: '5005', vorname: 'A', nachname: 'B' });
  ok('13 Rufnummer mit + und Leerzeichen → Ziffern-Schlüssel', !!(await KV.getJSON('pt:vorab:hint:4915100000096')));
}
run().then(() => { console.log(pass ? '\nALLE GRÜN' : '\nFEHLER'); process.exit(pass ? 0 : 1); }).catch((e) => { console.error(e); process.exit(1); });
