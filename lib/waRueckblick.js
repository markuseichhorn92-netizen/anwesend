'use strict';

/**
 * A-0482 „Dein Fit-Inn-Jahr 2026“ – persönlicher Jahresrückblick pro Mitglied (Look C „verspielt, mit Trainingstyp“).
 * -----------------------------------------------------------------------------
 * Aufbau wie „Mein Fit-Inn-Bericht“ (A-0474): die Zahlen entstehen im Code (kein Modell erfindet etwas), der Rückblick wird
 * verschlüsselt gespeichert (lib/rueckblickSpeicher) und über einen Link mit Geburtsdatum geöffnet (lib/actionlink, Aktion
 * `rueckblick`, 7 Tage mehrfach nutzbar, Link-Schutz A-0471: der Link steht nur im festen Text, das Modell tippt ihn nie ab).
 *
 * Datenschutz (Konzept 2, Punkt 3):
 *   • Standard privat: nur das Mitglied sieht ihn; Teilen-Bild entsteht auf dem Gerät und zeigt nur Tage + Typ.
 *   • Unter 18 Jahren: nur Besuche, Serie, Trainingstyp – kein Rang, keine Körper-/Kraftwerte, kein Ziel.
 *   • Körper-/Kraftwerte nur mit bestehender Gesundheits-Einwilligung (privacy `wa_ai_health`).
 *   • „Keinen Rückblick mehr“: löscht den gespeicherten Rückblick, setzt einen Merker (kein Inhalt) – es entsteht nie wieder einer.
 *   • Rang nur wenn unter den besten 50 % („Top X %“, mindestens 50 Vergleichsmitglieder, keine Namen), nie „unten“.
 *   • Fehlt etwas (z. B. keine Werte aus 2026), wird die Karte weggelassen – nichts erfunden.
 * Besuche = Vereinigung aus Magicline-Check-ins und MyWellness-Trainingstagen (Check-ins sind vor Oktober lückenhaft).
 *
 * Schalter: WA_RUECKBLICK=0 (Standard) | markus | 1; bei „markus“ gilt WA_RUECKBLICK_NUR=<Nummern, komma-getrennt>.
 *           RUECKBLICK_JAHR (2026), RUECKBLICK_MIN_TAGE (3).
 */

const TT = require('./trainingstage');   // A-0560

const JAHR = () => (parseInt(process.env.RUECKBLICK_JAHR, 10) >= 2020 ? parseInt(process.env.RUECKBLICK_JAHR, 10) : 2026);
const MIN_TAGE = () => Math.max(1, parseInt(process.env.RUECKBLICK_MIN_TAGE, 10) || 3);
const TAGES_MAX = 3;
const POP_MIN = 50;

function stufe() { const s = String(process.env.WA_RUECKBLICK || '0').trim().toLowerCase(); return s === '1' || s === 'alle' ? 'alle' : (s === 'markus' || s === 'nur' ? 'nur' : 'aus'); }
function digits(p) { let d = String(p || '').replace(/[^\d]/g, ''); if (d.indexOf('00') === 0) d = d.slice(2); if (d.indexOf('0') === 0) d = '49' + d.slice(1); return d; }
function nurListe() { return String(process.env.WA_RUECKBLICK_NUR || '').split(/[,;]+/).map(digits).filter(function (x) { return x.length >= 8; }); }
function on() { return stufe() !== 'aus'; }
/** Ist der Rückblick für diese Nummer an? */
function an(phone) {
  const s = stufe();
  if (s === 'alle') return true;
  if (s !== 'nur' || !phone) return false;
  return nurListe().indexOf(digits(phone)) >= 0;
}

// Abhängigkeiten (für Tests austauschbar).
const D = {
  MD: function () { return require('./waMitgliedsdaten'); },
  M: function () { return require('./members'); },
  AL: function () { return require('./actionlink'); },
  SP: function () { return require('./rueckblickSpeicher'); },
  store: function () { return require('./store'); },
  mwTage: function () { return require('./mwTrainingDays'); },
  mwWerte: function () { return require('./mwWerte'); },
  privacy: function () { return require('./privacy'); },
  now: function () { return new Date(); },
};

const TEXT = {
  zwischen: 'Klar! Ich stelle dir gerade dein Fit-Inn-Jahr zusammen – das dauert einen Moment … ⏳',
  nichtErkannt: 'Ich kann dich gerade nicht eindeutig deinem Mitgliedskonto zuordnen – deshalb kann ich dir hier keinen persönlichen Jahresrückblick erstellen. Im Studio helfen wir dir gern weiter.',
  limit: 'Ich habe dir heute schon ein paar Links zu deinem Jahresrückblick geschickt – bitte nimm den letzten. Morgen schicke ich dir gern einen neuen.',
  fehler: 'Hm, deinen Jahresrückblick bekomme ich gerade nicht zusammengestellt. Versuch es bitte in ein paar Minuten noch einmal – dann klappt es meistens.',
  zuWenig: 'Für einen Jahresrückblick hat dein Fit-Inn-Jahr noch zu wenig Trainingstage in meinen Daten – das ist kein Drama! Komm gern bald vorbei, dann sieht dein Rückblick nächstes Jahr richtig gut aus. 💪',
  abgemeldet: 'Du hast dich vom Jahresrückblick abgemeldet – deshalb schicke ich dir keinen. Wenn du ihn doch sehen möchtest, schreib „Rückblick wieder an“.',
  aus: 'Alles klar – du bekommst keinen Jahresrückblick mehr, und einen bereits erstellten habe ich gelöscht. 🙂 Wenn du es dir anders überlegst, schreib einfach „Rückblick wieder an“.',
  wiederAn: 'Alles klar, dein Jahresrückblick ist wieder möglich. Schreib „Mein Jahresrückblick“, dann stelle ich ihn dir zusammen. 🙂',
};

