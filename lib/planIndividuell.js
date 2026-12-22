'use strict';
// A-0433 (Markus 18.12.2026: „Lena darf gerne individuelle Pläne für Kunden erstellen wie Christopher das gerne hätte.
// Der Plan darf dann offiziell auch in unseren Katalog aufgenommen werden.“)
// Baut aus einem Kundenwunsch (WhatsApp) einen eigenen Plan – NUR aus vorhandenen Bausteinen:
//   • Übungen der MyWellness-Übungsbibliothek, die wir schon kennen (lib/data/mw-uebungen.json: Vorlagen aus unseren
//     angelegten Plänen + Langhantel-Übungen aus der Bibliothekssuche), keine erfundenen Übungen;
//   • Sätze/Wiederholungen/Pausen/Last/Cardio-Zeiten nach lib/planRegeln.js (wie Terminal und die 338 Katalog-Pläne);
//   • Anfänger: nur Biostrength + eigenes Körpergewicht (keine Langhantel, keine Artis) – Regel vom 21.11. (Nachtrag 5).
// Rein lokal, kein Netz, keine Personendaten. Anlegen in MyWellness macht der Dienst auf dem VPS (lib/planKatalog.js).
// Gesundheitsangaben werden hier nie verarbeitet. A-0466: nur der grobe Bereich `schonend` (ruecken/knie/…, nach dem Ja des
// Mitglieds, lib/waPlanBeschwerden) → nur geführte Geräte, belastende Übungen dieser Stelle weg, Hinweis „schmerzfrei“ je Übung.

const crypto = require('node:crypto');
const R = require('./planRegeln');
const ST = require('./planSteigern');   // A-0583: Steigerung + Ausgangsplan mit festem Inhalt
const MW = require('./data/mw-uebungen.json');

const LH = 'Langhantel';
const lh = (de, muster) => ({ de, en: de, geraet: 'Langhantel', art: LH, muster });
// Langhantel-Übungen (wie in der MyWellness-Bibliothek). Keine olympischen Varianten (Umsetzen, Überkopf-Kniebeuge).
const LANGHANTEL = {
  l_bench: lh('Bankdrücken', 'druck'), l_incline: lh('Schrägbankdrücken', 'druck'), l_ohp: lh('Überkopfdrücken', 'druck'),
  l_row: lh('Rudern vorgebeugt', 'zug'), l_curl: lh('Armbeugen', 'arme'), l_triceps: lh('Überkopf-Armstrecken', 'arme'),
  l_squat: lh('Kniebeuge (Back Squat)', 'beine'), l_front: lh('Frontkniebeuge', 'beine'), l_rdl: lh('Kreuzheben mit gestreckten Beinen', 'beine'),
  l_deadlift: lh('Kreuzheben', 'beine'), l_lunge: lh('Ausfallschritt rückwärts', 'beine'), l_hip: lh('Beckenheben (Hip Thrust)', 'beine'),
};
const UEB = Object.assign({}, R.UEBUNGEN, LANGHANTEL);

