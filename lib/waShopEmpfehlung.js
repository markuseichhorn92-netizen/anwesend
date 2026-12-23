'use strict';

/**
 * WhatsApp-Lena empfiehlt Shop-Produkte (A-0425).
 * -----------------------------------------------------------------------------
 * Fragt ein Mitglied im Chat nach Produkten (Protein, Kreatin, Vitamine …) oder passt
 * es zum Gespräch, schlägt Lena 1–3 VERFÜGBARE Produkte aus dem Fit-Inn-Shop vor:
 * Name, Kurzbeschreibung (geprüfter Satz, siehe lib/shopKatalog), Preis live aus
 * Shopify, Link zur Produktseite und – bei Produkten ohne Sortenwahl – direkter
 * Warenkorb-Link, beide mit UTM (utm_source=whatsapp&utm_medium=lena).
 *
 * Regeln:
 *  - Schalter WA_SHOP_EMPFEHLUNG=1 (Standard AUS). Aus = Werkzeug wird nicht angeboten.
 *  - Text wird HIER fest gebaut und unverändert gesendet – das Modell formuliert nichts
 *    zu Produkten (keine erfundenen Preise, keine Wirkversprechen).
 *  - Gesundheitsfragen (Beschwerden, Krankheit, Medikamente, Schwangerschaft …) → keine
 *    Produkte, Verweis auf Ärztin/Arzt und Trainer.
 *  - Nur als Antwort im laufenden Gespräch (das Mitglied hat geschrieben = 24-h-Fenster);
 *    es gibt keinen Versandweg ohne eingehende Nachricht.
 *  - Ungefragt („passend"): höchstens EIN Empfehlungsblock pro Thema und Mitglied in 24 h.
 */

const K = require('./shopKatalog');

function on() { return process.env.WA_SHOP_EMPFEHLUNG === '1'; }

// Geprüft am 18.12.2026 in Shopify (Lieferprofil „Allgemeines Profil", Standort ohne Abholung).
const VERSAND = 'Versand per DHL innerhalb Deutschlands 4,90 €, ab 50 € versandkostenfrei. Eine Abholung im Studio bietet der Shop nicht an.';
const HINWEIS = 'Nahrungsergänzung ersetzt keine abwechslungsreiche Ernährung.';
const GESUNDHEIT_TEXT = 'Bei gesundheitlichen Beschwerden, Krankheiten, Medikamenten, in der Schwangerschaft oder Stillzeit empfehle ich dir keine Produkte – bitte sprich das mit deiner Ärztin oder deinem Arzt ab. Fragen zu deinem Training beantworten dir unsere Trainer im Studio gern. 🙂';

// Themen: Treffer über Titel + Handle; prio = Reihenfolge der ersten Vorschläge (Teilstring des Handles).
const THEMEN = {
  protein: { re: /whey|protein|eiwei/i, prio: ['premium-whey-protein', 'clear-whey', 'starter-set'] },
  kreatin: { re: /kreatin/i, prio: ['kreatin-monohydrat-1000g', 'kreatin-monohydrat-geschmacksneutral', 'kreatin-monohydrat-180', 'kreatin-gummies'] },
  muskelaufbau: { re: /whey|protein|kreatin|eaa/i, prio: ['premium-whey-protein', 'kreatin-monohydrat-1000g', 'starter-set'] },
  booster: { re: /pre-workout|booster/i, prio: ['pre-workout'] },
  aminosaeuren: { re: /eaa|aminos|glutamin|lysin|tryptophan|taurin/i, prio: ['eaa-essentielle-aminosauren-kirsche', 'eaa-essentielle-aminosauren-brombeere', 'l-glutamin'] },
  getraenke: { re: /elektrolyte-pulver|clear-whey|eaa/i, prio: ['elektrolyte-pulver', 'clear-whey', 'eaa-essentielle'] },
  elektrolyte: { re: /elektrolyt/i, prio: ['elektrolyte-pulver-tropical', 'elektrolyte-pulver-strawberry', 'elektrolyt-komplex'] },
  vitamine: { re: /vitamin|multi/i, prio: ['multi-vitamin-und-mineral', 'vitamin-d3-k2', 'winter-set'] },
  magnesium: { re: /magnesium/i, prio: ['magnesium-4fach', 'magnesium-5fach', 'magnesium-komplex-shots'] },
  mineralstoffe: { re: /magnesium|zink|eisen|jod|elektrolyt/i, prio: ['magnesium-4fach', '25mg-zink', 'elektrolyt-komplex'] },
  kollagen: { re: /kollagen/i, prio: ['kollagen-hydrolysat-pulver', 'marine-kollagen-peptide', 'premium-kollagenhydrolysat'] },
  omega3: { re: /omega/i, prio: ['omega-3-max', 'omega-3-triglyceride'] },
  abend: { re: /melatonin|ashwagandha|magnesium|night|erholung/i, prio: ['erholungs-set', 'magnesium-4fach', 'ashwagandha-vitamin-b6-gummies'] },
  sets: { re: /-set\b|^set-|winter-set|erholungs-set|starter-set/i, prio: ['starter-set', 'erholungs-set', 'winter-set'] },
  kinder: { re: /kids/i, prio: ['multivitamin-gummies-kids', 'omega-3-gummies-kids'] },
};
const THEMA_KEYS = Object.keys(THEMEN);