// ── Trainingstypen (feste Liste, nie eine Bewertung der Person) ──
const TYPEN = {
  fruehstarter: { name: 'Der Frühstarter', satz: 'Der Tag gehört dir, bevor er richtig anfängt. Morgens und vormittags bist du am häufigsten im Studio.', farbe: '#E08C53' },
  mittag: { name: 'Der Mittagspausen-Profi', satz: 'Mittags nutzt du die Zeit für dich – kurz raus, Kopf frei, Training mitgenommen.', farbe: '#F4B942' },
  stratege: { name: 'Der Nachmittags-Stratege', satz: 'Du planst dein Training – und ziehst es durch. Wenn andere Feierabend machen, legst du los.', farbe: '#F16C59' },
  nachteule: { name: 'Die Nachteule', satz: 'Abends ist das Studio ruhig – und du in deinem Element.', farbe: '#7C6CF0' },
  wochenende: { name: 'Der Wochenend-Held', satz: 'Wenn die Woche Pause macht, legst du richtig los. Samstag und Sonntag gehören dir.', farbe: '#3FB8AF' },
  bestaendig: { name: 'Der Beständige', satz: 'Woche für Woche bist du da. Nicht laut, aber verlässlich – genau so entsteht Fortschritt.', farbe: '#5AA9E6' },
  flexibel: { name: 'Der Flexible', satz: 'Mal früh, mal spät, mal mittendrin – du trainierst, wann es passt. Das hält dich beweglich.', farbe: '#B68CF0' },
};
const WOCHENTAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

// ── Hilfen ──
function berlinYmd(d) {
  try { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d instanceof Date ? d : new Date(d)); } catch (e) { return new Date(d).toISOString().slice(0, 10); }
}
function berlinStunde(d) {
  try { const h = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false }).format(d instanceof Date ? d : new Date(d)); return parseInt(h, 10) % 24; } catch (e) { return new Date(d).getUTCHours(); }
}
function tagNr(ymd) { return Math.floor(Date.parse(ymd + 'T12:00:00Z') / 86400000); }
function wochentagIdx(ymd) { return ((tagNr(ymd) + 3) % 7); }   // Mo = 0 (1.1.1970 war ein Donnerstag)
function wochenNr(ymd) { return Math.floor((tagNr(ymd) + 3) / 7); }
function de(n, nk) { return (nk != null ? Number(n).toFixed(nk) : String(n)).replace('.', ','); }
function zeitband(h) { return h < 10 ? 'morgens' : (h < 12 ? 'vormittags' : (h < 14 ? 'mittags' : (h < 18 ? 'nachmittags' : 'abends'))); }
function ymdOk(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }

/**
 * Kennzahlen aus Check-ins (ISO-Zeitpunkte) und MyWellness-Trainingstagen (YYYY-MM-DD) – reine Funktion.
 * → { tage, monate[12], wochentage[7], lieblingstag, zeitband, stunde, serie, wochen, staerkst, staerkstTage, typ } | { leer:true }
 */
function kennzahlen(checkins, mwTage, jahr) {
  jahr = jahr || JAHR();
  const pre = String(jahr) + '-';
  const tage = new Set();
  const stunden = new Array(24).fill(0);
  let mitZeit = 0;
  (checkins || []).forEach(function (c) {
    if (!c) return;
    const t = Date.parse(c); if (isNaN(t)) return;
    const y = berlinYmd(new Date(t)); if (y.indexOf(pre) !== 0) return;
    tage.add(y); stunden[berlinStunde(new Date(t))]++; mitZeit++;
  });
  (mwTage || []).forEach(function (y) { if (ymdOk(y) && y.indexOf(pre) === 0) tage.add(y); });
  const liste = Array.from(tage).sort();
  if (!liste.length) return { leer: true, tage: 0 };
  const monate = new Array(12).fill(0), wochentage = new Array(7).fill(0), wochenSet = new Set();
  liste.forEach(function (y) { monate[parseInt(y.slice(5, 7), 10) - 1]++; wochentage[wochentagIdx(y)]++; wochenSet.add(wochenNr(y)); });
  const wochen = Array.from(wochenSet).sort(function (a, b) { return a - b; });
  let serie = 1, akt = 1;
  for (let i = 1; i < wochen.length; i++) { akt = wochen[i] === wochen[i - 1] + 1 ? akt + 1 : 1; if (akt > serie) serie = akt; }
  const maxW = Math.max.apply(null, wochentage);
  const lieblingstag = WOCHENTAGE[wochentage.indexOf(maxW)];
  const maxM = Math.max.apply(null, monate);
  const stark = monate.map(function (n, i) { return n === maxM ? MONATE[i] : null; }).filter(Boolean).slice(0, 2);
  const out = {
    tage: liste.length, monate: monate, wochentage: wochentage, lieblingstag: lieblingstag,
    wochen: wochen.length, serie: serie, staerkst: stark.join(' und '), staerkstTage: maxM,
    zeitband: null, stunde: null, typ: null,
  };
  let anteil = null;
  if (mitZeit >= 5) {   // Uhrzeit nur aus Magicline-Check-ins; MyWellness liefert nur das Datum
    let hMax = 0; stunden.forEach(function (n, h) { if (n > stunden[hMax]) hMax = h; });
    out.zeitband = zeitband(hMax); out.stunde = hMax + '–' + (hMax + 1) + ' Uhr';
    const summe = function (a, b) { let s = 0; for (let h = a; h < b; h++) s += stunden[h]; return s / mitZeit; };
    anteil = { frueh: summe(0, 10), mittag: summe(11, 14), nachmittag: summe(14, 18), abend: summe(18, 24) };
  }
  out.typ = typBestimmen(out, anteil, wochentage);
  return out;
}

