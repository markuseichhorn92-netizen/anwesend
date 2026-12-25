'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0622: EIN Haken im Probetraining-Formular setzt Kontakt (service), Angebote (angebote) und Nachfrage (nachfassen) mit Zeitstempel, Wortlaut und Fassung.
const path = require('path'); const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.WA_OPTIN_SECRET = 'geheim-geheim-geheim-1234';
const R = require('./_memredis').create(); inject('lib/store.js', R.store);
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Optin = require(path.join(ROOT, 'lib/journeys/optin.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const H = require(path.join(ROOT, 'api/wa-optin.js'));
const G = { 'x-optin-secret': process.env.WA_OPTIN_SECRET };
async function call(headers, body) { const res = { setHeader() {}, end(x) { this.body = x; } }; await H({ method: 'POST', headers, body }, res); return { code: res.statusCode, json: JSON.parse(res.body) }; }

(async () => {
  const T = Optin.NACHFASSEN_TEXTE.C;
  assert.ok(T && Optin.EIN_HAKEN_VERSION === '2026-12-23.4');
  // Wortlaut: alle drei Zwecke, Magicline, Widerruf, Datenschutz; weder „Lena“ noch „die KI“
  for (const w of ['Magicline', 'Telefon, E-Mail und WhatsApp', 'Bestätigung', 'Rückfragen', 'Terminerinnerung', 'höchstens zwei Nachrichten', 'Angebote', '„STOPP“', 'Abmeldelink', 'Datenschutzhinweise gelesen']) assert.ok(T.includes(w), w);
  assert.ok(!/Lena|die KI/.test(T), 'weder Lena noch KI im Haken');

  const P = '4915123460001';
  assert.strictEqual((await call({}, { phone: P, nachfassen: 'C' })).code, 401);
  assert.strictEqual((await call(G, { phone: '0651 308524', nachfassen: 'C' })).json.error, 'bad_phone');
  let c = await Consent.get(P); assert.ok(!c.service && !c.nachfassen && !c.angebote, 'Fehlversuche speichern nichts');

  // Ein Haken → alle drei Merker, nie die WhatsApp-Werbung (marketing)
  let r = await call(G, { phone: '0151 23460001', nachfassen: 'C' });
  assert.ok(r.code === 200 && r.json.ok && r.json.nachfassen && r.json.service && r.json.angebote); assert.ok(!JSON.stringify(r.json).includes('4915'), 'Antwort ohne Nummer');
  c = await Consent.get(P); assert.ok(c.service && c.nachfassen && c.angebote && !c.marketing, 'service+nachfassen+angebote, nicht marketing');
  const rec = await KV.getJSON('jr:con:' + P);
  for (const t of ['service', 'nachfassen', 'angebote']) {
    assert.strictEqual(rec[t].text, T, t + ' Wortlaut'); assert.strictEqual(rec[t].h, Consent.textHash(T), t + ' Prüfsumme');
    assert.strictEqual(rec[t].v, '2026-12-23.4', t + ' Fassung'); assert.strictEqual(rec[t].src, 'ein_haken'); assert.ok(rec[t].at > 0 && rec[t].g === true);
  }
  assert.strictEqual(rec.marketing, undefined);

  // Bestehende Einwilligungen bleiben unverändert gültig (Wortlaut/Fassung/Zeit), auch eine ältere Nachfass-Zusage
  const Q = '4915123460002';
  await Consent.grant(Q, ['marketing'], { src: 'whatsapp_start' }); const vorher = (await KV.getJSON('jr:con:' + Q)).marketing;
  await Consent.grant(Q, ['nachfassen'], { src: 'nachfassen_haken_A', texte: { nachfassen: Optin.NACHFASSEN_TEXTE.A }, v: Optin.NACHFASSEN_VERSION });
  const alt = (await KV.getJSON('jr:con:' + Q)).nachfassen;
  await call(G, { phone: Q, nachfassen: 'C' });
  const jetzt = await KV.getJSON('jr:con:' + Q);
  assert.deepStrictEqual(jetzt.marketing, vorher, 'marketing unverändert');
  assert.ok(jetzt.service.g && jetzt.angebote.g && jetzt.nachfassen.g);
  assert.ok(alt.text === Optin.NACHFASSEN_TEXTE.A && jetzt.nachfassen.v === '2026-12-23.4', 'neuer Haken ergänzt/ersetzt nur mit eigener Fassung');

  // STOPP nimmt alle Merker zurück und sperrt; ein Formular hebt die Sperre nicht auf (kein Ja nach STOPP)
  await Consent.suppress(P); await Consent.withdraw(P, null, { src: 'whatsapp_stop' });
  const nach = await KV.getJSON('jr:con:' + P);
  assert.ok(nach.service.g === false && nach.nachfassen.g === false && nach.angebote.g === false, 'STOPP widerruft alle drei');
  r = await call(G, { phone: P, nachfassen: 'C' });
  c = await Consent.get(P); assert.ok(c.suppressed && !c.nachfassen && !c.angebote && !c.service, 'Sperre bleibt trotz neuem Haken');

  // Die Alt-Varianten A/B gehen unverändert: nur „nachfassen“
  const S = '4915123460003'; await call(G, { phone: '0151 23460003', nachfassen: 'A' });
  c = await Consent.get(S); assert.ok(c.nachfassen && !c.service && !c.angebote && !c.marketing, 'A setzt nur nachfassen');
  for (const v of ['D', true, '', null, '__proto__', 'toString']) assert.strictEqual((await call(G, { phone: '0151 23460004', nachfassen: v })).json.error, 'bad_text', String(v));
  console.log('ein-haken-a0622: OK');
})().catch((e) => { console.error(e); process.exit(1); });
