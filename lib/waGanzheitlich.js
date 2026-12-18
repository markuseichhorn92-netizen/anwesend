'use strict';

/**
 * A-0467: Lena sieht das Große und Ganze.
 * -----------------------------------------------------------------------------
 * Markus 18.12.2026 (Sprachnachricht, Anlass: seine eigene Frage zur Körperanalyse): „Die KI soll immer das Große
 * und Ganze sehen. Bevor sie antwortet … auch die anderen Werte betrachten, mein Training betrachten, eventuell
 * Rückfragen stellen, auch Thema Ernährung und vor allem aus unserem gesamten Studioportfolio alles ausschöpfen,
 * um die perfekte oder passende Antwort zu geben.“
 *
 * Vorher (18.12. 21:48): Lena las auf „Was denkst du über meinen Körperfett?“ nur den einen Wert (mit dem Datum einer
 * anderen Messung davor), ohne Training, Plan, Ziel, Verlauf oder Kraftwerte – keine Rückfrage, Ernährung nur
 * „unser Team gibt Tipps“, kein passendes Studio-Angebot.
 *
 * Jetzt: Fragen zu Werten/Körper/Fortschritt/Training/Ernährung → Werkzeug `gesamtbild` (vom Aktions-Agenten im
 * ersten Schritt erzwungen). Es lädt PARALLEL und mit Zeitlimit alles, was es zum Mitglied gibt (nur lesen, über die
 * Mitgliedsdaten-Werkzeuge mit ihrem Schutz: erkannt, Einwilligung, Code, Protokoll ohne Werte):
 *   Vertrag/Besuche/Termine/Plan kurz · Trainingsverlauf 6 Monate · Plan aus MyWellness · Kraft-/Ausdauertests ·
 *   Trainingseinheiten · Körperwerte (nur mit Gesundheits-Einwilligung) · Zusatzmodule · Profil aus dem Kennenlernen
 * und bewertet im Code: Ist-Training gegen Plan, Alter jedes Werts, Lücken → höchstens 2 gezielte Rückfragen,
 * Ernährungs-Impuls je Ziel, 2–3 passende Studio-Angebote aus der gepflegten Wissensdatei lib/data/studio-portfolio.json.
 * Das Modell formuliert daraus EINE Antwort – hilfreich, nicht verkäuferisch, keine Diagnosen.
 *
 * Schalter: WA_GANZHEITLICH=1 (aus = alter Werte-Weg unverändert). Zeitlimit je Quelle: WA_GANZHEITLICH_MS (20 s).
 */

const PORTFOLIO = require('./data/studio-portfolio.json');
const TOOL_NAMES = ['gesamtbild'];
const FRAGE_TTL = 2 * 3600;
const ZWISCHEN_TEXT = 'Moment, ich schaue mir dein Gesamtbild an – Werte, Training und Plan … ⏳';

function on() { return process.env.WA_GANZHEITLICH === '1'; }
function zeitlimit() { const n = parseInt(process.env.WA_GANZHEITLICH_MS, 10); return n >= 1000 && n <= 40000 ? n : 20000; }

// Abhängigkeiten (für Tests austauschbar).
const D = {
  MD: function () { return require('./waMitgliedsdaten'); },
  profil: function () { return require('./memberProfile'); },
  store: function () { return require('./store'); },
  now: function () { return new Date(); },
  mwWerte: function () { return require('./mwWerte'); },
};

const TOOLS = [{
  name: 'gesamtbild',
  description: 'GESAMTBILD des EIGENEN Mitglieds (nur lesen) – IMMER zuerst bei Fragen zu Körper, Werten, Fortschritt, Training oder Ernährung (z. B. „Was denkst du über meinen Körperfett?“, „Wie stark bin ich?“, „Was kann ich machen?“, „Komme nicht weiter“). Liefert alles zusammen: Ziel, Training (Besuche, Ist gegen Plan), Plan, Kraft-/Ausdauertests, Körperwerte mit Datum und Verlauf, Profil, Ernährung, Lücken mit passenden Rückfragen und passende Studio-Angebote. thema: koerper | kraft | ausdauer | fortschritt | training | ernaehrung.',
  input_schema: { type: 'object', properties: { thema: { type: 'string', enum: ['koerper', 'kraft', 'ausdauer', 'fortschritt', 'training', 'ernaehrung'] } }, required: [] },
}];