/** Trainingstyp aus Uhrzeit-Anteilen, Wochenende und Serie. Immer ein fester Typ aus TYPEN. */
function typBestimmen(k, anteil, wochentage) {
  const wo = (wochentage[5] + wochentage[6]) / Math.max(1, k.tage);
  if (k.tage >= 8 && wo >= 0.45) return 'wochenende';
  if (anteil) {
    const rang = [['fruehstarter', anteil.frueh], ['nachteule', anteil.abend], ['stratege', anteil.nachmittag], ['mittag', anteil.mittag]].sort(function (a, b) { return b[1] - a[1]; });
    if (rang[0][1] >= 0.4 && rang[0][1] - rang[1][1] >= 0.1) return rang[0][0];   // klar vorn, sonst „flexibel“
  }
  if (k.serie >= 8) return 'bestaendig';
  return 'flexibel';
}

/** „Top X %“ nur unter den besten 50 % und mit genug Vergleichsmitgliedern; sonst null (nie „unten“). */
function rangProzent(tage, pop) {
  if (!pop || !Array.isArray(pop.z) || pop.z.length < POP_MIN || !(tage > 0)) return null;
  let besser = 0; for (let i = 0; i < pop.z.length; i++) if (pop.z[i] > tage) besser++;
  const x = Math.max(1, Math.ceil(100 * besser / pop.z.length));
  return x <= 50 ? x : null;
}

/** Ziel für das nächste Jahr: ein Stück mehr als in diesem – erreichbar, kein Druck. */
function zielFuer(tage) { return tage < 30 ? Math.ceil((tage * 1.2 + 3) / 5) * 5 : Math.ceil(tage * 1.1 / 10) * 10; }

function alterAm(dob, stichtag) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob || '')); if (!m) return null;
  const s = /^(\d{4})-(\d{2})-(\d{2})/.exec(stichtag); let a = parseInt(s[1], 10) - parseInt(m[1], 10);
  if (parseInt(s[2], 10) * 100 + parseInt(s[3], 10) < parseInt(m[2], 10) * 100 + parseInt(m[3], 10)) a--;
  return a;
}

/** A-0585: unter 18 im Sinne des Rückblicks (Stichtag 31.12. des Rückblick-Jahres, unbekannt = ja) – gleiche Regel wie in erzeugen. */
function minderjaehrig(dob) { const a = alterAm(String(dob || '').slice(0, 10), JAHR() + '-12-31'); return a == null || a < 18; }

/** JJJJ-MM-TT oder TT.MM.JJJJ → JJJJ-MM-TT (sonst null). */
function isoDatum(s) {
  s = String(s || '');
  const m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(s);
  const d = m ? (m[3] + '-' + m[2] + '-' + m[1]) : s.slice(0, 10);
  return ymdOk(d) ? d : null;
}
function deDat(ymd) { return ymd.slice(8, 10) + '.' + ymd.slice(5, 7) + '.' + ymd.slice(0, 4); }
function zahl(s) { const m = /-?\d+(?:[.,]\d+)?/.exec(String(s == null ? '' : s)); return m ? parseFloat(m[0].replace(',', '.')) : null; }
function einheit(s) { const m = /(kg|%)/.exec(String(s || '')); return m ? m[1] : ''; }
function vorzeichen(d, e) { const r = Math.round(d * 10) / 10; return (r > 0 ? '+' : (r < 0 ? '−' : '±')) + (Number.isInteger(r) && e !== '%' ? String(Math.abs(r)) : de(Math.abs(r), 1)) + (e ? ' ' + e : ''); }

const KRAFT_ALT_MONATE = 24;   // A-0593: so weit zurück darf ein älterer Test liegen
const WERTE_STAND = 2;         // A-0593: hochzählen, wenn sich die Auswertung der Werte ändert → /jahr berechnet gespeicherte Rückblicke neu
function monateVorher(ymd, n) { const m = parseInt(ymd.slice(0, 4), 10) * 12 + parseInt(ymd.slice(5, 7), 10) - 1 - n; return Math.floor(m / 12) + '-' + String(m % 12 + 1).padStart(2, '0') + ymd.slice(7); }
function monatJahr(ymd) { return MONATE[parseInt(ymd.slice(5, 7), 10) - 1] + ' ' + ymd.slice(0, 4); }

/**
 * Kraftwerte je Gerät (Biostrength, 1RM): erster und letzter Test im Jahr mit Datum. Keine Einstufung.
 * A-0593: Gibt es im Jahr keinen Test an einem Gerät, zählt der letzte davor (höchstens 24 Monate alt) – mit alt:true und Monat, ohne Vergleich.
 */