// Gesundheitsfrage → keine Produkte (fitinn-content-rules: keine Heil-/Gesundheitsversprechen).
const GESUNDHEIT_RE = /schmerz|krank|medikament|tabletten? (nehm|einnehm)|schwanger|stillzeit|\bstille\b|blut(hoch)?druck|hochdruck|diabet|zucker(krank|wert)|\bherz|\bnieren?\b|\bleber\b|schilddr|allergi|unvertr[äa]glich|mangel|\barzt|ärzt|therapie|krebs|depress|schlafst[öo]r|verletz|entz[üu]nd|cholesterin|immunsystem|abwehrkr|heilt|heilen|gegen (erk[äa]ltung|grippe|corona|migr[äa]ne|kopfschmerz)|blutverd[üu]nn|operation|\b(knie|r[üu]cken|schulter|h[üu]fte|nacken|gelenke?|ellenbogen|handgelenk|fu(ß|ss)|kopf|bauch|magen)\w*\b.{0,25}\b(tut|tun)\b.{0,20}\bweh|\bweh\s?tut|\btut\b.{0,25}\bweh\b|bandscheibe|hexenschuss|arthrose|rheuma|asthma/i;
function gesundheit(text) { return GESUNDHEIT_RE.test(String(text || '')); }

// Produktwunsch erkennen (Weiche in waAssistant: am Concierge vorbei zum Aktions-Agenten).
const PRODUKT_RE = /(protein|eiwei(ß|ss)|whey|\bshakes?\b|kreatin|creatin|booster|pre.?workout|\beaa\b|aminos[äa]ure|glutamin|supplement|nahrungserg[äa]nzung|vitamin|magnesium|\bzink\b|omega.?3|kollagen|elektrolyt|\briegel|\bsnacks?\b|shaker|getr[äa]nke?\b|\bprodukte?n?\b)/i;
const FRAGE_RE = /empfiehl|empfehl|tipp|kaufen|bestellen|\blink\b|habt ihr|gibt.?s|gibt es|welche[snmr]?\b|was (soll|kann|nehm|brauch)|brauch|sollte ich|lohnt|im shop|aus dem shop|euer shop|eurem shop|vorschlag|\?/i;
const BESTELLUNG_RE = /bestellung|lieferung|\bpaket|sendung|tracking|geliefert|versandstatus|wo bleibt|retour|widerruf|zur[üu]ck(geben|senden|schicken)|storn/i;
function detect(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 600) return false;
  if (BESTELLUNG_RE.test(t)) return false;
  if (PB().on() && PB().detect(t)) return true;   // A-0495: Ziel + Hilfe-/Produktwort („Hast du Produkte zum Abnehmen?")
  if (/\bshop\b/i.test(t) && /empfiehl|empfehl|was gibt|habt ihr|produkt|kaufen/i.test(t)) return true;
  if (/(was|welche\w*) (soll|kann|sollte) ich .{0,25}(nehmen|einnehmen|supplementieren|kaufen)/i.test(t)) return true;
  return PRODUKT_RE.test(t) && FRAGE_RE.test(t);
}

