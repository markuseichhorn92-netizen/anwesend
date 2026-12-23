'use strict';

/**
 * A-0448: Lena kennt das Mitglied – Lese-Werkzeuge über Magicline, MyWellness und die Fit-Inn-App.
 * -----------------------------------------------------------------------------
 * Markus 18.12.2026: „Lena soll auch in den jeweiligen Datenbanken nachschauen können … was für ein
 * Plan, welche Übungen, wie sind seine Erfolge, Körperanalyse … also alles“.
 *
 * Fünf Werkzeuge, ALLE NUR LESEN (es wird nirgends etwas geschrieben):
 *   mitglied_ueberblick     Vertrag kurz, Besuche, nächster Termin, Trainingsplan kurz
 *   trainingsplan_details   aktueller Plan aus MyWellness + Übungen/Sätze/Wdh., wenn der Plan aus unserem Katalog stammt
 *   trainingsverlauf        Trainingstage je Monat (Magicline-Check-ins, auf Wunsch + Technogym-Geräte), Serien, Trend
 *   vertrag_details         Tarif, Beitrag, Laufzeit, Frist, Ruhezeiten, Zusatzmodule, Beitragskonto (offen ja/nein)
 *   koerperanalyse_verlauf  InBody-Messungen aus der Fit-Inn-App (Verlauf) – NUR mit Gesundheits-Einwilligung
 *
 * Datenschutz:
 *   - nur für das sicher erkannte Mitglied selbst (WhatsApp: eindeutig über die Nummer bzw. Bestätigungs-Link;
 *     Web/Portal über A-0446: angemeldete Chat-Sitzung). Die Mitglieds-ID kommt immer vom Server, nie vom Modell.
 *   - Körperwerte nur mit Einwilligung (lib/waHealth) – ohne sie kennt das Modell das Werkzeug nicht.
 *   - Zugriffs-Protokoll: wer (Mitglieds-ID), wann, welches Werkzeug, Kanal, ok – OHNE Werte (KV md:log:<Tag>, 180 Tage).
 *   - Ergebnisse werden nicht gespeichert (kein Gesprächszustand, kein Cache im KV; MyWellness-Tage nur im
 *     Prozessspeicher, 6 h, damit der Lese-Dienst nicht für jede Frage neu anmeldet).
 * Schalter: WA_MITGLIEDSDATEN=1 (aus = alter Stand, Werkzeuge unsichtbar).
 *
 * A-0450 (Markus 18.12.: „alle Werte, die im CRM des jeweiligen Kunden hinterlegt sind … und nicht auf die App
 * verweist“): vier weitere Lese-Werkzeuge über den MyWellness-Lese-Dienst (lib/mwWerte), Schalter zusätzlich
 * WA_MW_WERTE=1:
 *   messwerte              alle Körper-/Biometrie-Werte aus MyWellness (Körperzusammensetzung, Körpermessungen,
 *                          Herz-Kreislauf, Beweglichkeit, Balance, Geist/kognitiv, Regeneration …) – NUR mit Einwilligung
 *   fitnesstests           Kraft-/Ausdauer-/Funktionstests mit Ergebnis und Verlauf, offene Tests, Trainingsziel
 *   gesundheitsangaben     Anamnese aus MyWellness (PAR-Q, Medikamente, Beschwerden) – NUR mit Einwilligung, keine Diagnosen
 *   trainingsergebnisse    durchgeführte Trainingseinheiten (Minuten, kcal, MOVEs) und persönliche Rekorde
 * und trainingsplan_details liest dann den Plan direkt aus MyWellness (auch frei erstellte Trainer-Pläne, mit Gewichten).
 */

const TT = require('./trainingstage');   // A-0560

const TOOL_NAMES = ['mitglied_ueberblick', 'trainingsplan_details', 'trainingsverlauf', 'vertrag_details', 'koerperanalyse_verlauf',
  'messwerte', 'fitnesstests', 'gesundheitsangaben', 'trainingsergebnisse'];
const HEALTH_TOOLS = ['koerperanalyse_verlauf', 'messwerte', 'gesundheitsangaben'];
const MW_TOOLS = ['messwerte', 'fitnesstests', 'gesundheitsangaben', 'trainingsergebnisse'];   // A-0450, nur mit WA_MW_WERTE=1
const LOG_TTL = 180 * 86400;
const MW_CACHE_MS = 6 * 3600 * 1000;

function on() { return process.env.WA_MITGLIEDSDATEN === '1'; }

// Abhängigkeiten (für Tests austauschbar).
const D = {
  ML: function () { return require('./finn/magicline'); },
  mwPlan: function () { return require('./mwPlan'); },
  mwTage: function () { return require('./mwTrainingDays'); },
  inbody: function () { return require('./inbody'); },
  store: function () { return require('./store'); },
  now: function () { return new Date(); },
  mwWarteMs: 25000,   // A-0560: so lange wartet eine Chat-Antwort höchstens auf die MyWellness-Trainingstage
  kanal: function () { return require('./kanal'); },   // A-0446 (nach dem Merge in die Zentrale vorhanden)
  mwWerte: function () { return require('./mwWerte'); },   // A-0450
};
function mwOn() { try { return D.mwWerte().on(); } catch (e) { return false; } }

const TOOLS = [
  { name: 'mitglied_ueberblick', description: 'Überblick über das EIGENE Mitgliedskonto (nur lesen): Mitglied seit, Tarif, Beitrag, Vertragsende/Kündigung, Besuche (diesen Monat, 30/90 Tage, letzter Besuch, Schnitt pro Woche, Wochen in Folge), nächster gebuchter Termin, aktueller Trainingsplan (Name, gültig bis). Für „was weißt du über mich“, „wie läuft es bei mir“, Motivation mit echten Zahlen.', input_schema: { type: 'object', properties: {}, required: [] } },
  { name: 'trainingsplan_details', description: 'Der EIGENE aktuelle Trainingsplan aus der Technogym-App/MyWellness mit Übungen, Sätzen, Wiederholungen und Pausen (Übungen nur, wenn der Plan aus dem Fit-Inn-Katalog stammt – sonst sagt das Ergebnis, dass sie nur in der App stehen). Nur lesen.', input_schema: { type: 'object', properties: {}, required: [] } },
  { name: 'trainingsverlauf', description: 'EIGENER Trainingsverlauf/Erfolge (nur lesen): Trainingstage je Monat (Herkunft steht in quelle), Wochen in Folge mit Training, Vergleich letzte 4 Wochen mit den 4 davor. geraete=true nimmt zusätzlich die Trainingstage aus der Technogym-App/den Geräten dazu (dauert länger, nur wenn danach gefragt). Gewichte je Übung sind NICHT abrufbar.', input_schema: { type: 'object', properties: { monate: { type: 'integer', description: 'Zeitraum in Monaten (1–12, Standard 6)' }, geraete: { type: 'boolean' } }, required: [] } },
  { name: 'vertrag_details', description: 'EIGENER Vertrag ausführlich (nur lesen): Tarif, Beitrag im Vertragsrhythmus, Beginn, Laufzeit/Ende, Kündigungsfrist, nächstmögliche Kündigung, gekündigt zum, Ruhezeiten (laufend/vergangen), gebuchte Zusatzmodule, Beitragskonto (ausgeglichen oder offener Betrag).', input_schema: { type: 'object', properties: {}, required: [] } },
  { name: 'koerperanalyse_verlauf', description: 'EIGENE Körperanalyse-Messungen (InBody-Bögen, die früher über die Fit-Inn-App gespeichert wurden) als Verlauf: je Messung Datum, Gewicht, Körperfett %, Muskelmasse, dazu Veränderung seit der ersten und seit der letzten Messung. Nur auf Nachfrage oder wenn es direkt zum Gespräch passt; keine Diagnosen.', input_schema: { type: 'object', properties: {}, required: [] } },
  // A-0450 (Schalter WA_MW_WERTE)
  { name: 'messwerte', description: 'EIGENE Mess- und Körperwerte aus MyWellness/Technogym (nur lesen): Gewicht, Körperfett, Muskelmasse, Wasser, Grundumsatz, BMI, Größe, Umfänge sowie – falls gemessen – Herz-Kreislauf, Beweglichkeit, Balance, Geist/kognitiv, Regeneration; je Wert Datum, Bewertung/Idealbereich und Verlauf. bereich: alle (Standard) | koerper | herz | beweglichkeit | balance | kognitiv | regeneration | leistung. segmente=true nur, wenn nach Armen/Beinen/Rumpf einzeln gefragt wird. Keine Diagnosen.', input_schema: { type: 'object', properties: { bereich: { type: 'string', enum: ['alle', 'koerper', 'herz', 'beweglichkeit', 'balance', 'kognitiv', 'regeneration', 'leistung'] }, segmente: { type: 'boolean' } }, required: [] } },
  { name: 'fitnesstests', description: 'EIGENE Testergebnisse aus MyWellness/Technogym (nur lesen): Kraft-Tests (Maximalkraft je Muskelgruppe/Gerät, Biostrength), Ausdauer-/Cardio-Tests, weitere Funktionstests – mit Datum, Ergebnis, Bewertung und Verlauf; dazu noch offene (vom Trainer verordnete) Tests und das hinterlegte Trainingsziel.', input_schema: { type: 'object', properties: {}, required: [] } },
  { name: 'gesundheitsangaben', description: 'EIGENE Gesundheitsangaben, die beim Trainer in MyWellness hinterlegt sind (Anamnese: PAR-Q, Freigabe für Training, Medikamente, Muskel-, Gelenk-, Herz-Kreislauf- und sonstige Beschwerden; nur lesen). NUR wenn das Mitglied selbst danach fragt. Wörtlich wiedergeben, nichts deuten, keine Diagnose, keine Empfehlung zu Medikamenten.', input_schema: { type: 'object', properties: {}, required: [] } },
  { name: 'trainingsergebnisse', description: 'EIGENE Trainingseinheiten aus der Technogym-App/an den Geräten (nur lesen): je Einheit Datum, Name, Minuten, kcal, MOVEs, erledigte Übungen – und persönliche Rekorde (z. B. längste Cardio-Dauer, meiste MOVEs, weiteste Strecke).', input_schema: { type: 'object', properties: {}, required: [] } },
];

