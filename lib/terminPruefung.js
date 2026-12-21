'use strict';
// A-0550 (Markus 21.12.2026, WhatsApp-Verlauf mit „E."): Die Person wollte „Dienstag Abend 7 Uhr“. Lena schrieb
// erst „nicht frei“, dann „mehrere freie Slots Dienstag 17–21 Uhr“ (das Werkzeug-Ergebnis war abgeschnitten, die Zeiten
// erfunden) und auf „19 bis 20 Uhr“ ohne jeden Kalenderblick „Dienstag, 24.12.2026, 19:00–20:00 Uhr passt!“ –
// der 24.12. ist ein Donnerstag (Heiligabend, nur 9–15 Uhr offen). Gebucht wurde nichts.
//
// Ausgangsprüfung für jede Lena-Nachricht mit Terminzusage oder Terminangebot. Eine Zeit darf nur rausgehen, wenn
//   (a) Wochentag und Datum zusammenpassen (Datum immer aus dem Kalender gerechnet, nie vom Modell übernommen),
//   (b) die Zeit samt Dauer in den Öffnungszeiten liegt – inkl. Sondertage (gleiche Quelle wie TV-Dashboard/Hilfe-Seite:
//       Dashboard-Konfiguration openingHours + specialDays; Rückfall Magicline-Öffnungszeiten + Schließtage),
//   (c) der Termin wirklich als freier Slot aus dem Magicline-Kalender kam (find_appointment_slots, in den letzten 6 h
//       für diese Person gemerkt) oder schon gebucht ist (list_appointments / book_appointment).
// Sonst geht statt der Zusage eine ehrliche, einfache Antwort raus – mit echten freien Zeiten, wenn welche bekannt sind.
//
// Schalter: WA_TERMIN_PRUEFUNG=1 (an). Ohne Schalter: alter Stand (keine Prüfung, kein Merken). Wirft nie.
// Keine Nachrichtentexte und keine Personendaten im Log.

const KV = require('./finn/kv');

const SLOT_KEY = (id) => 'tm:slots:' + String(id);
const BUCH_KEY = (id) => 'tm:gebucht:' + String(id);
const TTL = 6 * 3600;
const MAX_SLOTS = 120;
const DAUER_STANDARD = 60;       // Minuten, wenn weder Text noch Slot ein Ende nennen
const QUELLE_TTL_MS = 5 * 60000;
const DASHBOARD_URL = process.env.TERMIN_OEFFNUNG_URL || 'http://dashboard-prod:8080/api/config';

function on() { return process.env.WA_TERMIN_PRUEFUNG === '1'; }

// ── Kalender (reine Logik, Europe/Berlin) ──
const WT_LANG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const WT_KURZ = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const WT_EN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WT_ML = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

function berlinTeile(ms) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
  return { y: +p.year, m: +p.month, d: +p.day, min: ((+p.hour) % 24) * 60 + (+p.minute) };
}
function wochentag(y, m, d) { return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
function ymd(y, m, d) { return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); }
function plusTage(t, n) { const x = new Date(Date.UTC(t.y, t.m - 1, t.d + n)); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }; }
function gueltig(y, m, d) { const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d; }
function hhmm(min) { return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }
function uhr(min) { return min % 60 ? hhmm(min) : String(Math.floor(min / 60)); }   // „15“ statt „15:00“ im Satz
function tagKurz(t) { return WT_KURZ[wochentag(t.y, t.m, t.d)] + ' ' + String(t.d).padStart(2, '0') + '.' + String(t.m).padStart(2, '0') + '.'; }

// Slot-Zeit aus Magicline („2026-12-22T15:00:00+01:00“, auch „…Z“ oder ohne Zone) → Berliner Wandzeit
function slotZeit(s) {
  const str = String(s || '');
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(str)) {
    const ms = Date.parse(str);
    if (isNaN(ms)) return null;
    const b = berlinTeile(ms);
    return { y: b.y, m: b.m, d: b.d, min: b.min, ms: ms };
  }
  return { y: +m[1], m: +m[2], d: +m[3], min: (+m[4]) * 60 + (+m[5]), ms: null };
}