// Ausdrücklicher Kauf-/Empfehlungswunsch (dann erzwingt waAgent das Werkzeug). Reine Wissensfragen
// („Wie viel Protein brauche ich am Tag?") bleiben beim Coach.
const EXPLIZIT_RE = /empfiehl|empfehl|kaufen|bestellen|\blink\b|habt ihr|im shop|aus dem shop|euer(em)? shop|im eurem shop|vorschl|welche[snmr]? .{0,30}(nehmen|kaufen|holen|bestellen)|was (soll|kann) ich .{0,30}(nehmen|kaufen)/i;
function explicit(text) { return detect(text) && (EXPLIZIT_RE.test(String(text || '')) || (PB().on() && PB().detect(text))); }
function PB() { return require('./waProduktberatung'); }
/** A-0495: wie explicit(), aber auch für Antworten mitten in einer laufenden Produktberatung (Ziel/Vorlieben-Antwort). */
async function wanted(text, memberId) { try { return explicit(text) || (PB().on() && await PB().aktiv(memberId)); } catch (e) { return false; } }

function norm(s) { return String(s || '').toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss'); }
const STOP = { der: 1, die: 1, das: 1, und: 1, mit: 1, fur: 1, ein: 1, eine: 1, ihr: 1, habt: 1, gibt: 1, im: 1, shop: 1, euer: 1, welche: 1, welches: 1, was: 1, ich: 1, mir: 1, von: 1, zum: 1, zur: 1 };
function tokens(s) { return norm(s).split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 3 && !STOP[w]; }); }

function prioIndex(t, p) { const i = (t ? t.prio : []).findIndex(function (h) { return p.handle.indexOf(h) >= 0; }); return i < 0 ? 99 : i; }

/** Kandidaten wählen (rein, ohne Netz). -> { treffer:[…verfügbar], ausverkauft:[…], suchtreffer:bool } */
function auswahl(produkte, o) {
  o = o || {};
  const list = (produkte || []).filter(function (p) { return p && !p.intern; });
  const t = THEMEN[o.thema] || null;
  let kand = [];
  let suchtreffer = false;
  const toks = tokens(o.suche);
  if (toks.length) {
    const scored = list.map(function (p) {
      const hay = norm(p.titel + ' ' + p.handle.replace(/-/g, ' '));
      return { p: p, s: toks.reduce(function (n, w) { return n + (hay.indexOf(w) >= 0 ? 1 : 0); }, 0) };
    }).filter(function (x) { return x.s > 0; });
    const best = scored.reduce(function (m, x) { return Math.max(m, x.s); }, 0);
    kand = scored.filter(function (x) { return x.s === best; }).map(function (x) { return x.p; });
    suchtreffer = kand.length > 0;
  }
  if (!kand.length && t) kand = list.filter(function (p) { return t.re.test(p.titel + ' ' + p.handle); });
  kand.sort(function (a, b) { return prioIndex(t, a) - prioIndex(t, b) || a.ab - b.ab; });
  return { treffer: kand.filter(function (p) { return p.verfuegbar; }), ausverkauft: kand.filter(function (p) { return !p.verfuegbar; }), suchtreffer: suchtreffer };
}

function euro(n) { return Number(n).toFixed(2).replace('.', ',') + ' €'; }

function block(p, i) {
  const da = p.varianten.filter(function (v) { return v.da; });
  const preise = da.map(function (v) { return v.preis; });
  const min = Math.min.apply(null, preise), max = Math.max.apply(null, preise);
  const lines = ['*' + (i + 1) + '. ' + p.titel + '* – ' + (min === max ? euro(min) : ('ab ' + euro(min)))];
  if (p.kurz) lines.push(p.kurz);
  const sorten = da.map(function (v) { return v.name; }).filter(function (n) { return n && n !== 'Default Title'; });
  if (sorten.length > 1) lines.push('Sorten: ' + sorten.join(', '));
  lines.push('👉 Ansehen & kaufen: ' + K.produktLink(p));
  if (da.length === 1) { const c = K.warenkorbLink(da[0].id); if (c) lines.push('🛒 Direkt in den Warenkorb: ' + c); }
  return lines.join('\n');
}