const ZIEL_DE = { muskelaufbau: 'Muskelaufbau', abnehmen: 'Abnehmen', fit: 'Fit & gesund', ruecken: 'Rücken stärken' };
const NIV_DE = { a: 'Anfänger', f: 'Fortgeschritten', p: 'Profi' };
// A-0435: Trainingsart als Vorliebe – freihantel = Kurz- und Langhantel (+ Eigengewicht), geraete = nur Biostrength,
// standard = gemischt (unser übliches Geräte-Mix wie Terminal/Katalog), langhantel = nur Langhantel (A-0433).
const GERAETE = ['standard', 'langhantel', 'geraete', 'freihantel'];
// A-0435: Cardio-Gerät als Vorliebe – nur Geräte, die es im Studio gibt UND für die es einen MyWellness-Baustein gibt.
const CARDIO_DE = { run: 'Laufband', bike: 'Fahrrad', recline: 'Liegerad', vario: 'Crosstrainer', skillrow: 'Rudergerät', climb: 'Climb', skillup: 'Skill Up' };
const CARDIO = Object.keys(CARDIO_DE).filter((k) => R.CARDIO[k] && MW['c_' + k] && MW['c_' + k].physicalActivityId);
const SPLIT = ['ganz', 'ober-unter'];
// Reihenfolge = Priorität (Grundübungen zuerst). A = Oberkörper, B = Unterkörper, G = Ganzkörper.
const LISTEN = {
  langhantel: {
    A: ['l_bench', 'l_row', 'l_ohp', 'l_incline', 'l_curl', 'l_triceps'],
    // Beintag: je EINE Kniebeuge- und Hüftbeuge-Grundübung, dann Ausfallschritt/Beckenheben; Bauch ohne Gerät (keine Langhantel-Übung dafür).
    B: ['l_squat', 'l_rdl', 'l_lunge', 'l_hip', 'f_crunch', 'l_front'],
    G: ['l_squat', 'l_bench', 'l_row', 'l_rdl', 'l_ohp', 'l_lunge', 'l_hip', 'l_curl', 'l_triceps'],
  },
  geraete: {
    A: ['b_chest', 'b_vert', 'b_shoulder', 'b_lowrow', 'b_pec', 'b_revfly', 'b_armcurl', 'b_armext'],
    B: ['b_legpress', 'b_legcurl', 'b_legext', 'b_lowback', 'b_abdom', 'b_abd', 'b_add'],
    G: ['b_legpress', 'b_chest', 'b_vert', 'b_abdom', 'b_shoulder', 'b_lowrow', 'b_legcurl', 'b_lowback', 'b_legext', 'b_pec'],
  },
  // A-0435: Freihantel = Lang- und Kurzhantel gemischt (Grundübungen mit der Langhantel, Ergänzung mit Kurzhanteln), Bauch ohne Gerät.
  freihantel: {
    A: ['l_bench', 'k_row', 'k_ohp', 'k_incline', 'l_row', 'k_lateral', 'l_curl', 'l_triceps'],
    B: ['l_squat', 'l_rdl', 'k_lunge', 'l_hip', 'f_crunch', 'l_front'],
    G: ['l_squat', 'k_flat', 'k_row', 'l_rdl', 'k_ohp', 'k_lunge', 'f_crunch', 'k_lateral', 'l_curl', 'l_triceps'],
  },
};
// Muster des Schwerpunkts → Übung kommt nach vorn
const FOKUS_MUSTER = { rund: [], ober: ['druck', 'zug', 'arme'], beine: ['beine'], rumpf: ['rumpf'] };

