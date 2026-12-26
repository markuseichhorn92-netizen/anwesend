'use strict';
// A-0514 (Markus 19.12.2026: „Die soll schon auch alles wissen, was zum Beispiel auch bei den Terminals ist“):
// Lena (WhatsApp, Website-Chat, Mitglieder-Lena) liest dieselben Inhalte wie die Infoterminals im Studio.
//
// Eine Quelle: die Terminal-Inhalte (inhalte.json + app/paket + app/ernaehrung auf dem Terminal-Server).
//   exportieren(quellen) wandelt sie in Wissens-Dokumente { id, title, body, cat } um (nur Positivliste, nie Passwörter,
//   nie Technik-/Mitarbeiter-WLANs). Zwei Wege zu Lena, wie bei lenaWissen:
//     1. lib/data/terminal-wissen.json – Stand im Bild (scripts/terminal-wissen-export.js erzeugt die Datei)
//     2. KV `lena:terminal` – frischer Stand ohne Neubau (lena-terminal-sync schreibt ihn nach jeder Terminaländerung)
//   lib/finn/knowledge.js nimmt die Dokumente als Quelle „terminal“ in die Suche (Concierge/Lead/Team);
//   die WhatsApp-Lena fragt sie über das Werkzeug studio_wissen (waAgent).
// Schalter LENA_TERMINAL_WISSEN=0 schaltet alles ab. Wirft nie.
//
// WLAN-Passwort-Regel (Schalter LENA_WLAN_PASSWORT): Das Studio-WLAN „Fit-Inn Mitglieder“ hat am Terminal KEIN Passwort (offenes
// WLAN mit Bestätigungsseite). Zugangsdaten werden nie aus den Terminal-Inhalten übernommen (Sperrliste), und:
//   mitglied (Standard) = gäbe es je ein öffentliches Passwort: nur an erkannte Mitglieder/Probetrainings-Interessierte im Studio
//   aus                 = Zugangsdaten nie nennen, auf die Theke verweisen

const crypto = require('crypto');
const KEY = 'lena:terminal';
const CACHE_MS = 5 * 60 * 1000;
const MAX_DOCS = 160;
const MAX_BODY = 2800;

let SEED = { stand: '', docs: [] };
try { SEED = require('./data/terminal-wissen.json') || SEED; } catch (e) { /* ohne Datei: nur KV */ }
let cache = { at: 0, kv: null };
let laden = null;

function on() { return process.env.LENA_TERMINAL_WISSEN !== '0'; }

