'use strict';
// A-0339: Kopie der Plan-Regeln vom Infoterminal (infoterminal/app/individuell/regeln.js, A-0100),
// nur von ES-Modul auf CommonJS umgestellt – Inhalt unverändert. Daraus entstanden die 284 „Mein Plan“-
// Programme in MyWellness (lib/data/trainingsplaene.json). Ändert sich das Terminal, hier nachziehen
// (tests/wa-trainingsplan.test.js prüft, dass jeder Code einen angelegten Plan hat).
// A-0100: Regeln für „Mein Plan“. Nur feste Regeln, keine KI, keine Personendaten, kein Netz.
// Übungen, Sätze und Cardio-Zeiten stammen aus den 54 + 15 vorhandenen Plänen (plaene54.py, A-0098).
const B = 'Biostrength', G = 'Gerät', K = 'Freigewicht', F = 'Körpergewicht';
const u = (de, en, geraet, art, muster) => ({ de, en, geraet, art, muster });
const UEBUNGEN = {
  b_legpress: u('Beinpresse', 'Leg press', 'Leg Press Biostrength', B, 'beine'), b_legcurl: u('Beinbeuger', 'Leg curl', 'Leg Curl Biostrength', B, 'beine'),
  b_legext: u('Beinstrecker', 'Leg extension', 'Leg Extension Biostrength', B, 'beine'), b_abd: u('Beinabduktion', 'Hip abduction', 'Abductor Biostrength', B, 'beine'), b_add: u('Beinadduktion', 'Hip adduction', 'Adductor Biostrength', B, 'beine'),
  b_chest: u('Brustdrücken', 'Chest press', 'Chest Press Biostrength', B, 'druck'), b_shoulder: u('Schulterdrücken', 'Shoulder press', 'Shoulder P. Biostrength', B, 'druck'), b_pec: u('Butterfly', 'Chest fly', 'Pectoral Biostrength', B, 'druck'),
  b_vert: u('Zug von oben', 'Vertical pull', 'Vertical Tr. Biostrength', B, 'zug'), b_lowrow: u('Rudern sitzend', 'Low row', 'Low Row Biostrength', B, 'zug'), b_revfly: u('Reverse Fly', 'Reverse fly', 'Reverse Fly Biostrength', B, 'zug'),
  b_lowback: u('Rückenstreckung', 'Back extension', 'Lower Back Biostrength', B, 'rumpf'), b_abdom: u('Crunch', 'Abdominal crunch', 'Total Abdom. Biostrength', B, 'rumpf'),
  b_armext: u('Armstreckung', 'Arm extension', 'Arm Extension Biostrength', B, 'arme'), b_armcurl: u('Armbeugung', 'Arm curl', 'Arm Curl Biostrength', B, 'arme'),
  a_lat: u('Latzug', 'Lat pulldown', 'Lat Machine Artis', G, 'zug'), a_rotary: u('Rumpfrotation', 'Torso rotation', 'Rotary Torso Artis', G, 'rumpf'),
  k_lunge: u('Ausfallschritt, abwechselnd', 'Alternating lunge', 'Kurzhanteln', K, 'beine'), k_row: u('Rudern einarmig', 'One-arm row', 'Kurzhanteln', K, 'zug'), k_incline: u('Brustdrücken Schrägbank', 'Incline press', 'Kurzhanteln', K, 'druck'),
  k_flat: u('Brustdrücken Flachbank', 'Flat press', 'Kurzhanteln', K, 'druck'), k_ohp: u('Überkopfdrücken sitzend', 'Seated overhead press', 'Kurzhanteln', K, 'druck'), k_lateral: u('Seitheben', 'Lateral raise', 'Kurzhanteln', K, 'druck'),
  f_bridge: u('Beckenheben', 'Hip bridge', 'Freie Übung', F, 'beine'), f_crunch: u('Crunch gerade, Füße aufgestellt', 'Floor crunch', 'Freie Übung', F, 'rumpf'),
};
const SEITE = new Set(['k_lunge', 'k_row']);
const ZIELE = ['muskelaufbau', 'abnehmen', 'fit', 'ruecken'];
const CARDIO = { bike: 'Bike', run: 'Run', recline: 'Recline', vario: 'Vario', skillrow: 'Skillrow', climb: 'Climb', skillup: 'Skill Up' };
// Vorab-Fragen. Geräte-Mix und Cardio-Gerät stehen fest (Wunsch dazu: „Noch genauer anpassen“).
const FRAGEN = ['ziel', 'niveau', 'tage', 'zeit', 'art', 'fokus'];
const FOKUS = ['rund', 'ober', 'beine', 'rumpf'];
const GRUND = (a) => ({ ...a, geraete: a.niveau === 'a' ? 'ger' : 'mix', cardio: 'bike' });
const fokusCache = new Map();
// Nur Schwerpunkte anbieten, die den Plan wirklich verändern
function fokusWirksam(a) {
  const c = [a.ziel, a.niveau, a.tage, a.zeit, a.art].join('.');
  if (!fokusCache.has(c)) { const da = new Set(); fokusCache.set(c, FOKUS.filter((f) => { const k = schluessel(planBauen(GRUND({ ...a, fokus: f }))); if (da.has(k)) return false; da.add(k); return true; })); }
  return fokusCache.get(c);
}
function optionen(frage, a) {
  switch (frage) {
    case 'ziel': return ZIELE;
    case 'niveau': return ['a', 'f', 'p'];
    case 'tage': return a.niveau !== 'a' && a.ziel === 'muskelaufbau' ? ['2', '4'] : ['2']; // '2' = 2–3 Tage (gleicher Plan)
    case 'zeit': return a.tage === '4' ? ['45', '60'] : ['30', '45', '60'];
    case 'art': return ['mix', 'kraft'];
    case 'fokus': return fokusWirksam(a);
    default: return [];
  }
}
// code 'fit.a.45…' → Antworten + nächste Frage; Fragen mit nur einer Antwort werden übersprungen. null = ungültig
function lesen(code) {
  const t = code ? code.split('.') : []; const a = {}; let i = 0; let sichtbar = 0;
  for (const f of FRAGEN) {
    const o = optionen(f, a);
    if (o.length === 1) { a[f] = o[0]; continue; }
    if (i >= t.length) return { a, frage: f, nr: sichtbar + 1 };
    if (!o.includes(t[i])) return null;
    a[f] = t[i++]; sichtbar += 1;
  }
  return i === t.length ? { a: GRUND(a), frage: null, nr: sichtbar } : null;
}
const alleCodes = () => { const aus = []; const lauf = (c) => { const r = lesen(c); if (!r.frage) { aus.push(c); return; } for (const o of optionen(r.frage, r.a)) lauf(c ? `${c}.${o}` : o); }; lauf(''); return aus; };

