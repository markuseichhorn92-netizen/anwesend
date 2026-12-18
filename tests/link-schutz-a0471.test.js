'use strict';
// A-0471 Link-Schutz: Lena schickt nur echte Links (18.12.2026 22:03: Markus bekam alt=4874970c… – den Token gab es nie).
// Geprüft: erfundener Token, veränderter Token, echter Link, mehrere Links, fremder/abgelaufener Token, Tagesgrenze,
// Anmelde-/Dokument-/Shop-Links, Platzhalter für Werkzeug-Ergebnisse und der Versandweg (ownerReply/ownerChoice).
// Nur erfundene Testdaten, kein Netz, Speicher im Arbeitsspeicher.
process.env.MAGICLINE_MODE = 'mock';
['LINK_SCHUTZ', 'WA_UEBERLENA', 'FINN_AGENTS', 'WA_SELFSERVICE', 'LENA_KERN'].forEach((k) => { delete process.env[k]; });
process.env.WA_UEBERLENA = 'aus';
const assert = require('assert');
const crypto = require('crypto');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MID = 1218700001, ANDERE = 1218700002;
let rateOk = true;
const sent = [];
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async () => ({}), reply: async () => ({}) });

const M = require('../lib/members');
M.rateLimit = async () => rateOk;
const AL = require('../lib/actionlink');
const LS = require('../lib/linkSchutz');
global.fetch = async () => { throw new Error('kein Netz im Test'); };

let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('OK  ' + m); };
const tokenIn = (t) => { const m = /alt=([0-9a-f]+)/.exec(t || ''); return m ? m[1] : null; };
const KAT = [{ handle: 'whey-protein-vanille', varianten: [{ id: '4711000001' }] }];
LS._setDeps({ katalog: async () => KAT, seiteOk: async (u) => !/gibtsnicht/.test(u) });

