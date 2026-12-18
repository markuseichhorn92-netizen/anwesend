'use strict';
// A-0446 Ein Lena für alle Chats: Website-/Portal-Chat läuft durch denselben Kern wie WhatsApp-Lena (lib/lenaKern +
// lib/kanal). Geprüft wird vor allem, dass im Web-Kanal NICHTS per WhatsApp/Mail hinausgeht, dass Antworten und
// Knöpfe in der Chat-Antwort landen, dass nur echte Chat-Sitzungen (Stufe code/portal) zählen und dass der echte
// WhatsApp-Ablauf (Selbst-Service ohne KI) im Web dieselbe Antwort gibt. Kein Netz: fetch ist gesperrt und protokolliert.
process.env.MAGICLINE_MODE = 'mock';
['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_WHATSAPP_FROM', 'RESEND_API_KEY', 'FINN_AGENTS',
  'LENA_KERN', 'LENA_KERN_ATTRAPPE', 'WA_SHOP_EMPFEHLUNG', 'WA_KENNENLERNEN', 'MW_ASSIGN_URL', 'MW_ASSIGN_TOKEN'].forEach((k) => { delete process.env[k]; });
const assert = require('assert');
const crypto = require('crypto');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1001, firstName: 'Test', lastName: 'Mitglied', customerNumber: '10001', email: 'test-mitglied@example.invalid', dateOfBirth: '1990-05-04' };
const M0 = require('../lib/members');
inject('lib/members.js', Object.assign({}, M0, { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER }));
inject('lib/opsStat.js', { bump: async () => {} });

// Jeder Netzaufruf wird protokolliert und abgelehnt – im Web-Kanal darf es keinen zu Twilio/Meta/Resend geben.
const netz = [];
global.fetch = async (url) => { netz.push(String(url)); throw new Error('kein_netz_im_test'); };

const Kanal = require('../lib/kanal');
const WA = require('../lib/whatsapp');
const Mail = require('../lib/mail');
const Inbox = require('../lib/inbox');
const Kern = require('../lib/lenaKern');
const WAA = require('../lib/waAssistant');

let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m + ' (ist: ' + JSON.stringify(a) + ')'); n++; };
const ausWeb = () => netz.filter((x) => /twilio|graph\.facebook|resend/i.test(x)).length;

const TOKEN = crypto.randomBytes(32).toString('base64url');
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
async function sitzungAnlegen(token, lv, m) {
  // gleiches Format wie lib/chatAuth.openSession
  const rec = { m: String(m || 1001), at: Date.now(), fresh: Date.now(), lv: lv, fn: 'Test', k: 'whatsapp' };
  await require('../lib/finn/kv').set('chatsess:' + sha(token), rec, 3600);
}

