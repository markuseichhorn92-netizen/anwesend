'use strict';
// A-0480 Nach dem Link: nächste Schritte + Menü (Markus 19.12.2026 ~09:10: „Sie hat jetzt den Link geschickt, aber am Ende nicht
// nochmal das Menü präsentiert … keine weiteren Optionen abgefragt, was logisch im Gesprächsverlauf folgen würde. Menü und
// Antwort-Knöpfe fehlen.“). Ursache: Link-/Ergebnis-Antworten laufen als feste Abläufe ({ fest: 'Bericht' | 'Selbstbedienungs-Link'
// | 'menue' | 'plan' }) – lib/waAssistant hängt an feste Abläufe weder Antwort-Knöpfe (A-0470) noch den Menü-Knopf (A-0475).
//
// Regel (WhatsApp + Website-Chat, eine Quelle): Schickt Lena einen Link bzw. ein Ergebnis und fragt danach nichts mehr, folgen
//   • der kurze Satz „Was möchtest du als Nächstes?“
//   • höchstens 2 feste Folge-Knöpfe passend zum Thema (Bericht → „Werte erklären“, „Plan anpassen“ …)
//   • „☰ Menü“, solange das Lena-Menü für die Person an ist (WA_MENUE/WA_MENUE_NUR bzw. WA_MENUE_WEB) – sonst nur die Folge-Knöpfe.
// Jeder Folge-Knopf ist ein fester Auslöser-Satz für einen vorhandenen Weg (kein Modell-Raten). Kennungen folge:<schluessel>.
// Antippen, den Titel tippen oder die Nummer (1–3) innerhalb von 30 Min → derselbe Satz. Die Nachricht ist keine offene Frage
// (freie Antworten laufen normal weiter). Schalter WA_LINK_FOLGE=0 schaltet alles ab (Standard an). Wirft nie.
// KV nur Steuerdaten: wafolge:<id> { at, ids } (30 Min).

const KV = require('./finn/kv');

const MERK_TTL = 30 * 60;
const FRAGE = 'Was möchtest du als Nächstes?';

// Folge-Knöpfe (Titel ≤ 20 Zeichen: Twilio-Antwortknopf) → fester Auslöser-Satz für den vorhandenen Weg.
const K = {
  werte: { title: 'Werte erklären', text: 'Erklär mir bitte meine Körperwerte und was sie für mich bedeuten' },
  plan_anpassen: { title: 'Plan anpassen', text: 'Ich möchte meinen Trainingsplan anpassen', plan: true },
  plan_neu: { title: 'Neuer Trainingsplan', text: 'Ich möchte einen neuen Trainingsplan von Lena', plan: true },
  termin: { title: 'Termin buchen', text: 'Ich möchte einen Termin buchen' },
  bericht: { title: 'Mein Fit-Inn-Bericht', text: 'Mein Fit-Inn-Bericht' },
  neuer_link: { title: 'Link geht nicht', text: 'Der Link geht nicht, brauche einen neuen Link' },
  team: { title: 'Mit Team sprechen', text: 'Ich möchte mit jemandem aus dem Team sprechen' },
  pause_statt: { title: 'Lieber pausieren', text: 'Ich möchte meine Mitgliedschaft lieber pausieren' },
  mit_lena_rb: { title: 'Mit Lena sprechen', text: 'Ich möchte mit Lena über meinen Jahresrückblick sprechen' },   // A-0482
  rb_aus: { title: 'Kein Rückblick mehr', text: 'Keinen Rückblick mehr' },
  empfehlung: { title: 'Produkt-Empfehlung', text: 'Kannst du mir ein passendes Produkt aus dem Shop empfehlen?' },
};

// Thema → zwei Folge-Knöpfe (Reihenfolge = Wichtigkeit).
const THEMEN = {
  bericht: ['werte', 'plan_anpassen'],
  bereich: ['bericht', 'termin'],
  pause: ['neuer_link', 'team'],
  cancel: ['pause_statt', 'team'],
  payment: ['neuer_link', 'team'],
  address: ['neuer_link', 'team'],
  documents: ['neuer_link', 'team'],
  contract: ['neuer_link', 'team'],
  attendance: ['neuer_link', 'bericht'],
  referral: ['bericht', 'termin'],
  plan: ['plan_anpassen', 'termin'],
  shop: ['empfehlung', 'bericht'],
  link: ['bericht', 'termin'],
  rueckblick: ['mit_lena_rb', 'rb_aus'],   // A-0482 „Ansehen“ ist der Link selbst
};

function on() { return process.env.WA_LINK_FOLGE !== '0'; }

// Links, die Lena als Ergebnis schickt (eigene Seiten). Fremde Links (z. B. Karte) lösen nichts aus.
const LINK_RE = /https:\/\/(?:mitglieder|shop|www|angebot)\.fit-inn-trier\.de\S*/i;
const FESTE = new Set(['Bericht', 'Selbstbedienungs-Link', 'menue', 'plan', 'Rückblick']);

