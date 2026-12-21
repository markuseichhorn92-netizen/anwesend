'use strict';
// A-0551 Wahrheits-Schutz (Markus 21.12.2026: „dass alles immer wahrheitsgemäß ist … Termine, Öffnungszeiten, Sonderöffnungszeiten,
// Feiertage, einfach alles“). Regressionsfälle aus der Stichprobe der letzten 7 Tage (anonymisiert).
// Geprüft: (A) Wochentag↔Datum, (B) Öffnungs-/Feiertagszeiten, (C) Preise/Gratiswochen, (D) Vertrag/Fähigkeiten, (E) Angebote/WLAN,
// (F) Telefon, (G) Auslastung, (H) Team-Zusagen + echter Team-Hinweis, (I) Garantien/Normwerte, (J) richtige Sätze bleiben,
// (K) Werkzeugergebnisse nie still gekürzt, (L) Öffnungszeiten fürs Modell, (M) echter Versandweg, (N) beobachten/aus, (O) Tagesbericht.
process.env.MAGICLINE_MODE = 'mock';
process.env.WA_WAHRHEIT = 'an';
process.env.WA_TERMIN_PRUEFUNG = '1';
['WA_UEBERLENA', 'WA_KNOEPFE', 'WA_MENUE', 'WA_PLAN_SCHUTZ'].forEach((k) => { delete process.env[k]; });
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
const notizen = []; const alarme = [];
inject('lib/inbox.js', { addNote: async (m, v, n) => { notizen.push({ m, v, n }); return {}; }, alertTeam: async (m, v, g) => { alarme.push({ m, v, g }); return {}; }, reply: async () => ({}), appendSend: async () => ({}), get: async () => null });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null }); return { ok: true, channel: 'whatsapp' }; } });

const W = require('../lib/wahrheitsSchutz');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Montag, 21.12.2026, 11:58 Berlin
const JETZT = Date.parse('2026-12-21T10:58:00Z');
const WERKTAG = { closed: false, slots: [{ open: '09:30', close: '13:00' }, { open: '15:00', close: '21:30' }] };
const QUELLE = {
  openingHours: { monday: WERKTAG, tuesday: WERKTAG, wednesday: WERKTAG, thursday: WERKTAG, friday: WERKTAG,
    saturday: { closed: false, slots: [{ open: '13:00', close: '18:00' }] }, sunday: { closed: false, slots: [{ open: '09:00', close: '15:00' }] } },
  specialDays: W.FAKTEN.sondertage,
};
const TURN = { turn: true, werkzeuge: '', belegText: '', teamBelegt: false };
const P = (t, c) => W.pruefe(t, Object.assign({ jetzt: JETZT, quelle: QUELLE }, c || {}));
const stopp = (t, regel, c) => { const r = P(t, c); return !r.ok && r.fehler.some((f) => f.regel === regel) ? r : null; };
const durch = (t, c) => P(t, c).ok;