// ── Erkennen ──
const THEMEN = [
  ['ernaehrung', /(ern[äa]hr|\bessen\b|\besse\b|\bisst\b|mahlzeit|fr[üu]hst[üu]ck|abendessen|kalorien|\bkcal\b|di[äa]t\b|eiwei(ß|ss)\s*(bedarf|menge|zufuhr)|wie viel (protein|eiwei)|makros|intervallfasten|kohlenhydrat)/i],
  ['koerper', /(k[öo]rperfett|fettanteil|bauchfett|viszeral|\bfett\b|abnehm|zunehm|gewicht|wiege|muskelmasse|muskelanteil|\bbmi\b|grundumsatz|k[öo]rper\s*(analyse|werte|zusammensetzung|daten)|inbody|figur|definier|wasseranteil|taillen|umfang)/i],
  ['kraft', /(kraft|st[äa]rker|wie\s+stark\s+bin\s+ich|maximalkraft|biostrength|beinpresse|leg\s*press|muskeln?\s*aufbau|muskelaufbau)/i],
  ['ausdauer', /(ausdauer|kondition|puste|vo2|cardio\s*(wert|test))/i],
  ['fortschritt', /(fortschritt|entwicklung|erfolg|auf dem richtigen weg|bringt\s+(mein|das)\s+training|stagnier|plateau|komme?\s+(\S+\s+){0,3}nicht\s+(weiter|voran)|was\s+mache\s+ich\s+falsch|tut\s+sich\s+nichts|ver[äa]nder)/i],
  ['training', /(trainier\w*\s+ich\s+(genug|richtig|zu\s+(viel|wenig|oft|selten))|wie\s+oft\s+(soll|sollte|muss)\s+ich|was\s+(soll|sollte)\s+ich\s+trainieren|reicht\s+(mein|das)\s+training)/i],
];
const SELBST_RE = /\b(mein\w*|mir|mich|ich)\b/i;
const RAT_RE = /(was\s+(kann|soll|sollte|muss)\s+ich|wie\s+(kann|soll|sollte|schaffe)\s+ich|tipps?\b|hilf|was\s+(denkst|meinst|sagst)\s+du|wie\s+(ist|sind|sieht|steh\w*)|bewert|einsch[äa]tz|passt\s+das|ist\s+das\s+(gut|ok|normal|schlecht))/i;
// Nicht hierher: Vertrag/Termine/Beiträge, Öffnungszeiten, reine Danksagungen.
const NICHT_RE = /(vertrag|k[üu]ndig|beitrag|ruhezeit|iban|rechnung|termin\s+(buchen|absagen|verschieben)|öffnungszeit|oeffnungszeit|seit\s+wann\s+bin\s+ich)/i;
const DANK_RE = /^(ok(ay)?|super|top|perfekt|danke?\w*|merci|alles\s+klar|gut|passt|👍|🙏|😊|❤️)[\s!.,]*(danke?\w*|dir|schön|sehr)?[\s!.,😊🙏💪👍]*$/i;

function thema(text) {
  const t = String(text || '');
  for (let i = 0; i < THEMEN.length; i++) if (THEMEN[i][1].test(t)) return THEMEN[i][0];
  return null;
}
/** Frage zu Werten/Körper/Fortschritt/Training/Ernährung, die eine Einordnung braucht → Thema, sonst null. */
function detect(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 400 || DANK_RE.test(t) || NICHT_RE.test(t)) return null;
  const th = thema(t);
  if (!th) return null;
  // eigene Lage („mein Körperfett“, „ich komme nicht weiter“) oder Bitte um Rat/Einschätzung („was kann ich machen?“)
  if (!SELBST_RE.test(t) && !RAT_RE.test(t)) return null;
  return th;
}

