'use strict';

/**
 * Produktberatung neu (A-0495) – Lena findet passende Shop-Produkte zum Ziel.
 * -----------------------------------------------------------------------------
 * Auslöser: Markus 19.12.2026 („Dass wir keine passenden Produkte zum Thema Abnehmen haben, stimmt auch nicht").
 * Ursache vorher: „Ich will abnehmen" war kein erkannter Produktwunsch, der Coach (ohne Shop-Wissen) behauptete „nichts da";
 * ohne Ziel→Produkt-Zuordnung lieferte selbst das Shop-Werkzeug nur immer dieselben drei Basics (Protein, Kreatin, Multivitamin).
 *
 * Jetzt (Schalter WA_PRODUKTBERATUNG=1, Standard AUS; läuft unter dem Werkzeug shop_products / waShopEmpfehlung.empfehlen):
 *   1. Ziel erkennen (Text, Profil oder Menü) – fehlt es, EINE Frage.
 *   2. Vorlieben + Budget in EINER zweiten Frage (vegan, ohne Koffein, Kapsel/Pulver/Gummi, „bis 25 €") – nur wenn nichts bekannt ist;
 *      „egal"/„zeig einfach" überspringt sie. Höchstens 2 Fragen, danach immer eine Empfehlung.
 *   3. 2–3 Produkte aus dem Index (lib/shopIndex): Name, Preis, kurzer Grund (nur zugelassene Claims), Kauf-Link, Warenkorb-Link.
 *   4. Nie „nichts Passendes" ohne Index-Prüfung: Rückfall = nächstbeste Produkte + Link zur passenden Shop-Sammlung + Team-Beratung.
 *   5. Leitplanken: unterstützt statt „macht schlank", Hinweis je Ziel, Koffein-/Milch-/Allergen-Hinweis, Gesundheitsfragen → Arzt/Trainer,
 *      Unter-18 kein Abnehm-Produkt, nie UpFit, Preise/Links nur aus dem Katalog.
 *   6. Paket-Baukasten-Hinweis (ab 3 Produkten Rabatt) bzw. Set-Vorschlag, wo sinnvoll.
 *   7. Messung: Zähler wa_pb_* (opsStat) und utm_content=pb_<ziel> an jedem Link (Klicks/Käufe im Shop auswertbar).
 *
 * Der Text wird HIER fest gebaut (kein Modell-Freitext zu Produkten). Schnittstelle für andere Module (z. B. Lena-Menü A-0494):
 *   require('./waProduktberatung').beraten({ memberId, ziel:'abnehmen', direkt:true }) → { ok, direkt, antwortText, produkte, bilder, notiz }
 */

const K = require('./shopKatalog');
const IDX = require('./shopIndex');

function on() { return process.env.WA_PRODUKTBERATUNG === '1'; }

const VERSAND = 'Versand per DHL innerhalb Deutschlands 4,90 €, ab 50 € versandkostenfrei. Eine Abholung im Studio bietet der Shop nicht an.';
const HINWEIS = 'Nahrungsergänzung ersetzt keine abwechslungsreiche Ernährung.';
const TEAM = 'Wenn du möchtest, berät dich auch unser Team im Studio persönlich.';
const GESUNDHEIT_TEXT = 'Bei gesundheitlichen Beschwerden, Krankheiten, Medikamenten, in der Schwangerschaft oder Stillzeit empfehle ich dir keine Produkte – bitte sprich das mit deiner Ärztin oder deinem Arzt ab. Fragen zu deinem Training beantworten dir unsere Trainer im Studio gern. 🙂';
const UNTER18_TEXT = 'Unter 18 empfehle ich keine Produkte zum Abnehmen – sprich das bitte mit deinen Eltern und deiner Ärztin oder deinem Arzt ab. Fragen zu Training und Ernährung beantwortet dir unser Team im Studio gern. 🙂';

