'use strict';
// Nachfassen nach Terminabsage (A-0455, lib/waStorno.js): Schalter, Knopf-Payloads der Vorlagen fi_storno_probe_v1 /
// fi_storno_termin_v1, feste Antworten (Probetraining-Link, „Später"), Termin-Wunsch als normale Nachricht, Einbau im Webhook.

const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const SN = require(path.join(ROOT, 'lib/waStorno.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const FMT = require(path.join(ROOT, 'lib/waFormat.js'));

async function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

  delete process.env.WA_STORNO_NACHFASSEN;
  ok('0 Schalter aus → nichts', !(await SN.turn({ phone: '4915100000000', payload: 'fi_storno_probe_v1_1' })).handled);

  ok('1 Probe Knopf 1 → ja', JSON.stringify(SN.which({ payload: 'fi_storno_probe_v1_1' })) === JSON.stringify({ typ: 'probe', which: 'ja' }));
  ok('2 Termin Knopf 2 → später', JSON.stringify(SN.which({ payload: 'fi_storno_termin_v1_2' })) === JSON.stringify({ typ: 'termin', which: 'spaeter' }));
  ok('3 ohne Payload nichts (auch nicht der Titel)', SN.which({ text: 'Ja, Termin finden' }) === null && SN.which({}) === null);
  ok('4 fremde Payloads ignoriert', SN.which({ payload: 'fi_bewertung_v1_1' }) === null && SN.which({ payload: 'fi_storno_probe_v1_3' }) === null && SN.which({ payload: 'fi_storno_x_v1_1' }) === null);

  const p = SN.plan({ typ: 'probe', which: 'ja' }, null);
  ok('5 Probe ja → feste Antwort mit Konfigurator-Link', p.reply && p.reply.indexOf('https://angebot.fit-inn-trier.de/konfigurator') > 0 && !p.question);
  ok('6 Probe ja → Einladung, Wunschzeit zu schreiben', /wann es dir am besten passt/.test(p.reply));
  const t = SN.plan({ typ: 'termin', which: 'ja' }, { t: 'termin', titel: 'Trainingsplanung mit Trainer' });
  ok('7 Termin ja → normale Nachricht mit Terminart', t.question === 'Ich möchte gern einen neuen Termin buchen (Trainingsplanung mit Trainer). Welche Zeiten sind frei?' && !t.reply);
  ok('8 Termin ja ohne Hinweis → ohne Klammer', SN.plan({ typ: 'termin', which: 'ja' }, null).question === 'Ich möchte gern einen neuen Termin buchen. Welche Zeiten sind frei?');
  ok('9 fester Termin-Text ohne „Trainingsplan" (sonst Plan-Erkennung)', !/trainingsplan\b/i.test(SN.TXT.termin));
  ok('10 Sonderzeichen in Terminart entfernt', SN.artText('Einweisung <script>') === ' (Einweisung script)' && SN.artText('Probetraining') === '');
  ok('11 später → eine kurze feste Antwort, kein Druck', SN.plan({ typ: 'probe', which: 'spaeter' }).reply === SN.TXT.spaeter && /kein Problem/.test(SN.TXT.spaeter));
  ok('12 Knopftitel ≤ 20 Zeichen (Quick-Reply)', SN.TITLES.every((x) => x.length <= 20));
  ok('13 WhatsApp-Format lässt den Link heil', FMT.toWhatsApp(p.reply).indexOf('angebot.fit-inn-trier.de/konfigurator') > 0);

  process.env.WA_STORNO_NACHFASSEN = '1';
  await KV.set('sn:wa:4915100000001', JSON.stringify({ t: 'termin', titel: 'Einweisung' }), 600);
  const a = await SN.turn({ phone: '+49 151 00000001', payload: 'fi_storno_termin_v1_1' });
  ok('14 Schalter an: Termin ja → Frage mit Terminart aus dem Hinweis', a.handled && a.question === 'Ich möchte gern einen neuen Termin buchen (Einweisung). Welche Zeiten sind frei?');
  const k = await KV.getJSON('sn:klick:4915100000001');
  ok('15 Klick ohne Namen gemerkt', k && k.k === 'ja' && k.t === 'termin' && !('name' in k));
  const b = await SN.turn({ phone: '4915100000002', payload: 'fi_storno_probe_v1_2' });
  ok('16 Schalter an: später → feste Antwort', b.handled && b.reply === SN.TXT.spaeter);
  const c = await SN.turn({ phone: '4915100000002', payload: '' });
  ok('17 Schalter an, ohne Payload → nicht behandelt', !c.handled);
  delete process.env.WA_STORNO_NACHFASSEN;

  const src = fs.readFileSync(path.join(ROOT, 'api/whatsapp-twilio.js'), 'utf8');
  const iS = src.indexOf("require('../lib/waStorno')"), iJ = src.indexOf('Journeys.onInbound(');
  ok('18 Webhook: Storno-Knopf VOR Journeys.onInbound', iS > 0 && iJ > 0 && iS < iJ);
  ok('19 Webhook: bei Übernahme durch das Team nichts', /msg\.payload && !\(v\.takeover && v\.takeover\.by\)/.test(src));

  if (!pass) { console.log('wa-storno: FEHLER'); process.exit(1); }
  console.log('wa-storno: alle Prüfungen ok');
}
run().catch((e) => { console.log('FAIL', e && e.message); process.exit(1); });