// ---------- Freie Wünsche (Live-Teil) ----------
const MINUTEN = [30, 35, 40, 45, 50, 55, 60];
const MAX_OHNE = 4; const MAX_MIT = 3;
// Übungen, die bei diesen Antworten überhaupt in Frage kommen (Anfänger: nur Biostrength/Eigengewicht)
const erlaubt = (a) => Object.keys(UEBUNGEN).filter((k) => { const art = UEBUNGEN[k].art; return a.niveau === 'a' ? art === B || (art === F && a.geraete !== 'ger') || k === 'f_bridge' : a.geraete !== 'ger' || (art !== K && art !== F); });
// '<code>~g=ger~c=run~m=40~o=b_pec,k_row~l=b_abd' ↔ Wunsch. Streng: jedes unbekannte Zeichen → null
function wunschLesen(text) {
  if (typeof text !== 'string' || text.length > 160 || !/^[a-z0-9_.,=~]+$/.test(text)) return null;
  const [code, ...t] = text.split('~'); const r = lesen(code); if (!r || r.frage) return null;
  const w = { code, g: r.a.geraete, c: r.a.cardio, m: Number(r.a.zeit), o: [], l: [] }; const da = new Set();
  for (const x of t) {
    const m = /^([gcmol])=([a-z0-9_,]+)$/.exec(x); if (!m || da.has(m[1])) return null; da.add(m[1]); const [, k, v] = m;
    if (k === 'g') { if (r.a.niveau === 'a' || !['ger', 'mix'].includes(v)) return null; w.g = v; }
    else if (k === 'c') { if (r.a.art === 'kraft' || !Object.prototype.hasOwnProperty.call(CARDIO, v)) return null; w.c = v; }
    else if (k === 'm') { if (!MINUTEN.includes(Number(v)) || String(Number(v)) !== v || (r.a.tage === '4' && Number(v) < 45)) return null; w.m = Number(v); }
    else { const l = v.split(','); if (new Set(l).size !== l.length || l.length > (k === 'o' ? MAX_OHNE : MAX_MIT) || l.some((y) => !Object.prototype.hasOwnProperty.call(UEBUNGEN, y))) return null; w[k] = l; }
  }
  if (w.o.some((k) => w.l.includes(k))) return null;
  const a = { ...r.a, geraete: w.g, cardio: w.c, zeit: String(w.m) }; const ok = new Set(erlaubt(a));
  if (w.l.some((k) => !ok.has(k))) return null;
  return { w, basis: r.a, a, wunsch: { ohne: w.o, mit: w.l } };
}
// Eindeutige Schreibweise (gleicher Wunsch → gleicher Text)
function wunschText(w) {
  const r = lesen(w.code); const t = [w.code];
  if (w.g !== r.a.geraete) t.push(`g=${w.g}`); if (w.c !== r.a.cardio) t.push(`c=${w.c}`); if (w.m !== Number(r.a.zeit)) t.push(`m=${w.m}`);
  if (w.o.length) t.push(`o=${[...w.o].sort().join(',')}`); if (w.l.length) t.push(`l=${[...w.l].sort().join(',')}`);
  return t.join('~');
}

