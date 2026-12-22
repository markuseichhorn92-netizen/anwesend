'use strict';
/**
 * A-0519 · Lena ändert Trainingspläne auf Wunsch (Markus 19.12.2026: „Wäre schön, wenn sie es umsetzen könnte, also Pläne
 * individuell abzuändern.“ – Anlass: „Kannst du mir das Cardio rausnehmen und dafür noch Übungen reinmachen“ → „kann ich leider
 * nicht selbst ändern, ich gebe es ans Team weiter“).
 * -----------------------------------------------------------------------------
 * Eine Änderung ist KEIN Eingriff in den bestehenden Plan, sondern eine NEUE VERSION:
 *   aktueller Plan (Name) → Basis-Wunsch (Ziel, Niveau, Zeit, Aufbau, Cardio, Schwerpunkt, Übungswünsche)
 *   + feste Änderungstypen (cardio_aus · cardio_geraet · zeit · split · fokus · geraete · uebung_raus · uebung_dazu · uebung_tausch)
 *   → neuer Wunsch → gleicher Plan-Baukasten wie bei Lena-Plänen (planIndividuell, nur Katalog-Übungen, Regeln, Prüfung)
 *   → neues Programm in der MyWellness-Bibliothek (Name „… Angepasst xxxx …“, Original bleibt unverändert)
 *   → Zusammenfassung (3–5 Zeilen) mit „Ja, so einstellen · Ändern · Nein“ → erst nach „Ja“ Zuweisung (vorhandener Weg, Auftrag + Prüfung).
 * Trainer-Pläne (Name nicht „Fit-Inn · …“) und unbekannte Pläne werden nie angefasst. Nichts Freies vom Modell: das Werkzeug
 * liefert feste Werte, Texte kommen von hier. Keine Personen- oder Gesundheitsdaten im Speicher: nur Plan-Inhalt je Plan-Schlüssel.
 *
 * Schalter WA_PLAN_AENDERN: 0 = aus (Standard) · markus = nur Nummern aus WA_PLAN_AENDERN_NUR · 1 = alle (test = Mitglieds-Ids aus WA_PLAN_AENDERN_IDS, nur für Tests).
 */
const R = require('./planRegeln');
const PI = require('./planIndividuell');
const { redisPipeline, hasStore } = require('./store');

const TTL = 400 * 86400;
const TYPEN = ['cardio_aus', 'cardio_geraet', 'zeit', 'split', 'fokus', 'geraete', 'uebung_raus', 'uebung_dazu', 'uebung_tausch', 'sonstiges'];
const MAX_AENDERUNGEN = 6;
const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function stufe() { const s = String(process.env.WA_PLAN_AENDERN || '0').trim().toLowerCase(); return s === '1' || s === 'alle' ? 'alle' : (s === 'markus' || s === 'nur' ? 'nur' : (s === 'test' ? 'test' : 'aus')); }
const ziffern = (x) => String(x == null ? '' : x).replace(/\D/g, '');
function anyOn() { return process.env.WA_PLAENE !== '0' && stufe() !== 'aus'; }
/** an für dieses Mitglied? opts.phone = erkannte Nummer (wie A-0482). markus|nur → nur Nummern aus WA_PLAN_AENDERN_NUR; test → Mitglieds-Ids aus WA_PLAN_AENDERN_IDS (nur Tests) */
function on(memberId, opts) {
  if (!anyOn()) return false;
  const st = stufe();
  if (st === 'alle') return true;
  if (st === 'nur') { const n = ziffern(opts && opts.phone); return !!n && String(process.env.WA_PLAN_AENDERN_NUR || '').split(',').map(ziffern).filter(Boolean).indexOf(n) >= 0; }
  return String(process.env.WA_PLAN_AENDERN_IDS || '').split(',').map((x) => x.trim()).filter(Boolean).indexOf(String(memberId)) >= 0;
}


