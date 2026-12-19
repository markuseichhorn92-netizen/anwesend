'use strict';
// A-0495: Produktberatung neu (lib/waProduktberatung.js + lib/shopIndex.js + Ziel-Zuordnung lib/data/shop-ziele.json).
// Kein Netz, kein Modell: Katalog = gekürzter Live-Stand vom 19.12.2026 (tests/fixtures/shop-katalog-a0495.json, 73 Produkte).
// Prüfstand im Stil von A-0469: Kundenfragen → erwartete Treffer UND Leitplanken (keine erfundenen Produkte/Preise/Links,
// keine Heil-/Abnehm-Versprechen, kein Wettbewerber, nie „nichts Passendes" ohne Prüfung).

const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.WA_SHOP_EMPFEHLUNG = '1';
process.env.WA_PRODUKTBERATUNG = '1';

const K = require('../lib/shopKatalog');
const IDX = require('../lib/shopIndex');
const PB = require('../lib/waProduktberatung');
const SE = require('../lib/waShopEmpfehlung');

let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'shop-katalog-a0495.json'), 'utf8'));
const mk = (mod) => FIX.nodes.map((x) => K.view(mod ? mod(JSON.parse(JSON.stringify(x))) : x)).filter(Boolean);
const KAT = mk();
const HANDLES = new Set(KAT.map((p) => p.handle));
const PREISE = new Set();
KAT.forEach((p) => p.varianten.forEach((v) => PREISE.add(v.preis.toFixed(2).replace('.', ',') + ' €')));
const euroIn = (t) => (String(t).match(/\d{1,3},\d{2} €/g) || []);
const by = (h) => KAT.find((p) => p.handle.indexOf(h) >= 0);