const LISTE = {
  muskelaufbau: { a: ['b_legpress', 'b_chest', 'b_vert', 'b_abdom', 'b_shoulder', 'b_lowrow', 'b_legcurl', 'b_legext', 'b_pec'], f: ['b_legpress', 'b_chest', 'a_lat', 'b_abdom', 'k_incline', 'k_row', 'k_ohp', 'b_legcurl', 'b_armcurl', 'b_armext'], p: ['k_lunge', 'k_flat', 'a_lat', 'b_abdom', 'k_row', 'k_ohp', 'b_legpress', 'k_incline', 'b_legcurl', 'k_lateral', 'b_armext'] },
  abnehmen: { a: ['b_legpress', 'b_chest', 'b_vert', 'b_abdom', 'b_legcurl', 'b_lowrow', 'f_bridge', 'b_shoulder', 'b_legext'], f: ['b_legpress', 'b_chest', 'a_lat', 'f_crunch', 'k_lunge', 'k_row', 'b_shoulder', 'b_legcurl', 'b_lowback', 'b_legext', 'b_abd'], p: ['k_lunge', 'k_flat', 'k_row', 'b_abdom', 'b_legpress', 'k_ohp', 'a_lat', 'b_legcurl', 'b_lowback', 'b_legext', 'b_abd'] },
  fit: { a: ['b_legpress', 'b_chest', 'b_vert', 'b_abdom', 'b_lowback', 'b_legcurl', 'b_legext', 'f_bridge', 'b_lowrow'], f: ['b_legpress', 'b_chest', 'a_lat', 'b_abdom', 'k_lunge', 'k_lateral', 'b_lowback', 'b_abd', 'b_lowrow'], p: ['k_lunge', 'k_flat', 'k_row', 'b_abdom', 'k_ohp', 'a_lat', 'b_legpress', 'b_lowback', 'b_legcurl'] },
  ruecken: { a: ['b_lowback', 'b_vert', 'b_legpress', 'b_chest', 'b_abdom', 'b_revfly', 'b_lowrow', 'f_bridge', 'b_legcurl', 'b_legext'], f: ['b_lowback', 'a_lat', 'b_legpress', 'b_chest', 'b_abdom', 'b_lowrow', 'k_row', 'b_revfly', 'a_rotary', 'f_bridge'], p: ['b_lowback', 'a_lat', 'b_legpress', 'b_chest', 'b_abdom', 'k_row', 'b_lowrow', 'b_revfly', 'f_bridge', 'a_rotary'] },
};
const TAG = { A: ['b_chest', 'a_lat', 'k_incline', 'b_lowrow', 'b_shoulder', 'b_armext', 'b_armcurl', 'k_lateral', 'b_pec', 'b_revfly'], B: ['b_legpress', 'b_legcurl', 'b_lowback', 'b_abdom', 'b_legext', 'f_bridge', 'b_abd', 'b_add', 'a_rotary'] };
const stufe = (z) => (z < 38 ? 30 : z < 53 ? 45 : 60); // freie Minuten → nächste geprüfte Stufe
const EXTRA = { rund: [], ober: ['b_shoulder', 'b_lowrow', 'b_pec'], beine: ['b_legcurl', 'b_legext', 'b_abd'], rumpf: ['b_lowback', 'b_abdom', 'a_rotary'] };
const ERSATZ = { k_lunge: 'b_legpress', k_row: 'b_lowrow', k_incline: 'b_pec', k_flat: 'b_chest', k_ohp: 'b_shoulder', k_lateral: 'b_shoulder', f_crunch: 'b_abdom', f_bridge: 'b_abd' };
const PAR = { muskelaufbau: { a: [2, 12, 60], f: [3, 10, 75], p: [4, 8, 90] }, abnehmen: { a: [2, 15, 30], f: [3, 12, 30], p: [3, 15, 30] }, fit: { a: [2, 12, 60], f: [3, 12, 45], p: [3, 10, 60] }, ruecken: { a: [2, 12, 60], f: [3, 12, 45], p: [3, 12, 60] } };
const LAST = { a: 55, f: 65, p: 75 };
const CARDIOZEIT = { muskelaufbau: { 30: 5, 45: 8, 60: 10 }, abnehmen: { 30: 10, 45: 15, 60: 20 }, fit: { 30: 8, 45: 10, 60: 15 }, ruecken: { 30: 8, 45: 10, 60: 12 } };
const GRENZE = { a: 3, f: 4, p: 4 };
const MAX_UEBUNGEN = 10;
const dauer = (e) => (e.saetze * 40 * (e.seite ? 2 : 1) + (e.saetze - 1) * e.pause) / 60 + 1;

