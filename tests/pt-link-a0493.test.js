'use strict';
// A-0493 Persönliche Vorab-Seite: Zentrale-Seite (lib/waPtVorab formular*, api/pt-vorab-form). Signatur, Schalter, Link-Zuordnung
// (fremder/abgelaufener/falscher Link), Speichern auf demselben Weg wie A-0478 (Trainer-Info, Liste, Posteingang, MyWellness),
// Einwilligung abgelehnt, Überspringen, Neuaufnahme ersetzt, Löschen, Schlüssel ohne Nummer, Drosselung, kein Klartext im Log.
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.LENA_KERN_GEHEIMNIS = 'kerngeheim';
delete process.env.PT_VORAB_FORM; delete process.env.WA_PT_VORAB; delete process.env.WA_PT_VORAB_MW; delete process.env.MW_BESCHWERDE_URL;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const NOTES = [], ALERTS = [], VORGAENGE = [];
inject('lib/inbox.js', {
  list: async (m) => VORGAENGE.filter((v) => v.m === m).map((v) => ({ id: v.id, status: 'bearbeitung' })),
  addVorgang: async (m, o) => { const v = { m: m, id: 'v' + (VORGAENGE.length + 1), subject: o.subject }; VORGAENGE.push(v); return { id: v.id }; },
  addNote: async (m, v, n) => { NOTES.push({ m: m, v: v, text: n.text }); return {}; },
  alertTeam: async (m, v, g) => { ALERTS.push({ m: m, v: v, g: g }); return {}; },
  reply: async () => ({}), get: async () => null, save: async () => ({}),
});
const PV = require(path.join(ROOT, 'lib/waPtVorab.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const Priv = require(path.join(ROOT, 'lib/privacy.js'));
const API = require(path.join(ROOT, 'api/pt-vorab-form.js'));

let pass = true;
const origLog = console.log;
const ok = (l, c) => { if (!c) pass = false; origLog((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const LOGS = [];
console.log = function () { LOGS.push(Array.from(arguments).join(' ')); origLog.apply(console, arguments); };

function aufruf(body, opts) {
  opts = opts || {};
  const raw = JSON.stringify(body); const zeit = String(opts.zeit || Date.now());
  const sig = opts.sig || crypto.createHmac('sha256', opts.geheim || 'kerngeheim').update(zeit + '.' + raw).digest('hex');
  const req = { method: 'POST', headers: { 'x-lena-zeit': zeit, 'x-lena-signatur': sig } };
  return new Promise((resolve) => {
    const res = { statusCode: 0, setHeader() {}, end(t) { resolve({ code: this.statusCode, j: JSON.parse(t) }); } };
    API(req, res, raw);
  });
}
const ID = 'AbCdEfGh2345'; const ID2 = 'Zz9988776655'; const ID3 = 'Qq1122334455'; const ID4 = 'Ww5566778899';
const jetzt = Date.now(); const TERMIN = jetzt + 3 * 86400000;
async function linkAnlegen(id, o) { await KV.set('aw:k:' + id, Object.assign({ kind: 'vorab', cid: '5001', phone: '4915100000093', vorname: 'Mara', nachname: 'Test', trialAt: TERMIN, bis: TERMIN + 2 * 86400000, email: 'mara@example.org' }, o || {}), 3600); }
const VOLL = { ziele: ['Abnehmen', 'Rücken stärken', 'Quatsch'], zielFrei: 'Marathon <b>laufen</b>', erfahrung: 'etwas', einwilligung: 'ja',
  gesundheit: { keine: false, beschwerden: [{ k: 'knie', seite: 'l' }, { k: 'ruecken' }, { k: 'gibtsnicht' }], beschreibung: 'Bandscheibenvorfall vor 2 Jahren, Arzt sagt Training ok', herz: 'nein', medis: 'nein', schwanger: 'nein' } };

async function run() {
  await linkAnlegen(ID); await linkAnlegen(ID2, { kind: undefined }); await linkAnlegen(ID3, { bis: jetzt - 1000, trialAt: jetzt - 5 * 86400000 });
  await linkAnlegen(ID4, { phone: '', cid: '7001' });

  // 0 Schalter / Signatur
  let r = await aufruf({ aktion: 'status', id: ID });
  ok('0 Schalter aus → 503 „aus“', r.code === 503 && r.j.grund === 'aus');
  process.env.PT_VORAB_FORM = '1';
  r = await aufruf({ aktion: 'status', id: ID }, { geheim: 'falsch' });
  ok('1 falsche Signatur → 403', r.code === 403 && !r.j.ok);
  r = await aufruf({ aktion: 'status', id: ID }, { zeit: Date.now() - 10 * 60000 });
  ok('2 alte Zeit (10 Min) → 403', r.code === 403);
  // WA_PT_VORAB (WhatsApp-Weg) bleibt unabhängig: die Seite braucht nur PT_VORAB_FORM
  r = await aufruf({ aktion: 'status', id: ID });
  ok('3 gültig → ok, noch nichts gespeichert', r.code === 200 && r.j.ok && r.j.hat === false);

  // Link-Zuordnung
  r = await aufruf({ aktion: 'status', id: 'Nichtda12345' });
  ok('4 unbekannter Link → unbekannt', r.j.ok === false && r.j.grund === 'unbekannt');
  r = await aufruf({ aktion: 'status', id: ID2 });
  ok('5 fremder Link (Antwort-Link, kein Vorab-Link) → unbekannt', r.j.ok === false && r.j.grund === 'unbekannt');
  r = await aufruf({ aktion: 'speichern', id: ID2, daten: VOLL });
  ok('6 fremder Link kann nichts speichern', r.j.ok === false && !(await KV.getJSON('pt:vorab:4915100000093')));
  r = await aufruf({ aktion: 'status', id: ID3 });
  ok('7 abgelaufener Link → abgelaufen', r.j.ok === false && r.j.grund === 'abgelaufen');
  r = await aufruf({ aktion: 'status', id: '../../etc' });
  ok('8 ungültige Kennung → unbekannt', r.j.ok === false && r.j.grund === 'unbekannt');
  r = await aufruf({ aktion: 'unsinn', id: ID });
  ok('9 unbekannte Aktion → 400', r.code === 400);

  // Speichern mit Einwilligung (dieselbe Ablage wie A-0478)
  r = await aufruf({ aktion: 'speichern', id: ID, daten: VOLL });
  ok('10 speichern ok, Zusammenfassung ohne Rufnummer', r.j.ok && /Das habe ich für deinen Trainer notiert/.test(r.j.text) && /Abnehmen, Rücken stärken/.test(r.j.text) && !/4915/.test(r.j.text));
  const info = await KV.getJSON('pt:vorab:4915100000093');
  ok('11 gespeichert unter pt:vorab:<Nummer> (wie WhatsApp), Quelle „link“', info && info.quelle === 'link' && info.einwilligung === 'ja' && info.erfahrung === 'etwas');
  ok('12 unbekannte Ziele/Beschwerden verworfen, HTML entfernt', info.ziele.join() === 'Abnehmen,Rücken stärken' && !/[<>]/.test(info.zielFrei) && info.gesundheit.beschwerden.map((b) => b.k).join() === 'knie,ruecken' && info.gesundheit.beschwerden[0].seite === 'l');
  ok('13 Termin + Magicline-Zuordnung aus dem Link', info.ml === '5001' && info.trialAt === TERMIN && /Uhr/.test(info.termin));
  const hint = await KV.getJSON('pt:vorab:hint:4915100000093');
  ok('14 Hinweis (Name, ML-Id) für MyWellness gesetzt', hint && hint.ml === '5001' && hint.vorname === 'Mara' && hint.nachname === 'Test');
  const liste = await PV.liste(jetzt, jetzt + 10 * 86400000);
  ok('15 Ausdruck/Teambereich-Liste enthält den Eintrag (ohne Nummer)', liste.length === 1 && /per persönlichem Link/.test(liste[0].text) && !/4915/.test(JSON.stringify(liste)));
  ok('16 Trainer-Notiz im Posteingang (Vorgang angelegt)', NOTES.length === 1 && NOTES[0].m === 'wa4915100000093' && /Beschwerden: Knie links, Rücken/.test(NOTES[0].text) && VORGAENGE.length === 1);
  const con = await Priv.listConsents('wa4915100000093');
  ok('17 Einwilligung Art. 9 protokolliert (pt_vorab_link, Text-Hash)', con.some((c) => c.type === 'pt_vorab_link' && c.granted === true && c.textHash));
  ok('18 Bandscheibe-Hinweis → Warnung an Team + Arzt-Hinweis', info.warn.length === 1 && ALERTS.length === 1 && r.j.warn === true && /Arzt/.test(r.j.hinweis));
  const wa = await KV.getJSON('wa:ptv:4915100000093');
  ok('19 WhatsApp fragt danach nicht noch einmal (Stand fertig)', wa && wa.done === true && !wa.step && (await PV.angebot('4915100000093')) === null);
  r = await aufruf({ aktion: 'status', id: ID });
  ok('20 Status: Angaben vorhanden', r.j.hat === true && r.j.einwilligung === 'ja');
  r = await aufruf({ aktion: 'zeigen', id: ID });
  ok('21 „Meine Angaben“ zeigt Zusammenfassung', r.j.hat === true && /Ziele/.test(r.j.text));

  // Neuaufnahme ersetzt, nie doppelt
  r = await aufruf({ aktion: 'speichern', id: ID, daten: { ziele: ['Ausdauer'], erfahrung: 'erfahren', einwilligung: 'nein', gesundheit: VOLL.gesundheit } });
  const info2 = await KV.getJSON('pt:vorab:4915100000093');
  ok('22 Einwilligung abgelehnt → Gesundheit wird NICHT gespeichert (auch wenn mitgeschickt)', r.j.ok && info2.einwilligung === 'nein' && !info2.gesundheit && !/Beschwerden/.test(r.j.text));
  ok('23 Neuaufnahme ersetzt (ein Eintrag, kein zweiter), Liste weiter 1', info2.ziele.join() === 'Ausdauer' && (await PV.liste(jetzt, jetzt + 10 * 86400000)).length === 1 && r.j.erneut === true);
  const con2 = await Priv.listConsents('wa4915100000093');
  ok('24 Einwilligung widerrufen protokolliert', con2.some((c) => c.type === 'pt_vorab_link' && c.granted === false));

  // Überspringen: nur Erfahrung, nur Ziele, nichts
  r = await aufruf({ aktion: 'speichern', id: ID, daten: { einwilligung: 'nein' } });
  ok('25 alles übersprungen → leer, nichts überschrieben', r.j.ok === false && r.j.grund === 'leer' && (await KV.getJSON('pt:vorab:4915100000093')).ziele.join() === 'Ausdauer');
  r = await aufruf({ aktion: 'speichern', id: ID, daten: { erfahrung: 'neu', einwilligung: 'ja', gesundheit: { keine: true, herz: '', medis: '', schwanger: '' } } });
  const info3 = await KV.getJSON('pt:vorab:4915100000093');
  ok('26 Gesundheit mit Einwilligung, aber alle Fragen übersprungen → gespeichert, ohne Warnung', r.j.ok && info3.gesundheit.keine === true && info3.warn.length === 0 && r.j.warn === false);

  // Löschen
  r = await aufruf({ aktion: 'loeschen', id: ID });
  ok('27 löschen → weg, Einwilligung widerrufen, Notiz im Posteingang', r.j.ok && r.j.geloescht && !(await KV.getJSON('pt:vorab:4915100000093')) && NOTES.some((n) => /gelöscht/.test(n.text)));
  r = await aufruf({ aktion: 'status', id: ID });
  ok('28 danach: keine Angaben mehr', r.j.hat === false);
  ok('29 Liste kennt den Eintrag nicht mehr', (await PV.liste(jetzt, jetzt + 10 * 86400000)).length === 0);

  // Schlüssel ohne Nummer (nur E-Mail)
  r = await aufruf({ aktion: 'speichern', id: ID4, daten: { ziele: ['Fitter werden'], erfahrung: 'neu', einwilligung: 'nein' } });
  ok('30 ohne Handynummer → Schlüssel c<Kunden-Id>', r.j.ok && (await KV.getJSON('pt:vorab:c7001')) && NOTES.some((n) => n.m === 'pt' + 'c7001'));

  // MyWellness: setzen, bei Neuaufnahme erst entfernen; Löschen entfernt
  const MW = []; process.env.WA_PT_VORAB = '1'; process.env.WA_PT_VORAB_MW = '1'; process.env.MW_BESCHWERDE_URL = 'http://mw.test/x'; process.env.MW_BESCHWERDE_TOKEN = 't';
  const fetchFn = async (url, o) => { MW.push(JSON.parse(o.body)); return { json: async () => ({ ok: true }) }; };
  const hint5 = { ml: '5001', vorname: 'Mara', nachname: 'Test', trialAt: TERMIN };
  const s1 = await PV.formularSpeichern('4915100000093', VOLL, hint5, { warteMw: true, fetchFn: fetchFn });
  ok('31 MyWellness: Knie links + Rücken gesetzt, Herz/Medikamente nie', s1.ok && MW.length === 2 && MW.every((m) => m.aktion === 'setzen' && m.ml === '5001') && MW.map((m) => m.stelle).sort().join() === 'KneeLeft,LowerBack' && !/herz|medik|schwanger/i.test(JSON.stringify(MW.map((m) => m.stelle + m.art))));
  MW.length = 0;
  await PV.formularSpeichern('4915100000093', VOLL, hint5, { warteMw: true, fetchFn: fetchFn });
  ok('32 Neuaufnahme: erst entfernen, dann setzen (nichts doppelt)', MW.map((m) => m.aktion).join() === 'entfernen,entfernen,setzen,setzen');
  MW.length = 0;
  await PV.formularLoeschen('4915100000093', { fetchFn: fetchFn });
  ok('33 Löschen entfernt die MyWellness-Vermerke', MW.length === 2 && MW.every((m) => m.aktion === 'entfernen'));
  delete process.env.WA_PT_VORAB_MW; delete process.env.MW_BESCHWERDE_URL; delete process.env.WA_PT_VORAB;

  // Drosselung je Link
  await linkAnlegen('Dr0sselung12');
  let letzte = null; for (let i = 0; i < 43; i++) letzte = await aufruf({ aktion: 'status', id: 'Dr0sselung12' });
  ok('34 mehr als 40 Aufrufe/Stunde je Link → zu_oft', letzte.j.ok === false && letzte.j.grund === 'zu_oft');

  // Eingabe-Härtung
  const huge = 'x'.repeat(5000);
  const st = PV.formularStand({ ziele: ['Abnehmen', 'Abnehmen'], zielFrei: huge, erfahrung: 'wild', einwilligung: 'vielleicht', gesundheit: { beschreibung: huge, herz: 'ja' } });
  ok('35 Eingabe-Härtung: Länge begrenzt, doppelte Ziele weg, unbekannte Werte leer, Einwilligung nur exakt „ja“', st.zielFrei.length === 200 && st.ziele.length === 1 && st.erfahrung === '' && st.einwilligung === 'nein' && !st.beschreibung);

  // Kein Klartext im Log
  const alles = LOGS.join('\n');
  ok('36 kein Klartext im Log (Ziele, Freitext, Beschwerden, Nummer, Name)', !/Rücken|Abnehmen|Bandscheibe|Marathon|Knie|4915100000093|Mara|mara@example/.test(alles));
  ok('37 Standardzustand PT_VORAB_FORM aus: Funktionen liefern „aus“', (delete process.env.PT_VORAB_FORM, (await PV.formularSpeichern('1', VOLL, null)).grund === 'aus'));
}
run().then(() => { console.log = origLog; console.log(pass ? '\nALLE GRÜN' : '\nFEHLER'); process.exit(pass ? 0 : 1); }).catch((e) => { console.log = origLog; console.error(e); process.exit(1); });