// Beschwerden/Krankheit → keine Produkte. (Allergie/Unverträglichkeit/Mangel sind HIER Vorlieben bzw. Hinweis, kein Stopp.)
const GESUNDHEIT_RE = /schmerz|krank|medikament|tabletten? (nehm|einnehm)|schwanger|stillzeit|\bstille\b|blut(hoch)?druck|hochdruck|diabet|zucker(krank|wert)|\bherz|\bnieren?\b|\bleber\b|schilddr|\barzt|ärzt|therapie|krebs|depress|schlafst[öo]r|verletz|entz[üu]nd|cholesterin|abwehrkr|heilt|heilen|gegen (erk[äa]ltung|grippe|corona|migr[äa]ne|kopfschmerz)|blutverd[üu]nn|operation|essst[öo]rung|magersucht|bulimie|\b(knie|r[üu]cken|schulter|h[üu]fte|nacken|gelenke?|ellenbogen|handgelenk|fu(ß|ss)|kopf|bauch|magen)\w*\b.{0,25}\b(tut|tun)\b.{0,20}\bweh|\bweh\s?tut|\btut\b.{0,25}\bweh\b|bandscheibe|hexenschuss|arthrose|rheuma|asthma/i;
function gesundheit(text) { return GESUNDHEIT_RE.test(String(text || '')); }

// ── Ziele erkennen ──
// Reihenfolge = Priorität (spezifisch vor allgemein). Schlüssel = Ziele aus lib/data/shop-ziele.json.
const ZIEL_WORT = [
  ['abnehmen', /abnehm|abgenommen|gewicht (verlier|reduzier|runter)|fettabbau|fett (abbauen|verlier|los)|k[öo]rperfett|bauchfett|defizit|di[äa]t\b|schlank|abspeck|kilos? (los|verlier|weg|runter)|definier|definition|cutting|\bcut\b|speck/i],
  ['muskelaufbau', /muskel(aufbau|masse|wachstum)|muskeln? aufbau|aufbauen|masse (aufbau|zulegen)|bulk|kraft(aufbau|training|zuwachs)|mehr muskeln|stärker werden/i],
  ['schlaf', /schlaf|einschlaf|durchschlaf|abendroutine|zur ruhe/i],
  ['fokus', /fokus|konzentr|lernen|lern\b|gedächtnis|kopf frei|geistig/i],
  ['vor_training', /vor (dem|der|m) (training|workout|sport)|pre.?workout|vor training|booster|vorm training/i],
  ['nach_training', /nach (dem|der|m) (training|workout|sport)|post.?workout|nach training|nachm training/i],
  ['regeneration', /regenerat|erholung|erhol|muskelkater/i],
  ['energie', /energie|m[üu]de|m[üu]digkeit|antriebslos|ersch[öo]pf|schlapp|vitalit/i],
  ['ausdauer', /ausdauer|laufen|joggen|marathon|radfahr|langstreck|cardio|hiit/i],
  ['immun', /immun|abwehr|winter|vitamin ?d/i],
  ['haut_haare', /haut|haare|nägel|naegel|beauty|anti.?aging|faltig/i],
  ['gelenke', /gelenk|knie|beweglich|knorpel|sehnen/i],
  ['zeitdruck', /wenig zeit|zeitdruck|schnell(es)?\b|unkompliziert|unterwegs|ohne anr[üu]hren|keine zeit|praktisch/i],
  ['geschenk', /geschenk|schenken|geburtstag|weihnacht|mitbringsel/i],
  ['kinder', /\bkinder|\bkids?\b|tochter|\bsohn\b/i],
];
const ZIEL_NAME = {};
IDX.ZIELE.forEach(function (k) { ZIEL_NAME[k] = (IDX.DATA.ziele[k] || {}).name || k; });

function zielAusText(text) {
  const t = String(text || '');
  const f = ZIEL_WORT.find(function (x) { return x[1].test(t); });
  return f ? f[0] : null;
}
// Mitglieds-Profilziel (lib/memberProfile GOALS) → Index-Ziel
const PROFIL_ZIEL = { 'Abnehmen': 'abnehmen', 'Definieren': 'abnehmen', 'Muskelaufbau': 'muskelaufbau', 'Ausdauer & Fitness': 'ausdauer', 'Gesundheit & Longevity': 'immun', 'Stressabbau & Kopf frei': 'schlaf', 'Gewicht halten': 'allgemein' };
function zielAusProfil(profil) { return profil && PROFIL_ZIEL[profil.goal] ? PROFIL_ZIEL[profil.goal] : null; }

