'use strict';
// A-0583 (Folge A-0566, Markus 22.12.2026 „Progression bauen“, Weg A): Regeln fürs Steigern eines Trainingsplans.
// Nur reine Funktionen, kein Netz, kein Speicher, keine Personendaten. Dialog und Schutzprüfungen: lib/planProgression.js.
//   • Immer nur EINE Sache ändern (Wiederholungen ODER Satz ODER Pause ODER Gewicht).
//   • Erst Wiederholungen (+2, Profi +1), an der Obergrenze Gewicht (nur mit Angabe des Mitglieds, höchstens +2,5 % / +5 %)
//     und die Wiederholungen zurück auf Start. Satz höchstens bis GRENZE (3/4/4), Pause 15 s kürzer bis 30 s.
//   • Gewicht steht nie im Plan (dort bleibt die relative Last): Lena nennt den Schritt, das Mitglied stellt ihn am Gerät ein.
//   • Der Ausgangsplan bleibt Übung für Übung erhalten: fertige Grundpläne und „Mein Plan“ werden über ihren echten Inhalt
//     geladen (Feld `basis`), nicht aus dem Namen neu gebaut – sonst kämen andere Übungen heraus.
const R = require('./planRegeln');
const INHALT = require('./data/plan-basis-inhalt.json');

const FRIST_WOCHEN = { a: 4, f: 3, p: 2 };          // frühestens so lange mit dem Plan trainieren
const LEICHT_WOCHEN = { a: 0, f: 8, p: 6 };         // danach Tipp „leichtere Woche“ (Anfänger: nur bei Bedarf)
const SATZ_MAX = { a: 3, f: 4, p: 4 };
const WDH_MAX = 15; const PAUSE_MIN = 30; const PAUSE_SCHRITT = 15;
const KG_PLUS = { a: 0.025, f: 0.05, p: 0.05 };
const PI = () => require('./planIndividuell');
const kopie = (x) => JSON.parse(JSON.stringify(x));
const dauer = (e) => (e.saetze * 40 * (e.seite ? 2 : 1) + (e.saetze - 1) * e.pause) / 60 + 1;   // wie planRegeln

// ── Ausgangsplan mit festem Inhalt: 'g:<ziel>-<niveau>-<zeit>' (Grundplan) oder 'c:<code>' (Mein Plan) ──
function basisPlan(id) {
  const m = /^([gc]):([a-z0-9.-]{3,60})$/.exec(String(id || '')); if (!m) return null;
  if (m[1] === 'c') { let r = null; try { r = R.lesen(m[2]); } catch (e) { r = null; } if (!r || r.frage) return null; return Object.assign(R.planBauen(r.a), { art: r.a.art }); }
  const v = Object.prototype.hasOwnProperty.call(INHALT, m[2]) ? INHALT[m[2]] : null; if (!v || !v.uebungen) return null;
  const [ziel, niveau, zeit] = m[2].split('-');
  const ue = v.uebungen.map((x) => ({ key: x[0], saetze: x[1], wdh: x[2], pause: x[3], last: x[4], seite: !!x[5] }));
  const t = 5 + v.cardioMin + (v.dehnen ? 3 : 0) + ue.reduce((s, e) => s + dauer(e), 0);
  return { ziel, niveau, zeit: Number(zeit), art: 'mix', cardio: v.cardio, warm: v.warm, cardioHinweis: v.cardioHinweis, einheiten: [{ tag: 'A', cardioMin: v.cardioMin, dehnen: v.dehnen, uebungen: ue, min: Math.round(t * 0.88), max: Math.round(t) }] };
}
/** Basis-Kennung zu einem Katalog-Eintrag aus trainingsplaene.json; null = Inhalt nicht sicher bekannt */
function basisId(eintrag) {
  if (!eintrag) return null;
  const id = eintrag.code ? 'c:' + eintrag.code : 'g:' + [eintrag.ziel, eintrag.niveau, eintrag.min].join('-');
  const p = basisPlan(id); if (!p) return null;
  return eintrag.code || (INHALT[id.slice(2)] || {}).name === eintrag.name ? id : null;
}