// ── Wunsch erkennen (A-0525, A-0526): „Nimm das Cardio raus“, „Kardiogeräte rausnehmen“, „keine Cardioübungen“, „Tausch die Beinpresse …“ ──
// 19.12. 19:07: Diese Sätze erkannte weder waPlanIntent (nur „Trainingsplan erstellen“) noch der Concierge – sie gingen in den Werte-Weg
// und endeten als „ans Team weiter“. Jetzt geht ein erkannter Änderungswunsch fest an den Aktions-Agenten (Werkzeug plan_aendern erzwungen).
// A-0526 (19.12. 19:44 „Ich will in meinem Trainingsplan keine Cardioübungen haben. Mach die bitte raus.“ → wieder ans Team): die Wortliste kannte
// weder „Kardio“ noch zusammengesetzte Wörter (Cardioübungen, Kardiogeräte, Laufbandübung) noch „löschen/weglassen“; \b trennt kein Wortinnere.
// Der Text ist hier schon umlautfrei (ä→ae …). Cardio-Wörter dürfen Wortanfang sein (cardio\w*), Verben ebenso.
const CARDIO_W = '(?:cardio|kardio|ausdauer|laufband|crosstrainer|cross-trainer|ellipsen\\w*|fahrrad|rad|ergometer|bike|stepper|ruder\\w*|rudern|skillrow|skillmill|treppen\\w*|climb\\w*|joggen|laufen)\\w*';
const RAUS_W = '(?:raus\\w*|weg\\w*|streich\\w*|entfern\\w*|loesch\\w*|kick\\w*|verzicht\\w*|lass\\w*|nehm\\w*|nimm|aender\\w*|tausch\\w*|ersetz\\w*|wechsel\\w*|austausch\\w*|ohne|weniger|kuerzer|kein|keine|keinen|keinem|keiner|nicht\\s+mehr|nicht\\s+(?:drin|dabei|haben)|statt|anstatt|anstelle|lieber)';
const CARDIO_WEG = new RegExp('\\b' + CARDIO_W + '\\b[^.!?]{0,60}\\b' + RAUS_W + '\\b|\\b' + RAUS_W + '\\b[^.!?]{0,60}\\b' + CARDIO_W + '\\b', 'i');
const NEU_PLAN = /\b(?:neuen?|neues|anderen?|frischen?)\s+(?:trainings)?pl[aä]ne?\b|\b(?:erstell|bau|mach|schreib)\w*\s+(?:mir\s+)?(?:einen\s+|nen\s+)?(?:trainings)?plan\b(?!\s*(?:um|anders))/i;
const UEB_W = '(?:uebung\\w*|geraet\\w*|presse|beinpresse|curl\\w*|bank\\w*|squat\\w*|kniebeug\\w*|kreuzheb\\w*|latzug\\w*|rudern|klimmzug\\w*|crunch\\w*|planks?|ausfallschr\\w*|brustpresse|schulterpresse|butterfly|beinstrecker|beinbeuger|bizeps\\w*|trizeps\\w*|bauch\\w*|ruecken\\w*|schulter\\w*|brust\\w*|beine?|po\\b|waden\\w*|arme?)';
const TAUSCH = new RegExp('\\b(?:tausch\\w*|ersetz\\w*|wechsel\\w*|austausch\\w*|streich\\w*|nimm|nehm\\w*|lass\\w*|ersatz|loesch\\w*|entfern\\w*|dazu\\w*|rein\\w*|mehr|weniger|statt|anstatt|anstelle|lieber)\\b[^.!?]{0,60}\\b' + UEB_W + '\\b|\\b' + UEB_W + '\\b[^.!?]{0,40}\\b(?:tausch\\w*|ersetz\\w*|raus\\w*|weg\\w*|streich\\w*|loesch\\w*|entfern\\w*|dazu\\w*|rein\\w*|aendern|statt|lieber)\\b', 'i');
const MEHR_WENIGER = /\b(?:mehr|weniger|nur|staerker|intensiver|laenger|kuerzer|lieber|statt|anstatt|anstelle)\b[^.!?]{0,40}\b(?:kraft\w*|beine?|oberkoerper|unterkoerper|rumpf|bauch|ruecken|po\b|arme?|schulter\w*|brust|uebungen|hantel\w*|cardio\w*|kardio\w*|ausdauer\w*|zeit|minuten|min\b)|\b(?:\d{2})\s*min\w*\b[^.!?]{0,30}\b(?:plan|training)\b|\b(?:plan|training\w*)\b[^.!?]{0,30}\b(?:\d{2})\s*min\w*/i;
const PLAN_BEZUG = /\bpl[aä]n\w*|\btraining\w*|\bprogramm\b|\buebung\w*|\bcardio\w*|\bkardio\w*|\bausdauer\w*|\beinheit\w*/i;
const AENDERN_PLAN = /\b(?:aender\w*|anpass\w*|umbau\w*|abwandel\w*|umstell\w*|ueberarbeit\w*|modifizier\w*|umschreib\w*)\b[^.!?]{0,40}\b(?:pl[aä]n\w*|programm|training\w*)\b|\b(?:pl[aä]n\w*|programm|training\w*)\b[^.!?]{0,40}\b(?:aender\w*|anpass\w*|umbau\w*|abwandel\w*|umstell\w*|anders|ueberarbeit\w*)\b/i;
const FOLGE_FRAGE = /(?:so würde ich deinen plan ändern|so wuerde ich deinen plan aendern|soll ich das so einstellen|was soll ich an deinem plan ändern|was soll ich an deinem plan aendern|was soll an deinem plan anders sein|was soll ich (?:noch )?ändern|was soll ich (?:noch )?aendern|was soll anders sein)/i;
// Reine Wissensfrage („Soll ich Cardio weglassen?“, „Ist Cardio gut?“) ist kein Änderungswunsch – eine Bitte („Kannst du …?“) oder ein Satz
// mit „mein/meinem Plan“ schon.
const BITTE = /^(?:kannst|koenntest|kann|koennt\w*|wuerdest|wuerden|magst|moechtest|schaffst|ist es moeglich|geht es|waere es moeglich|koennen sie|darf ich|kann ich|bitte|nimm|mach|lass|tausch|entfern|loesch|streich)\b/i;
const normDetect = (text) => String(text == null ? '' : text).replace(/ä/gi, 'ae').replace(/ö/gi, 'oe').replace(/ü/gi, 'ue').replace(/ß/g, 'ss').replace(/\s+/g, ' ').trim();   // \b kennt keine Umlaute
function detect(text, history) {
  const t = normDetect(text);
  if (!t || t.length > 400) return false;
  if (/^\s*(?:ja|nein|ne|nee|danke|ok|okay)\b[^a-z]*$/i.test(t)) return false;   // bloßes Ja/Nein/Danke (auch „Nein, danke“)
  if (/\?\s*$/.test(t) && !BITTE.test(t) && !/\bmein\w*\b/i.test(t)) return false;   // Wissensfrage, keine Bitte
  if (NEU_PLAN.test(t) && !CARDIO_WEG.test(t) && !AENDERN_PLAN.test(t)) return false;
  if (CARDIO_WEG.test(t) || AENDERN_PLAN.test(t) || TAUSCH.test(t)) return true;
  if (MEHR_WENIGER.test(t) && PLAN_BEZUG.test(t)) return true;
  // Antwort auf Lenas Änderungs-Rückfrage („Was soll an deinem Plan anders sein?“): kurzer freier Text ohne Knopf
  try {
    const h = Array.isArray(history) ? history : [];
    for (let i = h.length - 1; i >= 0; i--) { if (h[i] && h[i].role === 'assistant') return t.length <= 160 && FOLGE_FRAGE.test(String(h[i].text || '')) && !/^\s*(?:ja|nein|danke|ok)\b/i.test(t); }
  } catch (e) {}
  return false;
}
/** Hat der Text überhaupt mit dem Plan/Training zu tun? (Vorfilter für die KI-Absicht, spart Modellaufrufe) */
function bezug(text) { const t = normDetect(text); return !!t && t.length >= 8 && t.length <= 400 && PLAN_BEZUG.test(t) && !/^\s*(?:ja|nein|ne|nee|danke|ok|okay)\b[^a-z]*$/i.test(t); }

