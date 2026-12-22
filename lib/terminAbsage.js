'use strict';
// A-0571: Absagen in einer Lena-Nachricht finden („ausgebucht“, „kein Termin frei“, „in der ersten Februarwoche nichts mehr frei“).
// Am 22.12.2026 sagte Lena fünfmal „ausgebucht“, obwohl der Kalender mit einer unbekannten Terminart (also gar nicht) gelesen
// worden war und an allen genannten Tagen Zeiten frei waren. Die Ausgangsprüfung A-0550 kannte nur Zusagen, keine Absagen.
//
// Reine Logik, kein Netz, kein Speicher. Welche Tage wirklich gelesen wurden, prüft lib/terminPruefung.

const MONATE = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
const MON = '(januar|februar|m(?:ä|ae)rz|april|mai|juni|juli|august|september|oktober|november|dezember)';
const WORTZAHL = { ein: 1, eine: 1, einen: 1, zwei: 2, drei: 3, vier: 4, 'fünf': 5, sechs: 6 };
const MAX_TAGE = 35;

const DING = '(?:termine?n?|slots?|zeit(?:en|fenster)?|pl(?:a|ä)tze?|uhrzeit(?:en)?)';
const FREI = '(?:frei(?:e[nrsm]?)?|verfügbar(?:e[nrsm]?)?|buchbar(?:e[nrsm]?)?|übrig)';
const LUECKE = '(?:[^.!?,\\n]|(?<=\\d)[.,]){0,60}';   // im selben Teilsatz; Punkte/Kommas in „05.02.,“ zählen mit
const ABSAGE = new RegExp([
  '\\bausgebucht\\b', '\\bnicht\\s+(?:mehr\\s+)?frei\\b', '\\bnichts\\s+(?:\\S+\\s+){0,2}frei(?:es)?\\b',
  '\\bkeine?n?\\s+(?:\\S+\\s+){0,3}' + DING + '\\b(?:\\s+mehr\\b|' + LUECKE + '\\b' + FREI + '\\b)',
  '\\bkeine?n?\\s+(?:\\S+\\s+){0,2}' + FREI + '\\s+(?:\\S+\\s+){0,2}' + DING + '\\b',
  '\\b(?:gibt\\s+es|hab(?:e|en)\\s+(?:ich|wir))\\b' + LUECKE + '\\bkeine?n?\\s+' + DING + '\\b',
].join('|'), 'i');
// Nur mit Termin-Wort oder Uhrzeit im selben Teilsatz („Die Sauna ist nicht verfügbar“, „Das Angebot ist weg“ sind keine Termin-Absagen)
const MIT_TERMIN = /\bnicht\s+(?:mehr\s+)?(?:verfügbar|buchbar)\b|\bnichts\s+(?:\S+\s+){0,2}verfügbar\b|(?<!nicht\s)(?<!nicht\s(?:so|ganz)\s)\bvoll\s+(?:belegt|gebucht)\b|\b(?:schon|bereits|leider|alles?|komplett)\s+(?:\S+\s+)?(?:belegt|vergeben|weg)\b/i;
const TERMIN_NAH = /\b(?:termin\w*|slots?|uhrzeit\w*|zeiten)\b|\b\d{1,2}(?::\d{2})?\s*uhr\b|\b\d{1,2}:\d{2}\b/i;
// Nur wenn im Gespräch gerade der Kalender gelesen wurde („Am Freitag ist leider alles voll“ kann sonst die Auslastung meinen)
const NUR_IM_TERMIN = /\b(?:alles|komplett|restlos)\s+(?:\S+\s+)?voll\b|\bnichts\s+(?:mehr\s+)?(?:für\s+dich|möglich)\b/i;
// Keine Aussage über freie Zeiten: gebuchte Termine, Probetraining (anderer Kalender), Auslastung, Shop, „du brauchst keinen Termin“
const ANDERES = /\b(?:gebuchte[nrs]?|eingetragen|hinterlegt|anstehende[nrs]?|bevorstehende[nrs]?|kommende[nrs]?\s+termine?|weitere[nrs]?\s+termine?\s+gebucht|gefunden|(?:bei|von)\s+dir|brauch\w*|benötig\w*|nötig|notwendig|erforderlich|probetraining\w*|auslastung|parkpl\S*|lieferbar|vorrätig|lager|spind\w*|gerät\w*)\b/i;
const BEDINGUNG = /\b(?:falls|wenn|sollten?|ob)\b/i;   // „Falls nichts frei ist, …“
const TERMIN_BEZUG = /\b(?:termin\w*|slots?|uhr|kalender|vormittag\w*|nachmittag\w*|abend\w*|woche[n]?|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)\b|\d{1,2}\.\s?\d{1,2}\./i;

