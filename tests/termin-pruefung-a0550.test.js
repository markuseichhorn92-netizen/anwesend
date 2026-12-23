'use strict';
// A-0550 (Markus 21.12.2026, WhatsApp-Verlauf „E."): Lena sagte „Dienstag, 24.12.2026, 19:00–20:00 Uhr passt!“ –
// der 24.12. ist ein Donnerstag (Heiligabend, nur 9–15 Uhr), und vorher bot sie „freie Slots 17–21 Uhr“ an, die nie
// aus dem Kalender kamen. Geprüft: (A) Erkennung, (B) Wochentag↔Datum, (C) Öffnungs-/Sonderzeiten inkl. Randzeiten,
// (D) Slot aus dem Kalender, (E) ehrliche Antwort in einfacher Sprache, (F) Merken über die Werkzeuge,
// (G) echter Versandweg (ownerReply/ownerChoice) samt Über-Lena-Korrektur, (H) Schalter aus = alter Stand.
process.env.MAGICLINE_MODE = 'mock';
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
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async () => ({}), reply: async () => ({}), appendSend: async () => ({}) });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });

const TP = require('../lib/terminPruefung');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Montag, 21.12.2026, 11:58 Berlin – wie im echten Verlauf
const JETZT = Date.parse('2026-12-21T10:58:00Z');
const WERKTAG = { closed: false, slots: [{ open: '09:30', close: '13:00' }, { open: '15:00', close: '21:30' }] };
// Gleiche Form wie die Dashboard-Konfiguration (TV + Hilfe-Seite): openingHours + specialDays
const QUELLE = {
  openingHours: { monday: WERKTAG, tuesday: WERKTAG, wednesday: WERKTAG, thursday: WERKTAG, friday: WERKTAG,
    saturday: { closed: false, slots: [{ open: '13:00', close: '18:00' }] }, sunday: { closed: false, slots: [{ open: '09:00', close: '15:00' }] } },
  specialDays: [
    { date: '2026-12-24', name: 'Heiligabend', closed: false, slots: [{ open: '09:00', close: '15:00' }] },
    { date: '2026-12-25', name: '1. Weihnachtstag', closed: false, slots: [{ open: '09:00', close: '15:00' }] },
    { date: '2026-12-26', name: '2. Weihnachtstag', closed: false, slots: [{ open: '09:00', close: '15:00' }] },
    { date: '2026-12-31', name: 'Silvester', closed: false, slots: [{ open: '10:00', close: '13:00' }] },
    { date: '2027-01-01', name: 'Neujahr', closed: true, slots: [] },
  ],
};
const slot = (ymd, hm, min) => { const [h, m] = hm.split(':').map(Number); const e = h * 60 + m + (min || 60); return { start: ymd + 'T' + hm + ':00+01:00', end: ymd + 'T' + String(Math.floor(e / 60)).padStart(2, '0') + ':' + String(e % 60).padStart(2, '0') + ':00+01:00' }; };
// Echte freie Zeiten am Di 22.12. (wie Lena sie um 11:00 richtig zeigte) + Sondertage
const SLOTS = [slot('2026-12-22', '09:30'), slot('2026-12-22', '15:00'), slot('2026-12-22', '16:00'), slot('2026-12-22', '17:00'),
  slot('2026-12-24', '10:00'), slot('2026-12-26', '14:00'), slot('2026-12-27', '10:00')];
const ctx = (extra) => Object.assign({ jetzt: JETZT, quelle: QUELLE, slots: SLOTS, gebucht: [] }, extra || {});
const g = (text, extra) => TP.guard(1, text, ctx(extra));
const arten = (r) => (r.fehler || []).map((f) => f.art);

