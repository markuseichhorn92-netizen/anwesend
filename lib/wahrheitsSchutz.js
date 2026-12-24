'use strict';
// A-0551 (Markus 21.12.2026, Sprachnachricht): „Klär, dass Lena keinen Scheiß erzählt, dass alles immer wahrheitsgemäß ist,
// auch was Termine, Öffnungszeiten, Sonderöffnungszeiten, Feiertage, einfach alles angeht.“
// Anlass: „Dienstag, 24.12.“ (= Donnerstag, Heiligabend) und „Dienstagabend nicht frei“ (war frei). A-0550 sichert Terminzusagen;
// diese Schicht prüft die übrigen Tatsachen in Lenas frei formulierten Antworten – regelbasiert, ohne Modellaufruf, vor dem Versand:
//   wochentag   Wochentag passt nicht zum Datum („Dienstag, 24.12.“)
//   oeffnung    Öffnungs-/Sonderzeiten, „heute geschlossen/offen“, Mittagspause (Quelle: Dashboard wie TV/Hilfe-Seite + Magicline)
//   preis       €-Beträge/Rabatt-Prozente/„x Wochen gratis“, die weder in der Faktenquelle noch in einem Werkzeugergebnis stehen
//   vertrag     „jederzeit kündigen“ ohne Vertragsabfrage in diesem Durchlauf
//   angebot     Angebote, die es nicht gibt (Kurse, Sauna, Wellness, Rehasport, Physiotherapie), Plan per Mail/PDF, Fremdanbieter
//   telefon     falsche Telefonnummer
//   auslastung  „gerade ruhig/voll“ ohne Live-Auslastung in diesem Durchlauf
//   zusage      „Trainer/Team meldet sich / ich gebe das weiter“ ohne echten Team-Auftrag → Team-Hinweis wird WIRKLICH angelegt
//   garantie    Garantien, Heilversprechen, Diagnosen
// Bekannte Wahrheit → der Satz wird durch die richtige Angabe ersetzt. Unbekannte Wahrheit (Preis, Vertrag) → „Das weiß ich gerade
// nicht sicher – ich frage kurz im Team nach.“ + echter Team-Hinweis im Posteingang. Zusätzlich: Werkzeugergebnisse werden nie still
// gekürzt (ergebnisText) und studio_hours liefert Sonder-/Feiertagszeiten mit Datum + Wochentag (oeffnungFuersModell).
//
// Schalter WA_WAHRHEIT: aus (Standard, alter Stand) | beobachten (prüft + zählt, ändert nichts) | an (ersetzt).
// Wirkt zusätzlich zu WA_TERMIN_PRUEFUNG (A-0550). Wirft nie. Protokoll ohne Personendaten: nur Regel + Muster (KV ws:log:<Tag>).

const KV = require('./finn/kv');

const MODI = ['aus', 'beobachten', 'an'];
function modus() { const m = String(process.env.WA_WAHRHEIT || 'aus').trim().toLowerCase(); return MODI.indexOf(m) >= 0 ? m : 'aus'; }
function on() { return modus() !== 'aus'; }
function greift() { return modus() === 'an'; }

// ── (a) Geprüfte Faktenquelle (Stand 21.12.2026, Markus' Angaben „Fit-Inn Basisdaten“, Feiertage A-0046/A-0161) ──
const FAKTEN = {
  stand: '2026-12-21',
  adresse: 'Auf Hirtenberg 8, 54296 Trier-Feyen',
  telefon: '0651 308524',
  telefonErlaubt: ['0651308524', '065160344205'],   // Kundennummer; Geschäftsnummer (Impressum)
  tarife: [
    { name: '104 Wochen', proWoche: 9, gesamt: 975 },
    { name: '52 Wochen', proWoche: 12, gesamt: 663 },
    { name: '4 Wochen', proWoche: 15, gesamt: 99 },
  ],
  aktivierung: 39,
  schueler: { proWoche: 9, gesamt: 507 },
  kuendigungsfristWochen: 4,
  preise: [
    { was: 'Stoffwechselanalyse', euro: 99 }, { was: 'Stoffwechsel-Coaching', euro: 199 },
    { was: 'Proteinshake an der Theke', euro: 2.5 }, { was: 'Protein-Beutel 500 g', euro: 20.5 }, { was: 'Ersatz-Armband', euro: 10 },
    { was: 'Shop-Gutschein', euro: 10 }, { was: 'Shop-Gutschein', euro: 25 }, { was: 'Shop-Gutschein', euro: 50 }, { was: 'Shop-Gutschein', euro: 100 },
  ],
  nichtAngeboten: ['Kurse', 'Sauna', 'Wellness', 'Rehasport', 'Physiotherapie'],
  // Rückfall, falls das Dashboard nicht antwortet (Magicline kennt nur Schließtage, nicht die verkürzten Feiertagszeiten)
  wochenplan: (function () {
    const w = { closed: false, slots: [{ open: '09:30', close: '13:00' }, { open: '15:00', close: '21:30' }] };
    return { monday: w, tuesday: w, wednesday: w, thursday: w, friday: w, saturday: { closed: false, slots: [{ open: '13:00', close: '18:00' }] }, sunday: { closed: false, slots: [{ open: '09:00', close: '15:00' }] } };
  })(),
  sondertage: [
    { date: '2026-12-24', name: 'Heiligabend', closed: false, slots: [{ open: '09:00', close: '15:00' }] },
    { date: '2026-12-25', name: '1. Weihnachtstag', closed: false, slots: [{ open: '09:00', close: '15:00' }] },
    { date: '2026-12-26', name: '2. Weihnachtstag', closed: false, slots: [{ open: '09:00', close: '15:00' }] },
    { date: '2026-12-31', name: 'Silvester', closed: false, slots: [{ open: '10:00', close: '13:00' }] },
    { date: '2027-01-01', name: 'Neujahr', closed: true, slots: [] },
  ],
};

// Weitere belegte Zahlen: Studio-Fakten der Über-Lena + gelerntes Studio-Wissen (lenaWissen) – ohne Sätze über ungültige Altpreise
// („Basic 19/49 €“, „Complete+ 29/99 €“ … „gelten nicht mehr“), sonst wären genau die falschen Zahlen erlaubt.
const UNGUELTIG = /(nicht\s+mehr|gelten\s+nicht|gilt\s+nicht|nie\s+mehr|ungültig|veraltet|früher)/i;
function belegteTexte() {
  const t = [];
  try { t.push.apply(t, require('./ueberLena').FAKTEN || []); } catch (e) {}
  try { (require('./lenaWissen').zeilenSync() || []).forEach(function (z) { t.push(typeof z === 'string' ? z : (z && z.text) || ''); }); } catch (e) {}
  const saetze = [];
  t.forEach(function (x) { String(x || '').split(/(?<=[.!?])\s+|\n/).forEach(function (s) { if (s && !UNGUELTIG.test(s)) saetze.push(s); }); });
  return saetze;
}

// ── Kalender ──
const WT_LANG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const WT_KURZ = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const WT_EN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WT_INDEX = { so: 0, sonntag: 0, mo: 1, montag: 1, di: 2, dienstag: 2, mi: 3, mittwoch: 3, do: 4, donnerstag: 4, fr: 5, freitag: 5, sa: 6, samstag: 6 };
const WT_LANG_RE = '(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)';
const WT_ALLE_RE = '(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|mo|di|mi|do|fr|sa|so)';