// Fragen nach EIGENEN Daten aus Magicline/MyWellness/App → an den Aktions-Agenten (nicht an den Concierge).
const DETECT_RE = new RegExp([
  'was\\s+wei(ß|ss)t\\s+du\\s+(alles\\s+)?(über|ueber|von)\\s+mi(r|ch)',
  '(mein|meine|meinen|meinem)\\s+(aktuelle[nr]?\\s+)?(trainings)?plan(s)?\\b.{0,40}(übung|uebung|sätze|saetze|wiederhol|drin|steht|aus)',
  'welche\\s+(übungen|uebungen)',
  '(übungen|uebungen)\\s+(in|auf|von|aus)\\s+(meinem|meinen|mein)',
  '(meine|meinen)\\s+(erfolge?|fortschritt(e)?|entwicklung|statistik|trainingsverlauf|verlauf|trainingshistorie|bilanz)',
  'wie\\s+(oft|häufig|haeufig|viel)\\s+(war|bin|habe|hab)\\s+ich',
  'wie\\s+(läuft|laeuft|lief|stehts?|steht\\s+es)\\s+(es\\s+)?(bei\\s+mir|mein\\s+training)',
  'seit\\s+wann\\s+bin\\s+ich',
  '(meine|meinen)\\s+(körper|koerper)\\s*(analyse|werte|daten)',
  '(meine|meinen)\\s+(inbody|messung(en)?|messwerte)',
  '(meine|meinen|meinem)\\s+(ruhezeit(en)?|zusatzmodul(e)?|beitragskonto|beiträge|beitraege)',
  'was\\s+steht\\s+(in|bei)\\s+(magicline|mywellness|der\\s+technogym)',
  // A-0450 · A-0462: auch gebeugte Formen („meinen Kraftwerten“, „meine Tests“) und Tippfehler („krafwerte“, „kraft werte“)
  '(meine|meinen|meinem|meiner|mein)\\s+(aktuellen?\\s+|letzten?\\s+|neuesten?\\s+)?(kraft|kra\\w{0,3}\\s?-?\\s?werte?n?|kraft\\s?-?\\s?tests?|maximalkraft\\w*|ausdauer(werte?n?|tests?)?|cardio(werte?n?|tests?)?|beweglichkeit\\w*|balance\\w*|kognitiv\\w*|testergebnis\\w*|tests?|werte?n?|messwerte?n?|messungen?|inbody|k[öo]rperwerte?n?|k[öo]rperdaten|biometri\\w*|gewicht\\w*|körperfett\\w*|koerperfett\\w*|muskelmasse|bmi|grundumsatz|rekorde?n?|bestleistung\\w*|trainingseinheit\\w*|einheiten|anamnese|gesundheitsangaben|gesundheitsdaten|fragebogen|ziel)\\b',
  // A-0462: „Schau bitte nochmal nach meinen Kraftwerten“, „guck mal in meine Werte“, „kannst du nochmal in meinem Plan nachsehen“
  '(schau|guck|sieh|seh|check|pr[üu]f|such|les)\\w*\\s+(bitte\\s+|doch\\s+|mal\\s+|noch\\s?mal\\s+|nochmals\\s+|erneut\\s+|wieder\\s+|kurz\\s+|eben\\s+|gerade\\s+)*(nach|in|bei)\\s+(meine[nmr]?|mein)\\b',
  '(noch\\s?mal|nochmals|erneut|wieder)\\s+(nach|in|bei)\\s+(meine[nmr]?|mein)\\s+\\w+\\s+(nach)?(schau|seh|guck|les|pr[üu]f)',
  'wie\\s+(viel|schwer)\\s+(wiege|wog)\\s+ich',
  'wie\\s+(stark|fit|beweglich)\\s+bin\\s+ich',
  '(welche|was\\s+für)\\s+(werte|messwerte|daten)\\s+(habt|hast|gibt|sind)',
].join('|'), 'i');
// „Zeig mir meinen Plan / welche Übungen hab ich“ = vorhandenen Plan ANSEHEN, kein Wunsch nach einem neuen Plan
// (Trockenlauf 18.12.: startete sonst die Frage „Wer soll deinen Trainingsplan erstellen?“).
const ZEIG_RE = /(zeig|was steht|welche\s+(übungen|uebungen)|wie sieht|was\s+(ist|hab\s+ich|habe\s+ich)\s+(in|für|fuer|auf)|steht\s+.{0,20}drin|erklär|erklaer)/i;
const PLAN_MEIN_RE = /(mein|meine|meinem|meinen)\s+(aktuelle[nr]?\s+|jetzige[nr]?\s+)?(trainings)?plan|(übungen|uebungen)\s+(in|auf|von|aus)\s+(meinem|meinen|mein)/i;
const NEU_RE = /(erstell|\bneue[nrs]?\b|mach|\bbau|schreib|brauch|\bwill\b|möcht|moecht|hätte|haette|ander|ersetz|wechsel)/i;
function zeigtPlan(text) { const t = String(text || ''); return t.length <= 300 && ZEIG_RE.test(t) && PLAN_MEIN_RE.test(t) && !NEU_RE.test(t); }
function detect(text) { const t = String(text || ''); return t.length <= 400 && DETECT_RE.test(t); }
// A-0462: kurze Folgebitte („nochmal bitte“, „versuch es nochmal“, „und jetzt?“) direkt nach einer Werte-Antwort bzw. einem
// Werte-Fehlschlag von Lena → wieder der Werte-Weg (am 18.12. landete „Schau bitte nochmal nach …“ beim Concierge).
const FOLGE_RE = /^(bitte\s+)?(noch\s?mal|nochmals|erneut|wieder|versuch\w*\s+(es\s+)?(bitte\s+)?(noch\s?mal|erneut)|und\s+jetzt|geht\s+(es|das)\s+jetzt|jetzt\s+(bitte|nochmal))(\s+bitte)?[\s?!.]*$/i;
const WERTE_THEMA_RE = /(werte?n?|kraft|messung|messwert|test|mywellness|körperanalyse|koerperanalyse|trainingsplan|einheiten|rekord|anamnese)/i;
function folgeWunsch(history, text) {
  const t = String(text || '').trim();
  if (!t || t.length > 60 || !FOLGE_RE.test(t)) return false;
  const h = Array.isArray(history) ? history : [];
  for (let i = h.length - 1; i >= 0 && i >= h.length - 4; i--) {
    const e = h[i]; if (!e || !e.text) continue;
    if (e.role === 'assistant' && WERTE_THEMA_RE.test(String(e.text))) return true;
    if (e.role === 'user' && detect(e.text)) return true;
  }
  return false;
}
// A-0462: Antwort verweist für eigene Werte/Plan auf die Technogym-/Fit-Inn-App (statt die Werte zu nennen) → Werte-Weg übernimmt.
const APP_RE = /(technogym|fit-?\s?inn|my-?wellness)[-\s]*app\b|\bin\s+der\s+app\b/i;
const APP_THEMA_RE = /(wert|test|plan|messung|analyse|ergebnis|kraft|ausdauer|gewicht|einheit|übung|uebung|rekord|anamnese)/i;
function appVerweis(text) { const t = String(text || ''); return APP_RE.test(t) && APP_THEMA_RE.test(t); }
// A-0462: Frage betrifft Werte aus MyWellness (Brücke kalt ~15 s) → Zwischenmeldung, wenn noch nichts gemerkt ist.
const MW_WUNSCH_RE = /(kraft|werte?n?\b|messwert|test|ausdauer|cardio|beweglich|balance|kognitiv|gewicht|körperfett|koerperfett|muskelmasse|bmi|grundumsatz|rekord|bestleistung|einheit|anamnese|gesundheits|fragebogen|übung|uebung|plan|stark|fit\b)/i;
const ZWISCHEN_TEXT = 'Moment, ich schaue in deinen Werten nach … ⏳';
async function zwischenmeldung(memberId, text) {
  if (!on() || !mwOn() || memberId == null || !MW_WUNSCH_RE.test(String(text || ''))) return null;
  try { const W = D.mwWerte(); if (typeof W.cached === 'function' && W.cached(memberId)) return null; } catch (e) {}
  return ZWISCHEN_TEXT;
}
// A-0462: Werte schon laden, während das Mitglied den E-Mail-Code eintippt (Brücke merkt sich das Ergebnis 30 Min).
function vorladen(memberId) {
  if (!on() || !mwOn() || memberId == null) return false;
  mwWerte(memberId).then(function (r) { try { require('./opsStat').bump('wa_md_vorgeladen_' + (r && r.ok ? 'ok' : 'fehl')); } catch (e) {} }).catch(function () {});
  return true;
}