function einheit(tag, keys, a, zeit, U = UEBUNGEN) {   // A-0433: U = eigene Übungstabelle (individuelle Pläne)
  const [s0, wdh, p0] = PAR[a.ziel][a.niveau]; const pause = a.niveau === 'a' && a.art === 'kraft' ? Math.max(60, p0) : p0; const s = stufe(zeit) === 30 ? Math.max(2, s0 - 1) : s0;
  const cardioMin = a.art === 'mix' ? CARDIOZEIT[a.ziel][stufe(zeit)] : 0; const dehnen = stufe(zeit) >= 45;
  let t = 5 + cardioMin + (dehnen ? 3 : 0); const ue = [];
  for (const key of [...new Set(keys)]) {
    if (ue.length >= MAX_UEBUNGEN) break;
    const x = U[key]; const e = { key, saetze: s, wdh, pause, last: x.art === F ? null : LAST[a.niveau], seite: SEITE.has(key) };
    if (t + dauer(e) > zeit) continue; ue.push(e); t += dauer(e);
  }
  // Restzeit: erst weitere Sätze der ersten Übungen (bis zur Grenze je Niveau)
  for (const e of ue) { const n = { ...e, saetze: e.saetze + 1 }; const mehr = dauer(n) - dauer(e); if (n.saetze <= GRENZE[a.niveau] && t < zeit - 4 && t + mehr <= zeit) { e.saetze += 1; t += mehr; } }
  // MyWellness rechnete beim Testplan 51 und 46 Min, wo wir 53 und 52 schätzten → Spanne statt fester Zahl
  return { tag, cardioMin, dehnen, uebungen: ue, min: Math.round(t * 0.88), max: Math.round(t) };
}
// Grundübungen gehen vor; nur wenn eine Lieblingsübung sonst keinen Platz hätte, ersetzt sie die Grundübung desselben Musters
function planBauen(a, { ohne = [], mit = [] } = {}) {
  const p = bauen(a, ohne, mit, false); const da = new Set(p.einheiten.flatMap((e) => e.uebungen.map((x) => x.key)));
  return mit.every((k) => da.has(k)) ? p : bauen(a, ohne, mit, true);
}
function bauen(a, ohne, mit, vor) {
  const raus = new Set(ohne); const pool = ohne.length || mit.length ? erlaubt(a).filter((k) => !raus.has(k)) : []; const frei = (l) => l.filter((k) => !raus.has(k));
  const zeit = Number(a.zeit); const ers = (l) => (a.geraete === 'ger' ? l.map((k) => ERSATZ[k] && !(a.niveau === 'a' && UEBUNGEN[k].art === F) ? ERSATZ[k] : k) : l);
  const extra = frei([...mit, ...EXTRA[a.fokus].filter((k) => a.niveau !== 'a' || UEBUNGEN[k].art === B)]);
  let einheiten;
  if (a.tage === '4') {
    const m = { ober: 'A', beine: 'B', rumpf: 'B' }[a.fokus];
    einheiten = ['A', 'B'].map((t) => { const passt = (k) => (TAG[t].includes(k) || (t === 'A' ? ['druck', 'zug', 'arme'] : ['beine', 'rumpf']).includes(UEBUNGEN[k].muster));
      return einheit(t, frei(ers([...(vor ? mit.filter(passt) : []), ...TAG[t].slice(0, 2), ...mit.filter(passt), ...(m === t ? extra.filter(passt) : []), ...TAG[t].slice(2), ...pool.filter(passt)])), a, zeit); });
  } else {
    const l = [...frei(ers(LISTE[a.ziel][a.niveau])), ...pool]; const kern = []; // erst je ein Bein-, Druck-, Zug-, Rumpfgerät
    for (const m of ['beine', 'druck', 'zug', 'rumpf']) { const k = (vor && mit.find((y) => UEBUNGEN[y].muster === m)) || l.find((y) => UEBUNGEN[y].muster === m); if (k) kern.push(k); }
    const kopf = zeit === 30 ? kern.slice(0, 3) : kern; // 30 Min: Bein/Druck/Zug sind Pflicht, dann der Schwerpunkt
    einheiten = [einheit('A', [...kopf, ...extra, ...kern, ...l], a, zeit)];
  }
  return { ziel: a.ziel, niveau: a.niveau, zeit, cardio: a.cardio, einheiten };
}
// Gleicher Inhalt → gleicher Schlüssel (Tage 2/3, Fokus ohne Wirkung usw. erzeugen keinen zweiten Plan)
const schluessel = (p) => JSON.stringify([p.ziel, p.niveau, p.zeit, p.einheiten.length, p.cardio, p.einheiten.map((e) => [e.cardioMin, e.uebungen.map((x) => [x.key, x.saetze, x.wdh, x.pause, x.last])])]);