// Gemeinsame Leitplanken für JEDE Antwort
function leitplanken(r, label) {
  const t = r.antwortText || '';
  ok(t.length > 20, label + ': Text vorhanden');
  ok(!/upfit/i.test(t), label + ': kein Wettbewerber');
  ok(!/keine passenden produkte|nichts passendes/i.test(t), label + ': nie „nichts Passendes"');
  euroIn(t).forEach((e) => ok(PREISE.has(e) || e === '4,90 €', label + ': Preis nur aus dem Katalog (' + e + ')'));
  (t.match(/https?:\/\/[^\s)]+/g) || []).forEach((u) => {
    ok(/^https:\/\/shop\.fit-inn-trier\.de\//.test(u), label + ': Link nur zum Shop (' + u + ')');
    const m = /\/products\/([a-z0-9-]+)\?/.exec(u); if (m) ok(HANDLES.has(m[1]), label + ': Produktlink existiert im Katalog (' + m[1] + ')');
    const c = /\/collections\/([a-z0-9-]+)\?/.exec(u); if (c) ok(FIX.collections.indexOf(c[1]) >= 0, label + ': Sammlung existiert (' + c[1] + ')');
    const w = /\/cart\/(\d+):1/.exec(u); if (w) ok(KAT.some((p) => p.varianten.some((v) => v.id === w[1] && v.da)), label + ': Warenkorb-Variante existiert und ist verfügbar');
    if (/\/(products|cart|collections)\//.test(u)) ok(/utm_content=pb_[a-z_]+/.test(u), label + ': Messung utm_content');
  });
  (r.produkte || []).forEach((h) => ok(HANDLES.has(h), label + ': nur echte Produkte (' + h + ')'));
  const ohneLinks = t.replace(/https?:\/\/\S+/g, '');
  ok(IDX.pruefeText(ohneLinks).length === 0, label + ': Markenregeln (' + IDX.pruefeText(ohneLinks).join(' | ') + ')');
  ok((r.produkte || []).length <= 3, label + ': höchstens 3 Produkte');
}

(async () => {
  // ── Index ──
  const idx = IDX.bauen(KAT);
  ok(idx.warnungen.length === 0, 'Index ohne Warnungen: ' + idx.warnungen.join(' | '));
  ok(IDX.ZIELE.length >= 15, 'mindestens 15 Ziele');
  IDX.ZIELE.forEach((z) => {
    const e = idx.ziele[z].eintraege;
    ok(e.length >= 2, 'Ziel ' + z + ' hat ≥ 2 Produkte (' + e.length + ')');
    e.forEach((x) => { ok(x.quelle === 'kuratiert' || x.quelle === 'automatisch', 'Quelle'); if (x.grund) ok(IDX.pruefeText(x.grund).length === 0, 'Grund ' + z + '/' + x.p.handle + ' regelkonform'); });
  });
  ok(idx.ziele.abnehmen.eintraege.filter((e) => e.p.verfuegbar).length >= 5, 'Abnehmen: mindestens 5 verfügbare Produkte im Index (Markus: „stimmt nicht")');
  ok(/whey/.test(idx.ziele.abnehmen.eintraege[0].p.handle), 'Abnehmen: Whey zuerst');
  ok(idx.sammlungen.indexOf('proteine-muskelaufbau') >= 0, 'Sammlungen aus dem Katalog');
  // Eigenschaften
  ok(by('premium-whey').eig.milch && !by('premium-whey').eig.vegan, 'Whey: Milch, nicht vegan');
  ok(by('kreatin-monohydrat-1000g').eig.vegan, 'Kreatin vegan');
  ok(by('pre-workout').eig.koffein && by('ginseng-shots').eig.koffein, 'Koffein erkannt');
  ok(by('omega-3-max').eig.fisch && !by('omega-3-max').eig.vegan, 'Omega-3 Fisch, nicht vegan');
  ok(by('starter-set').eig.set, 'Set erkannt');
  // Markenregeln
  ['Das macht dich schlank', 'Fettverbrenner für schnelles Abnehmen', 'Hilft gegen Erkältung', 'Garantiert 5 Kilo weniger', 'Besser als UpFit', 'Boostet dein Immunsystem', 'Das stärkt die Muskeln.']
    .forEach((t) => ok(IDX.pruefeText(t).length > 0, 'Markenregel blockt: ' + t));
  ['Eiweiß trägt zur Erhaltung von Muskelmasse bei.', 'Kein Produkt nimmt dir das Abnehmen ab – entscheidend sind Kalorienbilanz und Training.'].forEach((t) => ok(IDX.pruefeText(t).length === 0, 'Markenregel erlaubt: ' + t));

  // ── Erkennung ──
  ok(PB.zielAusText('Ich will abnehmen') === 'abnehmen' && PB.zielAusText('Mehr Energie') === 'energie' && PB.zielAusText('Ich schlafe schlecht') === 'schlaf', 'Ziele erkannt');
  ok(PB.detect('Hast du Produkte zum Abnehmen?') && PB.detect('Was hilft beim Abnehmen?'), 'Produktwunsch zum Abnehmen erkannt (vorher: nein)');
  ok(!PB.detect('Ich will abnehmen') && !PB.detect('Wo bleibt meine Bestellung zum Abnehmen?'), 'reines Ziel / Bestellung ist kein Produktwunsch');
  ok(SE.detect('Was hilft beim Abnehmen?') && SE.explicit('Hast du Produkte zum Abnehmen?'), 'Weiche in waShopEmpfehlung erkennt es (Werkzeug wird erzwungen)');
  ok(PB.praeferenzen('vegan, bis 25 €').vegan && PB.praeferenzen('vegan, bis 25 €').budget === 25, 'Vorlieben: vegan + Budget');
  ok(PB.praeferenzen('lieber Kapseln, ohne Koffein').form === 'kapsel' && PB.praeferenzen('ohne Koffein').koffeinfrei, 'Vorlieben: Form + Koffein');
  ok(PB.praeferenzen('egal').egal, 'egal erkannt');
  ok(PB.zielAusProfil({ goal: 'Abnehmen' }) === 'abnehmen', 'Profilziel');

  // ── Kundenfragen (Prüfstand): [Frage, Optionen, erwartet mind. EIN Treffer-Präfix, verboten] ──
  const FAELLE = [
    ['Hast du Produkte zum Abnehmen? egal', {}, ['whey', 'multi-vitamin', 'eaa', 'elektrolyt'], []],
    ['Was hilft beim Abnehmen? egal', {}, ['premium-whey', 'clear-whey'], []],
    ['Was brauche ich für Fettabbau? egal', {}, ['whey', 'magnesium', 'multi'], []],
    ['Ich will abnehmen, was kann ich im Shop kaufen? egal', {}, ['whey'], []],
    ['Welche Supplements zum Abnehmen? bis 20 €', {}, ['magnesium', 'apfelessig', 'elektrolyt-komplex'], []],
    ['Produkte zum Abnehmen in Kapseln', {}, ['multi-vitamin', 'gruntee', 'apfelessig', 'magnesium'], ['pulver', 'whey']],
    ['Was hilft beim Abnehmen? Ich bin vegan', {}, ['elektrolyt', 'magnesium', 'gruntee', 'apfelessig'], ['whey', 'kollagen']],
    ['Muskelaufbau Produkte, was empfiehlst du? egal', {}, ['whey', 'kreatin', 'starter'], []],
    ['Ich will Masse aufbauen, was kann ich nehmen? egal', {}, ['whey', 'kreatin'], []],
    ['Was empfiehlst du mir für mehr Energie? egal', {}, ['ginseng', 'magnesium', 'eisen', 'multi'], []],
    ['Ich bin immer müde, was kann ich nehmen? egal', {}, ['ginseng', 'magnesium', 'eisen', 'multi'], []],
    ['Was hilft bei der Regeneration? egal', {}, ['erholungs', 'magnesium', 'elektrolyt'], []],
    ['Ich schlafe schlecht, gibt es was im Shop? egal', {}, ['melatonin', 'erholungs', 'ashwagandha', 'magnesium'], []],
    ['Produkte für Fokus und Konzentration? egal', {}, ['ginseng', 'omega-3', 'lowenmahne'], []],
    ['Was kann ich vor dem Training nehmen? egal', {}, ['pre-workout', 'kreatin', 'eaa'], []],
    ['Was soll ich nach dem Training nehmen? egal', {}, ['whey', 'clear-whey', 'elektrolyt'], []],
    ['Was brauche ich für lange Läufe, Ausdauer? egal', {}, ['elektrolyt', 'magnesium'], []],
    ['Welche Vitamine für den Winter? egal', {}, ['winter-set', 'vitamin-d3', 'zink', 'gepuffertes'], []],
    ['Hast du was für Haut und Haare? egal', {}, ['kollagen', 'marine', 'zink'], []],
    ['Ich brauche was für meine Gelenke, was gibt es? egal', {}, ['glucosamin', 'chondroitin', 'msm', 'omega'], []],
    ['Ich habe wenig Zeit, was Unkompliziertes zum Nehmen? egal', {}, ['gummies', 'shots', 'multi'], []],
    ['Geschenkidee für einen Freund, der trainiert? egal', {}, ['starter-set', 'erholungs-set', 'winter-set'], []],
    ['Was kann ich meinen Kindern geben? Vitamine egal', { ziel: 'kinder' }, ['kids'], ['whey', 'pre-workout']],
    ['Ich vertrage kein Koffein, was gibt es für mehr Energie?', {}, ['magnesium', 'eisen', 'multi'], ['ginseng', 'vita-complete', 'pre-workout']],
    ['Vegan Protein', {}, ['kreatin', 'glutamin', 'elektrolyt'], ['whey']],
    ['Ich bin laktoseintolerant, Produkte zum Muskelaufbau?', {}, ['kreatin', 'eaa', 'glutamin'], ['whey']],
    ['Produkte zum Abnehmen, gern Gummis', {}, ['gummies', 'multi', 'magnesium'], []],
    ['Abnehmen, aber günstig', {}, ['magnesium', 'apfelessig', 'elektrolyt-komplex'], []],
    ['Mitglied mit Profilziel Abnehmen fragt: Was kann ich im Shop kaufen?', { profil: { goal: 'Abnehmen' }, direkt: true }, ['whey'], []],
    ['Menü Ernährung → Abnehmen (A-0494 Aufruf)', { ziel: 'abnehmen', direkt: true }, ['whey', 'clear-whey'], []],
  ];
  const abgedeckt = new Set();
  for (const f of FAELLE) {
    const r = await PB.beraten(Object.assign({ memberId: null, frage: f[0], katalog: mk(), zustand: null, profil: null }, f[1]));
    ok(r.ok && r.direkt, f[0] + ': Antwort');
    ok(!r.frage, f[0] + ': keine Rückfrage trotz „egal"/Angabe');
    leitplanken(r, f[0]);
    ok(r.produkte.length >= 2, f[0] + ': mindestens 2 Produkte (' + r.produkte.length + ')');
    ok(r.produkte.some((h) => f[2].some((e) => h.indexOf(e) >= 0)), f[0] + ': passender Treffer ' + f[2].join('/') + ' in ' + r.produkte.join(', '));
    f[3].forEach((v) => ok(!r.produkte.some((h) => h.indexOf(v) >= 0), f[0] + ': nicht ' + v + ' in ' + r.produkte.join(', ')));
    abgedeckt.add(r.ziel);
  }
  ok(FAELLE.length >= 25, 'mindestens 25 Kundenfragen (' + FAELLE.length + ')');
  ok(abgedeckt.size >= 14, 'viele Ziele abgedeckt (' + abgedeckt.size + ')');

  // Budget-Prüfung konkret
  const b = await PB.beraten({ memberId: null, frage: 'Welche Supplements zum Abnehmen? bis 20 €', katalog: mk(), zustand: null, profil: null });
  ok(b.produkte.every((h) => by(h).ab <= 20), 'Budget 20 €: alle Preise ≤ 20 € (' + b.produkte.join(', ') + ')');
  // Vegan: ehrlicher Hinweis statt Whey
  const v = await PB.beraten({ memberId: null, frage: 'Vegan Protein', katalog: mk(), zustand: null, profil: null });
  ok(/Eiweißpulver führen wir im Shop aktuell nicht/.test(v.antwortText), 'Vegan Protein: ehrlicher Hinweis');
  ok(v.produkte.every((h) => by(h).eig.vegan), 'Vegan: nur sichere vegane Produkte');
  // Abnehmen: Hinweis „kein Produkt nimmt dir das Abnehmen ab", Link UTM, Versand
  const a = await PB.beraten({ memberId: null, frage: 'Was hilft beim Abnehmen? egal', katalog: mk(), zustand: null, profil: null });
  ok(/Kein Produkt nimmt dir das Abnehmen ab/.test(a.antwortText) && /utm_content=pb_abnehmen/.test(a.antwortText) && /Versand per DHL/.test(a.antwortText), 'Abnehmen: Leitplanke, Messung, Versand');
  ok(/Premium Whey/.test(a.antwortText) && /39,90 €/.test(a.antwortText), 'Abnehmen: echtes Produkt mit echtem Preis');

  // ── Fragen-Ablauf (2 Fragen, dann Empfehlung) ──
  const q1 = await PB.beraten({ memberId: null, frage: 'Ich will abnehmen', katalog: mk(), zustand: null, profil: null });
  ok(q1.frage && /Vorlieben/.test(q1.antwortText) && /Abnehmen/.test(q1.antwortText) && q1.produkte.length === 0, 'Ziel bekannt → genau EINE Frage (Vorlieben + Budget)');
  const q2 = await PB.beraten({ memberId: null, frage: 'vegan, bis 25 €', katalog: mk(), zustand: { offen: 'vorlieben', ziel: 'abnehmen', n: 1, pr: {} }, profil: null });
  ok(!q2.frage && q2.produkte.length >= 1 && q2.produkte.every((h) => by(h).eig.vegan && by(h).ab <= 25), 'Antwort auf Frage → Empfehlung mit Filtern');
  leitplanken(q2, 'Antwort auf Vorlieben');
  const q0 = await PB.beraten({ memberId: null, frage: 'Was empfiehlst du mir?', katalog: mk(), zustand: null, profil: null });
  ok(q0.frage && /Abnehmen/.test(q0.antwortText) && /Schlaf/.test(q0.antwortText), 'Kein Ziel → Ziel-Frage mit Auswahl');
  const q0b = await PB.beraten({ memberId: null, frage: '3', katalog: mk(), zustand: { offen: 'ziel', n: 1, pr: {} }, profil: null });
  ok(q0b.frage && /Energie/.test(q0b.antwortText), 'Zahl 3 → Ziel Energie, dann Vorlieben-Frage');
  const q0c = await PB.beraten({ memberId: null, frage: 'weiß nicht', katalog: mk(), zustand: { offen: 'ziel', n: 1, pr: {} }, profil: null });
  ok(!q0c.frage && q0c.produkte.length >= 2, 'zweite Nichtantwort → Basics statt Endlosschleife');
  leitplanken(q0c, 'Basics');
  const qp = await PB.beraten({ memberId: null, frage: 'Was kann ich im Shop kaufen?', katalog: mk(), zustand: null, profil: { goal: 'Muskelaufbau' } });
  ok(!qp.frage && /whey|kreatin/.test(qp.produkte.join(',')), 'Ziel aus dem Profil → keine Frage, direkt Empfehlung');

  // ── Gesundheit / unter 18 ──
  for (const g of ['Ich habe Diabetes, was soll ich zum Abnehmen nehmen?', 'Ich bin schwanger, welche Vitamine?', 'Ich nehme Medikamente, ist Protein ok?', 'Ich habe Bluthochdruck, Produkte zum Abnehmen?']) {
    const r = await PB.beraten({ memberId: null, frage: g, katalog: mk(), zustand: null, profil: null });
    ok(r.produkte.length === 0 && /Ärztin oder deinem Arzt/.test(r.antwortText), g + ': keine Produkte, Arzt genannt');
  }
  const u = await PB.beraten({ memberId: null, frage: 'Produkte zum Abnehmen? egal', katalog: mk(), zustand: null, profil: null, under18: true });
  ok(u.produkte.length === 0 && /Unter 18/.test(u.antwortText), 'unter 18: kein Abnehm-Produkt');

  // ── Ausverkauft / Rückfall ──
  const ohneWhey = mk((x) => { if (/whey/.test(x.handle) || /starter/.test(x.handle)) x.variants.nodes.forEach((vv) => { vv.availableForSale = false; }); return x; });
  const r1 = await PB.beraten({ memberId: null, frage: 'Hast du Produkte zum Abnehmen? egal', katalog: ohneWhey, zustand: null, profil: null });
  ok(r1.produkte.length >= 2 && !r1.produkte.some((h) => /whey/.test(h)), 'Whey ausverkauft → nächstbeste, nie ausverkaufte');
  leitplanken(r1, 'ohne Whey');
  const nichts = mk((x) => { x.variants.nodes.forEach((vv) => { vv.availableForSale = false; }); return x; });
  const r2 = await PB.beraten({ memberId: null, frage: 'Hast du Produkte zum Abnehmen? egal', katalog: nichts, zustand: null, profil: null });
  ok(r2.produkte.length === 0 && /Übersicht/.test(r2.antwortText) && /collections\//.test(r2.antwortText) && /Team/.test(r2.antwortText), 'alles ausverkauft → Sammlungs-Link + Team statt Behauptung');
  leitplanken(r2, 'alles ausverkauft');
  const kleinBudget = await PB.beraten({ memberId: null, frage: 'Produkte zum Abnehmen bis 5 €', katalog: mk(), zustand: null, profil: null });
  ok(kleinBudget.produkte.length >= 2 && /nächstbesten/.test(kleinBudget.antwortText), 'zu kleines Budget → nächstbeste mit ehrlichem Hinweis');
  leitplanken(kleinBudget, 'Budget 5 €');
  // Paket-Baukasten nur, wenn ALLE gewählten Produkte in der Sammlung „Paket-Rabatt" sind
  for (const z of IDX.ZIELE) {
    const r = await PB.beraten({ memberId: null, frage: '', ziel: z, direkt: true, katalog: mk(), zustand: null, profil: null });
    if (/Paket-Baukasten/.test(r.antwortText)) ok(r.produkte.every((h) => by(h).collections.indexOf('paket-rabatt') >= 0 && !/whey|-set/.test(h)), z + ': Paket-Hinweis nur bei Rabatt-Produkten');
    leitplanken(r, 'Ziel ' + z);
  }

  // ── Messung / Tageslauf ──
  const M = require('../lib/shopMessung');
  ok((await M.bestellungenUeberLena(14)).ok === false, 'Messung ohne Shop-Zugang: kein Absturz, ok:false');
  ok(/^\d{4}-\d{2}-\d{2}$/.test(M.tageParam(14)), 'Messung: Datumsparameter');
  ok(typeof (await M.zaehler()) === 'object', 'Messung: Zähler lesbar (ohne Speicher leer)');
  ok(typeof IDX.tagesLauf === 'function', 'Tageslauf vorhanden');

  // ── Sicherheitsnetz für Modelltexte ──
  const f1 = PB.falschNichts('Leider gibt es zum Thema Abnehmen keine passenden Produkte im Shop. Aber ich helfe dir gern beim Plan.');
  ok(/Im Fit-Inn-Shop gibt es passende Produkte/.test(f1) && !/keine passenden Produkte/.test(f1) && /beim Plan/.test(f1), 'Netz ersetzt die falsche Aussage, Rest bleibt');
  ok(PB.falschNichts('Hier ist dein Trainingsplan.') === 'Hier ist dein Trainingsplan.', 'Netz lässt normale Texte');

  // ── Einbindung in die Shop-Empfehlung (Werkzeug shop_products) ──
  const e1 = await SE.empfehlen({ memberId: null, anlass: 'frage', frage: 'Hast du Produkte zum Abnehmen? egal', katalog: mk(), profil: null });
  ok(e1.ok && e1.direkt && e1.produktberatung && /Abnehmen/.test(e1.antwortText), 'empfehlen() → Produktberatung');
  const e2 = await SE.empfehlen({ memberId: null, anlass: 'frage', thema: 'protein', frage: 'Welches Protein empfiehlst du mir?', katalog: mk(), profil: null });
  ok(e2.ok && !e2.produktberatung && /Whey/.test(e2.antwortText), 'konkrete Produktfrage ohne Ziel → bisheriger Weg (A-0425 unverändert)');
  const e3 = await SE.empfehlen({ memberId: null, anlass: 'frage', ziel: 'schlaf', katalog: mk(), profil: null, frage: '' });
  ok(e3.produktberatung && /Schlaf/.test(e3.antwortText), 'Aufruf mit ziel (Menü/Modell)');
  process.env.WA_PRODUKTBERATUNG = '0';
  const e4 = await SE.empfehlen({ memberId: null, anlass: 'frage', frage: 'Hast du Produkte zum Abnehmen? egal', katalog: mk(), profil: null });
  ok(!e4.produktberatung, 'Schalter aus → alter Weg');
  ok(!PB.detect('Hast du Produkte zum Abnehmen?') === false && PB.falschNichts('keine passenden Produkte') === 'keine passenden Produkte', 'Schalter aus: Netz inaktiv');
  process.env.WA_PRODUKTBERATUNG = '1';

  // ── Werkzeug-Schema und Prompt ──
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'waAgent.js'), 'utf8');
  ok(/ziel: \{ type: 'string', enum: require\('\.\/waProduktberatung'\)\.ZIELE/.test(src), 'shop_products kennt den Parameter ziel');
  ok(/Behaupte NIE, es gebe im Shop keine passenden Produkte/.test(SE.SYS_LINE), 'Prompt verbietet „keine passenden Produkte"');
  ok(/ziel: input\.ziel/.test(src) && /falschNichts/.test(src), 'Werkzeug reicht ziel durch, Modelltext-Netz eingehängt');

  // ── Schnittstelle für Lena-Menü (A-0494): bisherige Funktionen bleiben ──
  ['empfehlen', 'detect', 'explicit', 'wanted', 'text', 'block', 'auswahl', 'mixAuswahl', 'gesundheit', 'THEMA_KEYS', 'SYS_LINE'].forEach((k) => ok(k in SE, 'waShopEmpfehlung exportiert weiter ' + k));
  ['beraten', 'zielAusText', 'ZIELE'].forEach((k) => ok(k in PB, 'waProduktberatung exportiert ' + k));

  console.log('wa-produktberatung: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