// Menü-Auswahl per Zahl (Antwort auf die Ziel-Frage)
const ZIEL_MENUE = ['abnehmen', 'muskelaufbau', 'energie', 'regeneration', 'schlaf', 'fokus', 'vor_training', 'nach_training'];

// ── Vorlieben ──
function praeferenzen(text, profil) {
  const t = String(text || '');
  const p = {};
  if (/vegan|pflanzlich|ohne tierische/i.test(t) || (profil && profil.diet === 'vegan' && !/nicht vegan/i.test(t))) p.vegan = true;
  if (/ohne koffein|koffeinfrei|kein koffein|koffein (vertrag|meid)|vertrage kein koffein/i.test(t)) p.koffeinfrei = true;
  if (/laktose|milchfrei|ohne milch|milch (vertrag|unvertr)/i.test(t)) p.milchfrei = true;
  if (/kapsel|tablette|softgel/i.test(t)) p.form = 'kapsel';
  else if (/pulver|shake|anr[üu]hren/i.test(t)) p.form = 'pulver';
  else if (/gummi|fruchtgummi|naschen|kauen/i.test(t)) p.form = 'gummi';
  else if (/\bshots?\b|fläschchen/i.test(t)) p.form = 'shot';
  const b = /(?:unter|bis|max(?:imal)?\.?|h[öo]chstens|nicht mehr als|budget(?: von)?|um die|ca\.?|circa)\s*(\d{1,3})(?:[,.]\d{1,2})?\s*(?:€|euro|eur)?/i.exec(t) || /(\d{1,3})(?:[,.]\d{1,2})?\s*(?:€|euro|eur)/i.exec(t);
  if (b) { const n = parseInt(b[1], 10); if (n >= 5 && n <= 500) p.budget = n; }
  else if (/g[üu]nstig|preiswert|wenig geld|sparsam|nicht so teuer/i.test(t)) p.budget = 25;
  if (/allergi|unvertr[äa]glich|intoleran/i.test(t)) p.allergie = true;
  if (/\begal\b|ist mir (egal|wurst)|keine (vorlieb|wünsche)|nichts bestimmtes|zeig (mir )?(einfach|direkt)|einfach zeigen|\bdirekt\b|keine ahnung|^\s*keine\s*$/i.test(t)) p.egal = true;
  return p;
}
function hatVorlieben(p) { return !!(p && (p.vegan || p.koffeinfrei || p.milchfrei || p.form || p.budget || p.egal)); }

// ── Erkennung: Wunsch nach Produkten/Unterstützung zu einem Ziel ──
const HILFE_RE = /produkt|supplement|erg[äa]nz|nahrungserg|shake|pulver|kapsel|gummi|\bshots?\b|vitamin|protein|eiwei|kreatin|booster|elektrolyt|magnesium|was (kann|soll|könnte|nehm|brauch|nimm|gibt)|was hilft|hilft|helfen|unterst[üu]tz|tipps?\b|empfiehl|empfehl|im shop|euer shop|kaufen|bestellen|habt ihr|gibt.?s|gibt es|\bnehmen\b|einnehmen|zum (abnehmen|aufbauen|schlafen)|f[üu]r (den|die|das|mein|meine) /i;
const BESTELLUNG_RE = /bestellung|lieferung|\bpaket\b.*(wo|status)|sendung|tracking|geliefert|versandstatus|wo bleibt|retour|widerruf|storn/i;
function detect(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 600 || BESTELLUNG_RE.test(t)) return false;
  if (!zielAusText(t)) return false;
  return HILFE_RE.test(t);
}