// Wunsch aus dem Werkzeug-Aufruf (Modell) → feste Werte. Unbekanntes fällt auf die Standardwerte zurück.
const SCHEMA = ['wdh_plus', 'wdh_minus'];   // A-0557
function normieren(input) {
  const i = input || {};
  let ziel = String(i.ziel || ''); let art = i.art === 'kraft' ? 'kraft' : 'mix';
  if (ziel === 'kraft') { ziel = 'muskelaufbau'; art = 'kraft'; }
  const niveau = String(i.niveau || '');
  const m = Number(i.minuten);
  const zeit = m >= 53 ? 60 : (m >= 38 ? 45 : 30);
  const geraete = GERAETE.indexOf(i.geraete) >= 0 ? i.geraete : 'standard';
  const split = SPLIT.indexOf(i.split) >= 0 ? i.split : 'ganz';
  const tage = Math.max(2, Math.min(5, Math.round(Number(i.tage) || (split === 'ober-unter' ? 4 : 2))));
  const fokus = ['rund', 'ober', 'beine', 'rumpf'].indexOf(i.fokus) >= 0 ? i.fokus : 'rund';
  // A-0435: „kein" Cardio = nur Kraft; sonst gewähltes Gerät (Standard Fahrrad wie bisher)
  if (i.cardio === 'kein') art = 'kraft';
  const cardio = CARDIO.indexOf(i.cardio) >= 0 ? i.cardio : 'bike';
  const w = { ziel, niveau, zeit, art, geraete, split, tage, fokus, cardio };
  // A-0519: Übungen weglassen/dazunehmen (Planänderung) – nur bekannte Übungen, wie im Terminal höchstens 4 weg / 3 dazu
  const liste = (x, max) => (Array.isArray(x) ? x : []).map(String).filter((k, n, a) => UEB[k] && a.indexOf(k) === n).slice(0, max);
  const ohne = liste(i.ohne, R.MAX_OHNE); const mit = liste(i.mit, R.MAX_MIT).filter((k) => ohne.indexOf(k) < 0);
  if (ohne.length) w.ohne = ohne.sort();
  if (mit.length) w.mit = mit.sort();
  // A-0466: schonend → nur geführte Biostrength-Geräte (keine freien Gewichte, kein Katalog-Mix)
  const MEIDEN = require('./waPlanBeschwerden').MEIDEN;
  if (i.schonend && Object.prototype.hasOwnProperty.call(MEIDEN, i.schonend)) { w.schonend = i.schonend; w.geraete = 'geraete'; }
  // A-0557: Abwechslung zum letzten Plan (setzt nur lib/planVariation) – getrennt von den Übungswünschen des Mitglieds
  const v = i.variante || null;
  if (v) {
    const raus = liste(v.raus, 40).filter((k) => mit.indexOf(k) < 0).sort(); const schema = SCHEMA.indexOf(v.schema) >= 0 ? v.schema : '';
    if (raus.length || schema) { w.variante = {}; if (raus.length) w.variante.raus = raus; if (schema) w.variante.schema = schema; }
  }
  // A-0583: Steigern (setzt nur lib/planProgression) – fester Ausgangsplan und/oder Schritte je Übung
  const bp = i.basis ? ST.basisPlan(i.basis) : null;
  if (bp) { Object.assign(w, { basis: String(i.basis), ziel: bp.ziel, niveau: bp.niveau, zeit: bp.zeit, art: bp.art, cardio: bp.cardio, geraete: 'standard' }, bp.einheiten.length > 1 ? { split: 'ober-unter', tage: 4 } : { split: 'ganz' }); ['ohne', 'mit', 'schonend', 'variante'].forEach((f) => { delete w[f]; }); }
  const steigern = ST.saubern(i.progression); if (steigern) w.progression = steigern;
  return w;
}

// Was geht nicht? → Grund-Schlüssel, sonst null.
function nichtMoeglich(w) {
  if (!ZIEL_DE[w.ziel]) return 'ziel';
  if (!NIV_DE[w.niveau]) return 'niveau';
  if (w.niveau === 'a' && (w.geraete === 'langhantel' || w.geraete === 'freihantel')) return 'anfaenger_freigewicht';
  if (w.niveau === 'a' && w.split === 'ober-unter') return 'anfaenger_split';
  if (w.split === 'ober-unter' && w.zeit < 45) return 'split_zeit';
  return null;
}
const GRUND_TEXT = {
  ziel: 'Mir fehlt noch dein Ziel (Muskelaufbau, Abnehmen, Fit & gesund oder Rücken stärken).',
  niveau: 'Mir fehlt noch, wie viel Trainingserfahrung du hast (Anfänger, Fortgeschritten, Profi).',
  anfaenger_freigewicht: 'Mit freien Gewichten (Lang- oder Kurzhantel) plane ich erst ab „Fortgeschritten“ – für den Einstieg nutzen wir die Biostrength-Geräte und dein eigenes Körpergewicht, weil die Technik dort sicher geführt wird. Wenn du schon Erfahrung mit freien Gewichten hast, sag mir einfach „Fortgeschritten“. Oder buch dir einen Termin „Trainingsplanung“, dann zeigt dir ein Trainer die Technik.',
  anfaenger_split: 'Für den Einstieg baue ich dir einen Ganzkörper-Plan (2–3× pro Woche) – ein Split lohnt sich erst ab „Fortgeschritten“.',
  split_zeit: 'Für einen Ober-/Unterkörper-Split brauchst du mindestens 45 Minuten pro Training. Soll ich mit 45 oder 60 Minuten planen?',
};

// Fokus-Übungen nach vorn, sonst Prioritätsreihenfolge.
function sortiert(keys, fokus) {
  const m = FOKUS_MUSTER[fokus] || [];
  if (!m.length) return keys.slice();
  return keys.filter((k) => m.indexOf(UEB[k].muster) >= 0).concat(keys.filter((k) => m.indexOf(UEB[k].muster) < 0));
}