function kraftGeraete(werte, kats, pre, heute) {
  const je = {}, jeAlt = {}, ab = monateVorher(ymdOk(heute) ? heute : pre + '12-31', KRAFT_ALT_MONATE);
  const add = function (name, p) {
    const d = isoDatum(p && p.datum), z = zahl(p && p.wert); if (!d || z == null) return;
    const n = geraetName(name);
    if (d < pre) { if (d >= ab && z > 0 && (!jeAlt[n] || d > jeAlt[n].d)) jeAlt[n] = { d: d, z: z }; return; }
    if (d.indexOf(pre) !== 0) return;
    (je[n] = je[n] || []);
    if (!je[n].some(function (x) { return x.d === d; })) je[n].push({ d: d, z: z });
  };
  kats.forEach(function (g) { (g.werte || []).forEach(function (v) { if (!/^1RM\s/i.test(String(v.name || ''))) return; add(v.name, v); (Array.isArray(v.verlauf) ? v.verlauf : []).forEach(function (p) { add(v.name, p); }); }); });
  (((werte.tests || {}).ergebnisse) || []).forEach(function (e) { if (/biostrength/i.test(String(e.test || '') + ' ' + String(e.geraet || '')) && einheit(e.ergebnis) !== '%') add(e.geraet || e.test, { datum: e.datum, wert: e.ergebnis }); });
  const alt = Object.keys(jeAlt).filter(function (n) { return !je[n]; }).map(function (n) {
    const a = jeAlt[n]; return { name: n, von: null, bis: { kg: a.z, datum: deDat(a.d) }, diff: null, prozent: null, alt: true, monat: monatJahr(a.d), _d: a.d };
  });
  return Object.keys(je).map(function (n) {
    const r = je[n].sort(function (a, b) { return a.d < b.d ? -1 : 1; }), a = r[0], b = r[r.length - 1];
    const zwei = r.length > 1;
    return { name: n, von: zwei ? { kg: a.z, datum: deDat(a.d) } : null, bis: { kg: b.z, datum: deDat(b.d) }, diff: zwei ? vorzeichen(b.z - a.z, 'kg') : null, prozent: zwei && a.z > 0 ? Math.round((b.z / a.z - 1) * 100) : null, _d: b.d };
  }).concat(alt).sort(function (x, y) { return (y._d < x._d ? -1 : (y._d > x._d ? 1 : 0)) || (y.bis.kg - x.bis.kg); }).slice(0, 8).map(function (g) { delete g._d; return g; });
}
function geraetName(s) {
  const T = [[/leg\s*press/i, 'Beinpresse'], [/chest\s*press/i, 'Brustpresse'], [/low\s*row/i, 'Rudern'], [/vertical\s*tr/i, 'Latzug'], [/lower\s*back/i, 'Rückenstrecker'], [/leg\s*ext/i, 'Beinstrecker'], [/leg\s*curl/i, 'Beinbeuger'],
    [/shoulder\s*p/i, 'Schulterpresse'], [/pectoral/i, 'Butterfly'], [/abdom/i, 'Bauch'], [/abductor/i, 'Abduktoren'], [/adductor/i, 'Adduktoren'], [/reverse\s*fly/i, 'Reverse Fly'], [/arm\s*ext/i, 'Trizeps'], [/arm\s*curl/i, 'Bizeps'], [/squat/i, 'Kniebeuge']];
  const t = String(s || ''); for (let i = 0; i < T.length; i++) if (T[i][0].test(t)) return T[i][1];
  return t.replace(/^1RM\s+/i, '').replace(/\s*Biostrength/i, '').trim().slice(0, 30) || 'Gerät';
}

/** Körper- und Kraft-Karte aus den MyWellness-Werten – Werte aus dem Jahr, nur mit ≥ 2 Messungen/Rekorden (ältere Gerätewerte: siehe kraftGeraete). Reine Funktion. */
function gesundheitAus(werte, jahr, heute) {
  jahr = jahr || JAHR();
  const pre = String(jahr) + '-';
  const out = { koerper: null, letzteMessung: null, kraft: null };
  if (!werte || typeof werte !== 'object') return out;
  const kats = ((werte.koerper || {}).kategorien || []);
  const reihe = function (re) {
    const r = [];
    const add = function (p, e) { const d = isoDatum(p && p.datum); if (d && zahl(p.wert) != null && !r.some(function (x) { return x.d === d; })) r.push({ d: d, z: zahl(p.wert), e: einheit(p.wert) || e || '' }); };
    kats.forEach(function (g) { (g.werte || []).forEach(function (v) { if (!re.test(String(v.name || ''))) return; add(v); (Array.isArray(v.verlauf) ? v.verlauf : []).forEach(function (p) { add(p, einheit(v.wert)); }); }); });
    return r.sort(function (a, b) { return a.d < b.d ? -1 : 1; });
  };
  let neuste = '';
  kats.forEach(function (g) { (g.werte || []).forEach(function (v) { const d = String(v.datum || '').slice(0, 10); if (ymdOk(d) && d > neuste) neuste = d; }); });
  const zeilen = []; const reihen = []; let von = null, bis = null; const tageAlle = new Set();
  // A-0520: Gewicht, Körperfett, Muskelmasse, Körperwasser, Bauchfett-Stufe – nur Werte und Verlauf, nie eine Einstufung
  [['Gewicht', /^gewicht$/i, 'kg'], ['Muskelmasse', /^(skelettmuskelmasse(\s*\(smm\))?|muskelmasse)$/i, 'kg'], ['Körperfett', /^(%\s*fettmasse|k[öo]rperfett(anteil)?|fettanteil)$/i, '%'],
    ['Körperwasser', /^(gesamtk[öo]rperwasser|k[öo]rperwasser)(\s*\(tbw\))?$/i, 'l'], ['Bauchfett (Stufe)', /viszeral/i, '']].forEach(function (def) {
    const r = reihe(def[1]).filter(function (p) { return p.d.indexOf(pre) === 0; });
    if (r.length < 2) return;
    const a = r[0], b = r[r.length - 1], e = b.e || a.e || def[2];
    const pk = r.length > 6 ? r.filter(function (p, i) { return i === 0 || i === r.length - 1 || i % Math.ceil(r.length / 5) === 0; }) : r;
    reihen.push({ name: def[0], einheit: e, von: { z: a.z, datum: deDat(a.d) }, bis: { z: b.z, datum: deDat(b.d) }, diff: vorzeichen(b.z - a.z, e), punkte: pk.map(function (p) { return { z: p.z, datum: deDat(p.d) }; }) });
    r.forEach(function (p) { tageAlle.add(p.d); });
    if (def[0] === 'Muskelmasse' || def[0] === 'Körperfett') zeilen.push({ label: def[0], wert: vorzeichen(b.z - a.z, e) });
    von = !von || a.d < von ? a.d : von; bis = !bis || b.d > bis ? b.d : bis;
  });
  if (reihen.length) out.koerper = { zeilen: zeilen, reihen: reihen, messungen: tageAlle.size, vonDatum: deDat(von), bisDatum: deDat(bis), von: MONATE[parseInt(von.slice(5, 7), 10) - 1], bis: MONATE[parseInt(bis.slice(5, 7), 10) - 1] };
  else if (neuste && !(ymdOk(heute) && (tagNr(heute) - tagNr(neuste)) < 90)) out.letzteMessung = MONATE[parseInt(neuste.slice(5, 7), 10) - 1] + ' ' + neuste.slice(0, 4);
  const rek = (Array.isArray(werte.rekorde) ? werte.rekorde : []).filter(function (r) { return r && ymdOk(String(r.wann || '').slice(0, 10)) && String(r.wann).indexOf(pre) === 0; })
    .sort(function (a, b) { return a.wann < b.wann ? 1 : -1; });
  const geraete = kraftGeraete(werte, kats, pre, heute);
  if (geraete.length || rek.length >= 2) out.kraft = { rekorde: rek.length >= 2 ? rek.length : 0, top: rek.length >= 2 ? String(rek[0].rekord || '').slice(0, 60) : '', zeit: 'in ' + jahr, geraete: geraete };
  return out;
}

