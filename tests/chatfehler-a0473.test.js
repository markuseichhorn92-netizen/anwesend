'use strict';
// A-0473 (Markus 18.12. 22:52, Vorgang 49): „Was habt ihr für Supplements, die ich nehmen kann?“ → Shop-Werkzeug lief, die Über-Lena
// fiel wegen Drosselung aus, Preise galten als „Zusage“ → „Da möchte ich dir nichts Falsches sagen – ich kläre das kurz mit dem Team“.
// Jetzt: allgemeine Supplement-Frage → Mix passend zu Ziel/Ernährungsweise mit Kauf-Links; fester Shop-Text wird nie gestoppt;
// ein Prüf-Ausfall endet nie in der Team-Übergabe.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'FINN_AGENTS', 'WA_MITGLIEDSDATEN', 'WA_GANZHEITLICH', 'WA_UEBERLENA', 'WA_UEBERLENA_MS', 'WA_UEBERLENA_STICHPROBE', 'WA_UEBERLENA_MODELL',
  'WA_KENNENLERNEN', 'WA_PLAN_PROFIL', 'WA_ECHTE_KI', 'WA_ANTWORT_KNOEPFE', 'WA_VERWEISE'].forEach((k) => { delete process.env[k]; });
process.env.WA_SHOP_EMPFEHLUNG = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1212753500, firstName: 'Markus', lastName: 'Muster', dateOfBirth: '1993-01-01' };
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER });
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/studioHours.js', { fetchHours: async () => ({ available: true, openingHours: [], closingHours: [] }) });
const notes = []; const alerts = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o); return {}; }, alertTeam: async (m, v, g) => { alerts.push(g); return {}; }, reply: async () => ({}), appendSend: async () => ({}) });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null }); return { ok: true }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
inject('lib/waBetreuung.js', { turn: async () => ({ handled: false }) });
let conciergeGefragt = 0;
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async () => { conciergeGefragt++; return { handled: false }; } });

// Shop-Katalog wie im echten Shop (Auszug, Handles aus lib/data/shop-wissen.json)
const K = require('../lib/shopKatalog');
const node = (handle, title, variants) => ({ handle, title, productType: 'Produkt', tags: [], featuredImage: null,
  variants: { nodes: variants.map((v, i) => ({ id: 'gid://shopify/ProductVariant/' + (5852970000000 + handle.length * 10 + i), title: v[0], price: v[1], availableForSale: v[2] })) } });
const KAT = [
  node('premium-whey-protein-1-000g', 'Premium Whey Protein / Eiweiß · 1.000 g', [['Erdbeere', '39.90', true], ['Vanille', '39.90', true]]),
  node('clear-whey-protein-eistee', 'Clear Whey Protein Eistee - 500g', [['Ice Tea - Peach', '38.49', true], ['Ice Tea - Zitrone', '34.90', true]]),
  node('kreatin-monohydrat-1000g-doypack', 'Kreatin Monohydrat - 1000g Doypack', [['Default Title', '19.90', true]]),
  node('kreatin-monohydrat-180-vegane-tabletten', 'Kreatin Monohydrat - 180 vegane Tabletten', [['Default Title', '17.90', true]]),
  node('multi-vitamin-und-mineral-komplex-120-softgels', 'Multi Vitamin & Mineral Komplex - 120 Softgels', [['Default Title', '19.90', true]]),
  node('vitamin-d3-k2-1-700-tropfen-1-000-i-e-50ml', 'Vitamin D3 + K2 Tropfen', [['Default Title', '16.90', true]]),
  node('magnesium-4fach-komplex-60-vegane-tabletten', 'Magnesium 4-fach Komplex - 60 vegane Tabletten', [['Default Title', '12.90', true]]),
  node('eaa-essentielle-aminosauren-kirsche-500g', 'EAA Essentielle Aminosäuren Kirsche - 500g', [['Default Title', '29.90', true]]),
  node('elektrolyte-pulver-tropical-mango-300g', 'Elektrolyte Pulver Tropical Mango - 300g', [['Default Title', '27.90', true]]),
].map(K.view);
K.katalog = async () => ({ ok: true, produkte: KAT });

const AI = require('../lib/ai');
const UL = require('../lib/ueberLena');
const SE = require('../lib/waShopEmpfehlung');
const MP = require('../lib/memberProfile');
const WA = require('../lib/waAssistant');
const KV = require('../lib/finn/kv');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