/** Endet der Text mit einer Frage (letzte Zeile mit Inhalt)? Dann fragt Lena schon selbst – keine Folge-Knöpfe. */
function endetMitFrage(text) {
  const z = String(text || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
  const l = z[z.length - 1] || '';
  return /\?\s*\S{0,3}\s*$/.test(l);
}

/** Thema einer Link-Antwort aus Link + Text (+ Hinweis vom Aufrufer). */
function thema(text, hinweis) {
  const h = String(hinweis || '');
  if (THEMEN[h]) return h;
  const t = String(text || '');
  const alink = /\?alt=/.test(t);
  if (/Fit-Inn-Jahr|Jahresr[üu]ckblick/i.test(t) && alink) return 'rueckblick';   // A-0482
  if (/Fit-Inn-Bericht/i.test(t) && alink) return 'bericht';
  if (/shop\.fit-inn-trier\.de/i.test(t)) return 'shop';
  if (alink && /k[üu]ndig/i.test(t)) return 'cancel';
  if (alink && /(pause|ruhezeit|pausier)/i.test(t)) return 'pause';
  if (alink && /(bankverbindung|iban|zahlungsdaten)/i.test(t)) return 'payment';
  if (alink && /(adresse|kontaktdaten)/i.test(t)) return 'address';
  if (alink && /(unterlagen|dokument)/i.test(t)) return 'documents';
  if (alink && /(anwesenheit|check-?in-?verlauf)/i.test(t)) return 'attendance';
  if (/(freunde werben|werbe-?code|empfehlungscode)/i.test(t)) return 'referral';
  if (/trainingsplan/i.test(t)) return 'plan';
  if (/mitgliederbereich/i.test(t)) return 'bereich';
  return 'link';
}

/**
 * Bekommt diese Antwort Folge-Knöpfe? o: { author, fest, ablauf, choices (Marker-Knöpfe) }
 * Nur Lena, nur mit eigenem Link, ohne eigene Rückfrage/Knöpfe, nicht bei Code-/Bild-/Fragebogen-Texten.
 */
function passt(text, o) {
  o = o || {};
  if (!on()) return false;
  if (o.author && o.author !== 'Lena') return false;
  if (o.ablauf) return false;
  if (o.fest && !FESTE.has(String(o.fest))) return false;
  if (o.choices && o.choices.length) return false;
  if (!LINK_RE.test(String(text || ''))) return false;
  return !endetMitFrage(text);
}

/** Die Folge-Knöpfe (max. 2) für ein Thema. ctx: { typ } (Menü-Kundentyp: Interessenten bekommen keine Mitglieder-Wege). */
function knoepfe(th, ctx) {
  ctx = ctx || {};
  if (ctx.typ === 'lead' || ctx.typ === 'gast') return [];
  let liste = (THEMEN[th] || THEMEN.link).slice();
  if (ctx.typ === 'kuendigung') liste = liste.filter(function (k) { return k !== 'pause_statt'; }).concat(['team']);
  const seen = new Set();
  return liste.filter(function (k) { if (seen.has(k) || !K[k]) return false; seen.add(k); return true; }).slice(0, 2)
    .map(function (k) { return { id: 'folge:' + k, title: K[k].title }; });
}

/** Text der Nachricht: Antwort + Leerzeile + „Was möchtest du als Nächstes?“ (nicht doppelt). */
function mitFrage(text) {
  const t = String(text || '').replace(/\s+$/, '');
  return t.indexOf(FRAGE) >= 0 ? t : t + '\n\n' + FRAGE;
}

/** Nummerierte Fassung (Postfach + Rückfall ohne Knöpfe). */
function nummeriert(body, options) {
  return body + '\n\n' + (options || []).map(function (x, i) { return (i + 1) + '. ' + x.title; }).join('\n');
}

async function merken(key, options) {
  if (!key) return;
  try { await KV.set('wafolge:' + key, { at: Date.now(), ids: (options || []).map(function (x) { return String(x.id || ''); }) }, MERK_TTL); } catch (e) {}
}

/**
 * Eingang: Folge-Knopf angetippt (Kennung), Titel getippt oder Nummer (nur kurz nach der Folge-Nachricht).
 * → null | { schluessel, text, plan? } | { schluessel: 'menue', menue: true } (Nummer des Menü-Knopfs)
 */
async function eingang(msg, key) {
  if (!on()) return null;
  msg = msg || {};
  const payload = String(msg.payload || '').trim(), text = String(msg.text || '').trim();
  for (const c of [payload, text]) {
    const m = /^folge:([a-z_]{2,20})$/.exec(c);
    if (m && K[m[1]]) return treffer(m[1]);
  }
  if (!text || text.length > 40) return null;
  let z = null; try { z = key ? await KV.getJSON('wafolge:' + key) : null; } catch (e) { z = null; }
  if (!z || !Array.isArray(z.ids)) return null;
  const n = text.toLowerCase();
  for (const id of z.ids) {
    const k = String(id).replace(/^folge:/, '');
    if (K[k] && K[k].title.toLowerCase() === n) return treffer(k);
  }
  if (/^[1-9]$/.test(text)) {
    const id = z.ids[parseInt(text, 10) - 1];
    if (id === 'menu:open') return { schluessel: 'menue', menue: true };
    const k = id ? String(id).replace(/^folge:/, '') : '';
    if (K[k]) return treffer(k);
  }
  return null;
}
function treffer(k) { return { schluessel: k, text: K[k].text, plan: !!K[k].plan }; }

module.exports = { on, passt, thema, knoepfe, mitFrage, nummeriert, merken, eingang, endetMitFrage, K, THEMEN, FRAGE, LINK_RE };