// ── Steigerung im Wunsch: { <Übung>: { wdh, saetze, pause } } – streng geprüft, stabile Reihenfolge ──
function saubern(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = {}; const U = PI().UEB; const ganz = (v, a, b) => { const n = Number(v); return Number.isInteger(n) && n >= a && n <= b ? n : 0; };
  Object.keys(x).filter((k) => Object.prototype.hasOwnProperty.call(U, k)).sort().slice(0, 25).forEach((k) => {
    const g = x[k] || {}; const e = {}; const w = ganz(g.wdh, 1, 9); const s = ganz(g.saetze, 1, 2); const p = ganz(g.pause, -90, -1);
    if (w) e.wdh = w; if (s) e.saetze = s; if (p) e.pause = p;
    if (Object.keys(e).length) o[k] = e;
  });
  return Object.keys(o).length ? o : null;
}
const pauseMin = (p) => (p.niveau === 'a' && p.art === 'kraft' ? 60 : PAUSE_MIN);   // Anfänger nur Kraft: nie unter 60 s (planRegeln)
/** Steigerung auf den gebauten Plan legen. Was die Grenzen oder die Trainingszeit sprengt, bleibt weg. */
function anwenden(p, w) {
  const g = w && w.progression; if (!g) return p;
  const pm = pauseMin(Object.assign({ art: w.art }, p));
  return Object.assign({}, p, { einheiten: p.einheiten.map((e) => {
    if (!e.uebungen.some((x) => g[x.key])) return e;
    let t = e.max;
    const uebungen = e.uebungen.map((x) => {
      const d = g[x.key]; if (!d) return x;
      const n = Object.assign({}, x);
      if (d.wdh) n.wdh = Math.max(x.wdh, Math.min(WDH_MAX, x.wdh + d.wdh));
      if (d.pause) n.pause = Math.min(x.pause, Math.max(pm, x.pause + d.pause));
      for (let k = d.saetze || 0; k > 0; k--) {   // so viele Zusatz-Sätze, wie Grenze und Zeit erlauben (nie alles oder nichts)
        const m = Object.assign({}, n, { saetze: x.saetze + k });
        if (m.saetze <= SATZ_MAX[p.niveau] && t + dauer(m) - dauer(x) <= p.zeit) { n.saetze = m.saetze; break; }
      }
      t += dauer(n) - dauer(x);
      return n;
    });
    const max = Math.round(t);
    return Object.assign({}, e, { uebungen, max, min: max === e.max ? e.min : Math.round(t * 0.88) });
  }) });
}
/** Prüfung für Pläne mit festem Inhalt/Steigerung: Regeln wie sonst; was der laufende Ausgangsplan schon mitbringt, zählt nicht als neuer Fehler. */
function pruefen(p, roh) {
  const alt = PI().pruefen(roh);
  return PI().pruefen(p).filter((x) => x !== 'Dauer' ? alt.indexOf(x) < 0 : p.einheiten.some((e, i) => e.max > Math.max(p.zeit, roh.einheiten[i].max)));
}

// ── Vorschlag ──
const plan = (w) => PI().bauen(PI().normieren(w));
const uebungen = (p) => p.einheiten.reduce((l, e) => l.concat(e.uebungen), []).filter((x, i, a) => a.findIndex((y) => y.key === x.key) === i);
const name = (k) => PI().UEB[k].de;
const zahl = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
const prozent = (last, wdh) => last / (1.0278 - 0.0278 * wdh);   // gleiche Formel wie planIndividuell.kraft()
/** wie viele Wiederholungen mehr? Reserve-Regel: höchstens 95 %; Profi bis 100 %, weil dort die Angabe des Mitglieds („1–2 gingen noch“) zählt */
function wdhSchritt(x, niveau) {
  for (let d = niveau === 'p' ? 1 : 2; d > 0; d--) if (x.wdh + d <= WDH_MAX && (!x.last || prozent(x.last, x.wdh + d) <= (niveau === 'p' ? 100 : 95))) return d;
  return 0;
}
/** nächstes Gewicht (höchstens +2,5 % bzw. +5 %, auf 0,5 kg abgerundet) oder null, wenn der Schritt zu klein ist */
function kgSchritt(kg, niveau) {
  const k = Number(kg); if (!(k >= 2 && k <= 500)) return null;
  const n = Math.floor(k * (1 + KG_PLUS[niveau]) * 2 + 1e-9) / 2;
  return n > k ? n : null;
}
function setze(w, key, d) { const g = Object.assign({}, w.progression || {}); const e = Object.assign({}, g[key] || {}); Object.keys(d).forEach((f) => { if (d[f] == null) delete e[f]; else e[f] = (e[f] || 0) + d[f]; }); if (Object.keys(e).length) g[key] = e; else delete g[key]; const o = kopie(w); if (Object.keys(g).length) o.progression = g; else delete o.progression; return o; }
/** Was ist zwischen zwei Plänen anders? null = nicht dieselben Übungen */
function unterschied(a, b) {
  const x = a.einheiten.reduce((l, e) => l.concat(e.uebungen), []); const y = b.einheiten.reduce((l, e) => l.concat(e.uebungen), []);
  if (x.length !== y.length || x.some((e, i) => e.key !== y[i].key) || a.cardio !== b.cardio || a.zeit !== b.zeit || a.warm !== b.warm || a.einheiten.some((e, i) => e.cardioMin !== b.einheiten[i].cardioMin || e.dehnen !== b.einheiten[i].dehnen)) return null;
  const l = []; x.forEach((e, i) => ['wdh', 'saetze', 'pause', 'last'].forEach((f) => { if (e[f] !== y[i][f]) l.push({ key: e.key, feld: f, alt: e[f], neu: y[i][f] }); }));
  return l;
}
const FELD = { wdh: 'Wiederholungen', saetze: 'Sätze', pause: 'Sekunden Pause' };
function zeilen(diff) {
  const l = diff.filter((d, i) => diff.findIndex((y) => y.key === d.key && y.feld === d.feld) === i);
  if (l.length <= 4) return l.map((d) => name(d.key) + ': ' + d.neu + ' statt ' + d.alt + ' ' + FELD[d.feld]);
  const g = {}; l.forEach((d) => { const k = d.neu + ' statt ' + d.alt + ' ' + FELD[d.feld]; g[k] = (g[k] || 0) + 1; });
  return Object.keys(g).map((k) => g[k] + (g[k] === 1 ? ' Übung: ' : ' Übungen: ') + k);
}
function fertig(w0, w1, extra) {
  const d = unterschied(plan(w0), plan(w1));
  if (!d || !d.length || new Set(d.map((x) => x.feld)).size !== 1) return null;   // nie zwei Dinge auf einmal, nie andere Übungen
  if (d.some((x) => (x.feld === 'pause' ? x.neu > x.alt : x.neu < x.alt && !(extra && extra.kg && x.feld === 'wdh')))) return null;   // nie heimlich leichter (Wiederholungen nur zurück, wenn das Gewicht steigt)
  const r = PI().erstellen(Object.assign({}, w1, { katalogFehlt: true })); if (!r.ok || !r.p) return null;
  return Object.assign({ typ: 'plan', w: w1, zeilen: zeilen(d) }, extra || {});
}
/**
 * o = { w: Eingabe-Form des laufenden Plans, key: Übung | null (alle), art: 'offen'|'wdh'|'saetze'|'gewicht'|'pause', kg }
 * → { typ:'plan', w, zeilen, hinweis? } | { typ:'tipp', kg } | { typ:'nein', grund }
 * Vorher müssen alle Schutzprüfungen gelaufen sein (sauber geschafft, 1–2 in Reserve, Frist, keine Beschwerden/Pause).
 */