/** Aus Kennzahlen + Person den gespeicherten Rückblick bauen (Datenschutzregeln hier, reine Funktion). */
function bauen(k, o) {
  o = o || {};
  const jahr = o.jahr || JAHR();
  const minderj = o.minderj === true;
  const rb = {
    v: 1, jahr: jahr, erzeugt: (o.jetzt || new Date()).toISOString(), name: o.vorname ? String(o.vorname).slice(0, 40) : '', seit: o.seit || null,
    minderj: minderj, tage: k.tage, monate: k.monate, wochentage: k.wochentage, lieblingstag: k.lieblingstag,
    zeitband: k.zeitband, stunde: k.stunde, serie: k.serie, wochen: k.wochen, staerkst: k.staerkst, staerkstTage: k.staerkstTage,
    typ: k.typ, typName: TYPEN[k.typ].name, typSatz: TYPEN[k.typ].satz, typFarbe: TYPEN[k.typ].farbe,
    rang: null, rangVorlaeufig: false, kraft: null, koerper: null, letzteMessung: null, ziel: null,
  };
  if (!minderj) {
    rb.rang = o.rang != null ? o.rang : null;
    rb.rangVorlaeufig = o.rang != null && o.mwOk === false;
    rb.ziel = zielFuer(k.tage);
    if (o.gesundheit === true && o.g) { rb.kraft = o.g.kraft; rb.koerper = o.g.koerper; rb.letzteMessung = o.g.koerper ? null : o.g.letzteMessung; }
  }
  return rb;
}

// ── Erkennen ──
const RB_RE = /(jahres\s*-?\s*r[üu]ck\s?blick|fit-?inn[\s-]*jahr|\bwrapped\b|r[üu]ck\s?blick\s+(auf\s+)?(mein|das|dieses)\s+jahr|mein\s+jahr\s+(bei|im|in)\s+(fit|studio)|jahres\s*(auswertung|bilanz|[üu]bersicht))/i;
const KONTEXT_RE = /\b(mein\w*|mir|mich|ich|schick\w*|zeig\w*|send\w*|bekomm\w*|krieg\w*|h[äa]tte|gibt\s+es|kann\s+ich|erstell\w*|will|m[öo]chte)\b/i;
const AUS_RE = /(keinen?\s+(\w+\s+)?(jahres\s*-?\s*)?r[üu]ck\s?blick\s+mehr|r[üu]ck\s?blick\s+(abbestell\w*|abmeld\w*|stopp\w*|aus\b|nicht\s+mehr)|abmelden\s+vom\s+(jahres\s*)?r[üu]ck\s?blick|(nie\s+wieder|nicht\s+mehr)\s+(\w+\s+)?r[üu]ck\s?blick)/i;
const AN_RE = /r[üu]ck\s?blick\s+wieder\s+(an|ein)\b/i;

/** Wunsch nach dem Rückblick? (nicht bei Abmelden/Wieder-an) */
function detect(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 200 || AUS_RE.test(t) || AN_RE.test(t)) return false;
  if (!RB_RE.test(t)) return false;
  return KONTEXT_RE.test(t) || t.split(/\s+/).length <= 4;
}
function detectAus(text) { const t = String(text || '').trim(); return !!t && t.length <= 160 && AUS_RE.test(t); }
function detectAn(text) { const t = String(text || '').trim(); return !!t && t.length <= 160 && AN_RE.test(t); }