// Terminal-/Katalog-Antworten (planRegeln) für 'standard' (gemischt)
function regelAntworten(w) { return { ziel: w.ziel, niveau: w.niveau, zeit: String(w.zeit), art: w.art, fokus: w.fokus, tage: w.split === 'ober-unter' ? '4' : '2', geraete: w.niveau === 'a' ? 'ger' : 'mix', cardio: w.cardio }; }
// Plan bauen. 'standard' (gemischt) = Terminal-/Katalog-Logik (planRegeln.planBauen) – A-0435 mit gewähltem Cardio-Gerät.
function bauen(w) { return ST.anwenden(ohneSteigerung(w), w); }
function ohneSteigerung(w) { return (w.basis && ST.basisPlan(w.basis)) || wiederholungen(bauenRoh(w), w); }   // A-0583
// A-0557: 2 Wiederholungen mehr/weniger bei gleichem Gewicht (Sätze, Pausen, Dauer bleiben). Mehr nur mit Reserve: höchstens
// 95 % dessen, was bei dieser Wiederholungszahl geht (gleiche Formel wie in kraft()); Grenzen 6–15 aus planRegeln.pruefen.
function wiederholungen(p, w) {
  const s = w.variante && w.variante.schema; if (!s) return p;
  const reserve = (e, n) => !e.last || e.last / (1.0278 - 0.0278 * n) <= 95;
  const um = (e) => { const n = s === 'wdh_plus' ? e.wdh + 2 : e.wdh - 2; return n < 6 || n > 15 || (s === 'wdh_plus' && !reserve(e, n)) ? e : Object.assign({}, e, { wdh: n }); };
  return Object.assign({}, p, { einheiten: p.einheiten.map((e) => Object.assign({}, e, { uebungen: e.uebungen.map(um) })) });
}
function bauenRoh(w) {
  const vRaus = (w.variante && w.variante.raus) || [];   // A-0557
  if (w.geraete === 'standard') return R.planBauen(regelAntworten(w), { ohne: (w.ohne || []).concat(vRaus), mit: w.mit || [] });
  const a = { ziel: w.ziel, niveau: w.niveau, zeit: String(w.zeit), art: w.art, fokus: w.fokus, tage: w.split === 'ober-unter' ? '4' : '2', geraete: 'mix', cardio: w.cardio };
  const raus = w.schonend ? require('./waPlanBeschwerden').MEIDEN[w.schonend] : [];   // A-0466
  const L0 = LISTEN[w.geraete];
  const weg = raus.concat(w.ohne || [], vRaus);   // A-0519: Wunsch „ohne …“ gilt zusätzlich zur Schonung
  const ohne = (l) => l.filter((k) => weg.indexOf(k) < 0);
  // A-0519: „dazu“ = nach vorn in die passende Einheit (A: Druck/Zug/Arme, B: Beine/Rumpf, G: alle), nur wenn die Trainingsart sie kennt
  const dazu = (t, l) => { const m = (w.mit || []).filter((k) => LISTEN[w.geraete].A.concat(LISTEN[w.geraete].B, LISTEN[w.geraete].G).indexOf(k) >= 0 && (t === 'G' || (t === 'A' ? ['druck', 'zug', 'arme'] : ['beine', 'rumpf']).indexOf(UEB[k].muster) >= 0)); return m.concat(l.filter((k) => m.indexOf(k) < 0)); };
  // Ganzkörper braucht je ein Bein-, Druck- und Zug-Gerät: fehlt die erste Übung eines Musters, rückt die nächste nach vorn
  const kern = (l) => { const v = ['beine', 'druck', 'zug'].map((m) => l.find((k) => UEB[k].muster === m)).filter(Boolean); return v.concat(l.filter((k) => v.indexOf(k) < 0)); };
  const L = weg.length || (w.mit || []).length ? { A: dazu('A', ohne(L0.A)), B: dazu('B', ohne(L0.B)), G: kern(dazu('G', ohne(L0.G))) } : L0;
  const einheiten = w.split === 'ober-unter'
    ? ['A', 'B'].map((t) => R.einheit(t, sortiert(L[t], w.fokus), a, w.zeit, UEB))
    : [R.einheit('A', sortiert(L.G, w.fokus), a, w.zeit, UEB)];
  return { ziel: w.ziel, niveau: w.niveau, zeit: w.zeit, cardio: w.cardio, einheiten };
}