// ── offene Rückfrage merken: die Antwort des Mitglieds geht wieder an den Ganzheitlich-Weg ──
function fKey(id) { return 'gz:frage:' + String(id); }
async function merkeFrage(memberId, th) {
  try { const S = D.store(); if (!S.hasStore || memberId == null) return; await S.redisPipeline([['SET', fKey(memberId), String(th || 'fortschritt'), 'EX', String(FRAGE_TTL)]]); } catch (e) {}
}
async function vergissFrage(memberId) {
  try { const S = D.store(); if (!S.hasStore || memberId == null) return; await S.redisPipeline([['DEL', fKey(memberId)]]); } catch (e) {}
}
/** Antwort auf Lenas Ganzheitlich-Rückfrage? → Thema der Rückfrage, sonst null (Dank/sehr lang zählen nicht). */
async function offeneFrage(memberId, text) {
  const t = String(text || '').trim();
  if (!t || t.length > 400 || DANK_RE.test(t) || memberId == null) return null;
  try {
    const S = D.store(); if (!S.hasStore) return null;
    const r = await S.redisPipeline([['GET', fKey(memberId)]]);
    const v = Array.isArray(r) ? r[0] : null;
    return v ? String(v) : null;
  } catch (e) { return null; }
}

// ── Daten parallel mit Zeitlimit ──
function mitZeit(p, ms) {
  let timer = null;
  return Promise.race([
    Promise.resolve(p).then(function (x) { return x; }, function () { return { ok: false, error: 'fehler' }; }),
    new Promise(function (res) { timer = setTimeout(function () { res({ ok: false, error: 'zeitlimit' }); }, ms); }),
  ]).finally(function () { if (timer) clearTimeout(timer); });
}

function isoAusDe(s) { const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(s || '')); return m ? (m[3] + '-' + m[2] + '-' + m[1]) : null; }
function berlinYmd(d) { try { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d); } catch (e) { return d.toISOString().slice(0, 10); } }
function monateAlt(ymd, heute) { if (!ymd || !heute) return null; return Math.max(0, Math.round((Date.parse(heute + 'T12:00:00Z') - Date.parse(ymd + 'T12:00:00Z')) / (30.44 * 86400000))); }

/** Lädt alles (nur lesen). opts wie MD.run (health, verified, planOk, angemeldet, mdOk, phone, kanal …). */
async function sammeln(memberId, opts) {
  const MD = D.MD();
  const o = Object.assign({}, opts || {}, { mdOk: true });   // Code-Schritt einmal vorab (gate), nicht je Quelle
  const ms = zeitlimit();
  const mw = MD.mwOn();
  const lauf = function (name, input) { return mitZeit(MD.run(memberId, name, input || {}, o), ms); };
  const jobs = {
    ueberblick: lauf('mitglied_ueberblick'),
    verlauf: lauf('trainingsverlauf', { monate: 6 }),
    plan: mw ? lauf('trainingsplan_details') : Promise.resolve(null),
    tests: mw ? lauf('fitnesstests') : Promise.resolve(null),
    einheiten: mw ? lauf('trainingsergebnisse') : Promise.resolve(null),
    koerper: o.health === true ? (mw ? lauf('messwerte', { bereich: 'alle' }) : lauf('koerperanalyse_verlauf')) : Promise.resolve(null),
    vertrag: lauf('vertrag_details'),
    profil: mitZeit(D.profil().get(memberId), ms),
  };
  const keys = Object.keys(jobs);
  const werte = await Promise.all(keys.map(function (k) { return jobs[k]; }));
  const out = {}; keys.forEach(function (k, i) { out[k] = werte[i]; });
  return out;
}