function text(gewaehlt, o) {
  o = o || {};
  const intro = o.ausverkauftName ? (o.ausverkauftName + ' ist im Shop gerade ausverkauft. Verfügbar ist zum Beispiel:')
    : (o.mix ? (o.ziel ? ('Passend zu deinem Ziel „' + o.ziel + '“ – ein paar Basics aus unserem Fit-Inn-Shop:') : 'Ein paar Basics aus unserem Fit-Inn-Shop:') : 'Passend aus unserem Fit-Inn-Shop:');
  const parts = [intro];
  gewaehlt.forEach(function (p, i) { parts.push(block(p, i)); });
  parts.push(VERSAND + ' ' + HINWEIS);
  if (o.mix) parts.push(MIX_SCHLUSS);
  return parts.join('\n\n');
}

// A-0473 (Markus 18.12. 22:52 „Was habt ihr für Supplements, die ich nehmen kann?“): allgemeine Frage ohne bestimmtes Produkt
// → kleiner Mix aus mehreren Themen, passend zu Ziel und Ernährungsweise aus dem Kennenlern-Profil (ganzheitlich), statt zwei Proteinen.
const THEMA_WORT = [
  ['protein', /protein|eiwei|whey|\bshakes?\b/i], ['kreatin', /kreatin|creatin/i], ['booster', /booster|pre.?workout/i],
  ['aminosaeuren', /\beaa\b|amino|glutamin/i], ['vitamine', /vitamin/i], ['magnesium', /magnesium/i], ['mineralstoffe', /\bzink\b|\beisen\b|\bjod\b|mineral/i],
  ['kollagen', /kollagen/i], ['omega3', /omega/i], ['elektrolyte', /elektrolyt/i], ['getraenke', /getr[äa]nk/i],
  ['abend', /schlaf|abend|erholung|regeneration|entspann/i], ['sets', /\bsets?\b|paket|bundle/i], ['kinder', /kinder|\bkids?\b/i],
];
function themaAusText(text) { const t = String(text || ''); const f = THEMA_WORT.find(function (x) { return x[1].test(t); }); return f ? f[0] : null; }
function generisch(text) { return !!String(text || '').trim() && !themaAusText(text); }
const MIX = {
  'Muskelaufbau': ['protein', 'kreatin', 'aminosaeuren'], 'Definieren': ['protein', 'kreatin', 'aminosaeuren'],
  'Abnehmen': ['protein', 'vitamine', 'magnesium'], 'Gewicht halten': ['protein', 'vitamine', 'magnesium'],
  'Ausdauer & Fitness': ['elektrolyte', 'magnesium', 'vitamine'], 'Gesundheit & Longevity': ['vitamine', 'omega3', 'magnesium'],
  'Stressabbau & Kopf frei': ['abend', 'magnesium', 'vitamine'],
};
const MIX_STANDARD = ['protein', 'kreatin', 'vitamine'];
const NICHT_VEGAN = ['protein', 'kollagen', 'omega3', 'sets'];   // Whey (Milch), Kollagen/Softgels tierisch
function mixThemen(profil) {
  profil = profil || {};
  let th = (MIX[profil.goal] || MIX_STANDARD).slice();
  if (profil.diet === 'vegan') th = th.filter(function (x) { return NICHT_VEGAN.indexOf(x) < 0; });
  ['kreatin', 'vitamine', 'magnesium', 'elektrolyte'].forEach(function (x) { if (th.length < 3 && th.indexOf(x) < 0) th.push(x); });
  return th.slice(0, 3);
}
function mixAuswahl(produkte, profil) {
  const out = [];
  mixThemen(profil).forEach(function (th) {
    const p = auswahl(produkte, { thema: th }).treffer.find(function (x) { return out.indexOf(x) < 0 && !(profil && profil.diet === 'vegan' && /whey|kollagen|gelatine|omega-3-max/i.test(x.handle)); });
    if (p) out.push(p);
  });
  return out;
}
const MIX_SCHLUSS = 'Sag mir gern, wofür genau du etwas suchst (z. B. Eiweiß, Regeneration oder Vitamine) – dann zeige ich dir gezielt mehr.';
async function profilLaden(memberId) {
  if (memberId == null) return null;
  try { return await require('./memberProfile').get(memberId); } catch (e) { return null; }
}