// ── Zustand (2 Fragen, 30 Min) ──
const STATE_TTL = 1800;
const SKEY = function (m) { return 'wa:pb:' + String(m); };
async function stateGet(memberId) {
  if (memberId == null) return null;
  try { const S = require('./store'); if (!S.hasStore) return null; const r = await S.redisPipeline([['GET', SKEY(memberId)]]); return r && r[0] ? JSON.parse(r[0]) : null; } catch (e) { return null; }
}
async function stateSet(memberId, st) {
  if (memberId == null) return;
  try { const S = require('./store'); if (!S.hasStore) return; await S.redisPipeline([['SET', SKEY(memberId), JSON.stringify(st), 'EX', String(STATE_TTL)]]); } catch (e) {}
}
async function stateDel(memberId) {
  if (memberId == null) return;
  try { const S = require('./store'); if (!S.hasStore) return; await S.redisPipeline([['DEL', SKEY(memberId)]]); } catch (e) {}
}
/** Läuft gerade eine Beratung (offene Frage)? Für die Weiche in waAssistant/waAgent. */
async function aktiv(memberId) { if (!on()) return false; const s = await stateGet(memberId); return !!(s && s.offen); }

async function bump(name) { try { await require('./opsStat').bump(name); } catch (e) {} }

// ── Text ──
function euro(n) { return Number(n).toFixed(2).replace('.', ',') + ' €'; }
function utm(ziel) { return 'pb_' + String(ziel || 'x'); }

function block(p, i, grund, ziel) {
  const da = p.varianten.filter(function (v) { return v.da; });
  const preise = da.map(function (v) { return v.preis; });
  const min = Math.min.apply(null, preise), max = Math.max.apply(null, preise);
  const lines = ['*' + (i + 1) + '. ' + p.titel + '* – ' + (min === max ? euro(min) : ('ab ' + euro(min)))];
  if (grund) lines.push(grund);
  const hinw = [];
  if (p.eig && p.eig.koffein) hinw.push('Enthält Koffein');
  if (p.eig && p.eig.milch) hinw.push('Enthält Milch');
  if (hinw.length) lines.push('ℹ️ ' + hinw.join('. ') + '.');
  const sorten = da.map(function (v) { return v.name; }).filter(function (n) { return n && n !== 'Default Title'; });
  if (sorten.length > 1) lines.push('Sorten: ' + sorten.slice(0, 8).join(', ') + (sorten.length > 8 ? ' …' : ''));
  lines.push('👉 Ansehen & kaufen: ' + K.produktLink(p, utm(ziel)));
  if (da.length === 1) { const c = K.warenkorbLink(da[0].id, utm(ziel)); if (c) lines.push('🛒 Direkt in den Warenkorb: ' + c); }
  return lines.join('\n');
}

const ZIEL_FRAGE = 'Gern! Wofür suchst du etwas? Schreib mir einfach dein Ziel – zum Beispiel:\n1️⃣ Abnehmen\n2️⃣ Muskelaufbau\n3️⃣ Mehr Energie\n4️⃣ Regeneration\n5️⃣ Schlaf\n6️⃣ Fokus\n7️⃣ Vor dem Training\n8️⃣ Nach dem Training\nOder etwas anderes (z. B. Immunsystem, Haut & Haare, Geschenk).';
function vorliebenFrage(ziel) {
  return 'Verstanden – Ziel: *' + (ZIEL_NAME[ziel] || ziel) + '*. Eine kurze Frage noch, damit es passt: Hast du Vorlieben oder Unverträglichkeiten (z. B. vegan, ohne Koffein, lieber Kapseln, Pulver oder Gummis) und ein Budget pro Produkt? Antworte gern kurz, z. B. „vegan, bis 25 €“ – oder schreib „egal“, dann zeige ich dir direkt meine Auswahl.';
}

function guenstigsterPreis(p) { const da = p.varianten.filter(function (v) { return v.da; }); return da.length ? Math.min.apply(null, da.map(function (v) { return v.preis; })) : p.ab; }