// ── Bewerten (reine Funktionen) ──
const KERN_RE = /(gewicht|k[öo]rperfett|fettmasse|muskelmasse|skelettmuskel|bmi|grundumsatz|viszeral|bauchumfang|taille|wasser)/i;
function koerperKern(k, heute) {
  if (!k || k.ok === false) return { status: k && k.error === 'zeitlimit' ? 'nicht rechtzeitig geladen' : 'nicht abrufbar' };
  const kat = Array.isArray(k.kategorien) ? k.kategorien : null;
  if (kat) {
    const alle = [];
    kat.forEach(function (g) { (g.werte || []).forEach(function (v) { alle.push(Object.assign({ kategorie: g.kategorie }, v)); }); });
    if (!alle.length) return { status: 'keine Körperwerte hinterlegt' };
    const kern = alle.filter(function (v) { return KERN_RE.test(String(v.name || '')); }).slice(0, 12)
      .map(function (v) { return { wert: v.name, ergebnis: v.wert, datum: v.datum, alterMonate: v.alterMonate != null ? v.alterMonate : monateAlt(isoAusDe(v.datum), heute), bewertung: v.bewertung || null, idealbereich: v.idealbereich || null, vorher: v.vorher || null }; });
    const weitere = alle.filter(function (v) { return !KERN_RE.test(String(v.name || '')); }).slice(0, 14)
      .map(function (v) { return { kategorie: v.kategorie, wert: v.name, ergebnis: v.wert, datum: v.datum, bewertung: v.bewertung || null }; });
    const alter = kern.map(function (v) { return v.alterMonate; }).filter(function (x) { return x != null; });
    return { status: 'ok', quelle: k.quelle, kern: kern, weitere: weitere, neuesterKernwertMonate: alter.length ? Math.min.apply(null, alter) : null };
  }
  if (Array.isArray(k.messungen)) {   // InBody-Bögen aus der Fit-Inn-App
    if (!k.messungen.length) return { status: 'keine Körperwerte hinterlegt' };
    const m0 = k.messungen[0];
    return { status: 'ok', quelle: k.quelle, kern: k.messungen.slice(0, 4), seitErsterMessung: k.seitErsterMessung || null, neuesterKernwertMonate: monateAlt(isoAusDe(m0.datum), heute) };
  }
  return { status: 'keine Körperwerte hinterlegt' };
}
function testsKurz(t) {
  if (!t || t.ok === false) return { status: t && t.error === 'zeitlimit' ? 'nicht rechtzeitig geladen' : 'nicht abrufbar' };
  const erg = Array.isArray(t.ergebnisse) ? t.ergebnisse : [];
  // je Test nur der neueste Eintrag, der davor als „vorher“
  const je = {};
  erg.forEach(function (e) { const n = String(e.test || e.name || e.geraet || '?'); (je[n] = je[n] || []).push(e); });
  const liste = Object.keys(je).slice(0, 14).map(function (n) {
    const a = je[n].slice().sort(function (x, y) { return String(isoAusDe(y.datum) || '').localeCompare(String(isoAusDe(x.datum) || '')); });
    return { test: n, geraet: a[0].geraet || null, ergebnis: a[0].ergebnis, bewertung: a[0].bewertung || null, datum: a[0].datum, alterMonate: a[0].alterMonate, vorher: a[1] ? { ergebnis: a[1].ergebnis, datum: a[1].datum } : null };
  });
  return { status: liste.length ? 'ok' : 'keine Tests hinterlegt', letzterTest: t.letzterTest || null, alterMonate: t.alterMonate != null ? t.alterMonate : null, tests: liste, offeneTests: t.offeneTests || [], trainingsziel: t.trainingsziel || null };
}
function planKurz(p, ue) {
  if (p && p.ok !== false && p.plan) { const x = p.plan; return { vorhanden: true, name: x.name, ziel: x.ziel || null, einheitenProWoche: x.einheitenProWoche || null, gueltigBis: x.gueltigBis || null, abgelaufen: !!x.abgelaufen }; }
  if (p && p.ok !== false && p.plan === null) return { vorhanden: false };
  const k = ue && ue.trainingsplan;
  if (k && k.vorhanden === false) return { vorhanden: false };
  if (k && k.vorhanden) return { vorhanden: true, name: k.name, einheitenProWoche: k.einheitenProWoche || null, gueltigBis: k.gueltigBis || null, abgelaufen: !!k.abgelaufen };
  return { vorhanden: null, status: 'nicht abrufbar' };
}
const ZIEL_MAP = [['abnehmen', /abnehm|fett|gewicht|definier|schlank/i], ['muskelaufbau', /muskel|kraft|aufbau|masse/i], ['ausdauer', /ausdauer|cardio|kondition|lauf/i]];
function zielSchluessel(text) { const t = String(text || ''); for (let i = 0; i < ZIEL_MAP.length; i++) if (ZIEL_MAP[i][1].test(t)) return ZIEL_MAP[i][0]; return t ? 'standard' : null; }