// Knöpfe der Meta-Vorlage fi_rueckblick_v1 (Ansehen / Mit Lena sprechen / Keinen Rückblick mehr) → fester Auslöser-Satz
const PAYLOAD_RE = /^fi_rueckblick_v\d+_([123])$/;
const KNOPF_TEXT = { 1: 'Mein Jahresrückblick', 2: 'Ich möchte mit Lena über meinen Jahresrückblick sprechen', 3: 'Keinen Rückblick mehr' };
function knopfText(payload) { const m = PAYLOAD_RE.exec(String(payload || '')); return m ? KNOPF_TEXT[m[1]] : null; }

// ── Erzeugen ──
function mitZeit(p, ms) {
  let timer = null;
  return Promise.race([Promise.resolve(p).catch(function () { return null; }), new Promise(function (res) { timer = setTimeout(function () { res(null); }, ms); })]).finally(function () { if (timer) clearTimeout(timer); });
}
// A-0562: Schalter RUECKBLICK_EINWILLIGUNG – Körper-/Kraftkarten nur mit gespeicherter Einwilligung. Aus (Standard) = Verhalten wie bisher.
const EINW_TYP = 'rueckblick_health';
const EINW_VERSION = 'rueckblick-health-2026-12';
function einwAn() { return /^(1|an|ja|true)$/i.test(String(process.env.RUECKBLICK_EINWILLIGUNG || '').trim()); }
async function gesundheitErlaubt(memberId) {
  // Das ausdrückliche Ja/Nein zum Rückblick entscheidet; nur wer sich dazu nie geäußert hat, fällt auf die Gesundheits-Zustimmung bei Lena zurück.
  try { const c = await D.privacy().currentConsents(String(memberId)); const j = c && c[EINW_TYP];
    if (j && (einwAn() || j.granted !== true)) return j.granted === true;   // ein Nein gilt auch bei ausgeschaltetem Schalter
    return !!(c && c.wa_ai_health && c.wa_ai_health.granted === true); } catch (e) { return false; }
}
/** Darf dieser Rückblick Körper-/Kraftwerte enthalten? Mit A-0562-Schalter hebelt weder o.health=true noch RUECKBLICK_GESUNDHEIT=alle die Einwilligung aus. */
async function gesundheitGate(memberId, minderj, o) {
  if (minderj || o.health === false) return false;
  if (einwAn()) return gesundheitErlaubt(memberId);
  if (o.health !== true && process.env.RUECKBLICK_GESUNDHEIT !== 'alle') return gesundheitErlaubt(memberId);
  try { const j = (await D.privacy().currentConsents(String(memberId)))[EINW_TYP]; return !(j && j.granted !== true); } catch (e) { return false; }   // A-0576: Einwilligung nicht lesbar → ohne Werte
}
function hatWerte(rb) { return !!(rb && (rb.kraft || rb.koerper || rb.letzteMessung)); }
/** Körper-/Kraftwerte aus dem Rückblick nehmen (Kopie). */
function ohneWerte(rb) { const c = Object.assign({}, rb, { kraft: null, koerper: null, letzteMessung: null }); delete c.werteDa; delete c.werteStand; return c; }
/** Direkt vor dem Speichern: wurde während der Berechnung widerrufen, kommen die Werte nicht in den Speicher. */
async function vorSpeichern(memberId, rb) { return einwAn() && (hatWerte(rb) || rb.werteDa) && !(await gesundheitErlaubt(memberId)) ? ohneWerte(rb) : rb; }
function seitText(member) {
  const m = /^(\d{4})-(\d{2})/.exec(String((member && (member.createdDateTime || member.createdDate)) || ''));
  return m ? MONATE[parseInt(m[2], 10) - 1] + ' ' + m[1] : null;
}

/**
 * Rückblick eines Mitglieds berechnen und speichern. o: { health (true/false = Einwilligung vorgegeben), ms, pop, nichtSpeichern }
 * → { ok, rb } | { ok:false, grund: 'abgemeldet'|'zu_wenig'|'kein_mitglied'|'speicher' }
 */