(async () => {
  // ── 1 Kanal-Kontext ──
  ok(!Kanal.web(), 'außerhalb eines Laufs kein Web-Kanal');
  let c = await Kanal.lauf({ kanal: 'web' }, async () => { ok(Kanal.web() && Kanal.name() === 'web', 'im Lauf Web-Kanal'); Kanal.sammle({ text: 'A' }); Kanal.sammle({ text: 'B', optionen: [{ id: 'x', title: 'Ja' }, { id: 'y', title: 'Nein' }] }); });
  eq(c.ausgabe, [{ text: 'A' }, { text: 'B', optionen: [{ id: 'x', title: 'Ja' }, { id: 'y', title: 'Nein' }] }], 'Ausgabe gesammelt');
  ok(!Kanal.web(), 'nach dem Lauf wieder WhatsApp');
  await assert.rejects(() => Kanal.lauf({ kanal: 'whatsapp' }, async () => {}), /kanal_unbekannt/); n++;

  // ── 2 WhatsApp-Sende-Wege im Web-Kanal: nichts geht raus ──
  netz.length = 0;
  c = await Kanal.lauf({ kanal: 'portal' }, async () => {
    const r1 = await WA.sendText('491511234567', 'Hallo aus dem Kern');
    ok(r1.ok && r1.kanal === 'web', 'sendText → Chat');
    const r2 = await WA.sendButtons('491511234567', { body: 'Welcher?', options: [{ id: 'a', title: 'Eins' }, { id: 'b', title: 'Zwei' }] });
    ok(r2.ok, 'sendButtons → Chat');
    const r3 = await WA.sendDocument('491511234567', { url: 'https://x.invalid/a.pdf', filename: 'a.pdf' });
    ok(r3.ok === false && r3.error === 'web_kanal', 'Dokument im Web nicht zustellbar → ehrlicher Fehler');
    ok((await WA.sendImage('491511234567', { url: 'x' })).ok === false, 'Bild ebenso');
    ok((await WA.sendTemplate('491511234567', 'x', 'de', [])).ok === false, 'Vorlage ebenso');
    ok((await WA.sendLoginTemplate('491511234567', '123456')).ok === false, 'Login-Vorlage ebenso');
  });
  eq(c.ausgabe.map((x) => x.text), ['Hallo aus dem Kern', 'Welcher?'], 'Text + Knopf-Frage im Chat');
  eq(c.ausgabe[1].optionen.map((o) => o.title), ['Eins', 'Zwei'], 'Knöpfe im Chat');
  ok(c.blockiert === 6, 'sechs Sendeversuche abgefangen');
  eq(ausWeb(), 0, 'kein Aufruf an Twilio/Meta');
  const aussen = await WA.sendText('491511234567', 'x');
  ok(aussen && aussen.kanal !== 'web', 'außerhalb des Web-Kanals unverändert (normaler Weg)');

  // ── 3 Mails im Web-Kanal ──
  netz.length = 0;
  await Kanal.lauf({ kanal: 'web' }, async () => {
    const r = await Mail.sendMailRaw({ to: 'mitglied@example.invalid', subject: 's', text: 't' });
    ok(r.ok === false && r.error === 'web_kanal', 'Mail an Mitglied blockiert');
    const t = await Mail.sendMailRaw({ to: Mail.TO, subject: 's', text: 't' });
    ok(!t || t.error !== 'web_kanal', 'Mail ans Team nicht blockiert');
  });
  eq(ausWeb(), 0, 'kein Mitglieder-Mailversand');

  // ── 4 Antwortweg ownerReply/ownerChoice → Postfach + Chat ──
  const v0 = await Inbox.addVorgang('1001', { type: 'allgemein', channel: 'portal', subject: 'Test', notifyTeam: false });
  ok(v0 && v0.id, 'Vorgang angelegt');
  netz.length = 0;
  c = await Kanal.lauf({ kanal: 'web' }, async () => {
    await WAA.ownerReply('1001', v0.id, '**Dein Vertrag** läuft bis 31.01.2027.', 'Lena');
    await WAA.ownerChoice('1001', v0.id, 'Soll ich dir einen Plan erstellen?', [{ id: 'opt_1', title: 'Ja, gern' }, { id: 'opt_2', title: 'Nein, danke' }], 'Soll ich dir einen Plan erstellen?\n\n1. Ja, gern\n2. Nein, danke', 'Lena');
  });
  ok(c.ausgabe.length === 2, 'zwei Chat-Nachrichten');
  ok(/Dein Vertrag/.test(c.ausgabe[0].text) && !/\*\*/.test(c.ausgabe[0].text), 'gleiche Aufbereitung wie WhatsApp (kein Markdown-Fett)');
  eq(c.ausgabe[1].optionen, [{ id: 'opt_1', title: 'Ja, gern' }, { id: 'opt_2', title: 'Nein, danke' }], 'Knöpfe mit IDs (Antwort kommt als Payload zurück)');
  const v1 = await Inbox.get('1001', v0.id);
  const team = (v1.messages || []).filter((m) => m.from === 'team');
  ok(team.length === 2 && team.every((m) => m.ch === 'web' && m.st === 'sent'), 'Antworten im Postfach mit Kanal „web"');
  eq(ausWeb(), 0, 'kein Versand nach außen');

  // ── 5 Sitzung: nur echte Chat-Sitzungen ──
  ok((await Kern.antworte({ token: 'falsch', text: 'Hallo' })).grund === 'sitzung', 'kaputtes Token → sitzung');
  ok((await Kern.antworte({ token: TOKEN, text: 'Hallo' })).grund === 'sitzung', 'unbekanntes Token → sitzung');
  const T2 = crypto.randomBytes(32).toString('base64url');
  await sitzungAnlegen(T2, 'wissen');
  ok((await Kern.antworte({ token: T2, text: 'Hallo' })).grund === 'sitzung', 'Stufe ohne Code-Prüfung zählt nicht');
  ok((await Kern.antworte({ token: TOKEN, text: '' })).grund === 'eingabe', 'leere Nachricht');
  process.env.LENA_KERN = '0';
  ok((await Kern.antworte({ token: TOKEN, text: 'x' })).grund === 'aus', 'Schalter LENA_KERN=0');
  delete process.env.LENA_KERN;
  ok(!Kern.attrappe(), 'Attrappe nur mit eigenem Schalter');
  process.env.LENA_KERN_ATTRAPPE = '1'; process.env.KV_REST_API_URL = 'https://beispiel.upstash.io';
  ok(!Kern.attrappe(), 'Attrappe nie mit echtem Speicher');
  process.env.NODE_ENV = 'production'; delete process.env.KV_REST_API_URL;
  ok(!Kern.attrappe(), 'Attrappe nie in Produktion');
  delete process.env.NODE_ENV; delete process.env.LENA_KERN_ATTRAPPE;
  ok(Kern.webKennung('1212753500') === '9991212753500' && !/^49/.test(Kern.webKennung('1212753500')), 'Web-Kennung ist nie eine deutsche Nummer');

  // ── 6 Ende-zu-Ende mit echtem WhatsApp-Ablauf (Selbst-Service, ohne KI) ──
  await sitzungAnlegen(TOKEN, 'code');
  netz.length = 0;
  let r = await Kern.antworte({ token: TOKEN, text: 'Ich bin umgezogen und möchte meine Adresse ändern', kanal: 'web' });
  ok(r.ok && r.vorname === 'Test', 'angemeldetes Mitglied erkannt');
  ok(r.nachrichten.length >= 1 && r.nachrichten.every((x) => x.text), 'Antwort im Chat');
  ok(r.nachrichten.some((x) => /adresse/i.test(x.text)), 'Selbst-Service-Antwort wie auf WhatsApp (ist: ' + JSON.stringify(r.nachrichten) + ')');
  eq(ausWeb(), 0, 'Ende-zu-Ende: nichts an Twilio/Meta/Resend');
  const liste = await Inbox.list('1001');
  const chat = liste.find((v) => v.subject === Kern.VORGANG_BETREFF);
  ok(chat && chat.channel === 'portal', 'eigener Postfach-Vorgang „Website-Chat"');
  const chatV = await Inbox.get('1001', chat.id);
  ok((chatV.messages || []).some((m) => m.from === 'member' && /umgezogen/.test(m.text)), 'Kundennachricht im Postfach');
  r = await Kern.antworte({ token: TOKEN, text: 'Ich möchte meine Bankverbindung ändern', kanal: 'portal' });
  ok(r.ok, 'zweite Nachricht');
  ok((await Inbox.list('1001')).filter((v) => v.subject === Kern.VORGANG_BETREFF).length === 1, 'gleicher Vorgang wird weitergeführt');
  eq(ausWeb(), 0, 'weiter nichts nach außen');

  // Portal-Sitzung (Einmal-Schlüssel aus dem Mitgliederbereich) gilt ebenso
  const T3 = crypto.randomBytes(32).toString('base64url');
  await sitzungAnlegen(T3, 'portal');
  ok((await Kern.antworte({ token: T3, text: 'Ich möchte meine Adresse ändern', kanal: 'portal' })).ok, 'Portal-Sitzung zählt');

  // ── 6b Gäste: Shop-Empfehlung aus demselben Kern, ohne Personenbezug ──
  ok((await Kern.gast({ text: 'Welches Protein empfiehlst du?' })).grund === 'kein_thema', 'Shop-Empfehlung aus → nichts');
  process.env.WA_SHOP_EMPFEHLUNG = '1';
  const K = require('../lib/shopKatalog');
  const altKatalog = K.katalog;
  K.katalog = async () => ({ ok: true, produkte: [K.view({ handle: 'premium-whey-protein-1-000g', title: 'Premium Whey Protein / Eiweiß · 1.000 g', productType: 'Produkt', tags: [], variants: { nodes: [{ id: 'gid://shopify/ProductVariant/58529700000001', title: 'Vanille', price: '39.90', availableForSale: true }] } })] });
  r = await Kern.gast({ text: 'Welches Protein empfiehlst du?' });
  ok(r.ok && r.gast && /39,90 €/.test(r.nachrichten[0].text) && /shop\.fit-inn-trier\.de\/products\/premium-whey-protein/.test(r.nachrichten[0].text), 'Gast bekommt dieselbe Shop-Empfehlung wie auf WhatsApp');
  r = await Kern.gast({ text: 'Welches Protein empfiehlst du, ich bin schwanger?' });
  ok(r.ok && /Ärztin|Arzt/.test(r.nachrichten[0].text) && !/39,90/.test(r.nachrichten[0].text), 'Gesundheits-Sperre auch für Gäste');
  ok((await Kern.gast({ text: 'Wann habt ihr offen?' })).grund === 'kein_thema', 'andere Fragen → normaler Website-Chat');
  K.katalog = altKatalog; delete process.env.WA_SHOP_EMPFEHLUNG;
  eq(ausWeb(), 0, 'Gast: nichts nach außen');

  // ── 6c „neu“ / „neues Gespräch“ (Nachtrag Markus 17:14) ──
  const WAC = require('../lib/waContext');
  ['neu', 'Neu', 'neues Gespräch', 'Neues Gespraech!', 'neues Thema', 'von vorne', 'neu anfangen', 'Reset'].forEach((t) => ok(WAC.istNeu(t), '„' + t + '“ = neu'));
  ['neue Termine?', 'Ist das neu?', 'Neuer Plan bitte', 'neu im Studio', 'Gibt es neue Geräte?'].forEach((t) => ok(!WAC.istNeu(t), '„' + t + '“ ist eine normale Frage'));
  r = await Kern.antworte({ token: TOKEN, text: 'Neues Gespräch', kanal: 'web' });
  ok(r.ok && /fangen neu an/.test(r.nachrichten[0].text), 'neu → frischer Start, kurze Bestätigung');
  const st = await WAC.load('1001');
  ok(st.neu > 0 && !st.open && !st.parked, 'Zustand zurückgesetzt, Zeitpunkt gemerkt');
  const vh = { messages: [{ from: 'member', text: 'alt', at: st.neu - 5000 }, { from: 'team', text: 'alte Antwort', at: st.neu - 4000 }, { from: 'member', text: 'neue Frage', at: st.neu + 1000 }] };
  eq(WAA.buildHistory(vh, null, st.neu).map((m) => m.text), ['neue Frage'], 'Verlauf vor „neu“ geht nicht mehr ans Modell');
  eq(WAA.buildHistory(vh, null).length, 3, 'ohne Zeitpunkt wie bisher');
  await WAC.save('1001', Object.assign(await WAC.load('1001'), { open: { body: 'x' } }));
  ok((await WAC.load('1001')).neu === st.neu, 'neu-Zeitpunkt bleibt bei späteren Speicherungen');

  // ── 7 Signatur ──
  const G = 'geheim-test'; const raw = JSON.stringify({ text: 'x' }); const zeit = Date.now();
  const sig = crypto.createHmac('sha256', G).update(zeit + '.' + raw).digest('hex');
  ok(Kern.signaturOk({ 'x-lena-zeit': String(zeit), 'x-lena-signatur': sig }, raw, G), 'gültige Signatur');
  ok(!Kern.signaturOk({ 'x-lena-zeit': String(zeit), 'x-lena-signatur': sig }, raw + ' ', G), 'veränderter Inhalt');
  ok(!Kern.signaturOk({ 'x-lena-zeit': String(zeit - 600000), 'x-lena-signatur': sig }, raw, G), 'zu alt');
  ok(!Kern.signaturOk({ 'x-lena-zeit': String(zeit), 'x-lena-signatur': sig }, raw, ''), 'ohne Geheimnis nie gültig');

  console.log('ein-lena-a0446: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
