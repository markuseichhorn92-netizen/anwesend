'use strict';
// A-0337 Paket 2/3: WhatsApp-Lena – Anwesenheits-/Mitgliedsbescheinigung und „Freunde werben"
// als persönlicher Link, eigene Shop-Bestellungen (nur über die Magicline-E-Mail, exakt),
// Trainingsplan (MyWellness-Lese-Dienst), Körperwerte nur mit Gesundheits-Einwilligung,
// Werte-Besprechung buchbar, Lena-Agenten auf WhatsApp nur noch mit Links statt Direkt-Änderung.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.WA_SELFSERVICE; delete process.env.WA_SHOP_ORDERS;
delete process.env.SHOPIFY_SHOP; delete process.env.SHOPIFY_CLIENT_ID; delete process.env.SHOPIFY_CLIENT_SECRET;
delete process.env.MW_BRIDGE_URL; delete process.env.MW_BRIDGE_TOKEN;
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const links = [];
let rateOk = true;
let MEMBER = { id: 1001, firstName: 'Test', lastName: 'Muster', email: 'Test.Muster@Example.org', dateOfBirth: '1990-01-01' };
inject('lib/members.js', {
  rateLimit: async () => rateOk, createSession: async () => 't', destroySession: async () => {}, getMember: async () => MEMBER,
});
inject('lib/actionlink.js', {
  TTL_DAYS: 7,
  actionMeta: (a) => (['payment', 'address', 'contract', 'pause', 'cancel', 'documents', 'attendance', 'referral'].indexOf(a) >= 0 ? { label: a } : null),
  create: async (o) => { links.push(o); return { ok: true, url: 'https://mitglieder.example.invalid/mitglieder?alt=' + 'y'.repeat(48), action: o.action }; },
});
const replies = [], alerts = [];
inject('lib/studioReply.js', {
  applyOwnerReply: async (mid, vid, text, opt) => { replies.push({ text: text, opt: opt }); return { ok: true, channel: 'whatsapp' }; },
  notifyStudio: async (o) => { alerts.push(o.subject); },
});
inject('lib/inbox.js', { reply: async () => ({}), alertTeam: async () => { alerts.push('alert'); } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/waHealth.js', { turn: async (o) => ({ question: o.text, health: false }) });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/finn/channels.js', { agentsOn: () => false });
inject('lib/ai.js', { hasAI: false });
let INBODY = [];
inject('lib/inbody.js', {
  list: async () => INBODY,
  hasAny: (m) => !!(m && (m.weightKg != null || m.pbf != null || m.smmKg != null)),
  trend: (arr) => (arr.length < 2 ? null : { sincePrev: { weightKg: arr[0].weightKg - arr[1].weightKg, pbf: arr[0].pbf - arr[1].pbf, smmKg: arr[0].smmKg - arr[1].smmKg }, prevDate: arr[1].date }),
});

const SS = require('../lib/waSelfService');
const SO = require('../lib/shopOrders');
const MP = require('../lib/mwPlan');
const WAA = require('../lib/waAssistant');
const WAG = require('../lib/waAgent');
const Tools = require('../lib/finn/tools');
const Agents = require('../lib/finn/agents');

// Shopify-Antwort als Testdaten (keine echten Bestellungen).
function shopifyFetch(nodes, calls) {
  return async (url, opt) => {
    calls.push({ url: String(url), body: opt && opt.body ? String(opt.body) : '' });
    if (/access_token/.test(url)) return { ok: true, status: 200, json: async () => ({ access_token: 'tok-test', expires_in: 86399 }) };
    return { ok: true, status: 200, json: async () => ({ data: { orders: { nodes: nodes } } }) };
  };
}

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

  // 1) Erkennung Paket 2
  const cases = [
    ['Ich brauche eine Teilnahmebestätigung für die Krankenkasse', 'attendance'], ['Kann ich eine Anwesenheitsbestätigung bekommen?', 'attendance'],
    ['Meine AOK will einen Nachweis für das Bonusprogramm', 'attendance'], ['Bescheinigung für die Krankenkasse bitte', 'attendance'],
    ['Ich brauche eine Mitgliedsbescheinigung für meinen Arbeitgeber', 'membership'], ['Bestätigung, dass ich Mitglied bin?', 'membership'],
    ['Wie funktioniert Freunde werben?', 'referral'], ['Was ist mein Werbecode?', 'referral'], ['Kann ich euch weiterempfehlen und bekomme was?', 'referral'],
    ['Wo bleibt meine Bestellung?', 'shop'], ['Ist meine Shop-Bestellung schon verschickt?', 'shop'], ['Hast du eine Sendungsnummer für mich?', 'shop'],
    ['Wo ist mein Paket?', 'shop'], ['Hast du die Trackingnummer?', 'shop'], ['Ich habe im Shop Whey bestellt, wann kommt das?', 'shop'],
  ];
  const wrong = cases.filter((c) => SS.detect(c[0]) !== c[1]).map((c) => c[0] + ' -> ' + SS.detect(c[0]));
  ok('1. Paket-2-Anliegen werden erkannt', wrong.length === 0, wrong.join(' | '));
  const none = ['Kann ich einen Freund zum Training mitbringen?', 'Was kostet das Whey im Shop?', 'Habt ihr Kreatin?', 'Wie oft war ich diesen Monat da?', 'Wann habt ihr an Silvester offen?', 'Welche Übungen für den Rücken?', 'Wie funktioniert das Tracking in der Technogym-App?', 'Ich habe beim Arzt einen Termin bestellt', 'Kann ich meine Bestellung im Studio abholen?', 'Die Bestellung der Getränke an der Theke', 'Kann ich die Bestellung vom Getränk ändern?', 'Bestätigung für die Kasse', 'Mein Paket ist schon unterwegs zur Abholstation?'];
  const fp = none.filter((t) => SS.detect(t));
  ok('2. Ähnliche Fragen ohne Anliegen lösen nichts aus', fp.length === 0, fp.map((t) => t + ' -> ' + SS.detect(t)).join(' | '));
  const hard = ['Meine Bestellung ist kaputt, ich will mein Geld zurück', 'Beschwerde: Paket nie angekommen', 'Ich widerrufe meine Shop-Bestellung'];
  ok('2a. Heikles bleibt beim Team, auch mit Shop-Wörtern', hard.every((t) => SS.detect(t) === null));

  // 2) Links
  links.length = 0;
  let r = await SS.reply({ memberId: 1001, action: 'attendance' });
  ok('3. Anwesenheitsbestätigung (A-0395: Chat-PDF-Hinweis; Link bleibt Rückfall) + Formular-Hinweis', r.ok && links[0].action === 'attendance' && /direkt hier im Chat/.test(r.text) && /alt=/.test(r.text) && /Formular/.test(r.text), r.text);
  r = await SS.reply({ memberId: 1001, action: 'membership' });
  ok('3a. Mitgliedsbescheinigung → Link auf „Vertrag" (Aktion contract)', r.ok && links[1].action === 'contract' && /Mitgliedschaftsbestätigung/.test(r.text));
  r = await SS.reply({ memberId: 1001, action: 'referral' });
  ok('3b. Freunde werben: Prämie aus der App + Link zum Code', r.ok && links[2].action === 'referral' && /4 Wochen beitragsfrei/.test(r.text) && /Probetraining/.test(r.text) && !/2 Wochen/.test(r.text));

  // 3) Shop ohne Zugang → fester Hinweis, kein Netz
  const calls = [];
  global.fetch = shopifyFetch([], calls);
  r = await SS.reply({ memberId: 1001, action: 'shop' });
  ok('4. Shop ohne Shopify-Zugang: Hinweis aufs Kundenkonto, keine Abfrage', r.ok && /shop\.fit-inn-trier\.de\/account/.test(r.text) && calls.length === 0 && !SO.configured(), r.text);

  // 4) Shop mit Zugang
  process.env.SHOPIFY_SHOP = 'fitinn-test.myshopify.com'; process.env.SHOPIFY_CLIENT_ID = 'id-test'; process.env.SHOPIFY_CLIENT_SECRET = 'secret-test';
  SO._reset();
  const nodes = [
    { name: '#2001', createdAt: '2026-12-10T10:00:00Z', email: 'test.muster@example.org', cancelledAt: null, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED',
      lineItems: { nodes: [{ title: 'Whey Protein 1.000 g', quantity: 2 }] }, fulfillments: [{ displayStatus: 'IN_TRANSIT', createdAt: '2026-12-11T08:00:00Z', trackingInfo: [{ company: 'DHL', url: 'https://www.dhl.de/de/privatkunden/pakete-empfangen/verfolgen.html?piececode=TEST' }] }] },
    { name: '#2000', createdAt: '2026-12-01T10:00:00Z', email: 'fremd-test.muster@example.org', cancelledAt: null, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED', lineItems: { nodes: [] }, fulfillments: [] },
  ];
  global.fetch = shopifyFetch(nodes, calls);
  r = await SS.reply({ memberId: 1001, action: 'shop' });
  ok('5x. Nur an der Nummer erkannt: Status ja, aber kein Inhalt und keine Sendungsverfolgung', r.ok && r.count === 1 && /#2001 vom 10\.12\.2026: verschickt – unterwegs/.test(r.text) && !/Whey/.test(r.text) && !/dhl\.de/.test(r.text) && /Kundenkonto/.test(r.text), r.text);
  r = await SS.reply({ memberId: 1001, action: 'shop', verified: true });
  ok('5. Bestätigtes Mitglied: eigene Bestellung mit Status, Inhalt und Sendungsverfolgung', r.ok && r.count === 1 && /#2001 vom 10\.12\.2026: verschickt – unterwegs/.test(r.text) && /2× Whey/.test(r.text) && /Sendungsverfolgung \(DHL\): https:\/\/www\.dhl\.de/.test(r.text), r.text);
  ok('5a. Fremde Bestellung mit ähnlicher Adresse wird NICHT gezeigt (exakter Abgleich)', !/#2000/.test(r.text));
  const gq = calls.filter((c) => /graphql/.test(c.url));
  ok('5b. Abfrage nur mit der E-Mail aus Magicline (klein geschrieben) und Zeitraum', gq.length === 2 && gq.every((c) => /email:\\"test\.muster@example\.org\\" created_at:>=/.test(c.body)), gq[0] && gq[0].body);
  ok('5c. Keine Adresse, kein Betrag in der Antwort', !/Hirten|€|EUR|Straße/.test(r.text));
  MEMBER = Object.assign({}, MEMBER, { email: '' });
  r = await SS.reply({ memberId: 1001, action: 'shop' });
  ok('6. Ohne E-Mail im Mitgliedskonto: keine Abfrage, Hinweis', r.ok && /keine E-Mail-Adresse/.test(r.text) && calls.filter((c) => /graphql/.test(c.url)).length === 2);
  MEMBER = Object.assign({}, MEMBER, { email: 'x" OR email:*@example.org' });
  r = await SS.reply({ memberId: 1001, action: 'shop' });
  ok('6a. Unsaubere E-Mail wird nicht in die Suche übernommen', r.ok && calls.filter((c) => /graphql/.test(c.url)).length === 2 && SO.cleanEmail('x" OR email:*@a.de') === '');
  MEMBER = Object.assign({}, MEMBER, { email: 'test.muster@example.org' });
  rateOk = false;
  r = await SS.reply({ memberId: 1001, action: 'shop' });
  ok('6b. Tageslimit für Shop-Abfragen', !r.ok && r.error === 'rate_limited');
  ok('6d. Ohne Mitglied keine Abfrage', (await SS.shopReply({})).error === 'no_member');
  rateOk = true;
  process.env.WA_SHOP_ORDERS = '0';
  ok('6c. Notschalter WA_SHOP_ORDERS=0', SO.configured() === false);
  delete process.env.WA_SHOP_ORDERS;

  // 5) handleInbound: Teilnahmebestätigung → Link, kein Team-Alarm
  replies.length = 0; alerts.length = 0;
  process.env.WA_DOC = '0';   // A-0395: hier bleibt der Selbst-Service-Rückfall geprüft; Chat-PDF: tests/wa-dokumente-chat.test.js
  await WAA.handleInbound({ req: { headers: { host: 'x' } }, memberId: 1001, msg: { from: '+491700000000', text: 'Ich brauche eine Teilnahmebestätigung für meine Krankenkasse', id: 'p2-1' }, vorgang: { id: 'v1', messages: [] } });
  delete process.env.WA_DOC;
  ok('7. WhatsApp: Teilnahmebestätigung → Antwort mit Link, kein Team-Alarm', replies.length === 1 && /alt=/.test(replies[0].text) && replies[0].opt.author === 'Lena' && alerts.length === 0, JSON.stringify({ replies: replies, alerts: alerts }));
  replies.length = 0;
  await WAA.handleInbound({ req: { headers: { host: 'x' } }, memberId: 1001, msg: { from: '+491700000000', text: 'Wo bleibt meine Bestellung?', id: 'p2-2' }, vorgang: { id: 'v1', messages: [] } });
  ok('7a. WhatsApp: „Wo bleibt meine Bestellung?" → Bestellstatus (ohne Details, Nummer nicht bestätigt)', replies.length === 1 && /#2001/.test(replies[0].text) && !/dhl\.de/.test(replies[0].text), JSON.stringify(replies));

  // 6) Werkzeuge der WhatsApp-KI
  const names = (o) => WAG.activeTools(o).map((t) => t.name);
  ok('8. Körperwerte-Werkzeug NUR mit Gesundheits-Einwilligung', names({ health: false }).indexOf('body_values') < 0 && names({ health: true }).indexOf('body_values') >= 0);
  ok('8a. Shop, Trainingsplan, Werte-Besprechung immer dabei', ['shop_orders', 'training_plan', 'values_review_types'].every((n) => names({}).indexOf(n) >= 0));
  ok('8b. Prompt ohne Einwilligung: keine Werte nennen', /fehlt die Einwilligung/.test(WAG.buildSys(false)) && /body_values/.test(WAG.buildSys(true)));
  let x = await WAG.execInfoTool(1001, 'body_values', {}, { health: false });
  ok('9. body_values ohne Einwilligung abgelehnt (zweites Netz)', x.ok === false);
  INBODY = [];
  x = await WAG.execInfoTool(1001, 'body_values', {}, { health: true });
  ok('9a. Ohne Messung: Hinweis statt Werte', x.ok && x.messung === null);
  INBODY = [{ date: '2026-12-01', weightKg: 80.5, pbf: 22.1, smmKg: 35.2 }, { date: '2026-11-01', weightKg: 82, pbf: 23.4, smmKg: 34.9 }];
  x = await WAG.execInfoTool(1001, 'body_values', {}, { health: true });
  ok('9b. Mit Einwilligung: letzte Messung + Veränderung', x.ok && x.messung.datum === '01.12.2026' && x.messung.gewichtKg === 80.5 && x.seitLetzterMessung && Math.abs(x.seitLetzterMessung.gewichtKg + 1.5) < 0.01, JSON.stringify(x));
  x = await WAG.execInfoTool(1001, 'shop_orders', {});
  ok('10. shop_orders über die KI: fester Antworttext', x.ok && /#2001/.test(x.antwortText));
  x = await WAG.execInfoTool(1001, 'self_service_link', { action: 'referral' });
  ok('10a. self_service_link kennt referral/attendance/membership', x.ok && /Freunde werben/.test(x.antwortText));

  // 7) Trainingsplan
  x = await WAG.execInfoTool(1001, 'training_plan', {});
  ok('11. Trainingsplan ohne Lese-Dienst: Verweis auf Technogym-App', x.ok && x.plan === null && /technogym/.test(x.app) && !MP.configured());
  process.env.MW_BRIDGE_URL = 'https://bruecke.example.invalid/intern-api/mw-trainingstage'; process.env.MW_BRIDGE_TOKEN = 'tok';
  ok('11a. Pfad des Lese-Dienstes: …/trainingsplan', MP.planUrl() === 'https://bruecke.example.invalid/intern-api/mw-trainingsplan');
  global.fetch = async () => ({ status: 404, json: async () => ({}) });
  x = await WAG.execInfoTool(1001, 'training_plan', {});
  ok('11b. Dienst kennt den Pfad noch nicht (404): freundlicher Verweis', x.ok && x.plan === null && /Technogym-App/.test(x.hinweis));
  let sentBody = null;
  global.fetch = async (u, o) => { sentBody = JSON.parse(o.body); return { status: 200, json: async () => ({ ok: true, found: true, plan: { name: 'Fit-Inn · Mein Plan · Kraft', stufe: 'Anfänger', proWoche: 2, gueltigBis: '2027-02-28', uebungen: ['geheim'] } }) }; };
  x = await WAG.execInfoTool(1001, 'training_plan', {});
  ok('11c. Plan gefunden: nur Name, Stufe, Einheiten, gültig bis (keine Übungen)', x.ok && x.plan.name === 'Fit-Inn · Mein Plan · Kraft' && x.plan.gueltigBis === '28.02.2027' && !JSON.stringify(x).includes('geheim'), JSON.stringify(x));
  ok('11d. Zuordnung über Magicline-Daten, nicht über den Chat', sentBody && sentBody.ml === '1001' && sentBody.geburt === '1990-01-01');
  delete process.env.MW_BRIDGE_URL; delete process.env.MW_BRIDGE_TOKEN;

  // 8) Werte-Besprechung
  global.fetch = async () => ({ text: async () => JSON.stringify({ types: [{ id: 'a1', title: 'Einführungstraining', duration: 60 }, { id: 'a2', title: 'InBody-Messung & Werte-Besprechung', duration: 30 }] }) });
  x = await WAG.valuesReviewTypes('https://x', 't');
  ok('12. Werte-Besprechung: passende buchbare Terminart gefunden', x.ok && x.types.length === 1 && x.types[0].id === 'a2');
  global.fetch = async () => ({ text: async () => JSON.stringify({ types: [{ id: 'a1', title: 'Einführungstraining' }] }) });
  x = await WAG.valuesReviewTypes('https://x', 't');
  ok('12a. Nicht buchbar: ehrlicher Hinweis', x.ok === false && /noch nicht online buchbar/.test(x.message));

  // 9) Lena-Agenten (FINN_AGENTS) im WhatsApp-Kanal
  const wa = { actor: { kind: 'member', id: '1001' }, channel: 'whatsapp', agent: 'contract' };
  const web = Object.assign({}, wa, { channel: 'web' });
  const allowed = (ctx) => Tools.list().filter((t) => Tools.allowedFor(t, ctx)).map((t) => t.name);
  const direct = ['cancel_contract', 'withdraw_contract', 'create_pause', 'withdraw_pause', 'book_module', 'cancel_module', 'withdraw_cancellation'];
  ok('13. WhatsApp: keine direkten Vertragsänderungen, dafür self_service_link', direct.every((n) => allowed(wa).indexOf(n) < 0) && allowed(wa).indexOf('self_service_link') >= 0, allowed(wa).join(','));
  ok('13a. App (web): bisherige Werkzeuge unverändert, kein Link-Werkzeug', direct.every((n) => allowed(web).indexOf(n) >= 0) && allowed(web).indexOf('self_service_link') < 0);
  ok('13b. Bank- und Kontaktdaten auf WhatsApp nur per Link', ['update_payment', 'update_address', 'update_contact'].every((n) => allowed(Object.assign({}, wa, { agent: n === 'update_payment' ? 'payment' : 'member' })).indexOf(n) < 0));
  ok('13c. Interessenten bekommen das Link-Werkzeug nicht', allowed({ actor: { kind: 'lead', id: 'L1' }, channel: 'whatsapp', agent: 'lead' }).indexOf('self_service_link') < 0);
  ok('13d. Alle Fach-Agenten (außer Übergabe) haben self_service_link/shop_orders in der Liste', Array.isArray(Agents.AGENTS) && Agents.AGENTS.filter((a) => a.key !== 'handoff').every((a) => a.tools.indexOf('self_service_link') >= 0 && a.tools.indexOf('shop_orders') >= 0));
  links.length = 0;
  const ex = await Tools.execute(wa, 'self_service_link', { action: 'payment' });
  ok('14. Agenten-Werkzeug liefert denselben Link-Text wie der feste Weg', ex.ok && /keine IBAN/.test(ex.data.antwortText) && links[0].action === 'payment', JSON.stringify(ex).slice(0, 300));
  const ex2 = await Tools.execute(wa, 'cancel_contract', { contractId: '5001', cancelationReasonId: '1', cancelationDate: '2027-01-31' });
  ok('14a. cancel_contract auf WhatsApp wird abgewiesen (not_allowed)', ex2.ok === false && ex2.error === 'not_allowed');

  console.log(pass ? 'WA AUSBAU2 PASS' : 'WA AUSBAU2 FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