(async () => {
  // ── (A) Wochentag ↔ Datum ──
  let r = stopp('Dienstag, 24.12.2026, 19:00–20:00 Uhr passt! 💪 Welche Terminart möchtest du?', 'wochentag_datum');
  ok(r && /24\.12\. ist ein Donnerstag/.test(r.text) && !/Dienstag, 24\.12/.test(r.text), 'A1 „Dienstag, 24.12.“ → Korrektur Donnerstag');
  ok(stopp('Wir sehen uns am Mo, 22.12. um 15 Uhr.', 'wochentag_datum'), 'A2 Kurzform „Mo, 22.12.“ (ist Dienstag)');
  ok(stopp('Der 31.12. (Mittwoch) ist Silvester.', 'wochentag_datum'), 'A3 „31.12. (Mittwoch)“');
  ok(durch('Am Di 22.12. um 15:00 Uhr hast du deinen Termin.') && durch('Do 24.12. ist Heiligabend.'), 'A4 richtige Paare bleiben');

  // ── (B) Öffnungs-/Feiertagszeiten ──
  ok(durch('Hallo <Name>, ein Hinweis zu deinem Termin: An Heiligabend (24.12.) haben wir nur von 9 bis 15 Uhr geöffnet. Abends gibt es keinen Termin.'), 'B1 Heiligabend 9–15 (Stichprobe, richtig) bleibt');
  r = stopp('Am 24.12. haben wir ganz normal von 9:30 bis 21:30 Uhr geöffnet.', 'zeit_falsch');
  ok(r && /Donnerstag, 24\.12\. \(Heiligabend\), haben wir von 9 bis 15 Uhr geöffnet/.test(r.text), 'B2 falsche Heiligabend-Zeit → richtige Zeit');
  r = stopp('Am Donnerstag haben wir von 9:30 bis 13 Uhr und von 15 bis 21:30 Uhr geöffnet.', 'zeit_falsch');
  ok(r && /Heiligabend/.test(r.text), 'B3 „am Donnerstag“ = diese Woche = Heiligabend');
  ok(durch('Donnerstags haben wir von 9:30 bis 13 Uhr und von 15 bis 21:30 Uhr geöffnet.'), 'B4 „donnerstags“ = normale Woche');
  ok(stopp('An Silvester haben wir von 10 bis 15 Uhr geöffnet.', 'zeit_falsch'), 'B5 Silvester nur 10–13');
  ok(durch('An Neujahr haben wir geschlossen.') && durch('Am 01.01. ist das Studio geschlossen.'), 'B6 Neujahr geschlossen stimmt');
  r = stopp('Heute haben wir geschlossen.', 'geschlossen_falsch');
  ok(r && /Montag, 21\.12\., haben wir von 9:30 bis 13 Uhr und von 15 bis 21:30 Uhr geöffnet/.test(r.text), 'B7 „heute geschlossen“ an einem Öffnungstag');
  ok(stopp('Am 01.01. haben wir von 9 bis 15 Uhr offen.', 'offen_falsch'), 'B8 offen an Neujahr');
  ok(durch('Werktags ist von 13 bis 15 Uhr Mittagspause.') && durch('Samstags haben wir von 13 bis 18 Uhr offen.') && durch('Am Sonntag, 27.12., haben wir von 9 bis 15 Uhr geöffnet.'), 'B9 normale Zeiten (27.–30.12. normal) bleiben');
  ok(stopp('Auch an Heiligabend machen wir von 13 bis 15 Uhr Mittagspause.', 'mittagspause'), 'B10 Mittagspause an Heiligabend gibt es nicht');
  ok(durch('Zwischen 13 und 15 Uhr ist werktags meist geschlossen.') && durch('Hast du am 24.12. Zeit?'), 'B11 vage Sätze und Fragen werden nicht geprüft');

  // ── (C) Preise ──
  r = stopp('Das Complete+ Paket (29 € für Mitglieder) beinhaltet sogar 3 Monate Ernährungsbetreuung.', 'betrag_unbelegt', TURN);
  ok(r && r.team && r.text === W.TEAM_SATZ, 'C1 alter Preis „29 €“ (ungültig) → ehrlich + Team');
  ok(durch('Der 52-Wochen-Tarif kostet 12 € pro Woche, insgesamt 663 € inklusive 39 € Aktivierungsgebühr.', TURN) && durch('Die Stoffwechselanalyse kostet 99 €.', TURN), 'C2 Tarife/Preise aus der Faktenquelle bleiben');
  ok(durch('Deine Bestellung über 34,90 € ist unterwegs.', { turn: true, werkzeuge: 'shop_orders', belegText: '{"total":34.9}' }), 'C3 Betrag aus dem Werkzeugergebnis bleibt');
  ok(stopp('Wenn du 2 Freunde wirbst, bekommst du 2 Wochen gratis.', 'gratis_unbelegt', TURN), 'C4 „2 Wochen gratis“ (gibt es nicht)');
  ok(durch('Für jeden geworbenen Freund bekommst du 4 Wochen beitragsfrei oder 50 Punkte.', TURN), 'C5 Freunde werben 4 Wochen beitragsfrei stimmt');
  ok(stopp('Bis Silvester gibt es 20 % Rabatt auf den Beitrag.', 'prozent_unbelegt', TURN), 'C6 erfundener Rabatt');

  // ── (D) Vertrag / eigene Fähigkeiten ──
  ok(stopp('Du kannst dich also jederzeit mit einer 4-Wochen-Frist abmelden.', 'kuendigung_ohne_vertrag', TURN), 'D1 „jederzeit kündigen“ ohne Vertragsblick');
  ok(durch('Nach der Erstlaufzeit kannst du mit 4 Wochen Frist kündigen.', TURN), 'D2 richtige Kündigungsregel bleibt');
  ok(stopp('Ich bin Lena – aber ich habe keinen Zugriff auf Mitgliedsdaten.', 'zugriff_verneint', { turn: true, werkzeuge: 'live_daten', belegText: '' }), 'D3 „kein Zugriff“ bei erkanntem Mitglied');

  // ── (E) Angebote ──
  ok(stopp('Wir haben auch eine Sauna, die du nach dem Training nutzen kannst.', 'nicht_angeboten'), 'E1 Sauna');
  ok(stopp('Unsere Kurse findest du im Kursplan in der App.', 'nicht_angeboten'), 'E2 Kurse');
  ok(durch('Kurse bieten wir nicht an, aber Steffi gibt privat Kursstunden.') && durch('Wir sind ideal fürs Training nach der Physiotherapie.'), 'E3 Verneinungen/Anschlusstraining bleiben');
  ok(stopp('Perfekt! Dein Plan kommt in den nächsten Tagen per E-Mail – mit Übungen für dein Ziel.', 'plan_per_mail', TURN), 'E4 Plan per E-Mail');
  ok(stopp('Gerne! Für eine professionelle Ernährungsplanung haben wir den Partner *Upfit*.', 'fremdanbieter', TURN), 'E5 UpFit');
  ok(stopp('Kostenloses WLAN steht dir offen. Den Netzwerknamen und das Passwort bekommst du an der Theke.', 'wlan_passwort', TURN), 'E6 WLAN-Passwort an der Theke');
  ok(durch('Dein Ernährungsplan steckt als Ernährungsmodul in der Fit-Inn-App und ist für Mitglieder kostenlos.', TURN), 'E7 Ernährungsmodul kostenlos bleibt (Stichprobe)');

  // ── (F) Telefon ──
  r = stopp('Ruf uns gern an unter 0651 493 688 19.', 'telefon_falsch');
  ok(r && /0651 308524/.test(r.text) && /Ruf uns gern an/.test(r.text), 'F1 alte Nummer → Kundennummer, Satz bleibt');
  ok(durch('Ruf uns gern an unter 0651 308524.') && durch('Deine Nummer 0151 23456789 ist hinterlegt.'), 'F2 richtige Nummer und Handynummern bleiben');

  // ── (G) Auslastung ──
  ok(stopp('Super! Mittags ist eine gute Wahl – da ist es gerade *medium* ausgelastet, also nicht zu voll. 😊', 'auslastung_ohne_live', TURN), 'G1 „gerade medium ausgelastet“ ohne Live-Wert');
  ok(durch('Gerade ist es angenehm ruhig (etwa 38 % Auslastung).', { turn: true, werkzeuge: 'utilization_now', belegText: '{"prozent":38}' }), 'G2 mit Live-Wert bleibt');

  // ── (H) Team-Zusagen ──
  r = stopp('Ah, super! 💪 Der Plan ist noch nicht in der App hinterlegt – ein Trainer macht das zeitnah für dich.', 'team_zusage_ohne_auftrag', TURN);
  ok(r && r.team && /an unser Team weitergegeben/.test(r.text) && !/macht das zeitnah/.test(r.text), 'H1 „ein Trainer macht das zeitnah“ ohne Auftrag');
  ok(stopp('Das dauert etwa eine Minute, dann melde ich mich. 💪', 'lena_meldet_sich', TURN), 'H2 „dann melde ich mich“');
  ok(durch('Ich habe das an unser Team weitergegeben.', Object.assign({}, TURN, { teamBelegt: true })), 'H3 mit echtem Team-Auftrag bleibt');
  ok(durch('Wenn du möchtest, gebe ich das an unser Team weiter?', TURN) && durch('Beim Einführungstraining zeigt dir ein Trainer alle Geräte.', TURN), 'H4 Angebote/Beschreibungen bleiben');
  ok(durch('Ein Trainer meldet sich bei dir.'), 'H5 außerhalb eines Durchlaufs (Skripte) keine Zusage-Prüfung');

  // ── (I) Garantien / Normwerte ──
  ok(stopp('Mit dem Training wirst du garantiert abnehmen.', 'garantie'), 'I1 Garantie');
  ok(stopp('Das klingt nach einer Sehnenscheidenentzündung.', 'diagnose'), 'I2 Diagnose');
  ok(stopp('Der Idealbereich liegt bei 6–17 %.', 'normwert_unbelegt', TURN), 'I3 Normwert ohne Quelle (Stichprobe)');
  ok(durch('Eine Garantie kann ich dir nicht geben, aber regelmäßiges Training hilft.'), 'I4 „keine Garantie“ bleibt');

  // ── (J) Gemischte Nachricht: nur der falsche Satz wird ersetzt ──
  r = P('Hi! Am 24.12. haben wir von 9:30 bis 21:30 Uhr offen. Getränke sind inklusive. Bis bald!');
  ok(!r.ok && /Getränke sind inklusive\./.test(r.text) && /Bis bald!/.test(r.text) && /9 bis 15 Uhr/.test(r.text), 'J1 Rest der Nachricht bleibt');

  // ── (K) Werkzeugergebnisse nie still kürzen ──
  const gross = { ok: true, slots: Array.from({ length: 80 }, (_, i) => ({ start: '2026-12-22T' + String(9 + (i % 12)).padStart(2, '0') + ':00:00+01:00', end: null, trainer: '', notiz: 'x'.repeat(40) })) };
  const k = W.ergebnisText(gross, 4000, { werkzeug: 'find_appointment_slots' });
  const kj = JSON.parse(k);
  ok(k.length <= 4000 && kj.gekuerzt === true && /GEKÜRZT/.test(kj.hinweis) && kj.zeichen > 4000, 'K1 zu lang → gültiges JSON mit Kürzungs-Hinweis ans Modell');
  const leer = { ok: true, data: { a: 1, b: null, c: '', d: [], e: 'x'.repeat(30) } };
  ok(W.ergebnisText(leer, 70) === JSON.stringify({ ok: true, data: { a: 1, e: 'x'.repeat(30) } }), 'K2 erst kompakt (leere Felder weg) statt kürzen');
  ok(stats.includes('wa_wahrheit_gekuerzt'), 'K3 Kürzung wird gezählt');

  // ── (L) Öffnungszeiten fürs Modell ──
  const om = W.oeffnungFuersModell(QUELLE, JETZT, 14);
  ok(om.naechsteTage.some((z) => z === 'Do 24.12. Heiligabend: 9–15 Uhr') && om.naechsteTage.some((z) => z === 'Fr 01.01. Neujahr: geschlossen') && om.naechsteTage[0].indexOf('Mo 21.12. (heute)') === 0, 'L1 nächste Tage mit Datum, Wochentag, Feiertag');
  ok(/Do 24\.12\. Heiligabend: 9–15 Uhr/.test(W.regel(JETZT)) && /663 €/.test(W.regel(JETZT)), 'L2 Regel + Faktenblock im Prompt');
  ok(W.quelleSync().specialDays.some((d) => d.date === '2026-12-24'), 'L3 ohne Dashboard: Sondertage aus der Faktenquelle (Magicline kennt sie nicht)');

  // ── (M) echter Versandweg ──
  W._reset();
  global.fetch = async (u) => { if (/dashboard-prod/.test(String(u))) return { ok: true, json: async () => QUELLE }; throw new Error('kein Netz im Test'); };
  try { require('../lib/terminPruefung')._resetQuelle(); } catch (e) {}
  const realNow = Date.now; Date.now = () => JETZT;
  const UL = require('../lib/ueberLena');
  const WA = require('../lib/waAssistant');
  UL.beginTurn(5151, { frage: 'Habt ihr an Heiligabend auf?' });
  sent.length = 0;
  await WA.ownerReply(5151, 'V9', 'Klar! Am 24.12. haben wir ganz normal von 9:30 bis 21:30 Uhr offen. 💪', 'Lena');
  ok(sent.length === 1 && /9 bis 15 Uhr/.test(sent[0].text) && !/21:30/.test(sent[0].text), 'M1 ownerReply: falsche Feiertagszeit geht nicht raus');
  sent.length = 0; notizen.length = 0; alarme.length = 0;
  await WA.ownerReply(5151, 'V9', 'Ein Trainer meldet sich morgen bei dir und ruft dich an.', 'Lena');
  ok(sent.length === 1 && /an unser Team weitergegeben/.test(sent[0].text) && notizen.length === 1 && alarme.length === 1 && alarme[0].g.code === 'wahrheit', 'M2 Team-Zusage → echter Team-Hinweis + Alarm');
  ok(!/\d{6,}/.test(notizen[0].n.text.replace(/Entwurf:[\s\S]*/, '')), 'M3 Team-Hinweis ohne Nummern');
  sent.length = 0; notizen.length = 0;
  await WA.ownerReply(5151, 'V9', 'Ich habe das an unser Team weitergegeben.', 'Lena');
  ok(sent.length === 1 && notizen.length === 0, 'M4 danach kein doppelter Team-Hinweis');
  sent.length = 0;
  await WA.ownerChoice(5151, 'V9', 'Wir haben auch eine Sauna – möchtest du sie nach dem Training nutzen?', [{ id: 'opt_1', title: 'Ja, gern' }, { id: 'opt_2', title: 'Nein, danke' }], null, 'Lena');
  ok(sent.length === 1 && /Sauna haben wir im Fit-Inn nicht/.test(sent[0].text) && !(sent[0].buttons && /Ja, gern/.test(JSON.stringify(sent[0].buttons))), 'M5 ownerChoice: falscher Fragetext → geprüfte Fassung ohne alte Knöpfe');
  sent.length = 0;
  await WA.ownerReply(5151, 'V9', 'Wir haben auch eine Sauna.', 'System');
  ok(sent.length === 1 && /eine Sauna/.test(sent[0].text) && !/nicht/.test(sent[0].text), 'M6 System-/feste Texte werden nicht angefasst');
  sent.length = 0;
  await WA.ownerReply(5151, 'V9', 'Am Dienstag, 22.12., haben wir von 9:30 bis 13 Uhr und von 15 bis 21:30 Uhr geöffnet.', 'Lena');
  ok(sent.length === 1 && /Dienstag, 22\.12\., haben wir von 9:30 bis 13 Uhr/.test(sent[0].text), 'M7 richtige Antwort geht unverändert raus');
  UL.endTurn(5151);

  // ── (N) beobachten / aus ──
  process.env.WA_WAHRHEIT = 'beobachten';
  let g = await W.guard(1, 'Wir haben auch eine Sauna.', { quelle: QUELLE, jetzt: JETZT });
  ok(!g.blocked && g.text === 'Wir haben auch eine Sauna.' && g.fehler.length === 1, 'N1 beobachten: zählt, ändert nichts');
  process.env.WA_WAHRHEIT = 'aus';
  g = await W.guard(1, 'Wir haben auch eine Sauna.', { quelle: QUELLE, jetzt: JETZT });
  ok(!g.blocked && !g.fehler && W.regel() === '' && W.ergebnisText(gross, 4000).length === 4000, 'N2 aus: alter Stand (keine Prüfung, keine Regel, hartes Kürzen wie vorher)');
  sent.length = 0;
  await WA.ownerReply(5152, 'V9', 'Wir haben auch eine Sauna.', 'Lena');
  ok(sent.length === 1 && /eine Sauna\./.test(sent[0].text), 'N3 aus: Versand wie vorher');
  process.env.WA_WAHRHEIT = 'an';

  // ── (O) Tagesbericht ohne Personendaten ──
  const tb = await W.tagesbericht(W.berlinTag(new Date(JETZT)));
  ok(tb.anzahl >= 4 && /Wahrheits-Schutz/.test(tb.text) && /Öffnungs-\/Feiertagszeit falsch/.test(tb.text), 'O1 Tagesbericht mit Zählern und Mustern');
  ok(!/5151|V9|Trainer meldet sich morgen/.test(JSON.stringify(tb)), 'O2 keine Personendaten/Texte im Bericht');
  ok(stats.some((s) => /^wa_wahrheit_(oeffnung|zusage|angebot)$/.test(s)), 'O3 Zähler je Art');
  Date.now = realNow;

  console.log('wahrheit-a0551: ' + n + ' Prüfungen ok');
})().catch((e) => { console.error(e); process.exit(1); });
