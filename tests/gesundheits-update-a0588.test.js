'use strict';
// A-0588 Trainingsplanung: Gesundheits-Update. Kern (lib/waGesundheitsUpdate), Seite /g/<Code>, interner Link-Abruf, Trainer-Ansicht.
// Schalter, Testmodus, Link-Regeln (je Anlass einmal, Antwort, 14 Tage, STOP, unter 18), Code-Pflicht vor jeder Anzeige, Einwilligung, Arzthinweis,
// MyWellness (nur eigene Einträge, Fehlerfall), Löschen, Fristen, nichts Lesbares in Speicher/Log/Posteingang. Alle Personen und Angaben sind erfunden.
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.LENA_KERN_GEHEIMNIS = 'kerngeheim'; process.env.BERICHT_KEY = crypto.randomBytes(32).toString('base64');
['GU_SEITE', 'GU_STAND', 'GU_MW', 'GU_NUR', 'GU_ALLE', 'GU_BASIS', 'MW_BESCHWERDE_URL', 'MW_BESCHWERDE_TOKEN'].forEach((k) => delete process.env[k]);

const R = require('./_memredis').create();
const TTL = {};   // Schlüssel → zuletzt gesetzte Frist (Sekunden)
const pipe = R.store.redisPipeline;
R.store.redisPipeline = async (cmds) => { cmds.forEach((c) => { const i = c.map((x) => String(x).toUpperCase()).indexOf('EX'); if (String(c[0]).toUpperCase() === 'SET') TTL[c[1]] = i > 0 ? Number(c[i + 1]) : 0; }); return pipe(cmds); };
inject('lib/store.js', R.store);
const NOTES = [], ALERTS = [], VORG = [];
inject('lib/inbox.js', {
  list: async (m) => VORG.filter((v) => v.m === m),
  addVorgang: async (m, o) => { const v = { m, id: 'v' + (VORG.length + 1), subject: o.subject, systemText: o.systemText, teamStatus: o.status }; VORG.push(v); return v; },
  addNote: async (m, v, n) => { NOTES.push({ m, v, text: n.text }); return {}; }, alertTeam: async (m, v, g) => { ALERTS.push({ m, v, g }); return {}; },
});
const GU = require(path.join(ROOT, 'lib/waGesundheitsUpdate.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const Priv = require(path.join(ROOT, 'lib/privacy.js'));

let pass = true; const LOGS = []; const origLog = console.log;
const ok = (l, c, x) => { if (!c) pass = false; origLog((c ? 'OK  ' : 'FAIL') + ' ' + l + (c || x === undefined ? '' : ' -- ' + JSON.stringify(x))); };
console.log = function () { LOGS.push(Array.from(arguments).join(' ')); };

const TAG = 86400000, H = 3600000; let jetzt = Date.UTC(2027, 0, 11, 9, 0); GU.D.now = () => jetzt;
const LEUTE = {
  701: { id: '701', firstName: 'Erika', lastName: 'Beispiel', dateOfBirth: '1980-05-04', email: 'erika@example.org' },
  702: { id: '702', firstName: 'Jonas', lastName: 'Jung', dateOfBirth: '2010-05-04', email: 'j@example.org' },
  703: { id: '703', firstName: 'Olaf', lastName: 'Ohnemail', dateOfBirth: '1970-01-02', email: '' },
  704: { id: '704', firstName: 'Stefan', lastName: 'Stop', dateOfBirth: '1970-01-02', email: 's@example.org' },
  705: { id: '705', firstName: 'Mia', lastName: 'Mailab', dateOfBirth: '1970-01-02', email: 'm@example.org' },
  706: { id: '706', firstName: 'Nora', lastName: 'Neu', dateOfBirth: '1990-03-03', email: 'n@example.org' },
  707: { id: '707', firstName: 'Kim', lastName: 'Ohnedatum', dateOfBirth: '', email: 'k@example.org' },
  708: { id: '708', firstName: 'Rita', lastName: 'Rest', dateOfBirth: '1965-06-06', email: 'r@example.org' },
};
const BUCH = {}; const OTP = new Map(); let CODES = [], codeGeht = true;
const hash = (c) => crypto.createHash('sha256').update(String(c)).digest('hex');
GU.D.M = () => ({ getMember: async (id) => LEUTE[id] || null, hashCode: hash, otpGet: async (c) => OTP.get(c) || null, otpDel: async (c) => { OTP.delete(c); },
  ml: async (_m, p) => { const b = p.split('/').pop(); return BUCH[b] === undefined ? { status: 200, json: { bookingStatus: 'BOOKED' } } : BUCH[b]; } });
GU.D.code = () => ({ sendLoginCode: async (m, _h, o) => { CODES.push({ id: m.id, o }); if (!codeGeht) return { channel: null }; const ch = crypto.randomBytes(8).toString('hex'); const c = String(100000 + CODES.length); OTP.set(ch, { id: m.id, codeHash: hash(c), exp: jetzt + 600000 }); CODES[CODES.length - 1].c = c; return { challenge: ch, channel: 'email' }; } });
GU.D.stop = async (cid) => (cid === '704' ? true : cid === '799' ? null : false);
GU.D.mailAb = async (e) => (e === 'm@example.org');
// Nachbau des MyWellness-Dienstes: Einträge je Mitglied, „nurEigene“ schützt fremde Vermerke
const MW = {}; let mwAus = false; const RUFE = [];
GU.D.fetch = async (_u, o) => {
  const b = JSON.parse(o.body); RUFE.push(b); const j = (x) => ({ status: 200, json: async () => x });
  if (mwAus) return j({ ok: false, error: 'mw_login' });
  const p = MW[b.ml] || (MW[b.ml] = { e: {}, a: {} });
  if (b.aktion === 'lesen') return j({ ok: true, eintraege: Object.keys(p.e).map((k) => ({ art: k.split(':')[0], stelle: k.split(':')[1], name: 'Stelle', vermerk: p.e[k] })), anamnese: b.umfang === 'anamnese' ? p.a : undefined });
  const k = b.art + ':' + b.stelle;
  if (b.nurEigene && p.e[k] && !GU.EIGEN.test(p.e[k])) return j({ ok: false, error: 'fremd' });
  if (b.aktion === 'setzen') p.e[k] = b.vermerk; else delete p.e[k];
  return j({ ok: true });
};
const JA = GU.EINW_VERSION;
let nr = 9000;
async function neuerLink(cid, start, anlass) { const bid = String(++nr); const r = await GU.link({ bid, cid, start: start || jetzt + 3 * TAG, anlass: anlass || 'buchung' }); return Object.assign({ bid }, r); }
async function rein(code, cid) { const a = await GU.seite(code, { aktion: 'anmelden', geburt: LEUTE[cid].dateOfBirth.split('-').reverse().join('.') }); if (a.code) await GU.seite(code, { aktion: 'code', sitzung: a.sitzung, code: CODES[CODES.length - 1].c }); await GU._warte(cid); return a.sitzung; }

(async () => {
  const T = jetzt + 3 * TAG;
  // ── Schalter und Testmodus
  let r = await GU.link({ bid: '1', cid: '701', start: T, anlass: 'buchung' });
  ok('1 ohne Schalter: keine Frage', r.ok && !r.fragen && r.grund === 'aus');
  process.env.GU_SEITE = '1';
  r = await GU.link({ bid: '1', cid: '701', start: T, anlass: 'buchung' });
  ok('2 Schalter an, aber niemand freigegeben: keine Frage', !r.fragen && r.grund === 'nicht_freigegeben');
  process.env.GU_NUR = '701';
  ok('3 Testmodus: nur das genannte Mitglied', GU.erlaubt('701') && !GU.erlaubt('70') && !GU.erlaubt('702') && (await GU.link({ bid: '2', cid: '706', start: T, anlass: 'buchung' })).grund === 'nicht_freigegeben');

  // ── Link
  r = await GU.link({ bid: '1', cid: '701', start: T, anlass: 'buchung', trocken: true });
  ok('4 Probelauf speichert nichts', r.fragen && !R.S.has('gu:t:1'));
  const L1 = await GU.link({ bid: '1', cid: '701', start: T, anlass: 'buchung' });
  ok('5 Link: 48 Zeichen Zufall, ohne Name und Nummer', /^https:\/\/wa\.fit-inn-trier\.de\/g\/[a-f0-9]{48}$/.test(L1.url) && !/701|erika/i.test(L1.url));
  ok('6 Link gilt bis 2 Tage nach dem Termin', R.json('gu:l:' + L1.code).bis === T + 2 * TAG && Math.abs(TTL['gu:l:' + L1.code] - 5 * 86400) < 5, TTL['gu:l:' + L1.code]);
  const L1b = await GU.link({ bid: '1', cid: '701', start: T, anlass: 'buchung' }), L1c = await GU.link({ bid: '1', cid: '701', start: T, anlass: 'erinnerung' });
  ok('7 gleicher Termin = gleicher Link, höchstens zwei Anlässe', L1b.code === L1.code && L1c.code === L1.code && R.json('gu:t:1').gefragt.join() === 'buchung,erinnerung');
  ok('8 anderer Anlass oder kaputte Eingabe wird abgelehnt', !(await GU.link({ bid: '1', cid: '701', start: T, anlass: 'nochmal' })).ok && !(await GU.link({ bid: 'x', cid: '701', start: T, anlass: 'buchung' })).ok);
  ok('9 Termin vorbei: keine Frage', (await GU.link({ bid: '3', cid: '701', start: jetzt - 1, anlass: 'buchung' })).grund === 'vorbei');
  process.env.GU_ALLE = '1';
  ok('10 unter 18: keine Frage', (await neuerLink('702')).grund === 'unter18');
  ok('11 ohne Geburtsdatum: keine Frage', (await neuerLink('707')).grund === 'ohne_geburtsdatum');
  ok('12 STOP: keine Frage', (await neuerLink('704')).grund === 'abgemeldet');
  LEUTE['799'] = Object.assign({}, LEUTE['701'], { id: '799' });
  r = await neuerLink('799'); ok('13 STOP-Status unklar: später nochmal, nichts gemerkt', r.ok === false && r.grund === 'abmeldung_unklar' && !R.S.has('gu:t:' + r.bid));
  ok('14 E-Mail abgemeldet: per E-Mail nicht, per WhatsApp schon', (await GU.link({ bid: '41', cid: '705', start: T, anlass: 'buchung', kanal: 'mail' })).grund === 'abgemeldet' && (await GU.link({ bid: '42', cid: '705', start: T, anlass: 'buchung', kanal: 'wa' })).fragen === true);

  // ── Nichts geändert
  r = await GU.seite(L1.code, { aktion: 'start' });
  ok('15 Startseite: nur Vorname und Termin', r.ok && Object.keys(r).sort().join() === 'am,antwort,ok,termin,vorname' && r.vorname === 'Erika');
  ok('16 „Nichts geändert“ mit einem Tipp', (await GU.seite(L1.code, { aktion: 'nichts' })).ok && R.json('gu:t:1').antwort === 'keine');
  ok('17 danach keine Frage in der Erinnerung', (await GU.link({ bid: '1', cid: '701', start: T, anlass: 'erinnerung' })).grund === 'beantwortet');
  r = await neuerLink('701', T + 5 * TAG); ok('18 Antwort gilt 14 Tage auch für einen neuen Termin', r.grund === 'gilt_weiter' && R.json('gu:t:' + r.bid).antwort === 'keine');
  jetzt += 15 * TAG; r = await neuerLink('701', jetzt + 3 * TAG); ok('19 nach 14 Tagen wird wieder gefragt', r.fragen === true); jetzt -= 15 * TAG; R.S.delete('gu:p:701');

  // ── Link ungültig
  ok('20 unbekannter Link', (await GU.seite('a'.repeat(48), { aktion: 'start' })).grund === 'unbekannt' && (await GU.seite('kurz', { aktion: 'start' })).grund === 'unbekannt');
  const La = await neuerLink('706'); BUCH[La.bid] = { status: 200, json: { bookingStatus: 'CANCELED' } };
  ok('21 abgesagter Termin: Link ungültig', (await GU.seite(La.code, { aktion: 'start' })).grund === 'abgesagt');
  const Lb = await neuerLink('706'); jetzt += 6 * TAG; ok('22 nach Ablauf ungültig', (await GU.seite(Lb.code, { aktion: 'start' })).grund === 'abgelaufen'); jetzt -= 6 * TAG;

  // ── Anmeldung und Code-Pflicht
  process.env.GU_STAND = '1'; process.env.MW_BESCHWERDE_URL = 'http://mw/x'; process.env.MW_BESCHWERDE_TOKEN = 't';
  MW['701'] = { e: { 'gelenk:KneeLeft': 'Trainer: GEHEIMVERMERK vom Arzt', 'gelenk:ShoulderRight': 'Laut Mitglied vor Trainingsplanung (Online, 01.10.2026): leicht. Keine ärztliche Angabe.' }, a: { gelenk: { hat: true, datum: 20260914 }, muskel: { hat: false, datum: 20260914 }, herz: { hat: false, datum: 20260914 }, medikamente: { hat: null, datum: null } } };
  const L = await neuerLink('701');
  ok('23 falsches Geburtsdatum', (await GU.seite(L.code, { aktion: 'anmelden', geburt: '01.01.1980' })).grund === 'geburtsdatum' && !CODES.length);
  const a = await GU.seite(L.code, { aktion: 'anmelden', geburt: '04.05.1980' }); const S = a.sitzung;
  ok('24 Code geht nur an die hinterlegte Adresse, Hinweis verdeckt', a.code && a.hinweis === 'e•••@example.org' && CODES.length === 1 && CODES[0].o.channel === 'email' && CODES[0].o.zweck === 'gesundheit');
  await GU._warte('701');
  ok('25 MyWellness wird schon während des Wartens gelesen', RUFE.length === 1 && RUFE[0].aktion === 'lesen' && RUFE[0].umfang === 'anamnese');
  r = await GU.seite(L.code, { aktion: 'stand', sitzung: S }); ok('26 ohne Code keine Anzeige', !r.ok && r.grund === 'code_noetig' && !r.stand);
  ok('27 ohne Code kein Speichern', (await GU.seite(L.code, { aktion: 'speichern', sitzung: S, einw: JA, daten: { herz: 'ja' } })).grund === 'code_noetig');
  ok('28 „ohne Code weiter“ geht nicht, solange der Code zugestellt wurde', (await GU.seite(L.code, { aktion: 'ohne_code', sitzung: S })).grund === 'code_noetig');
  ok('29 falscher Code', (await GU.seite(L.code, { aktion: 'code', sitzung: S, code: '000000' })).grund === 'code_falsch');
  ok('30 fremde Sitzung zählt nicht', (await GU.seite(L.code, { aktion: 'stand', sitzung: 'b'.repeat(64) })).grund === 'sitzung' && (await GU.seite(L1.code, { aktion: 'stand', sitzung: S })).grund === 'sitzung');
  ok('31 richtiger Code', (await GU.seite(L.code, { aktion: 'code', sitzung: S, code: CODES[0].c })).ok);
  r = await GU.seite(L.code, { aktion: 'stand', sitzung: S });
  const knie = r.stand && r.stand.stellen.find((x) => x.id === 'gelenk:KneeLeft'), schulter = r.stand && r.stand.stellen.find((x) => x.id === 'gelenk:ShoulderRight');
  ok('32 Stand mit Stelle, Datum, Ja/Nein', r.bereit && r.abrufbar && knie && knie.name === 'Knie links' && knie.datum === '14.09.2026' && r.stand.herz.hat === false && r.stand.medis.hat === null, r);
  ok('33 Vermerk des Trainers nur als „vorhanden“, nie der Wortlaut', knie && knie.vermerk === true && !JSON.stringify(r).includes('GEHEIMVERMERK') && schulter && schulter.eigen && !schulter.vermerk && schulter.staerke === 'leicht');

  // ── Einwilligung, Speichern, MyWellness
  process.env.GU_MW = '1';
  const daten = { stellen: [{ id: 'gelenk:KneeLeft', was: 'weg' }, { id: 'gelenk:ShoulderRight', was: 'geaendert', staerke: 'stark' }, { id: 'muskel:LowerBack', was: 'neu', staerke: 'mittel', notiz: 'FREITEXTPROBE' }, { id: 'gelenk:Erfunden', was: 'neu' }], herz: 'ja', medis: 'ja', medisText: 'MEDIPROBE', frei: 'SATZPROBE' };
  ok('34 ohne Einwilligung wird nichts gespeichert', (await GU.seite(L.code, { aktion: 'speichern', sitzung: S, daten })).grund === 'einwilligung' && (await GU.seite(L.code, { aktion: 'speichern', sitzung: S, einw: 'alt', daten })).grund === 'einwilligung' && !R.S.has('gu:d:701'));
  ok('35 leere Eingabe wird nicht gespeichert', (await GU.seite(L.code, { aktion: 'speichern', sitzung: S, einw: JA, daten: {} })).grund === 'leer');
  RUFE.length = 0; r = await GU.seite(L.code, { aktion: 'speichern', sitzung: S, einw: JA, daten }); await GU._warte('701');
  ok('36 gespeichert, mit Arzthinweis', r.ok && r.arzt === true && r.mw === true, r);
  ok('37 Einwilligung mit Fassung vermerkt', (await Priv.currentConsents('701')).gesundheits_update.granted === true);
  ok('38 verschlüsselt: kein Klartext im Speicher', !/FREITEXTPROBE|MEDIPROBE|SATZPROBE|Knie|Herz/.test(Array.from(R.S.entries()).filter(([k]) => k.startsWith('gu:')).map(([, v]) => v).join('\n')));
  ok('39 Frist: 14 Tage nach dem Termin', Math.abs(TTL['gu:d:701'] - 17 * 86400) < 5 && Math.abs(TTL['gu:mwe:701'] - 17 * 86400) < 5, TTL['gu:d:701']);
  ok('40 MyWellness: eigener Eintrag geändert, neuer gesetzt', GU.EIGEN.test(MW['701'].e['gelenk:ShoulderRight']) && /: stark/.test(MW['701'].e['gelenk:ShoulderRight']) && /: mittel/.test(MW['701'].e['muskel:LowerBack']));
  ok('41 Trainer-Eintrag bleibt unberührt', /GEHEIMVERMERK/.test(MW['701'].e['gelenk:KneeLeft']) && !RUFE.some((x) => x.stelle === 'KneeLeft'));
  ok('42 Herz, Medikamente und Freitext gehen nie an MyWellness', RUFE.every((x) => ['setzen', 'entfernen'].includes(x.aktion) && x.nurEigene === true) && !/FREITEXT|MEDI|SATZ|Herz/i.test(JSON.stringify(RUFE)));
  const tid = (NOTES.map((n) => (/id=([a-f0-9]{32})/.exec(n.text) || [])[1]).filter(Boolean)).pop(); const an = await GU.trainerAnsicht(tid);
  ok('43 Trainer sieht neu / geändert / nicht mehr', an && an.geaendert.some((x) => x.name === 'Schulter rechts') && an.weg.some((x) => x.name === 'Knie links' && x.mw === 'trainer') && an.neu.some((x) => x.name === 'Rücken unten' && x.mw === 'ok') && an.geaendert.concat(an.neu).some((x) => x.name === 'Herz-Kreislauf' && x.alt === 'nein' && x.neu === 'ja') && an.neu.some((x) => x.name === 'Medikamente'), an);
  ok('44 Posteingang ohne Gesundheitsangaben, mit Hinweis ans Team', ALERTS.length > 0 && !/FREITEXT|MEDI|SATZ|Knie|Schulter|Rücken|Herz/.test(JSON.stringify([NOTES, ALERTS, VORG])));
  ok('45 „Nichts geändert“ überschreibt echte Angaben nicht', (await GU.seite(L.code, { aktion: 'nichts' })).grund === 'schon');
  // Korrektur im selben Termin: Rücken doch nicht
  r = await GU.seite(L.code, { aktion: 'speichern', sitzung: S, einw: JA, daten: { stellen: [{ id: 'gelenk:ShoulderRight', was: 'geaendert', staerke: 'mittel' }] } }); await GU._warte('701');
  ok('46 Korrektur: nicht mehr Genanntes verschwindet, Trainer-Eintrag bleibt', r.ok && !MW['701'].e['muskel:LowerBack'] && /: mittel/.test(MW['701'].e['gelenk:ShoulderRight']) && !!MW['701'].e['gelenk:KneeLeft'], MW['701'].e);
  ok('47 zweites Öffnen zeigt die eigenen Angaben', (await GU.seite(L.code, { aktion: 'stand', sitzung: S })).eigene.stellen.length === 1);

  // ── Löschen
  r = await GU.seite(L.code, { aktion: 'loeschen', sitzung: S }); await GU._warte('701');
  ok('48 Löschen: Angaben, Trainer-Ansicht und eigene MyWellness-Einträge weg', r.ok && !R.S.has('gu:d:701') && !R.S.has('gu:mwe:701') && (await GU.trainerAnsicht(tid)) === null && !MW['701'].e['gelenk:ShoulderRight'], MW['701'].e);
  ok('49 Trainer-Eintrag überlebt das Löschen, Einwilligung widerrufen', !!MW['701'].e['gelenk:KneeLeft'] && (await Priv.currentConsents('701')).gesundheits_update.granted === false);
  ok('50 nach dem Löschen wird nicht noch einmal gefragt', (await GU.link({ bid: L.bid, cid: '701', start: T, anlass: 'erinnerung' })).grund === 'beantwortet');

  // ── MyWellness fällt aus
  mwAus = true; const Lf = await neuerLink('706'); const Sf = await rein(Lf.code, '706');
  r = await GU.seite(Lf.code, { aktion: 'stand', sitzung: Sf }); ok('51 MyWellness nicht erreichbar: Hinweis statt Stand', r.ok && r.bereit && r.abrufbar === false && r.stand === null);
  NOTES.length = 0; r = await GU.seite(Lf.code, { aktion: 'speichern', sitzung: Sf, einw: JA, daten: { stellen: [{ id: 'gelenk:HipLeft', was: 'neu', staerke: 'leicht' }] } }); await GU._warte('706');
  ok('52 neue Angaben gehen trotzdem, Trainer erfährt vom Ausfall', r.ok && r.arzt === false && NOTES.some((n) => /Nicht alles konnte in MyWellness/.test(n.text)) && R.S.has('gu:d:706'));
  mwAus = false;

  // ── kein Code möglich
  const Lo = await neuerLink('703'); const So = (await GU.seite(Lo.code, { aktion: 'anmelden', geburt: '02.01.1970' }));
  RUFE.length = 0; r = await GU.seite(Lo.code, { aktion: 'stand', sitzung: So.sitzung });
  ok('53 ohne E-Mail-Adresse: keine Anzeige, nichts gelesen', So.ok && So.code === false && r.grund === 'code_noetig' && !RUFE.length);
  r = await GU.seite(Lo.code, { aktion: 'speichern', sitzung: So.sitzung, einw: JA, daten: { herz: 'ja', stellen: [{ id: 'gelenk:HipLeft', was: 'neu' }] } }); await GU._warte('703');
  ok('54 Angaben ohne Code: als „nicht bestätigt“, nie nach MyWellness', r.ok && !RUFE.some((x) => x.aktion === 'setzen') && NOTES.some((n) => n.m === '703' && /nicht bestätigt/.test(n.text)));
  codeGeht = false; const Lc = await neuerLink('708'); r = await GU.seite(Lc.code, { aktion: 'anmelden', geburt: '06.06.1965' });
  ok('55 Code-Versand gestört: „ohne Code weiter“ wird möglich', r.codeFehler === true && (await GU.seite(Lc.code, { aktion: 'ohne_code', sitzung: r.sitzung })).ok); codeGeht = true; await GU._warte('708');

  // ── Bremsen
  const Lz = await neuerLink('708'); let g; for (let i = 0; i < 11; i++) g = await GU.seite(Lz.code, { aktion: 'anmelden', geburt: '01.01.1999' });
  ok('56 nach 10 Versuchen am Tag gesperrt', g.grund === 'gesperrt');

  // ── Unverändert durchgesehen
  MW['706'] = { e: {}, a: { gelenk: { hat: false }, muskel: { hat: false }, herz: { hat: false, datum: 20260101 }, medikamente: { hat: false, datum: 20260101 } } };
  ['gu:p:706', 'gu:d:706', 'gu:mwr:706'].forEach((k) => R.S.delete(k)); const Lu = await neuerLink('706'); const Su = await rein(Lu.code, '706');
  r = await GU.seite(Lu.code, { aktion: 'speichern', sitzung: Su, einw: JA, daten: { herz: 'nein', medis: 'nein' } });
  ok('57 alles wie hinterlegt: „keine Änderung“, nichts gespeichert', r.ok && r.unveraendert === true && !R.S.has('gu:d:706'));

  // ── Arzthinweis
  const W = (o) => GU.arzthinweis(GU.eingabeAus(o, null)).length > 0;
  ok('58 Arzthinweis bei Herz, Schwangerschaft, OP, frischer Verletzung, starken Beschwerden', W({ herz: 'ja' }) && W({ schwanger: 'ja' }) && W({ op: 'ja' }) && W({ stellen: [{ id: 'gelenk:KneeLeft', was: 'neu', frisch: true }] }) && W({ stellen: [{ id: 'gelenk:KneeLeft', was: 'neu', staerke: 'stark' }] }));
  ok('59 kein Arzthinweis bei Leichtem oder „nicht mehr“', !W({ herz: 'nein', medis: 'ja', stellen: [{ id: 'gelenk:KneeLeft', was: 'neu', staerke: 'leicht' }] }) && !W({ stellen: [{ id: 'gelenk:KneeLeft', was: 'weg', staerke: 'stark' }] }));
  ok('60 Datum aus MyWellness in beiden Schreibweisen', GU.mwDatum(20260914) === '14.09.2026' && GU.mwDatum(1789344000) === '14.09.2026' && GU.mwDatum(0) === '' && GU.mwDatum(20261399) === '');

  // ── Schnittstellen
  const Intern = require(path.join(ROOT, 'api/gesundheits-update-intern.js')), Seite = require(path.join(ROOT, 'api/gesundheits-update.js'));
  const ruf = (h, req, raw) => new Promise((ok2) => { const k = {}; const res = { statusCode: 0, setHeader(a2, b) { k[a2.toLowerCase()] = b; }, end(t) { ok2({ code: this.statusCode, k, t: String(t || '') }); } }; h(req, res, raw); });
  const raw = JSON.stringify({ aktion: 'link', bid: '77', cid: '706', start: jetzt + 3 * TAG, anlass: 'buchung' }), zeit = String(Date.now());
  const sig = crypto.createHmac('sha256', 'kerngeheim').update(zeit + '.' + raw).digest('hex');
  ok('61 interner Abruf nur mit gültiger Unterschrift', (await ruf(Intern, { method: 'POST', headers: { 'x-lena-zeit': zeit, 'x-lena-signatur': sig } }, raw)).code === 200 && (await ruf(Intern, { method: 'POST', headers: { 'x-lena-zeit': zeit, 'x-lena-signatur': 'f'.repeat(64) } }, raw)).code === 403 && (await ruf(Intern, { method: 'POST', headers: {} }, raw)).code === 403);
  const s1 = await ruf(Seite, { method: 'GET', url: '/g/' + L.code, headers: {} }), s2 = await ruf(Seite, { method: 'GET', url: '/g/' + 'c'.repeat(48), headers: {} });
  ok('62 Seite ist für jeden Code gleich und wird nicht zwischengespeichert', s1.code === 200 && s1.t === s2.t && /no-store/.test(s1.k['cache-control']) && s1.k['referrer-policy'] === 'no-referrer' && !/Erika|cid|701\b.{0,3}Beispiel/.test(s1.t));
  ok('63 kaputte Adresse und kaputter Inhalt', (await ruf(Seite, { method: 'GET', url: '/g/abc', headers: {} })).code === 404 && (await ruf(Seite, { method: 'POST', url: '/g/' + L.code, headers: {} }, '{')).code === 400);
  delete process.env.GU_SEITE;
  ok('64 Schalter aus: Seite und Link sofort weg', (await ruf(Seite, { method: 'GET', url: '/g/' + L.code, headers: {} })).code === 404 && (await GU.seite(L.code, { aktion: 'start' })).grund === 'aus');

  ok('65 Datenschutz-Auskunft/Löschung kennt die neuen Schlüssel', ['gu:d:', 'gu:p:', 'gu:mwr:', 'gu:mwe:'].every((p) => require('fs').readFileSync(path.join(ROOT, 'lib/privacy.js'), 'utf8').includes("'" + p + "'")));
  ok('66 Protokoll ohne Namen, Nummern und Angaben', LOGS.length > 5 && !/Erika|Beispiel|example\.org|70\d|Knie|Schulter|Herz|PROBE|GEHEIM/.test(LOGS.join('\n')), LOGS.filter((x) => /Erika|Beispiel|example\.org|70\d|Knie|Schulter|Herz|PROBE|GEHEIM/.test(x)));
  ok('67 kein KV-Schlüssel nennt Namen oder E-Mail', !R.keys().some((k) => /erika|example/i.test(k)));
  void KV; void H;
  origLog(pass ? '\nALLE OK' : '\nFEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { origLog('FAIL Absturz ' + (e && e.stack)); process.exit(1); });