function utc(t) { return Date.UTC(t.y, t.m - 1, t.d); }
function plus(t, n) { const x = new Date(utc(t) + n * 864e5); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }; }
function ymd(t) { return t.y + '-' + String(t.m).padStart(2, '0') + '-' + String(t.d).padStart(2, '0'); }
function gueltig(y, m, d) { const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCMonth() === m - 1 && x.getUTCDate() === d; }
function jahr(m, d, heute) { return Date.UTC(heute.y, m - 1, d) >= utc(heute) - 864e5 ? heute.y : heute.y + 1; }
function reihe(von, n) { const out = []; for (let i = 0; i < Math.min(n, MAX_TAGE); i++) out.push(plus(von, i)); return out; }

// Alle ausgeschriebenen Daten („29.01.“, „05.02.2027“, „5. Februar“)
function datenIn(s, heute) {
  const out = [];
  const add = function (d, m, y) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return;
    const j = y || jahr(m, d, heute);
    if (gueltig(j, m, d)) out.push({ y: j, m: m, d: d });
  };
  let m;
  const a = /(?:^|[^\d.])([0-3]?\d)\.\s?([01]?\d)\.(?:\s?(\d{4}))?/g;
  while ((m = a.exec(s))) add(+m[1], +m[2], m[3] ? +m[3] : null);
  const b = new RegExp('(?:^|[^\\d.])([0-3]?\\d)\\.\\s*' + MON + '(?:\\s+(\\d{4}))?', 'gi');
  while ((m = b.exec(s))) add(+m[1], monat(m[2]), m[3] ? +m[3] : null);
  return out;
}
function monat(w) { return MONATE.indexOf(String(w).toLowerCase().replace('ae', 'ä')) + 1; }
function zahl(w) { return /^\d+$/.test(w) ? +w : (WORTZAHL[String(w).toLowerCase()] || 0); }

// Zeiträume („erste Februarwoche“, „nächste Woche“, „in den nächsten 3 Wochen“, „ab 4.1.“, „im Februar“)
function bereichIn(s, heute) {
  let m = s.match(new RegExp('\\b(erste|zweite|dritte|vierte|letzte)\\w*\\s+(?:woche\\s+(?:im|des|vom)\\s+' + MON + '|' + MON + '\\s?-?woche)', 'i'));
  if (m) {
    const mo = monat(m[2] || m[3]); const w = { erste: 0, zweite: 1, dritte: 2, vierte: 3 }[m[1].toLowerCase()];
    const y = jahr(mo, 28, heute); const letzter = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return reihe({ y: y, m: mo, d: w == null ? letzter - 6 : 1 + w * 7 }, 7);
  }
  m = s.match(new RegExp('\\b(anfang|mitte|ende)\\s+' + MON, 'i'));
  if (m) {
    const mo = monat(m[2]); const y = jahr(mo, 28, heute); const letzter = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const v = { anfang: 1, mitte: 11, ende: 21 }[m[1].toLowerCase()];
    return reihe({ y: y, m: mo, d: v }, v === 21 ? letzter - 20 : 10);
  }
  const ab = s.match(/\bab\s+(?:dem\s+)?([0-3]?\d)\.\s?([01]?\d)\./i);
  const start = ab ? (datenIn(ab[0], heute)[0] || heute) : heute;
  m = s.match(/\b(?:nächsten|kommenden|folgenden)\s+(\d{1,2}|zwei|drei|vier|fünf|sechs)\s+(wochen|tagen|tage)\b/i);
  if (m) return reihe(start, zahl(m[1]) * (/^w/i.test(m[2]) ? 7 : 1));
  if (ab) return reihe(start, 7);
  const wt = (new Date(utc(heute)).getUTCDay() + 6) % 7;   // Montag = 0
  if (/\b(?:nächste[nr]?|kommende[nr]?)\s+woche\b/i.test(s)) return reihe(plus(heute, 7 - wt), 7);
  if (/\b(?:diese[nr]?)\s+woche\b/i.test(s)) return reihe(heute, 7 - wt);
  m = s.match(new RegExp('\\b(?:im|den\\s+ganzen)\\s+' + MON, 'i'));
  if (m) {
    const mo = monat(m[1]); const y = jahr(mo, 28, heute); const letzter = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const von = y === heute.y && mo === heute.m ? heute : { y: y, m: mo, d: 1 };
    return reihe(von, letzter - von.d + 1);
  }
  return [];
}

