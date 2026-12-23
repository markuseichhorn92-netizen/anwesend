'use strict';
// A-0463 (Markus 18.12.2026 ~20:33, nach Mariams „manchmal, 4 schicht dienst“ auf die Schlaf-Frage → Über-Lena-Stopp →
// „ich kläre das kurz mit dem Team“): „Generell für die Zukunft, das muss besser laufen. Die KI soll auf Ausweichfragen
// reagieren können, also wirklich KI sein.“
//
// Feste Abläufe (Kennenlern-Fragebogen, Betreuungs-/Willkommens-Fragen, Plan-Dialog, Termin-Auswahl, Storno-Nachfassen,
// Code-Abfrage) stellen Knopf-Fragen. Antwortet das Mitglied frei statt per Knopf, deutet dieses Modul die Antwort wie
// eine aufmerksame Kollegin:
//   option   – passt zu genau einer Option („manchmal, Schichtdienst“ → „Geht so“ + Notiz „Schichtdienst“) → Option gilt,
//              ein kurzer menschlicher Satz davor, dann die nächste Frage des Ablaufs
//   frei     – Frage erlaubt freie Antworten → Antwort gilt als Wert
//   frage    – eigene Zwischenfrage/Bitte → wird normal beantwortet (mit allen Werkzeugen), danach stellt das SYSTEM die
//              offene Frage wieder (nicht das Modell – das erfand am 18.12. eigene „Frage 7/13 …“)
//   unklar   – nicht eindeutig → freundliche Nachfrage statt Abbruch
//   spaeter  – „später / keine Zeit“ → Pause, „weiter“ setzt fort
//   stopp    – „keine Lust / lass das“ → Ablauf beenden
//   dank     – nur „danke/ok“ → kurz freundlich, Frage bleibt offen
// Schnelle Fälle (Dank, Später, Stopp, klare Frage) erkennt der Code; alles andere EIN kurzer Modellaufruf (Werkzeug
// „deutung“, temperature 0, Zeitlimit WA_ECHTE_KI_MS = 5 s). Ohne Modell/Ausfall gilt „frage“ (normal beantworten und
// die Frage danach wieder stellen) – nie starr, nie „kläre das mit dem Team“.
// Schalter: WA_ECHTE_KI=1 (Standard AUS). Wirft nie. Keine Nachrichtentexte im Log.

const ARTEN = ['option', 'frei', 'frage', 'unklar', 'spaeter', 'stopp', 'dank'];
// Abläufe, die der Code selbst führt (Fragen, Reihenfolge, Speicherung) – hier wird bei „unklar“ nachgefragt und bei
// einer Zwischenfrage die offene Frage danach vom System wieder gestellt. Namen = meta.label in waAssistant.ownerChoice.
const FESTE = ['kennenlernen', 'betreuung', 'code'];
// Abläufe, die ihre freien Antworten selbst deuten (eigener Aufruf mit Schritt-Wissen) – die allgemeine Schicht lässt sie in Ruhe.
const NATIV = ['kennenlernen'];

function on() { return process.env.WA_ECHTE_KI === '1'; }
function zeitMs() { const n = Number(process.env.WA_ECHTE_KI_MS); return n > 0 ? Math.max(300, Math.min(15000, n)) : 7000; }   // 7 s: ein Nachversuch bei Drosselung passt hinein (Messung 18.12.: 5 s riss)
function fest(label) { return FESTE.indexOf(String(label || '')) >= 0; }
function nativ(label) { return NATIV.indexOf(String(label || '')) >= 0; }

const TXT = {
  spaeter: 'Alles klar, kein Stress 🙂 Schreib einfach „weiter“, wenn du Zeit hast – ich merke mir, wo wir waren.',
  stopp: 'Alles klar, dann lassen wir das. Ich bin trotzdem jederzeit für dich da – schreib mir einfach. 🙂',
  dank: 'Gern geschehen! 😊',
  meldetSich: 'Alles klar, kein Problem 🙂 Schreib mir einfach, wenn es für dich passt – dann schaue ich gleich nach.',
  zurueck: 'Und zurück zu unserer Frage:',
  unklar: 'Das habe ich noch nicht ganz verstanden 🙂 Welche Antwort passt am ehesten?',
};