// ── Angaben im Text finden ──
const WT_RE = '(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|mo|di|mi|do|fr|sa|so)';
const WT_INDEX = { so: 0, sonntag: 0, mo: 1, montag: 1, di: 2, dienstag: 2, mi: 3, mittwoch: 3, do: 4, donnerstag: 4, fr: 5, freitag: 5, sa: 6, samstag: 6 };
// Zusage/Angebot: „passt“, „frei“, „verfügbar“, „buche/gebucht/reserviert/eingetragen“, „Slot“, „hätte/habe ich … “
const ZUSAGE = /(?:\bpasst\b|\bklappt\b|\bgeht\s+klar\b|\bfrei(?:e[nrs]?)?\b|verfügbar|\bbuch(?:e|en)\b|\bgebucht\b|\breserviert\b|\beingetragen\b|\bslots?\b|\bhätte\s+ich\b|\bhabe?\s+ich\s+(?:noch\s+)?(?:was|etwas|einen|plätze|zeiten)\b)/i;
const NEIN = /(?:\bnicht\s+(?:frei|verfügbar|möglich|buchbar|offen)\b|\bkein(?:e|en)?\s+(?:termin|slot|platz|plätze|zeit)\b|\bleider\s+(?:nicht|kein)|\bausgebucht\b|\bbelegt\b|\bgeschlossen\b|\bzu\s+hat\b|\bhaben\s+wir\s+zu\b|\bist\s+zu\b|\bnur\s+(?:von|bis)\b|\bschon\s+zu\b|\bvertan\b|\bnicht\s+sicher\b|\bnicht\s+zusagen\b)/i;
const WARTE = /(?:\beinen\s+moment\b|\bkurz(?:en)?\s+moment\b|\bich\s+schau(?:e)?\s+(?:mal\s+)?nach\b|\blass\s+mich\s+(?:mal\s+)?(?:nach|schauen)\b)/i;
const TERMIN_WORT = /(?:\btermin|\bslot|\beinführung|\btrainingsplan|\buhr\b|\bprobetraining)/i;

function jahrFuer(m, d, heute) {
  // „24.12.“ ohne Jahr: der nächste solche Tag ab gestern
  for (let y = heute.y; y <= heute.y + 1; y++) {
    if (!gueltig(y, m, d)) continue;
    if (Date.UTC(y, m - 1, d) >= Date.UTC(heute.y, heute.m - 1, heute.d - 1)) return y;
  }
  return heute.y;
}

function zeitenIn(zeile) {
  const out = [];
  const belegt = [];
  // Spannen zuerst: „19:00–20:00“, „19 bis 20 Uhr“, „17–21 Uhr“ (ohne „Uhr“/Minuten keine Uhrzeit: „1–2 Tage“)
  const sp = /(^|[^\d.:])(2[0-3]|[01]?\d)(?:[:.]([0-5]\d))?\s*(?:uhr\s*)?(?:-|–|—|bis)\s*(2[0-3]|[01]?\d)(?:[:.]([0-5]\d))?(\s*uhr)?/gi;
  let m;
  while ((m = sp.exec(zeile))) {
    if (!m[3] && !m[5] && !m[6]) continue;
    const a = (+m[2]) * 60 + (+(m[3] || 0)), b = (+m[4]) * 60 + (+(m[5] || 0));
    if (b <= a) continue;
    const s0 = m.index + m[1].length;
    out.push({ von: a, bis: b, spanne: true }); belegt.push([s0, m.index + m[0].length]);
  }
  // Einzelzeiten: „19:00“, „19.00 Uhr“, „19 Uhr“ – aber kein Datum („22.12.“)
  const ein = /(^|[^\d.:])(2[0-3]|[01]?\d)(?:([:.])([0-5]\d)(?![\d.])|\s*uhr\b)/gi;
  while ((m = ein.exec(zeile))) {
    const i = m.index + m[1].length;
    if (belegt.some(function (r) { return i >= r[0] && i < r[1]; })) continue;
    if (m[3] === '.' && !/^\s*uhr/i.test(zeile.slice(m.index + m[0].length))) continue;   // „22.12“ ohne „Uhr“ ist ein Datum
    out.push({ von: (+m[2]) * 60 + (+(m[4] || 0)), bis: null, spanne: false });
  }
  return out;
}