async function erzeugen(memberId, o) {
  o = o || {};
  const jahr = JAHR(); const SP = D.SP(); const M = D.M();
  if (await SP.istAbgemeldet(memberId)) return { ok: false, grund: 'abgemeldet' };
  const abgleich = TT.on();   // A-0560: Trainingstage aus Check-ins UND MyWellness, unvollständige Abrufe erkennen
  const ms = o.ms || (abgleich ? 48000 : 30000);   // Trainingstage-Dienst antwortet spätestens nach 45 s – sonst wird aufgelegt, bevor er fertig ist
  const t1 = Date.now();
  let member = await mitZeit(M.getMember(memberId), 10000);
  if (!member && Date.now() - t1 < 6000) { await new Promise(function (res) { setTimeout(res, 1200); }); member = await mitZeit(M.getMember(memberId), 10000); }   // A-0606: kurzer Fehlschlag (z. B. Magicline 429/5xx) einmal wiederholen
  if (!member) return { ok: false, grund: 'kein_mitglied' };
  const heute = berlinYmd(D.now());
  const alter = alterAm(String(member.dateOfBirth || '').slice(0, 10), jahr + '-12-31');
  const minderj = alter != null ? alter < 18 : true;   // Geburtsdatum unbekannt → vorsichtig wie unter 18 (gleiche Regel: minderjaehrig)
  const mw = D.mwTage();
  const person = { id: memberId, firstName: member.firstName, lastName: member.lastName, dateOfBirth: member.dateOfBirth, email: member.email };
  const mwFrage = mw.configured() && o.mwSkip !== true;
  const [cin, mwr] = await Promise.all([
    mitZeit(M.checkinHistory(memberId, { fromDate: jahr + '-01-01' }), ms),
    mwFrage ? mitZeit(mw.fetchTrainingDays(person, jahr + '-01-01', jahr + '-12-31'), ms) : Promise.resolve(null),
  ]);
  const mwOk = !!(mwr && mwr.ok && mwr.found);
  const mwFehler = mwFrage && !(mwr && mwr.ok);   // Brücke nicht erreichbar (nicht: Person dort unbekannt)
  // A-0560: eine Quelle fehlte → einen schon gespeicherten Rückblick mit mehr Tagen nicht durch einen lückenhaften ersetzen
  const luecke = abgleich && ((mw.configured() && !(mwr && mwr.ok)) || !Array.isArray(cin));   // auch wenn der Lauf MyWellness nach Fehlern auslässt (mwSkip)
  const alt = luecke ? await SP.lesen(memberId) : null;
  const k = kennzahlen((cin || []).map(function (c) { return c && c.in; }), mwOk ? mwr.dates : [], jahr);
  if (alt && alt.jahr === jahr && alt.tage > (k.tage || 0)) return behalten(memberId, alt, { member: member, minderj: minderj, mwOk: mwOk, mwFehler: mwFehler, nichtSpeichern: o.nichtSpeichern, health: o.health });
  if (k.leer || k.tage < MIN_TAGE()) return { ok: false, grund: 'zu_wenig', tage: k.tage || 0, mwFehler: mwFehler };
  let rang = null;
  if (!minderj) rang = rangProzent(k.tage, o.pop !== undefined ? o.pop : await SP.popLesen());
  let g = null, werteFehler = false;
  // A-0520: Standard = nur mit Gesundheits-Einwilligung. RUECKBLICK_GESUNDHEIT=alle (nur nach Markus' Entscheidung) zeigt die Abschnitte allen Erwachsenen mit Messwerten – weiter nur hinter Link + Geburtsdatum, nie in der Nachricht.
  const health = await gesundheitGate(memberId, minderj, o);
  if (health && D.mwWerte().configured()) {
    const w = await mitZeit(D.mwWerte().werteFor(person), o.ms || (abgleich ? 62000 : 30000));
    werteFehler = !(w && w.ok) || !!(w && w.teil);
    if (w && w.ok && w.found) g = gesundheitAus(w.werte, jahr, heute);
  }
  let rb = bauen(k, { jahr: jahr, minderj: minderj, vorname: member.firstName, seit: seitText(member), rang: rang, mwOk: mwOk, gesundheit: health, g: g, jetzt: D.now() });
  rb.stand = heute;
  if (abgleich) { rb.abgleich = true; if (luecke || werteFehler) rb.unvollstaendig = true; }
  // A-0560: Werte gerade nicht abrufbar → schon gezeigte Karten behalten (die Einwilligung ist hier geprüft)
  if (abgleich && werteFehler) {
    const v = alt || await SP.lesen(memberId);
    if (v && v.jahr === jahr) ['kraft', 'koerper', 'letzteMessung'].forEach(function (f) { if (!rb[f] && v[f]) rb[f] = v[f]; });
  }
  if (health && !werteFehler) { rb.werteDa = true; rb.werteStand = WERTE_STAND; }   // A-0562: Werte wurden mit Einwilligung abgefragt (auch wenn es keine gibt)
  if (!o.nichtSpeichern) rb = await vorSpeichern(memberId, rb);
  const ok = o.nichtSpeichern ? true : await SP.speichern(memberId, rb);
  const seit90 = ab90(member);   // nur Mitglieder ab 90 Tagen zählen für den Vergleich
  return ok ? { ok: true, rb: rb, tage: k.tage, minderj: minderj, mwOk: mwOk, mwFehler: mwFehler, seit90: seit90 } : { ok: false, grund: 'speicher' };
}

function ab90(member) { const t0 = Date.parse((member && member.createdDateTime) || ''); return isNaN(t0) ? false : (D.now().getTime() - t0) >= 90 * 86400000; }

// A-0560: der gespeicherte Rückblick bleibt. Ohne (noch) gültige Einwilligung bzw. unter 18 fallen Körper-/Kraftkarten dabei trotzdem weg.
async function behalten(memberId, alt, o) {
  let rb = Object.assign({}, alt, { minderj: o.minderj });
  const health = await gesundheitGate(memberId, o.minderj, o);
  if (o.minderj) { rb.rang = null; rb.ziel = null; }
  if (!health && (hatWerte(rb) || rb.werteDa)) {
    rb = ohneWerte(rb);
    if (!o.nichtSpeichern && !(await D.SP().speichern(memberId, rb))) return { ok: false, grund: 'speicher' };
  }
  return { ok: true, rb: rb, tage: rb.tage, minderj: o.minderj, mwOk: o.mwOk, mwFehler: o.mwFehler, seit90: ab90(o.member), behalten: true };
}

async function limitOk(memberId) {
  try {
    const S = D.store(); if (!S.hasStore) return true;
    const k = 'rueckblick:n:' + memberId + ':' + berlinYmd(D.now());
    const r = await S.redisPipeline([['INCR', k], ['EXPIRE', k, '172800']]);
    return (parseInt(Array.isArray(r) ? r[0] : r, 10) || 0) <= TAGES_MAX;
  } catch (e) { return true; }
}