// Tageszeit → [von, bis) in Minuten; null = ganzer Tag
function tageszeit(s) {
  if (/\b(?:vormittag\w*|morgens|früh)\b/i.test(s)) return [0, 12 * 60];
  if (/\bmittag\w*\b/i.test(s)) return [12 * 60, 14 * 60];
  if (/\bnachmittag\w*\b/i.test(s)) return [12 * 60, 17 * 60];
  if (/\babend\w*\b/i.test(s)) return [17 * 60, 24 * 60];
  return null;
}

/**
 * Absagen einer Nachricht. hilf = { heute, tagIn, zeitenIn, naechsterWt, imTermin? } aus terminPruefung (imTermin = Kalender wurde im Gespräch schon gelesen).
 * → [{ tage: ['2027-01-29', …], zeiten: [570], tz: [von,bis]|null }]  (tage leer = kein Tag genannt)
 */
function absagen(text, hilf) {
  const roh = String(text || '');
  const im = !!hilf.imTermin;
  const finde = function (t) { return t.match(ABSAGE) || (TERMIN_NAH.test(t) && t.match(MIT_TERMIN)) || (im && t.match(NUR_IM_TERMIN)) || null; };
  if (!im && !TERMIN_BEZUG.test(roh) && !/\bausgebucht\b/i.test(roh)) return [];
  const heute = hilf.heute;
  const out = [];
  let kontext = [];
  roh.split(/\n+|(?<=[a-zäöüß)\]"“”*_][.!?])\s+/i).forEach(function (satz) {
    // Teilsätze: „Der 05.02. ist ausgebucht – passt dir der 10.02.?“ betrifft nur den 05.02.
    const teile = satz.split(/\s+[–—-]\s+|;\s+|,?\s+(?=(?:aber|dafür|jedoch|sondern|allerdings)\b)/i);
    let davor = '';
    teile.forEach(function (teil) {
      const hier = tageVon(teil, hilf);
      const treffer = finde(teil);
      if (treffer && !ANDERES.test(teil) && !BEDINGUNG.test(teil.slice(0, treffer.index))) {
        const vorher = davor ? tageVon(davor, hilf) : [];
        const tage = hier.length ? hier : (vorher.length ? vorher : kontext);
        const quelle = hier.length || !davor ? teil : davor + ' ' + teil;
        out.push({ tage: tage.map(ymd).filter(function (x, i, l) { return l.indexOf(x) === i; }),
          zeiten: hilf.zeitenIn(quelle).filter(function (z) { return !z.spanne; }).map(function (z) { return z.von; }), tz: tageszeit(quelle), satz: satz });
      }
      if (hier.length) kontext = hier;
      davor = (davor ? davor + ' ' : '') + teil;
    });
  });
  return out;

  function tageVon(s, h) {
    const b = bereichIn(s, heute); if (b.length) return b;
    const d = datenIn(s, heute); if (d.length) return d;
    const t = h.tagIn(s, heute);
    if (t.datum) return [t.datum];
    if (t.wt != null) { const n = h.naechsterWt(t.wt, heute); return n ? [n] : []; }
    return [];
  }
}

module.exports = { absagen, bereichIn, datenIn, tageszeit, ABSAGE, MAX_TAGE };
