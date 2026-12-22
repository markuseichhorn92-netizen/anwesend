'use strict';
// A-0576: „anlegen → löschen → nichts mehr da“ – App-Daten-Löschung, Auskunft und „Angaben löschen“ (Vorab-Fragen).
process.env.NODE_ENV = 'test'; process.env.WA_PT_VORAB = '1'; process.env.MW_BESCHWERDE_URL = 'https://bruecke.invalid/b'; delete process.env.VERCEL_ENV;
const assert = require('node:assert'); const path = require('path'); const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
const R = require('./_memredis').create(); inject('lib/store.js', R.store);
const ID = '4711', NACHBAR = '4712', TEL = '4915100000777', TEIL = '4915100000888';
const ich = { id: 4711, firstName: 'Max', phonePrivateMobile: '+' + TEL, phoneMobile: '+' + TEIL }, er = { id: 4712, firstName: 'Mia' };
inject('lib/members.js', { getMember: async (i) => (String(i) === ID ? ich : er), findAllByPhone: async (p) => (String(p).endsWith('777') ? [ich] : String(p).endsWith('888') ? [ich, er] : []), rateLimit: async () => true });
const KV = require('../lib/finn/kv'); const Privacy = require('../lib/privacy'); const Inbox = require('../lib/inbox'); const V = require('../lib/waPtVorab');
let mwOk = true; const mw = [];
global.fetch = async (u, o) => { mw.push(JSON.parse(o.body)); return { ok: mwOk, status: 200, json: async () => ({ ok: mwOk }) }; };