/** Aus den geladenen Daten ein Gesamtbild bauen (rein, testbar). */
function bewerten(daten, th, heute) {
  const d = daten || {};
  const ue = d.ueberblick && d.ueberblick.ok !== false ? d.ueberblick : null;
  const ve = d.verlauf && d.verlauf.ok !== false ? d.verlauf.besuche : null;
  const pr = d.profil && typeof d.profil === 'object' && d.profil.ok !== false ? d.profil : null;
  const tests = testsKurz(d.tests);
  const plan = planKurz(d.plan, ue);
  const koerper = d.koerper === null ? { status: 'ohne Gesundheits-Einwilligung nicht geladen' } : koerperKern(d.koerper, heute);
  const nichtAbrufbar = [];
  Object.keys(d).forEach(function (k) { const v = d[k]; if (v && v.ok === false && k !== 'profil') nichtAbrufbar.push(k + (v.error === 'zeitlimit' ? ' (dauerte zu lange)' : '')); });

  // Ziel: Profil (Kennenlernen/Plan-Dialog) vor MyWellness-Ziel vor Plan-Ziel
  const zielText = (pr && (pr.goal || pr.planZiel)) || (tests.trainingsziel && tests.trainingsziel.ziel) || (plan.ziel) || null;
  const ziel = zielText ? { text: String(zielText), quelle: pr && (pr.goal || pr.planZiel) ? 'Kennenlernen/Profil' : (tests.trainingsziel ? 'MyWellness' : 'Trainingsplan') } : null;

  // Training: Ist (letzte 4 Wochen) gegen Soll (Plan bzw. Profil)
  let training = { status: 'keine Besuchsdaten' };
  if (ve) {
    const istProWoche = Math.round((ve.letzte4Wochen || 0) / 4 * 10) / 10;
    const soll = plan.einheitenProWoche || (pr && pr.freq) || null;
    let einordnung = null;
    if (soll) einordnung = istProWoche >= soll * 0.9 ? 'passt zum Plan' : (istProWoche >= soll * 0.5 ? 'etwas unter dem Plan' : 'deutlich unter dem Plan');
    training = { status: 'ok', letzte4Wochen: ve.letzte4Wochen, vorherige4Wochen: ve.vorherige4Wochen, trend: ve.trend, istProWoche: istProWoche, sollProWoche: soll, einordnung: einordnung, schnitt6Monate: ve.schnittProWoche, wochenInFolge: ve.wochenInFolgeAktuell, letzterBesuch: ve.letzterBesuch };
  }
  const einheiten = d.einheiten && d.einheiten.ok !== false ? { anzahl: d.einheiten.anzahlEinheiten || 0, letzte: d.einheiten.letzteEinheit || null, rekorde: (d.einheiten.rekorde || []).slice(0, 4) } : null;
  const module = d.vertrag && d.vertrag.ok !== false ? (d.vertrag.zusatzmodule || []) : [];
  const ernModul = module.some(function (m) { return /satisfeat|ern[äa]hrung/i.test(String(m)); });
  const ernaehrung = {
    bekannt: !!(pr && (pr.diet || (pr.notes || []).some(function (n) { return /ess|ern[äa]hr|eiwei|protein|kalor|di[äa]t|koch|snack|s[üu]ß/i.test(String(n)); }))),
    weise: (pr && pr.diet) || null, allergien: (pr && pr.allergies) || [], tippsGewuenscht: pr ? pr.ernTipps : null,
    ernaehrungsmodulGebucht: ernModul,
    impuls: PORTFOLIO.ernaehrungImpulse[zielSchluessel(zielText) || 'standard'] || PORTFOLIO.ernaehrungImpulse.standard,
  };

  // Lagen → Tags für Angebote und Lücken → Rückfragen
  const tags = {}; const tag = function (t) { tags[t] = true; };
  tag(th || 'fortschritt');
  const zs = zielSchluessel(zielText);
  if (zs === 'abnehmen') { tag('abnehmen'); if (th === 'koerper') tag('koerperfett'); }
  if (zs === 'muskelaufbau') { tag('muskelaufbau'); tag('eiweiss'); }
  if (zs === 'ausdauer') tag('ausdauer');
  if (th === 'koerper' && !zs) tag('koerperfett');
  if (th === 'ernaehrung') tag('ernaehrung');
  if (plan.vorhanden === false) tag('kein_plan');
  if (plan.abgelaufen) tag('plan_abgelaufen');
  if (training.einordnung && training.einordnung !== 'passt zum Plan') tag('unter_soll');
  if (koerper.status === 'ok' && koerper.neuesterKernwertMonate != null && koerper.neuesterKernwertMonate >= 6) tag('werte_alt');
  if (koerper.status === 'keine Körperwerte hinterlegt') tag('keine_werte');
  if (tests.status === 'ok' && tests.alterMonate != null && tests.alterMonate >= 12 && (th === 'kraft' || th === 'ausdauer' || th === 'fortschritt')) tag('tests_alt');
  if (th === 'fortschritt' && training.trend === 'weniger als davor') tag('motivation');
  if (ernModul) delete tags.ernaehrung;   // Modul schon gebucht → nicht noch einmal anbieten

  const rueckfragen = [];
  if (!ziel) rueckfragen.push('Was ist dir gerade am wichtigsten – eher Fett verlieren, Muskeln aufbauen oder fitter werden?');
  if (!ernaehrung.bekannt && ['koerper', 'ernaehrung', 'kraft', 'fortschritt'].indexOf(th) >= 0 && ernaehrung.tippsGewuenscht !== false) rueckfragen.push('Wie sieht deine Ernährung im Moment aus – eher regelmäßig mit genug Eiweiß, oder ist da noch Luft nach oben?');
  if (training.status !== 'ok') rueckfragen.push('Wie oft schaffst du es im Moment pro Woche zum Training?');
  else if (tags.unter_soll && rueckfragen.length < 2) rueckfragen.push('Was hält dich im Moment am ehesten vom Training ab – Zeit, Motivation oder etwas anderes?');

  let profilText = null;
  try { profilText = pr ? (D.profil().toPromptText(pr) || null) : null; } catch (e) { profilText = null; }
  return { ziel: ziel, training: training, einheiten: einheiten, plan: plan, koerper: koerper, tests: tests, ernaehrung: ernaehrung,
    profil: profilText, zusatzmodule: module, rueckfragen: rueckfragen.slice(0, 2), angebote: angeboteFuer(tags), lagen: Object.keys(tags), nichtAbrufbar: nichtAbrufbar };
}