// ── Umwandlung ───────────────────────────────────────────────────────────
const de = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? (x.de != null ? x.de : '') : (x == null ? '' : x));
const nett = (s) => String(s == null ? '' : s).replace(/\*\*/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
const liste = (a) => (Array.isArray(a) ? a : []).map((x) => nett(de(x))).filter(Boolean);
const TAGE = { 1: 'Montag', 2: 'Dienstag', 3: 'Mittwoch', 4: 'Donnerstag', 5: 'Freitag', 6: 'Samstag', 0: 'Sonntag' };

// Sperre: Technik-/Mitarbeiter-WLANs, Zugangsdaten, interne Adressen kommen nie in Lenas Wissen.
const SPERRE = [
  /\bpasswor\w*\s*[:=]\s*[^\s„“\"'»«]/i, /\bkennwort\s*[:=]\s*[^\s„“\"'»«]/i, /\bpsk\b/i, /\bapi[-_ ]?key\b/i, /\bsecret\b/i, /\btoken\b/i,
  /\b(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+(?:\.\d+)?\b/, /\b[0-9a-f]{2}(?::[0-9a-f]{2}){5}\b/i,
  /\bkiosk[-_ ]?wlan\b/i, /\bverwaltung[-_ ]?wlan\b/i, /\bmitarbeiter[-_ ]?wlan\b/i, /\bheim[-_ ]?wlan\b/i, /\bstaff[-_ ]?wlan\b/i, /\bgast[-_ ]?wlan\b/i, /\bunifi\b/i,
];
function unbedenklich(text) { return !SPERRE.some((rx) => rx.test(String(text || ''))); }

function doc(id, title, body, cat) {
  const b = nett(body).slice(0, MAX_BODY);
  const t = nett(title).slice(0, 120);
  if (!id || !t || !b || !unbedenklich(t + ' ' + b)) return null;
  return { id: String(id).slice(0, 60), title: t, body: b, cat: cat || 'Terminal' };
}

function zeitenText(z) {
  if (!z || !z.woche) return '';
  const kurz = (s) => String(s).replace(/^0/, '');
  const fmt = (p) => p.map((s) => kurz(s[0]) + '–' + kurz(s[1]) + ' Uhr').join(' und ');
  const gruppen = []; // aufeinanderfolgende Werktage mit gleichen Zeiten zusammenfassen (Mo–Fr)
  [1, 2, 3, 4, 5, 6, 0].forEach((tag) => {
    const p = z.woche[tag] || [];
    const l = gruppen[gruppen.length - 1];
    if (l && tag <= 5 && l.bis < tag && l.bis <= 5 && JSON.stringify(l.p) === JSON.stringify(p)) l.bis = tag; else gruppen.push({ von: tag, bis: tag, p: p });
  });
  const zeilen = gruppen.map((g) => (g.von === g.bis ? TAGE[g.von] : TAGE[g.von] + '–' + TAGE[g.bis]) + ': ' + (g.p.length ? fmt(g.p) : 'geschlossen'));
  const w1 = z.woche[1] || [];
  const mp = w1.length === 2 ? ' Werktags ist Mittagspause von ' + kurz(w1[0][1]) + ' bis ' + kurz(w1[1][0]) + ' Uhr.' : '';
  const ausn = (z.ausnahmen || []).map((a) => {
    const tage = Object.keys(a.tage || {}).sort().map((d) => {
      const t = a.tage[d]; const dt = d.split('-');
      return dt[2] + '.' + dt[1] + '. ' + nett(de(t.text)) + ': ' + ((t.zeiten || []).length ? fmt(t.zeiten) : 'geschlossen');
    });
    return nett(de(a.titel)) + ' – ' + tage.join('; ');
  });
  return 'Reguläre Öffnungszeiten laut Terminal: ' + zeilen.join('; ') + '.' + mp
    + (ausn.length ? ' Geänderte Zeiten: ' + ausn.join(' | ') + '.' : '')
    + ' Welche Zeiten gerade gelten (auch an Feiertagen), liefert live das Werkzeug Öffnungszeiten; das hat Vorrang.';
}

function wlanText(w) {
  if (!w) return '';
  const schritte = (w.schritte || []).map((s, i) => (i + 1) + '. ' + nett(de(s.titel)) + ' – ' + nett(de(s.text)));
  const ssid = nett(w.ssid || 'Fit-Inn Mitglieder');
  return nett(de(w.lead)) + ' Netzwerkname: „' + ssid + '“ (offenes WLAN ohne Passwort, mit Bestätigungsseite). So verbindet man sich:\n' + schritte.join('\n')
    + '\nPer QR-Code am Terminal geht es auch: ' + nett(de(w.qrText))
    + '\nProbleme: ' + nett(de(w.hilfe)) + '\n' + nett(de(w.recht));
}

/** quellen = { inhalte, paket?, ernaehrung? } (geparste JSON-Dateien des Terminals) → { stand, docs[] } */
function exportieren(quellen) {
  const q = quellen || {}; const I = q.inhalte || {}; const P = q.paket || {}; const E = q.ernaehrung || {};
  const out = []; const add = (d) => { if (d) out.push(d); };
  const themen = {}; (I.faqThemen || []).forEach((t) => { themen[t.id] = nett(de(t.titel)); });

  add(doc('terminal:wlan', 'WLAN im Studio (Fit-Inn Mitglieder) – so verbindest du dich', wlanText(I.wlan), 'WLAN'));
  add(doc('terminal:zeiten', 'Öffnungszeiten laut Infoterminal', zeitenText(I.zeiten), 'Zeiten & Anfahrt'));
  if (I.start) add(doc('terminal:anfahrt', 'Anfahrt und Parken', 'Adresse: Auf Hirtenberg 8, 54296 Trier-Feyen. ' + nett(de(I.start.infoKasten)) + '. ' + nett(de(I.start.unterzeile)), 'Zeiten & Anfahrt'));
  (I.faq || []).forEach((f, i) => add(doc('terminal:faq:' + i, de(f.f), de(f.a), themen[f.thema] || 'Terminal-FAQ')));

  const kach = (I.kacheln || []).map((k) => nett(de(k.titel))).filter(Boolean);
  if (kach.length) add(doc('terminal:uebersicht', 'Was es am Infoterminal im Studio gibt', 'Am Touch-Terminal im Studio findest du: ' + kach.join(', ') + '. Dazu die WLAN-Anleitung, Wetter, Blog-Tipps und QR-Codes fürs Handy. Das Terminal speichert nichts über dich.', 'Terminal'));

  (P.geraete || []).forEach((g) => add(doc('terminal:geraet:' + g.id, 'Gerät: ' + nett(g.name) + ' (' + nett(g.geraet || '') + ')',
    'Trainiert: ' + nett(g.wofuer) + '. Einstellen: ' + nett(g.einstellen) + ' Ausführung: ' + nett(g.ausfuehrung) + (liste(g.fehler).length ? ' Typische Fehler: ' + liste(g.fehler).join('; ') + '.' : ''), 'Geräte-Hilfe')));
  (P.gruppen || []).forEach((g) => add(doc('terminal:bereich:' + g.id, 'Trainingsbereich ' + nett(g.titel) + ' – so geht es los', nett(g.text) + ' ' + liste(g.ablauf).join(' '), 'Geräte-Hilfe')));
  if ((P.termine || []).length) add(doc('terminal:termine', 'Termine buchen am Terminal und in der Fit-Inn-App',
    'Terminarten: ' + P.termine.map((t) => nett(t.titel) + ' (' + t.dauer + ' Min – ' + nett(t.text) + ')').join('; ') + '. So buchst du: ' + liste(P.termineSchritte).map((s, i) => (i + 1) + '. ' + s).join(' '), 'Termine'));
  if ((P.punkte || []).length) add(doc('terminal:punkte', 'Punkte und Prämien (Fit-Inn-App)',
    'Punkte sammeln: ' + P.punkte.map((p) => nett(p.titel) + ' – ' + nett(p.text)).join(' ') + ' Prämien: ' + (P.praemien || []).map((p) => p.punkte + ' Punkte = ' + nett(p.titel)).join('; ') + '. Einlösen: ' + liste(P.praemienEinloesen).join(' ') + ' ' + nett(P.praemienHinweis) + ' ' + nett(P.coupons), 'Punkte & Prämien'));
  if ((P.freundeSchritte || []).length) add(doc('terminal:freunde', 'Freunde werben', liste(P.freundeSchritte).map((s, i) => (i + 1) + '. ' + s).join(' ') + ' ' + nett(P.freundeHinweis), 'Punkte & Prämien'));

  const bn = I.bereiche || {};
  ['ernaehrung', 'training', 'technogym'].forEach((k) => {
    const b = bn[k]; if (!b) return;
    const text = nett(de(b.lead)) + ' ' + (b.karten || []).map((c) => nett(de(c.titel)) + (de(c.badge) ? ' (' + nett(de(c.badge)) + ')' : '') + ': ' + nett(de(c.text)) + ' ' + liste(c.punkte).join('; ') + ' ' + liste(c.schritte).map((s, i) => (i + 1) + '. ' + s).join(' ')).join(' | ');
    add(doc('terminal:bereich-' + k, 'Terminal-Seite ' + nett(de(b.titel)), text, nett(de(b.titel))));
  });

  if (E.kategorien) {
    add(doc('terminal:rezepte', 'Rezepte und Ernährungstipps am Terminal', 'Am Terminal gibt es ' + (E.rezepte || []).length + ' Rezepte in den Kategorien ' + E.kategorien.map((c) => nett(c.titel) + ' (' + c.anzahl + ')').join(', ') + ' sowie ' + (E.tipps || []).length + ' Ernährungstipps. Alle Rezepte stehen auch online (Werkzeug Studio-Links, Thema Rezepte). ' + nett(E.hinweis), 'Ernährung'));
    (E.rezepte || []).forEach((r) => add(doc('terminal:rezept:' + r.slug, 'Rezept: ' + nett(r.titel),
      nett(r.kurz) + ' Zeit: ' + r.zeit + ' Min' + (r.zeitNotiz ? ' ' + nett(r.zeitNotiz) : '') + ', ' + r.portionen + ' Portion(en), ' + nett(r.veg || '') + '. Nährwerte ca. pro Portion: ' + (r.naehr ? r.naehr.kcal + ' kcal, ' + r.naehr.eiweiss + ' g Eiweiß' : 'keine Angabe') + '. Zutaten: ' + liste(r.zutaten).join('; ') + '.', 'Ernährung')));
    (E.tipps || []).forEach((t, i) => add(doc('terminal:ern-tipp:' + i, 'Ernährungstipp: ' + nett(t.titel), t.text, 'Ernährung')));
    const pt = E.partner || {};
    if (pt.shake) add(doc('terminal:shake', 'Proteinshakes an der Theke', nett(pt.shake.text) + ' Marke ' + nett(pt.shake.marke) + ', Sorten: ' + liste(pt.shake.sorten).join(', ') + '. Preise: ' + (pt.shake.preise || []).map((p) => nett(p[0]) + ' ' + nett(p[1])).join(', ') + '.', 'Ernährung'));
    if (pt.lavita) add(doc('terminal:lavita', 'LaVita-Rabattcode für Mitglieder', nett(pt.lavita.text) + ' ' + nett(pt.lavita.hinweis), 'Ernährung'));
  }

  const sh = I.shop;
  if (sh && sh.an !== false) add(doc('terminal:shop', 'Shop (shop.fit-inn-trier.de) und das Terminal',
    'Der Online-Shop ist auch am Terminal sichtbar (Kategorien: ' + (sh.kategorien || []).map((c) => nett(de(c.titel))).join(', ') + '). Gekauft wird nicht am Terminal: Per QR-Code geht es auf die Produktseite im Shop; Preise und Verfügbarkeit stehen live dort.'
      + (sh.paket && sh.paket.an !== false && (sh.paket.stufen || []).length ? ' Paket-Rabatt im Online-Shop: ' + sh.paket.stufen.map((s) => 'ab ' + s.ab + ' Produkten ' + s.prozent + ' %').join(', ') + ' (' + nett(de(sh.paket.ohne)) + ').' : ''), 'Shop'));

  Object.keys(I.seiten || {}).forEach((k) => {
    const s = I.seiten[k]; if (!s) return;
    add(doc('terminal:seite-' + k, 'Terminal-Seite ' + nett(de(s.titel)), nett(de(s.lead)) + ' ' + liste(s.punkte).join(' '), 'Terminal'));
  });
  if (I.rechtliches && I.rechtliches.datenschutz) add(doc('terminal:datenschutz', 'Datenschutz am Infoterminal', nett(de(I.rechtliches.datenschutz)), 'Terminal'));

  const seen = new Set();
  const docs = out.filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true))).slice(0, MAX_DOCS);
  return { stand: new Date().toISOString().slice(0, 10), docs: docs };
}