function nichtsText(o) {
  o = o || {};
  if (o.ausverkauftName) return o.ausverkauftName + ' ist im Shop gerade ausverkauft – schau gern später nochmal rein: ' + K.SHOP_URL + '/?' + K.UTM;
  return 'Zu genau dem habe ich im Fit-Inn-Shop gerade nichts Passendes gefunden – es gibt dort aber Protein, Kreatin, Aminosäuren, Elektrolyte, Vitamine, Mineralstoffe und Sets – hier ist alles: ' + K.SHOP_URL + '/?' + K.UTM;
}

// Pro Thema und Mitglied höchstens ein Block in 24 h (SET NX). Ohne Speicher: erlaubt.
async function ersteMalHeute(memberId, thema) {
  if (memberId == null) return true;
  try {
    const S = require('./store');
    if (!S.hasStore) return true;
    const r = await S.redisPipeline([['SET', 'wa:shoprec:' + String(memberId) + ':' + String(thema || 'x'), '1', 'EX', '86400', 'NX']]);
    return Array.isArray(r) && r[0] === 'OK';
  } catch (e) { return true; }
}

/**
 * o: { memberId, thema, suche, frage, anlass: 'frage'|'passend', anzahl, katalog? (Tests) }
 * -> { ok:true, direkt:true, antwortText, produkte:[handles], notiz } | { ok:false, message }
 */