(async () => {
  // ── 1. App-Daten-Löschung ──
  const je = (id) => ['rueckblick:' + id, 'bericht:' + id, 'bericht:n:' + id + ':2026-12-22', 'bs:st:' + id, 'bs:vs:' + id, 'wa:kl:' + id, 'wactx:m:' + id, 'finnconv:web:' + id, 'tp:vl:' + id, 'tp:verlauf:' + id, 'tp:auftrag:mitglied:' + id, 'tpb:' + id, 'tph:' + id, 'gz:frage:' + id, 'tm:slots:' + id, 'wa:pb:' + id, 'member:profile:' + id];
  for (const k of je(ID).concat(je(NACHBAR))) await KV.set(k, { x: 'geheim' }, 5000);
  const nr = ['wa:hc:', 'wa:hcask:', 'pt:vorab:', 'wa:ptv:', 'ptanf:q:'];
  for (const p of nr) await KV.set(p + TEL, { memberId: ID, x: 'geheim' }, 5000);
  await KV.set('wa:hc:' + TEIL, { memberId: NACHBAR }, 5000); await KV.set('wa:hcask:' + TEIL, { memberId: ID }, 5000);
  await KV.set('ptdir:ph:' + TEL, 'b9', 5000); await KV.set('ptdir:b9', { stage: 'gesendet' }, 5000);
  await KV.set('tp:auftrag:abc', { id: 'abc', memberId: ID }, 5000); await KV.set('tpv:def', { memberId: ID }, 5000); await KV.set('tpv:ghi', { memberId: NACHBAR }, 5000);
  await KV.set('rueckblick:aus:' + ID, '1', 5000);
  const v = await Inbox.addVorgang(ID, { type: 'allgemein', channel: 'whatsapp', subject: 'WhatsApp', systemText: 'x' });
  await Inbox.addNote(ID, v.id, { author: 'Lena', text: 'Probetraining – Vorab-Angaben per WhatsApp:\n• Beschwerden: Rücken' });
  await Inbox.addNote(ID, v.id, { author: 'Lena', text: 'Lena hat auf Wunsch von Max Muster eine Beschwerde in MyWellness hinterlegt: Knie (Gelenk).' });
  await Inbox.addNote(ID, v.id, { author: 'David', text: 'Ruft morgen an' });

  const a = await Privacy.appDataExport(ID);
  for (const k of je(ID).concat(['tp:auftrag:abc', 'tpv:def', 'pt:vorab:' + TEL, 'rueckblick:aus:' + ID, 'ptdir:b9'])) assert(k in a.records, 'Auskunft enthält ' + k);
  assert(!Object.keys(a.records).some((k) => k.includes(NACHBAR) || k === 'tpv:ghi' || k === 'wa:hc:' + TEIL), 'Auskunft ohne fremde Daten');

  const r = await Privacy.deleteAppData(ID);
  assert(r.ok, JSON.stringify(r.results));
  const rest = R.keys().filter((k) => (k.split(':').includes(ID) || k.includes(TEL) || ['tp:auftrag:abc', 'tpv:def', 'ptdir:b9', 'wa:hcask:' + TEIL].includes(k)) && !/^(privacy:consent:|pf:|rueckblick:aus:)/.test(k));
  assert.deepStrictEqual(rest, [], 'Rest nach dem Löschen: ' + rest.join(', '));
  for (const k of je(NACHBAR).concat(['tpv:ghi', 'wa:hc:' + TEIL, 'rueckblick:aus:' + ID])) assert((await KV.get(k)) != null, 'bleibt: ' + k);
  const nv = await Inbox.get(ID, v.id);
  assert(!/Rücken|Knie/.test(JSON.stringify(nv)) && nv.notes.some((n) => n.author === 'David'), 'Gesundheits-Notizen weg, Team-Notiz bleibt');

  // ── 2. „Angaben löschen“ per WhatsApp ──
  const T2 = '4915100000999', LEAD = 'wa' + T2;
  const vorbereiten = async () => {
    await KV.set('pt:vorab:' + T2, { einwilligung: 'ja', ziele: ['Abnehmen'], gesundheit: { beschwerden: [] }, mw: [{ ok: true, art: 'gelenk', stelle: 'Knee' }] }, 5000);
    await KV.set('pt:vorab:hint:' + T2, { ml: '88', vorname: 'Anna', nachname: 'B' }, 5000); await KV.set('pt:vorab:liste', [{ d: T2, at: 1 }, { d: '49151', at: 1 }], 5000);
    const w = await Inbox.addVorgang(LEAD, { type: 'allgemein', channel: 'whatsapp', subject: 'WhatsApp', systemText: 'x' });
    await Inbox.addNote(LEAD, w.id, { author: 'Lena', text: 'Probetraining – Vorab-Angaben per WhatsApp:\n• Beschwerden: Bandscheibe' });
    const x = await Inbox.get(LEAD, w.id); x.messages = (x.messages || []).concat([{ from: 'member', text: 'Wann ist mein Termin?', at: 1 }, { from: 'team', author: 'Lena', text: V.TXT.beschwerden, at: 2 }, { from: 'member', text: 'Bandscheibe', at: 3 },
      { from: 'team', author: 'Lena', text: 'Notiert: Bandscheibe. Noch etwas? Sonst tippe auf „Fertig“.', at: 4 }, { from: 'member', text: 'Asthma', at: 5 }, { from: 'team', author: 'Lena', text: 'Danke dir!\n\nDas habe ich für deinen Trainer notiert:\n• Beschwerden: Bandscheibe, Asthma', at: 6 }, { from: 'member', text: 'super', at: 7 }]);
    await Inbox.save(LEAD, x); return w.id;
  };
  let vid = await vorbereiten();
  let a2 = await V.turn({ phone: T2, text: 'Angaben löschen', memberId: LEAD, vorgangId: vid });
  assert.strictEqual(a2.reply.body, V.TXT.geloescht);
  let s = JSON.stringify(await Inbox.list(LEAD));
  assert(!/Bandscheibe|Asthma/.test(s), 'Posteingang ohne Angaben'); assert(/Wann ist mein Termin/.test(s) && /super/.test(s), 'übriger Verlauf bleibt');
  assert((await KV.get('pt:vorab:' + T2)) == null && (await KV.getJSON('pt:vorab:liste')).length === 1); assert(mw.some((x) => x.aktion === 'entfernen'));
  // MyWellness nicht erreichbar → ehrlich sagen
  mwOk = false; vid = await vorbereiten(); a2 = await V.turn({ phone: T2, text: 'Angaben löschen', memberId: LEAD, vorgangId: vid });
  assert.strictEqual(a2.reply.body, V.TXT.geloeschtTeil);
  console.log('loeschen-vollstaendig-a0576: ok'); process.exit(0);
})().catch((e) => { console.error(String(e && e.stack || e).slice(0, 1200)); process.exit(1); });