// Systemtext-Zeile für den Aktions-Agenten (health = Gesundheits-Einwilligung liegt vor).
function sysLine(health) {
  return '– Mitgliedsdaten (nur lesen, NUR für dieses erkannte Mitglied): Überblick (mitglied_ueberblick), Trainingsplan mit Übungen (trainingsplan_details), Trainingsverlauf und Erfolge (trainingsverlauf), Vertrag, Beitrag, Ruhezeiten und Beitragskonto (vertrag_details)'
    + (health ? ', Körperanalyse-Verlauf (koerperanalyse_verlauf – nur auf Nachfrage oder wenn es direkt zum Gespräch passt, sachlich, ohne Diagnose; bei gesundheitlichen Fragen an Trainer:in oder Arzt verweisen)' : '')
    + '. Nutze diese Daten aktiv und persönlich, mit konkreten Zahlen aus den Werkzeugen (z. B. „Seit Oktober warst du 31-mal da – im November jede Woche mindestens zweimal 💪“). '
    + 'Nenne NUR Werte aus den Werkzeug-Ergebnissen, rechne nichts dazu und erfinde nichts. Fehlt etwas (z. B. Gewichte oder Steigerungen je Übung, Ergebnisse aus der Technogym-App), sag ehrlich, dass du das nicht einsehen kannst und wo es steht. '
    + 'Gib nie Daten anderer Personen heraus – fragt jemand nach jemand anderem, lehn freundlich ab. Bank- und Kontodaten (IBAN) nennst du nie.'
    + (mwOn() ? ' ' + mwSysLine(health) : '');
}
// A-0450: Messwerte/Tests/Plan aus MyWellness – Lena nennt sie selbst und verweist NIE auf die Fit-Inn-App.
function mwSysLine(health) {
  return 'Aus MyWellness/Technogym kannst du außerdem lesen: Testergebnisse für Kraft, Ausdauer und Funktion samt offener Tests und Trainingsziel (fitnesstests), durchgeführte Trainingseinheiten und Rekorde (trainingsergebnisse)'
    + (health ? ', alle Mess- und Körperwerte inkl. Herz-Kreislauf, Beweglichkeit, Balance und Geist/kognitiv (messwerte) und die beim Trainer hinterlegten Gesundheitsangaben (gesundheitsangaben – nur wenn das Mitglied selbst danach fragt, wörtlich, ohne Deutung oder Diagnose)' : ' – Mess-, Körper- und Gesundheitswerte erst nach der Gesundheits-Einwilligung (fragt das Mitglied danach, kommt die kurze Rückfrage)')
    + '; der Trainingsplan (trainingsplan_details) enthält dann alle Übungen mit Sätzen, Wiederholungen, Gewichten und Pausen. '
    + 'Verweise für Messwerte, Körperanalyse, Testergebnisse oder den Trainingsplan NIE auf die Fit-Inn-App – dort gibt es sie nicht mehr. Nenne die Werte selbst, mit Datum. Höchstens als Zusatz: „Du siehst sie auch in der Technogym-App.“ '
    + 'Fragt das Mitglied nach seinen Werten (auch „schau nochmal nach“, „wie stark bin ich“, Kraft, Ausdauer, Tests, Gewicht, Plan): rufe IMMER zuerst das passende Werkzeug auf – antworte nie nur mit einem Verweis auf eine App oder das Team. '
    + 'Sind Werte alt (älter als ein Jahr), sag das dazu und biete eine neue Messung bzw. eine Werte-Besprechung an. Fehlt ein Wert, sag ehrlich, dass dazu in MyWellness nichts hinterlegt ist.';
}

// Sicher erkannt: Bestätigungs-Link (verified) ODER eindeutige Nummern-Zuordnung (planOk, A-0428) bzw. angemeldete Web-Sitzung.
function identified(opts) { return !!(opts && (opts.verified === true || opts.planOk === true || opts.angemeldet === true)); }
function available(name, opts) {
  if (!on() || TOOL_NAMES.indexOf(name) < 0) return false;
  if (MW_TOOLS.indexOf(name) >= 0 && !mwOn()) return false;
  if (!identified(opts)) return false;
  if (HEALTH_TOOLS.indexOf(name) >= 0 && !(opts && opts.health === true)) return false;
  return true;
}
function tools(opts) { return TOOLS.filter(function (t) { return available(t.name, opts); }); }

// ── Hilfen ──
function de(ymd) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || '')); return m ? (m[3] + '.' + m[2] + '.' + m[1]) : null; }
function berlinYmd(v) { try { return require('./attendance').berlinYmd(v); } catch (e) { return String(v || '').slice(0, 10) || null; } }
function addDays(ymd, n) { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
function monatName(ym) { return MONATE[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4); }
// Montag der Woche als Schlüssel.
function wocheVon(ymd) { const d = new Date(ymd + 'T12:00:00Z'); const wd = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wd); return d.toISOString().slice(0, 10); }
function euro(n) { return (Math.round(Number(n) * 100) / 100).toFixed(2).replace('.', ',') + ' €'; }

