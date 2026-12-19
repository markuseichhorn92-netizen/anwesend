'use strict';
// A-0425: WhatsApp-Lena empfiehlt Shop-Produkte (lib/waShopEmpfehlung.js + lib/shopKatalog.js + Werkzeug shop_products
// in lib/waAgent.js + Weiche in lib/waAssistant.js). Kein Netz: Katalog aus Testdaten, KI und Speicher nachgebaut.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const K = require('../lib/shopKatalog');
const SE = require('../lib/waShopEmpfehlung');
const AI = require('../lib/ai');
const M = require('../lib/members');
const S = require('../lib/store');
const WAAgent = require('../lib/waAgent');
const R = require('./_memredis').create();

let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const node = (handle, title, variants) => ({ handle: handle, title: title, productType: 'Produkt', tags: [], featuredImage: { url: 'https://cdn.shopify.com/s/files/x/' + handle + '.jpg' },
  variants: { nodes: variants.map((v, i) => ({ id: 'gid://shopify/ProductVariant/' + (5852970000000 + handle.length * 10 + i), title: v[0], price: v[1], availableForSale: v[2] })) } });
const KAT = [
  node('premium-whey-protein-1-000g', 'Premium Whey Protein / Eiweiß · 1.000 g', [['Erdbeere', '39.90', true], ['Vanille', '39.90', true], ['Cookies', '39.90', false]]),
  node('clear-whey-protein-eistee', 'Clear Whey Protein Eistee - 500g', [['Ice Tea - Peach', '38.49', true], ['Ice Tea - Zitrone', '34.90', true]]),
  node('starter-set-whey-protein-kreatin-monohydrat', 'Starter-Set: Whey Protein + Kreatin Monohydrat', [['Erdbeere', '57.90', true]]),
  node('kreatin-monohydrat-1000g-doypack', 'Kreatin Monohydrat - 1000g Doypack', [['Default Title', '19.90', true]]),
  node('kreatin-gummies-90-stk', 'Kreatin Gummies - 90 Stk.', [['Default Title', '22.90', false]]),
  node('eisen-vitamin-c-120-vegane-tabletten', 'Eisen + Vitamin C - 120 vegane Tabletten', [['Default Title', '15.90', false]]),
  node('gutschein', 'Fit-Inn Gutschein', [['25 €', '25.00', true]]),
  node('elektrolyte-pulver-tropical-mango-300g', 'Elektrolyte Pulver Tropical Mango - 300g', [['Default Title', '27.90', true]]),
].map(K.view);