function pruefen(p) {
  const f = R.pruefen(p, UEB);
  for (const e of p.einheiten) for (const x of e.uebungen) if (!MW[x.key] || !MW[x.key].physicalActivityId) f.push('keine MyWellness-Übung: ' + x.key);
  return f;
}

// Gleicher Inhalt → gleicher Schlüssel (Doppelte vermeiden).
function schluessel(p) {
  const roh = R.schluessel(p) + '|' + p.einheiten.map((e) => e.tag).join(',') + (p.warm ? '|' + p.warm + '|' + p.cardioHinweis : '');   // A-0583: warm/Hinweis nur bei festem Ausgangsplan
  return crypto.createHash('sha256').update(roh).digest('hex').slice(0, 24);
}

function besonderheit(w) {
  const t = [];
  if (w.progression) t.push('Stufe ' + crypto.createHash('sha256').update(JSON.stringify([w.basis || '', w.progression, w.variante || '', w.ohne || [], w.mit || []])).digest('hex').slice(0, 4));   // A-0583
  // A-0557: ganz vorn, weil die Lese-Brücke lange Namen abschneidet – sonst wären zwei Varianten nicht zu unterscheiden
  if (w.variante) t.push('Variante ' + crypto.createHash('sha256').update(JSON.stringify([w.variante, w.ohne || [], w.mit || []])).digest('hex').slice(0, 4));
  if (w.geraete === 'langhantel') t.push('Nur Langhantel');
  if (w.geraete === 'geraete') t.push('Nur Geräte');
  if (w.geraete === 'freihantel') t.push('Freihantel');
  if (w.split === 'ober-unter') t.push('Ober-/Unterkörper-Split');
  if (w.art === 'kraft') t.push('Nur Kraft');
  else if (w.cardio && w.cardio !== 'bike') t.push('Cardio ' + CARDIO_DE[w.cardio]);   // A-0435 (Fahrrad = bisheriger Standard, ohne Zusatz)
  if (w.schonend) t.push(w.schonend === 'allgemein' ? 'Schonend' : ({ ruecken: 'Rücken', nacken: 'Nacken', schulter: 'Schulter', knie: 'Knie', huefte: 'Hüft' }[w.schonend] + 'schonend'));   // A-0466
  if ((w.ohne || w.mit) && !w.variante) t.push('Angepasst ' + crypto.createHash('sha256').update((w.ohne || []).join(',') + '|' + (w.mit || []).join(',')).digest('hex').slice(0, 4));   // A-0519 Versionshinweis
  if (w.fokus !== 'rund') t.push({ ober: 'Schwerpunkt Oberkörper', beine: 'Schwerpunkt Beine & Po', rumpf: 'Schwerpunkt Bauch & Rücken' }[w.fokus]);
  return t.join(', ');
}
// Namensschema (A-0433): „Fit-Inn · <Ziel> · <Niveau> · <Besonderheit> · <Min>“
function planName(w) { return ['Fit-Inn', ZIEL_DE[w.ziel], NIV_DE[w.niveau], besonderheit(w), w.zeit + ' Min'].filter(Boolean).join(' · ').slice(0, 120); }