// ── Zweiter Weg (A-0526): KI-Absicht „plan_aendern“ – wenn die Wortliste nichts findet, der Satz aber vom Plan handelt ──
// EIN kurzer Modellaufruf (Werkzeug „absicht“, temperature 0, Zeitlimit WA_PLAN_AENDERN_KI_MS = 4 s). Ohne Modell/Ausfall: false (dann gilt der
// bisherige Weg). Schalter WA_PLAN_AENDERN_KI=0 schaltet den zweiten Weg ab. Keine Nachrichtentexte im Log.
const ABSICHT_SYSTEM = [
  'Du prüfst für Lena, die KI-Assistentin von Fit-Inn Trier, EINE Nachricht eines Mitglieds. Frage: Will das Mitglied an seinem VORHANDENEN Trainingsplan etwas abwandeln?',
  'aendern = true, wenn es am bestehenden Plan etwas raus, rein oder anders haben will: Cardio/Ausdauer/Laufband/Fahrrad weg oder anderes Gerät, Übung raus/dazu/tauschen, mehr oder weniger Zeit, Ganzkörper statt Split (oder umgekehrt), anderer Schwerpunkt (Beine, Oberkörper, Bauch/Rücken), mehr Kraft statt Cardio – auch wenn es nebenbei „Nein“ oder eine Korrektur enthält („Nein, du sollst Cardio aus meinem Plan nehmen“).',
  'aendern = false bei: komplett neuem Plan ohne Bezug auf den jetzigen, Plan nur ansehen/schicken, allgemeinen Trainings- oder Ernährungsfragen, Terminwunsch, Dank, Ja/Nein ohne Inhalt, Beschwerden ohne Planwunsch, Fragen nach Werten.',
  'neu = true nur, wenn ausdrücklich ein ganz neuer Plan gewünscht ist („erstell mir einen neuen Plan“) ohne Änderung am bestehenden.',
  'Antworte NUR über das Werkzeug „absicht“.',
].join('\n');
const ABSICHT_TOOL = { name: 'absicht', description: 'Einordnung: will das Mitglied seinen vorhandenen Trainingsplan ändern?', input_schema: { type: 'object', properties: { aendern: { type: 'boolean' }, neu: { type: 'boolean' } }, required: ['aendern'] } };
function kiOn() { return process.env.WA_PLAN_AENDERN_KI !== '0'; }
function kiMs() { const n = Number(process.env.WA_PLAN_AENDERN_KI_MS); return n > 0 ? Math.max(300, Math.min(15000, n)) : 4000; }
async function absicht(text, history) {
  if (!kiOn() || !bezug(text)) return false;
  let AI; try { AI = require('./ai'); } catch (e) { return false; }
  if (!AI || !AI.hasAI) return false;
  const v = (Array.isArray(history) ? history : []).slice(-3).map((h) => (h.role === 'user' ? 'Mitglied' : 'Lena') + ': ' + String(h.text || '').replace(/\s+/g, ' ').slice(0, 240));
  const msg = (v.length ? 'LETZTE NACHRICHTEN (älteste zuerst):\n' + v.join('\n') + '\n\n' : '') + 'NACHRICHT DES MITGLIEDS:\n' + String(text).replace(/\s+/g, ' ').slice(0, 600);
  const t0 = Date.now(); let timer = null; let r;
  try {
    r = await Promise.race([
      AI.messagesRaw({ system: ABSICHT_SYSTEM, messages: [{ role: 'user', content: msg }], tools: [ABSICHT_TOOL], tool_choice: { type: 'tool', name: 'absicht' }, maxTokens: 80, temperature: 0 }).catch(() => ({ ok: false, error: 'fehler' })),
      new Promise((res) => { timer = setTimeout(() => res({ ok: false, error: 'zeit' }), kiMs()); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
  const tu = r && r.ok && (r.content || []).find((b) => b && b.type === 'tool_use' && b.name === 'absicht');
  const u = tu && tu.input;
  const ja = !!(u && u.aendern === true && u.neu !== true);
  try { console.log('[plan-aendern] ' + JSON.stringify({ ki: r && r.ok ? (ja ? 'aendern' : (u && u.neu === true ? 'neu' : 'nein')) : 'ausfall', ms: Date.now() - t0 })); } catch (e) {}
  return ja;
}

// ── Wunsch je Plan-Schlüssel (nur Plan-Inhalt, keine Person) ──
const KEY = (k) => 'tp:wunsch:' + String(k);
function wunschRein(w) { const o = {}; ['ziel', 'niveau', 'zeit', 'art', 'geraete', 'split', 'tage', 'fokus', 'cardio', 'ohne', 'mit', 'schonend', 'variante', 'basis', 'progression'].forEach((f) => { if (w && w[f] != null && !(Array.isArray(w[f]) && !w[f].length)) o[f] = w[f]; }); return o; }
async function merke(schluessel, w) {
  if (!hasStore || !/^[0-9a-f]{24}$/.test(String(schluessel || '')) || !w) return false;
  try { await redisPipeline([['SET', KEY(schluessel), JSON.stringify(wunschRein(w)), 'EX', String(TTL)]]); return true; } catch (e) { return false; }
}
async function wunschFuer(schluessel) {
  if (!hasStore || !schluessel) return null;
  try { const [v] = await redisPipeline([['GET', KEY(schluessel)]]); return v ? JSON.parse(v) : null; } catch (e) { return null; }
}

// ── Basis-Wunsch aus dem aktuellen Plan ──
const ZIEL_REV = { 'abnehmen': 'abnehmen', 'muskelaufbau': 'muskelaufbau', 'fit gesund': 'fit', 'ruecken starken': 'ruecken' };
const NIV_REV = { 'anfanger': 'a', 'fortgeschritten': 'f', 'profi': 'p' };
const CARDIO_REV = Object.keys(PI.CARDIO_DE).reduce((o, k) => { o[norm(PI.CARDIO_DE[k])] = k; return o; }, {});
function grund(w) { return Object.assign({ art: 'mix', geraete: 'standard', split: 'ganz', fokus: 'rund', cardio: 'bike' }, w); }

/** Name „Fit-Inn · Ziel · Niveau · (Besonderheiten) · 45 Min“ → { w } | { angepasst:true } (Übungswünsche nur über den Speicher) | null */
function ausName(name) {
  const t = String(name || '').split(/\s·\s/).map((x) => x.trim());
  if (t[0] !== 'Fit-Inn' || t.length < 4) return null;
  const ziel = ZIEL_REV[norm(t[1])]; const niveau = NIV_REV[norm(t[2])]; const m = /^(\d{2}) Min$/.exec(t[t.length - 1]);
  if (!ziel || !niveau || !m) return null;
  const w = { ziel, niveau, zeit: Number(m[1]) };
  const bes = t.slice(3, -1).join(', ').split(/,\s*/).filter(Boolean);
  for (const b of bes) {
    const n = norm(b);
    if (/^(angepasst|variante|stufe)/.test(n)) return { angepasst: true, w };
    if (n === 'nur langhantel') w.geraete = 'langhantel'; else if (n === 'nur gerate') w.geraete = 'geraete'; else if (n === 'freihantel') w.geraete = 'freihantel';
    else if (n === 'nur kraft') w.art = 'kraft'; else if (n.indexOf('ober unterkorper split') === 0) w.split = 'ober-unter';
    else if (/^cardio /.test(n) && CARDIO_REV[n.slice(7)]) w.cardio = CARDIO_REV[n.slice(7)];
    else if (/^schwerpunkt oberkorper/.test(n)) w.fokus = 'ober'; else if (/^schwerpunkt beine/.test(n)) w.fokus = 'beine'; else if (/^schwerpunkt bauch/.test(n)) w.fokus = 'rumpf';
    else return null;   // schonend, „Reine Kraft“ usw. → nicht raten
  }
  if (w.split === 'ober-unter') w.tage = 4;
  return { w: grund(w) };
}
/** Katalog-Plan mit Code (Terminal-Pläne) → Wunsch */
function ausCode(code) {
  const r = R.lesen(code); if (!r || r.frage) return null; const a = r.a;
  return grund({ ziel: a.ziel, niveau: a.niveau, zeit: Number(a.zeit), art: a.art === 'kraft' ? 'kraft' : 'mix', fokus: a.fokus || 'rund', split: a.tage === '4' ? 'ober-unter' : 'ganz', tage: a.tage === '4' ? 4 : undefined, geraete: a.geraete === 'ger' ? 'geraete' : 'standard', cardio: a.cardio || 'bike' });
}
/** deps = { KAT: { basis, individuell }, PK } → { w, prog } | { unbekannt: 'trainer'|'angepasst'|'nichts' } */
async function basis(planName, deps) {
  const name = String(planName || '').trim();
  if (!name) return { unbekannt: 'nichts' };
  if (name.indexOf('Fit-Inn') !== 0) return { unbekannt: 'trainer' };   // Pläne von Trainern (oder fremde Namen) fasse ich nicht an
  const PK = deps && deps.PK; const KAT = (deps && deps.KAT) || { basis: [], individuell: [] };
  const lena = PK && PK.liste ? PK.liste().find((e) => e.name === name) : null;
  if (lena) {
    const gespeichert = await wunschFuer(lena.schluessel);
    if (gespeichert) delete gespeichert.basis;   // A-0583: fester Ausgangsplan gilt nur fürs Steigern, eine Änderung baut wie bisher neu
    if (gespeichert) return { w: grund(gespeichert), prog: lena.prog };
  }
  const n = ausName(name);
  if (n && n.angepasst) return { unbekannt: 'angepasst' };
  const kat = (KAT.individuell || []).find((e) => e.name === name);
  if (kat && kat.code) { const w = ausCode(kat.code); if (w) return { w, prog: kat.prog }; }
  if (n) return { w: n.w, prog: ((KAT.basis || []).concat(KAT.individuell || []).find((e) => e.name === name) || lena || {}).prog };
  return { unbekannt: 'trainer' };
}

// ── Übungen per Name im Katalog finden (nie erfinden) ──
function uebungSuchen(text, w) {
  const q = norm(text);
  if (!q || q.length < 3) return { fehlt: true };
  const alle = Object.keys(PI.UEB);
  const treffer = alle.filter((k) => { const n = norm(PI.UEB[k].de); return n === q || n.indexOf(q) >= 0 || (q.indexOf(n) >= 0 && n.length >= 5); });
  const exakt = treffer.filter((k) => norm(PI.UEB[k].de) === q);
  const t = exakt.length ? exakt : treffer;
  if (t.length > 1) {   // gleiche Bezeichnung an anderem Gerät: bei Geräte-Plänen/Anfängern das Biostrength-Gerät
    const f = w && (w.geraete === 'geraete' || w.niveau === 'a') ? t.filter((k) => PI.UEB[k].art === 'Biostrength') : [];
    if (f.length === 1) return { key: f[0] };
    return { mehrere: t.slice(0, 4).map((k) => PI.UEB[k].de + ' (' + (PI.UEB[k].art === 'Langhantel' ? 'Langhantel' : PI.UEB[k].art === 'Freigewicht' ? 'Kurzhanteln' : PI.UEB[k].geraet) + ')') };
  }
  return t.length ? { key: t[0] } : { fehlt: true };
}

function zeitWert(v) { const m = Number(String(v).replace(/\D/g, '')); return m >= 53 ? 60 : m >= 38 ? 45 : m >= 20 ? 30 : null; }

/** Änderungen auf den Basis-Wunsch anwenden → { w, rueckfrage, geht_nicht[] } */
function anwenden(w0, liste) {
  const w = JSON.parse(JSON.stringify(w0)); const ohne = new Set(w.ohne || []); const mit = new Set(w.mit || []);
  const geht_nicht = []; let rueckfrage = null;
  const suche = (name, art) => {
    const s = uebungSuchen(name, w);
    if (s.mehrere) rueckfrage = rueckfrage || 'Welche Übung meinst du genau? ' + s.mehrere.join(' · ');
    else if (!s.key) geht_nicht.push('„' + String(name).slice(0, 40) + '“ gibt es bei uns im Plan-Baukasten nicht');
    else if (art === 'raus') { mit.delete(s.key); ohne.add(s.key); } else { ohne.delete(s.key); mit.add(s.key); }
  };
  for (const a of (Array.isArray(liste) ? liste : []).slice(0, MAX_AENDERUNGEN)) {
    const typ = String(a && a.typ || ''); const wert = a && a.wert != null ? String(a.wert) : ''; const wert2 = a && a.wert2 != null ? String(a.wert2) : '';
    if (TYPEN.indexOf(typ) < 0) { geht_nicht.push('diese Art Änderung kenne ich nicht'); continue; }
    if (typ === 'cardio_aus') w.art = 'kraft';
    else if (typ === 'cardio_geraet') { if (PI.CARDIO.indexOf(wert) >= 0) { w.cardio = wert; w.art = 'mix'; } else geht_nicht.push('dieses Cardio-Gerät gibt es bei uns im Plan nicht'); }
    else if (typ === 'zeit') { const z = zeitWert(wert); if (z) w.zeit = z; else geht_nicht.push('die Trainingsdauer verstehe ich nicht (30, 45 oder 60 Minuten)'); }
    else if (typ === 'split') { if (wert === 'ober-unter' || wert === 'ganz') { w.split = wert; w.tage = wert === 'ober-unter' ? 4 : 2; } else geht_nicht.push('den Aufbau verstehe ich nicht (Ganzkörper oder Ober-/Unterkörper)'); }
    else if (typ === 'fokus') { if (['rund', 'ober', 'beine', 'rumpf'].indexOf(wert) >= 0) w.fokus = wert; else geht_nicht.push('den Schwerpunkt verstehe ich nicht'); }
    else if (typ === 'geraete') { if (PI.GERAETE.indexOf(wert) >= 0) w.geraete = wert; else geht_nicht.push('diese Trainingsart gibt es nicht'); }
    else if (typ === 'uebung_raus') suche(wert, 'raus');
    else if (typ === 'uebung_dazu') suche(wert, 'dazu');
    else if (typ === 'uebung_tausch') { if (!wert || !wert2) rueckfrage = rueckfrage || 'Welche Übung soll raus und welche stattdessen rein?'; else { suche(wert, 'raus'); suche(wert2, 'dazu'); } }
    else geht_nicht.push('Sätze, Wiederholungen, Pausen und Gewichte stelle ich nicht einzeln um');
  }
  if (ohne.size) w.ohne = Array.from(ohne).sort(); else delete w.ohne;
  if (mit.size) w.mit = Array.from(mit).sort(); else delete w.mit;
  return { w, rueckfrage, geht_nicht };
}

const NICHT_MOEGLICH_TEXT = 'Sätze, Wiederholungen, Pausen und Gewichte stelle ich nicht einzeln um – die kommen aus festen Regeln für Ziel und Trainingserfahrung, damit nichts Unpassendes oder Gefährliches drin steckt. Dafür geht ein Trainer gern mit dir den Plan durch (Termin „Trainingsplanung“).';

// ── Wunsch → plan_custom-Form (für den bestehenden Baukasten) ──
function alsEingabe(w) {
  const i = { ziel: w.ziel, niveau: w.niveau, minuten: w.zeit, geraete: w.geraete || 'standard', split: w.split || 'ganz', fokus: w.fokus || 'rund', cardio: w.art === 'kraft' ? 'kein' : (w.cardio || 'bike'), art: w.art === 'kraft' ? 'kraft' : 'mix' };
  if (w.tage) i.tage = w.tage;
  if (w.ohne) i.ohne = w.ohne.slice();
  if (w.mit) i.mit = w.mit.slice();
  if (w.schonend) i.schonend = w.schonend;
  if (w.basis) i.basis = w.basis;   // A-0583 (nur aus lib/planProgression)
  if (w.progression) i.progression = w.progression;
  if (w.variante) i.variante = w.variante;   // A-0557: Änderung an einer Variante behält die Abwechslung
  return i;
}
function namenListe(w) {
  try {
    const n = PI.normieren(alsEingabe(w)); const p = PI.bauen(n); const v = PI.vorschau(n, p);
    return { namen: v.einheiten.reduce((l, e) => l.concat(e.uebungen.map((u) => u.replace(/ \(.*$/, ''))), []), cardio: n.art === 'kraft' ? null : PI.CARDIO_DE[p.cardio], zeit: n.zeit, split: n.split };
  } catch (e) { return null; }
}
/** Unterschiede alt → neu als höchstens 5 kurze Zeilen */
function unterschiede(w0, w1) {
  const a = namenListe(w0); const b = namenListe(w1); if (!a || !b) return [];
  const z = [];
  if (a.cardio !== b.cardio) z.push(!b.cardio ? 'Cardio: fällt weg (nur Kraft)' : (a.cardio ? 'Cardio: ' + b.cardio + ' statt ' + a.cardio : 'Cardio: ' + b.cardio + ' dabei'));
  if (a.zeit !== b.zeit) z.push('Dauer: ' + b.zeit + ' statt ' + a.zeit + ' Minuten');
  if (a.split !== b.split) z.push('Aufbau: ' + (b.split === 'ober-unter' ? 'Oberkörper- und Unterkörper-Tag im Wechsel' : 'Ganzkörper'));
  const neu = b.namen.filter((x) => a.namen.indexOf(x) < 0); const weg = a.namen.filter((x) => b.namen.indexOf(x) < 0);
  if (neu.length) z.push('Neu dabei: ' + neu.slice(0, 4).join(', '));
  if (weg.length) z.push('Nicht mehr dabei: ' + weg.slice(0, 4).join(', '));
  if (!z.length && (w0.fokus !== w1.fokus || w0.geraete !== w1.geraete)) z.push('Auswahl und Reihenfolge der Übungen angepasst');
  return z.slice(0, 5);
}

/**
 * Schritt vor dem Bauen. o = { planName, deps:{KAT,PK}, input:{ aenderungen:[…] } }
 * → { ok:false, text }                       (Rückfrage / geht nicht – Text geht 1:1 ans Mitglied)
 *   { ok:true, input, zeilen[], w0, w1 }     (weiter: bauen, anlegen, Zusammenfassung mit Knöpfen)
 */
async function vorbereiten(o) {
  o = o || {}; const inp = o.input || {};
  const liste = Array.isArray(inp.aenderungen) ? inp.aenderungen : [];
  if (!liste.length) return { ok: false, text: 'Was soll ich an deinem Plan ändern? Zum Beispiel Cardio weglassen, eine Übung tauschen oder dazunehmen, mehr oder weniger Zeit, Ober-/Unterkörper-Aufbau oder ein anderer Schwerpunkt.' };
  const b = await basis(o.planName, o.deps);
  if (b.unbekannt === 'nichts') return { ok: false, text: 'Deinen aktuellen Plan kann ich gerade nicht sehen. Ich kann dir aber gern einen neuen Plan nach deinen Wünschen bauen – oder ein Trainer geht ihn mit dir durch.' };
  if (b.unbekannt === 'trainer') return { ok: false, text: 'Dein aktueller Plan ist ein persönlicher Plan von unserem Team – den fasse ich nicht an. Ich kann dir aber einen neuen Plan nach deinen Wünschen bauen (er ersetzt den alten erst, wenn du Ja sagst), oder du besprichst die Änderung mit einem Trainer.' };
  if (b.unbekannt === 'angepasst') return { ok: false, text: 'Diesen angepassten Plan kenne ich nicht mehr genau genug, um ihn sicher zu ändern. Sag mir kurz Ziel, Erfahrung und Zeit – dann baue ich ihn mit deiner Änderung neu.' };
  const r = anwenden(b.w, liste);
  if (r.rueckfrage) return { ok: false, text: r.rueckfrage };
  const gleich = JSON.stringify(wunschRein(r.w)) === JSON.stringify(wunschRein(b.w));
  if (gleich && r.geht_nicht.length) return { ok: false, text: /einzeln um/.test(r.geht_nicht.join(' ')) ? NICHT_MOEGLICH_TEXT : 'Das kann ich so nicht umsetzen: ' + r.geht_nicht.join('; ') + '.' };
  if (gleich) return { ok: false, text: 'Das ist schon so in deinem Plan – wenn du etwas anderes meinst, schreib mir bitte genauer, was anders sein soll.' };
  const eingabe = alsEingabe(r.w);
  const g = PI.nichtMoeglich(PI.normieren(eingabe));
  if (g) return { ok: false, text: PI.GRUND_TEXT[g] };
  const zeilen = unterschiede(b.w, r.w).slice(0, 4);
  if (!zeilen.length && !r.geht_nicht.length) return { ok: false, text: 'Damit würde sich an deinem Plan nichts ändern – die Übung steht gar nicht darin. Sag mir gern, was anders sein soll.' };
  if (r.geht_nicht.length) zeilen.push('Nicht umgesetzt: ' + r.geht_nicht.join('; ').slice(0, 140));
  return { ok: true, input: eingabe, zeilen: zeilen.slice(0, 5), w0: b.w, w1: r.w, altProg: b.prog || null };
}

/** Text über den Knöpfen (3–5 Zeilen Änderungen) */
function zusammenfassung(plan, zeilen) {
  return 'So würde ich deinen Plan ändern – als neue Version „' + plan + '“:\n' + zeilen.map((z) => '• ' + z).join('\n') + '\n\nDein bisheriger Plan bleibt in unserer Bibliothek unverändert; in deiner Technogym-App ersetzt die neue Version ihn erst nach deinem Ja.';
}

/** Werkzeug-Beschreibung fürs Modell */
const TOOL = {
  name: 'plan_aendern',
  description: 'Ändert den AKTUELLEN Trainingsplan des Mitglieds als neue Version (der alte bleibt unverändert, ersetzt wird erst nach „Ja“). Nutze es, wenn das Mitglied an seinem vorhandenen Plan etwas ändern will: Cardio raus/anderes Cardio-Gerät, Übung tauschen/rausnehmen/dazunehmen, mehr oder weniger Zeit, Ober-/Unterkörper-Aufbau, Schwerpunkt, Trainingsart (Geräte/Freihanteln/Langhantel). Gib nur, was das Mitglied selbst gesagt hat, als feste Änderungstypen – Übungen mit ihrem Namen (wert), bei uebung_tausch raus=wert, rein=wert2. Sätze, Wiederholungen, Pausen und Gewichte einzeln ändern geht NICHT (typ sonstiges). Das Werkzeug zeigt dem Mitglied die Zusammenfassung mit Knöpfen selbst – schreib nichts dazu und erfinde nichts. Für einen komplett neuen Plan nimm plan_custom.',
  input_schema: { type: 'object', properties: {
    aenderungen: { type: 'array', maxItems: MAX_AENDERUNGEN, items: { type: 'object', properties: {
      typ: { type: 'string', enum: TYPEN, description: 'cardio_aus = ohne Cardio · cardio_geraet = wert run|bike|recline|vario|skillrow|climb|skillup · zeit = wert 30|45|60 · split = wert ganz|ober-unter · fokus = wert rund|ober|beine|rumpf · geraete = wert standard|geraete|freihantel|langhantel · uebung_raus/uebung_dazu = wert Übungsname · uebung_tausch = wert raus, wert2 rein · sonstiges = Sätze/Gewichte/Wochentage u. a. (geht nicht)' },
      wert: { type: 'string' }, wert2: { type: 'string' } }, required: ['typ'] } },
  }, required: ['aenderungen'] },
};

module.exports = { detect, bezug, absicht, ABSICHT_SYSTEM, ABSICHT_TOOL, TYPEN, TOOL, NICHT_MOEGLICH_TEXT, MAX_AENDERUNGEN, anyOn, on, merke, wunschFuer, basis, ausName, ausCode, uebungSuchen, anwenden, alsEingabe, unterschiede, vorbereiten, zusammenfassung, KEY };