function tagIn(zeile, heute) {
  const r = { wt: null, datum: null };
  const dm = zeile.match(/(?:^|[^\d])([0-3]?\d)\.\s?([01]?\d)\.(?:\s?(\d{4}))?/);
  if (dm) {
    const d = +dm[1], mo = +dm[2];
    let y = dm[3] ? +dm[3] : null;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      y = y || jahrFuer(mo, d, heute);
      if (gueltig(y, mo, d)) r.datum = { y: y, m: mo, d: d };
    }
  }
  const wre = new RegExp('(?:^|[^a-zäöüß])' + WT_RE + '(?![a-zäöüß])', 'gi');
  let wm;
  while ((wm = wre.exec(zeile))) {
    const w = wm[1].toLowerCase();
    // Kurzformen nur direkt vor Datum/Zahl („Di 22.12.“, „Di, 15:00“) – „so“, „do“, „mi“ sind sonst normale Wörter
    const nach = zeile.slice(wm.index + wm[0].length);
    if (w.length > 2 || /^\s*,?\s*\d/.test(nach)) { r.wt = WT_INDEX[w]; break; }
  }
  if (r.wt == null && r.datum == null) {
    if (/\bübermorgen\b/i.test(zeile)) r.datum = plusTage(heute, 2);
    else if (/\bmorgen\b/i.test(zeile)) r.datum = plusTage(heute, 1);
    else if (/\bheute\b/i.test(zeile)) r.datum = { y: heute.y, m: heute.m, d: heute.d };
  }
  return r;
}

function naechsterWt(wt, heute) {
  for (let i = 0; i < 7; i++) { const t = plusTage(heute, i); if (wochentag(t.y, t.m, t.d) === wt) return t; }
  return null;
}

/**
 * Terminangaben einer Nachricht. Je Zeit ein Eintrag mit Tag (aus der Zeile oder einer Zeile davor) und ob die
 * Zeile eine Zusage/ein Angebot ist.
 */
function angaben(text, jetztMs) {
  const heute = berlinTeile(jetztMs || Date.now());
  const roh = String(text || '');
  // Zeilen und Sätze; „22.12. 15:00“ bleibt zusammen (kein Schnitt nach Ziffer+Punkt)
  const zeilen = roh.split(/\n+|(?<=[a-zäöüß)\]"“”'][.!?])\s+/i);
  // Rückfragen („Passt dir eher 9:30–13:00 oder ab 15 Uhr?“) sagen nichts zu
  const frage = function (z) { return /\?\s*\W*$/.test(z.trim()); };
  const gesamtZusage = zeilen.some(function (z) { return ZUSAGE.test(z) && !NEIN.test(z) && !frage(z); });
  let kontext = { wt: null, datum: null };
  const out = [];
  zeilen.forEach(function (z) {
    const tag = tagIn(z, heute);
    if (tag.wt != null || tag.datum) kontext = tag;
    const zeiten = zeitenIn(z);
    if (!zeiten.length) return;
    const t = (tag.wt != null || tag.datum) ? tag : kontext;
    const nein = NEIN.test(z);
    // Aufzählungszeile („• 18:00–19:00 Uhr“, „2. Di 22.12. 15:00“) gilt als Angebot, wenn die Nachricht eins ist
    const liste = /^\s*(?:[•\-*]|\d{1,2}[.)]\s)/.test(z);
    const zusage = !nein && ((ZUSAGE.test(z) && (!frage(z) || liste)) || (liste && gesamtZusage));
    zeiten.forEach(function (zt) { out.push({ wt: t.wt, datum: t.datum, von: zt.von, bis: zt.bis, spanne: zt.spanne, zusage: zusage }); });
  });
  return { heute: heute, liste: out, warte: WARTE.test(roh) && TERMIN_WORT.test(roh) };
}