/** Filter anwenden. Harte Wünsche (vegan, ohne Koffein, milchfrei) werden NIE stillschweigend gelockert; Budget/Form nur mit Hinweis. */
function filtern(eintraege, pr, ziel) {
  const basis = eintraege.filter(function (e) {
    const p = e.p;
    if (!p.verfuegbar) return false;
    if (ziel !== 'kinder' && p.eig && p.eig.kinder) return false;
    return true;
  });
  const regeln = [
    ['vegan', pr.vegan, function (p) { return p.eig && p.eig.vegan; }, true],
    ['koffeinfrei', pr.koffeinfrei, function (p) { return !(p.eig && p.eig.koffein); }, true],
    ['milchfrei', pr.milchfrei, function (p) { return !(p.eig && p.eig.milch); }, true],
    ['budget', pr.budget, function (p) { return guenstigsterPreis(p) <= pr.budget; }, false],
    ['form', pr.form, function (p) { return p.eig && p.eig.form === pr.form; }, false],
  ].filter(function (r) { return r[1]; });
  let liste = basis;
  const gelockert = [];
  regeln.forEach(function (r) {
    const gef = liste.filter(function (e) { return r[2](e.p); });
    if (r[3]) { liste = gef; if (gef.length < 2) gelockert.push(r[0] + '_wenig'); }
    else if (gef.length >= 2) liste = gef;
    else gelockert.push(r[0]);
  });
  return { liste: liste, gelockert: gelockert, basis: basis };
}

function wahl(liste, n) {
  const out = []; const arten = {};
  liste.forEach(function (e) {
    if (out.length >= n) return;
    // keine zwei Sorten desselben Produkts (z. B. Elektrolyte Tropical + Strawberry, EAA Kirsche + Brombeere)
    const art = e.p.handle.replace(/-(tropical|strawberry|kirsche|brombeere|himbeere)\b.*$/, '').replace(/-\d.*$/, '');
    if (arten[art]) return;
    arten[art] = 1; out.push(e);
  });
  return out;
}

/**
 * o: { memberId, frage, ziel?, profil?, direkt?, under18?, katalog? (Tests), zustand? (Tests, statt KV) }
 * -> { ok:true, direkt:true, antwortText, produkte:[handles], bilder, notiz, frage?:true } | { ok:false, message }
 */