(async () => {
  // ── 1) Echter Link bleibt unverändert ──
  const echt = await AL.create({ memberId: MID, action: 'pause', createdBy: 'Test' });
  ok(echt.ok && /alt=[0-9a-f]{48}$/.test(echt.url), 'echter Link erzeugt');
  let text = 'Hier dein persönlicher Link: ' + echt.url + '\n\nGilt 7 Tage.';
  let r = await LS.sichern(text, { memberId: MID });
  ok(r.text === text && !r.geaendert && r.funde.length === 0, 'echter Link: Nachricht unverändert');
  r = await LS.sichern('Link: *' + echt.url + '*.', { memberId: MID });
  ok(!r.geaendert, 'echter Link mit WhatsApp-Fett und Punkt bleibt');

  // ── 2) Erfundener Token (der Fall vom 18.12.): ohne echten Link im Zug → neuer Link zum Thema Ruhezeit ──
  const erfunden = 'https://mitglieder.fit-inn-trier.de/mitglieder?alt=4874970c772dd1ffae4da178821ae6f4311f3e346569e201';
  text = 'Eine Ruhezeit beantragst du selbst im Mitgliederbereich.\n\nHier dein persönlicher Link: ' + erfunden + '\n\nDer Link gilt nur für dich.';
  r = await LS.sichern(text, { memberId: MID });
  const neuTok = tokenIn(r.text);
  ok(r.geaendert && r.text.indexOf('4874970c') < 0, 'erfundener Token geht nie raus');
  ok(neuTok && neuTok.length === 48, 'stattdessen ein frischer Link');
  const rec = await AL.get(neuTok);
  ok(rec && String(rec.id) === String(MID) && rec.action === 'pause', 'neuer Link existiert, gehört dem Mitglied, Thema Ruhezeit (aus dem Text erkannt)');
  ok(r.funde[0].art === 'alt' && r.funde[0].wie === 'neu', 'Fund protokolliert: alt/neu');
  ok(/Eine Ruhezeit beantragst/.test(r.text) && /gilt nur für dich/.test(r.text), 'restlicher Text bleibt');

  // ── 3) Veränderter Token: im selben Zug wurde ein echter Link erzeugt → genau der kommt rein ──
  LS.beginTurn(MID);
  const zug = await AL.create({ memberId: MID, action: 'cancel', createdBy: 'Test' });
  const verdreht = zug.url.slice(0, -4) + (zug.url.slice(-4) === 'aaaa' ? 'bbbb' : 'aaaa');
  r = await LS.sichern('Kündigen kannst du hier: ' + verdreht, { memberId: MID });
  ok(r.text === 'Kündigen kannst du hier: ' + zug.url, 'veränderter Token → echter Link aus diesem Zug');
  ok(r.funde[0].wie === 'echt', 'Ersatz = echter Link (kein zusätzlicher)');
  LS.endTurn(MID);
  ok(LS.echte(MID).length === 0, 'Zug beendet → nichts mehr gemerkt');

  // ── 4) Kaputtes Format (abgeschnitten) ──
  r = await LS.sichern('Link: https://mitglieder.fit-inn-trier.de/mitglieder?alt=a41d901a', { memberId: MID });
  ok(r.geaendert && tokenIn(r.text) && tokenIn(r.text).length === 48, 'abgeschnittener Token → neuer Link');

  // ── 5) Fremder Token (gehört einem anderen Mitglied) → nie dessen Link, nur der normale Einstieg ──
  const fremd = await AL.create({ memberId: ANDERE, action: 'payment', createdBy: 'Test' });
  r = await LS.sichern('Bitte hier: ' + fremd.url, { memberId: MID });
  ok(r.text === 'Bitte hier: ' + LS.EINSTIEG, 'fremder Token → Einstieg ohne Token');

  // ── 6) Abgelaufener Token → neuer Link zum gespeicherten Thema ──
  const alt = await AL.create({ memberId: MID, action: 'address', createdBy: 'Test' });
  const tAlt = tokenIn(alt.url);
  const recAlt = await AL.get(tAlt); recAlt.exp = Date.now() - 1000;
  await MR.store.redisPipeline([['SET', 'alink:' + tAlt, JSON.stringify(recAlt)]]);
  r = await LS.sichern('Link: ' + alt.url, { memberId: MID });
  const tNeu = tokenIn(r.text);
  ok(tNeu && tNeu !== tAlt && (await AL.get(tNeu)).action === 'address', 'abgelaufen → neuer Link, gleiches Thema');

  // ── 7) Tagesgrenze erreicht → kein neuer Link, sondern Einstieg (nie ein kaputter Link) ──
  rateOk = false;
  r = await LS.sichern('Link: https://mitglieder.fit-inn-trier.de/mitglieder?alt=' + 'd'.repeat(48), { memberId: MID });
  ok(r.text === 'Link: ' + LS.EINSTIEG, 'Tagesgrenze → Einstieg statt kaputtem Link');
  rateOk = true;

  // Derselbe kaputte Link kurz danach (Text + Knopf-Fassung) → derselbe Ersatz, kein zweiter neuer Link
  r = await LS.sichern('Nochmal: ' + erfunden, { memberId: MID });
  ok(tokenIn(r.text) === neuTok, 'gleicher kaputter Link → gleicher Ersatz');

  // ── 8) Mehrere Links in einer Nachricht ──
  const echt2 = await AL.create({ memberId: MID, action: 'documents', createdBy: 'Test' });
  const mltFalsch = 'https://mitglieder.fit-inn-trier.de/?mlt=' + 'c'.repeat(48);
  const mltTok = crypto.randomBytes(24).toString('hex');
  await M.mlinkSave(mltTok, { id: MID, exp: Date.now() + 60000, reusable: true }, 600);
  const mltEcht = 'https://mitglieder.fit-inn-trier.de/?mlt=' + mltTok + '&go=contract';
  text = [
    'Unterlagen: ' + echt2.url,
    'Ruhezeit: ' + erfunden,
    'Anmelden: ' + mltFalsch,
    'Konto: ' + mltEcht,
    'Shop: https://shop.fit-inn-trier.de/products/whey-protein-vanille?utm_source=whatsapp und https://shop.fit-inn-trier.de/products/gibt-es-nicht',
    'Warenkorb: https://shop.fit-inn-trier.de/cart/4711000001:1 und https://shop.fit-inn-trier.de/cart/9999999999:1',
    'App: https://angebot.fit-inn-trier.de/app/fitinn · Seite: https://www.fit-inn-trier.de/gibtsnicht',
    'WhatsApp: https://wa.me/4951328533010',
  ].join('\n');
  r = await LS.sichern(text, { memberId: MID });
  const z = r.text.split('\n');
  ok(z[0] === 'Unterlagen: ' + echt2.url, 'mehrere: echter alt-Link bleibt');
  ok(z[1].indexOf('4874970c') < 0 && tokenIn(z[1]) && tokenIn(z[1]) !== tokenIn(echt2.url), 'mehrere: erfundener alt-Link ersetzt (nicht durch den anderen echten)');
  ok(z[2] === 'Anmelden: ' + LS.EINSTIEG, 'mehrere: erfundener Anmelde-Link → Einstieg');
  ok(z[3] === 'Konto: ' + mltEcht, 'mehrere: echter Anmelde-Link bleibt');
  ok(/products\/whey-protein-vanille\?utm_source=whatsapp und https:\/\/shop\.fit-inn-trier\.de\/$/.test(z[4]), 'mehrere: echtes Produkt bleibt, erfundenes → Shop-Startseite');
  ok(/cart\/4711000001:1 und https:\/\/shop\.fit-inn-trier\.de\/$/.test(z[5]), 'mehrere: echter Warenkorb bleibt, erfundener → Shop');
  ok(z[6] === 'App: https://angebot.fit-inn-trier.de/app/fitinn · Seite: https://www.fit-inn-trier.de/', 'mehrere: App-Link bleibt, tote Seite → Startseite');
  ok(z[7] === 'WhatsApp: https://wa.me/4951328533010', 'mehrere: fremde Links unberührt');
  ok(r.funde.length === 5, 'mehrere: genau 5 Funde (' + r.funde.length + ')');

  // ── 8b) Erfundenes Plan-Bild (18.12. 11:36): Server liefert die App-Seite statt eines Bildes → Link fliegt raus ──
  LS._setDeps({ katalog: async () => KAT });
  global.fetch = async (u) => ({ status: 200, headers: { get: () => (/943c17a8/.test(u) ? 'image/png' : 'text/html; charset=utf-8') } });
  r = await LS.sichern('QR: https://mitglieder.fit-inn-trier.de/assets/plan-qr/943c17a8-fa1e-434d-a765-fd39149b2c2b.png', { memberId: MID });
  ok(!r.geaendert, 'echtes Plan-Bild bleibt');
  r = await LS.sichern('QR: https://mitglieder.fit-inn-trier.de/assets/plan-qr/b8g3d2c4-0f5e-53g9-c0d3-e2f6g9b4d7c0.png', { memberId: MID });
  ok(r.text === 'QR:' && r.funde[0].wie === 'entfernt', 'erfundenes Plan-Bild → weggelassen');
  global.fetch = async () => { throw new Error('kein Netz im Test'); };
  LS._setDeps({ katalog: async () => KAT, seiteOk: async (u) => !/gibtsnicht/.test(u) });

  // ── 9) Dokument-Link ──
  const docTok = crypto.randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  r = await LS.sichern('PDF: https://wa.fit-inn-trier.de/api/wa-doc?t=' + docTok, { memberId: MID });
  ok(r.text.indexOf(docTok) < 0 && /nochmal schicken/.test(r.text), 'unbekannter Dokument-Link → entfernt + Angebot');
  await MR.store.redisPipeline([['SET', 'wadoc:' + crypto.createHash('sha256').update(docTok).digest('hex'), '{}']]);
  r = await LS.sichern('PDF: https://wa.fit-inn-trier.de/api/wa-doc?t=' + docTok, { memberId: MID });
  ok(!r.geaendert, 'echter Dokument-Link bleibt');

  // ── 10) Platzhalter: Modell sieht keine Adresse, Code setzt den echten Link ein ──
  const karte = {};
  const out = LS.platzhalter({ ok: true, link: zug.url, liste: ['Sendung: https://example.org/track?id=1.'] }, karte, MID);
  ok(out.link === '{{LINK_1}}' && out.liste[0] === 'Sendung: {{LINK_2}}.', 'Werkzeug-Ergebnis: Links → Platzhalter (Satzzeichen bleibt)');
  ok(JSON.stringify(out).indexOf('http') < 0, 'kein einziger Link im Modell-Text');
  ok(LS.einsetzen('Hier: {{LINK_1}} – und {{ LINK_2 }} sowie {{LINK_9}}', karte) === 'Hier: ' + zug.url + ' – und https://example.org/track?id=1 sowie ', 'einsetzen: echte Links, erfundener Platzhalter fliegt raus');
  r = await LS.sichern('Dein Link: {{LINK_1}}', { memberId: MID, karte: karte });
  ok(r.text === 'Dein Link: ' + zug.url, 'sichern setzt Platzhalter ein und prüft');

  // ── 11) Schalter ──
  process.env.LINK_SCHUTZ = '0';
  r = await LS.sichern('Link: ' + erfunden, { memberId: MID });
  ok(!r.geaendert, 'LINK_SCHUTZ=0 → keine Prüfung');
  delete process.env.LINK_SCHUTZ;

  // ── 12) Versandweg: ownerReply / ownerChoice prüfen vor dem Versand ──
  const WA = require('../lib/waAssistant');
  sent.length = 0;
  await WA.ownerReply(MID, 'V49', 'Hier dein persönlicher Link: ' + erfunden, 'Lena');
  ok(sent.length === 1 && sent[0].text.indexOf('4874970c') < 0 && tokenIn(sent[0].text), 'ownerReply: kaputter Link wird vor dem Versand ersetzt');
  sent.length = 0;
  await WA.ownerReply(MID, 'V49', 'Team schreibt: ' + erfunden, 'Team');
  ok(sent[0].text.indexOf('4874970c') >= 0, 'Team-Nachrichten bleiben unverändert');
  sent.length = 0;
  await WA.ownerChoice(MID, 'V49', 'Dein Link: ' + erfunden + '\nPasst das?', [{ id: 'a', title: 'Ja' }, { id: 'b', title: 'Nein' }], 'Dein Link: ' + erfunden + '\nPasst das?\n\n1. Ja\n2. Nein', 'Lena');
  ok(sent.length === 1 && sent[0].text.indexOf('4874970c') < 0 && sent[0].buttons.body.indexOf('4874970c') < 0, 'ownerChoice: Text und Knopf-Nachricht ohne kaputten Link');
  ok(tokenIn(sent[0].text) === tokenIn(sent[0].buttons.body), 'ownerChoice: Text und Knöpfe mit demselben neuen Link');

  // ── 13) WhatsApp-Agent: Selbstbedienungs-Link als fester Text, sonst Platzhalter statt Adresse ──
  const AI = require('../lib/ai');
  const WAAgent = require('../lib/waAgent');
  AI.hasAI = true; M.createSession = async () => 'tok'; M.destroySession = async () => {};
  const calls = []; let script = [];
  AI.messagesRaw = async (o) => { calls.push(JSON.parse(JSON.stringify(o))); return script.shift() || { ok: true, content: [{ type: 'text', text: 'Erledigt.' }] }; };
  const req = { headers: { host: 'x.test' } };
  script = [{ ok: true, content: [{ type: 'tool_use', id: 't1', name: 'self_service_link', input: { action: 'pause' } }] }];
  let a = await WAAgent.tryAction({ req, memberId: MID, question: 'Hast du einen Link?', history: [], health: false, verified: true });
  const tA = tokenIn(a && a.text);
  ok(a && a.handled && /Ruhezeit/.test(a.text) && tA && (await AL.get(tA)), 'Agent: Ruhezeit-Link als fester Text mit echtem Token');
  ok(calls.length === 1, 'Agent: kein zweiter Modell-Schritt (Modell tippt den Link nicht ab)');
  ok(/\{\{LINK_1\}\}/.test(calls[0].system), 'Agent: Platzhalter-Regel steht im Systemtext');
  calls.length = 0;
  script = [{ ok: true, content: [{ type: 'tool_use', id: 't2', name: 'self_service_link', input: { action: 'contract' } }] },
    { ok: true, content: [{ type: 'text', text: 'Hier kommst du zu deinem Vertrag: {{LINK_1}}' }] }];
  a = await WAAgent.tryAction({ req, memberId: MID, question: 'Wo sehe ich meinen Vertrag?', history: [], health: false, verified: true });
  const ergebnis = JSON.stringify(calls[1].messages[calls[1].messages.length - 1].content);
  ok(/\{\{LINK_1\}\}/.test(ergebnis) && ergebnis.indexOf('alt=') < 0, 'Agent: Werkzeug-Ergebnis ans Modell nur mit Platzhalter');
  const tB = tokenIn(a.text);
  ok(a.handled && tB && (await AL.get(tB)) && a.text.indexOf('{{') < 0, 'Agent: Code setzt den echten Vertrags-Link ein');

  // ── 14) Finn (Lena-Agenten): Selbstbedienungs-Link als fester Text ──
  const Models = require('../lib/finn/models');
  const RT = require('../lib/finn/runtime');
  const fcalls = []; let fscript = [];
  Models.chat = async (k, o) => { fcalls.push(o); return fscript.shift() || { ok: true, content: [{ type: 'text', text: 'Hm.' }] }; };
  fscript = [{ ok: true, content: [{ type: 'tool_use', id: 'f1', name: 'self_service_link', input: { action: 'pause' } }] },
    { ok: true, content: [{ type: 'text', text: 'Hier: https://mitglieder.fit-inn-trier.de/mitglieder?alt=' + 'e'.repeat(48) }] }];
  const fr = await RT.run({ ctx: { channel: 'whatsapp', actor: { kind: 'member', id: MID }, securityScope: 'member' }, agent: 'contract', message: 'Hast du einen Link?', history: [] });
  const tF = tokenIn(fr && fr.text);
  ok(fr && fr.ok && /Ruhezeit/.test(fr.text) && tF && (await AL.get(tF)), 'Finn: Ruhezeit-Link als fester Text mit echtem Token (' + (fr && (fr.error || fr.text || '').slice(0, 60)) + ')');
  ok(fcalls.length === 1, 'Finn: kein Modell-Schritt nach dem Link');

  console.log('\nlink-schutz-a0471: ' + n + ' Prüfungen OK');
})().catch((e) => { console.error('FAIL', e && e.message); process.exit(1); });
