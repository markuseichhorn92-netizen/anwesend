'use strict';
// A-0515 Knopf-Regel (Markus 19.12.2026: „Die Antwort-Button-Konsequenz, gerade mit dem Menü, musst du optimieren.“).
// EINE Stelle, die für jede ausgehende Lena-Nachricht (WhatsApp + Website-Chat) entscheidet, welche Knöpfe dazugehören –
// statt vieler Einzelregeln (A-0470 Antwort-Knöpfe, A-0475 Menü-Takt, A-0480 Link-Folge). Bestehende Knöpfe der Abläufe bleiben,
// das Menü wird nur ergänzt bzw. vereinheitlicht.
//
// Die Regel (Klasse der Nachricht → Knöpfe):
//   frage      Lena fragt mit Auswahl            → eigene Knöpfe + „☰ Menü“ als LETZTER Platz (≤ 2 eigene → 3 Knöpfe, mehr → Liste)
//   ergebnis   Link/Ergebnis ohne Rückfrage       → Folge-Knöpfe + Menü (lib/linkFolge, unverändert)
//   abschluss  Antwort/Abschluss ohne Rückfrage   → „☰ Menü“ allein (auch feste Abläufe am ENDE und „System“-Texte); nicht öfter als
//                                                    alle 90 Sekunden (kein Menü nach jeder Zeile in einem schnellen Hin und Her)
//   fehler     „verstehe ich nicht“, „gerade nicht abrufen“, Stopp der Über-Lena → „🙋 Ans Team“ + „☰ Menü“ (nie Sackgasse)
//   ablauf     laufender fester Ablauf mit eigener Frage → NUR die Knöpfe des Ablaufs (kein Menü; das Stichwort „Menü“ parkt den Ablauf)
//   eingabe    Lena erwartet getippte Eingabe (Name, Nummer, Adresse …) → keine Knöpfe
//   team       Übergabe ans Team / Team hat übernommen → keine Knöpfe, klare Aussage
//   fenster zu (24 h) → keine Knöpfe (Text bzw. Vorlage)
// Beschriftung einheitlich: „☰ Menü“ (menu:open), „🙋 Ans Team“ (menu:team), „Ja, gern“, „Nein, danke“; Titel ≤ 20 Zeichen bei bis
// zu 3 Knöpfen, ≤ 24 in der Liste (WhatsApp-Grenze), nie mehr als 3 ohne Liste.
// Eingang: abgelaufene Knopf-Kennungen (finn:q:N, opt_N, wa:resume:…) erscheinen nie roh als Text – kurze Antwort + Menü.
//
// Schalter: WA_KNOEPFE_REGEL = 0 (aus, Standard) | markus (nur Nummern aus WA_KNOEPFE_NUR, sonst WA_MENUE_NUR) | 1 (alle);
//           WA_KNOEPFE_REGEL_WEB=1 (Website-Chat, getrennt). Die Regel schaltet das Menü für die betroffenen Gespräche mit ein.
// KV nur Steuerdaten: wakregel:z:<id> {at} (5 Min). Wirft nie.

const KV = require('./finn/kv');

const MENUE = { id: 'menu:open', title: '☰ Menü' };
const TEAM = { id: 'menu:team', title: '🙋 Ans Team' };
const MAX_QR = 3, MAX_LISTE = 10, T_QR = 20, T_LISTE = 24;
const DOPPEL_MS = 90 * 1000;

function stufe() { const s = String(process.env.WA_KNOEPFE_REGEL || '0').trim().toLowerCase(); return s === '1' || s === 'alle' ? 'alle' : (s === 'markus' || s === 'nur' ? 'nur' : 'aus'); }
function digits(p) { let d = String(p || '').replace(/[^\d]/g, ''); if (d.indexOf('00') === 0) d = d.slice(2); if (d.indexOf('0') === 0) d = '49' + d.slice(1); return d; }
function nurListe() { return String(process.env.WA_KNOEPFE_NUR || process.env.WA_MENUE_NUR || '').split(/[,;]+/).map(digits).filter((x) => x.length >= 8); }
function webAn() { return process.env.WA_KNOEPFE_REGEL_WEB === '1'; }
function an() { return stufe() !== 'aus' || webAn(); }
/** Gilt die Regel für diese Nummer? */
function fuer(phone) {
  const s = stufe();
  if (s === 'alle') return true;
  if (s !== 'nur' || !phone) return false;
  return nurListe().indexOf(digits(phone)) >= 0;
}

