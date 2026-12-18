'use strict';

/**
 * Einmalige Inhalts-Migrationen für die Hilfe-Artikel (Team-Backend → Lena, App).
 * -----------------------------------------------------------------------------
 * Für Artikel, die ohne Team-Login angelegt oder geändert werden müssen (z. B. eine Aktion).
 * Jede Migration läuft genau einmal (Marke `art:mig:<key>`, SET NX). Danach sind die Artikel
 * ganz normale Artikel: das Team kann sie im Backend bearbeiten, auf „Entwurf" setzen oder
 * löschen – die Marke verhindert, dass etwas wieder auftaucht.
 *
 * Ausgelöst von Articles.list() (einmal je Instanz, danach gemerkt).
 *
 * Verlauf:
 *   okt26     (30.09.2026) „Oktober-Aktion 2026: 12 Wochen für je 5 €" – ersetzt durch herbst26
 *   herbst26  (30.09.2026) Aktion „5 € pro Woche bis Silvester" + neue Telefonnummer
 *   alter18   (30.09.2026) Mindestalter überall 18 (vorher 16 mit Trainer/Eltern); Aktionsseite wieder angebot.fit-inn-trier.de
 *   alter18b  (30.09.2026) dito, zusätzlich Eltern-/Erziehungsberechtigten-Sätze auch bei schon geänderter Zahl
 *   nummer26  (26.10.2026) neue Kundennummer 0651 603 443 42 statt 0651 493 688 19 und 0651 308524
 *   wa26      (26.10.2026) WhatsApp-Links auf die alte Studionummer → Bot-Nummer wa.me/4951328533010
 *   nummer1711 (17.11.2026) Kundennummer jetzt 0651 308524 (tel:+49651308524) statt 0651 603 443 42 / 0651 493 688 19
 *   uvida1812 (18.12.2026, A-0465) Stoffwechsel: Analyse 99 €, Coaching 199 € statt Basic 19/49 € und Complete+ 29/99 €
 */

const PHONE_NEW = '0651 308524';   // aktuelle Kundennummer (seit 17.11.2026); herbst26 schreibt sie direkt
const PHONE_OLD = /(?:\+49[\s-]?|0)651[\s/-]*308\s?524/g;
// Alle früheren Kundennummern (0651 493 688 19, 0651 308524) in jeder Schreibweise, auch tel:-Links
const PHONE_PREV = /(?:\+49[\s-]?(?:\(0\)\s?)?|0049[\s-]?|0)651[\s/-]*(?:4\s?9\s?3\s?6\s?8\s?8\s?1\s?9|3\s?0\s?8\s?5\s?2\s?4)\b/g;
const PHONE_HREF_PREV = /tel:\+?(?:49|0)651(?:49368819|308524)\b/g;
const LANDING = 'angebot.fit-inn-trier.de';
const OLD_LANDING = /(?:https?:\/\/)?fit-inn-trier-dark-landing\.onepage\.me[^\s)]*/g;

const HERBST_TITLE = 'Aktion „5 € pro Woche bis Silvester" (Herbst 2026)';
const OKT_TITLE = 'Oktober-Aktion 2026: 12 Wochen für je 5 €';