async function beraten(o) {
  o = o || {};
  const frage = String(o.frage || '');
  if (gesundheit(frage)) { await bump('wa_pb_gesundheit'); return { ok: true, direkt: true, antwortText: GESUNDHEIT_TEXT, produkte: [], notiz: 'Produktfrage mit Gesundheitsbezug – keine Produkte, Arzt/Trainer genannt' }; }
  const st = o.zustand !== undefined ? o.zustand : await stateGet(o.memberId);
  const profil = o.profil !== undefined ? o.profil : await (async function () { try { return o.memberId != null ? await require('./memberProfile').get(o.memberId) : null; } catch (e) { return null; } })();

  // Ziel bestimmen: Aufruf (Menü/Modell) > Text > offene Beratung (Zahl-Antwort/Text) > Profil
  let ziel = IDX.ZIELE.indexOf(String(o.ziel || '')) >= 0 ? String(o.ziel) : null;
  if (!ziel) ziel = zielAusText(frage);
  if (!ziel && /protein|eiwei|whey/i.test(frage)) ziel = 'muskelaufbau';   // „vegan Protein", „Protein ohne Laktose" → Eiweiß-Wunsch
  if (!ziel && st && st.offen === 'ziel') { const m = /^\s*([1-8])\b/.exec(frage); if (m) ziel = ZIEL_MENUE[parseInt(m[1], 10) - 1]; }
  if (!ziel && st && st.ziel) ziel = st.ziel;
  const ausProfil = !ziel && !!zielAusProfil(profil);
  if (!ziel) ziel = zielAusProfil(profil);

  // Vorlieben: Text + gespeicherte + Profil (vegan)
  const pr = Object.assign({}, st && st.pr ? st.pr : {}, praeferenzen(frage, profil));
  const fragenGestellt = st && st.n ? st.n : 0;

  if (!ziel) {
    // Frage 1 – Ziel (nur wenn wirklich nichts bekannt ist); zweite Nichtantwort → Basics statt Endlosschleife
    if (st && st.offen === 'ziel' && fragenGestellt >= 1) { ziel = 'allgemein'; o = Object.assign({}, o, { direkt: true }); }
    else {
      await stateSet(o.memberId, { offen: 'ziel', n: fragenGestellt + 1, pr: pr });
      await bump('wa_pb_frage_ziel');
      return { ok: true, direkt: true, frage: true, produktberatung: true, antwortText: ZIEL_FRAGE, produkte: [], notiz: 'Produktberatung: Ziel erfragt' };
    }
  }

  if (ziel === 'abnehmen' && o.under18 === true) { await stateDel(o.memberId); return { ok: true, direkt: true, antwortText: UNTER18_TEXT, produkte: [], notiz: 'Abnehm-Produktfrage von unter 18 – keine Produkte' }; }

  // Frage 2 – Vorlieben + Budget (nur einmal, nur wenn nichts bekannt und nicht „direkt")
  const brauchtFrage = !o.direkt && !hatVorlieben(pr) && !(st && st.offen === 'vorlieben') && !(profil && profil.diet === 'vegan') && fragenGestellt < 2 && !ausProfil;
  if (brauchtFrage) {
    await stateSet(o.memberId, { offen: 'vorlieben', ziel: ziel, n: fragenGestellt + 1, pr: pr });
    await bump('wa_pb_frage_vorlieben');
    return { ok: true, direkt: true, frage: true, produktberatung: true, antwortText: vorliebenFrage(ziel), produkte: [], notiz: 'Produktberatung: Vorlieben/Budget erfragt (Ziel ' + ziel + ')' };
  }

  // Empfehlung
  const idx = await IDX.holen(o.katalog ? { katalog: o.katalog } : {});
  if (!idx) {
    await stateDel(o.memberId);
    return { ok: false, message: 'Der Shop ist gerade nicht abrufbar – hier geht es direkt hin: ' + K.SHOP_URL + '/?' + K.UTM + '&utm_content=' + utm(ziel) };
  }
  const z = idx.ziele[ziel] || idx.ziele.allgemein;
  const f = filtern(z.eintraege, pr, ziel);
  let gew = wahl(f.liste, 3);
  const zusatz = [];
  let fallback = false;

  // vegan/ohne Koffein/ohne Milch gewünscht, aber (fast) nichts da: ehrlich sagen, nie das Gegenteil vorschlagen
  const hartFehlt = f.gelockert.filter(function (x) { return /_wenig$/.test(x); });
  if (hartFehlt.length) {
    fallback = true;
    const was = []; if (pr.vegan) was.push('rein pflanzlich'); if (pr.koffeinfrei) was.push('ohne Koffein'); if (pr.milchfrei) was.push('milchfrei');
    const proteinFrage = /protein|eiwei|whey|shake/i.test(frage) || ziel === 'muskelaufbau' || ziel === 'abnehmen' || ziel === 'nach_training';
    if (pr.vegan && proteinFrage) zusatz.push('Ein rein pflanzliches Eiweißpulver führen wir im Shop aktuell nicht – unsere Whey-Produkte enthalten Milch.');
    if (gew.length) zusatz.push('Passend zu deinem Wunsch (' + was.join(', ') + ') gibt es aktuell:');
    else zusatz.push('Passend zu „' + was.join(', ') + '“ habe ich für dieses Ziel gerade nichts Eindeutiges im Shop – unser Team prüft gern mit dir, was zu dir passt.');
  }

  // Harte Wünsche haben Spitzenprodukte aussortiert (z. B. Whey bei „vegan"): offen sagen, warum sie fehlen
  if (!hartFehlt.length && (pr.vegan || pr.koffeinfrei || pr.milchfrei)) {
    const weg = f.basis.slice(0, 3).filter(function (e) { return !f.liste.some(function (x) { return x.p.handle === e.p.handle; }); });
    if (weg.length) {
      fallback = fallback || false;
      const eiweiss = /protein|eiwei|whey/i.test(frage);
      if (pr.vegan && eiweiss) zusatz.push('Ein rein pflanzliches Eiweißpulver führen wir im Shop aktuell nicht – unsere Whey-Produkte enthalten Milch. Das hier passt zu deinem Wunsch:');
      else zusatz.push('Ich habe nur Produkte ausgewählt, die zu deinem Wunsch (' + [pr.vegan ? 'vegan' : '', pr.koffeinfrei ? 'ohne Koffein' : '', pr.milchfrei ? 'milchfrei' : ''].filter(Boolean).join(', ') + ') passen – deshalb fehlt z. B. ' + weg[0].p.titel.replace(/\s*[·-]\s*[\d.,]+\s*(g|kg|ml)\b.*$/i, '') + '.');
    }
  }

  // Budget/Form war zu eng (Filter gelockert): offen sagen, dass es die nächstbesten Produkte zum Thema sind
  const weich = f.gelockert.filter(function (x) { return x === 'budget' || x === 'form'; });
  if (weich.length) {
    fallback = true;
    zusatz.push('Genau nach deinem Wunsch (' + weich.map(function (x) { return x === 'budget' ? 'Budget' : 'Form'; }).join(', ') + ') habe ich nur wenig gefunden – hier die nächstbesten Produkte zum Thema:');
  }

  // Zu wenig übrig (Budget/Form zu eng): nächstbeste ergänzen – mit Hinweis
  if (gew.length < 2 && !hartFehlt.length) {
    const rest = z.eintraege.filter(function (e) { return e.p.verfuegbar && !e.p.eig.kinder && gew.every(function (g) { return g.p.handle !== e.p.handle; }) && (!pr.vegan || e.p.eig.vegan) && (!pr.koffeinfrei || !e.p.eig.koffein) && (!pr.milchfrei || !e.p.eig.milch); });
    const mehr = wahl(rest, 3 - gew.length);
    if (mehr.length) { fallback = true; gew = gew.concat(mehr); zusatz.push('Genau nach deinen Wünschen (Budget/Form) habe ich nur wenig gefunden – zusätzlich die nächstbesten Produkte zum Thema:'); }
  }
  // Immer noch nichts: nie „nichts Passendes" – Basics aus „allgemein" + Sammlung + Team
  if (!gew.length && !hartFehlt.length) {
    fallback = true;
    gew = wahl((idx.ziele.allgemein.eintraege || []).filter(function (e) { return e.p.verfuegbar && (!pr.vegan || e.p.eig.vegan) && (!pr.koffeinfrei || !e.p.eig.koffein); }), 3);
    zusatz.push(gew.length
      ? 'Zu „' + (ZIEL_NAME[ziel] || ziel) + '“ habe ich im Moment keine Produkte mit eigener Zuordnung – hier meine Basics, und in der Sammlung findest du alles:'
      : 'Zu „' + (ZIEL_NAME[ziel] || ziel) + '“ ist im Shop gerade nichts auf Lager – in der Übersicht siehst du, was wieder verfügbar wird.');
  }

  await stateDel(o.memberId);
  const sammlung = K.sammlungLink(IDX.sammlungFuer(idx, ziel), utm(ziel));
  const parts = [];
  if (gew.length) parts.push('Passend zu deinem Ziel *' + (ZIEL_NAME[ziel] || ziel) + '* – meine Auswahl aus unserem Fit-Inn-Shop:');
  zusatz.forEach(function (t) { parts.push(t); });
  gew.forEach(function (e, i) { parts.push(block(e.p, i, e.grund, ziel)); });
  const hinweise = [];
  if (z.hinweis) hinweise.push('💡 ' + z.hinweis);
  if (pr.allergie) hinweise.push('⚠️ Bei Allergien oder Unverträglichkeiten prüfe bitte die Zutaten und Allergene auf der Produktseite bzw. dem Etikett – im Zweifel frag vorher deine Ärztin oder deinen Arzt.');
  if (hinweise.length) parts.push(hinweise.join('\n'));

  // Bundle: Paket-Baukasten (ab 3 Produkten, nur Produkte aus der Paket-Rabatt-Sammlung) bzw. passendes Set
  if (gew.length >= 3 && gew.every(function (e) { return e.p.eig.paket; })) parts.push('🎁 Nimmst du alle drei, gibt es im Paket-Baukasten automatisch Rabatt: ' + K.SHOP_URL + '/pages/paket?' + K.UTM + '&utm_content=' + utm(ziel));
  else {
    const set = (z.eintraege || []).find(function (e) { return e.p.eig.set && e.p.verfuegbar && gew.every(function (g) { return g.p.handle !== e.p.handle; }) && (!pr.vegan || e.p.eig.vegan); });
    if (set && gew.length) parts.push('🎁 Als Set bekommst du es auch gebündelt: *' + set.p.titel + '* – ' + euro(guenstigsterPreis(set.p)) + '\n👉 ' + K.produktLink(set.p, utm(ziel)));
  }
  if (sammlung && (fallback || gew.length < 3)) parts.push('Alles zum Thema in einer Übersicht: ' + sammlung);
  parts.push(VERSAND + ' ' + HINWEIS);
  parts.push(TEAM);

  await bump('wa_pb_start');
  await bump('wa_pb_' + ziel + (fallback ? '_fallback' : '_treffer'));
  return {
    ok: true, direkt: true, produktberatung: true,
    antwortText: parts.join('\n\n'),
    produkte: gew.map(function (e) { return e.p.handle; }),
    bilder: gew.map(function (e) { return e.p.bild; }).filter(Boolean),
    ziel: ziel,
    notiz: 'Produktberatung ' + (ZIEL_NAME[ziel] || ziel) + (fallback ? ' (Rückfall)' : '') + ': ' + gew.map(function (e) { return e.p.titel; }).join(', '),
  };
}

