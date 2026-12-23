'use strict';

/**
 * A-0474 „Mein Fit-Inn-Bericht“ (Markus 18.12.2026: Lena soll einen Link im Mitgliederbereich erzeugen können, der alle
 * Anamnese-Ergebnisse schön aufbereitet zeigt – Erfolge, Baustellen, was man tun kann; Look A „Ruhig & klar“).
 * -----------------------------------------------------------------------------
 * Ablauf (fest, kein Modell entscheidet über Daten oder Link):
 *   1. Erkennen: „Schick mir meinen Bericht“, „Auswertung“, „wie stehe ich da“, „Übersicht meiner Werte“ … (detect).
 *   2. Einwilligung: Körperwerte und Beschwerden nur mit Gesundheits-Einwilligung (lib/waHealth fragt vorher mit dem
 *      bekannten Einwilligungstext; „Nein“ → Bericht ohne Gesundheitsteil). Code-Schritt wie bei allen persönlichen Daten.
 *   3. Sammeln über waGanzheitlich.sammeln (+ Check-in-Tage für den Kalender), Bauen im Code (bauen) mit Leitplanken:
 *      keine Diagnosen, Bewertungen nur sachlich („über dem Richtbereich des Messgeräts“), motivierend, Angebote nur
 *      passend aus lib/data/studio-portfolio.json. Optional (WA_BERICHT_KI=1) formuliert das Modell nur das Kurzfazit –
 *      geprüft (keine Krankheitswörter, nur Zahlen aus den Fakten), sonst der feste Text.
 *   4. Speichern verschlüsselt (lib/berichtSpeicher, 7 Tage) und Link `?alt=` mit Aktion `report` (lib/actionlink,
 *      A-0480: 7 Tage mehrfach nutzbar, jedes Mal Geburtsdatum, 30 Min Einzelseite). Der Link steht im festen
 *      Antworttext – das Modell tippt ihn nie ab. Danach Folge-Knöpfe + Menü (lib/linkFolge, A-0480).
 * Protokoll nur „Bericht erzeugt“ ohne Werte (MD.protokoll, opsStat).
 *
 * Schalter: WA_BERICHT=1 (sonst aus, nichts ändert sich). WA_BERICHT_KI=1 Kurzfazit vom Modell. WA_BERICHT_MS (35 s je Quelle).
 */

const PORTFOLIO = require('./data/studio-portfolio.json');

const TOOL_NAMES = ['mein_bericht'];
const TAGES_MAX = 3;
const WA_LENA = 'https://wa.me/17756184723';

function on() { return process.env.WA_BERICHT === '1'; }
function kiOn() { return process.env.WA_BERICHT_KI === '1'; }
function zeitlimit() { const n = parseInt(process.env.WA_BERICHT_MS, 10); return n >= 5000 && n <= 45000 ? n : 35000; }

// Abhängigkeiten (für Tests austauschbar).
const D = {
  MD: function () { return require('./waMitgliedsdaten'); },
  GZ: function () { return require('./waGanzheitlich'); },
  M: function () { return require('./members'); },
  AL: function () { return require('./actionlink'); },
  speicher: function () { return require('./berichtSpeicher'); },
  store: function () { return require('./store'); },
  ai: function () { return require('./ai'); },
  now: function () { return new Date(); },
};

const TEXT = {
  zwischen: 'Klar! Ich stelle dir gerade deinen persönlichen Bericht zusammen – Werte, Training und was du als Nächstes tun kannst. Einen Moment … ⏳',
  nichtErkannt: 'Ich kann dich gerade nicht eindeutig deinem Mitgliedskonto zuordnen – deshalb kann ich dir hier keinen persönlichen Bericht erstellen. Im Studio helfen wir dir gern weiter.',
  limit: 'Ich habe dir heute schon ein paar Berichte geschickt – bitte nimm den letzten Link. Morgen erstelle ich dir gern einen neuen.',
  fehler: 'Hm, den Bericht bekomme ich gerade nicht zusammengestellt. Versuch es bitte in ein paar Minuten noch einmal – dann klappt es meistens.',
};
// A-0476 (Markus 19.12. 08:09: „nicht verkehrt, wenn Lena was dazu schreibt … aber das Ganze auch über den Link“):
// kurze persönliche Einordnung (2–4 Sätze) NUR aus den festen, geprüften Bausteinen des Berichts (keine Diagnosen,
// kein Modell), danach immer der echte Einmal-Link. Der ganze Bericht steht nie als langer Text im Chat.
function einordnung(b) {
  if (!b || typeof b !== 'object') return '';
  const s = [];
  const fz = b.fazit || {};
  if (fz.satz) s.push((b.name ? b.name + ', k' : 'K') + 'urz vorweg: ' + String(fz.satz).replace(/^./, function (c) { return b.name ? c.toLowerCase() : c; }));
  const st = (b.staerken || [])[0];
  if (st && st.titel) s.push('Stark: ' + st.titel + (st.text ? ' – ' + String(st.text).replace(/\.?$/, '.') : '.'));
  const tipp = b.tun && b.tun.training && b.tun.training[0];
  if (tipp && (b.baustellen || []).length) s.push('Dein nächster Hebel: ' + String(tipp).replace(/\.?$/, '.'));
  const t = s.join(' ');
  return t.length > 600 ? s.slice(0, 2).join(' ') : t;
}
function linkText(url, health, b) {
  const vorweg = einordnung(b);
  return (vorweg ? vorweg + '\n\nAlles im Detail – Werte, Verlauf, Tipps – steht in deinem persönlichen Fit-Inn-Bericht: ' : 'Hier ist dein persönlicher Fit-Inn-Bericht: ') + url + '\n\n'
    + 'Der Link gilt 7 Tage – du kannst deinen Bericht so oft öffnen, wie du magst. Zur Sicherheit fragt er jedes Mal dein Geburtsdatum ab.'
    + (health ? '' : '\n\nDeine Körperwerte habe ich weggelassen, weil du dafür noch nicht zugestimmt hast. Schreib „Bericht mit Körperwerten“, dann frage ich dich kurz.')
    + '\n\nWenn du Fragen zu einem Punkt hast, schreib mir einfach. 💪';
}