/** Trainingstage-Statistik aus einer Liste von Tagen 'YYYY-MM-DD' (reine Funktion). */
function verlaufAus(tage, heute, monate) {
  const set = {}; (Array.isArray(tage) ? tage : []).forEach(function (y) { if (/^\d{4}-\d{2}-\d{2}$/.test(String(y)) && y <= heute) set[y] = true; });
  const alle = Object.keys(set).sort();
  const von = addDays(heute, -Math.round(monate * 30.44));
  const imZeitraum = alle.filter(function (y) { return y >= von; });
  const jeMonat = {};
  imZeitraum.forEach(function (y) { const k = y.slice(0, 7); jeMonat[k] = (jeMonat[k] || 0) + 1; });
  // Monate ohne Besuch auch zeigen (ehrlich), vom ersten Monat des Zeitraums bis heute.
  const monatsListe = []; let k = von.slice(0, 7);
  for (let i = 0; i < 14 && k <= heute.slice(0, 7); i++) {
    monatsListe.push({ monat: monatName(k), trainingstage: jeMonat[k] || 0, laufend: k === heute.slice(0, 7) });
    const d = new Date(k + '-15T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); k = d.toISOString().slice(0, 7);
  }
  // Wochen in Folge mit mind. einem Training; die laufende Woche ohne Training bricht die Serie noch nicht.
  const wochen = {}; alle.forEach(function (y) { wochen[wocheVon(y)] = true; });
  let serie = 0; let w = wocheVon(heute);
  if (!wochen[w]) w = addDays(w, -7);
  while (wochen[w] && serie < 520) { serie++; w = addDays(w, -7); }
  let laengste = 0, lauf = 0, prev = null;
  Object.keys(wochen).sort().forEach(function (x) { lauf = (prev && addDays(prev, 7) === x) ? lauf + 1 : 1; laengste = Math.max(laengste, lauf); prev = x; });
  const z = function (a, b) { return alle.filter(function (y) { return y > a && y <= b; }).length; };
  const letzte4 = z(addDays(heute, -28), heute), davor4 = z(addDays(heute, -56), addDays(heute, -28));
  const wochenImZeitraum = Math.max(1, Math.round(monate * 30.44 / 7));
  return {
    zeitraum: de(von) + ' bis ' + de(heute),
    trainingstageGesamt: imZeitraum.length,
    schnittProWoche: Math.round(imZeitraum.length / wochenImZeitraum * 10) / 10,
    jeMonat: monatsListe,
    wochenInFolgeAktuell: serie,
    laengsteSerieWochen: laengste,
    letzte4Wochen: letzte4, vorherige4Wochen: davor4,
    trend: letzte4 > davor4 ? 'mehr als davor' : (letzte4 < davor4 ? 'weniger als davor' : 'gleich viel wie davor'),
    letzterBesuch: de(alle[alle.length - 1] || null),
    ersterBesuchImZeitraum: de(imZeitraum[0] || null),
  };
}

// Studio-Besuche nur über die Magicline-Werkzeugschicht (CLAUDE.md: Agenten nie direkt an Magicline); ~2 Jahre zurück.
async function checkinTage(memberId) {
  const r = await D.ML().checkins.recent(memberId, { windows: 2 });
  if (!(r && r.ok && Array.isArray(r.data))) return null;
  return r.data.map(function (c) { return berlinYmd(c && (c.in || c.checkinTime || c.start)); }).filter(Boolean);
}
// Person für den MyWellness-Lese-Dienst (Name, Geburtsdatum, E-Mail, Magicline-ID) – ebenfalls über die Werkzeugschicht.
async function person(memberId) {
  const r = await D.ML().customer.get(memberId).catch(function () { return null; });
  return r && r.ok && r.data ? Object.assign({ id: memberId }, r.data) : null;
}

// MyWellness-Trainingstage (Geräte/App) über den bestehenden Lese-Dienst – im Prozess 6 h gemerkt.
const mwCache = new Map();
async function mwTage(memberId, monate) {
  const T = D.mwTage();
  if (!T.configured()) return { ok: false, error: 'not_configured' };
  const key = String(memberId) + ':' + monate;
  const c = mwCache.get(key);
  if (c && Date.now() - c.t < MW_CACHE_MS) return c.r;
  const m = await person(memberId);
  if (!m) return { ok: false, error: 'no_member' };
  const heute = berlinYmd(D.now().toISOString());
  const r = await T.fetchTrainingDays(m, addDays(heute, -Math.round(monate * 30.44)), heute);
  if (r && r.ok) mwCache.set(key, { t: Date.now(), r: r });
  return r;
}

// A-0560 (Schalter TRAININGSTAGE_ABGLEICH): Check-ins + MyWellness-Tage der letzten 12 Monate, ein Tag zählt einmal – dieselbe Regel wie im
// Jahresrückblick. Antwortet MyWellness nicht rechtzeitig, zählen vorerst die Check-ins (unvollstaendig); das Ergebnis wird im Hintergrund gemerkt.
// → { tage, quelle, unvollstaendig } | null (keine Quelle erreichbar)
async function tageGemeinsam(memberId) {
  let timer = null;
  const frist = new Promise(function (res) { timer = setTimeout(function () { res(null); }, D.mwWarteMs); });
  const [ci, mw] = await Promise.all([
    checkinTage(memberId).catch(function () { return null; }),
    Promise.race([mwTage(memberId, 12).catch(function () { return null; }), frist]).finally(function () { clearTimeout(timer); }),
  ]);
  const mwDa = !!(mw && mw.ok && mw.found);
  if (!Array.isArray(ci) && !mwDa) return null;
  const quellen = []; if (Array.isArray(ci)) quellen.push('Magicline-Check-ins'); if (mwDa) quellen.push('MyWellness-Trainingstage');
  return { tage: TT.vergleiche(ci, mwDa ? mw.dates : []).tage, quelle: quellen.join(' + ') + ' (ein Tag zählt einmal)', unvollstaendig: !Array.isArray(ci) || (!mwDa && !(mw && (mw.ok || mw.error === 'not_configured'))) };
}

function zeit(iso) { try { return new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }).format(new Date(iso)) + ' Uhr'; } catch (e) { return null; } }
// Restlaufzeit fertig gerechnet (das Modell soll nicht selbst rechnen – Trockenlauf: „noch gut 1,5 Jahre“ statt ~23 Monate).
function restlaufzeit(c, heute) {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String((c && c.endDate) || ''));
  const end = (c && /^\d{4}-\d{2}-\d{2}$/.test(String(c.endDateISO || ''))) ? c.endDateISO : (m ? (m[3] + '-' + m[2] + '-' + m[1]) : null);
  if (!end || end < heute) return null;
  const tage = Math.round((Date.parse(end + 'T12:00:00Z') - Date.parse(heute + 'T12:00:00Z')) / 86400000);
  if (tage < 45) return 'noch ' + tage + ' Tage';
  const mon = Math.floor(tage / 30.44);
  return mon < 24 ? ('noch ' + mon + ' Monate') : ('noch ' + Math.floor(mon / 12) + ' Jahre und ' + (mon % 12) + ' Monate');
}
function beitragText(c) {
  const f = c && c.fee;
  if (f && f.free) return '0,00 € (beitragsfrei)';
  if (f && f.amount != null) return euro(f.amount) + (f.label ? ' ' + f.label : '');
  return null;
}