const HERBST_BODY = [
  'Das Angebot',
  '- Als Neumitglied zahlst du ab deinem Vertragsbeginn bis einschließlich 31.12.2026 nur 5 € pro Woche – in beiden Tarifen.\n'
    + '- Ab Januar 2027 (01.01.2027) gilt der reguläre Wochenbeitrag: Basic 12 € pro Woche bei 52 Wochen Laufzeit, Premium 9 € pro Woche bei 104 Wochen Laufzeit.\n'
    + '- Vertragsbeginn ist der Tag des Abschlusses. Die Laufzeit beginnt mit dem Vertragsbeginn; der Aktionszeitraum zählt zur Laufzeit und verlängert sie nicht.\n'
    + '- Nur die ersten 25 Neuanmeldungen bekommen das Angebot. Frühester Start ist der 01.10.2026, spätestens bis 31.12.2026 – solange Plätze frei sind.',
  'So viel sparst du',
  'Je früher du startest, desto mehr sparst du (Basic 7 €, Premium 4 € pro Woche weniger als regulär). Faustregel Basic: jeder Tag früher = 1 € mehr Ersparnis.\n'
    + '- Start 1. Oktober: Basic 92 € gespart, Premium 53 €\n'
    + '- Start 1. November: Basic 61 €, Premium 35 €\n'
    + '- Start 1. Dezember: Basic 31 €, Premium 18 €',
  'Konditionen',
  '- Einmalige Aufnahmegebühr 39 €.\n'
    + '- Einzug alle 14 Tage per SEPA-Lastschrift. Alle Preise inkl. MwSt.\n'
    + '- Nur für Neumitglieder, ab 18 Jahren. Nicht mit anderen Aktionen oder Rabatten kombinierbar, nicht auf bestehende Verträge übertragbar.\n'
    + '- Nach der Erstlaufzeit läuft dein Vertrag unbefristet weiter und ist mit 1 Monat Frist kündbar; zum Ende der Erstlaufzeit kündigst du mit 4 Wochen Frist.\n'
    + '- Der reguläre Flex-Tarif (4 Wochen, 15 € pro Woche) ist nicht Teil der Aktion.',
  'In jeder Mitgliedschaft enthalten',
  'Komplette Clubnutzung (über 100 Geräte auf zwei Etagen), Gesundheits-Check-up mit Körperanalyse, Einweisung an jedem Gerät, individuelle Trainingspläne, TechnoGym App, Cardio-Entertainment, Mineralgetränke, WLAN, Duschen, Umkleiden.',
  'Probetraining',
  '- Kostenlos und unverbindlich, rund 90 Minuten, wahlweise mit oder ohne Trainer, ab 18 Jahren.\n'
    + '- Buchbar direkt auf der Aktionsseite (Abschnitt „Einmal vorbeikommen" oder im Chat mit Lena) oder telefonisch.',
  'Kontakt & Fragen',
  '- Telefon: ' + PHONE_NEW + '\n'
    + '- E-Mail: info@fit-inn-trier.de\n'
    + '- Aktionsseite: ' + LANDING + '\n'
    + '- Wie viele Plätze noch frei sind, zu deinem konkreten Vertragsstart und bei Sonderfällen hilft dir das Team weiter.\n'
    + '- Es gelten die AGB (fit-inn-trier.de/agbs-fit-inn-trier). Bei Vertragsfragen wende dich bitte ans Team.',
].join('\n\n');

function sameTitle(a, t) { return String((a && a.title) || '').trim().toLowerCase() === t.trim().toLowerCase(); }

// Aktion: Oktober-Artikel an Ort und Stelle ersetzen (gleiche Id), sonst neu anlegen; dann in
// allen Artikeln die alte Telefonnummer und die alte Angebotsseite ersetzen.
async function herbst26(Articles, all) {
  const art = { title: HERBST_TITLE, cat: 'mitglied', status: 'veröffentlicht', body: HERBST_BODY };
  const okt = all.find((a) => sameTitle(a, OKT_TITLE));
  let ownId = null;
  if (okt) { await Articles.save(Object.assign({ id: okt.id }, art)); ownId = okt.id; }
  else if (!all.some((a) => sameTitle(a, HERBST_TITLE))) { const n = await Articles.save(art); ownId = n && n.id; }
  for (const a of all) {
    if (a.id === ownId) continue;
    const body = String(a.body || '');
    const next = body.replace(PHONE_OLD, PHONE_NEW).replace(OLD_LANDING, LANDING);
    if (next !== body) await Articles.save({ id: a.id, body: next });
  }
}