// ── Erkennen ──
const WORT_RE = /(\w*ergebnis\w*|\w*bericht\w*|berricht|berciht|berihct|bereicht|auswertung|zusammenfassung|[üu]bersicht|[üu]berblick|status\s*report|\breport\b)/i;
const KONTEXT_RE = /\b(mein\w*|mir|mich|ich|schick\w*|zeig\w*|send\w*|bekomm\w*|krieg\w*|h[äa]tte|gibt\s+es|kann\s+ich|machst\s+du|erstell\w*)\b/i;
const STEHE_RE = /\b(wie|wo)\s+steh\w*\s+ich\b|\bwie\s+sieht\s+(es|mein\w*)\s+(bei\s+mir|aus)\b.{0,30}\b(gesamt|insgesamt|allgemein|alles)\b/i;
// Nicht hierher: medizinische Berichte, Vertrag/Geld, Termine, Shop, Kurse.
const NICHT_RE = /(arzt|[äa]rztlich|unfall|befund|attest|kranken|klinik|reha|vertrag|k[üu]ndig|beitrag|rechnung|zahlung|lastschrift|buchung|bestellung|termin|kurs|[öo]ffnungszeit|check-?in-?liste|teilnahme|anwesenheit|mitgliedsbescheinigung|krankenkasse|gewinnspiel|verlosung|blut|labor)/i;
const BERICHT_WERTE_RE = /(werte|fortschritt|training|entwicklung|k[öo]rper|fitness|stand|erfolg)/i;

/** Wunsch nach dem persönlichen Bericht? */
function detect(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 300 || NICHT_RE.test(t)) return false;
  if (STEHE_RE.test(t)) return true;
  const m = WORT_RE.exec(t);
  if (!m) return false;
  const wort = m[1].toLowerCase();
  // „Übersicht“/„Überblick“/„Zusammenfassung“ nur mit Bezug zu Werten/Training (sonst z. B. Kursübersicht)
  if (!/bericht|berricht|berciht|berihct|bereicht|auswertung|report|ergebnis/.test(wort) && !BERICHT_WERTE_RE.test(t)) return false;
  return KONTEXT_RE.test(t) || t.split(/\s+/).length <= 4;
}