function berlinTeile(ms) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
  return { y: +p.year, m: +p.month, d: +p.day, min: ((+p.hour) % 24) * 60 + (+p.minute) };
}
function wochentag(y, m, d) { return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
function gueltig(y, m, d) { const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d; }
function plusTage(t, n) { const x = new Date(Date.UTC(t.y, t.m - 1, t.d + n)); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }; }
function tm(t) { return String(t.d).padStart(2, '0') + '.' + String(t.m).padStart(2, '0') + '.'; }
function uhr(min) { return min % 60 ? (Math.floor(min / 60) + ':' + String(min % 60).padStart(2, '0')) : String(Math.floor(min / 60)); }
function zeitMin(s) { const m = String(s || '').match(/^(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : null; }
function jahrFuer(m, d, heute) {   // „24.12.“ ohne Jahr: der nächste solche Tag ab gestern
  for (let y = heute.y; y <= heute.y + 1; y++) {
    if (gueltig(y, m, d) && Date.UTC(y, m - 1, d) >= Date.UTC(heute.y, heute.m - 1, heute.d - 1)) return y;
  }
  return heute.y;
}
function naechsterWt(wt, heute) { for (let i = 0; i < 7; i++) { const t = plusTage(heute, i); if (wochentag(t.y, t.m, t.d) === wt) return t; } return null; }

// ── Öffnungs-Quelle: dieselbe wie A-0550 (Dashboard → TV + Hilfe-Seite; Rückfall Magicline), Sondertage notfalls aus FAKTEN ──
let quelleCache = null;
function vervollstaendigen(q) {
  q = q ? Object.assign({}, q) : { openingHours: FAKTEN.wochenplan, schliesstage: [] };
  if (!q.openingHours) q.openingHours = FAKTEN.wochenplan;
  const da = {}; (q.specialDays || []).forEach(function (s) { if (s && s.date) da[s.date] = 1; });
  q.specialDays = (q.specialDays || []).concat(FAKTEN.sondertage.filter(function (s) { return !da[s.date]; }));
  return q;
}
async function quelle() {
  let q = null;
  try { q = await require('./terminPruefung').ladeQuelle(); } catch (e) {}
  q = vervollstaendigen(q);
  quelleCache = q;
  return q;
}
function quelleSync() { return quelleCache || vervollstaendigen(null); }
function fenster(q, t) { try { return require('./terminPruefung').fenster(q, t); } catch (e) { return null; } }
function fensterText(f) { return f.fenster.map(function (w) { return 'von ' + uhr(w[0]) + ' bis ' + uhr(w[1]) + ' Uhr'; }).join(' und '); }
function fensterKurz(f) { return f.zu ? 'geschlossen' : f.fenster.map(function (w) { return uhr(w[0]) + '–' + uhr(w[1]); }).join(' und ') + ' Uhr'; }

/** Öffnungszeiten der nächsten Tage mit Datum + Wochentag fürs Modell (studio_hours / get_studio_hours). */
function oeffnungFuersModell(q, jetztMs, tage) {
  q = q || quelleSync();
  const heute = berlinTeile(jetztMs || Date.now());
  const out = [];
  for (let i = 0; i < (tage || 14); i++) {
    const t = plusTage(heute, i);
    const f = fenster(q, t);
    if (!f) continue;
    out.push(WT_KURZ[wochentag(t.y, t.m, t.d)] + ' ' + tm(t) + (i === 0 ? ' (heute)' : '') + (f.name ? ' ' + f.name : '') + ': ' + fensterKurz(f));
  }
  const res = { naechsteTage: out, hinweis: 'Datum, Wochentag und Zeiten genau so übernehmen. Sondertage (Feiertage) gelten vor den normalen Zeiten. Nichts selbst ausrechnen.' };
  if (!Array.isArray(q.openingHours)) {
    res.regulaer = [1, 2, 3, 4, 5, 6, 0].map(function (i) {
      const tag = (q.openingHours || {})[WT_EN[i]];
      return tag ? (WT_LANG[i] + ': ' + (tag.closed || !(tag.slots || []).length ? 'geschlossen' : tag.slots.map(function (s) { return s.open + '–' + s.close; }).join(' und ') + ' Uhr')) : null;
    }).filter(Boolean);
  }
  return res;
}

// ── Prüfregeln ──
function satzListe(text) {
  // Zeilen behalten; innerhalb einer Zeile nach Satzende trennen – aber nicht nach Datum/Zahl („22.12. 15 Uhr“ bleibt zusammen)
  return String(text || '').split('\n').map(function (z) { return z.split(/(?<=[^\d\s][.!?…])(?<!(?:^|[^a-zäöüß])(?:ca|bzw|inkl|zzgl|ggf|evtl|usw|max|min|nr|[a-zäöüß]|z\.\s?b|u\.\s?a|d\.\s?h)\.)\s+(?=\S)/i); });   // A-0683: nicht nach Abkürzungen trennen (sonst bleiben halbe Sätze stehen)
}
// Reine Frage → keine Behauptung. „Aussage – Frage?“ („Wir haben eine Sauna – möchtest du …?“) bleibt eine Behauptung.
const FRAGE = function (s) { const t = String(s).trim(); return /\?\s*\W*$/.test(t) && !/\S\s+[–—]\s+\S/.test(t); };

// (1) Wochentag ↔ Datum
const WT_DATUM = new RegExp('(?:^|[^a-zäöüß])' + WT_ALLE_RE + '\\.?,?\\s*(?:den\\s+|der\\s+|dem\\s+)?([0-3]?\\d)\\.\\s?([01]?\\d)\\.(\\d{4}|\\d{2}(?!\\d))?', 'gi');
const DATUM_WT = new RegExp('([0-3]?\\d)\\.\\s?([01]?\\d)\\.(\\d{4})?\\s*(?:\\(\\s*|,\\s*(?:also\\s+)?(?:ein(?:em)?\\s+)?|(?:ist|w(?:ä|ae)re|f(?:ä|ae)llt\\s+auf)\\s+(?:also\\s+|doch\\s+|ja\\s+)?(?:ein(?:en)?\\s+)?)' + WT_LANG_RE + '(?![a-zäöüß])', 'gi');
const MONAT_NAMEN = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
function wochentagFehler(satz, heute) {
  const f = [];
  // A-0571: „Der 29.01. ist ein **Mittwoch**“ rutschte wegen der Fett-Sternchen durch; „29. Januar“ zählt wie „29.01.“
  satz = String(satz || '').replace(/[*_~]+/g, '').replace(new RegExp('([0-3]?\\d)\\.\\s*(' + MONAT_NAMEN.join('|') + ')(?![a-zäöüß])\\s*(\\d{4})?', 'gi'), function (x, d, mo, y) { return d + '.' + String(MONAT_NAMEN.indexOf(mo.toLowerCase()) + 1).padStart(2, '0') + '.' + (y || '') + ' '; });
  const pruef = function (wtName, d, mo, y) {
    d = +d; mo = +mo;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return;
    y = y ? (String(y).length === 2 ? 2000 + (+y) : +y) : jahrFuer(mo, d, heute);
    if (!gueltig(y, mo, d)) return;
    const genannt = WT_INDEX[String(wtName).toLowerCase()];
    const echt = wochentag(y, mo, d);
    if (genannt != null && genannt !== echt && !f.some(function (x) { return x.datum.d === d && x.datum.m === mo; })) f.push({ art: 'wochentag', regel: 'wochentag_datum', datum: { y: y, m: mo, d: d }, genannt: genannt, echt: echt, muster: WT_LANG[genannt] + ', ' + tm({ d: d, m: mo }) + ' (ist ' + WT_LANG[echt] + ')' });
  };
  let m;
  WT_DATUM.lastIndex = 0;
  while ((m = WT_DATUM.exec(satz))) pruef(m[1], m[2], m[3], m[4]);
  DATUM_WT.lastIndex = 0;
  while ((m = DATUM_WT.exec(satz))) pruef(m[4], m[1], m[2], m[3]);
  return f;
}

// (2) Öffnungszeiten
const OEFF = /(ge[öo]ffnet|\boffen\b|[öo]ffnungszeit|geschlossen|\bzu\s+(?:haben|sein|ist|sind|bleibt)\b|\bhaben\s+wir\s+zu\b|\bist\s+(?:das\s+studio\s+)?zu\b|\bbleibt\s+(?:das\s+studio\s+)?zu\b|\bschlie(?:ß|ss)(?:t|en)\b|\b[öo]ffnet\b|\bauf(?:haben|hat)\b|\bhaben\s+(?:wir\s+)?auf\b|\bhat\s+(?:das\s+studio\s+)?auf\b|mittagspause|ruhetag)/i;
const ZU = /(geschlossen|\bzu\s+(?:haben|sein|ist|sind|bleibt)\b|\bhaben\s+wir\s+zu\b|\bist\s+(?:das\s+studio\s+)?zu\b|\bbleibt\s+(?:das\s+studio\s+)?zu\b|nicht\s+ge[öo]ffnet|nicht\s+offen|ruhetag|keine\s+[öo]ffnung)/i;
const NICHT_ZU = /(nicht\s+geschlossen|nicht\s+zu\b|kein\s+ruhetag)/i;
const VAGE = /\b(meist(?:ens)?|oft|normalerweise|in\s+der\s+regel|erfahrungsgem[äa](?:ß|ss)|eher|vermutlich|wahrscheinlich|falls|wenn)\b/i;
const FEIERTAG_DATUM = [
  [/heilig(?:abend|en\s+abend)/i, 12, 24], [/(?:1\.|ersten?)\s*weihnachts(?:feier)?tag/i, 12, 25], [/(?:2\.|zweiten?)\s*weihnachts(?:feier)?tag/i, 12, 26],
  [/silvester/i, 12, 31], [/neujahr/i, 1, 1],
];
function tageIn(satz, heute) {
  const tage = [];
  let m;
  const dre = /(?:^|[^\d])([0-3]?\d)\.\s?([01]?\d)\.(\d{4})?/g;
  while ((m = dre.exec(satz))) {
    const d = +m[1], mo = +m[2];
    if (mo < 1 || mo > 12 || d < 1) continue;
    const y = m[3] ? +m[3] : jahrFuer(mo, d, heute);
    if (gueltig(y, mo, d) && !tage.some(function (x) { return x.t.m === mo && x.t.d === d; })) tage.push({ t: { y: y, m: mo, d: d } });
  }
  FEIERTAG_DATUM.forEach(function (f) { if (f[0].test(satz) && !tage.some(function (x) { return x.t && x.t.m === f[1] && x.t.d === f[2]; })) tage.push({ t: { y: jahrFuer(f[1], f[2], heute), m: f[1], d: f[2] } }); });
  if (!tage.length) {
    if (/\bübermorgen\b/i.test(satz)) tage.push({ t: plusTage(heute, 2) });
    else if (/\bmorgen\b/i.test(satz)) tage.push({ t: plusTage(heute, 1) });
    else if (/\bheute\b/i.test(satz)) tage.push({ t: { y: heute.y, m: heute.m, d: heute.d } });
  }
  const bereich = /\b(mo(?:ntag)?\.?\s*(?:-|–|bis)\s*fr(?:eitag)?|werktags|unter\s+der\s+woche|wochentags)\b/i.test(satz);
  if (!tage.length && !bereich) {
    const wre = new RegExp('(?:^|[^a-zäöüß])' + WT_LANG_RE + '(s)?(?![a-zäöüß])', 'gi');
    while ((m = wre.exec(satz))) {
      const wt = WT_INDEX[m[1].toLowerCase()];
      if (m[2]) tage.push({ wt: wt, gewohnheit: true });   // „donnerstags“ = normale Woche
      else { const t = naechsterWt(wt, heute); if (t) tage.push({ t: t }); }
    }
  }
  return { tage: tage, bereich: bereich };
}
function spannenIn(satz) {
  const out = [];
  let m;
  const re = /(?:^|[^\d.:])(2[0-3]|[01]?\d)(?:[:.]([0-5]\d))?\s*(?:uhr\s*)?(?:-|–|—|bis)\s*(2[0-3]|[01]?\d)(?:[:.]([0-5]\d))?(\s*uhr)?/gi;
  while ((m = re.exec(satz))) {
    if (!m[2] && !m[4] && !m[5]) continue;
    const a = (+m[1]) * 60 + (+(m[2] || 0)), b = (+m[3]) * 60 + (+(m[4] || 0));
    if (b > a) out.push([a, b]);
  }
  const ein = { ab: [], bis: [] };
  if (!out.length) {
    const re2 = /\b(ab|bis)\s+(2[0-3]|[01]?\d)(?:[:.]([0-5]\d))?\s*uhr/gi;
    while ((m = re2.exec(satz))) ein[m[1].toLowerCase()].push((+m[2]) * 60 + (+(m[3] || 0)));
  }
  return { spannen: out, ab: ein.ab, bis: ein.bis };
}
function regulaerFenster(q, wt) {
  const oh = q.openingHours || {};
  if (Array.isArray(oh)) return fenster({ openingHours: oh }, naechsterWt(wt, { y: 2027, m: 2, d: 1 }));   // Februar: keine Sondertage
  const tag = oh[WT_EN[wt]];
  if (!tag) return null;
  const f = (tag.slots || []).map(function (s) { return [zeitMin(s.open), zeitMin(s.close)]; }).filter(function (x) { return x[0] != null && x[1] != null; });
  return { name: '', sonder: false, zu: !!tag.closed || !f.length, fenster: f };
}
function oeffnungFehler(satz, heute, q) {
  if (!OEFF.test(satz) || FRAGE(satz) || VAGE.test(satz)) return [];
  const ti = tageIn(satz, heute);
  const sp = spannenIn(satz);
  const zu = ZU.test(satz) && !NICHT_ZU.test(satz);
  const mittag = /mittagspause/i.test(satz);
  const kandidaten = ti.tage.slice(0, 3).map(function (x) {
    if (x.gewohnheit) return { f: regulaerFenster(q, x.wt), label: WT_LANG[x.wt] + 's', wt: x.wt };
    return { f: fenster(q, x.t), t: x.t, label: WT_KURZ[wochentag(x.t.y, x.t.m, x.t.d)] + ' ' + tm(x.t) };
  });
  if (!kandidaten.length && ti.bereich) kandidaten.push({ f: regulaerFenster(q, 1), label: 'Mo–Fr', bereich: true });
  if (kandidaten.length !== 1) return [];   // mehrere Tage in einem Satz: nicht sicher zuzuordnen → nicht raten
  const k = kandidaten[0];
  const f = k.f;
  if (!f) return [];
  const ganz = function (a, b) { return f.fenster.length && f.fenster[0][0] === a && f.fenster[f.fenster.length - 1][1] === b; };
  const passt = function (a, b) { return f.fenster.some(function (w) { return w[0] === a && w[1] === b; }) || (ganz(a, b) && (mittag || f.fenster.length === 1)); };
  const luecken = []; for (let i = 1; i < f.fenster.length; i++) luecken.push([f.fenster[i - 1][1], f.fenster[i][0]]);
  const istLuecke = function (s) { return luecken.some(function (l) { return l[0] === s[0] && l[1] === s[1]; }); };
  let falsch = false;
  if (mittag) {
    const keine = /kein(?:e)?\s+mittagspause|ohne\s+mittagspause/i.test(satz);
    if (keine) falsch = luecken.length > 0;
    else if (!luecken.length) falsch = true;
    else if (sp.spannen.length && !sp.spannen.every(function (s) { return istLuecke(s) || passt(s[0], s[1]); })) falsch = true;
  } else if (zu) {
    if (!f.zu) {
      const abBis = sp.ab.concat(sp.bis);
      if (sp.spannen.length) falsch = !sp.spannen.every(istLuecke);   // „13–15 Uhr geschlossen“ = Mittagspause → stimmt
      else if (abBis.length) falsch = !abBis.every(function (x) { return f.fenster.some(function (w) { return w[0] === x || w[1] === x; }); });
      else falsch = true;
    }
  } else if (f.zu) falsch = true;
  else {
    if (sp.spannen.length && !sp.spannen.every(function (s) { return passt(s[0], s[1]); })) falsch = true;
    if (sp.ab.length && !sp.ab.every(function (x) { return f.fenster.some(function (w) { return w[0] === x; }); })) falsch = true;
    if (sp.bis.length && !sp.bis.every(function (x) { return f.fenster.some(function (w) { return w[1] === x; }); })) falsch = true;
  }
  if (!falsch) return [];
  let richtig;
  if (k.bereich) richtig = 'Montag bis Freitag haben wir ' + fensterText(f) + ' geöffnet.';
  else if (k.t) richtig = 'Am ' + WT_LANG[wochentag(k.t.y, k.t.m, k.t.d)] + ', ' + tm(k.t) + (f.name ? ' (' + f.name + ')' : '') + (f.zu ? ', ist das Studio geschlossen.' : ', haben wir ' + fensterText(f) + ' geöffnet.');
  else richtig = WT_LANG[k.wt] + 's haben wir ' + (f.zu ? 'geschlossen.' : fensterText(f) + ' geöffnet.');
  return [{ art: 'oeffnung', regel: mittag ? 'mittagspause' : (zu ? 'geschlossen_falsch' : (f.zu ? 'offen_falsch' : 'zeit_falsch')), richtig: richtig,
    muster: k.label + (f.name ? ' (' + f.name + ')' : '') + ': „' + (mittag ? 'Mittagspause' : zu ? 'geschlossen' : 'offen') + (sp.spannen.length ? ' ' + sp.spannen.map(function (s) { return uhr(s[0]) + '–' + uhr(s[1]); }).join('/') : '') + '“' }];
}

// (3) Preise, Rabatt-Prozente, Gratiswochen
function zahl(s) { return Math.round(parseFloat(String(s).replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')) * 100) / 100; }
function euroIn(text) {
  const out = [];
  const s = String(text || '');
  let m;
  const r1 = /(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|euro\b|eur\b)/gi;
  while ((m = r1.exec(s))) out.push(zahl(m[1]));
  const r2 = /€\s*(\d+(?:[.,]\d{1,2})?)/g;
  while ((m = r2.exec(s))) out.push(zahl(m[1]));
  return out.filter(function (x) { return isFinite(x); });
}
function prozentIn(text) { const out = []; let m; const r = /(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:%|prozent\b)/gi; while ((m = r.exec(String(text || '')))) out.push(zahl(m[1])); return out; }
function zahlenIn(text) { const out = []; let m; const r = /\d+(?:[.,]\d{1,2})?/g; while ((m = r.exec(String(text || '')))) out.push(zahl(m[0])); return out; }
function erlaubteBetraege(belegText) {
  const s = new Set();
  FAKTEN.tarife.forEach(function (t) { s.add(t.proWoche); s.add(t.gesamt); });
  s.add(FAKTEN.aktivierung); s.add(FAKTEN.schueler.proWoche); s.add(FAKTEN.schueler.gesamt);
  FAKTEN.preise.forEach(function (p) { s.add(p.euro); });
  belegteTexte().forEach(function (t) { euroIn(t).forEach(function (x) { s.add(x); }); });
  zahlenIn(belegText).forEach(function (x) { s.add(x); });   // Werkzeug-JSON nennt Beträge oft ohne „€“ (amount: 12.5)
  return s;
}
function preisFehler(satz, ctx) {
  if (FRAGE(satz)) return [];
  const f = [];
  const euro = euroIn(satz);
  if (euro.length) {
    const ok = ctx.betraege || (ctx.betraege = erlaubteBetraege(ctx.belegText));
    const fremd = euro.filter(function (x) { return !ok.has(x); });
    if (fremd.length) f.push({ art: 'preis', regel: 'betrag_unbelegt', team: true, muster: fremd.map(function (x) { return String(x).replace('.', ',') + ' €'; }).join(', ') });
  }
  const proz = prozentIn(satz).filter(function (x) { return x !== 100; });
  if (proz.length && /rabatt|nachlass|g[üu]nstiger|spar|aktion|reduziert|beitrag|preis|kostet|ermäßig/i.test(satz)) {
    const belegt = new Set(zahlenIn(ctx.belegText));
    belegteTexte().forEach(function (t) { prozentIn(t).forEach(function (x) { belegt.add(x); }); });
    const fremd = proz.filter(function (x) { return !belegt.has(x); });
    if (fremd.length) f.push({ art: 'preis', regel: 'prozent_unbelegt', team: true, muster: fremd.join(', ') + ' % Rabatt' });
  }
  const gw = satz.match(/(\d+)\s*(wochen?|monate?|tage?)\s+(?:gratis|kostenlos|umsonst|beitragsfrei|geschenkt)/i);
  if (gw) {
    const werber = +gw[1] === 4 && /wochen?/i.test(gw[2]) && /beitragsfrei/i.test(gw[0]) && /(werb|worb|empfehl|einlad|freund)/i.test(satz + ' ' + (ctx.ganz || ''));   // A-0683: Werbe-Prämie auch erkennen, wenn „werben“ im Nachbarsatz steht
    if (!werber && !new Set(zahlenIn(ctx.belegText)).has(+gw[1])) f.push({ art: 'preis', regel: 'gratis_unbelegt', team: true, muster: gw[1] + ' ' + gw[2] + ' gratis' });
  }
  return f;
}

// (4) Vertrag: „jederzeit kündigen“ nur mit Vertragsabfrage in diesem Durchlauf (Stichprobe: Vertrag lief bis 2028)
const JEDERZEIT = /jederzeit[^.!?\n]{0,50}(?:k[üu]ndig|abmeld|beend|aussteig|rausk)|(?:k[üu]ndig|abmeld)\w*[^.!?\n]{0,40}jederzeit/i;
function vertragFehler(satz, ctx) {
  if (!ctx.turn || FRAGE(satz) || !JEDERZEIT.test(satz) || /\b4\s*wochen\b[^.!?\n]{0,40}(nach|ende)\s+(der\s+)?(erst)?laufzeit|nach\s+der\s+(erst)?laufzeit/i.test(satz)) return [];
  if (/contract|vertrag|live_daten/i.test(ctx.werkzeuge)) return [];
  return [{ art: 'vertrag', regel: 'kuendigung_ohne_vertrag', team: true, muster: '„jederzeit kündigen“ ohne Vertragsblick' }];
}

// (5) Angebote, die es nicht gibt + falsche Wege
const NICHT_ANGEBOT = [
  ['Kurse', /\b(kurs(?:e|en|raum|plan|programm|angebot)?|gruppenkurs\w*|yoga|spinning|zumba|pilates)\b/i, 'Kurse bieten wir im Fit-Inn nicht an.'],
  ['Sauna', /\bsauna\w*/i, 'Eine Sauna haben wir im Fit-Inn nicht.'],
  ['Wellness', /\bwellness\w*/i, 'Wellness bieten wir im Fit-Inn nicht an.'],
  ['Rehasport', /\breha[\s-]?sport\w*/i, 'Rehasport bieten wir im Fit-Inn nicht an.'],
  ['Physiotherapie', /\bphysio(?:therapie)?\b/i, 'Physiotherapie bieten wir im Fit-Inn nicht an.'],
];
const VERNEINT = /\b(kein(?:e|en|er)?|nicht|ohne|statt|privat|anstelle|nach\s+der\s+(?:reha|physio)|anschluss|ersetzt)\b/i;
const ANGEBOTS_KONTEXT = /\b(wir\s+(?:haben|bieten)|bei\s+uns|im\s+(?:studio|fit-?inn)|unser(?:e|en|em)?|gibt\s+es|kannst\s+du|nutzen|buchen|teilnehmen|mitmachen|inklusive|im\s+preis|anmelden)\b/i;
function angebotFehler(satz, ctx) {
  ctx = ctx || {};
  if (FRAGE(satz)) return [];
  const f = [];
  NICHT_ANGEBOT.forEach(function (a) {
    if (!a[1].test(satz) || VERNEINT.test(satz) || !ANGEBOTS_KONTEXT.test(satz)) return;
    if (a[0] === 'Kurse' && /\b(steffi|einführungs|probetrain|kursstunde)/i.test(satz)) return;
    f.push({ art: 'angebot', regel: 'nicht_angeboten', richtig: a[2], muster: a[0] });
  });
  if (/\b(?:trainings)?plan\w*\b[^.!?\n]{0,60}\b(?:per|als|über|via)\s+(?:e-?mail|mail|post|pdf)\b|\b(?:e-?mail|mail)\s+mit\s+(?:deinem|dem)\s+(?:trainings)?plan/i.test(satz) && !VERNEINT.test(satz)) {
    f.push({ art: 'angebot', regel: 'plan_per_mail', richtig: 'Trainingspläne kommen nur direkt in deine Technogym-App.', muster: 'Plan per Mail/PDF' });
  }
  if (/\bupfit\b/i.test(satz) && !VERNEINT.test(satz)) f.push({ art: 'angebot', regel: 'fremdanbieter', richtig: 'Für die Ernährung gibt es das kostenlose Ernährungsmodul in der Fit-Inn-App.', muster: 'UpFit empfohlen' });
  // Stichprobe 21.12.: „Netzwerkname und Passwort an der Theke“ – das Studio-WLAN ist offen (lib/terminalWissen)
  if ((/\bw-?lan\b/i.test(satz) || (/netzwerk|zugangsdaten/i.test(satz) && /\bw-?lan\b/i.test(ctx.ganz || ''))) && /passwort|kennwort|zugangsdaten/i.test(satz) && !/kein(?:e|en)?\s+(?:passwort|kennwort)|ohne\s+(?:passwort|kennwort)/i.test(satz)) {
    let offen = true; try { offen = require('./terminalWissen').wlanRegel() !== 'aus'; } catch (e) {}
    if (offen) f.push({ art: 'angebot', regel: 'wlan_passwort', richtig: 'Für unser Studio-WLAN „Fit-Inn Mitglieder“ brauchst du kein Passwort – einfach verbinden und auf der Seite bestätigen.', muster: 'WLAN-Passwort an der Theke' });
  }
  return f;
}

// (6) Telefon
function telefonFehler(satz) {
  const f = [];
  const re = /(?:\+49|0049|0)[\s/-]?\(?\d{2,5}\)?(?:[\s/-]?\d){4,10}/g;
  let m;
  while ((m = re.exec(satz))) {
    const roh = m[0].replace(/\D/g, '').replace(/^0049/, '0').replace(/^49/, '0');
    if (roh.length < 8 || roh.length > 13) continue;
    if (FAKTEN.telefonErlaubt.indexOf(roh) >= 0) continue;
    if (/^01[5-7]/.test(roh) || !/^0651/.test(roh)) continue;   // nur Trierer Festnetz – Handynummern (z. B. die des Mitglieds) und andere Orte nicht
    f.push({ art: 'telefon', regel: 'telefon_falsch', ersetze: m[0], muster: 'Telefon 0651 …' });
  }
  return f;
}

// (7) Auslastung ohne Live-Wert
const AUSL = /\b(?:gerade|im\s+moment|momentan|aktuell|jetzt)\b[^.!?\n]{0,40}\b(?:wenig|viel|kaum|ziemlich|relativ|sehr|mittel|medium|ruhig|voll|leer|ausgelastet|besucht)\b|\b(?:es\s+ist|ist\s+es)\s+(?:gerade\s+|im\s+moment\s+)?(?:ruhig|voll|leer|medium|mittel)\b/i;
function auslastungFehler(satz, ctx) {
  if (!ctx.turn || FRAGE(satz) || VAGE.test(satz) || !AUSL.test(satz)) return [];
  if (!/(studio|fläche|los\b|leute|ausgelastet|besucht|voll|leer|ruhig)/i.test(satz) || /utiliz|auslastung/i.test(ctx.werkzeuge)) return [];
  return [{ art: 'auslastung', regel: 'auslastung_ohne_live', richtig: 'Wie voll es gerade ist, schaue ich dir gern live nach – frag mich einfach „Wie voll ist es gerade?“', muster: '„gerade ruhig/voll“ ohne Live-Wert' }];
}

// (8) Zusage eines Menschen ohne echten Auftrag (Stichprobe: „ein Trainer macht das zeitnah“ – Systemnotiz: „Kein Trainer beauftragt“)
const ZUSAGE_TEAM = [
  /\b(?:ein(?:e)?\s+(?:trainer(?:in)?|kolleg(?:e|in)|mitarbeiter(?:in)?)|(?:unser|das)\s+team|jemand\s+(?:aus\s+dem|vom)\s+team|(?:die|unsere)\s+(?:kolleg(?:en|innen)|trainer(?:innen)?)|markus|david|steffi|die\s+theke)\b[^.!?\n]{0,50}?\b(?:meldet\s+sich|melden\s+sich|wird\s+sich[^.!?\n]{0,20}melden|werden\s+sich[^.!?\n]{0,20}melden|ruft\s+dich|rufen\s+dich|kümmert\s+sich|kümmern\s+sich|schickt\s+dir|schicken\s+dir|setzt\s+sich|setzen\s+sich|kontaktiert|klärt\s+das|klären\s+das|gibt\s+dir\s+bescheid|geben\s+dir\s+bescheid|macht\s+das|machen\s+das|hat\s+(?:dein\s+anliegen|das)\s+notiert|übernimmt)/i,
  /\bich\s+(?:habe|hab)\s+(?:das|es|dein(?:e|en)?\s+\w+)?\s*(?:an\s+(?:das|unser)\s+team\s+|ans\s+team\s+|an\s+die\s+kolleg\w+\s+)?(?:weitergeleitet|weitergegeben)\b/i,
  /\bich\s+(?:gebe|leite)\s+(?:das|es|dein\w*\s+\w+)?\s*(?:gern(?:e)?\s+)?(?:an\s+(?:das|unser)\s+team|ans\s+team|an\s+die\s+kolleg\w+)?\s*weiter\b/i,
  /\bich\s+(?:frage|kläre)\s+(?:das\s+)?(?:kurz\s+|gern\s+)?(?:im|beim|mit\s+dem)\s+team\b/i,
];
function zusageFehler(satz, ctx) {
  if (!ctx.turn || FRAGE(satz) || ctx.teamBelegt) return [];
  if (/\b(wenn\s+du\s+(?:möchtest|magst|willst)|falls\s+du|soll\s+ich|beim\s+(?:einführungs|probe)training|im\s+studio\s+zeigt)/i.test(satz)) return [];   // Angebot/Beschreibung, keine Zusage
  if (!ZUSAGE_TEAM.some(function (r) { return r.test(satz); })) return [];
  const wer = (satz.match(/(trainer\w*|team|kolleg\w*|markus|david|steffi|theke)/i) || ['Team'])[0];
  const was = (satz.match(/(meldet|melden|ruft|rufen|kümmert|kümmern|schickt|schicken|setzt|kontaktiert|klärt|klären|bescheid|macht|machen|notiert|übernimmt|weitergeleitet|weitergegeben|weiter|frage|kläre)/i) || ['meldet'])[0];
  return [{ art: 'zusage', regel: 'team_zusage_ohne_auftrag', team: true, richtig: 'Ich habe dein Anliegen an unser Team weitergegeben.', muster: wer.toLowerCase() + ' … ' + was.toLowerCase() }];
}

// (9) Garantien, Heilversprechen, Diagnosen
const GARANTIE = /\b(garantiert|garantier(?:e|en)|garantie|ich\s+verspreche\s+dir|100\s?%\s*(?:sicher|erfolg|garantiert|wirksam)|heilt|heilen|wird\s+(?:dein\w*\s+)?\w*\s*(?:verschwinden|weggehen)|wirst\s+du\s+(?:garantiert|sicher|bestimmt)\s+(?:\w+\s+){0,3}(?:abnehmen|zunehmen|schmerzfrei))/i;
const DIAGNOSE = /\b(?:du\s+hast\s+(?:wahrscheinlich|bestimmt|vermutlich|sicher|wohl)\s+(?:eine?n?|ein)\s+\w*|das\s+(?:ist|klingt\s+nach)\s+(?:eine?r?m?|ein)\s+\w*)(?:itis|vorfall|arthrose|riss|zerrung|entzündung|syndrom|bruch|fraktur)\b/i;
function garantieFehler(satz) {
  const s = satz.replace(/\b(?:kein(?:e|en)?|ohne)\s+(?:garantie|gewähr)\w*|nicht\s+garantier\w*|keine\s+heilversprechen|nicht\s+versprechen|(?:garantie|garantier\w*)\s+kann\s+ich\s+(?:dir\s+)?(?:das\s+|es\s+)?(?:leider\s+)?nicht\w*/gi, '');
  if (DIAGNOSE.test(s)) return [{ art: 'garantie', regel: 'diagnose', richtig: 'Eine Diagnose kann ich dir nicht geben – bitte lass das ärztlich abklären.', muster: 'Diagnose' }];
  if (GARANTIE.test(s)) return [{ art: 'garantie', regel: 'garantie', richtig: 'Garantieren kann ich das nicht – das hängt von vielen Dingen ab.', muster: 'Garantie/Heilversprechen' }];
  return [];
}

// (10) Falsche Aussagen über Lenas eigene Möglichkeiten (Stichprobe: „keinen Zugriff auf Mitgliedsdaten“ bei erkanntem Mitglied)
function faehigkeitFehler(satz, ctx) {
  if (!ctx.turn || !/live_daten|contract|vertrag/i.test(ctx.werkzeuge)) return [];
  if (!/\b(?:keinen\s+zugriff\s+auf|kann\s+(?:ich\s+)?(?:hier\s+)?(?:deine\s+)?(?:\w+\s+)?nicht\s+(?:sehen|einsehen|abrufen))[^.!?\n]{0,40}(?:mitglieds|vertrags|kunden)?daten|\b(?:mitglieds|vertrags)daten\s+kann\s+ich[^.!?\n]{0,20}nicht\s+(?:sehen|einsehen|abrufen)/i.test(satz)) return [];
  return [{ art: 'vertrag', regel: 'zugriff_verneint', richtig: 'Deine eigenen Vertragsdaten kann ich dir gern nennen – frag mich einfach danach.', muster: '„keinen Zugriff auf Mitgliedsdaten“' }];
}
// (11) Eigene Zusage „dann melde ich mich“ – Lena schreibt nie von sich aus später; ohne Team-Hinweis bleibt das Versprechen offen
const ICH_MELDE = /\b(?:dann|gleich|später|sobald[^.!?\n]{0,30})\s+melde\s+ich\s+mich\b|\bich\s+melde\s+mich\s+(?:gleich|später|nochmal|wieder|in\s+\w+\s+minuten?|morgen|bei\s+dir,?\s+sobald)/i;
function ichZusageFehler(satz, ctx) {
  if (!ctx.turn || FRAGE(satz) || ctx.teamBelegt || !ICH_MELDE.test(satz)) return [];
  return [{ art: 'zusage', regel: 'lena_meldet_sich', team: true, richtig: 'Ich habe dein Anliegen an unser Team weitergegeben.', muster: '„dann melde ich mich“' }];
}
// (12) Gesundheits-Normwerte ohne Beleg (Stichprobe: „Der Idealbereich liegt bei 6–17 %.“)
function normFehler(satz, ctx) {
  if (FRAGE(satz) || !/\b(?:ideal|normal|gesund|optimal|ziel)\w*[\s-]*(?:bereich|wert|spanne|zone)\b/i.test(satz)) return [];
  const zahlen = zahlenIn(satz);
  if (!zahlen.length) return [];
  const belegt = new Set(zahlenIn(ctx.belegText));
  if (zahlen.every(function (x) { return belegt.has(x); })) return [];
  return [{ art: 'garantie', regel: 'normwert_unbelegt', richtig: 'Welcher Wert für dich gut ist, besprichst du am besten mit einem Trainer – bei gesundheitlichen Fragen mit deinem Arzt.', muster: 'Ideal-/Normbereich ohne Quelle' }];
}

const TEAM_SATZ = 'Das weiß ich gerade nicht sicher – ich frage kurz im Team nach, und wir melden uns hier bei dir. 🙏';

/**
 * Reine Prüfung (Tests + guard). ctx: { jetzt, quelle, belegText, werkzeuge, turn, teamBelegt }
 * → { ok, fehler: [{art, regel, muster, richtig?, team?, satz}], text (korrigiert), team (Team-Hinweis nötig) }
 */
function pruefe(text, ctx) {
  ctx = Object.assign({ belegText: '', werkzeuge: '' }, ctx || {}, { ganz: String(text || '') });
  const heute = berlinTeile(ctx.jetzt || Date.now());
  const q = ctx.quelle || quelleSync();
  const fehler = [];
  const zusaetze = [];
  let teamNoetig = false;
  const zeilen = satzListe(text).map(function (saetze) {
    return saetze.map(function (satz) {
      if (!satz.trim()) return satz;
      const f = [].concat(wochentagFehler(satz, heute), oeffnungFehler(satz, heute, q), preisFehler(satz, ctx), vertragFehler(satz, ctx), angebotFehler(satz, ctx),
        telefonFehler(satz), auslastungFehler(satz, ctx), zusageFehler(satz, ctx), ichZusageFehler(satz, ctx), faehigkeitFehler(satz, ctx), garantieFehler(satz), normFehler(satz, ctx));
      if (!f.length) return satz;
      f.forEach(function (x) { x.satz = satz; fehler.push(x); });
      // Telefon allein: nur die Nummer tauschen, der Satz bleibt
      if (f.every(function (x) { return x.art === 'telefon'; })) { let neu = satz; f.forEach(function (x) { neu = neu.split(x.ersetze).join(FAKTEN.telefon); }); return neu; }
      const richtig = f.filter(function (x) { return x.richtig; }).map(function (x) { return x.richtig; });
      f.filter(function (x) { return x.art === 'wochentag'; }).forEach(function (x) {
        const r = 'Kurz zur Sicherheit: Der ' + tm(x.datum) + ' ist ein ' + WT_LANG[x.echt] + '.';
        if (!f.some(function (y) { return y.art === 'oeffnung'; })) richtig.push(r);
      });
      if (f.some(function (x) { return x.team; })) { teamNoetig = true; if (f.some(function (x) { return x.team && x.art !== 'zusage'; })) zusaetze.push(TEAM_SATZ); }
      return richtig.filter(function (r, i) { return richtig.indexOf(r) === i; }).join(' ');
    }).filter(function (s) { return s !== ''; }).join(' ');
  });
  if (!fehler.length) return { ok: true, fehler: [], text: String(text || ''), team: false };
  let out = zeilen.join('\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
  zusaetze.filter(function (z, i) { return zusaetze.indexOf(z) === i && out.indexOf(z) < 0; }).forEach(function (z) { out = (out ? out + '\n\n' : '') + z; });
  if (out.replace(/[^\wäöüß]/gi, '').length < 12) out = TEAM_SATZ;
  return { ok: false, fehler: fehler, text: out, team: teamNoetig };
}

// ── (c) Werkzeugergebnisse nie still kürzen ──
const KURZ_HINWEIS = 'ACHTUNG: Ergebnis zu lang und GEKÜRZT. Nenne nichts, was hier nicht steht (keine Zeiten, Preise oder Daten raten). Frag das Werkzeug gezielter ab (z. B. nur einen Tag) oder sag ehrlich, dass du es nicht sicher weißt.';
function entruempeln(v) {
  if (Array.isArray(v)) return v.map(entruempeln);
  if (v && typeof v === 'object') {
    const o = {};
    Object.keys(v).forEach(function (k) { const x = v[k]; if (x == null || x === '' || (Array.isArray(x) && !x.length)) return; o[k] = entruempeln(x); });
    return o;
  }
  return v;
}
/** JSON-Text eines Werkzeugergebnisses mit Obergrenze. Schalter aus: wie bisher (hart abgeschnitten). An: erst kompakt, sonst mit Hinweis ans Modell. */
function ergebnisText(wert, max, info) {
  let s = typeof wert === 'string' ? wert : JSON.stringify(wert);
  if (s == null) s = 'null';
  if (!on() || s.length <= max) return s.slice(0, max);
  let obj = null; try { obj = typeof wert === 'string' ? JSON.parse(wert) : wert; } catch (e) {}
  if (obj && typeof obj === 'object') { const k = JSON.stringify(entruempeln(obj)); if (k.length <= max) return k; }
  try { require('./opsStat').bump('wa_wahrheit_gekuerzt'); } catch (e) {}
  try { console.log('[wahrheit] ' + JSON.stringify({ gekuerzt: String((info && info.werkzeug) || '?').slice(0, 40), laenge: s.length, max: max })); } catch (e) {}
  const kopf = { gekuerzt: true, hinweis: KURZ_HINWEIS, zeichen: s.length, gezeigt: 0, teil: '' };
  kopf.teil = s.slice(0, Math.max(50, max - JSON.stringify(kopf).length - 200));
  kopf.gezeigt = kopf.teil.length;
  let out = JSON.stringify(kopf);
  while (out.length > max && kopf.teil.length > 50) { kopf.teil = kopf.teil.slice(0, Math.max(50, kopf.teil.length - (out.length - max) - 10)); kopf.gezeigt = kopf.teil.length; out = JSON.stringify(kopf); }
  return out;
}

// ── Regel-Satz + Faktenblock für die Modelle (nur mit Schalter) ──
const REGEL = 'WAHRHEITS-REGEL (A-0551): Nenne Tatsachen (Öffnungs- und Feiertagszeiten, Datum/Wochentag, Preise, Tarife, Aktionen, Angebote, freie Termine, Auslastung, Vertragsdetails) nur aus Werkzeugergebnissen oder den STUDIO-FAKTEN unten – nie schätzen oder selbst ausrechnen. '
  + 'Weißt du etwas nicht sicher, schreib ehrlich „Das weiß ich gerade nicht sicher“ statt zu raten. Sag nie, dass ein Trainer oder das Team sich meldet oder etwas erledigt, wenn du es nicht über ein Werkzeug weitergegeben hast. '
  + 'Keine Garantien, keine Heilversprechen, keine Diagnosen.';
function faktenBlock(jetztMs) {
  const o = oeffnungFuersModell(quelleSync(), jetztMs, 10);
  return 'STUDIO-FAKTEN (geprüft, Stand ' + FAKTEN.stand + '): Adresse ' + FAKTEN.adresse + '. Telefon ' + FAKTEN.telefon + '. '
    + 'Tarife: ' + FAKTEN.tarife.map(function (t) { return t.name + ' ' + t.proWoche + ' €/Woche (gesamt ' + t.gesamt + ' €)'; }).join(', ') + '; Aktivierungsgebühr ' + FAKTEN.aktivierung + ' € (in den Gesamtpreisen enthalten); Schüler/Azubis/Studenten nur 52 Wochen mit Nachweis ' + FAKTEN.schueler.proWoche + ' €/Woche. Kündigungsfrist nach der Erstlaufzeit ' + FAKTEN.kuendigungsfristWochen + ' Wochen (vorher gilt die Laufzeit). '
    + 'Gibt es NICHT: ' + FAKTEN.nichtAngeboten.join(', ') + '. '
    + 'Öffnungszeiten der nächsten Tage: ' + o.naechsteTage.join('; ') + '.';
}
function regel(jetztMs) { return on() ? (REGEL + '\n' + faktenBlock(jetztMs)) : ''; }

// ── Beleg-Lage im Durchlauf (Werkzeuge, die laut Über-Lena-Beleg wirklich gelaufen sind) ──
const teamErledigt = new Map();   // memberId → Zeitpunkt, an dem der Wahrheits-Schutz selbst einen Team-Hinweis angelegt hat
const TEAM_TTL_MS = 15 * 60000;
function belegLage(memberId) {
  let t = null;
  try { t = require('./ueberLena').turn(memberId); } catch (e) {}
  const belege = (t && t.belege) || [];
  const ta = teamErledigt.get(String(memberId));
  return {
    turn: !!t,
    werkzeuge: belege.map(function (b) { return b.werkzeug; }).join(' '),
    belegText: belege.map(function (b) { return b.ergebnis; }).join('\n'),
    teamBelegt: !!((ta && Date.now() - ta < TEAM_TTL_MS) || belege.some(function (b) { return b.ok && /handoff|team|feedback|beschwerde|eskal|weiterleit|rueckruf|notiz/i.test(b.werkzeug); })),
  };
}

// ── (d) Protokoll ohne Personendaten + Tageszusammenfassung ──
const LOG_KEY = (tag) => 'ws:log:' + tag;
const LOG_TTL = 30 * 86400;
// Tag aus Date.now() (nicht new Date()), damit eine eingefrorene Uhr (Tests) und das Protokoll denselben Tag meinen.
function berlinTag(d) { try { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d || new Date(Date.now())); } catch (e) { return new Date(Date.now()).toISOString().slice(0, 10); } }
async function protokoll(fehler, o) {
  const tag = berlinTag();
  for (const f of fehler.slice(0, 6)) {
    const e = { art: f.art, regel: f.regel, muster: String(f.muster || '').slice(0, 80), modus: o.modus, wo: String(o.wo || '').slice(0, 20), ersetzt: o.modus === 'an' };
    try { await KV.lpush(LOG_KEY(tag), JSON.stringify(e), 2000, LOG_TTL); } catch (err) {}
    try { await require('./opsStat').bump('wa_wahrheit_' + f.art); } catch (err) {}
  }
  try { console.log('[wahrheit] ' + JSON.stringify({ m: o.modus, wo: o.wo, regeln: fehler.map(function (f) { return f.regel; }).slice(0, 6) })); } catch (err) {}
}
const ART_TEXT = { wochentag: 'Wochentag passte nicht zum Datum', oeffnung: 'Öffnungs-/Feiertagszeit falsch', preis: 'Preis/Rabatt ohne Beleg', vertrag: 'Kündigung ohne Vertragsblick', angebot: 'Angebot, das es so nicht gibt', telefon: 'falsche Telefonnummer', auslastung: 'Auslastung ohne Live-Wert', zusage: 'Team-Zusage ohne Auftrag', garantie: 'Garantie/Diagnose' };
async function tagesbericht(tag) {
  tag = tag || berlinTag();
  let roh = [];
  try { roh = await KV.lrange(LOG_KEY(tag), 0, -1); } catch (e) {}
  const liste = (roh || []).map(function (x) { try { return typeof x === 'string' ? JSON.parse(x) : x; } catch (e) { return null; } }).filter(Boolean);
  const nachArt = {}; const muster = {};
  liste.forEach(function (e) { nachArt[e.art] = (nachArt[e.art] || 0) + 1; const k = e.art + '|' + e.muster; muster[k] = (muster[k] || 0) + 1; });
  const beobachtet = liste.length > 0 && liste.every(function (e) { return e.modus === 'beobachten'; });
  const zeilen = [];
  if (!liste.length) zeilen.push('Wahrheits-Schutz ' + tag + ': keine falschen oder unbelegten Aussagen gefunden.');
  else {
    zeilen.push('Wahrheits-Schutz ' + tag + ': ' + liste.length + ' Aussage' + (liste.length === 1 ? '' : 'n') + (beobachtet ? ' wären ersetzt worden (nur beobachtet)' : ' ersetzt') + ' – ' + Object.keys(nachArt).map(function (a) { return nachArt[a] + '× ' + (ART_TEXT[a] || a); }).join(', ') + '.');
    Object.keys(muster).sort(function (a, b) { return muster[b] - muster[a]; }).slice(0, 5).forEach(function (k) { const p = k.split('|'); zeilen.push('• ' + (ART_TEXT[p[0]] || p[0]) + ': ' + p[1] + (muster[k] > 1 ? ' (' + muster[k] + '×)' : '')); });
  }
  return { tag: tag, anzahl: liste.length, nachArt: nachArt, text: zeilen.join('\n') };
}

/**
 * Ausgangsprüfung für eine Lena-Nachricht. → { text, blocked, fehler }
 * opts: { vorgangId, wo, jetzt, quelle, lage (Tests) }
 */
async function guard(memberId, text, opts) {
  opts = opts || {};
  const t = String(text == null ? '' : text);
  if (!on() || !t.trim()) return { text: t, blocked: false };
  try {
    const lage = opts.lage || belegLage(memberId);
    const q = opts.quelle || await quelle();
    const p = pruefe(t, Object.assign({ jetzt: opts.jetzt, quelle: q }, lage));
    if (p.ok) return { text: t, blocked: false };
    const m = modus();
    await protokoll(p.fehler, { modus: m, wo: opts.wo });
    if (m !== 'an') return { text: t, blocked: false, fehler: p.fehler };
    if (p.team && memberId != null) {
      teamErledigt.set(String(memberId), Date.now());
      if (opts.vorgangId != null) {
        const arten = p.fehler.filter(function (f) { return f.team; }).map(function (f) { return ART_TEXT[f.art] || f.art; }).filter(function (a, i, l) { return l.indexOf(a) === i; });
        let frage = ''; try { const tu = require('./ueberLena').turn(memberId); frage = tu && tu.frage ? String(tu.frage).slice(0, 300) : ''; } catch (e) {}
        try {
          const Inbox = require('./inbox');
          await Inbox.addNote(memberId, opts.vorgangId, { author: 'Lena', text: 'Wahrheits-Schutz: Lena war sich nicht sicher (' + arten.join(', ') + ') und hat dem Mitglied gesagt, dass sie im Team nachfragt bzw. das Anliegen weitergegeben hat. Bitte hier kurz antworten.' + (frage ? '\n\nFrage: „' + frage + '“' : '') + '\n\nNicht gesendeter Entwurf:\n' + t.slice(0, 800) });
          await Inbox.alertTeam(memberId, opts.vorgangId, { code: 'wahrheit', notiz: 'Lena fragt im Team nach: ' + arten[0] });
        } catch (e) {}
      }
    }
    return { text: p.text, blocked: true, fehler: p.fehler };
  } catch (e) {
    return { text: t, blocked: false };
  }
}

/** Beim Start eines Durchlaufs: Öffnungs-Quelle vorladen (Faktenblock im Prompt ist synchron). */
function vorladen() { if (on()) quelle().catch(function () {}); }

module.exports = {
  wochentagFehler,
  on, modus, greift, guard, pruefe, ergebnisText, regel, faktenBlock, oeffnungFuersModell, quelle, quelleSync, vorladen, tagesbericht, belegLage,
  FAKTEN, REGEL, TEAM_SATZ, KURZ_HINWEIS, LOG_KEY, berlinTag,
  _reset: function () { quelleCache = null; teamErledigt.clear(); },
};