// ── Werkzeuge ──
async function planKurz(memberId) {
  const m = await person(memberId);
  if (!m) return null;
  const r = await D.mwPlan().planFor(m);
  // A-0545: wartet ein Plan auf das Mitglied (kein App-Konto/Gewicht), steht der ehrliche Grund dabei
  let w = null; if (!(r && r.ok && r.found && r.plan)) { try { w = await require('./planAppKonto').hinweis(memberId); } catch (e) {} }
  if (!(r && r.ok)) return w ? Object.assign({ vorhanden: false }, w) : null;
  if (!r.found || !r.plan) return w ? Object.assign({ vorhanden: false }, w) : { vorhanden: false };
  const p = r.plan; const heute = berlinYmd(D.now().toISOString());
  return { vorhanden: true, name: p.name, stufe: p.stufe || null, einheitenProWoche: p.proWoche, gueltigBis: de(p.gueltigBis), abgelaufen: !!(p.gueltigBis && p.gueltigBis < heute) };
}

const UNVOLLST = 'ein Teil der Trainingstage (eine Quelle hat nicht geantwortet – es können mehr sein)';
async function ueberblick(memberId) {
  const ML = D.ML(); let gem = null;
  const [cr, vr, ar, pr] = await Promise.all([
    ML.contract.get(memberId).catch(function () { return null; }),
    TT.on() ? tageGemeinsam(memberId).then(function (g) { gem = g; return g && g.tage; }).catch(function () { return null; }) : checkinTage(memberId).catch(function () { return null; }),
    ML.appointments.mine(memberId).catch(function () { return null; }),
    planKurz(memberId).catch(function () { return null; }),
  ]);
  const out = { ok: true, quelle: 'Magicline (Vertrag, Check-ins, Termine) + MyWellness (Trainingsplan)' };
  const fehlt = [];
  if (gem) { out.quelle = 'Magicline (Vertrag, Termine), Besuche: ' + gem.quelle + ', MyWellness (Trainingsplan)'; if (gem.unvollstaendig) fehlt.push(UNVOLLST); }
  if (cr && cr.ok && cr.data) {
    const c = cr.data;
    out.vertrag = { tarif: c.rateName || null, mitgliedSeit: c.startDate || null, beitrag: beitragText(c), laeuftBis: c.endDate || null, restlaufzeit: restlaufzeit(c, berlinYmd(D.now().toISOString())), gekuendigtZum: c.cancelled ? (c.cancellationDate || c.endDate || null) : null, aktiv: c.active !== false };
  } else fehlt.push('Vertrag');
  if (Array.isArray(vr)) {
    const heute = berlinYmd(D.now().toISOString());
    const v = verlaufAus(vr, heute, 3);
    const tage = Array.from(new Set(vr)).sort();
    out.besuche = { diesenMonat: tage.filter(function (y) { return y.slice(0, 7) === heute.slice(0, 7); }).length,
      letzte30Tage: tage.filter(function (y) { return y > addDays(heute, -30) && y <= heute; }).length,
      letzte90Tage: v.trainingstageGesamt, schnittProWoche90Tage: v.schnittProWoche, wochenInFolge: v.wochenInFolgeAktuell, letzterBesuch: v.letzterBesuch };
  } else fehlt.push('Besuche');
  if (ar && ar.ok && Array.isArray(ar.data)) {
    const n = ar.data.filter(function (a) { return a && a.start; }).sort(function (a, b) { return String(a.start).localeCompare(String(b.start)); });
    out.termine = { anzahlKommend: n.length, naechster: n[0] ? { titel: n[0].title, beginn: zeit(n[0].start) } : null };
  } else fehlt.push('Termine');
  if (pr) out.trainingsplan = pr; else fehlt.push('Trainingsplan');
  if (fehlt.length) out.nichtAbrufbar = fehlt;
  return out;
}

// Übungen nur aus unserem eigenen Katalog (lib/data/trainingsplaene.json „individuell“ mit Code → planRegeln).
function uebungenAusKatalog(name) {
  if (!name) return null;
  let TP; try { TP = require('./waTrainingsplan'); } catch (e) { return null; }
  const KAT = require('./data/trainingsplaene.json');
  const n = String(name).trim();
  const e = (KAT.individuell || []).find(function (x) { return x && x.code && String(x.name).trim() === n; });
  if (!e) return null;
  const p = TP.planPreview(e.code);
  if (!p) return null;
  return { ziel: p.ziel, niveau: p.niveau, minuten: p.minuten, tageProWoche: p.tage, art: p.art, schwerpunkt: p.fokus,
    einheiten: p.einheiten.map(function (x) { return { einheit: x.tag, dauerMin: x.minuten, cardio: x.cardio || null, uebungen: x.uebungen }; }) };
}

async function planDetails(memberId) {
  if (mwOn()) {   // A-0450: Plan direkt aus MyWellness (auch Trainer-Pläne, mit Gewichten)
    const w = await mwWerte(memberId).catch(function () { return null; });
    if (w && w.ok && w.found && w.werte && w.werte.plan) {
      const p = w.werte.plan; const heute = berlinYmd(D.now().toISOString());
      const out = { ok: true, quelle: 'MyWellness (Trainingsplan wie in der Technogym-App)', plan: { name: p.name, ziel: p.ziel, einheitenProWoche: p.einheitenProWoche, zugewiesen: de(p.zugewiesen), gueltigBis: de(p.gueltigBis), abgelaufen: !!(p.gueltigBis && p.gueltigBis < heute), erstelltVon: p.erstelltVon ? 'Trainer:in' : null, beschreibung: p.beschreibung }, einheiten: p.einheiten,
        hinweis: 'Je Übung stehen die Sätze als „Wiederholungen · Gewicht · Pause“ (bzw. Dauer/Tempo bei Cardio). Nenne Übungen und Gewichte genau so. Höchstens als Zusatz: „Du siehst den Plan auch in der Technogym-App unter Training.“' };
      if (out.plan.abgelaufen) out.hinweis += ' Der Plan ist abgelaufen: das nur zusammen mit dem Angebot nennen, sofort einen neuen zu erstellen.';
      return out;
    }
    if (w && w.ok && w.found && w.werte && !w.werte.plan) return { ok: true, plan: null, hinweis: 'In MyWellness ist gerade kein Trainingsplan hinterlegt. Biete an, einen zu erstellen (Lena erstellt Plan / Termin mit Trainer).' };
  }
  const k = await planKurz(memberId);
  if (!k) return { ok: false, message: 'Ich komme gerade nicht an deinen Trainingsplan. Er steht in der Technogym-App unter Training.' };
  if (!k.vorhanden) return { ok: true, plan: null, hinweis: 'In MyWellness ist gerade kein Trainingsplan hinterlegt. Biete an, einen zu erstellen (Lena erstellt Plan / Termin mit Trainer).' };
  const u = uebungenAusKatalog(k.name);
  const out = { ok: true, plan: k, quelle: 'MyWellness (Plan) + Fit-Inn-Plankatalog (Übungen)' };
  if (u) { out.aufbau = u; out.hinweis = 'Übungen, Sätze, Wiederholungen, Last (% vom Maximalgewicht) und Pausen stammen aus unserem Plan-Katalog. Gewichte in kg stellt das Gerät selbst ein – die kennst du nicht.'; }
  else { out.aufbau = null; out.hinweis = 'Die einzelnen Übungen dieses Plans kannst du nicht einsehen (er stammt nicht aus unserem Katalog mit hinterlegtem Aufbau). Sie stehen in der Technogym-App unter Training. Nichts erfinden.'; }
  if (k.abgelaufen) out.hinweis += ' Der Plan ist abgelaufen: das nur zusammen mit dem Angebot nennen, sofort einen neuen zu erstellen.';
  return out;
}

