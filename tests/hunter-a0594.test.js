'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0594 Hunter: zweckgebundene Einwilligung „nachfassen“ (eigener Haken) + Knöpfe der Vorlage „Probetraining verpasst“.
const path = require('path'); const assert = require('assert'); const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.WA_OPTIN_SECRET = 'geheim-geheim-geheim-1234';
const R = require('./_memredis').create(); inject('lib/store.js', R.store);
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Optin = require(path.join(ROOT, 'lib/journeys/optin.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const SN = require(path.join(ROOT, 'lib/waStorno.js'));
const H = require(path.join(ROOT, 'api/wa-optin.js'));
const G = { 'x-optin-secret': process.env.WA_OPTIN_SECRET };
async function call(headers, body) { const res = { setHeader() {}, end(x) { this.body = x; } }; await H({ method: 'POST', headers, body }, res); return { code: res.statusCode, json: JSON.parse(res.body) }; }

(async () => {
  const P = '4915123450001';
  // Haken → nur „nachfassen“, sonst nichts
  let r = await call({}, { phone: P, nachfassen: 'A' }); assert.strictEqual(r.code, 401);
  r = await call(G, { phone: '0651 308524', nachfassen: 'A' }); assert.strictEqual(r.json.error, 'bad_phone');
  for (const v of ['D', true, '', null, '__proto__', 'toString']) { r = await call(G, { phone: P, nachfassen: v }); assert.strictEqual(r.json.error, 'bad_text', String(v)); }
  assert.strictEqual((await Consent.get(P)).nachfassen, false, 'Fehlversuche speichern nichts');
  r = await call(G, { phone: '0151 23450001', nachfassen: 'A', email: 'x@y.de', checked: true });
  assert.ok(r.code === 200 && r.json.ok && r.json.nachfassen); assert.ok(!JSON.stringify(r.json).includes('4915'), 'Antwort ohne Nummer');
  let c = await Consent.get(P); assert.ok(c.nachfassen && !c.service && !c.marketing, 'erlaubt weder Erinnerungen noch Tipps/Angebote');
  assert.strictEqual(await Optin.lookup('x@y.de'), null, 'keine E-Mail gespeichert');
  const rec = await KV.getJSON('jr:con:' + P);
  assert.strictEqual(rec.nachfassen.text, Optin.NACHFASSEN_TEXTE.A); assert.strictEqual(rec.nachfassen.h, Consent.textHash(Optin.NACHFASSEN_TEXTE.A)); assert.ok(rec.nachfassen.at > 0 && rec.nachfassen.src === 'nachfassen_haken_A');
  // STOPP widerruft und sperrt; ein neuer Haken hebt die Sperre nicht auf
  await Consent.suppress(P); await Consent.withdraw(P, null, { src: 'whatsapp_stop' });
  assert.strictEqual((await KV.getJSON('jr:con:' + P)).nachfassen.g, false, 'STOPP widerruft auch nachfassen');
  r = await call(G, { phone: P, nachfassen: 'A' }); assert.ok(r.json.ok && r.json.nachfassen === false, 'Sperre bleibt trotz Haken');
  // reine Termin-Einwilligung ist kein Ja zum Nachfassen
  await Consent.grant('4915123450002', ['service'], { src: 'x' }); assert.strictEqual((await Consent.get('4915123450002')).nachfassen, false);
  // Texte: Zweck, Absender, KI, Anzahl, Abmeldung
  assert.ok(/Fit-Inn Trier/.test(Optin.NACHFASSEN_TEXTE.A) && /KI/.test(Optin.NACHFASSEN_TEXTE.A) && /höchstens zwei/.test(Optin.NACHFASSEN_TEXTE.A) && /STOPP/.test(Optin.NACHFASSEN_TEXTE.A) && /STOPP/.test(Optin.NACHFASSEN_TEXTE.B));
  // Knöpfe
  for (const [p, w] of [['fi_trial_noshow_1', 'ja'], ['fi_trial_noshow_2', 'kein'], ['fi_trial_noshow_v2_1', 'ja'], ['fi_trial_noshow2_v1_2', 'kein']]) assert.deepStrictEqual(SN.which({ payload: p }), { typ: 'noshow', which: w });
  assert.strictEqual(SN.which({ payload: 'fi_trial_noshow_3' }), null); assert.strictEqual(SN.which({ text: 'Neuer Termin' }), null);
  process.env.WA_STORNO_NACHFASSEN = '1';
  const Q = '4915123450003'; await Consent.grant(Q, ['service', 'marketing', 'nachfassen'], { src: 'test' });
  let t = await SN.turn({ phone: Q, payload: 'fi_trial_noshow_1' }); assert.ok(t.handled && t.reply.includes('/konfigurator')); assert.ok((await Consent.get(Q)).nachfassen);
  t = await SN.turn({ phone: Q, payload: 'fi_trial_noshow_2' }); assert.strictEqual(t.reply, SN.TXT.kein);
  c = await Consent.get(Q); assert.ok(!c.nachfassen && !c.marketing && c.service && !c.suppressed, 'Kein Interesse: kein Nachfassen, keine Werbung, Termin-Hinweise bleiben');
  assert.strictEqual(t.widerruf, true, 'Widerruf nachgelesen');
  const getJSON = KV.getJSON; KV.getJSON = async () => null;
  assert.strictEqual(await SN.keinInteresse(Q), false, 'nicht gespeichert wird erkannt'); KV.getJSON = getJSON;
  const src = fs.readFileSync(path.join(ROOT, 'api/whatsapp-twilio.js'), 'utf8');
  assert.ok(/msg\.payload && !snKnopf\)[^\n]*keinInteresse/.test(src), 'Widerruf auch bei Übernahme durch das Team');
  assert.strictEqual((src.match(/await snWarnen\(\)/g) || []).length, 2, 'Team wird bei Speicherfehler gewarnt');
  delete process.env.WA_STORNO_NACHFASSEN;
  assert.ok(/nachfassen: !!con\.nachfassen/.test(fs.readFileSync(path.join(ROOT, 'api/team/journeys.js'), 'utf8')), 'Team-Abfrage liefert nachfassen');
  console.log('hunter-a0594 ok');
})().catch((e) => { console.error(e); process.exit(1); });
