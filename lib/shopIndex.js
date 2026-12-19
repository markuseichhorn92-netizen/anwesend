'use strict';

/**
 * Shop-Index für die Produktberatung (A-0495).
 * -----------------------------------------------------------------------------
 * Baut aus dem Live-Katalog (lib/shopKatalog: Produkte, Varianten, Preise, Verfügbarkeit, Collections, Beschreibung) und der
 * kuratierten Ziel-Zuordnung (lib/data/shop-ziele.json) einen Index „Ziel → Produkte":
 *   - kuratiert: Reihenfolge und Begründungssatz je Ziel (nur zugelassene EU-Claims oder neutrale Beschreibung)
 *   - automatisch: neue/ungelistete Produkte kommen über Stichwörter im TITEL (nie aus der Marketing-Beschreibung) hinten dazu
 *   - Eigenschaften: vegan (nur wenn sicher), Koffein, Milch/Fisch, Set, Kinder, Form, Paket-Rabatt-Collection
 * Jeder Begründungstext läuft durch pruefeText() (Markenregeln aus dem Shop-Berater: keine Heilversprechen, keine Abnehm-Garantien,
 * keine Fettverbrennung, Wirkaussagen nur wörtlich aus der Claim-Liste). Nicht bestandene Texte werden verworfen (nie ausgeliefert).
 * Preise/Links stammen immer aus dem Katalog, nie aus diesem Index.
 */

const K = require('./shopKatalog');

let DATA = { ziele: {}, eigenschaften: {}, erlaubte_claims: [] };
try { DATA = require('./data/shop-ziele.json'); } catch (e) { /* ohne Datei: nur automatische Zuordnung */ }

const ZIELE = Object.keys(DATA.ziele || {});

// ── Markenregeln (Port von /docker/shop-berater/regeln.mjs, A-0303) ──
const VERBOTEN = [
  [/\b(heilt|heilen|heilung|heilend|kuriert|therapiert)\b/i, 'Heilversprechen'],
  [/\bbehandelt\b/i, 'Heilversprechen'],
  [/\b(diagnose|diagnostizier)/i, 'Diagnose'],
  [/\b(beugt\b.*\bvor|vorbeug|verhindert|schützt vor)/i, 'Vorbeugung von Krankheiten'],
  [/\b(hilft|wirkt|ideal|gut)\s+(gegen|bei)\s+(krebs|diabetes|depression|burn-?out|angst|arthrose|arthritis|bluthochdruck|cholesterin|covid|corona|grippe|erkältung|migräne|schlafstörung|schlaflosigkeit|entzündung|infekt|krankheit|haarausfall|akne|übergewicht|adipositas|krämpfe)/i, 'Krankheitsbezug'],
  [/\b(hilft|wirkt)\s+gegen\b/i, 'Wirkversprechen'],
  [/\b(garantiert|wundermittel|sofortige wirkung|100 ?% wirksam|klinisch bewiesen|wissenschaftlich bewiesen)\b/i, 'Übertreibung'],
  [/\b(fettverbrenn|fett verbrennt|entgiftet|entgiftung|detox|stärkt (das|dein) immunsystem|immunsystem stärken|boostet)/i, 'nicht zugelassene Wirkaussage'],
  // Abnehm-Versprechen (A-0495, Markus-Regel „unterstützt statt macht schlank")
  [/\b(macht|machen|werden)\s+(dich\s+)?schlank|schlank (werden|machen)|\bkilos?\b.{0,20}(purzel|verlier|weg)|purzeln|abnehm(hilfe|mittel|pille|wunder)|fettkiller|fettburner|fat.?burner|appetitz[üu]gler|hungerkiller|hormonell|stoffwechsel.{0,20}(ankurbel|beschleunig)|ohne (sport|di[äa]t|training)\b.{0,20}abnehm|garantiert.{0,20}abnehm|schneller abnehm/i, 'Abnehm-Versprechen'],
  [/\bupfit\b/i, 'Wettbewerber'],
];
const WIRKVERB = /\btr(ägt|agen)\b.*\bbei\b|\bbeiträgt\b|\bbeitragen\b|\berhöht die\b|\bverkürz|\bunterstütz|\bfördert\b|\bverbessert\b|\bsteigert\b|\bstärkt\b|\bist wichtig für\b/i;
const VERNEINT = /\b(kein\w*|nicht|nichts|niemals|ohne)\b/i;