// ── Klassen ──
const ROH_ID = /^\s*(?:finn:q:\d{1,2}|opt_\d{1,2}|wa:resume:\w+|finn:(?:ok|no):\S+)\s*$/i;
const TEAM_TEXT = /(gebe|leite)\b[^.!?\n]{0,40}\b(?:an das team|ans team|an (?:einen )?kolleg)|(?:das team|ein kollege|eine kollegin|jemand(?: aus dem team)?)\s+(?:meldet sich|schaut|kümmert|übernimmt)|ans team (?:weitergegeben|übergeben)/i;
const FEHLER_TEXT = /verstehe (?:deine eingabe|die nachricht|dich) (?:leider )?nicht|erkenne deine eingabe nicht|nicht ganz verstanden|gerade nicht (?:abrufen|erreichen)|geht gerade nicht|kann ich (?:dir )?(?:gerade |leider )?nicht (?:sicher )?(?:beantworten|abrufen)|technisches problem|etwas schiefgelaufen/i;

function letzteZeile(text) { const z = String(text || '').split('\n').map((x) => x.trim()).filter(Boolean); return z[z.length - 1] || ''; }
/** Erwartet Lena eine getippte Eingabe (Frage nach Daten/Beschreibung, Aufzählung zum Ausfüllen)? */
function erwartetEingabe(text) {
  const t = String(text || '');
  try { if (require('./waKnoepfe').art(t) === 'eingabe') return true; } catch (e) {}
  const l = letzteZeile(t);
  return /:\s*$/.test(l) || /\b(?:gib|nenn|schreib|schick|sag)\w*\s+(?:mir\s+)?(?:bitte|jetzt)\b/i.test(l);
}
function endetMitFrage(text) { return /\?\s*\S{0,3}\s*$/.test(letzteZeile(text)); }

/** Klasse einer Lena-Nachricht: 'team' | 'fehler' | 'eingabe' | 'frage' | 'abschluss'. Link-/Ergebnis-Antworten behandelt lib/linkFolge. */
function klasse(text, o) {
  o = o || {};
  const t = String(text || '');
  if (o.team || TEAM_TEXT.test(t)) return 'team';
  if (FEHLER_TEXT.test(t)) return 'fehler';
  if (erwartetEingabe(t)) return 'eingabe';
  if (endetMitFrage(t)) return 'frage';
  return 'abschluss';
}

// ── Beschriftung ──
function kuerzen(t, max) {
  t = String(t == null ? '' : t).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return (sp >= Math.floor(max / 2) ? cut.slice(0, sp) : cut).replace(/[\s,.;:–-]+$/, '') + '…';
}
/** Einheitliche Titel: „Ja, gern“, „Nein, danke“, „☰ Menü“ (auch „Menü“, „Hauptmenü“, „Zurück zum Menü“). */
function titel(t) {
  const s = String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  if (/^ja[, ]+gern(?:e)?[.!]?$/i.test(s)) return 'Ja, gern';
  if (/^nein[, ]+danke[.!]?$/i.test(s)) return 'Nein, danke';
  if (/^(?:☰\s*)?(?:haupt)?men[üu]e?$/i.test(s) || /^zur[üu]ck zum (?:haupt)?men[üu]e?$/i.test(s)) return MENUE.title;
  return s;
}
/** Optionen vereinheitlichen: Titel, Länge je Knopfart, doppelte Titel raus, Menü immer zuletzt. */
function vereinheitlichen(options) {
  const op = (Array.isArray(options) ? options : []).filter((x) => x && x.title != null && String(x.title).trim());
  const hatMenue = op.some((x) => x.id === MENUE.id);
  const eigene = op.filter((x) => x.id !== MENUE.id);
  const liste = op.length > MAX_QR;
  const max = liste ? T_LISTE : T_QR;
  const gesehen = new Set(), out = [];
  eigene.forEach((x, i) => {
    const t = kuerzen(titel(x.title), max), k = t.toLowerCase();
    if (gesehen.has(k)) return;
    gesehen.add(k);
    out.push(Object.assign({}, x, { id: String(x.id || 'opt_' + (i + 1)), title: t }));
  });
  if (hatMenue) out.push(Object.assign({}, MENUE));
  return out;
}