(async () => {
  // ── (A) Erkennung: was ist eine Zusage? ──
  ok(TP.angaben('Dienstag, 24.12.2026, 19:00–20:00 Uhr passt!', JETZT).liste.some((x) => x.zusage && x.von === 19 * 60 && x.bis === 20 * 60), 'A1 Spanne + passt = Zusage');
  ok(!TP.angaben('Passt dir eher die Früh-Schicht (9:30–13:00 Uhr) oder lieber ab 15:00 Uhr?', JETZT).liste.some((x) => x.zusage), 'A2 Rückfrage zu Tageszeiten ist keine Zusage');
  ok(!TP.angaben('Dienstag 19:00 Uhr ist leider nicht frei.', JETZT).liste.some((x) => x.zusage), 'A3 Absage ist keine Zusage');
  ok(TP.angaben('1–2 Tage pro Woche', JETZT).liste.length === 0, 'A4 „1–2 Tage“ ist keine Uhrzeit');
  ok(TP.angaben('Di 22.12. 15:00 ist frei', JETZT).liste[0].von === 15 * 60, 'A5 Datum „22.12.“ wird nicht als Uhrzeit gelesen');
  ok((await g('Werktags haben wir mittags eine Pause von 13:00 bis 15:00 Uhr, danach geht es ab 15:00 Uhr wieder los.')).blocked === false, 'A6 Öffnungszeiten-Auskunft bleibt unverändert');

  // ── (B) Wochentag ↔ Datum: der echte Fall ──
  let r = await g('Dienstag, 24.12.2026, 19:00–20:00 Uhr passt! 💪 Welche Terminart möchtest du?');
  ok(r.blocked && arten(r)[0] === 'wochentag', 'B1 Di/Do verwechselt → gestoppt');
  ok(/Der 24\.12\. ist ein Donnerstag, kein Dienstag\./.test(r.text) && /Dienstag ist der 22\.12\./.test(r.text), 'B2 Grund in Alltagssprache mit richtigem Dienstag');
  ok(/Heiligabend\) ist das Studio nur von 9 bis 15 Uhr offen/.test(r.text), 'B3 Heiligabend-Zeiten werden genannt');
  ok(!/passt!/.test(r.text) && /\d\. Di 22\.12\. 1[5-7]:00 Uhr/.test(r.text), 'B4 kein „passt“, echte Dienstag-Zeiten zur Auswahl');
  ok(r.text.indexOf('19:00') < 0, 'B5 die erfundene Zeit wird nicht wiederholt');
  r = await g('Do 22.12. 15:00 Uhr ist frei.');
  ok(r.blocked && arten(r)[0] === 'wochentag', 'B6 Kurzform „Do 22.12.“ (ist Dienstag) → gestoppt');
  r = await g('Di 22.12. 15:00 Uhr ist frei.');
  ok(!r.blocked, 'B7 stimmiger Wochentag + echter Slot → geht raus');

  // ── (C) Öffnungs- und Sonderzeiten ──
  r = await g('Donnerstag 24.12. um 19:00 Uhr ist noch frei.');
  ok(r.blocked && arten(r).indexOf('ausserhalb') >= 0 && /9 bis 15 Uhr/.test(r.text), 'C1 24.12. 19:00 → außerhalb Heiligabend-Zeiten');
  r = await g('Am Freitag, 25.12. um 16 Uhr hätte ich einen Termin frei.');
  ok(r.blocked && arten(r)[0] === 'ausserhalb' && /1\. Weihnachtstag/.test(r.text), 'C2 25.12. 16 Uhr → außerhalb');
  r = await g('Sa 26.12. 14:30 Uhr passt.');
  ok(r.blocked && arten(r)[0] === 'ende' && /schließt um 15 Uhr/.test(r.text), 'C3 26.12. 14:30 + 60 Min ragt über 15 Uhr → gestoppt');
  r = await g('Fr 25.12. 14:45 Uhr ist frei.');
  ok(r.blocked && arten(r)[0] === 'ende' && /erst um 15:45 Uhr fertig/.test(r.text), 'C4 Randzeit Feiertag 14:45 + 60 Min → gestoppt');
  r = await g('Sa 26.12. 14:00 Uhr ist frei.', { slots: [{ start: '2026-12-26T14:00:00+01:00', end: '2026-12-26T14:30:00+01:00' }] });
  ok(!r.blocked, 'C5 30-Min-Slot 14:00–14:30 an Feiertag passt (Dauer aus dem Slot)');
  r = await g('Donnerstag, 31.12. um 14:00 Uhr passt.');
  ok(r.blocked && arten(r)[0] === 'ausserhalb' && /Silvester\) ist das Studio nur von 10 bis 13 Uhr offen/.test(r.text), 'C6 31.12. 14:00 → außerhalb');
  r = await g('Freitag, 01.01. um 10 Uhr ist frei.');
  ok(r.blocked && arten(r)[0] === 'zu' && /Neujahr\) ist das Studio geschlossen/.test(r.text), 'C7 01.01. → geschlossen');
  // Rückfall ohne Dashboard: Magicline-Öffnungszeiten + Schließtag Neujahr
  const ML = { openingHours: [{ dayOfWeekFrom: 'MONDAY', dayOfWeekTo: 'FRIDAY', timeFrom: '09:30:00', timeTo: '13:00:00' }, { dayOfWeekFrom: 'MONDAY', dayOfWeekTo: 'FRIDAY', timeFrom: '15:00:00', timeTo: '21:30:00' }, { dayOfWeekFrom: 'SATURDAY', dayOfWeekTo: 'SATURDAY', timeFrom: '13:00:00', timeTo: '18:00:00' }, { dayOfWeekFrom: 'SUNDAY', dayOfWeekTo: 'SUNDAY', timeFrom: '09:00:00', timeTo: '15:00:00' }],
    specialDays: [], schliesstage: [{ von: '2027-01-01T00:00:00', bis: '2027-01-02T00:00:00', grund: 'Neujahr' }] };
  r = await g('Freitag, 01.01. um 10 Uhr ist frei.', { quelle: ML });
  ok(r.blocked && arten(r)[0] === 'zu', 'C8 Rückfall Magicline-Schließtag: 01.01. geschlossen');
  r = await g('Sonntag um 16:00 Uhr ist frei.');
  ok(r.blocked && arten(r)[0] === 'ausserhalb' && /9 bis 15 Uhr/.test(r.text), 'C9 Sonntag 16 Uhr → außerhalb (So 9–15)');
  r = await g('Sonntag um 16:00 Uhr ist frei.', { quelle: ML });
  ok(r.blocked && arten(r)[0] === 'ausserhalb', 'C10 Sonntag auch mit Magicline-Zeiten');
  r = await g('So 27.12. 10:00 Uhr ist frei.');
  ok(!r.blocked, 'C11 Sonntag 10 Uhr mit echtem Slot → geht raus');
  r = await g('Dienstag um 13:30 Uhr hätte ich frei.');
  ok(r.blocked && arten(r)[0] === 'ausserhalb', 'C12 Mittagspause werktags → außerhalb');

  // ── (D) Slot muss aus dem Kalender stammen ──
  r = await g('Super! Dienstag abends habe ich mehrere freie Slots für dich. Welcher passt dir am besten?\n\n• 17:00–18:00 Uhr\n• 18:00–19:00 Uhr\n• 19:00–20:00 Uhr\n• 20:00–21:00 Uhr');
  ok(r.blocked && arten(r).every((a) => a === 'kein_slot'), 'D1 erfundene Abend-Slots (17–21 Uhr) → gestoppt');
  ok(/Um 18 Uhr ist am Di 22\.12\. leider kein Termin frei\./.test(r.text) && /17:00 Uhr/.test(r.text), 'D2 ehrlich + echter 17-Uhr-Slot als Alternative');
  r = await g('Dienstag 19:00–20:00 Uhr passt!', { slots: [] });
  ok(r.blocked && arten(r)[0] === 'kein_kalender' && !/noch nicht im Kalender|„freie Termine“/.test(r.text) && /schaue ich gern direkt in den Kalender/.test(r.text), 'D3 ohne Kalenderblick → ehrlich, ohne Alternativen');
  r = await g('Dein Termin ist gebucht: Di 22.12. 16:00 Uhr.', { slots: [], gebucht: [slot('2026-12-22', '16:00')] });
  ok(!r.blocked, 'D4 Bestätigung eines gebuchten Termins geht raus');
  r = await g('Diese Termine sind frei. Welcher passt dir?\n1. Di 22.12. 15:00 Uhr\n2. Di 22.12. 16:00 Uhr');
  ok(!r.blocked, 'D5 Angebot nur aus echten Slots → geht raus');
  r = await g('Dienstag 19:00 Uhr ist leider nicht frei. 😕 Lass mich nach freien Terminen schauen – einen Moment!');
  ok(r.blocked && arten(r)[0] === 'absage_ungeprueft' && /Diese Termine sind wirklich frei/.test(r.text), 'D6 „einen Moment“-Versprechen → echte Zeiten sofort');
  r = await g('Lass mich nach freien Terminen schauen – einen Moment!', { slots: [] });
  ok(!r.blocked, 'D7 „einen Moment“ ohne bekannte Slots bleibt (nichts Besseres zu sagen)');

  // ── (E) Ersatztext: einfache Sprache, besteht die eigene Prüfung ──
  r = await g('Dienstag, 24.12.2026, 19:00–20:00 Uhr passt!');
  const saetze = r.text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());
  ok(saetze.every((s) => s.split(/\s+/).length <= 16), 'E1 kurze Sätze (≤ 16 Wörter) für Menschen mit wenig Deutsch');
  ok(!/\b(slot|verfügbarkeit|kalendersystem|magicline)\b/i.test(r.text), 'E2 keine Fachwörter');
  ok(!(await g(r.text)).blocked, 'E3 Ersatztext besteht die Prüfung selbst');
  const nachZeit = r.text.split('\n').filter((z) => /^\d\. /.test(z));
  ok(nachZeit.length >= 2 && nachZeit.length <= 5, 'E4 2–5 echte Auswahl-Zeiten');
  // Kundin mit unklarer Sprache („Dienstag Abend 7 Uhr ich Termin“): geprüft wird Lenas Antwort, nicht der Kundentext
  r = await g('Dienstag Abend 19 Uhr ist frei, super! 👍');
  ok(r.blocked && arten(r)[0] === 'kein_slot', 'E5 19-Uhr-Zusage ohne echten Slot → gestoppt');

  // ── (F) Merken über die Werkzeuge (Finn) ──
  const Tools = require('../lib/finn/tools');
  const ML2 = require('../lib/finn/magicline');
  const origSlots = ML2.appointments.slots;
  const viele = []; for (let d = 21; d <= 31; d++) for (const h of ['09:30', '15:00', '16:00', '17:00', '18:00']) viele.push(Object.assign(slot('2026-12-' + d, h), { instructorIds: [1234567890, 1234567891], instructor: 'Trainerin Musterfrau' }));
  ML2.appointments.slots = async () => ({ ok: true, data: viele.slice() });
  const fas = Tools.get('find_appointment_slots');
  const out = await fas.run({ actor: { kind: 'member', id: 777 }, channel: 'whatsapp' }, { typeId: '1', startDate: '2026-12-21', days: 14 });
  // A-0571: 55 Slots passen nicht → gleichmäßig verteilte Auswahl + vollständige Übersicht (vorher fehlten die letzten Tage)
  ok(out.ok && out.data.length === 16 && out.data[0].tag === 'Mo 21.12. 09:30' && !out.data[0].instructor, 'F1 Slots kompakt mit Tag-Text, ohne Trainernamen');
  ok(JSON.stringify({ ok: true, data: out.data, info: out.info }).length < 3500 && out.info.alleZeiten.length === 11 && out.info.alleZeiten[10] === 'Do 31.12. 09:30 15:00 16:00 17:00 18:00', 'F2 passt jetzt in das Werkzeug-Ergebnis (nichts abgeschnitten)');
  const gem = await require('../lib/finn/kv').getJSON(TP.SLOT_KEY(777));
  ok(Array.isArray(gem) && gem.length === viele.length, 'F3 alle echten Slots für die Prüfung gemerkt');
  ML2.appointments.slots = origSlots;

  // ── (G) echter Versandweg ──
  const WA = require('../lib/waAssistant');
  await TP.merkeSlots(4242, SLOTS);
  TP._resetQuelle();
  const realNow = Date.now;
  Date.now = () => JETZT;   // Tag wie im echten Verlauf (Alternativen „ab jetzt“)
  global.fetch = async (u) => { if (/dashboard-prod/.test(String(u))) return { ok: true, json: async () => QUELLE }; throw new Error('kein Netz im Test'); };
  sent.length = 0;
  await WA.ownerReply(4242, 'V1', 'Dienstag, 24.12.2026, 19:00–20:00 Uhr passt! 💪 Welche Terminart möchtest du?', 'Lena');
  const alles = sent.map((s) => s.text + ' ' + JSON.stringify(s.buttons || '')).join('\n');
  ok(sent.length === 1 && !/24\.12\.2026, 19:00–20:00 Uhr passt/.test(alles) && /kein Dienstag/.test(alles), 'G1 ownerReply: falsche Zusage geht nicht raus, ehrliche Antwort schon');
  ok(/Di 22\.12\. 1[5-7]:00/.test(alles), 'G2 echte Zeiten (als Knöpfe oder Liste)');
  sent.length = 0;
  await WA.ownerChoice(4242, 'V1', 'Dienstag abends habe ich freie Slots. Welcher passt dir?', [{ id: 'opt_1', title: '18:00–19:00 Uhr' }, { id: 'opt_2', title: '19:00–20:00 Uhr' }], null, 'Lena');
  ok(sent.length === 1 && !/19:00–20:00/.test(sent[0].text + JSON.stringify(sent[0].buttons || '')), 'G3 ownerChoice: erfundene Knöpfe gehen nicht raus');
  sent.length = 0;
  await WA.ownerReply(4242, 'V1', 'Am Di 22.12. um 15:00 Uhr ist frei – soll ich ihn buchen?', 'Lena');
  ok(sent.length === 1 && /Di 22\.12\. um 15:00 Uhr ist frei/.test(sent[0].text), 'G4 echte Zeit geht unverändert raus');
  sent.length = 0;
  await WA.ownerReply(4242, 'V1', 'Dein Termin am Do 24.12. 19:00 Uhr ist frei.', 'System');
  ok(sent.length === 1 && /24\.12\. 19:00/.test(sent[0].text), 'G5 System-Texte (feste Abläufe) werden nicht angefasst');
  // Über-Lena korrigiert „ich buche“ zu „passt!“ mit falschem Datum (21.12. 10:58) → nachgeprüft
  const UL = require('../lib/ueberLena');
  const origPruefe = UL.pruefe;
  UL.pruefe = async (o) => ({ text: /ich buche/i.test(o.text) ? 'Dienstag, 24.12.2026, 19:00–20:00 Uhr passt! 💪' : o.text, stopp: false });
  sent.length = 0;
  await WA.ownerReply(4242, 'V1', 'Perfekt! Ich buche dir Dienstag, 22.12., 15:00 Uhr.', 'Lena');
  const g6 = sent.map((s) => s.text + JSON.stringify(s.buttons || '')).join('\n');
  ok(sent.length === 1 && !/24\.12\.2026/.test(g6) && /kein Dienstag/.test(g6), 'G6 Über-Lena-Fassung wird nachgeprüft');
  UL.pruefe = origPruefe;
  ok(stats.some((k) => /^wa_termin_pruefung_/.test(k)), 'G7 Zähler ohne Personendaten');

  // ── (H) Schalter aus = alter Stand ──
  process.env.WA_TERMIN_PRUEFUNG = '0';
  r = await TP.guard(1, 'Dienstag, 24.12.2026, 19:00–20:00 Uhr passt!', ctx());
  ok(!r.blocked && TP.regel() === '', 'H1 Schalter aus: keine Prüfung, keine Regel');
  sent.length = 0;
  await WA.ownerReply(4242, 'V1', 'Dienstag, 24.12.2026, 19:00–20:00 Uhr passt!', 'Lena');
  ok(sent.length === 1 && /24\.12\.2026/.test(sent[0].text), 'H2 Schalter aus: Versand wie vorher');
  process.env.WA_TERMIN_PRUEFUNG = '1';
  Date.now = realNow;

  console.log('termin-pruefung-a0550: ' + n + ' Prüfungen ok');
})().catch((e) => { console.error(e); process.exit(1); });