/** 2–3 passende Angebote aus der Wissensdatei, höchstens eins je Gruppe. */
function angeboteFuer(tags) {
  const t = tags || {};
  const bewertet = PORTFOLIO.angebote.map(function (a, i) {
    const treffer = (a.tags || []).filter(function (x) { return t[x]; }).length;
    return { a: a, s: treffer, i: i };
  }).filter(function (x) { return x.s > 0; }).sort(function (x, y) { return y.s - x.s || x.i - y.i; });
  const gruppen = {}; const out = [];
  bewertet.forEach(function (x) {
    if (out.length >= 3 || gruppen[x.a.gruppe]) return;
    // Coaching (199 €) nur, wenn wirklich mehr Begleitung passt; Shop nur beim Eiweiß-Thema
    if (x.a.id === 'stoffwechsel_coaching' && !(t.plateau || t.begleitung)) return;
    if (x.a.id === 'shop' && !t.eiweiss) return;
    gruppen[x.a.gruppe] = true;
    out.push({ name: x.a.name, preis: x.a.preis, was: x.a.kurz, hinweis: x.a.hinweis });
  });
  return out;
}

const ANLEITUNG = 'So antwortest du (Markus: „immer das Große und Ganze sehen“): '
  + '1) Beantworte zuerst die konkrete Frage mit den passenden Werten – jeden Wert mit SEINEM Datum (nie „neueste Messung vom X“ zu einem Wert, der älter ist; das Alter aus alterMonate). '
  + '2) Ordne ihn im Zusammenhang ein: andere Körperwerte (z. B. Muskelmasse neben Körperfett, Verlauf/vorher), Kraft-/Ausdauertests, Training (Ist pro Woche gegen den Plan, Trend) und Ziel. Ein Satz pro Punkt, nichts aufzählen, was nichts beiträgt. '
  + '3) Denk die Ernährung mit (ernaehrung.impuls, 1 Satz, alltagstauglich) – ohne Diät-Vorschriften, ohne Kalorienzahlen. '
  + '4) Nenne 1–2 der passenden Angebote natürlich als Möglichkeit („Wenn du magst …“), mit Preis nur wie angegeben, nie mehr als 2, nie drängen. Kurse, Sauna, Reha-Sport oder Physiotherapie bietest du NIE an (gibt es bei Fit-Inn nicht). Einen Plan legst du hier NICHT an – nur anbieten. Shop-Produkte nicht konkret nennen (nur auf Nachfrage). '
  + '5) Fehlt etwas Wichtiges (rueckfragen), stell am Ende höchstens 2 dieser Rückfragen – kurz, als echte Frage. Sonst ende mit einer kurzen, motivierenden Frage oder einem Angebot. '
  + 'Keine Diagnosen, keine Krankheitsbegriffe; Bewertungen (z. B. „Übergewichtig“) höchstens sachlich wiedergeben, nie verschärfen – lieber „etwas über dem Idealbereich“. Keine Versprechen („garantiert“). Was nicht abrufbar war (nichtAbrufbar), ehrlich in einem Halbsatz. '
  + 'WhatsApp-Stil: herzlich, per du, kurz – höchstens ca. 900 Zeichen in 3–5 kurzen Absätzen, *fett* nur für 2–3 Schlüsselwerte, höchstens 2 Emojis. Ernährungs-Impuls und Angebote zusammengefasst in je einem Satz.';