// Mindestalter: seit dem 30.09.2026 gilt überall 18 Jahre – keine Ausnahme mehr für 16- und
// 17-Jährige mit Trainer oder Einverständnis der Eltern. Ersetzt die alten Sätze in allen Artikeln
// (auch im Backend geänderten) und setzt die Aktionsseite wieder auf angebot.fit-inn-trier.de.
const AGE_RULES = [
  [/ erstellen \(ab 16 Jahren\)\. Alternativ kannst du dich für ein eigenständiges Probetraining ohne Trainer entscheiden \(ab 18 Jahren\)\./g,
    ' erstellen. Alternativ kannst du dich für ein eigenständiges Probetraining ohne Trainer entscheiden. Das Probetraining ist ab 18 Jahren möglich.'],
  [/Eine Mitgliedschaft ist ab 16 Jahren möglich\.\s*Minderjährige benötigen das Einverständnis bzw\. die Unterschrift der Erziehungsberechtigten\./g,
    'Eine Mitgliedschaft ist ab 18 Jahren möglich.'],
  [/\(ab 16 Jahren\)/g, '(ab 18 Jahren)'],
  [/\bab 16 Jahren\b/g, 'ab 18 Jahren'],
  [/Mindestalter(?: von)? 16 Jahre(n)?/g, 'Mindestalter 18 Jahre$1'],
  [/\bmindestens 16 Jahre\b/g, 'mindestens 18 Jahre'],
  [/unter 18 Jahren (?:ist das Training |ist ein Probetraining )?nur mit Trainer möglich\.?/gi, ''],
  // Eltern-Sätze auch dann entfernen, wenn das Team nur die Zahl geändert hat („ab 18 … Minderjährige benötigen …")
  [/\s*Minderjährige (?:benötigen|brauchen)[^\n]*?(?:Erziehungsberechtigten|Eltern)[^.\n]*\./g, ''],
  [/\s*(?:Unter|Wenn du unter) 18 (?:Jahren?|bist)[^\n]*?(?:Erziehungsberechtigten|Eltern)[^.\n]*\./g, ''],
  [/\s*\((?:mit|nur mit) (?:Einverständnis|Zustimmung|Unterschrift) der (?:Erziehungsberechtigten|Eltern)\)/g, ''],
];
async function alter18(Articles, all) {
  for (const a of all) {
    const body = String(a.body || '');
    let next = body;
    for (const [re, to] of AGE_RULES) next = next.replace(re, to);
    next = next.replace(OLD_LANDING, LANDING);
    if (next !== body) await Articles.save({ id: a.id, body: next });
  }
}

// Neue Kundennummer (26.10.2026): in allen Artikeln beide alten Nummern ersetzen.
async function nummer26(Articles, all) {
  for (const a of all) {
    const body = String(a.body || '');
    const next = body.replace(PHONE_HREF_PREV, 'tel:+4965160344342').replace(PHONE_PREV, '0651 603 443 42');
    if (next !== body) await Articles.save({ id: a.id, body: next });
  }
}

// WhatsApp-Links (26.10.2026): wa.me/49651308524 (alte Studionummer) → Bot-Nummer.
const WA_OLD = /(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com\/send\?phone=)\/?\+?(?:49|0)651308524\b/g;
const WA_NEW = 'https://wa.me/4951328533010';
async function wa26(Articles, all) {
  for (const a of all) {
    const body = String(a.body || '');
    const next = body.replace(WA_OLD, WA_NEW);
    if (next !== body) await Articles.save({ id: a.id, body: next });
  }
}