let urteile = []; let script = [];
AI.hasAI = true;
AI.messagesRaw = async (opts) => {
  if (opts.tools && opts.tools[0] && opts.tools[0].name === 'urteil') {
    const u = urteile.shift();
    if (!u) throw new Error('Über-Lena ohne vorgegebenes Urteil gefragt');
    if (u.fehler) return { ok: false, error: u.fehler };
    return { ok: true, content: [{ type: 'tool_use', id: 'u1', name: 'urteil', input: u }] };
  }
  const r = script.shift(); if (!r) throw new Error('Lena-Modell darf hier nicht gefragt werden'); return r;
};
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true }), json: async () => ({ ok: true }) });
const req = { headers: { host: 'x.test' } };
const FRAGE = 'Was habt ihr für Supplements, die ich nehmen kann?';
async function log() { return (await KV.lrange(UL.LOG_KEY(UL.berlinTag()), 0, -1)).map((x) => (typeof x === 'string' ? JSON.parse(x) : x)).reverse(); }

(async () => {
  // ════════ A) Erkennung: genau Markus' Frage ════════
  ok(SE.detect(FRAGE) && SE.explicit(FRAGE), 'A Supplement-Frage = ausdrücklicher Produktwunsch (Shop-Werkzeug wird erzwungen)');
  ok(!SE.gesundheit(FRAGE), 'A „nehmen“ ist keine Gesundheitsfrage');
  ok(SE.generisch(FRAGE) && !SE.generisch('Welches Protein empfiehlst du?') && !SE.generisch('Habt ihr Magnesium?'), 'A allgemein vs. bestimmtes Produkt');

  // ════════ B) Empfehlung: Mix passend zum Ziel, mit Kauf-Links ════════
  let r = await SE.empfehlen({ anlass: 'frage', thema: 'protein', suche: 'Supplements', frage: FRAGE, profil: { goal: 'Abnehmen', diet: 'alles' }, katalog: KAT });
  ok(r.ok && r.direkt && r.mix && r.produkte.length === 3, 'B drei Vorschläge statt zwei Proteine: ' + (r.produkte || []).join(','));
  ok(r.produkte[0] === 'premium-whey-protein-1-000g' && /vitamin/.test(r.produkte[1]) && /magnesium/.test(r.produkte[2]), 'B Abnehmen → Eiweiß, Vitamine, Magnesium');
  ok(/Passend zu deinem Ziel „Abnehmen“/.test(r.antwortText), 'B ganzheitlich: Ziel aus dem Profil genannt');
  ok((r.antwortText.match(/👉 Ansehen & kaufen: https:\/\/shop\.fit-inn-trier\.de\/products\//g) || []).length === 3, 'B jeder Vorschlag mit Kauf-Link');
  ok(/🛒 Direkt in den Warenkorb: https:\/\/shop\.fit-inn-trier\.de\/cart\//.test(r.antwortText), 'B Warenkorb-Link bei Produkten ohne Sortenwahl');
  ok(/39,90 €/.test(r.antwortText) && /versandkostenfrei/.test(r.antwortText) && /ersetzt keine abwechslungsreiche Ernährung/.test(r.antwortText), 'B Live-Preis, Versand, Hinweis');
  ok(r.antwortText.indexOf(SE.MIX_SCHLUSS) > 0, 'B Angebot, gezielter weiterzusuchen');
  r = await SE.empfehlen({ anlass: 'frage', frage: FRAGE, profil: { goal: 'Muskelaufbau', diet: 'vegan' }, katalog: KAT });
  ok(r.mix && r.produkte.every((h) => !/whey|kollagen/.test(h)) && r.produkte.some((h) => /kreatin/.test(h)), 'B vegan → kein Whey: ' + r.produkte.join(','));
  r = await SE.empfehlen({ anlass: 'frage', frage: FRAGE, profil: null, katalog: KAT });
  ok(r.mix && r.produkte.length === 3 && /Ein paar Basics/.test(r.antwortText), 'B ohne Profil → Standard-Basics');
  r = await SE.empfehlen({ anlass: 'frage', thema: 'protein', frage: 'Welches Protein empfiehlst du?', profil: { goal: 'Abnehmen' }, katalog: KAT });
  ok(!r.mix && r.produkte.length === 2 && r.produkte.every((h) => /whey/.test(h)), 'B bestimmte Frage bleibt bei Protein (A-0425 unverändert)');
  r = await SE.empfehlen({ anlass: 'frage', frage: 'Welche Supplements soll ich bei Bluthochdruck nehmen?', katalog: KAT });
  ok(r.antwortText === SE.GESUNDHEIT_TEXT, 'B Gesundheitsfrage weiter → Arzt/Trainer, keine Produkte');

  // ════════ C) Über-Lena: Ausfall endet nie in „kläre mit Team“ ════════
  process.env.WA_UEBERLENA = 'an';
  const SHOPTEXT = (await SE.empfehlen({ anlass: 'frage', frage: FRAGE, profil: { goal: 'Abnehmen' }, katalog: KAT })).antwortText;
  ok(UL.versprechen(SHOPTEXT), 'C Shop-Text enthält Preise (galt bisher als „Zusage“)');
  UL.beginTurn(MEMBER.id, { frage: FRAGE });
  urteile = [{ fehler: 'ThrottlingException' }, { fehler: 'ThrottlingException' }];
  let p = await UL.pruefe({ memberId: MEMBER.id, vorgangId: '49', text: SHOPTEXT, author: 'Lena', fest: 'shop' });
  ok(p.text === SHOPTEXT && !p.stopp && p.aktion === 'ausfall_durch', 'C fester Shop-Text bei Drosselung unverändert raus');
  urteile = [{ ergebnis: 'STOPP', punkt: 'c', grund: 'Produkte' }];
  p = await UL.pruefe({ memberId: MEMBER.id, vorgangId: '49', text: SHOPTEXT, author: 'Lena', fest: 'shop' });
  ok(p.text === SHOPTEXT && !p.stopp, 'C fester Shop-Text auch bei Modell-STOPP nicht gestoppt');
  UL.beleg(MEMBER.id, 'shop_products', { anlass: 'frage' }, { ok: true, direkt: true, antwortText: SHOPTEXT });
  urteile = [{ fehler: 'zeit' }];
  p = await UL.pruefe({ memberId: MEMBER.id, vorgangId: '49', text: 'Das Premium Whey kostet 39,90 €.', author: 'Lena' });
  ok(p.text === 'Das Premium Whey kostet 39,90 €.' && p.aktion === 'ausfall_beleg', 'C Ausfall, aber Werkzeug-Beleg im Zug → Original');
  UL.endTurn(MEMBER.id);
  UL.beginTurn(MEMBER.id, { frage: 'Kann ich morgen um 18 Uhr kommen?' });
  urteile = [{ fehler: 'zeit' }];
  p = await UL.pruefe({ memberId: MEMBER.id, vorgangId: '49', text: 'Abends ist es bei uns meistens ruhiger. Ich habe dich für morgen 18 Uhr eingetragen.', author: 'Lena' });
  ok(p.text === 'Abends ist es bei uns meistens ruhiger.' && p.aktion === 'ausfall_gekuerzt' && !p.stopp, 'C unbelegte Zusage-Sätze fallen weg, Rest geht raus: ' + p.text);
  urteile = [{ fehler: 'zeit' }];
  p = await UL.pruefe({ memberId: MEMBER.id, vorgangId: '49', text: 'Ich habe dich eingetragen.', author: 'Lena' });
  ok(p.text === UL.AUSFALL_TEXT && !/team/i.test(p.text) && !p.stopp, 'C nur Zusage → ehrliche Bitte, nochmal zu fragen (nie „kläre mit Team“)');
  UL.endTurn(MEMBER.id);
  ok(alerts.length === 0, 'C kein Team-Alarm bei Ausfall');

  // ════════ D) Ganzer Weg mit genau Markus' Frage (Drosselung wie am 18.12. 22:52) ════════
  await MP.save(MEMBER.id, { goal: 'Abnehmen', diet: 'alles' });
  sent.length = 0; notes.length = 0; alerts.length = 0;
  await MR.store.redisPipeline([['DEL', UL.LOG_KEY(UL.berlinTag())]]);
  script = [toolUse('shop_products', { anlass: 'frage', thema: 'protein', suche: 'Supplements' })];
  urteile = [{ fehler: 'ThrottlingException' }, { fehler: 'ThrottlingException' }];
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: '4915100000000', text: FRAGE, id: 'm1' }, vorgang: { id: '49', messages: [] } });
  const raus = sent.map((s) => s.text).join('\n---\n');
  ok(conciergeGefragt === 0, 'D Produktwunsch geht am Concierge vorbei');
  ok(sent.length === 1 && /Passend zu deinem Ziel „Abnehmen“/.test(raus) && /Ansehen & kaufen/.test(raus), 'D Mitglied bekommt die Shop-Empfehlung: ' + raus.slice(0, 160));
  ok(raus.indexOf(UL.STOPP_TEXT) < 0 && !/kläre das kurz mit dem Team/.test(raus), 'D kein „kläre das kurz mit dem Team“');
  ok(alerts.length === 0 && notes.every((x) => !/gestoppt/.test(x.text)), 'D keine Stopp-Notiz, kein Team-Alarm');
  const L = await log();
  ok(L.length === 1 && L[0].ergebnis === 'AUSFALL' && L[0].fest === 'shop' && L[0].gesendet === 'vorher', 'D Protokoll: Ausfall, fester Shop-Text, Original gesendet: ' + JSON.stringify(L.map((x) => [x.ergebnis, x.fest, x.gesendet])));

  console.log('chatfehler-a0473: ' + n + ' ✓');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