// ── Hilfen ──
function num(s) { const m = /-?\d+(?:[.,]\d+)?/.exec(String(s == null ? '' : s)); return m ? parseFloat(m[0].replace(',', '.')) : null; }
function de(n, nachkomma) {
  if (n == null || !isFinite(n)) return '';
  const d = nachkomma != null ? nachkomma : (Number.isInteger(n) ? 0 : 1);
  return n.toFixed(d).replace('.', ',');
}
function isoAusDe(s) { const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(s || '')); return m ? (m[3] + '-' + m[2] + '-' + m[1]) : null; }
function kurzDatum(s) { const m = /^(\d{2})\.(\d{2})\.(\d{2})(\d{2})$/.exec(String(s || '')); return m ? (m[1] + '.' + m[2] + '.' + m[4]) : String(s || ''); }
function berlinYmd(d) { try { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d); } catch (e) { return d.toISOString().slice(0, 10); } }
function deDatum(ymd) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || '')); return m ? (m[3] + '.' + m[2] + '.' + m[1]) : ''; }
function monateAlt(ymd, heute) { if (!ymd || !heute) return null; return Math.max(0, Math.round((Date.parse(heute + 'T12:00:00Z') - Date.parse(ymd + 'T12:00:00Z')) / (30.44 * 86400000))); }
function monatsName(ymd) { const n = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']; const m = /^(\d{4})-(\d{2})/.exec(String(ymd || '')); return m ? n[parseInt(m[2], 10) - 1] : ''; }
function gross(s) { s = String(s || ''); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
function ok(x) { return x && typeof x === 'object' && x.ok !== false ? x : null; }
function bereich(s) { const m = /(-?\d+(?:[.,]\d+)?)\s*[–-]\s*(-?\d+(?:[.,]\d+)?)/.exec(String(s || '')); return m ? [parseFloat(m[1].replace(',', '.')), parseFloat(m[2].replace(',', '.'))] : null; }

// ── Körperwerte ──
const KERN = [
  { key: 'gewicht', name: 'Gewicht', einheit: 'kg', re: /^gewicht$/i, besser: null },
  { key: 'kfa', name: 'Körperfett', einheit: '%', re: /^(%\s*fettmasse|k[öo]rperfett(anteil)?|fettanteil)$/i, besser: 'runter' },
  { key: 'muskel', name: 'Muskelmasse', einheit: 'kg', re: /^(skelettmuskelmasse(\s*\(smm\))?|muskelmasse)$/i, besser: 'hoch' },
  { key: 'visz', name: 'Bauchfett (Stufe)', einheit: '', re: /viszeral/i, besser: 'runter' },
];
const AMPEL = { gut: 'Im grünen Bereich', weg: 'Auf dem Weg', baustelle: 'Baustelle' };

function alleWerte(k) {
  const out = [];
  if (k && Array.isArray(k.kategorien)) k.kategorien.forEach(function (g) { (g.werte || []).forEach(function (v) { out.push(Object.assign({ kategorie: g.kategorie || g.name || '' }, v)); }); });
  return out;
}
function reiheAus(v) {
  const r = [];
  (Array.isArray(v.verlauf) ? v.verlauf : []).forEach(function (p) { const n = num(p.wert); if (n != null && isoAusDe(p.datum)) r.push({ datum: p.datum, wert: n }); });
  const jetzt = num(v.wert);
  if (jetzt != null && isoAusDe(v.datum) && !r.some(function (p) { return p.datum === v.datum; })) r.push({ datum: v.datum, wert: jetzt });
  r.sort(function (a, b) { return isoAusDe(a.datum).localeCompare(isoAusDe(b.datum)); });
  return r.slice(-6);
}
/** Ein Körperwert → Zeile mit Einordnung in Worten (keine Diagnose, nur Richtbereich des Messgeräts). */
function wertZeile(def, v, heute) {
  const jetzt = num(v.wert);
  const reihe = reiheAus(v);
  const rb = bereich(v.idealbereich);
  const vorher = v.vorher && num(v.vorher.wert) != null ? { wert: num(v.vorher.wert), datum: v.vorher.datum } : (reihe.length >= 2 ? reihe[reihe.length - 2] : null);
  const diff = vorher && jetzt != null ? Math.round((jetzt - vorher.wert) * 10) / 10 : null;
  const besser = diff == null || diff === 0 || !def.besser ? null : ((def.besser === 'runter') === (diff < 0));
  let ampel = null; const saetze = [];
  const rbText = rb ? (de(rb[0]) + '–' + de(rb[1]) + (def.einheit === '%' ? ' %' : (def.einheit ? ' ' + def.einheit : ''))) : null;
  if (rb && jetzt != null) {
    if (jetzt >= rb[0] && jetzt <= rb[1]) { ampel = 'gut'; saetze.push('Liegt im Richtbereich des Messgeräts (' + rbText + ').'); }
    else {
      ampel = besser === true ? 'weg' : 'baustelle';
      saetze.push((jetzt > rb[1] ? 'Etwas über' : 'Etwas unter') + ' dem Richtbereich des Messgeräts (' + rbText + ').');
    }
  } else if (besser === true) ampel = def.key === 'muskel' ? 'gut' : 'weg';
  if (diff != null && vorher) {
    saetze.push(diff === 0 ? 'Gleich wie bei der Messung davor (' + kurzDatum(vorher.datum) + ').'
      : 'Seit der Messung davor (' + kurzDatum(vorher.datum) + ') ' + (diff > 0 ? '+' : '−') + de(Math.abs(diff)) + (def.einheit === '%' ? ' %-Punkte' : (def.einheit ? ' ' + def.einheit : '')) + (besser === true ? ' – gut so.' : '.'));
  }
  const alter = v.alterMonate != null ? v.alterMonate : monateAlt(isoAusDe(v.datum), heute);
  if (alter != null && alter >= 6) saetze.push('Die Messung ist ' + alter + ' Monate alt – eine neue zeigt, wo du heute stehst.');
  return { key: def.key, name: def.name, einheit: def.einheit, jetzt: String(v.wert || ''), wert: jetzt, datum: v.datum || '', alterMonate: alter, ampel: ampel, richt: rbText, reihe: reihe, diff: diff, besser: besser, einordnung: saetze.join(' ') };
}
function koerperwerte(k, heute) {
  const alle = alleWerte(k);
  const out = [];
  KERN.forEach(function (def) { const v = alle.find(function (x) { return def.re.test(String(x.name || '').trim()); }); if (v && num(v.wert) != null) out.push(wertZeile(def, v, heute)); });
  return out;
}

// ── Kraft & Ausdauer ──
const GERAET = [[/leg\s*press/i, 'Beinpresse'], [/chest\s*press/i, 'Brustpresse'], [/low\s*row/i, 'Rudern'], [/vertical\s*tr/i, 'Latzug'], [/lower\s*back/i, 'Rückenstrecker'],
  [/leg\s*ext/i, 'Beinstrecker'], [/leg\s*curl/i, 'Beinbeuger'], [/shoulder\s*p/i, 'Schulterpresse'], [/pectoral/i, 'Butterfly'], [/abdom/i, 'Bauch'], [/abductor/i, 'Abduktoren'],
  [/adductor/i, 'Adduktoren'], [/reverse\s*fly/i, 'Reverse Fly'], [/arm\s*ext/i, 'Trizeps'], [/arm\s*curl/i, 'Bizeps'], [/squat/i, 'Kniebeuge']];
function geraetName(s) { const t = String(s || ''); for (let i = 0; i < GERAET.length; i++) if (GERAET[i][0].test(t)) return GERAET[i][1]; return t.replace(/^1RM\s+/i, '').replace(/\s*Biostrength/i, '').trim(); }
function kraftAus(koerper, tests) {
  const k = [];
  alleWerte(koerper).filter(function (v) { return /^1RM\s/i.test(String(v.name || '')); }).forEach(function (v) {
    const r = reiheAus(v); if (!r.length) return;
    const a = r[0], b = r[r.length - 1];
    k.push({ name: geraetName(v.name), von: r.length > 1 ? { wert: a.wert, datum: a.datum } : null, bis: { wert: b.wert, datum: b.datum }, einheit: 'kg',
      prozent: r.length > 1 && a.wert > 0 ? Math.round((b.wert / a.wert - 1) * 100) : null });
  });
  if (!k.length && tests && Array.isArray(tests.ergebnisse)) {   // ohne Körperwerte-Freigabe: Biostrength-Tests (je Gerät der neueste)
    const je = {};
    tests.ergebnisse.forEach(function (e) { if (!/biostrength/i.test(String(e.test || '') + ' ' + String(e.geraet || ''))) return; const n = geraetName(e.geraet || e.test); const d = isoAusDe(e.datum) || ''; if (!je[n] || d > (isoAusDe(je[n].datum) || '')) je[n] = e; });
    Object.keys(je).forEach(function (n) { const e = je[n]; const w = num(e.ergebnis); if (w != null) k.push({ name: n, von: null, bis: { wert: w, datum: e.datum }, einheit: 'kg', prozent: null, bewertung: e.bewertung || null }); });
  }
  k.sort(function (x, y) { return (isoAusDe(y.bis.datum) || '').localeCompare(isoAusDe(x.bis.datum) || '') || (y.bis.wert - x.bis.wert); });
  return k.slice(0, 6);
}
function ausdauerAus(tests) {
  if (!tests || !Array.isArray(tests.ergebnisse)) return [];
  return tests.ergebnisse.filter(function (e) { return !/biostrength/i.test(String(e.test || '') + ' ' + String(e.geraet || '')); }).slice(0, 2)
    .map(function (e) { return { name: e.test === 'Fitnesstest' ? 'Ausdauertest' : String(e.test || 'Test'), geraet: e.geraet || null, ergebnis: String(e.ergebnis || ''), datum: e.datum || '', bewertung: e.bewertung || null, alterMonate: e.alterMonate != null ? e.alterMonate : null }; });
}

// ── Trainingskalender (14 Wochen, Mo–So, Berliner Zeit) ──
function kalender(checkins, heute) {
  const tage = new Set();
  (Array.isArray(checkins) ? checkins : []).forEach(function (c) { const t = c && (c.in || c.checkinDateTime || c.date); if (!t) return; const d = new Date(t); if (!isNaN(d)) tage.add(berlinYmd(d)); });
  const h = new Date(heute + 'T12:00:00Z');
  const wt = (h.getUTCDay() + 6) % 7;   // 0 = Montag
  const start = new Date(h.getTime() - (wt + 13 * 7) * 86400000);
  const wochen = []; let anzahl = 0;
  for (let w = 0; w < 14; w++) {
    const woche = [];
    for (let d = 0; d < 7; d++) { const ymd = new Date(start.getTime() + (w * 7 + d) * 86400000).toISOString().slice(0, 10); const x = ymd <= heute && tage.has(ymd) ? 1 : 0; anzahl += x; woche.push(x); }
    wochen.push(woche);
  }
  return { wochen: wochen, besuche: anzahl, schnitt: Math.round(anzahl / 14 * 10) / 10, von: monatsName(start.toISOString()), bis: monatsName(heute), startDatum: deDatum(start.toISOString()) };
}

// ── Über dich (Kennenlernen) ──
const WOERTER = { diet: { alles: 'Mischkost', vegetarisch: 'vegetarisch', vegan: 'vegan' }, exp: { neu: 'Einsteiger', gelegentlich: 'trainiert gelegentlich', regelmaessig: 'trainiert regelmäßig', erfahren: 'erfahren' },
  stufe: { wenig: 'wenig', mittel: 'mittel', viel: 'viel', hoch: 'hoch', gut: 'gut', schlecht: 'eher schlecht', niedrig: 'niedrig' } };
function wort(gruppe, v) { const s = String(v || '').trim(); return (WOERTER[gruppe] && WOERTER[gruppe][s.toLowerCase()]) || s; }
function anamnese(pr, health) {
  if (!pr || typeof pr !== 'object') return [];
  const a = [];
  if (pr.goal || pr.planZiel) a.push({ frage: 'Dein Ziel', antwort: String(pr.goal || pr.planZiel) + (health && pr.targetWeight ? ' · Wunschgewicht ' + de(num(pr.targetWeight)) + ' kg' : '') });
  if (pr.freq) a.push({ frage: 'So oft möchtest du trainieren', antwort: pr.freq + '× pro Woche' });
  if (pr.exp) a.push({ frage: 'Erfahrung', antwort: gross(wort('exp', pr.exp)) });
  if (pr.trainTime) a.push({ frage: 'Wann du trainierst', antwort: gross(String(pr.trainTime)) });
  const likes = Array.isArray(pr.likes) ? pr.likes.filter(Boolean) : []; const dis = Array.isArray(pr.dislikes) ? pr.dislikes.filter(Boolean) : [];
  if (likes.length || dis.length) a.push({ frage: 'Das magst du', antwort: (likes.length ? likes.join(', ') : '–') + (dis.length ? ' · nicht so: ' + dis.join(', ') : '') });
  if (pr.diet || (pr.allergies || []).length) a.push({ frage: 'Ernährung', antwort: gross(wort('diet', pr.diet || '')) + ((pr.allergies || []).length ? ' · verträgst du nicht: ' + pr.allergies.join(', ') : '') });
  const ls = pr.lifestyle || {};
  if (health && ls.consent) {
    const t = [];
    if (ls.sleep) t.push('Schlaf ' + wort('stufe', ls.sleep)); if (ls.stress) t.push('Stress ' + wort('stufe', ls.stress)); if (ls.sitting) t.push('Sitzen ' + wort('stufe', ls.sitting));
    if (t.length) a.push({ frage: 'Alltag', antwort: t.join(' · '), gesundheit: true });
  }
  const hl = pr.health || {};
  if (health && hl.consent) {
    const items = (Array.isArray(hl.items) ? hl.items : []).map(function (x) { return typeof x === 'string' ? x : (x && (x.label || x.name || x.bereich)) || ''; }).filter(Boolean);
    a.push({ frage: 'Beschwerden', antwort: items.length ? items.join(', ') : 'keine angegeben', gesundheit: true });
  }
  return a;
}

// ── Erfolge, Baustellen, Tipps, Angebote (fest, nachvollziehbar) ──
function plusMinus(x) {
  const plus = [], minus = [];
  const tr = x.training || {}; const ve = x.verlauf || {};
  if ((tr.wochenInFolge || 0) >= 3) plus.push({ titel: 'Du bleibst dran', text: tr.wochenInFolge + ' Wochen in Folge im Studio – Regelmäßigkeit ist der wichtigste Wert von allen.' });
  else if ((ve.laengsteSerieWochen || 0) >= 4) plus.push({ titel: 'Du hattest schon eine starke Serie', text: 'Deine längste Serie waren ' + ve.laengsteSerieWochen + ' Wochen am Stück – daran kannst du anknüpfen.' });
  if (tr.einordnung === 'passt zum Plan') plus.push({ titel: 'Training passt zum Plan', text: 'Zuletzt ' + de(tr.istProWoche) + '× pro Woche – genau das, was dein Plan vorsieht.' });
  if ((ve.trainingstageGesamt || 0) >= 12) plus.push({ titel: ve.trainingstageGesamt + ' Trainingstage in 6 Monaten', text: 'Jeder Besuch zählt – du hast eine gute Grundlage geschaffen.' });
  (x.werte || []).forEach(function (w) { if (w.besser === true && (w.alterMonate == null || w.alterMonate < 12)) plus.push({ titel: w.name + ' entwickelt sich gut', text: ((w.einordnung.split('. ').filter(function (s) { return /seit der messung/i.test(s); })[0] || ('Aktuell ' + w.jetzt)).replace(/\.?$/, '.')) }); });
  (x.kraft || []).forEach(function (k) { if (k.prozent != null && k.prozent >= 5 && plus.length < 4) plus.push({ titel: k.name + ' stärker', text: '+' + k.prozent + ' % seit ' + kurzDatum(k.von.datum) + ' (' + de(k.von.wert) + ' → ' + de(k.bis.wert) + ' kg).' }); });
  if (x.plan && x.plan.vorhanden && !x.plan.abgelaufen && x.plan.gueltigBis) plus.push({ titel: 'Du hast einen aktuellen Plan', text: x.plan.name ? ('„' + x.plan.name + '“ gilt bis ' + x.plan.gueltigBis + '.') : ('Gültig bis ' + x.plan.gueltigBis + '.') });
  if (!plus.length) plus.push({ titel: 'Du bist dabei', text: 'Der wichtigste Schritt ist gemacht: Du trainierst bei uns. Ab jetzt zählt jeder Besuch.' });

  if (tr.einordnung && tr.einordnung !== 'passt zum Plan' && tr.sollProWoche) minus.push({ titel: 'Training ' + tr.einordnung.replace('unter dem Plan', 'unter Plan'), text: 'Zuletzt ' + de(tr.istProWoche) + '× pro Woche, vorgesehen sind ' + tr.sollProWoche + '×. Feste Tage im Kalender helfen am meisten.' });
  else if (tr.trend === 'weniger als davor') minus.push({ titel: 'Zuletzt etwas weniger Training', text: 'In den letzten 4 Wochen ' + (ve.letzte4Wochen || 0) + ' Trainingstage, davor ' + (ve.vorherige4Wochen || 0) + '.' });
  (x.werte || []).forEach(function (w) { if (w.ampel === 'baustelle' && minus.length < 3) minus.push({ titel: w.name + ' noch nicht im Richtbereich', text: 'Aktuell ' + w.jetzt + ' (Richtbereich des Messgeräts ' + w.richt + '). Das ist kein Befund, sondern dein nächstes Ziel.' }); });
  const alt = (x.werte || []).filter(function (w) { return w.alterMonate != null && w.alterMonate >= 6; });
  if (alt.length && minus.length < 3) minus.push({ titel: 'Deine Körperwerte sind nicht mehr frisch', text: 'Einige Werte sind ' + Math.min.apply(null, alt.map(function (w) { return w.alterMonate; })) + ' Monate und älter – eine neue Messung zeigt, was sich seitdem getan hat.' });
  if (x.testsAlterMonate != null && x.testsAlterMonate >= 12 && minus.length < 3) minus.push({ titel: 'Letzter Kraft-/Ausdauertest ist ' + x.testsAlterMonate + ' Monate her', text: 'Ein neuer Test zeigt dir schwarz auf weiß, wie viel stärker du geworden bist.' });
  if (x.plan && (x.plan.vorhanden === false || x.plan.abgelaufen) && minus.length < 3) minus.push({ titel: x.plan.abgelaufen ? 'Dein Plan ist abgelaufen' : 'Noch kein Trainingsplan', text: 'Mit einem aktuellen Plan weißt du bei jedem Besuch genau, was dran ist.' });
  const ls = x.lifestyle || {};
  if (minus.length < 3 && ls.consent && (/hoch|viel/.test(String(ls.stress || '')) || /wenig|schlecht/.test(String(ls.sleep || '')))) minus.push({ titel: 'Erholung kommt zu kurz', text: 'Viel Stress oder wenig Schlaf bremsen Fortschritt – Erholung gehört zum Training dazu.' });
  return { staerken: plus.slice(0, 3), baustellen: minus.slice(0, 3) };
}

function tipps(x) {
  const t = { training: [], ernaehrung: [], erholung: [] };
  const tr = x.training || {}; const pr = x.profil || {}; const ziel = String((x.ziel && x.ziel.text) || '');
  if (tr.sollProWoche && tr.istProWoche != null && tr.istProWoche < tr.sollProWoche * 0.9) t.training.push('Trag dir ' + tr.sollProWoche + ' feste Trainingstage pro Woche in den Kalender – wie Termine, die man nicht absagt.');
  else if (tr.istProWoche) t.training.push('Bleib bei deinem Rhythmus – Regelmäßigkeit bringt mehr als einzelne harte Einheiten.');
  if (x.plan && x.plan.vorhanden && x.plan.gueltigBis) { const d = isoAusDe(x.plan.gueltigBis); const tageBis = d ? Math.round((Date.parse(d) - Date.parse(x.heute)) / 86400000) : null; if (tageBis != null && tageBis <= 21) t.training.push('Dein Plan läuft am ' + x.plan.gueltigBis + ' aus – frag rechtzeitig nach einem neuen (bei Lena oder im Studio).'); }
  if (x.plan && (x.plan.vorhanden === false || x.plan.abgelaufen)) t.training.push('Hol dir einen aktuellen Plan – Lena stellt dir einen zusammen und legt ihn direkt in deine Technogym-App.');
  if ((pr.dislikes || []).some(function (d) { return /voll/i.test(String(d)); })) t.training.push('Nutz ruhigere Zeiten: Wie voll es gerade ist, sagt dir Lena jederzeit.');
  if (/abnehm|fett|gewicht/i.test(ziel) && (pr.likes || []).some(function (l) { return /cardio|ausdauer/i.test(String(l)); })) t.training.push('15–20 Minuten Ausdauer am Ende der Einheit – z. B. Fahrrad, Crosstrainer oder Rudergerät.');
  if (x.testsAlterMonate != null && x.testsAlterMonate >= 12) t.training.push('Mach einen neuen Kraft- oder Ausdauertest mit einem Trainer – dann siehst du deinen Fortschritt.');
  if (!t.training.length) t.training.push('Plan dir feste Trainingstage – Regelmäßigkeit ist der größte Hebel.');

  const imp = String((x.ernaehrung && x.ernaehrung.impuls) || PORTFOLIO.ernaehrungImpulse.standard);
  imp.split(/,\s*/).slice(0, 3).forEach(function (s) { if (s.trim()) t.ernaehrung.push(gross(s.trim()) + '.'); });
  if (!(x.ernaehrung && x.ernaehrung.ernaehrungsmodulGebucht)) t.ernaehrung.push('Ernährungsplan in der Fit-Inn-App – für Mitglieder kostenlos.');

  const ls = x.lifestyle || {};
  if (ls.consent && /wenig|mittel|schlecht/.test(String(ls.sleep || ''))) t.erholung.push('7–8 Stunden Schlaf anpeilen – schon 30 Minuten früher ins Bett hilft.');
  if (ls.consent && /hoch/.test(String(ls.stress || ''))) t.erholung.push('Bewusste Pausen einplanen – das Training selbst ist ein guter Ausgleich zum Stress.');
  if (ls.consent && /viel/.test(String(ls.sitting || ''))) t.erholung.push('Bei viel Sitzen: jede Stunde kurz aufstehen und ein paar Schritte gehen.');
  if (!t.erholung.length) t.erholung.push('Gönn denselben Muskeln zwischen zwei Krafteinheiten mindestens einen Tag Pause.');
  t.erholung.push('Genug trinken – gerade an Trainingstagen.');
  return { training: t.training.slice(0, 3), ernaehrung: t.ernaehrung.slice(0, 3), erholung: t.erholung.slice(0, 3) };
}

function angebote(lagen, x) {
  const tags = {}; (lagen || []).forEach(function (l) { tags[l] = true; });
  if (x.werteAlt) tags.werte_alt = true;
  const out = []; const gruppen = {};
  PORTFOLIO.angebote.map(function (a, i) { return { a: a, s: (a.tags || []).filter(function (t) { return tags[t]; }).length, i: i }; })
    .filter(function (y) { return y.s > 0; }).sort(function (p, q) { return q.s - p.s || p.i - q.i; })
    .forEach(function (y) {
      const a = y.a;
      if (out.length >= 3 || gruppen[a.gruppe]) return;
      if (a.id === 'stoffwechsel_coaching' && !(tags.plateau || tags.begleitung)) return;
      if (a.id === 'shop' && !tags.eiweiss) return;
      if (a.id === 'ernaehrungsmodul' && x.ernaehrung && x.ernaehrung.ernaehrungsmodulGebucht) return;
      if (a.id === 'geraete') return;
      gruppen[a.gruppe] = true;
      out.push({ titel: a.name, text: a.kurz, preis: a.preis || 'im Studio', knopf: 'Lena fragen', link: WA_LENA + '?text=' + encodeURIComponent('Ich interessiere mich für: ' + a.name) });
    });
  if (out.length) out[0].haupt = true;
  return out;
}

function fazit(x) {
  const tr = x.training || {}; const plus = x.staerken || []; const minus = x.baustellen || [];
  let satz;
  if (tr.einordnung === 'passt zum Plan' || plus.length >= 3) satz = 'Du bist auf einem guten Weg.';
  else if (tr.einordnung && tr.einordnung !== 'passt zum Plan') satz = 'Gute Basis – jetzt zählt die Regelmäßigkeit.';
  else if (x.werteAlt) satz = 'Zeit für einen frischen Blick auf deine Werte.';
  else satz = 'Schön, dass du dabei bist – hier ist dein Stand.';
  const teile = [];
  if (plus[0]) teile.push(plus[0].titel + ': ' + plus[0].text);
  const tipp = x.tipps && x.tipps.training && x.tipps.training[0];
  if (minus[0] && tipp) teile.push('Als Nächstes: ' + tipp);
  const eck = [];
  if (x.verlauf && x.verlauf.trainingstageGesamt != null) eck.push({ wert: String(x.verlauf.trainingstageGesamt), was: 'Trainingstage in 6 Monaten' });
  if (tr.istProWoche != null) eck.push({ wert: de(tr.istProWoche) + '×', was: 'pro Woche (letzte 4 Wochen)' });
  const kfa = (x.werte || []).find(function (w) { return w.key === 'kfa'; });
  if (kfa) eck.push({ wert: kfa.jetzt, was: 'Körperfett (' + kurzDatum(kfa.datum) + ')' });
  else if (x.plan && x.plan.gueltigBis) eck.push({ wert: kurzDatum(x.plan.gueltigBis).slice(0, 6), was: 'Plan läuft bis' });
  else if (x.mitgliedSeit) eck.push({ wert: x.mitgliedSeit, was: 'Mitglied seit' });
  return { satz: satz, text: teile.join(' '), eckdaten: eck.slice(0, 3), quelle: 'fest' };
}

const HINWEIS = 'Dieser Bericht ist keine ärztliche Untersuchung und ersetzt weder ärztliche Beratung noch einen Trainer. Die Werte stammen von unseren Messgeräten und aus deinem Training – sie sind eine Orientierung, keine Diagnose. Bei Schmerzen oder Unsicherheit lass es bitte ärztlich abklären.';

/** Aus den gesammelten Daten den Bericht bauen (rein, testbar). */
function bauen(daten, o) {
  o = o || {};
  const d = daten || {};
  const heute = o.heute || berlinYmd(D.now());
  const health = o.health === true;
  const GZ = D.GZ();
  const bild = GZ.bewerten(Object.assign({}, d, { koerper: health ? d.koerper : null }), 'fortschritt', heute);
  const pr = d.profil && typeof d.profil === 'object' && d.profil.ok !== false ? d.profil : null;
  const ue = ok(d.ueberblick); const ve = ok(d.verlauf) ? d.verlauf.besuche || {} : {};
  const tests = ok(d.tests);
  const werte = health && ok(d.koerper) ? koerperwerte(d.koerper, heute) : [];
  const kraft = kraftAus(health ? ok(d.koerper) : null, tests);
  const x = {
    heute: heute, training: bild.training || {}, verlauf: ve, plan: bild.plan || {}, ziel: bild.ziel, profil: pr || {}, werte: werte, kraft: kraft,
    testsAlterMonate: tests && tests.alterMonate != null ? tests.alterMonate : null, ernaehrung: bild.ernaehrung,
    lifestyle: health && pr && pr.lifestyle ? pr.lifestyle : {}, mitgliedSeit: ue && ue.vertrag ? ue.vertrag.mitgliedSeit : null,
    werteAlt: werte.some(function (w) { return w.alterMonate != null && w.alterMonate >= 6; }) || !!(health && ok(d.koerper) && !werte.length),
  };
  const pm = plusMinus(x); x.staerken = pm.staerken; x.baustellen = pm.baustellen; x.tipps = tipps(x);
  const vorname = o.vorname || '';
  const kal = kalender(o.checkins || d.checkins, heute);
  return {
    v: 1, erstellt: D.now().toISOString(), stand: deDatum(heute), name: String(vorname || '').split(/\s+/)[0] || '', seit: x.mitgliedSeit || null, gesundheit: health,
    fazit: fazit(x),
    werte: werte.map(function (w) { return { key: w.key, name: w.name, einheit: w.einheit, jetzt: w.jetzt, datum: w.datum, alterMonate: w.alterMonate, ampel: w.ampel, ampelWort: w.ampel ? AMPEL[w.ampel] : null, richt: w.richt, reihe: w.reihe, einordnung: w.einordnung }; }),
    kraft: kraft, ausdauer: ausdauerAus(tests),
    training: { kalender: kal, letzte4Wochen: ve.letzte4Wochen != null ? ve.letzte4Wochen : null, istProWoche: x.training.istProWoche != null ? x.training.istProWoche : null, sollProWoche: x.training.sollProWoche || null, trend: ve.trend || null, letzterBesuch: ve.letzterBesuch || null, tage6Monate: ve.trainingstageGesamt != null ? ve.trainingstageGesamt : null },
    plan: x.plan && x.plan.vorhanden ? { name: x.plan.name || null, gueltigBis: x.plan.gueltigBis || null, proWoche: x.plan.einheitenProWoche || null, abgelaufen: !!x.plan.abgelaufen } : null,
    staerken: pm.staerken, baustellen: pm.baustellen, tun: x.tipps, angebote: angebote(bild.lagen, x), anamnese: anamnese(pr, health),
    fehlt: (bild.nichtAbrufbar || []).map(function (s) { return String(s).replace(/^(\w+).*/, '$1'); }),
    hinweis: HINWEIS, lena: WA_LENA + '?text=' + encodeURIComponent('Ich habe eine Frage zu meinem Fit-Inn-Bericht'),
  };
}

// ── Kurzfazit vom Modell (optional, geprüft) ──
const KI_VERBOTEN = /(diagnos|krank|adipos|fettleib|[üu]bergewicht|ungesund|gef[äa]hrlich|risiko|herz|diabet|blutdruck|garant|heil|versprech|medikament|therapie|muss\s+dringend|alarm)/i;
function kiPruefen(out, fakten) {
  if (!out || typeof out.satz !== 'string' || typeof out.text !== 'string') return false;
  const s = out.satz.trim(); const t = out.text.trim();
  if (!s || !t || s.length > 80 || t.length > 380 || KI_VERBOTEN.test(s + ' ' + t) || /https?:|www\.|@/.test(s + t)) return false;
  // jede Zahl im Text muss als GANZE Zahl in den Fakten vorkommen („5“ ist nicht in „1,5“ enthalten)
  const norm = function (z) { return String(z).replace('.', ','); };
  const erlaubt = new Set((String(JSON.stringify(fakten)).match(/\d+(?:[.,]\d+)?/g) || []).map(norm));
  return ((s + ' ' + t).match(/\d+(?:[.,]\d+)?/g) || []).every(function (z) { return erlaubt.has(norm(z)); });
}
async function kiFazit(b) {
  if (!kiOn()) return null;
  try {
    const AI = D.ai(); if (!AI.hasAI) return null;
    const fakten = { erfolge: b.staerken, baustellen: b.baustellen, eckdaten: b.fazit.eckdaten, trainingProWoche: b.training.istProWoche, planProWoche: b.training.sollProWoche, ziel: (b.anamnese.find(function (a) { return a.frage === 'Dein Ziel'; }) || {}).antwort || null };
    const sys = 'Du bist Lena, die Coachin von Fit-Inn Trier. Schreib das Kurzfazit für den persönlichen Bericht eines Mitglieds: '
      + 'JSON {"satz": "ein motivierender Satz, max. 60 Zeichen", "text": "2 kurze Sätze, max. 300 Zeichen"}. Per du, herzlich, ehrlich. '
      + 'Nutze NUR Zahlen aus den Fakten, keine Diagnosen, keine Krankheitswörter, keine Versprechen, keine Links, keine Angebote. Nur das JSON.';
    let timer = null;
    const r = await Promise.race([
      AI.messagesRaw({ system: sys, messages: [{ role: 'user', content: 'Fakten: ' + JSON.stringify(fakten) }], maxTokens: 300, temperature: 0.3 }),
      new Promise(function (res) { timer = setTimeout(function () { res({ ok: false }); }, 12000); }),
    ]).finally(function () { if (timer) clearTimeout(timer); });
    if (!r || !r.ok) return null;
    const txt = (r.content || []).filter(function (c) { return c && c.type === 'text'; }).map(function (c) { return c.text; }).join('').trim();
    const m = /\{[\s\S]*\}/.exec(txt); if (!m) return null;
    const out = JSON.parse(m[0]);
    return kiPruefen(out, fakten) ? { satz: out.satz.trim(), text: out.text.trim() } : null;
  } catch (e) { return null; }
}

// ── Erzeugen + Link ──
function mitZeit(p, ms) {
  let timer = null;
  return Promise.race([Promise.resolve(p).catch(function () { return null; }), new Promise(function (res) { timer = setTimeout(function () { res(null); }, ms); })]).finally(function () { if (timer) clearTimeout(timer); });
}
async function limitOk(memberId) {
  try {
    const S = D.store(); if (!S.hasStore) return true;
    const k = 'bericht:n:' + memberId + ':' + berlinYmd(D.now());
    const r = await S.redisPipeline([['INCR', k], ['EXPIRE', k, '172800']]);
    return (parseInt(Array.isArray(r) ? r[0] : r, 10) || 0) <= TAGES_MAX;
  } catch (e) { return true; }
}

/** Daten sammeln, Bericht bauen und verschlüsselt speichern. → { ok, bericht } */
async function erzeugen(memberId, o) {
  o = o || {};
  const GZ = D.GZ(); const M = D.M();
  const alt = process.env.WA_GANZHEITLICH_MS; process.env.WA_GANZHEITLICH_MS = String(zeitlimit());
  let daten, checkins, member;
  try {
    [daten, checkins, member] = await Promise.all([
      GZ.sammeln(memberId, o),
      mitZeit(M.checkinHistory(memberId, {}), zeitlimit()),
      mitZeit(M.getMember(memberId), 8000),
    ]);
  } finally { if (alt === undefined) delete process.env.WA_GANZHEITLICH_MS; else process.env.WA_GANZHEITLICH_MS = alt; }
  const b = bauen(daten, { health: o.health === true, checkins: checkins, vorname: member && member.firstName });
  const ki = await kiFazit(b); if (ki) { b.fazit.satz = ki.satz; b.fazit.text = ki.text; b.fazit.quelle = 'ki'; }
  const gespeichert = await D.speicher().speichern(memberId, b, o.ttlSec);
  return { ok: gespeichert, bericht: b };
}

/** Kompletter Ablauf für WhatsApp/Web. zwischen(text) schickt die Zwischenmeldung. → { text, fest?, ok? } */
async function anfordern(memberId, o, zwischen) {
  o = o || {};
  if (!on()) return null;
  const MD = D.MD();
  if (!MD.on() || memberId == null || !MD.identified(o)) return { ok: false, text: TEXT.nichtErkannt };
  const g = await MD.gate(memberId, Object.assign({}, o, { frage: o.frage || 'Schick mir meinen Bericht' }));
  if (g) { if (g.codeNoetig) { try { MD.vorladen(memberId); } catch (e) {} } return { ok: false, text: (g.fest && g.fest.text) || g.message || TEXT.nichtErkannt, code: !!g.codeNoetig }; }
  if (!(await limitOk(memberId))) return { ok: false, text: TEXT.limit };
  if (typeof zwischen === 'function') { try { await zwischen(TEXT.zwischen); } catch (e) {} }
  let r = null;
  try { r = await erzeugen(memberId, Object.assign({}, o, { mdOk: true })); } catch (e) { r = null; }
  try { await require('./opsStat').bump(r && r.ok ? 'wa_bericht_erzeugt' : 'wa_bericht_fehler'); } catch (e) {}
  try { await MD.protokoll(memberId, 'bericht', o.kanal || 'whatsapp', !!(r && r.ok)); } catch (e) {}
  if (!r || !r.ok) return { ok: false, text: TEXT.fehler };
  const link = await D.AL().create({ memberId: memberId, action: 'report', createdBy: 'Lena (Bericht)' });
  if (!link || !link.ok) return { ok: false, text: TEXT.fehler };
  return { ok: true, fest: true, url: link.url, text: linkText(link.url, o.health === true, r.bericht) };
}

// ── Werkzeug für Lena (Aktions-Agent / Web-Chat) ──
const TOOLS = [{
  name: 'mein_bericht',
  description: 'Erstellt den persönlichen Fit-Inn-Bericht des EIGENEN Mitglieds (Körperwerte mit Verlauf, Kraft, Trainingstage, Plan, Erfolge, Baustellen, Tipps, passende Angebote, Angaben aus dem Kennenlernen) und schickt einen persönlichen Link in den Mitgliederbereich (7 Tage gültig, Geburtsdatum-gesichert). Nur auf ausdrücklichen Wunsch („Schick mir meinen Bericht“, „Auswertung“, „wie stehe ich da“). Den Antworttext gibt das System selbst aus.',
  input_schema: { type: 'object', properties: {}, required: [] },
}];
function available(opts) { if (!on()) return false; try { const MD = D.MD(); return MD.on() && MD.identified(opts); } catch (e) { return false; } }
async function run(memberId, input, opts) {
  const r = await anfordern(memberId, opts || {}, null);
  if (!r) return { ok: false, error: 'not_enabled' };
  return r.ok ? { ok: true, antwortText: r.text } : { ok: false, message: r.text };
}
const SYS_LINE = '– Persönlicher Bericht: Möchte das Mitglied einen Bericht/Überblick/seine Ergebnisse über seinen Stand (Werte, Training, Erfolge, Tipps), rufe mein_bericht auf – der Link kommt vom System. Schreib den Bericht nie selbst als langen Text.';

module.exports = { on, kiOn, detect, bauen, erzeugen, anfordern, run, available, kiPruefen, koerperwerte, kraftAus, kalender, anamnese, angebote, TOOLS, TOOL_NAMES, SYS_LINE, TEXT, HINWEIS, D, _intern: { num, wertZeile, linkText, einordnung } };