// ── Laden (Datei + KV) ───────────────────────────────────────────────────
function KVmod() { try { return require('./finn/kv'); } catch (e) { return null; } }
function sauber(d) { return d && typeof d === 'object' ? doc(d.id, d.title, d.body, d.cat) : null; }
async function refresh() {
  const KV = KVmod();
  if (!KV) { cache = { at: Date.now(), kv: null }; return cache.kv; }
  try {
    const v = await KV.getJSON(KEY);
    cache = { at: Date.now(), kv: v && Array.isArray(v.docs) ? v.docs.map(sauber).filter(Boolean) : null };
  } catch (e) { cache.at = Date.now(); }
  return cache.kv;
}
// ── A-0750 Sonderzeiten (Weihnachten/Silvester/Neujahr) ──────────────────
// Eine Pflege-Stelle: Dashboard-Konfiguration specialDays (lib/sonderzeiten, Rückfall FAKTEN.sondertage des Wahrheitsschutzes).
// Der Satz „Geänderte Zeiten …“ im Dokument terminal:zeiten wird bei jedem Abruf daraus gebaut (nicht aus dem Terminal-Export).
// Ablauf von selbst: Tage, die mehr als 3 Tage zurückliegen, fallen heraus; ohne Sondertage bleibt nur die Regelzeit.
let sonder = { v: null, at: 0 };
let heuteTest = null;
const WT_KURZ = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
function heuteBerlin() { return heuteTest || new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }
function tagNr(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso)); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : NaN; }
function isoVon(nr) { return new Date(nr * 86400000).toISOString().slice(0, 10); }
function dm(iso) { return iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.'; }
function wtag(iso) { return WT_KURZ[new Date(tagNr(iso) * 86400000).getUTCDay()]; }
function zeitFmt(s) { const k = (x) => String(x).replace(/^0/, ''); return k(s.open) + '–' + k(s.close) + ' Uhr'; }
function sondertageSatz(liste, heute) {
  const h = tagNr(heute); if (isNaN(h)) return '';
  const l = (Array.isArray(liste) ? liste : []).filter((x) => x && !isNaN(tagNr(x.date)) && tagNr(x.date) >= h - 3 && tagNr(x.date) <= h + 45)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!l.length) return '';
  const zeit = (x) => ((x.closed || !(x.slots || []).length) ? 'geschlossen' : x.slots.map(zeitFmt).join(' und ') + (x.slots.length === 1 ? ' durchgehend' : ''));
  const eintrag = (x) => wtag(x.date) + ' ' + dm(x.date) + (x.name ? ' ' + nett(x.name) : '') + ': ' + zeit(x) + (tagNr(x.date) < h ? ' (schon vorbei)' : '');
  const teile = [];
  const heut = l.find((x) => x.date === heute);
  if (heut) teile.push('HEUTE (' + wtag(heut.date) + ' ' + dm(heut.date) + (heut.name ? ', ' + nett(heut.name) : '') + ') gilt NICHT die übliche ' + TAGE[new Date(tagNr(heut.date) * 86400000).getUTCDay()] + '-Zeit, sondern: ' + zeit(heut) + '.');
  teile.push('Sonderzeiten: ' + l.map(eintrag).join('; ') + '.');
  const luecken = [];
  for (let i = 0; i + 1 < l.length; i++) {
    const von = Math.max(tagNr(l[i].date) + 1, h), bis = tagNr(l[i + 1].date) - 1;
    if (bis >= von && bis - von <= 6) luecken.push(von === bis ? dm(isoVon(von)) : dm(isoVon(von)).slice(0, 3) + '–' + dm(isoVon(bis)));
  }
  if (luecken.length) teile.push('Dazwischen gelten die normalen Zeiten (' + luecken.join(', ') + ').');
  const ende = dm(l[l.length - 1].date) + l[l.length - 1].date.slice(0, 4);
  teile.push('Diese Sonderzeiten gelten nur bis ' + ende + ', danach wieder die regulären Zeiten.');
  return teile.join(' ');
}
function mitSonderzeiten(body) {
  let satz = ''; try { satz = sondertageSatz(sonder.v || require('./sonderzeiten').rueckfall(), heuteBerlin()); } catch (e) { satz = ''; }
  const a = body.indexOf(' Geänderte Zeiten:'), b = body.indexOf(' Welche Zeiten gerade');
  const vorn = a >= 0 ? body.slice(0, a) : (b >= 0 ? body.slice(0, b) : body);
  const hinten = b >= 0 && b >= (a >= 0 ? a : 0) ? body.slice(b) : '';
  return (satz ? vorn + ' Geänderte Zeiten (aus dem Dashboard): ' + satz : vorn) + hinten;
}
async function sonderLaden() {
  if (Date.now() - sonder.at < 60000) return;
  sonder.at = Date.now();
  try { sonder.v = await require('./sonderzeiten').ladeSonderzeiten(); } catch (e) { /* Rückfall in mitSonderzeiten */ }
}
function vereint() {
  // Ist KV gefüllt, ist das der frische Terminal-Stand und ersetzt die Datei (gelöschte Terminal-Inhalte verschwinden so auch bei Lena).
  const basis = cache.kv && cache.kv.length ? cache.kv : (SEED.docs || []).map(sauber).filter(Boolean);
  return basis.slice(0, MAX_DOCS).map((d) => (d.id === 'terminal:zeiten' ? Object.assign({}, d, { body: mitSonderzeiten(d.body) }) : d));
}
async function docs() {
  if (!on()) return [];
  if (Date.now() - cache.at > CACHE_MS) { if (!laden) laden = refresh().finally(() => { laden = null; }); await laden; }
  await sonderLaden();
  return vereint();
}
function docsSync() {
  if (!on()) return [];
  if (Date.now() - cache.at > CACHE_MS && !laden) { laden = refresh().finally(() => { laden = null; }); }
  sonderLaden().catch(() => {});
  return vereint();
}