function linkText(url, rb) {
  const vorn = rb && rb.name ? rb.name + ', dein' : 'Dein';
  const kopf = vorn + ' Fit-Inn-Jahr ' + ((rb && rb.jahr) || JAHR()) + ' ist da! 🎉';
  const kurz = rb ? 'Du warst an ' + rb.tage + ' Tagen im Studio – dein Trainingstyp: ' + rb.typName + '.' : '';
  return kopf + (kurz ? '\n' + kurz : '') + '\n\nZum Durchwischen: ' + url + '\n\n'
    + 'Der Link gilt 7 Tage – du kannst ihn so oft öffnen, wie du magst. Zur Sicherheit fragt er jedes Mal dein Geburtsdatum ab. '
    + 'Nur du siehst deinen Rückblick; geteilt wird nur, wenn du selbst auf „Teilen“ tippst.\n\n'
    + 'Möchtest du keinen Rückblick, schreib einfach „Keinen Rückblick mehr“.';
}

/**
 * Kompletter Ablauf für WhatsApp/Web (Wunsch des Mitglieds). → { ok, fest, url, text } | { ok:false, text } | null (aus)
 * Der Rückblick wird frisch berechnet (höchstens 3 Links pro Tag).
 */
async function anfordern(memberId, o, zwischen) {
  o = o || {};
  if (!an(o.phone)) return null;
  const MD = D.MD();
  if (!MD.on() || memberId == null || !MD.identified(o)) return { ok: false, text: TEXT.nichtErkannt };
  if (await D.SP().istAbgemeldet(memberId)) return { ok: false, text: TEXT.abgemeldet };
  const g = await MD.gate(memberId, Object.assign({}, o, { frage: o.frage || 'Mein Jahresrückblick' }));
  if (g) { if (g.codeNoetig) { try { MD.vorladen(memberId); } catch (e) {} } return { ok: false, text: (g.fest && g.fest.text) || g.message || TEXT.nichtErkannt, code: !!g.codeNoetig }; }
  if (!(await limitOk(memberId))) return { ok: false, text: TEXT.limit };
  if (typeof zwischen === 'function') { try { await zwischen(TEXT.zwischen); } catch (e) {} }
  let r = null;
  try { r = await erzeugen(memberId, { health: o.health === true ? true : undefined }); } catch (e) { r = null; }
  try { await require('./opsStat').bump(r && r.ok ? 'wa_rueckblick_erzeugt' : 'wa_rueckblick_fehler'); } catch (e) {}
  try { await MD.protokoll(memberId, 'rueckblick', o.kanal || 'whatsapp', !!(r && r.ok)); } catch (e) {}
  if (r && !r.ok && r.grund === 'zu_wenig') return { ok: false, text: TEXT.zuWenig };
  if (r && !r.ok && r.grund === 'abgemeldet') return { ok: false, text: TEXT.abgemeldet };
  if (!r || !r.ok) return { ok: false, text: TEXT.fehler };
  const link = await D.AL().create({ memberId: memberId, action: 'rueckblick', createdBy: 'Lena (Rückblick)' });
  if (!link || !link.ok) return { ok: false, text: TEXT.fehler };
  return { ok: true, fest: true, url: link.url, text: linkText(link.url, r.rb) };
}

/** „Keinen Rückblick mehr“ / „Rückblick wieder an“. → { ok, text } */
async function abmelden(memberId) {
  const ok = await D.SP().abmelden(memberId);
  try { await require('./opsStat').bump('wa_rueckblick_abgemeldet'); } catch (e) {}
  return { ok: ok, text: ok ? TEXT.aus : TEXT.fehler };
}
async function wiederAn(memberId) {
  const ok = await D.SP().wiederAn(memberId);
  return { ok: ok, text: ok ? TEXT.wiederAn : TEXT.fehler };
}

/** Chat-Eingang: Aus/An/Wunsch. → null (nicht zuständig) | { text, ok, url?, fest? } */
async function eingang(memberId, text, o, zwischen) {
  if (!an(o && o.phone)) return null;
  if (detectAus(text)) return abmelden(memberId);
  if (detectAn(text)) return wiederAn(memberId);
  if (detect(text)) return anfordern(memberId, o, zwischen);
  return null;
}

// ── Werkzeug für Lena (Aktions-Agent / Web-Chat) ──
const TOOLS = [{
  name: 'mein_jahresrueckblick',
  description: 'Erstellt den persönlichen Jahresrückblick „Dein Fit-Inn-Jahr“ des EIGENEN Mitglieds (Trainingstage, Lieblingstag, Serie, Trainingstyp …) und schickt einen persönlichen Link. Nur aufrufen, wenn das Mitglied seinen Jahresrückblick möchte. Den Link schickt das System als fertigen Text – nie selbst abtippen.',
  input_schema: { type: 'object', properties: {}, required: [] },
}];
const TOOL_NAMES = ['mein_jahresrueckblick'];
function available(opts) { if (!an(opts && opts.phone)) return false; try { const MD = D.MD(); return MD.on() && MD.identified(opts); } catch (e) { return false; } }
async function run(memberId, input, opts) {
  const r = await anfordern(memberId, opts || {}, null);
  if (!r) return { ok: false, error: 'not_enabled' };
  return r.ok ? { ok: true, antwortText: r.text } : { ok: false, message: r.text };
}

module.exports = {
  WERTE_STAND, EINW_TYP, EINW_VERSION, einwAn, minderjaehrig, gesundheitErlaubt, ohneWerte, hatWerte, vorSpeichern,
  on, an, detect, detectAus, detectAn, knopfText, kennzahlen, typBestimmen, rangProzent, zielFuer, gesundheitAus, bauen, erzeugen, anfordern, eingang, abmelden, wiederAn,
  linkText, available, run, TOOLS, TOOL_NAMES, TEXT, TYPEN, D, JAHR,
  _intern: { berlinYmd, wochentagIdx, wochenNr, alterAm, zeitband },
};
