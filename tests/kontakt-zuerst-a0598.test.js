'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0598 „Kontakt zuerst“: Kontakt aus Schritt 1 speichern, Einwilligung mit Wortlaut, Stand gebucht/u18, Zähler.
const path = require('path'); const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.WA_OPTIN_SECRET = 'geheim-geheim-geheim-1234';
const R = require('./_memredis').create(); { const p = path.join(ROOT, 'lib/store.js'); require.cache[p] = { id: p, filename: p, loaded: true, exports: R.store }; }
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const KZ = require(path.join(ROOT, 'lib/kontaktZuerst.js'));
const H = require(path.join(ROOT, 'api/wa-optin.js'));
const G = { 'x-optin-secret': process.env.WA_OPTIN_SECRET };
async function call(kontakt, headers) { const res = { setHeader() {}, end(x) { this.body = x; } }; await H({ method: 'POST', headers: headers || G, body: { kontakt } }, res); return { code: res.statusCode, json: JSON.parse(res.body) }; }
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const heute = new Date().toISOString().slice(0, 10); const z = async (n) => Number(await KV.get('kz:z:' + heute + ':' + n)) || 0;
const P = '4915123450101';

(async () => {
  const wa = { id: id(1), vorname: ' Anna ', kanal: 'whatsapp', wert: '0151 23450101', ja: true, nf: true, src: 'konfigurator' };
  assert.strictEqual((await call(wa, {})).code, 401, 'ohne Geheimnis nichts');
  for (const [b, e] of [[{ id: 'x' }, 'bad_id'], [{ vorname: 'A' }, 'bad_name'], [{ vorname: 'http://x.de' }, 'bad_name'], [{ kanal: 'sms' }, 'bad_kanal'], [{ wert: '0651 308524' }, 'bad_phone'], [{ kanal: 'email', wert: 'a@b' }, 'bad_email']]) {
    const r = await call(Object.assign({}, wa, b)); assert.ok(r.code === 400 && r.json.error === e, e);
  }
  assert.strictEqual(await z('kontakt'), 0, 'Fehlversuche speichern nichts');

  let r = await call(wa); assert.deepStrictEqual(r, { code: 200, json: { ok: true } }, 'Antwort ohne Daten');
  let l = await KV.getJSON('kz:l:' + id(1));
  assert.ok(l.vorname === 'Anna' && l.phone === P && !l.email && l.ja === true && l.nf === true && l.nftext === KZ.NACHFASS.whatsapp && l.v === KZ.VERSION && l.stand === 'offen' && l.text === KZ.TEXTE.whatsapp && l.h === Consent.textHash(l.text) && l.gruppe === 'b' && l.at > 0 && l.src === 'konfigurator');
  assert.ok(!l.ph.includes('4915'));
  const con = await KV.getJSON('jr:con:' + P); assert.ok(con.service.g && con.service.text === KZ.TEXTE.whatsapp && con.service.src === 'kontakt_zuerst', 'Nachweis im Wortlaut'); assert.ok(!con.marketing && !con.nachfassen, 'keine Werbung');
  // nochmal Weiter: kein zweiter Kontakt, kein zweiter Listeneintrag
  await call(wa); assert.strictEqual(await z('kontakt'), 1); assert.strictEqual((await R.store.redisPipeline([['LRANGE', 'kz:tag:' + heute, '0', '-1']]))[0].length, 1);
  // A-0604: ohne Pflicht-Haken wird nichts angenommen, der gespeicherte Stand bleibt wie er war (Widerruf geht nur per STOPP bzw. Abmeldelink)
  for (const bad of [false, undefined, 'true', 1, null]) { r = await call(Object.assign({}, wa, { ja: bad })); assert.strictEqual(r.code, 400, 'ja=' + String(bad)); }
  l = await KV.getJSON('kz:l:' + id(1)); assert.ok(l.ja === true && l.text === KZ.TEXTE.whatsapp); assert.strictEqual((await Consent.get(P)).service, true);
  // Nachfass-Haken ist unabhängig: aus = Pflicht-Haken gespeichert, aber keine Erinnerung nach Abbruch erlaubt
  const NF = '4915123450104'; await call({ id: id(7), vorname: 'Gero', kanal: 'whatsapp', wert: NF, ja: true, nf: false }); l = await KV.getJSON('kz:l:' + id(7)); assert.ok(l.ja === true && l.nf === false && !l.nftext && !l.nfh); assert.strictEqual((await Consent.get(NF)).service, true); assert.strictEqual(await z('kontakt_nf'), 1, 'nur der erste Kontakt hatte den Nachfass-Haken');
  // gab es das Ja schon vorher, bleibt es unangetastet
  const Q = '4915123450102'; await Consent.grant(Q, ['service'], { src: 'frueher' });
  await call({ id: id(2), vorname: 'Ben', kanal: 'whatsapp', wert: Q, ja: true }); await call({ id: id(2), vorname: 'Ben', kanal: 'whatsapp', wert: Q, ja: true });
  assert.ok((await Consent.get(Q)).service && (await KV.getJSON('jr:con:' + Q)).service.src === 'frueher');
  // STOPP bleibt trotz Haken
  const S = '4915123450103'; await Consent.suppress(S); r = await call({ id: id(3), vorname: 'Cem', kanal: 'whatsapp', wert: S, ja: true }); assert.strictEqual(r.code, 200);
  const sc = await Consent.get(S); assert.ok(sc.suppressed && !sc.service, 'Haken hebt STOPP nicht auf');
  // E-Mail: ohne Haken wird nichts gespeichert, mit Haken kein WhatsApp-Ja und kein Nachfassen
  r = await call({ id: id(4), vorname: 'Dana', kanal: 'email', wert: 'Dana@Example.com', ja: false }); assert.strictEqual(r.code, 400); assert.strictEqual(await KV.getJSON('kz:l:' + id(4)), null, 'ohne Haken nichts gespeichert');
  await call({ id: id(4), vorname: 'Dana', kanal: 'email', wert: 'Dana@Example.com', ja: true }); l = await KV.getJSON('kz:l:' + id(4)); assert.ok(l.email === 'dana@example.com' && !l.phone && l.ja === true && l.text === KZ.TEXTE.email && l.nf === true && l.nftext === KZ.TEXTE.email);
  // gebucht / u18
  await call({ id: id(4), stand: 'gebucht' }); await call({ id: id(4), stand: 'gebucht' }); assert.strictEqual((await KV.getJSON('kz:l:' + id(4))).stand, 'gebucht'); assert.strictEqual(await z('gebucht'), 1, 'nur einmal gezählt');
  await call({ id: id(4), vorname: 'Dana', kanal: 'email', wert: 'neu@example.com', ja: true }); assert.strictEqual((await KV.getJSON('kz:l:' + id(4))).email, 'dana@example.com', 'nach der Buchung unveränderlich');
  await call({ id: id(1), stand: 'u18' }); assert.strictEqual((await KV.getJSON('kz:l:' + id(1))).stand, 'u18');
  // nach der Erinnerung: Kontakt fest, Buchung zählt als Erfolg der Erinnerung
  await call({ id: id(5), vorname: 'Eva', kanal: 'email', wert: 'eva@example.com', ja: true }); await KV.set('kz:e:' + id(5), { at: 1, kanal: 'email' });
  await call({ id: id(5), vorname: 'Eva', kanal: 'email', wert: 'x@example.com', ja: true }); assert.strictEqual((await KV.getJSON('kz:l:' + id(5))).email, 'eva@example.com');
  await call({ id: id(5), stand: 'gebucht' }); assert.strictEqual(await z('erinnert_gebucht'), 1);
  r = await call({ id: id(99), stand: 'gebucht' }); assert.strictEqual(r.code, 200, 'unbekannte Kennung verrät nichts'); r = await call({ id: id(5), stand: 'offen' }); assert.strictEqual(r.code, 400);
  assert.strictEqual(await KV.getJSON('kz:l:' + id(99)), null);
  // Speicher kaputt = ehrlicher Fehler
  const set = KV.set; KV.set = async () => null; r = await call({ id: id(6), vorname: 'Finn', kanal: 'email', wert: 'f@example.com', ja: true }); assert.strictEqual(r.code, 500); KV.set = set;
  // A-0601/A-0602: Wortlaut ohne „Lena“ und ohne „die KI“; A-0613: EIN Haken deckt WhatsApp UND E-Mail ab (beide Kanäle gleicher Text)
  for (const k of ['whatsapp', 'email']) assert.ok(KZ.TEXTE[k].startsWith('Fit-Inn Trier darf mir zu meinem Probetraining per WhatsApp und E-Mail schreiben:') && !/Lena|KI\b/.test(KZ.TEXTE[k]));
  assert.strictEqual(KZ.TEXTE.whatsapp, KZ.TEXTE.email); assert.strictEqual(KZ.NACHFASS.whatsapp, KZ.NACHFASS.email); assert.strictEqual(KZ.VERSION, '2026-12-23.3');
  // A-0601: Das Startwort von der Bestätigungsseite (Website src/lib/kontaktTest.ts, VORAB_WA) öffnet die Vorab-Fragen, auch ohne vorherige Meldung der Buchung
  process.env.WA_PT_VORAB = '1'; const PV = require(path.join(ROOT, 'lib/waPtVorab.js')); const pv = await PV.turn({ phone: '4915123450199', text: 'Vorab-Fragen', payload: '', memberId: null, vorgangId: null });
  assert.ok(pv.handled && /Ziel|erreichen/i.test(pv.reply.body) && pv.reply.options.length > 2, 'Vorab-Fragen beginnen mit den Zielen'); delete process.env.WA_PT_VORAB;
  // A-0604: Pflicht-Haken nennt nur Bestätigung und Terminerinnerung (kommt ohne Nachfassen aus), das Nachfassen steht allein im freiwilligen Haken
  for (const t of Object.values(KZ.TEXTE)) assert.ok(/^Fit-Inn Trier darf mir/.test(t) && /WhatsApp und E-Mail/.test(t) && /Bestätigung, Terminerinnerung und, falls ich nicht abschließe, höchstens eine Nachfrage/.test(t) && /Widerrufen geht jederzeit/.test(t) && /STOPP/.test(t) && /Abmeldelink/.test(t) && !/freiwillig|Antwort/.test(t) && !/Lena|KI\b/.test(t));
  assert.strictEqual(KZ.NACHFASS.whatsapp, KZ.TEXTE.whatsapp, 'A-0613 v2: der Nachweis zum Nachfassen ist derselbe Wortlaut wie der eine Haken');
  { const E = '4915123450177'; await call({ id: id(8), vorname: 'Ela', kanal: 'whatsapp', wert: E, ja: true }); const q = await KV.getJSON('kz:l:' + id(8)); assert.ok(q.ja === true && q.nf === true && q.nftext === KZ.TEXTE.whatsapp && q.nfh === Consent.textHash(KZ.TEXTE.whatsapp) && q.v === '2026-12-23.3', 'ein Haken setzt auch das Nachfass-Merkmal'); }
  console.log('kontakt-zuerst-a0598 ok');
})().catch((e) => { console.error(e); process.exit(1); });