async function verlauf(memberId, input) {
  const monate = Math.max(1, Math.min(12, parseInt(input && input.monate, 10) || 6));
  const heute = berlinYmd(D.now().toISOString());
  const gem = TT.on() ? await tageGemeinsam(memberId) : null;
  const ci = TT.on() ? (gem && gem.tage) : await checkinTage(memberId).catch(function () { return null; });
  if (!Array.isArray(ci)) return { ok: false, message: 'Ich komme gerade nicht an deine Besuche.' };
  const out = { ok: true, quelle: gem ? gem.quelle : 'Magicline-Check-ins (Studio-Besuche)', besuche: verlaufAus(ci, heute, monate) };
  if (gem && gem.unvollstaendig) out.unvollstaendig = UNVOLLST;
  if (!gem && input && input.geraete === true) {
    const mw = await mwTage(memberId, monate).catch(function () { return null; });
    if (mw && mw.ok && mw.found) {
      out.mitTechnogym = verlaufAus(Array.from(new Set(ci.concat(mw.dates || []))), heute, monate);
      out.quelle += ' + Technogym-App/Geräte (MyWellness)';
    } else out.technogym = 'nicht abrufbar';
  }
  if (mwOn()) out.hinweis = 'Erfolge mit diesen Zahlen beschreiben (Trainingstage, Serien, Trend). Für Kraft-/Ausdauer-Tests fitnesstests, für Einheiten und Rekorde trainingsergebnisse, für Gewichte je Übung trainingsplan_details nutzen. Nie Gewichte erfinden.';
  else {
    out.nichtAbrufbar = ['Gewichte und Wiederholungen je Übung', 'Kraft-Steigerungen je Gerät'];
    out.hinweis = 'Erfolge nur mit diesen Zahlen beschreiben (Trainingstage, Serien, Trend). Gewichts-Steigerungen je Übung kannst du nicht sehen – die stehen in der Technogym-App. Nie Gewichte erfinden.';
  }
  return out;
}

async function vertrag(memberId) {
  const ML = D.ML();
  const cr = await ML.contract.get(memberId).catch(function () { return null; });
  if (!(cr && cr.ok && cr.data)) return { ok: false, message: 'Ich komme gerade nicht an deine Vertragsdaten.' };
  const c = cr.data;
  const out = { ok: true, quelle: 'Magicline', vertrag: {
    tarif: c.rateName || null, beitrag: beitragText(c), beginn: c.startDate || null, ende: c.endDate || null, restlaufzeit: restlaufzeit(c, berlinYmd(D.now().toISOString())),
    kuendigungsfrist: c.cancellationPeriod || null, naechstmoeglicheKuendigung: c.nextCancellationDate || null,
    gekuendigt: !!c.cancelled, gekuendigtZum: c.cancelled ? (c.cancellationDate || c.endDate || null) : null,
    widerrufMoeglichBis: c.withdrawalEligible ? (c.withdrawalDeadline || null) : null,
  } };
  const [pr, mr, ar] = await Promise.all([
    c.contractId != null ? ML.pause.list(c.contractId).catch(function () { return null; }) : null,
    c.contractId != null ? ML.modules.list(c.contractId).catch(function () { return null; }) : null,
    ML.account.summary(memberId).catch(function () { return null; }),
  ]);
  if (pr && pr.ok && pr.data) {
    const z = function (x) { return x ? { von: de(x.startDate || x.from), bis: de(x.endDate || x.to) } : null; };
    const cur = Array.isArray(pr.data.current) ? pr.data.current : (pr.data.current ? [pr.data.current] : []);
    out.ruhezeiten = { laufend: cur.map(z).filter(Boolean), vergangen: (Array.isArray(pr.data.past) ? pr.data.past : []).slice(0, 5).map(z).filter(Boolean) };
  }
  if (mr && mr.ok && mr.data) out.zusatzmodule = (mr.data.booked || []).slice(0, 8).map(function (x) { return x && (x.name || x.title) ? String(x.name || x.title).slice(0, 60) : null; }).filter(Boolean);
  if (ar && ar.ok && ar.data && ar.data.available !== false) {
    const a = ar.data; const offen = Number(a.openTotal || 0);
    out.beitragskonto = offen > 0 ? { ausgeglichen: false, offenerBetrag: euro(offen), offenePosten: a.openCount || null } : { ausgeglichen: true };
    if (a.dunningLevel || a.inDebtCollection) out.beitragskonto.hinweis = 'Es gibt eine Zahlungserinnerung – bei Fragen dazu ans Team übergeben, keine Details nennen.';
  }
  out.hinweis = 'Ändern (kündigen, Ruhezeit, Bankdaten) kannst du nicht – dafür self_service_link. IBAN nie nennen.';
  return out;
}

async function koerper(memberId) {
  const I = D.inbody();
  let list = []; try { list = await I.list(memberId); } catch (e) { list = []; }
  const arr = (Array.isArray(list) ? list : []).filter(I.hasAny);
  if (!arr.length && mwOn()) {   // A-0450: keine InBody-Bögen → gleich die Werte aus MyWellness (nie „in der App fotografieren“)
    const m = await messwerte(memberId, {});
    if (m && m.ok && m.kategorien && m.kategorien.length) return Object.assign(m, { hinweis: 'Das sind die Körperwerte aus MyWellness. Selbst nennen, mit Datum; nicht auf die Fit-Inn-App verweisen. ' + (m.hinweis || '') });
  }
  if (!arr.length) return { ok: true, messungen: [], hinweis: mwOn()
    ? 'Hier sind keine InBody-Bögen gespeichert. Die Mess- und Körperwerte aus MyWellness holst du mit messwerte. Nicht auf die Fit-Inn-App verweisen. Eine Werte-Besprechung mit Trainer ist buchbar.'
    : 'Noch keine Körperanalyse in der Fit-Inn-App gespeichert. Messungen am InBody-Gerät im Studio landen nicht automatisch bei Lena – das Mitglied kann den Ergebnisbogen in der App fotografieren; eine Werte-Besprechung mit Trainer ist buchbar.' };
  const pick = function (o) { return o ? { gewichtKg: o.weightKg != null ? o.weightKg : null, koerperfettProzent: o.pbf != null ? o.pbf : null, muskelmasseKg: o.smmKg != null ? o.smmKg : null } : null; };
  const t = I.trend(arr);
  return { ok: true, quelle: 'Fit-Inn-App (vom Mitglied gespeicherte InBody-Bögen)', anzahl: arr.length,
    messungen: arr.slice(0, 6).map(function (m) { return Object.assign({ datum: de(m.date) }, pick(m)); }),
    seitErsterMessung: t ? Object.assign({ seit: de(t.firstDate) }, pick({ weightKg: t.sinceFirst.weightKg, pbf: t.sinceFirst.pbf, smmKg: t.sinceFirst.smmKg })) : null,
    seitLetzterMessung: t ? Object.assign({ seit: de(t.prevDate) }, pick({ weightKg: t.sincePrev.weightKg, pbf: t.sincePrev.pbf, smmKg: t.sincePrev.smmKg })) : null,
    hinweis: 'Sachlich und motivierend beschreiben, keine Diagnose, keine Bewertung als krank/gesund. Bei gesundheitlichen Fragen an Trainer:in oder Arzt verweisen.' };
}