async function empfehlen(o) {
  o = o || {};
  if (!on()) return { ok: false, message: 'Shop-Empfehlungen sind gerade aus.' };
  if (gesundheit(o.frage) || gesundheit(o.suche)) return { ok: true, direkt: true, antwortText: GESUNDHEIT_TEXT, produkte: [], notiz: 'Shop-Frage mit Gesundheitsbezug – keine Produkte, auf Arzt/Trainer verwiesen' };
  // A-0495: Produktberatung (Ziel → Produkte, 1–2 Fragen) übernimmt, wenn ein Ziel erkennbar ist oder eine Beratung läuft.
  // Schalter WA_PRODUKTBERATUNG=1 (Standard aus); ungefragt („passend") bleibt der bisherige Weg.
  if (o.anlass !== 'passend') {
    try { const pb = PB(); if (pb.on() && await pb.zustaendig(o)) { const r = await pb.beraten(Object.assign({}, o, { frage: o.frage || o.suche || '' })); if (r) return r; } } catch (e) { /* Rückfall: bisheriger Weg */ }
  }
  const thema = THEMA_KEYS.indexOf(String(o.thema || '')) >= 0 ? String(o.thema) : null;
  const passend = o.anlass === 'passend';
  const kat = o.katalog ? { ok: true, produkte: o.katalog } : await K.katalog();
  if (!kat.ok) return { ok: false, message: 'Der Shop ist gerade nicht abrufbar – hier geht es direkt hin: ' + K.SHOP_URL + '/?' + K.UTM };
  const a = auswahl(kat.produkte, { thema: thema, suche: o.suche });
  if (passend && !a.treffer.length) return { ok: false, message: 'Nichts Passendes verfügbar – nicht erwähnen.' };
  const erstes = await ersteMalHeute(o.memberId, thema || 'suche');
  if (passend && !erstes) return { ok: false, message: 'Zu diesem Thema wurden heute schon Produkte vorgeschlagen – nicht nochmal anbieten, normal weiterantworten.' };
  // A-0473: allgemeine Frage („Was habt ihr für Supplements?“) → Mix passend zu Ziel/Ernährungsweise
  if (!passend && !a.suchtreffer && generisch(o.frage)) {
    const profil = o.profil !== undefined ? o.profil : await profilLaden(o.memberId);
    const mix = mixAuswahl(kat.produkte, profil);
    if (mix.length >= 2) {
      const ziel = profil && profil.goal ? String(profil.goal) : '';
      return {
        ok: true, direkt: true, mix: true,
        antwortText: text(mix, { mix: true, ziel: ziel }),
        produkte: mix.map(function (p) { return p.handle; }),
        bilder: mix.map(function (p) { return p.bild; }).filter(Boolean),
        notiz: 'Shop-Basics empfohlen' + (ziel ? (' (Ziel ' + ziel + ')') : '') + ': ' + mix.map(function (p) { return p.titel; }).join(', '),
      };
    }
  }
  const n = Math.max(1, Math.min(3, Number(o.anzahl) || (passend ? 1 : 2)));
  let gewaehlt = a.treffer.slice(0, n);
  let ausverkauftName = null;
  if (a.suchtreffer && !a.treffer.length && a.ausverkauft.length) {
    // Gesuchtes Produkt ausverkauft → Hinweis + Alternativen aus dem Thema (falls vorhanden)
    ausverkauftName = a.ausverkauft[0].titel;
    gewaehlt = thema ? auswahl(kat.produkte, { thema: thema }).treffer.slice(0, n) : [];
  } else if (!gewaehlt.length && a.ausverkauft.length) {
    ausverkauftName = a.ausverkauft[0].titel;
  }
  if (!gewaehlt.length) return { ok: true, direkt: true, antwortText: nichtsText({ ausverkauftName: ausverkauftName }), produkte: [], notiz: 'Shop-Frage: nichts Verfügbares gefunden' };
  return {
    ok: true, direkt: true,
    antwortText: text(gewaehlt, { ausverkauftName: ausverkauftName }),
    produkte: gewaehlt.map(function (p) { return p.handle; }),
    bilder: gewaehlt.map(function (p) { return p.bild; }).filter(Boolean),
    notiz: 'Shop-Produkte empfohlen: ' + gewaehlt.map(function (p) { return p.titel; }).join(', '),
  };
}

const SYS_LINE = '– Shop-Empfehlungen (shop_products): Fragt das Mitglied nach Produkten aus dem Fit-Inn-Shop (Protein, Kreatin, Booster, Aminosäuren, Elektrolyte/Getränke, Vitamine, Magnesium, Kollagen, Omega-3, Sets …), rufe shop_products mit anlass="frage" auf (thema passend wählen, suche = genannter Produktname, sonst leer). Passt ein Produkt erkennbar zum Gespräch (z. B. Plan für Muskelaufbau), darfst du am Ende EINMAL kurz anbieten, passende Produkte aus dem Shop zu zeigen – shop_products erst nach „ja". Das Werkzeug schreibt den Text selbst; nenne nie eigene Preise, Produkte oder Wirkungen. Bei Beschwerden, Krankheit, Medikamenten oder Schwangerschaft keine Produkte, sondern Arzt/Trainer. Behaupte NIE, es gebe im Shop keine passenden Produkte (auch nicht zu Abnehmen, Energie, Schlaf, Fokus, Regeneration): der Shop hat über 70 Produkte, shop_products findet sie – bei jedem Ziel mit Produktbezug shop_products aufrufen (ziel = abnehmen | muskelaufbau | energie | regeneration | schlaf | fokus | vor_training | nach_training | ausdauer | immun | haut_haare | gelenke | zeitdruck | geschenk | kinder). Stellt das Werkzeug eine Rückfrage (Ziel, Vorlieben/Budget), gilt die Antwort des Mitglieds als nächster Aufruf von shop_products.';

module.exports = { on, detect, explicit, wanted, gesundheit, auswahl, generisch, themaAusText, mixThemen, mixAuswahl, MIX_SCHLUSS, empfehlen, text, block, nichtsText, THEMEN, THEMA_KEYS, VERSAND, GESUNDHEIT_TEXT, SYS_LINE, ersteMalHeute };