/**
 * Soll die Produktberatung diese Anfrage übernehmen? (Aufruf aus waShopEmpfehlung.empfehlen)
 * Ja bei: ausdrücklichem Ziel (Menü/Modell), Ziel im Text, offener Beratung, Vegan-Wunsch zu Protein.
 * Konkrete Produktnamen („Kreatin Gummies") ohne Ziel bleiben beim bisherigen Weg.
 */
async function zustaendig(o) {
  if (!on()) return false;
  o = o || {};
  const frage = String(o.frage || '') + ' ' + String(o.suche || '');
  if (IDX.ZIELE.indexOf(String(o.ziel || '')) >= 0) return true;
  if (await aktiv(o.memberId)) return true;
  if (zielAusText(frage)) return true;
  return /vegan|pflanzlich/i.test(frage) && /protein|eiwei/i.test(frage);
}

/** Sicherheitsnetz für Modelltexte: „Es gibt keine passenden Produkte" ist falsch – durch ein Angebot ersetzen. */
const NICHTS_RE = /[^.!?\n]*\b(?:keine|nichts|nicht)\b[^.!?\n]{0,60}\b(?:passende?n?|geeignete?n?|richtige?n?)\b[^.!?\n]{0,30}\b(?:produkt|artikel|angebot|supplement|ergänzung)\w*[^.!?\n]*[.!?]?|[^.!?\n]*\b(?:keine|nichts)\b[^.!?\n]{0,40}\b(?:produkte?|supplements?)\b[^.!?\n]{0,40}\b(?:im shop|in unserem shop|bei uns|zum thema)[^.!?\n]*[.!?]?/i;
const ERSATZ = 'Im Fit-Inn-Shop gibt es passende Produkte – sag mir kurz dein Ziel (zum Beispiel Abnehmen, Muskelaufbau, Energie, Schlaf oder Fokus), dann zeige ich dir 2–3 davon mit Preis und Link. 🙂';
function falschNichts(text) {
  if (!on()) return text;
  const t = String(text || '');
  return NICHTS_RE.test(t) ? t.replace(NICHTS_RE, ERSATZ) : t;
}

module.exports = {
  on, aktiv, detect, zielAusText, zielAusProfil, praeferenzen, beraten, zustaendig, falschNichts, filtern, gesundheit,
  ZIELE: IDX.ZIELE, ZIEL_NAME, ZIEL_FRAGE, VERSAND, HINWEIS, TEAM, GESUNDHEIT_TEXT, UNTER18_TEXT, ERSATZ,
};