/** Werkzeug ausführen → Ergebnis für das Modell. */
async function run(memberId, input, opts) {
  opts = opts || {};
  if (!on()) return { ok: false, error: 'not_enabled' };
  const MD = D.MD();
  if (!MD.on()) return { ok: false, error: 'not_enabled' };
  if (memberId == null || !MD.identified(opts)) return { ok: false, message: 'Ich kann dich gerade nicht eindeutig deinem Mitgliedskonto zuordnen – deshalb zeige ich dir hier keine persönlichen Daten.' };
  const g = await MD.gate(memberId, opts);   // Code-Schritt (E-Mail-Code) EINMAL, bevor irgendetwas geladen wird
  if (g) { if (g.codeNoetig) { try { MD.vorladen(memberId); } catch (e) {} } return g; }
  const th = (input && THEMEN.some(function (x) { return x[0] === input.thema; })) ? input.thema : (thema(opts.frage) || 'fortschritt');
  const t0 = Date.now();
  const daten = await sammeln(memberId, opts);
  const bild = bewerten(daten, th, berlinYmd(D.now()));
  try { await require('./opsStat').bump('wa_gz_bild'); } catch (e) {}
  try { await MD.protokoll(memberId, 'gesamtbild', opts.kanal, true); } catch (e) {}
  return Object.assign({ ok: true, hinweis: ANLEITUNG, thema: th, ladezeitMs: Date.now() - t0,
    quelle: 'Magicline (Vertrag, Besuche, Termine) + MyWellness (Plan, Tests, Einheiten' + (opts.health === true ? ', Körperwerte' : '') + ') + Profil aus dem Kennenlernen + Studio-Angebote' }, bild);
}

// MyWellness-Brücke kalt ~15 s → kurze Zwischenmeldung, solange der Stand dieses Mitglieds noch nicht gemerkt ist.
async function zwischenmeldung(memberId) {
  try {
    const MD = D.MD();
    if (!on() || !MD.on() || !MD.mwOn() || memberId == null) return null;
    return D.mwWerte().cached(memberId) ? null : ZWISCHEN_TEXT;
  } catch (e) { return null; }
}

function available(opts) {
  if (!on()) return false;
  try { const MD = D.MD(); return MD.on() && MD.identified(opts); } catch (e) { return false; }
}

const SYS_LINE = '– GESAMTBILD (Markus: „immer das Große und Ganze sehen“): Bei Fragen zu Körper, Werten, Fortschritt, Training oder Ernährung rufst du ZUERST gesamtbild auf und beantwortest die Frage im Zusammenhang (Werte + Training + Plan + Ziel + Ernährung + passende Studio-Angebote), statt einen Einzelwert isoliert zu nennen. Fehlt Wichtiges, stell 1–2 gezielte Rückfragen. Hilfreich, nicht verkäuferisch, keine Diagnosen.';

module.exports = { on, detect, thema, run, sammeln, bewerten, angeboteFuer, koerperKern, testsKurz, available, zwischenmeldung, merkeFrage, vergissFrage, offeneFrage, mitZeit, TOOLS, TOOL_NAMES, SYS_LINE, ANLEITUNG, ZWISCHEN_TEXT, PORTFOLIO, D };
