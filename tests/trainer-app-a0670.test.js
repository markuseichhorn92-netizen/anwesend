'use strict';
// A-0670 Trainer-App: Anmeldung (Einmal-Link), Geräte-Sitzung, Sperre, Idle-Sperre, Protokoll ohne Inhalte, Daten nur lesen mit Gesundheits-Schaltern,
// Limits, Push ohne Inhalt (VAPID), HTTP-Schnittstelle. Nur erfundene Daten, kein Netz, kein echter Speicher.
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http'); const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const storePath = require.resolve(path.join(ROOT, 'lib/store.js'));
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: { hasStore: false, redisPipeline: async () => [] } };
process.env.LENA_KERN_GEHEIMNIS = 'test-geheimnis-app';
const TL = require(path.join(ROOT, 'lib/trainerLink.js'));
const TA = require(path.join(ROOT, 'lib/trainerApp.js'));
const D = require(path.join(ROOT, 'lib/trainerAppDaten.js'));
const P = require(path.join(ROOT, 'lib/trainerAppPush.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const handler = require(path.join(ROOT, 'api/trainer-app.js'));
let pass = true;
const ok = (l, c) => { if (!c) pass = false; (c ? console.log : console.error)((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const LOGS = []; const echt = console.log; console.log = (...a) => { LOGS.push(a.join(' ')); };
const NR_P = '+49 151 1000001', NR_K = 'whatsapp:+4915110000999';
const tmp = path.join(os.tmpdir(), 'ta-test-' + process.pid + '.json');
const schreibeListe = (l) => { fs.writeFileSync(tmp, JSON.stringify({ trainer: l })); TL.listeNeuLaden(); };
schreibeListe([{ name: 'Peter', hash: TL.hashNr(TL.kanon(NR_P)) }]); process.env.TRAINER_DATEI = tmp; TL.listeNeuLaden();
const JETZT = Date.now() - 40 * 86400000;   // weit in der Vergangenheit: alle Sperren liegen vor der echten Uhrzeit des HTTP-Teils
const PT = JETZT + 20 * 86400000;
const gesendet = []; const senden = async (to, t) => { gesendet.push({ to, t }); };
const cookieAus = (sc) => { const m = /ta_s=([a-f0-9]{48})/.exec(String(sc || '')); return m ? 'ta_s=' + m[1] : null; };
const tokenAus = (t) => { const m = /\/app\/a\/([a-f0-9]{48})/.exec(t); return m && m[1]; };

(async () => {
  // ── Schalter AUS ──
  process.env.WA_TRAINER_APP = '';
  let r = await TA.turn({ from: NR_P, text: 'App' }, { senden, jetzt: JETZT });
  ok('Schalter AUS: kein Link, nichts gesendet', !r.handled && !gesendet.length);
  ok('Schalter AUS: Sitzung nie gültig', (await TA.sitzung('ta_s=' + 'a'.repeat(48), JETZT)).grund === 'aus');
  process.env.WA_TRAINER_APP = '1';

  // ── WhatsApp „App“ → Link nur für Trainer ──
  r = await TA.turn({ from: NR_K, text: 'App' }, { senden, jetzt: JETZT }); ok('Kunde: nie ein Link', !r.handled && !gesendet.length);
  r = await TA.turn({ from: '+4915199999999', text: 'App' }, { senden, jetzt: JETZT }); ok('Unbekannter: nie ein Link', !r.handled && !gesendet.length);
  r = await TA.turn({ from: NR_P, text: 'Wie ist das Wetter' }, { senden, jetzt: JETZT }); ok('Trainer: anderer Text läuft wie bisher', !r.handled && !gesendet.length);
  r = await TA.turn({ from: NR_P, text: 'App', media: [1] }, { senden, jetzt: JETZT }); ok('Trainer: Anhang → nichts', !r.handled);
  r = await TA.turn({ from: NR_P, text: 'STOP' }, { senden, jetzt: JETZT }); ok('STOP bleibt unangetastet', !r.handled);
  r = await TA.turn({ from: NR_P, text: ' Lena, App ' }, { senden, jetzt: JETZT });
  ok('Trainer: „App“ → Link', r.handled && gesendet.length === 1 && /\/app\/a\/[a-f0-9]{48}/.test(gesendet[0].t));
  ok('Link-Text: 15 Minuten, nicht weiterleiten', /15 Minuten/.test(gesendet[0].t) && /nicht weiterleiten/i.test(gesendet[0].t));
  const tok = tokenAus(gesendet[0].t);

  // ── Einlösen ──
  ok('Falsche Form → ungültig', (await TA.loginEinloesen('abc', 'iPhone', JETZT)).grund === 'ungueltig');
  ok('Falsche Signatur → ungültig', (await TA.loginEinloesen('0'.repeat(48), 'iPhone', JETZT)).grund === 'ungueltig');
  ok('Abgelaufen (16 Min) → abgelaufen', (await TA.loginEinloesen(tok, 'iPhone', JETZT + 16 * 60000)).grund === 'abgelaufen');
  const e1 = await TA.loginEinloesen(tok, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17)', JETZT + 60000);
  ok('Einlösen klappt, Cookie gesetzt', e1.ok && /^[a-f0-9]{48}$/.test(e1.cookie));
  ok('Zweites Einlösen → benutzt', (await TA.loginEinloesen(tok, 'iPhone', JETZT + 61000)).grund === 'benutzt');
  const C1 = 'ta_s=' + e1.cookie;
  ok('Cookie-Attribute: HttpOnly Secure SameSite=Strict Path=/app', /HttpOnly/.test(TA.cookieSetzen(e1.cookie, 5)) && /Secure/.test(TA.cookieSetzen(e1.cookie, 5)) && /SameSite=Strict/.test(TA.cookieSetzen(e1.cookie, 5)) && /Path=\/app;/.test(TA.cookieSetzen(e1.cookie, 5)));

  // ── Sitzung ──
  let s = await TA.sitzung(C1, JETZT + 2 * 60000, { aktiv: true });
  ok('Sitzung gültig, Trainer erkannt', s.ok && s.trainer.name === 'Peter' && !s.gesperrt);
  ok('Manipulierter Cookie → keine Sitzung', !(await TA.sitzung('ta_s=' + e1.cookie.slice(0, 47) + (e1.cookie[47] === 'a' ? 'b' : 'a'), JETZT)).ok);
  s = await TA.sitzung(C1, JETZT + 2 * 60000 + 11 * 60000, { aktiv: true });
  ok('Nach 11 Min ohne Nutzung: gesperrt', s.ok && s.gesperrt === true);
  s = await TA.entsperren(C1, JETZT + 14 * 60000); ok('Entsperren hebt die Sperre auf', s.ok && s.gesperrt === false);
  s = await TA.sitzung(C1, JETZT + 15 * 60000, { aktiv: true }); ok('Danach wieder offen', s.ok && !s.gesperrt);
  s = await TA.sitzung(C1, JETZT + 31 * 86400000, {}); ok('Nach 31 Tagen ohne Nutzung: abgelaufen', !s.ok && s.grund === 'abgelaufen');

  // ── Sperre („Handy verloren“) ──
  await TA.turn({ from: NR_P, text: 'App' }, { senden, jetzt: JETZT + 3600000 }); const e2 = await TA.loginEinloesen(tokenAus(gesendet[1].t), 'Android', JETZT + 3600000 + 1000);
  const C2 = 'ta_s=' + e2.cookie;
  ok('Zweites Gerät angemeldet', e2.ok);
  const gl = await TA.geraete('Peter', e2.cookie.slice(0, 24), JETZT + 3600000 + 2000); ok('Geräteliste ohne Kennungen', gl.length >= 1 && gl.every((g) => !('id' in g)));
  await TA.sperren('Peter', JETZT + 7200000);
  ok('Sperre: Gerät 2 sofort ungültig', !(await TA.sitzung(C2, JETZT + 7200001)).ok);
  const e3 = await (async () => { await TA.turn({ from: NR_P, text: 'App' }, { senden, jetzt: JETZT + 7300000 }); return TA.loginEinloesen(tokenAus(gesendet[2].t), 'Mac', JETZT + 7300001); })();
  ok('Nach Sperre: neuer Link funktioniert wieder', e3.ok && (await TA.sitzung('ta_s=' + e3.cookie, JETZT + 7300002)).ok);
  // alter Link von vor der Sperre bleibt tot
  await TA.turn({ from: NR_P, text: 'App' }, { senden, jetzt: JETZT + 7000000 }); const alterLink = tokenAus(gesendet[3].t);
  await TA.sperren('*', JETZT + 7400000);
  ok('Sperre aller: bisherige Sitzung tot', !(await TA.sitzung('ta_s=' + e3.cookie, JETZT + 7400001)).ok);
  ok('Link von vor der Sperre bleibt tot', !(await TA.loginEinloesen(alterLink, 'iPhone', JETZT + 7400002)).ok);
  // Trainer aus der Liste entfernt → Sitzung tot
  await TA.turn({ from: NR_P, text: 'App' }, { senden, jetzt: JETZT + 8000000 }); const e4 = await TA.loginEinloesen(tokenAus(gesendet[4].t), 'iPhone', JETZT + 8000001);
  ok('Neu angemeldet nach Sperre aller', e4.ok);
  schreibeListe([]); ok('Trainer aus Liste entfernt → Sitzung tot', !(await TA.sitzung('ta_s=' + e4.cookie, JETZT + 8000002)).ok);
  schreibeListe([{ name: 'Peter', hash: TL.hashNr(TL.kanon(NR_P)) }]);
  // Link-Limit
  let zuOft = 0; for (let i = 0; i < 8; i++) { try { await TA.loginLinkAusstellen({ name: 'Peter', hash: TL.hashNr(TL.kanon(NR_P)) }, JETZT + 20 * 3600000); } catch (e) { if (e.code === 'zu_oft') zuOft++; } }
  ok('Zu viele Links je Stunde → gestoppt', zuOft >= 1);

  // ── Protokoll: keine Namen/Inhalte ──
  const roh = LOGS.filter((l) => /\[trainer-app\]/.test(l)).join('\n');
  ok('Protokoll vorhanden', /login/.test(roh) && /sperre/.test(roh));
  ok('Protokoll ohne Nummer und ohne Link-Code', !/1000001|\+49|whatsapp:/.test(roh) && !new RegExp(tok).test(roh));

  // ── Daten: Heute (alle Termine), Gesundheits-Schalter, nur lesen ──
  const tr = { name: 'Peter', hash: 'x' };
  const tag = '2026-12-24';
  const at = (h, m) => TL.studioMs(tag + 'T' + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':00');
  const TERMINE = [
    { bid: 'b1', cid: '101', titel: 'Probetraining', start: at(11, 30), end: at(12, 30), name: 'Max Muster', instructorIds: ['999'] },
    { bid: 'b2', cid: '102', titel: 'Trainingsplanung', start: at(9, 0), end: at(10, 0), name: 'Anna Klein', instructorIds: ['111'] },
    { bid: 'b3', cid: '103', titel: 'Yoga Kurs', start: at(10, 0), end: at(11, 0), name: 'Kurs', instructorIds: null },
    { bid: 'b4', cid: '104', titel: 'Check-up / InBody', start: at(16, 30), end: at(17, 30), name: 'Tom Test', instructorIds: [] },
    { bid: 'b5', cid: '105', titel: 'Probetraining', start: at(11, 0) + 86400000, end: at(12, 0) + 86400000, name: 'Morgen Mann' }];
  const deps = { termine: async () => TERMINE, tagesliste: async () => [], bogen: async (cid) => cid === '101' ? { at: JETZT, bogen: { einwilligung: 'ja', gesundheit: { keine: false, beschwerden: [{ name: 'Schulter', seite: 'r' }], herz: 'ja', beschreibung: 'GEHEIMTEXT' } } } : cid === '104' ? { at: JETZT, bogen: { einwilligung: 'ja', gesundheit: { keine: true, beschwerden: [] } } } : null };
  const RT = Date.UTC(2026, 11, 24, 7, 0);
  process.env.WA_TRAINER_GESUNDHEIT = '';
  let h = await D.heute(tr, RT, deps);
  ok('Heute: ALLE Termine des Tages (auch fremde), kein Kurs, nicht morgen', h.ok && h.termine.length === 3 && h.termine.map((t) => t.bid).join() === 'b2,b1,b4');
  ok('Heute: ohne Gesundheits-Schalter keine Ampel/Zähler', h.termine.every((t) => t.ampel === null) && h.zaehler === null && !h.hinweis);
  ok('Heute: nur Kurznamen', h.termine.some((t) => t.name === 'Max M.') && !JSON.stringify(h).includes('Muster'));
  process.env.WA_TRAINER_GESUNDHEIT = '1';
  h = await D.heute(tr, RT, deps);
  ok('Heute mit Schalter: Ampel rot/gruen/offen + Zähler', h.termine.find((t) => t.bid === 'b1').ampel === 'rot' && h.termine.find((t) => t.bid === 'b4').ampel === 'gruen' && h.termine.find((t) => t.bid === 'b2').ampel === 'offen' && h.zaehler.rot === 1 && h.zaehler.gruen === 1 && h.zaehler.offen === 1);
  ok('Heute: Lena-Hinweis zum roten Termin ohne Gesundheitsdetail', /11:30/.test(h.hinweis) && !/Schulter|Herz|GEHEIM/.test(JSON.stringify(h)));
  let m = await D.meldungen(tr, RT, deps);
  ok('Meldungen: rot, fehlt, ausgefüllt berechnet, rot zuerst', m.ok && m.meldungen[0].art === 'rot' && m.meldungen.some((x) => x.art === 'fehlt') && m.meldungen.some((x) => x.art === 'ok'));
  ok('Meldungen: kein „Link senden“ in V1', !/Link senden|Senden/.test(JSON.stringify(m)));
  m = await D.meldungen(tr, Date.UTC(2026, 11, 24, 16, 0), deps); ok('Meldungen: vergangene Termine fallen weg', m.meldungen.every((x) => x.start > Date.UTC(2026, 11, 24, 16, 0) - 3600000));

  // ── Suche + Kundenkarte ──
  const KUNDEN = [{ id: '101', name: 'Max Muster', nr: '2451', email: 'geheim@x.de', phone: '+49151999' }, { id: '102', name: 'Max Mustermann', nr: '2452', email: 'g2@x.de' }];
  const dk = Object.assign({ suche: async () => KUNDEN, A: { K: {}, ampel: () => ({ farbe: 'rot' }), kurzvermerk: () => '🔴 Schulter rechts', trainerZeilen: () => [['Ziele', 'Muskelaufbau']] },
    MD: { run: async (cid, name) => {
      if (name === 'vertrag_details') return { ok: true, vertrag: { tarif: 'Premium', beitrag: '29,90 €', gekuendigt: false, iban: 'DE00SECRET' }, beitragskonto: { ausgeglichen: false, offenerBetrag: '59,80 €', offenePosten: 2 } };
      if (name === 'mitglied_ueberblick') return { ok: true, besuche: { diesenMonat: 5 }, termine: { anzahlKommend: 0 } };
      if (name === 'fitnesstests') return { ok: true, ergebnisse: [], trainingsziel: { ziel: 'Kraft' } };
      return { ok: true }; } }, bogen: async () => ({ at: JETZT, bogen: { einwilligung: 'ja', gesundheit: { keine: false, beschwerden: [{ name: 'Schulter', seite: 'r' }], beschreibung: 'Impingement GEHEIMTEXT' } } }) }, {});
  let su = await D.suche(tr, 'Max', RT, dk);
  ok('Suche: Treffer als Kurzname mit Nr, ohne Kontaktdaten', su.ok && su.treffer.length === 2 && su.treffer[0].name === 'Max M.' && !/geheim|@|151999/.test(JSON.stringify(su)));
  ok('Suche: zu kurze Eingabe abgelehnt', (await D.suche(tr, 'a', RT, dk)).grund === 'eingabe');
  ok('Suche: Nummer erkannt', D.sucheEingabe('2451').nr === '2451' && D.sucheEingabe('anna klein').name.join(' ') === 'Anna Klein');
  let k = await D.kunde(tr, '101', RT, dk);
  ok('Kundenkarte: Vertrag, Beiträge (nur Betrag/Status), Gesundheit', k.ok && k.abschnitte.some((a) => a.id === 'vertrag') && /59,80/.test(JSON.stringify(k)) && k.abschnitte.some((a) => a.id === 'beschwerden') && k.ampel === 'rot');
  ok('Kundenkarte: keine IBAN, kein Freitext ohne DETAIL', !/DE00SECRET|IBAN|GEHEIMTEXT/.test(JSON.stringify(k)));
  process.env.WA_TRAINER_DETAIL = '1'; k = await D.kunde(tr, '101', RT, dk); ok('Mit DETAIL: Beschreibung sichtbar', /GEHEIMTEXT/.test(JSON.stringify(k))); process.env.WA_TRAINER_DETAIL = '';
  process.env.WA_TRAINER_GESUNDHEIT = '';
  k = await D.kunde(tr, '101', RT, dk); ok('Ohne Gesundheits-Schalter: keine Anamnese/Beschwerden/Ampel', k.ok && !k.abschnitte.some((a) => a.id === 'beschwerden') && !/Schulter|GEHEIM/.test(JSON.stringify(k)) && k.ampel === null);
  ok('Kundenkarte: ungültige Id abgelehnt', (await D.kunde(tr, '12a', RT, dk)).grund === 'eingabe' && (await D.kunde(tr, '../1', RT, dk)).grund === 'eingabe');
  // Limits wie A-0667: 12 verschiedene Kunden/Stunde
  let limit = null; for (let i = 0; i < 14; i++) { const x = await D.kunde({ name: 'Limit' }, String(500 + i), RT, dk); if (x.grund === 'limit') { limit = x; break; } }
  ok('Limit: mehr als 12 verschiedene Kunden/Stunde → gestoppt', !!limit);
  const roh2 = LOGS.filter((l) => /\[trainer-app\]/.test(l)).join('\n');
  ok('Protokoll Daten: Kunde-ID + Thema, nie Name/Suchbegriff/Inhalt', /"cid":"101"/.test(roh2) && !/Muster|Max|GEHEIM|Premium|59,80/.test(roh2));

  // ── Push: ohne Inhalt, VAPID, Allowlist ──
  const kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }); const jw = kp.privateKey.export({ format: 'jwk' });
  const pubRaw = Buffer.concat([Buffer.from([4]), Buffer.from(jw.x, 'base64url'), Buffer.from(jw.y, 'base64url')]);
  process.env.TRAINER_APP_VAPID_PUB = pubRaw.toString('base64url'); process.env.TRAINER_APP_VAPID_PRIV = jw.d;
  process.env.WA_TRAINER_APP_PUSH = '';
  ok('Push Standard AUS', !P.status().verfuegbar && (await P.api('push-schluessel', {}, { id: 'x', trainer: tr })).status === 404);
  process.env.WA_TRAINER_APP_PUSH = '1';
  ok('Push an: verfügbar, nur öffentlicher Schlüssel', P.status().verfuegbar && (await P.api('push-schluessel', {}, { id: 'x', trainer: tr })).key === process.env.TRAINER_APP_VAPID_PUB);
  ok('Endpunkt-Allowlist', P.endpunktOk('https://fcm.googleapis.com/fcm/send/abc') && P.endpunktOk('https://web.push.apple.com/xyz') && P.endpunktOk('https://updates.push.services.mozilla.com/wpush/v2/q') && P.endpunktOk('https://x.notify.windows.com/w') && !P.endpunktOk('http://fcm.googleapis.com/x') && !P.endpunktOk('https://evil.example/x') && !P.endpunktOk('https://fcm.googleapis.com.evil.de/x') && !P.endpunktOk('https://user@fcm.googleapis.com/x'));
  schreibeListe([{ name: 'Peter', hash: TL.hashNr(TL.kanon(NR_P)) }]);
  await TA.turn({ from: NR_P, text: 'App' }, { senden, jetzt: PT }); const pe = await TA.loginEinloesen(tokenAus(gesendet[gesendet.length - 1].t), 'Mozilla/5.0 (iPhone)', PT + 1000);
  const ps = await TA.sitzung('ta_s=' + pe.cookie, PT + 2000);
  ok('Push-Abo mit fremdem Endpunkt abgelehnt', (await P.api('push-an', { sub: { endpoint: 'https://evil.example/x' } }, ps)).ok === false);
  ok('Push-Abo speichern', (await P.api('push-an', { sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } }, ps)).ok === true);
  const calls = [];
  const fakeFetch = async (u, o) => { calls.push({ u, o }); return { status: 201 }; };
  let n = await P.sendenAn('Peter', PT + 3000, { fetch: fakeFetch });
  ok('Push gesendet OHNE Nutzlast (kein Body, Länge 0)', n === 1 && calls.length === 1 && calls[0].o.body === undefined && calls[0].o.headers['Content-Length'] === '0');
  const auth = calls[0].o.headers.Authorization, mt = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(auth);
  const pubKey = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jw.x, y: jw.y }, format: 'jwk' });
  ok('VAPID-Signatur gültig, aud = Ursprung des Push-Dienstes', !!mt && crypto.verify('sha256', Buffer.from(mt[1] + '.' + mt[2]), { key: pubKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(mt[3], 'base64url')) && JSON.parse(Buffer.from(mt[2], 'base64url')).aud === 'https://fcm.googleapis.com');
  ok('Private Schlüssel nirgends im Aufruf/Protokoll', !JSON.stringify(calls).includes(jw.d) && !LOGS.join('\n').includes(jw.d));
  const gone = async () => ({ status: 410 }); await P.sendenAn('Peter', PT + 4000, { fetch: gone });
  ok('410 → Abo gelöscht (nächster Versand 0)', (await P.sendenAn('Peter', PT + 5000, { fetch: fakeFetch })) === 0);
  await P.api('push-an', { sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } }, ps);
  await TA.sperren('Peter', PT + 6000);
  ok('Nach Sperre kein Push mehr an das Gerät', (await P.sendenAn('Peter', PT + 7000, { fetch: fakeFetch })) === 0);
  await P.api('push-an', { sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } }, ps);
  await TA.abmelden(ps.id, 'Peter'); ok('Abmelden löscht das Abo', !(await KV.get('ta:p:' + ps.id)));
  // Scan: nur bei ROT, einmal je Termin
  process.env.WA_TRAINER_GESUNDHEIT = '1';
  const spaeter = PT + 60000; await TA.turn({ from: NR_P, text: 'App' }, { senden, jetzt: spaeter }); const pe2 = await TA.loginEinloesen(tokenAus(gesendet[gesendet.length - 1].t), 'Android', spaeter + 1000);
  const ps2 = await TA.sitzung('ta_s=' + pe2.cookie, spaeter + 2000); await P.api('push-an', { sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/def' } }, ps2, spaeter);
  const heutiger = Date.UTC(2026, 11, 24, 7, 0); const sc1 = await P.scan(heutiger, Object.assign({}, deps, { fetch: fakeFetch }));
  const sc2 = await P.scan(heutiger, Object.assign({}, deps, { fetch: fakeFetch }));
  ok('Scan: rote Meldung → genau eine Mitteilung, danach nichts mehr', sc1.neu === 1 && sc2.neu === 0);
  const ohneRot = Object.assign({}, deps, { bogen: async () => null, fetch: fakeFetch, termine: async () => TERMINE.map((t) => Object.assign({}, t, { bid: 'n' + t.bid })) });
  ok('Scan: ohne rote Fragebögen keine Mitteilung', (await P.scan(heutiger, ohneRot)).neu === 0);

  // ── HTTP ──
  schreibeListe([{ name: 'Peter', hash: TL.hashNr(TL.kanon(NR_P)) }]);
  const srv = http.createServer((q, s2) => handler(q, s2)); await new Promise((res) => srv.listen(0, '127.0.0.1', res)); const port = srv.address().port;
  const req = (method, p, o) => new Promise((res) => { const q = http.request({ host: '127.0.0.1', port, method, path: p, headers: Object.assign({}, (o && o.h) || {}, o && o.body ? { 'Content-Type': 'application/json' } : {}) }, (a) => { let d = []; a.on('data', (c) => d.push(c)); a.on('end', () => { const body = Buffer.concat(d); let j = null; try { j = JSON.parse(body.toString()); } catch (e) {} res({ s: a.statusCode, h: a.headers, body, j }); }); }); if (o && o.body) q.write(o.body); q.end(); });
  const XT = { 'X-TA': '1' };
  const r1 = await req('GET', '/app/'); ok('HTTP: /app/ liefert die Hülle ohne Daten, no-store + CSP script-src self', r1.s === 200 && /no-store/.test(r1.h['cache-control']) && /script-src 'self'/.test(r1.h['content-security-policy']) && !/style=|<script>/.test(r1.body.toString()) && /noindex/.test(r1.h['x-robots-tag']));
  ok('HTTP: Hülle enthält keinen Kunden/Daten', !/Muster|Klein|Premium/.test(r1.body.toString()));
  const rj = await req('GET', '/app/app.js'); ok('HTTP: app.js ohne eval/innerHTML/inline-style', rj.s === 200 && !/eval\(|innerHTML|document\.write|\.cssText|setAttribute\('style/.test(rj.body.toString()));
  const rsw = await req('GET', '/app/sw.js'); ok('HTTP: Service Worker nur Hülle (kein /app/api, kein /app/a/ im Cache)', rsw.s === 200 && rsw.h['service-worker-allowed'] === '/app/' && !/'\/app\/api|'\/app\/a\//.test(rsw.body.toString().split('DATEIEN =')[1].split(';')[0]));
  ok('HTTP: Service Worker zeigt festen Text', /Neue Meldung von Lena/.test(rsw.body.toString()) && !/event\.data|e\.data/.test(rsw.body.toString()));
  ok('HTTP: Manifest + Icons', (await req('GET', '/app/manifest.webmanifest')).s === 200 && (await req('GET', '/app/icon-192.png')).body.slice(1, 4).toString() === 'PNG' && (await req('GET', '/app/icon-512.png')).s === 200);
  ok('HTTP: unbekannte Datei 404, Pfad-Tricks 404', (await req('GET', '/app/xyz.txt')).s === 404 && (await req('GET', '/app/../server.js')).s === 404 && (await req('GET', '/app/%2e%2e/x')).s === 404);
  const l1 = await TA.loginLinkAusstellen({ name: 'Peter', hash: TL.hashNr(TL.kanon(NR_P)) }, Date.now() + 40 * 3600000); const code = tokenAus(l1.url);
  const g1 = await req('GET', '/app/a/' + code); ok('HTTP: Link GET zeigt nur Seite (WhatsApp-Vorschau verbraucht nichts)', g1.s === 200);
  const g2 = await req('GET', '/app/a/' + code); ok('HTTP: Link GET beliebig oft', g2.s === 200);
  ok('HTTP: POST ohne X-TA abgelehnt', (await req('POST', '/app/a/' + code, { body: '{}' })).s === 403);
  const lg = await req('POST', '/app/a/' + code, { h: XT, body: '{}' }); const ck = cookieAus(lg.h['set-cookie']);
  ok('HTTP: Anmelden → Cookie HttpOnly', lg.s === 200 && !!ck && /HttpOnly/.test(String(lg.h['set-cookie'])));
  ok('HTTP: zweites Anmelden mit demselben Link scheitert', (await req('POST', '/app/a/' + code, { h: XT, body: '{}' })).s === 403);
  ok('HTTP: api ohne Cookie 401', (await req('POST', '/app/api/heute', { h: XT, body: '{}' })).s === 401);
  ok('HTTP: api ohne X-TA 403', (await req('POST', '/app/api/ich', { h: { Cookie: ck }, body: '{}' })).s === 403);
  ok('HTTP: api GET 405, unbekannt 404', (await req('GET', '/app/api/heute')).s === 405 && (await req('POST', '/app/api/zzz', { h: Object.assign({ Cookie: ck }, XT), body: '{}' })).s === 404);
  const ich = await req('POST', '/app/api/ich', { h: Object.assign({ Cookie: ck }, XT), body: '{}' }); ok('HTTP: ich', ich.s === 200 && ich.j.trainer === 'Peter' && ich.j.gesperrt === false && ich.j.demo === false);
  ok('HTTP: Daten-Antwort no-store', /no-store/.test(ich.h['cache-control']));
  ok('HTTP: kaputtes JSON 400', (await req('POST', '/app/api/ich', { h: Object.assign({ Cookie: ck }, XT), body: '{kaputt' })).s === 400);
  const ab = await req('POST', '/app/api/abmelden', { h: Object.assign({ Cookie: ck }, XT), body: '{}' }); ok('HTTP: Abmelden → danach 401', ab.s === 200 && (await req('POST', '/app/api/ich', { h: Object.assign({ Cookie: ck }, XT), body: '{}' })).s === 401);
  await new Promise((res) => srv.close(res));
  process.env.WA_TRAINER_APP = ''; const srv2 = http.createServer((q, s2) => handler(q, s2)); await new Promise((res) => srv2.listen(0, '127.0.0.1', res));
  const aus = await new Promise((res) => http.get({ host: '127.0.0.1', port: srv2.address().port, path: '/app/' }, (a) => { a.resume(); res(a.statusCode); })); ok('HTTP: Schalter AUS → 404', aus === 404); await new Promise((res) => srv2.close(res));
  process.env.WA_TRAINER_APP = '1';

  // ── Demo (Vorschau) ──
  process.env.TRAINER_APP_DEMO = '1'; process.env.WA_TRAINER_APP = '';
  ok('Demo: nur ohne echten Speicher aktiv', TA.demo() === true && TA.an() === true);
  const dd = await TA.demoAnmelden('Mozilla/5.0 (iPhone)'); ok('Demo: Anmeldung ohne Link', dd.ok);
  const dh = await D.heute(tr, RT, {}); ok('Demo: erfundene Daten, 5 Termine', dh.ok && dh.termine.length === 5 && dh.termine.some((t) => t.name === 'Mia P.' && t.ampel === 'rot'));
  ok('Demo: Kundenkarte erfunden', (await D.kunde(tr, '90003', RT, {})).abschnitte.length === 7);
  process.env.TRAINER_APP_DEMO = ''; process.env.WA_TRAINER_APP = '1';

  try { fs.unlinkSync(tmp); } catch (e) {}
  console.log = echt; console.log(pass ? 'ALLE OK' : 'FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.log = echt; console.error('Absturz', e); process.exit(1); });