/** Regelprüfung für Knöpfe einer fertigen Nachricht → Liste der Verstöße (leer = in Ordnung). Für Tests und Trockenlauf. */
function pruefe(options, o) {
  o = o || {};
  const op = Array.isArray(options) ? options : [];
  const f = [];
  if (op.length === 1 && op[0].id !== MENUE.id) f.push('ein einzelner Knopf, der nicht das Menü ist');
  if (op.length > MAX_LISTE) f.push('mehr als 10 Einträge');
  const liste = op.length > MAX_QR;
  op.forEach((x) => { if (String(x.title).length > (liste ? T_LISTE : T_QR)) f.push('Titel zu lang: ' + x.title); });
  const m = op.map((x) => x.id).indexOf(MENUE.id);
  if (m >= 0 && m !== op.length - 1) f.push('Menü nicht zuletzt');
  if (op.filter((x) => x.id === MENUE.id).length > 1) f.push('Menü doppelt');
  if (new Set(op.map((x) => String(x.title).toLowerCase())).size !== op.length) f.push('doppelte Titel');
  if (o.klasse === 'team' && op.length) f.push('Knöpfe nach Übergabe ans Team');
  if (o.fensterOffen === false && op.length) f.push('Knöpfe außerhalb des 24-h-Fensters');
  if (o.klasse === 'ablauf' && m >= 0) f.push('Menü mitten im Ablauf');
  if (o.klasse === 'fehler' && m < 0) f.push('Fehlerantwort ohne Menü');
  return f;
}

async function zZeit(key) { if (!key) return 0; try { const z = await KV.getJSON('wakregel:z:' + key); return z && z.at ? Number(z.at) : 0; } catch (e) { return 0; } }
async function zSetzen(key, jetzt) { if (!key) return; try { await KV.set('wakregel:z:' + key, { at: jetzt }, 300); } catch (e) {} }

/**
 * Knöpfe für eine ausgehende Lena-Nachricht nach der Regel.
 * text: Nachrichtentext · o: { options: [{id,title}] (eigene Knöpfe), fest, ablauf, team, fensterOffen, key, jetzt }
 * → { klasse, art: 'qr'|'liste'|'nur_menue'|'fehler', options } | { klasse, keine: true, grund } (bewusst keine Knöpfe).
 */
async function entscheide(text, o) {
  o = o || {};
  const LM = require('./lenaMenue');
  const jetzt = o.jetzt || Date.now();
  const kl = klasse(text, o);
  if (o.fensterOffen === false) return { klasse: kl, keine: true, grund: 'fenster_zu' };
  if (o.team || kl === 'team') return { klasse: 'team', keine: true, grund: 'team' };
  const eigene = (Array.isArray(o.options) ? o.options : []).filter((x) => x && x.title);
  const fest = !!(o.fest || o.ablauf);
  if (eigene.length) {
    if (fest) return { klasse: 'ablauf', keine: true, grund: 'ablauf' };
    const a = await LM.anhaengen(vereinheitlichen(eigene), { key: o.key, fensterOffen: o.fensterOffen, team: o.team, jetzt: jetzt });
    if (!a) return { klasse: 'frage', keine: true, grund: 'ausnahme' };
    return { klasse: 'frage', art: a.art, options: vereinheitlichen(a.options) };
  }
  if (kl === 'eingabe') return { klasse: 'eingabe', keine: true, grund: 'eingabe' };
  if (kl === 'fehler') return { klasse: 'fehler', art: 'fehler', options: [Object.assign({}, TEAM), Object.assign({}, MENUE)] };
  if (fest && kl === 'frage') return { klasse: 'ablauf', keine: true, grund: 'ablauf' };   // fester Ablauf wartet auf eine Antwort
  const z = await zZeit(o.key);
  if (z && jetzt - z < DOPPEL_MS) return { klasse: kl, keine: true, grund: 'doppel' };
  await zSetzen(o.key, jetzt);
  return { klasse: kl, art: 'nur_menue', options: [Object.assign({}, MENUE)] };
}

/** Rohe Knopf-Kennung ohne passenden offenen Schritt (abgelaufen)? */
function abgelaufen(text, payload) { return ROH_ID.test(String(text || '')) || ROH_ID.test(String(payload || '')); }
const TXT = {
  abgelaufen: 'Diese Auswahl ist leider schon abgelaufen. 🙂 Schreib mir einfach, worum es geht, oder tipp auf „☰ Menü“.',
  fehler: 'Das hat gerade nicht geklappt. Du kannst es noch einmal versuchen, mit dem Team sprechen oder im Menü etwas anderes wählen.',
};

module.exports = { MENUE, TEAM, TXT, stufe, an, fuer, webAn, klasse, titel, kuerzen, vereinheitlichen, pruefe, entscheide, abgelaufen, erwartetEingabe, endetMitFrage, DOPPEL_MS, ROH_ID };