// ── MyWellness-Speicherform (wie A-0100 vorlage.mjs, damit Felder/Prüfregeln gleich bleiben) ──
const kopie = (x) => JSON.parse(JSON.stringify(x));
const sd = (n, um, v) => ({ um, toExhaustion: false, name: n, value: v, n, v });
function kraft(e, i, schonend) {
  const x = kopie(MW[e.key]); const d = x.physicalActivityData; const st = [sd('IsoReps', 'Reps', e.wdh)];
  if (e.last !== null && d.workloadsTypes === 'Relative') st.push(sd('Perc1RmRep', 'Perc1Rm', e.last), sd('Perc1Rm', 'Perc1Rm', Math.min(100, Math.round(e.last / (1.0278 - 0.0278 * e.wdh)))));
  if (d.strategy === 'Free') st.push(sd('PaceLevel', 'Number', 2));
  st.push(sd('RestTime', 'Sec', e.pause));
  d.steps = Array.from({ length: e.saetze }, (_, position) => ({ position, stepData: kopie(st), extData: {}, target: 'IsoReps' }));
  const n = []; if (e.seite || e.key === 'l_lunge') n.push('Wiederholungen je Seite'); if (i < 2) n.push('vorher 1 leichter Aufwärmsatz');
  if (UEB[e.key].art === LH && i === 0) n.push('Technik sauber vor Gewicht');
  if (schonend) n.push('nur schmerzfrei, Gewicht vorsichtig steigern');   // A-0466
  if (n.length) x.notes = n.join(' · ');
  return x;
}
function cardio(k, min, notes) { const x = kopie(MW['c_' + k]); x.notes = notes; for (const s of x.physicalActivityData.steps[0].stepData) if (s.n === 'Duration') s.value = s.v = min; return x; }
const TAGNAME = { A: 'Oberkörper', B: 'Unterkörper' };
function vorlage(w, p) {
  const mehr = p.einheiten.length > 1;
  const workoutSessions = p.einheiten.map((e, i) => {
    const l = [cardio(p.warm || p.cardio, 5, 'locker, Aufwärmen'), ...e.uebungen.map((x, j) => kraft(x, j, !!w.schonend)), ...(e.cardioMin ? [cardio(p.cardio, e.cardioMin, p.cardioHinweis || 'locker bis mittel, gleichmäßig')] : []), ...(e.dehnen ? [kopie(MW.s_quad), kopie(MW.s_calf)] : [])];
    l.forEach((x, j) => { x.position = j + 1; });
    return { name: mehr ? ('Tag ' + e.tag + ' · ' + TAGNAME[e.tag]) : 'Trainingseinheit 1', position: i + 1, sessionType: 'Generic', physicalActivities: l, physicalActivitiesGroups: [], physicalActivitiesPhases: [{ name: 'Phase 1', positions: l.map((x) => x.position) }] };
  });
  return { expertiseLevelType: { a: 'Beginner', f: 'Intermediate', p: 'Advanced' }[w.niveau], expirationMode: 'ByWeeks', expirationValue: 6, targetWorkoutPerWeek: w.tage >= 4 ? 'FourWeekOrMore' : 'FromTwoToThreeWeek', workloadsType: 'Relative', workoutRotationModeType: 'Cyclical', workoutSessions, workoutSessionsDeleted: [] };
}