(async () => {
  // ── Katalog-Ansicht ──
  ok(KAT.every(Boolean), 'Shopify-Knoten → Ansicht');
  ok(KAT[0].kurz && /Eiweiß/.test(KAT[0].kurz), 'Kurztext aus geprüftem Wissen (nicht aus Shopify-Beschreibung)');
  ok(KAT[6].intern === true, 'Gutschein ist intern');
  ok(K.warenkorbLink('58529736819031') === 'https://shop.fit-inn-trier.de/cart/58529736819031:1?utm_source=whatsapp&utm_medium=lena&utm_campaign=lena_empfehlung', 'Warenkorb-Link mit UTM');
  ok(K.warenkorbLink('abc') === null, 'kaputte Varianten-ID → kein Link');
  ok(K.view({ handle: '../x', variants: { nodes: [] } }) === null, 'unsicherer Handle verworfen');

  // ── Schalter ──
  delete process.env.WA_SHOP_EMPFEHLUNG;
  ok(!SE.on(), 'Standard AUS');
  ok((await SE.empfehlen({ anlass: 'frage', thema: 'protein', katalog: KAT })).ok === false, 'aus → keine Empfehlung');
  process.env.WA_SHOP_EMPFEHLUNG = '1';

  // ── Erkennung ──
  ok(SE.detect('Welches Protein empfiehlst du?') && SE.explicit('Welches Protein empfiehlst du?'), 'Produktfrage erkannt + ausdrücklich');
  ok(SE.detect('Habt ihr Kreatin?') && SE.explicit('Habt ihr Kreatin?'), 'Habt ihr … erkannt');
  ok(SE.detect('Wie viel Protein brauche ich am Tag?') && !SE.explicit('Wie viel Protein brauche ich am Tag?'), 'Wissensfrage: kein Werkzeugzwang');
  ok(!SE.detect('Wo bleibt meine Bestellung?') && !SE.detect('Ich möchte mein Paket zurückschicken'), 'Bestellung/Retoure bleibt bei shop_orders');
  ok(!SE.detect('Hallo Lena') && !SE.detect('Wann habt ihr Weihnachten offen?'), 'normale Nachrichten nicht erkannt');

  // ── 1 Frage → Empfehlung ──
  let r = await SE.empfehlen({ anlass: 'frage', thema: 'protein', frage: 'Welches Protein empfiehlst du?', katalog: KAT });
  ok(r.ok && r.direkt && r.produkte[0] === 'premium-whey-protein-1-000g' && r.produkte.length === 2, 'Protein → Whey zuerst, 2 Vorschläge');
  ok(/39,90 €/.test(r.antwortText) && /Sorten: Erdbeere, Vanille\n/.test(r.antwortText), 'Live-Preis + nur verfügbare Sorten');
  ok(r.antwortText.indexOf('https://shop.fit-inn-trier.de/products/premium-whey-protein-1-000g?utm_source=whatsapp&utm_medium=lena') > 0, 'Produktlink mit UTM');
  ok(!/Warenkorb/.test(r.antwortText.split('\n\n')[1]), 'mit Sortenwahl kein Direkt-Warenkorb');
  ok(/ab 34,90 €/.test(r.antwortText), 'unterschiedliche Preise → „ab"');
  ok(/4,90 €, ab 50 € versandkostenfrei\. Eine Abholung im Studio bietet der Shop nicht an\./.test(r.antwortText), 'Versand/Abholung laut Shop');
  ok(!/Muskelmasse|wirkt|hilft gegen|heilt|stärkt/i.test(r.antwortText), 'keine Wirkversprechen');
  r = await SE.empfehlen({ anlass: 'frage', thema: 'kreatin', katalog: KAT });
  ok(r.produkte[0] === 'kreatin-monohydrat-1000g-doypack' && /🛒 Direkt in den Warenkorb: https:\/\/shop\.fit-inn-trier\.de\/cart\/\d+:1\?utm_source=whatsapp&utm_medium=lena/.test(r.antwortText), 'ohne Sorten → Warenkorb-Link');
  ok(r.produkte.indexOf('kreatin-gummies-90-stk') < 0, 'ausverkauft nie empfohlen');
  r = await SE.empfehlen({ anlass: 'frage', thema: 'muskelaufbau', anzahl: 9, katalog: KAT });
  ok(r.produkte.length === 3, 'höchstens 3');
  r = await SE.empfehlen({ anlass: 'frage', thema: 'sets', katalog: KAT });
  ok(r.produkte.indexOf('gutschein') < 0, 'Gutschein nie');

  // ── 2 ausverkauft ──
  r = await SE.empfehlen({ anlass: 'frage', thema: 'kreatin', suche: 'Kreatin Gummies', katalog: KAT });
  ok(/^Kreatin Gummies - 90 Stk\. ist im Shop gerade ausverkauft/.test(r.antwortText) && r.produkte[0] === 'kreatin-monohydrat-1000g-doypack', 'ausverkauft → Hinweis + verfügbare Alternative');
  r = await SE.empfehlen({ anlass: 'frage', suche: 'Eisen Vitamin C', katalog: KAT });
  ok(/ausverkauft/.test(r.antwortText) && r.produkte.length === 0, 'ausverkauft ohne Alternative → nur Hinweis');

  // ── 3 unbekannt ──
  r = await SE.empfehlen({ anlass: 'frage', suche: 'Trainingshandschuhe', katalog: KAT });
  ok(r.ok && r.produkte.length === 0 && /gerade nichts/.test(r.antwortText) && /shop\.fit-inn-trier\.de\/\?utm_source=whatsapp/.test(r.antwortText), 'unbekannt → ehrlich + Shop-Link, nichts erfunden');

  // ── 4 Gesundheitsfrage ──
  for (const q of ['Was soll ich gegen Kopfschmerzen nehmen?', 'Ich bin schwanger, welches Protein?', 'Ich nehme Blutdruck-Medikamente, darf ich Kreatin?']) {
    r = await SE.empfehlen({ anlass: 'frage', thema: 'kreatin', frage: q, katalog: KAT });
    ok(r.antwortText === SE.GESUNDHEIT_TEXT && r.produkte.length === 0, 'Gesundheit → Arzt/Trainer, keine Produkte: ' + q);
  }
  ok(SE.gesundheit('Ich habe Bluthochdruck, welches Magnesium kann ich nehmen?') && SE.gesundheit('Ich habe Herzprobleme') && SE.gesundheit('Eisenmangel – was hilft?'), 'Trockenlauf-Fund: Bluthochdruck/Herz/Mangel erkannt');
  ok(!SE.gesundheit('Ich trainiere auf Muskelaufbau – was soll ich nehmen?') && !SE.gesundheit('Habt ihr Leberwurst-Geschmack?'), 'Trockenlauf-Fund: „trainiere" ist keine Nierenfrage');
  ok(/Trainer/.test(SE.GESUNDHEIT_TEXT) && /Ärztin oder deinem Arzt/.test(SE.GESUNDHEIT_TEXT), 'Verweis Arzt + Trainer');

  // ── 5 ungefragt höchstens 1× pro Thema (Speicher) ──
  const realHas = S.hasStore, realPipe = S.redisPipeline;
  S.hasStore = true; S.redisPipeline = R.store.redisPipeline;
  r = await SE.empfehlen({ memberId: 77, anlass: 'passend', thema: 'kreatin', katalog: KAT });
  ok(r.ok && r.produkte.length === 1, 'passend: 1 Vorschlag');
  r = await SE.empfehlen({ memberId: 77, anlass: 'passend', thema: 'kreatin', katalog: KAT });
  ok(r.ok === false && /schon/.test(r.message), 'passend 2× gleiches Thema → abgelehnt');
  r = await SE.empfehlen({ memberId: 77, anlass: 'frage', thema: 'kreatin', katalog: KAT });
  ok(r.ok && r.produkte.length, 'ausdrückliche Frage wird trotzdem beantwortet');
  ok(R.S.has('wa:shoprec:77:kreatin'), 'Marke wa:shoprec:<id>:<thema>');
  S.hasStore = realHas; S.redisPipeline = realPipe;

  // ── 6 Katalog-Cache (30 Min) ──
  K._reset(); K._set(KAT.slice(0, 2), Date.now());
  let kk = await K.katalog();
  ok(kk.ok && kk.produkte.length === 2, 'Cache wird genutzt');
  K._reset();
  const saved = { a: process.env.SHOPIFY_SHOP, b: process.env.SHOPIFY_CLIENT_ID, c: process.env.SHOPIFY_CLIENT_SECRET };
  delete process.env.SHOPIFY_SHOP; delete process.env.SHOPIFY_CLIENT_ID; delete process.env.SHOPIFY_CLIENT_SECRET;
  kk = await K.katalog();
  ok(!kk.ok && kk.error === 'not_configured', 'ohne Zugang kein Katalog');
  r = await SE.empfehlen({ anlass: 'frage', thema: 'protein' });
  ok(r.ok === false && /nicht abrufbar/.test(r.message), 'Shop weg → ehrliche Meldung');
  K._set(KAT, Date.now() - K.CACHE_MS - 1000);
  kk = await K.katalog();
  ok(kk.ok && kk.alt === true, 'abgelaufener Cache bleibt Rückfall (≤ 6 h)');
  if (saved.a) process.env.SHOPIFY_SHOP = saved.a;
  if (saved.b) process.env.SHOPIFY_CLIENT_ID = saved.b;
  if (saved.c) process.env.SHOPIFY_CLIENT_SECRET = saved.c;
  K._reset(); K._set(KAT, Date.now());

  // ── 7 Einbau waAgent ──
  AI.hasAI = true; M.createSession = async () => 'tok'; M.destroySession = async () => {};
  const calls = []; let script = [];
  AI.messagesRaw = async (o) => { calls.push(o); return script.shift(); };
  const req = { headers: { host: 'x.test' } };
  script = [{ ok: true, content: [{ type: 'tool_use', id: 't1', name: 'shop_products', input: { anlass: 'frage', thema: 'protein' } }] }];
  let a = await WAAgent.tryAction({ req, memberId: 5, question: 'Welches Protein empfiehlst du mir?', history: [], health: false, verified: true });
  ok(calls[0].tool_choice && calls[0].tool_choice.name === 'shop_products', 'ausdrücklicher Wunsch erzwingt shop_products');
  ok(calls[0].tools.some((t) => t.name === 'shop_products') && /shop_products/.test(calls[0].system), 'Werkzeug + Regel im Systemtext');
  ok(a.handled && a.text.indexOf('Passend aus unserem Fit-Inn-Shop') === 0 && calls.length === 1, 'fester Text direkt gesendet, kein zweiter Modell-Schritt');
  calls.length = 0; script = [{ ok: true, content: [{ type: 'text', text: 'Hi' }] }];
  a = await WAAgent.tryAction({ req, memberId: 5, question: 'Wie lange läuft mein Vertrag?', history: [], health: false, verified: true });
  ok(!calls[0].tool_choice && a.handled === false, 'anderes Thema unverändert');
  delete process.env.WA_SHOP_EMPFEHLUNG; calls.length = 0; script = [{ ok: true, content: [{ type: 'text', text: 'Hi' }] }];
  a = await WAAgent.tryAction({ req, memberId: 5, question: 'Welches Protein empfiehlst du mir?', history: [], health: false, verified: true });
  ok(!calls[0].tool_choice && !calls[0].tools.some((t) => t.name === 'shop_products') && !/shop_products/.test(calls[0].system), 'Schalter aus = Werkzeug weg, wie vorher');

  // ── 8 Weiche waAssistant + Daten ──
  const asst = fs.readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  ok(/shopWish = SE\.on\(\) && \(SE\.detect\(text\)/.test(asst) && /&& !shopWish\) \{/.test(asst), 'Produktwunsch geht am Concierge vorbei');
  ok(fs.existsSync(path.join(ROOT, 'lib/data/shop-wissen.json')), 'Kurztexte liegen im Repo');
  console.log('wa-shop-empfehlung: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