// ── Öffnungszeiten (reine Logik) ──
// quelle: { openingHours: { monday: { closed, slots: [{open, close}] }, … } oder Magicline-Liste,
//           specialDays: [{date, name, closed, slots}], schliesstage: [{von, bis, grund}] }
function zeitMin(s) { const m = String(s || '').match(/^(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : null; }
function fenster(quelle, t) {
  if (!quelle) return null;
  const datum = ymd(t.y, t.m, t.d);
  const sd = (quelle.specialDays || []).find(function (x) { return x && x.date === datum; });
  if (sd) {
    const f = (sd.slots || []).map(function (s) { return [zeitMin(s.open), zeitMin(s.close)]; }).filter(function (w) { return w[0] != null && w[1] != null; });
    return { name: sd.name || '', sonder: true, zu: !!sd.closed || !f.length, fenster: f };
  }
  const st = (quelle.schliesstage || []).find(function (x) { return x && datum >= String(x.von).slice(0, 10) && datum < String(x.bis).slice(0, 10); });
  if (st) return { name: st.grund || '', sonder: true, zu: true, fenster: [] };
  const wt = wochentag(t.y, t.m, t.d);
  const oh = quelle.openingHours;
  if (Array.isArray(oh)) {   // Magicline: [{dayOfWeekFrom, dayOfWeekTo, timeFrom, timeTo}]
    const iw = (wt + 6) % 7;   // Montag = 0
    const f = oh.filter(function (r) {
      const a = WT_ML.indexOf(r.dayOfWeekFrom), b = WT_ML.indexOf(r.dayOfWeekTo);
      if (a < 0 || b < 0) return false;
      return iw >= (a + 6) % 7 && iw <= (b + 6) % 7;
    }).map(function (r) { return [zeitMin(r.timeFrom), zeitMin(r.timeTo)]; });
    return { name: '', sonder: false, zu: !f.length, fenster: f };
  }
  const tag = oh && oh[WT_EN[wt]];
  if (!tag) return null;
  const f = (tag.slots || []).map(function (s) { return [zeitMin(s.open), zeitMin(s.close)]; }).filter(function (x) { return x[0] != null && x[1] != null; });
  return { name: '', sonder: false, zu: !!tag.closed || !f.length, fenster: f };
}

function slotListe(list) {
  return (list || []).map(function (s) { const z = slotZeit(s.start), e = slotZeit(s.end); return z ? { t: z, endMin: e ? e.min : null } : null; }).filter(Boolean);
}

// ── Prüfung (reine Logik) ──
// ctx: { slots: [{start, end}], gebucht: [{start, end}], quelle, jetzt }
function pruefe(text, ctx) {
  ctx = ctx || {};
  const a = angaben(text, ctx.jetzt);
  const heute = a.heute;
  const slots = slotListe(ctx.slots);
  const gebucht = slotListe(ctx.gebucht);
  const fehler = [];
  a.liste.forEach(function (x) {
    if (!x.zusage) return;
    let tag = x.datum;
    // (a) Wochentag ↔ Datum
    if (x.wt != null && x.datum && wochentag(x.datum.y, x.datum.m, x.datum.d) !== x.wt) {
      const ziel = naechsterWt(x.wt, heute);
      fehler.push({ art: 'wochentag', datum: x.datum, wtGenannt: x.wt, ziel: ziel, von: x.von });
      // dazu: Gilt am genannten Datum überhaupt diese Zeit? (24.12. = Heiligabend, nur 9–15 Uhr)
      const f0 = ctx.quelle ? fenster(ctx.quelle, x.datum) : null;
      if (f0 && f0.sonder) {
        const ende0 = x.bis != null ? x.bis : x.von + DAUER_STANDARD;
        if (f0.zu) fehler.push({ art: 'zu', datum: x.datum, name: f0.name, von: x.von, ziel: ziel });
        else if (!f0.fenster.some(function (w) { return x.von >= w[0] && ende0 <= w[1]; })) fehler.push({ art: 'ausserhalb', datum: x.datum, name: f0.name, fenster: f0.fenster, von: x.von, ziel: ziel });
      }
      return;
    }
    if (!tag && x.wt != null) tag = naechsterWt(x.wt, heute);
    const passend = function (liste) {
      return liste.find(function (s) { return s.t.min === x.von && (!tag || (s.t.y === tag.y && s.t.m === tag.m && s.t.d === tag.d)); });
    };
    const treffer = passend(slots) || passend(gebucht);
    // (b) Öffnungszeiten inkl. Sondertage (Dauer: Spanne im Text, sonst Slot-Ende, sonst 60 Min)
    if (tag && ctx.quelle) {
      const f = fenster(ctx.quelle, tag);
      if (f) {
        const ende = x.bis != null ? x.bis : (treffer && treffer.endMin != null && treffer.endMin > x.von ? treffer.endMin : x.von + DAUER_STANDARD);
        if (f.zu) { fehler.push({ art: 'zu', datum: tag, name: f.name, von: x.von }); return; }
        const drin = f.fenster.find(function (w) { return x.von >= w[0] && x.von < w[1]; });
        if (!drin) { fehler.push({ art: 'ausserhalb', datum: tag, name: f.name, fenster: f.fenster, von: x.von }); return; }
        if (ende > drin[1]) { fehler.push({ art: 'ende', datum: tag, name: f.name, von: x.von, bis: ende, schluss: drin[1] }); return; }
      }
    }
    // (c) Slot muss aus dem Kalender stammen (oder schon gebucht sein)
    if (!treffer) fehler.push({ art: slots.length ? 'kein_slot' : 'kein_kalender', datum: tag, von: x.von });
  });
  // „einen Moment, ich schaue nach“ ohne Werkzeug-Folge ist ein Versprechen, das niemand einlöst (21.12. 10:34)
  if (!fehler.length && a.warte && !a.liste.some(function (x) { return x.zusage; })) fehler.push({ art: 'warte' });
  return { ok: fehler.length === 0, fehler: fehler, heute: heute };
}

// ── Ehrliche Antwort (einfache Sprache, kurze Sätze) ──
function grundSatz(f) {
  const tg = f.datum ? (String(f.datum.d).padStart(2, '0') + '.' + String(f.datum.m).padStart(2, '0') + '.') : '';
  const name = f.name ? (' (' + f.name + ')') : '';
  const offen = function (fs) { return fs.map(function (w) { return uhr(w[0]) + ' bis ' + uhr(w[1]) + ' Uhr'; }).join(' und '); };
  if (f.art === 'wochentag') return 'Der ' + tg + ' ist ein ' + WT_LANG[wochentag(f.datum.y, f.datum.m, f.datum.d)] + ', kein ' + WT_LANG[f.wtGenannt] + '.'
    + (f.ziel ? (' ' + WT_LANG[f.wtGenannt] + ' ist der ' + String(f.ziel.d).padStart(2, '0') + '.' + String(f.ziel.m).padStart(2, '0') + '.') : '');
  if (f.art === 'zu') return 'Am ' + tg + name + ' ist das Studio geschlossen.';
  if (f.art === 'ausserhalb') return 'Am ' + tg + name + ' ist das Studio nur von ' + offen(f.fenster) + ' offen.';
  if (f.art === 'ende') return 'Um ' + uhr(f.von) + ' Uhr geht es am ' + tg + name + ' nicht: Der Termin wäre erst um ' + uhr(f.bis) + ' Uhr fertig, das Studio schließt um ' + uhr(f.schluss) + ' Uhr.';
  if (f.art === 'kein_slot') return 'Um ' + uhr(f.von) + ' Uhr ist ' + (f.datum ? ('am ' + tagKurz(f.datum) + ' ') : '') + 'leider kein Termin frei.';
  if (f.art === 'kein_kalender') return 'Ich habe für diese Zeit noch nicht im Kalender nachgeschaut.';
  return '';
}

function alternativen(ctx, fehler, max) {
  const jetzt = ctx.jetzt || Date.now();
  const heute = berlinTeile(jetzt);
  const wunsch = (fehler || []).map(function (f) { return f.ziel || f.datum; }).filter(Boolean)[0] || null;
  const wunschMin = (fehler || []).map(function (f) { return f.von; }).filter(function (v) { return v != null; })[0];
  const jetztKey = ymd(heute.y, heute.m, heute.d) + hhmm(Math.min(heute.min + 30, 1439));
  const liste = slotListe(ctx.slots).filter(function (s) {
    if (ymd(s.t.y, s.t.m, s.t.d) + hhmm(s.t.min) < jetztKey) return false;   // frühestens in 30 Min
    if (ctx.quelle) {
      const f = fenster(ctx.quelle, s.t);
      if (f) {
        if (f.zu) return false;
        const ende = s.endMin != null && s.endMin > s.t.min ? s.endMin : s.t.min + DAUER_STANDARD;
        if (!f.fenster.some(function (w) { return s.t.min >= w[0] && ende <= w[1]; })) return false;
      }
    }
    return true;
  });
  const bezug = wunsch ? Date.UTC(wunsch.y, wunsch.m - 1, wunsch.d) : Date.UTC(heute.y, heute.m - 1, heute.d);
  const dist = function (s) { return Math.abs(Date.UTC(s.t.y, s.t.m - 1, s.t.d) - bezug) / 864e5 * 1440 + (wunschMin != null ? Math.abs(s.t.min - wunschMin) : s.t.min); };
  const key = function (s) { return ymd(s.t.y, s.t.m, s.t.d) + hhmm(s.t.min); };
  const seen = {};
  return liste.sort(function (x, y) { return dist(x) - dist(y); })
    .filter(function (s) { if (seen[key(s)]) return false; seen[key(s)] = 1; return true; })
    .slice(0, max || 5)
    .sort(function (x, y) { return key(x) < key(y) ? -1 : 1; })
    .map(function (s) { return tagKurz(s.t) + ' ' + hhmm(s.t.min) + ' Uhr'; });
}

function ehrlicheAntwort(fehler, ctx) {
  const gruende = [];
  (fehler || []).forEach(function (f) { const g = grundSatz(f); if (g && gruende.indexOf(g) < 0) gruende.push(g); });
  const alt = alternativen(ctx || {}, fehler, 5);
  const kopf = gruende.length ? ('Entschuldige, da habe ich mich vertan. ' + gruende.slice(0, 3).join(' ')) : 'Ich habe im Kalender nachgeschaut.';
  if (alt.length) return kopf + '\n\nDiese Termine sind wirklich frei. Welcher passt dir?\n' + alt.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n');
  return kopf + '\n\nIch schaue gern im Kalender nach echten freien Terminen. Schreib mir einfach „freie Termine“ und den Tag, der dir passt.';
}

// ── Speicher: echte Slots / gebuchte Termine je Person (6 h) ──
function kompakt(list) {
  return (Array.isArray(list) ? list : []).map(function (s) {
    const st = s && (s.start || s.startDateTime); const en = s && (s.end || s.endDateTime);
    return st ? { start: String(st), end: en ? String(en) : null } : null;
  }).filter(Boolean);
}
async function merge(key, neu) {
  if (!neu.length) return;
  let alt = []; try { alt = (await KV.getJSON(key)) || []; } catch (e) {}
  const seen = {}; const out = [];
  neu.concat(alt).forEach(function (s) { if (!seen[s.start]) { seen[s.start] = 1; out.push(s); } });
  try { await KV.set(key, JSON.stringify(out.slice(0, MAX_SLOTS)), TTL); } catch (e) {}
}
async function merkeSlots(id, list) { if (!on() || id == null) return; try { await merge(SLOT_KEY(id), kompakt(list)); } catch (e) {} }
async function merkeGebucht(id, list) { if (!on() || id == null) return; try { await merge(BUCH_KEY(id), kompakt(list)); } catch (e) {} }

// ── Öffnungs-Quelle (Dashboard wie TV + Hilfe-Seite; Rückfall Magicline) ──
let quelleCache = { v: null, ts: 0 };
async function ladeQuelle() {
  if (quelleCache.v && Date.now() - quelleCache.ts < QUELLE_TTL_MS) return quelleCache.v;
  let q = null;
  try {
    const ac = new AbortController(); const tm = setTimeout(function () { try { ac.abort(); } catch (e) {} }, 3000);
    const r = await fetch(DASHBOARD_URL, { signal: ac.signal }); clearTimeout(tm);
    if (r.ok) { const d = await r.json(); if (d && d.openingHours) q = { openingHours: d.openingHours, specialDays: Array.isArray(d.specialDays) ? d.specialDays : [] }; }
  } catch (e) {}
  try {
    const h = await require('./studioHours').fetchHours();
    if (h && h.available) {
      const st = (Array.isArray(h.closingHours) ? h.closingHours : []).map(function (c) { return { von: c.dateTimeFrom, bis: c.dateTimeTo, grund: c.reason || '' }; });
      if (q) q.schliesstage = st;
      else if (h.openingHours) q = { openingHours: h.openingHours, specialDays: [], schliesstage: st };
    }
  } catch (e) {}
  if (q) quelleCache = { v: q, ts: Date.now() };
  return q;
}

/**
 * Ausgangsprüfung. { text, blocked, fehler } – blocked = true → statt des Modelltexts die ehrliche Antwort.
 * opts (Tests): { jetzt, quelle, slots, gebucht }
 */
async function guard(memberId, text, opts) {
  opts = opts || {};
  const t = String(text == null ? '' : text);
  if (!on() || !t.trim()) return { text: t, blocked: false };
  try {
    const roh = angaben(t, opts.jetzt);
    if (!roh.liste.some(function (x) { return x.zusage; }) && !roh.warte) return { text: t, blocked: false };
    const ctx = {
      jetzt: opts.jetzt,
      quelle: opts.quelle !== undefined ? opts.quelle : await ladeQuelle(),
      slots: opts.slots || (memberId != null ? ((await KV.getJSON(SLOT_KEY(memberId))) || []) : []),
      gebucht: opts.gebucht || (memberId != null ? ((await KV.getJSON(BUCH_KEY(memberId))) || []) : []),
    };
    const p = pruefe(t, ctx);
    if (p.ok) return { text: t, blocked: false };
    // „einen Moment“ ohne bekannte Slots: nichts Besseres zu sagen → Text bleibt
    if (p.fehler.every(function (f) { return f.art === 'warte'; }) && !ctx.slots.length) return { text: t, blocked: false };
    const neu = ehrlicheAntwort(p.fehler, ctx);
    try { console.log('[termin-pruefung] ' + JSON.stringify({ arten: p.fehler.map(function (f) { return f.art; }).slice(0, 5), slots: ctx.slots.length, quelle: !!ctx.quelle })); } catch (e) {}
    try { await require('./opsStat').bump('wa_termin_pruefung_' + p.fehler[0].art); } catch (e) {}
    return { text: neu, blocked: true, fehler: p.fehler };
  } catch (e) {
    return { text: t, blocked: false };
  }
}

// Regel-Satz für die Modelle (nur mit Schalter): Datum/Wochentag nie selbst rechnen, „passt“ erst nach Kalenderblick.
const REGEL = 'TERMIN-REGEL (A-0550): Nenne Tag und Datum immer genau so, wie sie im Feld „tag“ der freien Slots stehen – rechne Wochentag oder Datum nie selbst aus. '
  + 'Sag „passt“, „ist frei“ oder „gebucht“ nur zu einem Slot, den find_appointment_slots geliefert hat; sonst rufe find_appointment_slots für den gewünschten Tag auf (startDate = dieser Tag, days 1). '
  + 'Schreib nie „einen Moment, ich schaue nach“ – schau sofort mit dem Werkzeug nach. An Feiertagen gelten kürzere Öffnungszeiten; die freien Slots berücksichtigen das. '
  + 'Schreib einfach und kurz, auch für Menschen mit wenig Deutsch.';
function regel() { return on() ? REGEL : ''; }

// Slots für das Modell kompakt (Ende + Tag-Text), damit die Liste nicht abgeschnitten wird
// (21.12.: 40 Slots mit Trainerdaten > 3500 Zeichen → Dienstagabend fehlte, das Modell erfand Zeiten)
// mitTrainer: instructorIds behalten (waAgent bucht damit); Finn bucht nur mit start/end.
function fuersModell(list, max, mitTrainer) {
  return (Array.isArray(list) ? list : []).slice(0, max || 32).map(function (s) {
    const st = s.start || s.startDateTime, en = s.end || s.endDateTime || null;
    const z = slotZeit(st);
    const o = { start: st, end: en, tag: z ? (WT_KURZ[wochentag(z.y, z.m, z.d)] + ' ' + String(z.d).padStart(2, '0') + '.' + String(z.m).padStart(2, '0') + '. ' + hhmm(z.min)) : '' };
    if (mitTrainer && Array.isArray(s.instructorIds) && s.instructorIds.length) o.instructorIds = s.instructorIds;
    return o;
  });
}

module.exports = {
  on, guard, pruefe, angaben, fenster, ehrlicheAntwort, alternativen, merkeSlots, merkeGebucht, ladeQuelle, regel, fuersModell, slotZeit,
  wochentag, berlinTeile, REGEL, SLOT_KEY, BUCH_KEY,
  _resetQuelle: function () { quelleCache = { v: null, ts: 0 }; },
};