// ── A-0450: Werte aus MyWellness (Lese-Dienst, lib/mwWerte) ──
async function mwWerte(memberId) {
  const m = await person(memberId);
  if (!m) return { ok: false, error: 'no_member' };
  return D.mwWerte().werteFor(m);
}
const NICHT_ERREICHBAR = 'Ich komme gerade nicht an deine Werte in MyWellness. Versuch es gleich noch einmal – sonst sieht sie das Team oder du in der Technogym-App.';
const BEREICH_RE = { koerper: /körper|koerper|anthropo/i, herz: /herz|cardio|kreislauf/i, beweglichkeit: /beweglich|flex|mobil/i, balance: /balance|gleichgewicht/i, kognitiv: /geist|kognitiv|mind|mental/i, regeneration: /regener|recover|schlaf/i, leistung: /leistung|perform/i };
const alt = function (ymd, heute) { return !!(ymd && ymd < addDays(heute, -365)); };
// A-0462: hinweis/Alter/Quelle an den ANFANG des Ergebnisses (der Aktions-Agent kürzt Werkzeugergebnisse – bei 30 Tests stand der
// Hinweis dahinter und kam nie beim Modell an: „etwa 6 Monate“, falsche Gerätenamen).
function voran(out) { const o = {}; ['ok', 'quelle', 'hinweis', 'letzterTest', 'letzteMessung', 'neuesteMessungWerte', 'alterMonate', 'trainingsziel', 'offeneTests'].forEach(function (k) { if (out[k] !== undefined) o[k] = out[k]; }); Object.keys(out).forEach(function (k) { if (o[k] === undefined) o[k] = out[k]; }); return o; }
// A-0462: Alter in Monaten ausrechnen und mitgeben – das Modell schätzte sonst („etwa 6 Monate“ bei 18 Monaten).
function monateAlt(ymd, heute) { if (!ymd || !heute) return null; const a = new Date(ymd + 'T12:00:00Z'), b = new Date(heute + 'T12:00:00Z'); return Math.max(0, Math.round((b - a) / (30.44 * 86400000))); }
function alterHinweis(was, ymd, heute) { const m = monateAlt(ymd, heute); if (m == null) return ''; return was + ' ist vom ' + de(ymd) + ' und ' + (m < 1 ? 'aus diesem Monat' : m + ' Monat' + (m === 1 ? '' : 'e') + ' alt') + (alt(ymd, heute) ? ' (älter als ein Jahr – das dazusagen und eine neue Messung bzw. einen neuen Test anbieten)' : '') + '. Das Alter der genannten Werte IMMER aus alterMonate übernehmen – nie schätzen, nie „ein paar Monate“. Geräte-/Testnamen exakt so schreiben, wie sie hier stehen. '; }
// A-0468 (Markus 18.12. 21:48: „neueste Messung vom 17.12. – sehr aktuell“, der Körperfettwert war aber vom 01.06.): Nicht jeder Wert
// wird bei jeder Messung erhoben. Das Datum der neuesten Messung gilt nur für die Werte in neuesteMessungWerte.
const DATUM_JE_WERT = 'ACHTUNG: Nicht jeder Wert wurde bei der neuesten Messung erhoben – am Datum der neuesten Messung gemessen sind NUR die Werte in neuesteMessungWerte. Nenne zu jedem Wert IMMER sein eigenes datum und alterMonate; sag nie „neueste Messung“ oder „sehr aktuell“ für einen Wert mit älterem Datum. ';
function neuesteWerte(kat, ymd) {
  const n = [];
  kat.forEach(function (g) { g.werte.forEach(function (v) { if (v.datum === ymd && n.length < 12) n.push(String(v.name || v.bezeichnung || v.label || v.typ || '').slice(0, 40)); }); });
  return n.filter(Boolean);
}
async function messwerte(memberId, input) {
  const w = await mwWerte(memberId).catch(function () { return null; });
  if (!(w && w.ok)) return { ok: false, message: NICHT_ERREICHBAR };
  if (!w.found) return { ok: true, kategorien: [], hinweis: 'Zu diesem Mitglied ist in MyWellness kein Profil zu finden. Nicht auf die Fit-Inn-App verweisen; eine Messung/Werte-Besprechung im Studio anbieten.' };
  const b = String((input && input.bereich) || 'alle');
  const heute = berlinYmd(D.now().toISOString());
  let kat = ((w.werte.koerper || {}).kategorien || []).filter(function (g) { return input && input.segmente === true ? true : !/segment/i.test(String(g.unterkategorie || '')); });
  if (BEREICH_RE[b]) kat = kat.filter(function (g) { return BEREICH_RE[b].test(g.name); });
  const neueste = kat.reduce(function (a, g) { return g.werte.reduce(function (x, v) { return v.datum && v.datum > x ? v.datum : x; }, a); }, '');
  const out = { ok: true, quelle: 'MyWellness (Biometrische Werte wie in der Technogym-App)', kategorien: kat.map(function (g) { return { kategorie: g.name + (g.unterkategorie && !/^basis$/i.test(g.unterkategorie) ? ' (' + g.unterkategorie + ')' : ''), werte: g.werte.map(function (v) { return Object.assign({}, v, { datum: de(v.datum), alterMonate: monateAlt(v.datum, heute), vorher: v.vorher ? { wert: v.vorher.wert, datum: de(v.vorher.datum) } : undefined, verlauf: v.verlauf ? v.verlauf.map(function (x) { return { datum: de(x.datum), wert: x.wert }; }) : undefined }); }) }; }),
    letzteMessung: de(neueste || null) };
  if (!kat.length) out.hinweis = 'Für diesen Bereich ist in MyWellness noch nichts gemessen. Ehrlich sagen und eine Messung/Werte-Besprechung anbieten (values_review_types).';
  else { out.alterMonate = monateAlt(neueste, heute); out.neuesteMessungWerte = neuesteWerte(kat, neueste); out.hinweis = alterHinweis('Die neueste Messung', neueste, heute) + DATUM_JE_WERT + 'Sachlich und motivierend, ohne Diagnose; Bewertungen (z. B. „Leichtes Übergewicht“) nur wiedergeben, nicht verschärfen. Bei gesundheitlichen Fragen an Trainer:in oder Arzt verweisen.'; }
  return voran(out);
}
async function fitnesstests(memberId) {
  const w = await mwWerte(memberId).catch(function () { return null; });
  if (!(w && w.ok)) return { ok: false, message: NICHT_ERREICHBAR };
  if (!w.found) return { ok: true, ergebnisse: [], hinweis: 'In MyWellness ist kein Profil zu finden – einen Test bzw. eine Trainingsplanung im Studio anbieten.' };
  const t = w.werte.tests || {}; const heute = berlinYmd(D.now().toISOString());
  const erg = (t.ergebnisse || []).map(function (e) { return Object.assign({}, e, { datum: de(e.datum), alterMonate: monateAlt(e.datum, heute) }); });   // A-0462: Alter je Test
  const out = { ok: true, quelle: 'MyWellness (Funktionelle Tests wie in der Technogym-App)', ergebnisse: erg,
    biostrength: (t.biostrength || []).map(function (e) { return Object.assign({}, e, { datum: de(e.datum) }); }),
    offeneTests: (t.offen || []).map(function (o) { return { art: o.art, geraete: o.geraete, verordnetAm: de(o.verordnetAm) }; }),
    trainingsziel: w.werte.ziel ? Object.assign({}, w.werte.ziel, { stand: de(w.werte.ziel.stand) }) : null };
  const neu = (t.ergebnisse || []).reduce(function (a, e) { return e.datum && e.datum > a ? e.datum : a; }, '');
  out.hinweis = !erg.length ? 'Noch keine Testergebnisse in MyWellness. Ehrlich sagen und einen Test mit Trainer anbieten (Termin).'
    : (alterHinweis('Der neueste Test', neu, heute) + 'Ergebnisse mit Datum nennen; Steigerung nur, wenn es mehrere Tests desselben Typs gibt.');
  if (erg.length) { out.letzterTest = de(neu); out.alterMonate = monateAlt(neu, heute); }
  if (out.offeneTests.length) out.hinweis += ' Offene Tests nur erwähnen, wenn es passt (z. B. „Dein Trainer hat noch einen Ausdauertest für dich vorgesehen“).';
  return voran(out);
}
async function gesundheitsangaben(memberId) {
  const w = await mwWerte(memberId).catch(function () { return null; });
  if (!(w && w.ok)) return { ok: false, message: NICHT_ERREICHBAR };
  const g = (w.found && w.werte.gesundheit) || null;
  if (!g || (!g.anamnese.length && !g.weitereAngaben.length && !g.hinweisVorhanden)) return { ok: true, angaben: [], hinweis: 'In MyWellness sind keine Gesundheitsangaben (Anamnese) hinterlegt. Das so sagen. Möchte das Mitglied welche ergänzen: das macht ein Trainer im Studio – nichts selbst aufnehmen.' };
  return { ok: true, quelle: 'MyWellness (Bewertungen/Anamnese, vom Trainer erfasst)', hinweisFuerTraining: g.hinweisVorhanden, angaben: g.anamnese, weitereAngaben: g.weitereAngaben, ausgefuellteFrageboegen: g.frageboegen,
    hinweis: 'Nur wörtlich wiedergeben, was hinterlegt ist. Nichts deuten, keine Diagnose, keine Empfehlung zu Medikamenten oder Belastung. Bei Fragen dazu: Trainer:in oder Arzt. Ändern/ergänzen geht nur beim Trainer im Studio.' };
}
async function trainingsergebnisse(memberId) {
  const w = await mwWerte(memberId).catch(function () { return null; });
  if (!(w && w.ok)) return { ok: false, message: NICHT_ERREICHBAR };
  if (!w.found) return { ok: true, einheiten: [], rekorde: [], hinweis: 'In MyWellness ist kein Profil zu finden.' };
  const e = (w.werte.einheiten || []).map(function (x) { return Object.assign({}, x, { datum: de(x.datum) }); });
  return { ok: true, quelle: 'MyWellness (Ergebnisse wie in der Technogym-App)', anzahlEinheiten: e.length, letzteEinheit: e[0] ? e[0].datum : null, einheiten: e.slice(0, 15),
    rekorde: (w.werte.rekorde || []).map(function (r) { return { rekord: r.rekord, wert: r.wert, wann: de(r.wann) }; }),
    hinweis: e.length ? 'Einheiten an den Technogym-Geräten/mit der App. Studio-Besuche ohne aufgezeichnete Einheit fehlen hier (dafür trainingsverlauf). Rekorde mit Datum nennen.' : 'In MyWellness sind keine aufgezeichneten Einheiten. Studio-Besuche zeigt trainingsverlauf.' };
}