// Lesbare Vorschau (Trainer-Hinweis, Bericht, Mitglied)
function vorschau(w, p) {
  return {
    name: planName(w), ziel: ZIEL_DE[w.ziel], niveau: NIV_DE[w.niveau], minuten: w.zeit, aufwaermen: CARDIO_DE[p.warm || p.cardio] || 'Fahrrad',
    tage: w.split === 'ober-unter' ? (w.tage + '× pro Woche, Tag A und Tag B im Wechsel') : '2–3× pro Woche',
    einheiten: p.einheiten.map((e) => ({
      tag: p.einheiten.length > 1 ? ('Tag ' + e.tag + ' · ' + TAGNAME[e.tag]) : 'Ganzkörper',
      minuten: e.min + '–' + e.max,
      cardio: e.cardioMin ? (CARDIO_DE[p.cardio] + ' ' + e.cardioMin + ' Min') : null,
      uebungen: e.uebungen.map((x) => { const u = UEB[x.key]; return u.de + (u.art === LH ? ' (Langhantel)' : u.art === 'Freigewicht' ? ' (Kurzhanteln)' : ' (' + u.geraet + ')') + ' ' + x.saetze + '×' + x.wdh + (x.last ? (', ' + x.last + ' %') : '') + ', Pause ' + x.pause + ' s'; }),
    })),
  };
}
function vorschauText(v) {
  const l = [v.name, v.ziel + ' · ' + v.niveau + ' · ' + v.minuten + ' Min · ' + v.tage];
  v.einheiten.forEach((e) => {
    l.push('', e.tag + ' (' + e.minuten + ' Min): 5 Min Aufwärmen (' + (v.aufwaermen || 'Fahrrad') + ')' + (e.cardio ? ', am Ende ' + e.cardio : ''));
    e.uebungen.forEach((u, i) => l.push((i + 1) + '. ' + u));
  });
  return l.join('\n');
}
// Kurzform fürs Mitglied (WhatsApp): je Einheit nur die Übungsnamen
function kurzText(v) { return v.einheiten.map((e) => e.tag + ': ' + e.uebungen.map((u) => u.replace(/ \(.*$/, '')).join(', ')).join('\n'); }

// A-0466: kurzer Satz zum schonenden Plan (Mitglied)
const SCHONEND_TEXT = 'Weil du Beschwerden hast, habe ich nur geführte Geräte genommen und Übungen weggelassen, die die Stelle stark belasten. Gewicht immer nur so, dass es schmerzfrei geht.';
// Wunsch → { ok, w, p, name, schluessel, body, vorschau } | { ok:false, grund, text } | { ok:true, katalog:true, w } (ohne Sonderwunsch)
function erstellen(input) {
  const w = normieren(input);
  const g = nichtMoeglich(w);
  if (g) return { ok: false, grund: g, text: GRUND_TEXT[g] };
  // Gemischt mit Fahrrad = genau unser Katalog-Plan → vorhandenen nehmen (keine Doppelten). A-0435: anderes Cardio-Gerät
  // bzw. ohne Katalog-Gegenstück (katalogFehlt) → selbst bauen wie die Katalog-Pläne, nur mit dem gewünschten Gerät.
  if (w.geraete === 'standard' && w.cardio === 'bike' && !(w.ohne || w.mit || w.variante || w.progression || w.basis) && !(input && input.katalogFehlt)) return { ok: true, katalog: true, w };   // schonend: nie (geraete)
  let p = bauen(w); let f = w.progression || w.basis ? ST.pruefen(p, ohneSteigerung(w)) : pruefen(p);
  // 60 Min lassen sich mit wenigen Übungen (z. B. nur Langhantel, nur Kraft) nicht füllen → ehrlich auf 45 Min planen statt strecken.
  if (f.length && !w.basis && !w.progression && w.zeit === 60 && f.every((x) => x === 'Dauer')) { const w45 = Object.assign({}, w, { zeit: 45 }); const p45 = bauen(w45); const f45 = pruefen(p45); if (!f45.length) { w.zeit = 45; w.gekuerzt = true; p = p45; f = f45; } }
  if (f.length) return { ok: false, grund: 'regeln', text: 'Diesen Wunsch kann ich mit unseren Regeln nicht sauber bauen – ein Trainer stellt ihn dir gern persönlich zusammen (Termin „Trainingsplanung“).', fehler: f };
  const v = vorschau(w, p);
  return { ok: true, w, p, name: v.name, schluessel: schluessel(p), body: vorlage(w, p), vorschau: v, hinweis: [w.schonend ? SCHONEND_TEXT : '', w.gekuerzt ? 'Mit diesen Übungen kommt eine Einheit auf gut 45 Minuten – mehr wäre nur künstlich gestreckt, deshalb plane ich 45 Minuten.' : ''].filter(Boolean).join('\n\n') || null };
}

// Alle erlaubten MyWellness-Übungs-IDs (der Dienst nimmt nur diese an)
function erlaubteIds() { return Object.keys(MW).filter((k) => k[0] !== '_').map((k) => MW[k].physicalActivityId); }

module.exports = { SCHONEND_TEXT, CARDIO, CARDIO_DE, LISTEN, LANGHANTEL, UEB, GERAETE, SPLIT, GRUND_TEXT, ZIEL_DE, NIV_DE, normieren, nichtMoeglich, bauen, pruefen, schluessel, planName, besonderheit, vorlage, vorschau, vorschauText, kurzText, erstellen, erlaubteIds };