// Plausibilität: [] = ok, sonst Gründe. Ein Plan mit Grund darf nie angelegt werden.
function pruefen(p, U = UEBUNGEN) {
  const f = []; const voll = p.einheiten.length === 1; if (!p.einheiten.length || p.einheiten.length > 2) f.push('Trainingstage');
  for (const e of p.einheiten) {
    const k = e.uebungen.map((x) => x.key);
    if (new Set(k).size !== k.length) f.push('doppelte Übung');
    if (k.length < 3 || k.length > MAX_UEBUNGEN) f.push('Anzahl Übungen');
    if (e.max > p.zeit || e.max < p.zeit - 8) f.push('Dauer');
    for (const x of e.uebungen) {
      const y = U[x.key]; if (!y) { f.push('unbekannte Übung'); continue; }
      if (p.niveau === 'a' && y.art !== B && y.art !== F) f.push('Anfänger: Gerät nicht erlaubt');
      if (x.saetze < 2 || x.saetze > GRENZE[p.niveau]) f.push('Sätze');
      if (x.wdh < 6 || x.wdh > 15 || x.pause < 30 || x.pause > 120) f.push('Wiederholungen/Pause');
      if (x.last !== null && x.last !== LAST[p.niveau]) f.push('Last');
    }
    if (voll) for (const m of ['beine', 'druck', 'zug']) if (!k.some((y) => U[y]?.muster === m)) f.push(`Muster fehlt: ${m}`);
  }
  if (p.niveau === 'a' && !voll) f.push('Anfänger: nur Ganzkörper');
  if (!CARDIO[p.cardio]) f.push('Cardio-Gerät');
  return f;
}
// Nächstpassender fertiger Plan (Rückfall): gleiche vier Grundantworten, immer vorhanden
const rueckfallId = (a) => `${a.art === 'kraft' ? 'kraft' : a.ziel}-${a.niveau}-${stufe(Number(a.zeit))}`;

module.exports = { einheit, MAX_MIT, UEBUNGEN, ZIELE, CARDIO, FRAGEN, optionen, lesen, alleCodes, MINUTEN, MAX_OHNE, erlaubt, wunschLesen, wunschText, MAX_UEBUNGEN, dauer, planBauen, schluessel, pruefen, rueckfallId };