function vorschlag(o) {
  const w = o.w; const p = plan(w); const niv = p.niveau; const alle = uebungen(p); const art = o.art || 'offen';
  if (!o.key) {
    if (art === 'gewicht' || art === 'saetze') return { typ: 'nein', grund: 'eine_uebung' };
    let n = w; alle.forEach((x) => { if (art === 'pause') { if (x.pause - PAUSE_SCHRITT >= pauseMin(p.art ? p : Object.assign({}, p, { art: w.art }))) n = setze(n, x.key, { pause: -PAUSE_SCHRITT }); } else { const d = wdhSchritt(x, niv); if (d) n = setze(n, x.key, { wdh: d }); } });
    return (n !== w && fertig(w, n)) || { typ: 'nein', grund: art === 'pause' ? 'pause' : 'eine_uebung' };
  }
  const x = alle.find((e) => e.key === o.key); if (!x) return { typ: 'nein', grund: 'nicht_im_plan' };
  const satz = () => (x.saetze < SATZ_MAX[niv] ? fertig(w, setze(w, x.key, { saetze: 1 })) : null);
  const wdh = () => { const d = wdhSchritt(x, niv); return d ? fertig(w, setze(w, x.key, { wdh: d })) : null; };
  const gewicht = () => {
    const kg = x.last ? kgSchritt(o.kg, niv) : null; if (!kg) return null;
    const g = { von: Number(o.kg), bis: kg, uebung: name(x.key) };
    const mehr = w.progression && w.progression[x.key] && w.progression[x.key].wdh;
    return (mehr && fertig(w, setze(w, x.key, { wdh: null }), { kg: g })) || (mehr ? null : { typ: 'tipp', kg: g });
  };
  if (art === 'pause') { const m = pauseMin(p.art ? p : Object.assign({}, p, { art: w.art })); return (x.pause - PAUSE_SCHRITT >= m && fertig(w, setze(w, x.key, { pause: -PAUSE_SCHRITT }))) || { typ: 'nein', grund: 'pause' }; }
  if (art === 'saetze') { const s = satz(); if (s) return s; const y = wdh() || gewicht(); return y ? Object.assign(y, { hinweis: 'satz_passt_nicht' }) : { typ: 'nein', grund: 'grenze' }; }
  if (art === 'gewicht') {
    if (niv === 'p') return gewicht() || wdh() || satz() || { typ: 'nein', grund: 'grenze' };
    const y = wdh(); if (y) return Object.assign(y, { hinweis: 'erst_wdh' });
  }
  return wdh() || gewicht() || satz() || { typ: 'nein', grund: 'grenze' };
}

module.exports = { FRIST_WOCHEN, LEICHT_WOCHEN, SATZ_MAX, WDH_MAX, basisPlan, basisId, saubern, anwenden, pruefen, plan, uebungen, name, zahl, wdhSchritt, kgSchritt, unterschied, vorschlag };