function saetze(t) { return String(t || '').split(/(?<=[.!?])\s+|\n+/).map(function (s) { return s.trim(); }).filter(Boolean); }
function norm(s) { return String(s || '').toLowerCase().replace(/[„“"'’]/g, '').replace(/\s+/g, ' ').replace(/[.!]+$/, '').trim(); }

const CLAIM_SAETZE = new Set([].concat.apply([], (DATA.erlaubte_claims || []).map(function (c) { return saetze(c).map(norm); })));

/** -> Liste der Verstöße (leer = ok). Wirkaussagen im Claim-Stil müssen WÖRTLICH ein Satz einer zugelassenen Aussage sein. */
function pruefeText(text) {
  const fehler = [];
  saetze(text).forEach(function (s) {
    VERBOTEN.forEach(function (v) {
      if (v[0].test(s) && !(VERNEINT.test(s) && v[1] !== 'Wettbewerber')) fehler.push(v[1] + ': „' + (s.match(v[0]) || [''])[0] + '“');
    });
    if (WIRKVERB.test(s) && !CLAIM_SAETZE.has(norm(s))) fehler.push('Wirkaussage nicht wörtlich: „' + s + '“');
  });
  return fehler;
}

// ── Eigenschaften ──
function enthaelt(handle, liste) { return (liste || []).some(function (x) { return handle.indexOf(x) >= 0; }); }
function eigenschaften(p) {
  const E = DATA.eigenschaften || {};
  const h = p.handle;
  const nichtVegan = enthaelt(h, E.nicht_vegan);
  const vegan = !nichtVegan && (/vegan/i.test(p.titel + ' ' + h) || enthaelt(h, E.vegan_extra));
  let form = '';
  const F = E.form || {};
  Object.keys(F).forEach(function (k) { if (!form && enthaelt(h, F[k])) form = k; });
  return {
    vegan: vegan,
    koffein: enthaelt(h, E.koffein),
    milch: enthaelt(h, E.milch),
    fisch: enthaelt(h, E.fisch),
    set: enthaelt(h, E.sets),
    kinder: enthaelt(h, E.kinder),
    form: form,
    paket: (p.collections || []).indexOf('paket-rabatt') >= 0 && !enthaelt(h, E.sets) && !/whey/.test(h),   // Paket-Baukasten: ohne Whey und Sets
  };
}

// ── Automatische Zuordnung über TITEL-Stichwörter (neue Produkte erscheinen so ohne Handarbeit) ──
const AUTO = {
  muskelaufbau: /whey|protein|eaa|kreatin|glutamin|aminos/i,
  nach_training: /whey|protein|eaa|elektrolyt/i,
  vor_training: /pre-workout|booster|kreatin|eaa/i,
  ausdauer: /elektrolyt/i,
  schlaf: /melatonin|tryptophan|night|erholung/i,
  energie: /ginseng|eisen|coenzym|vita-complete|b12/i,
  regeneration: /magnesium|elektrolyt|erholung/i,
  immun: /vitamin-d|vitamin c|zink|holunder|shield|winter|propolis/i,
  haut_haare: /kollagen|biotin|collagen/i,
  gelenke: /glucosamin|chondroitin|msm|curcuma/i,
  kinder: /kids|kinder/i,
  zeitdruck: /gummies|shots|tabletten/i,
  geschenk: /-set\b|^set-|winter-set|erholungs-set|starter-set/i,
};

/** Aus Katalog-Ansichten (K.view) den Index bauen. -> { stand, produkte, byHandle, ziele:{key:{name,hinweis,eintraege:[{p,grund,quelle}]}}, warnungen, sammlungen } */
function bauen(katalog, o) {
  o = o || {};
  const warnungen = [];
  const produkte = (katalog || []).filter(function (p) { return p && !p.intern; });
  const byHandle = {};
  produkte.forEach(function (p) { p.eig = eigenschaften(p); byHandle[p.handle] = p; });
  const ziele = {};
  ZIELE.forEach(function (key) {
    const z = DATA.ziele[key];
    const eintraege = [];
    const schon = {};
    (z.produkte || []).forEach(function (e) {
      const hits = produkte.filter(function (p) { return p.handle.indexOf(e[0]) >= 0 && !schon[p.handle]; });
      if (!hits.length) { warnungen.push('kuratiert ohne Produkt: ' + key + ' → ' + e[0]); return; }
      const fehler = pruefeText(e[1]);
      if (fehler.length) { warnungen.push('Begründung verworfen (' + key + '/' + e[0] + '): ' + fehler.join('; ')); return; }
      hits.forEach(function (p) { schon[p.handle] = 1; eintraege.push({ p: p, grund: e[1], quelle: 'kuratiert' }); });
    });
    // automatisch ergänzte Produkte kommen hinten dazu; Begründung = geprüfter Kurzsatz aus dem Shop-Wissen (falls vorhanden)
    if (AUTO[key]) {
      produkte.forEach(function (p) {
        if (schon[p.handle] || !AUTO[key].test(p.titel + ' ' + p.handle)) return;
        const kurz = p.kurz && !pruefeText(p.kurz).length ? p.kurz : '';
        eintraege.push({ p: p, grund: kurz, quelle: 'automatisch' });
      });
    }
    ziele[key] = { name: z.name, hinweis: z.hinweis, eintraege: eintraege };
  });
  const sammlungen = {};
  produkte.forEach(function (p) { (p.collections || []).forEach(function (c) { sammlungen[c] = 1; }); });
  return { stand: o.stand || Date.now(), produkte: produkte, byHandle: byHandle, ziele: ziele, warnungen: warnungen, sammlungen: Object.keys(sammlungen) };
}

// Collection je Ziel für den Rückfall-Link (Handles gegen Live-Collections geprüft 19.12.2026; sonst „all")
const SAMMLUNG = {
  abnehmen: 'proteine-muskelaufbau', muskelaufbau: 'proteine-muskelaufbau', nach_training: 'proteine-muskelaufbau', vor_training: 'performance-training',
  ausdauer: 'performance-training', energie: 'vitamine-mineralstoffe', regeneration: 'winter-schlaf-leistung', schlaf: 'winter-schlaf-leistung',
  fokus: 'performance-training', immun: 'immunsystem-wohlbefinden', haut_haare: 'beauty-anti-aging', gelenke: 'immunsystem-wohlbefinden',
  zeitdruck: 'gummies-sortiment', geschenk: 'pakete', kinder: 'gummies-sortiment', allgemein: 'all',
};
function sammlungFuer(idx, key) {
  const h = SAMMLUNG[key] || 'all';
  return (idx && idx.sammlungen.indexOf(h) >= 0) ? h : 'all';
}

// Index im Speicher: wird mit dem Katalog (30 Min Cache, Rückfall 6 h) neu gebaut; Erstlauf/Tageslauf über holen({frisch:true}).
let _idx = null, _idxAt = 0;
async function holen(o) {
  o = o || {};
  if (o.katalog) return bauen(o.katalog);   // Tests
  const kat = await K.katalog({ frisch: o.frisch === true });
  if (!kat.ok) return null;
  if (_idx && _idxAt === kat.stand) return _idx;
  _idx = bauen(kat.produkte, { stand: kat.stand });
  _idxAt = kat.stand;
  return _idx;
}
function _reset() { _idx = null; _idxAt = 0; }

/** Tageslauf/Erstlauf: Katalog frisch holen, Index bauen, Kennzahlen zurückgeben (für live.sh und den Wächter). */
async function tagesLauf() {
  const idx = await holen({ frisch: true });
  if (!idx) return { ok: false, error: 'katalog_nicht_abrufbar' };
  const je = {};
  Object.keys(idx.ziele).forEach(function (k) { je[k] = idx.ziele[k].eintraege.filter(function (e) { return e.p.verfuegbar; }).length; });
  return { ok: true, stand: new Date(idx.stand).toISOString(), produkte: idx.produkte.length, verfuegbar: idx.produkte.filter(function (p) { return p.verfuegbar; }).length,
    vegan: idx.produkte.filter(function (p) { return p.eig.vegan; }).length, sammlungen: idx.sammlungen.length, jeZiel: je, warnungen: idx.warnungen };
}

module.exports = { bauen, holen, tagesLauf, pruefeText, eigenschaften, sammlungFuer, ZIELE, DATA, SAMMLUNG, _reset };