/** Abgleich: neue Terminal-Inhalte in KV schreiben (nur wenn sich etwas geändert hat). → { n, geaendert } */
async function sync(quellen) {
  const KV = KVmod(); const ex = exportieren(quellen);
  if (!KV || !ex.docs.length) return { n: 0, geaendert: false };
  const hash = crypto.createHash('sha1').update(JSON.stringify(ex.docs)).digest('hex');
  let alt = null; try { alt = await KV.getJSON(KEY); } catch (e) { alt = null; }
  if (alt && alt.hash === hash) return { n: ex.docs.length, geaendert: false };
  await KV.set(KEY, { hash: hash, stand: ex.stand, docs: ex.docs });
  cache = { at: Date.now(), kv: ex.docs };
  return { n: ex.docs.length, geaendert: true };
}

// ── WLAN-Passwort-Regel ──────────────────────────────────────────────────
function wlanRegel() { return String(process.env.LENA_WLAN_PASSWORT || 'mitglied').toLowerCase() === 'aus' ? 'aus' : 'mitglied'; }
/** Satz für Lenas Prompt (gleiche Regel überall). Das Studio-WLAN hat am Terminal kein Passwort → es gibt keins zu nennen. */
function wlanRegelSatz() {
  return wlanRegel() === 'aus'
    ? 'WLAN-Zugangsdaten nennt Lena nie, sondern verweist an die Theke. Mitarbeiter-, Kiosk-, Verwaltungs- und Heim-WLANs nennt sie nie.'
    : 'Für das Studio-WLAN gibt es kein Passwort (offenes Netz „Fit-Inn Mitglieder“ mit Bestätigungsseite). Fragt jemand nach einem Passwort: kein Passwort nötig. Mitarbeiter-, Kiosk-, Verwaltungs- und Heim-WLANs nennt Lena nie.';
}

function _reset() { cache = { at: 0, kv: null }; sonder = { v: null, at: 0 }; heuteTest = null; }
function _test(o) { o = o || {}; if ('sonder' in o) sonder = { v: o.sonder, at: Date.now() }; if ('heute' in o) heuteTest = o.heute; }
module.exports = { on, exportieren, docs, docsSync, sync, unbedenklich, wlanRegel, wlanRegelSatz, sondertageSatz, _test, KEY, SEED, MAX_DOCS, _reset };