function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[„“"”’'`´]/g, '').replace(/[^\p{L}\p{N}+?!. ]/gu, ' ').replace(/\s+/g, ' ').trim(); }

// ── Schnelle Fälle ohne Modell ──
const RX = {
  spaeter: /^(?:(?:ja\s+|ok\s+|okay\s+)?(?:spater|spaeter|jetzt nicht|heute nicht|nicht jetzt|gerade nicht|grad nicht|keine zeit(?: gerade| grad| im moment)?|gerade keine zeit|grad keine zeit|hab(?:e)? (?:gerade |grad )?keine zeit|morgen(?: weiter| wieder)?|nachher|gleich|bin gerade unterwegs|melde mich|ich melde mich(?: spater)?|pause|lass uns spater|mach ich spater|spater weiter|anderes mal|ein andermal|nicht heute)\W*)$/,
  // nur EINDEUTIGE Abbrüche – „lass mal“, „will nicht“, „nicht mehr“, „reicht“ können auch ein Nein auf die Frage sein (Messung 18.12.:
  // „ne lass mal“ auf die Ernährungstipp-Frage = „Nein, danke“) → das entscheidet das Modell mit Blick auf die Optionen
  stopp: /^(?:(?:ne|nein|nee|ok|okay)\W*)?(?:keine lust(?: mehr| drauf)?|hor auf|hoer auf|aufhoren|aufhoeren|abbrechen|stopp?|beenden|kein interesse(?: mehr)?|nervt|lass mich in ruhe|kein bock)\W*$/,
};
function istSpaeter(t) { return RX.spaeter.test(norm(t)); }
function istStopp(t) { return RX.stopp.test(norm(t)); }
function istDank(t) { try { return require('./waPlanIntent').dank(t); } catch (e) { return /^(danke|vielen dank|dankeschon|thx|thanks)\W*$/.test(norm(t)); } }
// Klare Frage: endet mit „?“ oder beginnt mit einem echten W-Fragewort (≥ 2 Wörter). Verb-Anfänge („hab früher viel gemacht“,
// „geht so, Prüfungsphase“, „kann sein“) sind oft Aussagen → das entscheidet das Modell (Messung 18.12.: 2 Fehlgriffe).
const WFRAGE = /^(?:was|wie|wo|wann|warum|wieso|weshalb|wer|wen|wem|welche[rsmn]?|wof[uü]r|womit|wohin|woher|wie ?viel[e]?)\b/;
function istFrage(t) {
  const raw = String(t || '').trim();
  if (!raw) return false;
  if (/\?\s*$/.test(raw)) return true;
  const n = norm(raw);
  return n.split(' ').length >= 2 && WFRAGE.test(n);
}
// A-0571 (22.12.: „Da passt keiner … Ich melde mich nochmals“ → „Und zurück zu unserer Frage: …“): Das Mitglied beendet das Thema und
// meldet sich selbst wieder. Gilt auch mitten im Satz, aber nie bei einer Frage oder Bitte in derselben Nachricht.
const SELBST = /\b(?:ich\s+)?(?:meld|ruf)e?\s+(?:ich\s+)?mich\s+(?:(?:dann|einfach|bei\s+(?:euch|dir|ihnen))\s+)*(?:noch\s?mals?|spater|spaeter|wieder|dann|morgen|die\s+tage|nachste\s+woche|sobald|wenn|bei\s+(?:euch|dir|ihnen)|selbst|selber)\b/;
const BITTE = /\?|\b(?:bitte|kannst|konnt|konnen|habt\s+ihr|hast\s+du|gibt\s+es|schick|zeig|sag\s+mir)\b/;
// Zusage, Auswahl, Uhrzeit, Kündigung oder „an-/abmelden“ in derselben Nachricht: normal beantworten, nie als Abschied abtun
const INHALT = /\d|\b(?:ja|jo|jep|gern|gerne|nehme|nehm|buch\w*|trag\w*|kundig\w*|kuendig\w*|storn\w*|absag\w*|theke|abmelden|anmelden|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)\b|\bpasst\b(?!\s+(?:\S+\s+)?(?:kein\w*|nicht\w*|leider))|\bmich\b[^.!?]{0,30}\b(?:an|ab)\b/;
function meldetSich(t, optionen) { const n = norm(t); if (INHALT.test(n) || (optionen || []).some(function (o) { return norm(titel(o)) === n; })) return false; return n.length > 0 && n.length <= 220 && SELBST.test(n) && !BITTE.test(n); }

/** Schnelle Einordnung ohne Modell → { art } | null */
function schnell(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (istDank(t)) return { art: 'dank' };
  if (istStopp(t)) return { art: 'stopp' };
  if (istSpaeter(t)) return { art: 'spaeter' };
  if (istFrage(t)) return { art: 'frage' };
  return null;
}

// ── Modell ──
const SYSTEM = [
  'Du bist Lena, die KI-Assistentin von Fit-Inn Trier. Lena führt gerade einen festen Ablauf mit Knopf-Fragen (Kennenlern-Fragebogen, Begleitung neuer Mitglieder, Trainingsplan-Dialog, Terminwahl). Das Mitglied hat statt eines Knopfs frei geantwortet.',
  'Deine Aufgabe: die Antwort verstehen und einordnen – wie eine aufmerksame Kollegin, nicht wie ein Formular. Du antwortest NUR über das Werkzeug „deutung“.',
  'art =',
  '• option: Die Antwort passt inhaltlich zu genau EINER Option – auch ungefähr oder umschrieben („manchmal, Schichtdienst“ auf eine Schlaf-Frage → die mittlere Option; „ne Stunde reicht“ → „60 Minuten“; „nach der Arbeit“ → „Abends“; „alle zwei Tage“ → „3 Tage“; „eher Hanteln“ → „Freie Gewichte“). option = Nummer (1-basiert). Nebenbei Genanntes (Schichtdienst, Urlaub, wenig Zeit, Knie) kommt sachlich in notiz (≤ 80 Zeichen, keine Bewertung, keine Diagnose).',
  '• frei: nur wenn „frei erlaubt: ja“ und die Antwort eine inhaltliche Antwort ist, die zu keiner Option passt → wert = die Antwort knapp zusammengefasst (≤ 60 Zeichen, Wortlaut des Mitglieds).',
  '• frage: Das Mitglied stellt eine eigene Frage oder bittet um etwas anderes (Öffnungszeiten, „zeig mir meine Kraftwerte“, „was ist Biocircuit“, „kann ich einen Termin buchen“).',
  '• unklar: passt zu mehreren Optionen gleich gut oder ist nicht deutbar → antwort = EINE kurze, freundliche Nachfrage (die Optionen nennt das System selbst).',
  '• spaeter: will gerade nicht weitermachen, aber nicht abbrechen („später“, „keine Zeit gerade“, „morgen“).',
  '• stopp: will den Ablauf beenden („keine Lust“, „lass das“, „nervt“).',
  '• dank: nur Dank oder Bestätigung ohne Inhalt („danke“, „ok super“).',
  'antwort = bei option/frei EIN kurzer, warmer Satz, der auf das Gesagte eingeht (per du, ≤ 140 Zeichen, höchstens ein Emoji, kein Rat, keine Diagnose, kein Versprechen, KEINE Gegenfrage – die nächste Frage stellt das System). Bei unklar die Nachfrage. Sonst leer.',
  'Im Zweifel zwischen option und unklar: option, wenn eine Option deutlich am besten passt. Im Zweifel zwischen option und frage: frage nur, wenn das Mitglied wirklich etwas wissen oder haben will.',
].join('\n');

const TOOL = {
  name: 'deutung',
  description: 'Einordnung der freien Antwort des Mitglieds auf eine Knopf-Frage.',
  input_schema: {
    type: 'object',
    properties: {
      art: { type: 'string', enum: ARTEN },
      option: { type: 'integer', description: 'Nummer der passenden Option (1-basiert), nur bei art=option' },
      wert: { type: 'string', description: 'nur bei art=frei: knappe Zusammenfassung (≤ 60 Zeichen)' },
      notiz: { type: 'string', description: 'sachliche Zusatzinfo aus der Antwort (≤ 80 Zeichen) oder leer' },
      antwort: { type: 'string', description: 'ein kurzer Satz von Lena (option/frei) bzw. Nachfrage (unklar), sonst leer' },
    },
    required: ['art'],
  },
};

function titel(o) { return String((o && o.title) || o || '').trim(); }
function einSatz(s, max) {
  let t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (t.length > max) t = t.slice(0, max - 1).replace(/[\s,;:–-]+\S*$/, '') + '…';
  return t;
}
function sauber(s, max) { return String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }

function nachricht(o, titles) {
  const teile = [];
  teile.push('ABLAUF: ' + (o.ablauf || 'Knopf-Frage'));
  teile.push('FRAGE VON LENA:\n' + sauber(o.frage, 600));
  teile.push('OPTIONEN:\n' + titles.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n') + '\n(frei erlaubt: ' + (o.frei ? 'ja' : 'nein') + ')');
  const v = Array.isArray(o.verlauf) ? o.verlauf.slice(-4) : [];
  if (v.length) teile.push('LETZTE NACHRICHTEN (älteste zuerst):\n' + v.map(function (h) { return (h.role === 'user' ? 'Mitglied' : 'Lena') + ': ' + sauber(h.text, 240); }).join('\n'));
  teile.push('ANTWORT DES MITGLIEDS:\n' + sauber(o.text, 600));
  return teile.join('\n\n');
}

/** Roh-Urteil des Modells (ohne Zeitlimit). → { ok, art, option, wert, notiz, antwort } | { ok:false, fehler } */
async function modell(o, titles) {
  const AI = require('./ai');
  if (!AI.hasAI) return { ok: false, fehler: 'kein_modell' };
  const anfrage = {
    system: SYSTEM,
    messages: [{ role: 'user', content: nachricht(o, titles) }],
    tools: [TOOL], tool_choice: { type: 'tool', name: 'deutung' },
    maxTokens: 300, temperature: 0, model: process.env.WA_ECHTE_KI_MODELL || undefined,
  };
  let r = await AI.messagesRaw(anfrage);
  // Bedrock drosselt bei dichter Folge (Messung 18.12.: 7 von 30 ohne Pause) → einmal kurz nachfassen (Zeitlimit läuft weiter)
  if (r && !r.ok && /throttl|429|too\s*many/i.test(String(r.error || '') + String(r.status || ''))) {
    await new Promise(function (res) { setTimeout(res, 900); });
    r = await AI.messagesRaw(anfrage);
  }
  if (!r || !r.ok) return { ok: false, fehler: String((r && r.error) || 'modell').slice(0, 40) };
  const tu = (r.content || []).find(function (b) { return b && b.type === 'tool_use' && b.name === 'deutung'; });
  const u = tu && tu.input;
  if (!u || ARTEN.indexOf(u.art) < 0) return { ok: false, fehler: 'unlesbar' };
  const n = Number(u.option);
  return { ok: true, art: u.art, option: n >= 1 && n <= titles.length ? n : 0, wert: einSatz(u.wert, 60), notiz: einSatz(u.notiz, 80), antwort: einSatz(u.antwort, 160), usage: r.usage || null };
}

/**
 * Freie Antwort auf eine Knopf-Frage deuten.
 * o: { ablauf, frage, optionen:[Titel|{title}], text, frei?, verlauf? }
 * → { art, option? (0-basiert), titel?, wert?, notiz, antwort, quelle:'schnell'|'modell'|'ausfall', ms }
 */
async function deuten(o) {
  o = o || {};
  const titles = (Array.isArray(o.optionen) ? o.optionen : []).map(titel).filter(Boolean);
  const text = String(o.text || '').trim();
  const t0 = Date.now();
  const s = schnell(text);
  if (s) return Object.assign({ option: null, titel: null, wert: '', notiz: '', antwort: '', quelle: 'schnell', ms: 0 }, s);
  let timer = null, u;
  try {
    u = await Promise.race([
      modell(o, titles).catch(function () { return { ok: false, fehler: 'fehler' }; }),
      new Promise(function (res) { timer = setTimeout(function () { res({ ok: false, fehler: 'zeit' }); }, zeitMs()); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
  const ms = Date.now() - t0;
  try { require('./opsStat').bump('ek_' + (u.ok ? u.art : 'ausfall')).catch(function () {}); } catch (e) {}
  try { console.log('[echte-ki] ' + JSON.stringify({ ablauf: String(o.ablauf || '').slice(0, 20), art: u.ok ? u.art : 'ausfall', ms: ms, fehler: u.ok ? undefined : u.fehler })); } catch (e) {}
  if (!u.ok) return { art: 'frage', option: null, titel: null, wert: '', notiz: '', antwort: '', quelle: 'ausfall', fehler: u.fehler, ms: ms };
  const out = { art: u.art, option: null, titel: null, wert: u.wert || '', notiz: u.notiz || '', antwort: u.antwort || '', quelle: 'modell', ms: ms, usage: u.usage };
  if (u.art === 'option') {
    if (!u.option) { out.art = 'unklar'; out.antwort = ''; }
    else { out.option = u.option - 1; out.titel = titles[u.option - 1]; }
  }
  if (u.art === 'frei' && (!o.frei || !out.wert)) { out.art = out.wert ? 'unklar' : 'frage'; if (out.art === 'unklar') out.antwort = ''; }
  // Ein Satz von Lena darf keine Gegenfrage sein (die nächste Frage stellt das System) und nichts versprechen.
  if ((out.art === 'option' || out.art === 'frei') && (/\?/.test(out.antwort) || /\b(?:schicke|sende|buche|trage|lege|erstelle|melde)\s+ich\b|\bich\s+(?:schicke|sende|buche|trage|lege|erstelle)\b/i.test(out.antwort))) out.antwort = '';
  return out;
}

/** Satz vor der nächsten Frage: Lenas Satz (oder ein neutraler), bei Notiz mit „merke ich mir“. */
function bestaetigung(d) {
  if (!d) return '';
  if (d.antwort) return d.antwort;
  if (d.art === 'option' && d.titel) return 'Alles klar, ich nehme „' + d.titel + '“' + (d.notiz ? ' und merke mir: ' + d.notiz + '.' : '. 👍');
  if (d.art === 'frei') return 'Danke, das merke ich mir. 👍';
  return '';
}

module.exports = { meldetSich, on, zeitMs, fest, nativ, FESTE, NATIV, ARTEN, TXT, schnell, istDank, istSpaeter, istStopp, istFrage, deuten, bestaetigung, modell, nachricht, SYSTEM, TOOL, norm };