// Kundennummer (17.11.2026): 0651 603 443 42 (und 0651 493 688 19) → 0651 308524. Geschäftsnummer
// 0651 603 442 05 und WhatsApp-Bot bleiben unberührt.
const PHONE_1711 = '0651 308524';
const PHONE_HREF_1711 = /tel:\+?(?:49|0)651(?:49368819|60344342)\b/g;
const PHONE_PREV_1711 = /(?:\+49[\s-]?(?:\(0\)\s?)?|0049[\s-]?|0)651[\s/-]*(?:4\s?9\s?3\s?6\s?8\s?8\s?1\s?9|6\s?0\s?3\s?[\s-]?4\s?4\s?[\s-]?3\s?4\s?2)\b/g;
async function nummer1711(Articles, all) {
  for (const a of all) {
    const body = String(a.body || '');
    const next = body.replace(PHONE_HREF_1711, 'tel:+49651308524').replace(PHONE_PREV_1711, PHONE_1711);
    if (next !== body) await Articles.save({ id: a.id, body: next });
  }
}

// A-0465 (Markus 18.12.2026): Stoffwechselanalyse 99 €, Stoffwechsel-Coaching 199 € – ersetzt die alten Pakete
// „Basic 19/49 €“ und „Complete+ 29/99 €“ im uvida-Artikel. Nur Artikel mit dem alten Preisblock werden angefasst.
const UVIDA_ALT = /1\. Basic Paket – [\s\S]*?Preis: 29 € \(für Mitglieder\) \| 99 € \(für Nicht-Mitglieder\)/;
const UVIDA_NEU = '1. Stoffwechselanalyse – 99 €: sämtliche Stoffwechselanalysewerte und eine ausführliche Ergebnisbesprechung.\n\n'
  + '2. Stoffwechsel-Coaching – 199 €: alle Werte der Analyse & Ergebnisbesprechung, zusätzliches Beratungsgespräch & gemeinsame Zielsetzung, '
  + 'digitale Ernährungsplanung (3 Monate Betreuung), Ausdauertrainingsplanung (3 Monate Betreuung), inklusive einer erneuten Analyse zum Vorher-Nachher-Vergleich.';
async function uvida1812(Articles, all) {
  for (const a of all) {
    const body = String(a.body || '');
    const next = body.replace(UVIDA_ALT, UVIDA_NEU);
    if (next !== body) await Articles.save({ id: a.id, body: next });
  }
}

const MIGRATIONS = [
  { key: 'herbst26', apply: herbst26 },
  { key: 'alter18', apply: alter18 },
  { key: 'alter18b', apply: alter18 },   // Eltern-Sätze nachgezogen (Regeln erweitert, gleiche Funktion)
  { key: 'nummer26', apply: nummer26 },
  { key: 'wa26', apply: wa26 },
  { key: 'nummer1711', apply: nummer1711 },
  { key: 'uvida1812', apply: uvida1812 },
];

const FLAG = (k) => 'art:mig:' + k;
let done = false;

/**
 * Offene Migrationen ausführen. Articles wird übergeben (kein Zirkel-Import).
 * -> { applied:[keys] }
 */
async function run(Articles, redisPipeline) {
  if (done) return { applied: [] };
  // Erst nach der Erstbefüllung (art:seeded) – sonst hielte seedDefaults() den Store für
  // „schon befüllt" und legte die Standard-Artikel nicht an.
  let seeded = null;
  try { [seeded] = await redisPipeline([['GET', 'art:seeded']]); } catch (e) { return { applied: [] }; }
  if (!seeded) return { applied: [] };
  const applied = [];
  for (const m of MIGRATIONS) {
    let got = null;
    try { [got] = await redisPipeline([['SET', FLAG(m.key), String(Date.now()), 'NX']]); } catch (e) { return { applied: applied }; }
    if (got !== 'OK' && got !== true && got !== 1) continue;          // schon gelaufen
    try {
      await m.apply(Articles, await Articles.listRaw());
      applied.push(m.key);
    } catch (e) {
      try { await redisPipeline([['DEL', FLAG(m.key)]]); } catch (x) {}   // beim nächsten Mal erneut versuchen
      return { applied: applied };
    }
  }
  done = true;
  return { applied: applied };
}

function _reset() { done = false; }

module.exports = { run, MIGRATIONS, UVIDA_NEU, uvida1812, HERBST_TITLE, HERBST_BODY, PHONE_NEW, PHONE_PREV, _reset };