// Für body_values (lib/waAgent, nur mit Einwilligung): ohne InBody-Bogen die MyWellness-Werte (mit Protokoll ohne Werte).
async function koerperAusMyWellness(memberId) {
  if (!on() || !mwOn() || memberId == null) return null;
  const r = await messwerte(memberId, {}).catch(function () { return null; });
  await protokoll(memberId, 'messwerte', webKanal() || 'whatsapp', !!(r && r.ok));
  return r && r.ok && r.kategorien && r.kategorien.length ? r : null;
}

// Zugriffs-Protokoll ohne Werte (wer/wann/welches Werkzeug/Kanal/ok). Wirft nie.
async function protokoll(memberId, name, kanal, ok) {
  try {
    const S = D.store();
    if (!S.hasStore) return;
    const key = 'md:log:' + berlinYmd(D.now().toISOString());
    const e = JSON.stringify({ t: D.now().toISOString(), m: String(memberId), w: name, k: String(kanal || 'whatsapp').slice(0, 20), ok: !!ok });
    await S.redisPipeline([['RPUSH', key, e], ['EXPIRE', key, String(LOG_TTL)]]);
  } catch (e) {}
}

// Nachtrag Markus 18.12.: auf WhatsApp (nur über die Nummer erkannt) vor persönlichen Daten zusätzlich Code per E-Mail
// bzw. Geburtsdatum (lib/waMdCode, 7 Tage gültig). Bestätigungs-Link (verified) und angemeldete Web-Sitzung reichen.
// → null = freigegeben, sonst Ergebnis mit festem Text (fest.text geht ohne Modell an das Mitglied).
// Web-/Portal-Chat (A-0446, lib/kanal): dort ist das Mitglied schon per Code angemeldet → kein zweiter Code.
function webKanal() { try { const K = D.kanal(); return K.web() ? K.name() : null; } catch (e) { return null; } }
async function gate(memberId, opts) {
  opts = opts || {};
  if (opts.verified === true || opts.angemeldet === true || opts.mdOk === true || webKanal()) return null;
  const C = require('./waMdCode');
  if (!C.on()) return null;
  if (opts.phone && await C.ok(opts.phone, memberId)) return null;
  if (!opts.phone) return { ok: false, message: 'Persönliche Daten zeige ich hier nur nach Anmeldung.' };
  const s = await C.start({ phone: opts.phone, memberId: memberId, frage: opts.frage || '' });
  // A-0463: die Code-/Geburtsdatum-Rückfrage als offene Frage merken – eine Zwischenfrage („wozu das?“, „keine Mail bekommen“)
  // wird dann beantwortet und die Rückfrage danach vom System wiederholt; „später“/„lass das“ werden respektiert.
  if (process.env.WA_ECHTE_KI === '1') { try { await require('./waContext').setOpen(memberId, s.text, [], { label: 'code' }); } catch (e) {} }
  return { ok: false, codeNoetig: true, fest: { text: s.text } };
}

/** Führt ein Mitgliedsdaten-Werkzeug aus (nur lesen). null = kein Werkzeug dieses Moduls. */
async function run(memberId, name, input, opts) {
  if (TOOL_NAMES.indexOf(name) < 0) return null;
  opts = opts || {};
  if (!on()) return { ok: false, error: 'not_enabled' };
  if (memberId == null || !identified(opts)) { await protokoll(memberId, name, opts.kanal, false); return { ok: false, message: 'Ich kann dich gerade nicht eindeutig deinem Mitgliedskonto zuordnen – deshalb zeige ich dir hier keine persönlichen Daten. Das Team hilft dir gern weiter.' }; }
  if (MW_TOOLS.indexOf(name) >= 0 && !mwOn()) return { ok: false, error: 'not_enabled' };
  if (HEALTH_TOOLS.indexOf(name) >= 0 && opts.health !== true) return { ok: false, message: 'Für Körper- und Gesundheitswerte brauche ich erst deine Zustimmung – frag einfach nach „meine Messwerte“, dann kommt die kurze Rückfrage.' };
  const g = await gate(memberId, opts);
  if (g) { if (g.codeNoetig && MW_TOOLS.indexOf(name) >= 0) vorladen(memberId); await protokoll(memberId, name, opts.kanal, false); return g; }   // A-0462: Werte vorladen, Code kommt gleich
  let r;
  try {
    if (name === 'mitglied_ueberblick') r = await ueberblick(memberId);
    else if (name === 'trainingsplan_details') r = await planDetails(memberId);
    else if (name === 'trainingsverlauf') r = await verlauf(memberId, input || {});
    else if (name === 'vertrag_details') r = await vertrag(memberId);
    else if (name === 'messwerte') r = await messwerte(memberId, input || {});
    else if (name === 'fitnesstests') r = await fitnesstests(memberId);
    else if (name === 'gesundheitsangaben') r = await gesundheitsangaben(memberId);
    else if (name === 'trainingsergebnisse') r = await trainingsergebnisse(memberId);
    else r = await koerper(memberId);
  } catch (e) { r = { ok: false, message: 'Ich komme gerade nicht an diese Daten.' }; }
  await protokoll(memberId, name, webKanal() || opts.kanal, !!(r && r.ok !== false));
  try { await require('./opsStat').bump('wa_md_' + name); } catch (e) {}
  return r;
}

function _reset() { mwCache.clear(); try { D.mwWerte()._reset(); } catch (e) {} }
module.exports = { tageGemeinsam, messwerte, neuesteWerte, DATUM_JE_WERT, koerperAusMyWellness, MW_TOOLS, mwOn, mwSysLine, webKanal, gate, zeigtPlan, restlaufzeit, on, detect, folgeWunsch, appVerweis, zwischenmeldung, vorladen, ZWISCHEN_TEXT, sysLine, tools, available, identified, run, verlaufAus, uebungenAusKatalog, protokoll, TOOLS, TOOL_NAMES, HEALTH_TOOLS, D, _reset };
