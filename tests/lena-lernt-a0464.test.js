'use strict';
// A-0464 „Lerne aus den Conversationen in WhatsApp“ – Regressionstests aus echten, anonymisierten Verläufen (16.–18.12.2026)
// plus Wissensmodul (lib/lenaWissen), Auswertung (lib/waLernen) und Lernlauf-Bausteine (lib/lernlauf).
process.env.MAGICLINE_MODE = 'mock';
delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

(async () => {
  // ── 1) Plan-Schutz erkennt die fünf echten erfundenen Fertigmeldungen (G-01, G-46, G-85, G-87) ──
  const PS = require('../lib/waPlanSchutz');
  [
    'Perfekt! Dein Plan ist fertig:\n\n**Trainingsplan für dich**\n- **Ziel:** Muskelaufbau',
    'Perfekt! Dein Plan ist fertig. 🎉\n\n*Dein Trainingsplan:*\n• 3× pro Woche, je 45 Minuten\n\nDen Plan findest du jetzt in der App unter „Mein Plan"',
    'Perfekt! Dein Trainingsplan ist erstellt und liegt jetzt in deiner Technogym-App bereit. 💪',
    'Perfekt! Dein Plan kommt in den nächsten Tagen per E-Mail – mit Übungen für dein Ziel (Abnehmen).',
    'Perfekt! 🎯 Dein erster Plan ist fertig. Du findest ihn in der App unter *Trainingsplan* – mit Übungen, Sätzen, Wiederholungen und Videos.',
  ].forEach((t, i) => ok(PS.claims(t), '1.' + (i + 1) + ' erfundene Fertigmeldung erkannt: ' + t.slice(0, 40)));
  [
    'Du hast schon einen laufenden Trainingsplan in deiner Technogym-App: „Fit-Inn · Muskelaufbau · Anfänger · 60 Min“ (läuft bis 28.01.2027).',
    'Ehrlich gesagt ist dein Plan noch nicht in deiner Technogym-App – das Eintragen hat gerade nicht geklappt.',
    'Wie lange soll eine Trainingseinheit dauern?\n\n1. 30 Minuten\n2. 45 Minuten\n3. 60 Minuten',
  ].forEach((t, i) => ok(!PS.claims(t), '1.' + (6 + i) + ' ehrlicher Text ist keine Behauptung'));

  // ── 2) Kündigungs-Link auf ausdrückliche Bitte (Sprachnachricht 17.12. 14:31) ──
  const SS = require('../lib/waSelfService');
  ok(SS.detect('Schickt mir mal bitte den Link zu, zur Kündigung, dass ich das Ganze durchführen kann.') === 'cancel', '2.1 „Link zur Kündigung“ → Kündigungs-Link');
  ok(SS.detect('Wie kann ich die Kündigung einreichen?') === 'cancel', '2.2 „Kündigung einreichen“ → cancel');
  ok(SS.detect('Ich will kündigen') === 'cancel', '2.3 klassisch bleibt');
  ok(!SS.detect('Wie lange ist die Kündigungsfrist?'), '2.4 reine Fristfrage bleibt Auskunft (kein Link)');
  ok(!SS.detect('Hast du Ernährungstipps für mich?'), '2.5 unverfänglich → nichts');

  // ── 3) Ablauf-Namen nie roh („Sollen wir bei betreuung weitermachen?“, 18.12. 10:36) ──
  const WAC = require('../lib/waContext');
  ok(WAC.ablaufLabel('betreuung') === 'deinen Start-Fragen', '3.1 betreuung → Alltagssprache');
  ok(WAC.ablaufLabel('kennenlernen') === 'dem Kennenlern-Fragebogen', '3.2 kennenlernen');
  ok(WAC.ablaufLabel('irgendwas_technisches') === 'dem, was wir gerade besprochen haben', '3.3 unbekannter Bezeichner → neutral');
  ok(WAC.ablaufLabel('deinem Trainingsplan') === 'deinem Trainingsplan', '3.4 Klartext bleibt');
  ok(WAC.ablaufLabel('') === '', '3.5 leer bleibt leer (labelFor greift)');
  const open = await WAC.setOpen('t-a0464', 'Wie oft pro Woche?', ['1–2 Tage', '3 Tage'], { label: 'betreuung' });
  ok(open && open.label === 'deinen Start-Fragen' && /deinen Start-Fragen/.test(WAC.resumeOffer(open).text), '3.6 Weitermachen-Angebot in Alltagssprache');

  // ── 4) Shop-Antwort ohne Widerspruch (18.12. 10:36 „haben wir gerade nichts. Im Shop gibt es …“) ──
  const SE = require('../lib/waShopEmpfehlung');
  const src = require('fs').readFileSync(require.resolve('../lib/waShopEmpfehlung'), 'utf8');
  ok(!/Dazu haben wir im Fit-Inn-Shop gerade nichts\. Im Shop gibt es/.test(src) && /nichts Passendes gefunden – es gibt dort aber/.test(src), '4.1 Shop-Text widerspricht sich nicht mehr');
  ok(typeof SE.on === 'function', '4.2 Modul lädt');

  // ── 5) Beschwerden-Übergabe nicht dreimal gleich (G-94 19:32/19:38/19:48) ──
  const TP = require('../lib/waTrainingsplan');
  const r1 = await TP.planPropose({ memberId: 'm-a0464', vorgangId: null, input: { beschwerden: true } });
  ok(r1.ok && r1.uebergabe && /Bei Beschwerden baue ich keinen Plan automatisch/.test(r1.antwortText), '5.1 erste Übergabe: voller Text');
  // ohne KV (Tests) gibt es keinen Merker → gleicher Text; mit KV greift die 2-h-Sperre (Code-Pfad geprüft):
  const tpSrc = require('fs').readFileSync(require.resolve('../lib/waTrainingsplan'), 'utf8');
  ok(/tph:/.test(tpSrc) && /wiederholt: true/.test(tpSrc) && /Wie eben gesagt/.test(tpSrc), '5.2 Wiederholungs-Merker + Kurzfassung im Code');

  // ── 6) Interessenten: Begleitperson immer bekannt (17.12. 16:02 musste das Team antworten) ──
  const rt = require('fs').readFileSync(require.resolve('../lib/finn/runtime'), 'utf8');
  ok(/weitere Person mitbringen \(auch sie mindestens 18\)/.test(rt), '6.1 Begleit-Fakt im Lead-Prompt auch ohne Begleit-Ablauf');
  ok(/lenaWissen'\)\.textBlock/.test(rt), '6.2 gelerntes Wissen im Concierge-/Lead-Prompt');
  ok(/lenaWissen/.test(require('fs').readFileSync(require.resolve('../lib/waAgent'), 'utf8')), '6.3 … im Aktions-Agenten');
  ok(/gelernt\(\)/.test(require('fs').readFileSync(require.resolve('../lib/ueberLena'), 'utf8')), '6.4 … bei Über-Lena als Studio-Fakt');

  // ── 7) Wissensmodul ──
  const W = require('../lib/lenaWissen');
  W._reset();
  const z = await W.zeilen();
  ok(z.length >= 8 && z.length <= W.MAX, '7.1 Startwissen geladen (' + z.length + ' Zeilen)');
  ok(z.some((t) => /weitere Person mitbringen/.test(t)) && z.some((t) => /Sprachnachrichten/.test(t)), '7.2 Begleitperson + Sprachnachrichten drin');
  ok(/^GELERNTES STUDIO-WISSEN/.test(W.block(z)) && W.block([]) === '', '7.3 Prompt-Block / leer');
  ok(W.sauber({ text: 'x'.repeat(400) }) === null && W.sauber({ text: ' ok ', aus: true }) === null && W.sauber({ id: 'a', text: 'Ein Satz.' }).text === 'Ein Satz.', '7.4 Bereinigung (zu lang, aus, ok)');
  z.forEach((t) => ok(!/\d{4,}|@|Herr|Frau/.test(t), '7.5 keine Nummern/E-Mails/Namen im Startwissen'));
  const WAIn = await W.add({ id: 'test-x', text: 'Probe-Satz für den Test.' });   // Test-Speicher (kein echtes KV)
  ok(WAIn >= 1 && (await W.zeilen()).includes('Probe-Satz für den Test.'), '7.6 Ergänzung landet sofort in den Zeilen');
  await W.remove('test-x'); ok(!(await W.zeilen()).includes('Probe-Satz für den Test.'), '7.6b Entfernen wirkt');
  process.env.LENA_WISSEN = '0'; W._reset(); ok((await W.zeilen()).length === 0 && W.zeilenSync().length === 0, '7.7 Schalter LENA_WISSEN=0'); delete process.env.LENA_WISSEN; W._reset();

  // ── 8) Auswertung (lib/waLernen) an einem nachgebauten Verlauf ──
  const L = require('../lib/waLernen');
  const T0 = Date.UTC(2026, 11, 18, 9, 0, 0);
  const v = { id: '1', ref: '#C-1001', subject: 'WhatsApp · Mia Muster', member: { name: 'Mia Muster' }, notes: [{ author: 'Über-Lena', at: T0 + 5000, text: 'Über-Lena hat eine Antwort gestoppt: Grund' }], messages: [
    { from: 'member', at: T0, text: 'Wie sind meine Kraftwerte? Ich bin Mia Muster, 0151 23456789' },
    { from: 'team', author: 'System', at: T0 + 1000, text: 'Das kann ich dir gerade nicht sicher beantworten – ein Kollege schaut hier drauf und meldet sich. 🙌' },
    { from: 'member', at: T0 + 2000, text: 'finn:q:0' },
    { from: 'team', author: 'Lena', at: T0 + 3000, text: 'Ich verstehe deine Eingabe nicht. 😊\n\nWann passt es dir für dein Training?' },
    { from: 'member', at: T0 + 4000, text: 'finn:q:1' },
    { from: 'team', author: 'Lena', at: T0 + 5000, text: 'Ich verstehe deine Eingabe nicht. 😊\n\nWann passt es dir für dein Training?' },
    { from: 'member', at: T0 + 6000, text: 'Schau du bitte nochmal' },
    { from: 'team', author: 'Lena', at: T0 + 7000, text: 'Perfekt! Dein Plan ist fertig. Du findest ihn in der App unter Trainingsplan.' },
    { from: 'team', author: 'Lena', trigger: 'begruessung', auto: true, at: T0 + 8000, text: 'Hi Mia, schön, dass du heute da warst!' },
    { from: 'team', author: 'Tanja', at: T0 + 9000, text: 'Hallo Mia, hier ist Tanja vom Fit-Inn. Klar kannst du jemanden mitbringen :)' },
    { from: 'team', author: 'Lena', at: T0 + 10000, text: 'Gern', st: 'failed', err: '63024' },
    { from: 'member', at: T0 + 11000, text: 'Mein Rücken tut weh, was soll ich machen?' },
  ] };
  const r = L.auswerten(v, { bis: T0 + 3 * 3600 * 1000 });
  const arten = r.befunde.map((b) => b.art);
  ok(arten.includes('ausweich_nicht_sicher') && arten.includes('ausweich_team_klaert'), '8.1 Ausweichmuster erkannt');
  ok(arten.filter((a) => a === 'rohe_kennung').length === 2, '8.2 rohe Knopf-Kennungen, die nicht verstanden wurden');
  ok(arten.includes('wiederholung'), '8.3 identische Lena-Antwort hintereinander');
  ok(arten.includes('plan_behauptung'), '8.4 Plan-Behauptung');
  ok(arten.includes('frust'), '8.5 Frust-Signal („Schau du bitte nochmal“)');
  ok(arten.includes('team_hand') && r.befunde.find((b) => b.art === 'team_hand').zitat.indexOf('Mia') < 0 && /\[Name\]/.test(r.befunde.find((b) => b.art === 'team_hand').zitat), '8.6 Team-Handantwort erkannt und anonymisiert');
  ok(arten.includes('zustellung') && arten.includes('ueberlena_stopp'), '8.7 Zustellfehler + Über-Lena-Stopp');
  const unb = r.befunde.find((b) => b.art === 'unbeantwortet');
  ok(unb && /Gesundheitsbezug/.test(unb.hinweis), '8.8 unbeantwortete Gesundheitsfrage: gezählt, nicht zitiert');
  const alles = JSON.stringify(r);
  ok(alles.indexOf('Mia') < 0 && alles.indexOf('Muster') < 0 && alles.indexOf('23456789') < 0, '8.9 keine Namen/Nummern im Befund');
  ok(r.zaehler.mitglied === 5 && r.zaehler.mensch === 1 && r.zaehler.vorlagen === 1 && r.zaehler.fehlgeschlagen === 1, '8.10 Zähler');
  const zf = L.zusammenfassen([v], { bis: T0 + 3 * 3600 * 1000 });
  ok(zf.dialoge === 1 && zf.arten.plan_behauptung === 1 && zf.themen['Werte/Messungen'] === 1 && zf.themen['Beschwerden/Gesundheit'] === 1, '8.11 Zusammenfassung');
  const tf = L.testfaelle(zf);
  ok(tf.some((t) => t.art === 'plan_behauptung') && tf.every((t) => t.text.indexOf('Mia') < 0), '8.12 Testfall-Vorschläge anonym');
  ok(L.anonymisieren('Ruf 0651 308524 an, Mail info@fit-inn-trier.de, Mitglied M-1146', null) === 'Ruf [Nummer] an, Mail [E-Mail], Mitglied [Kennung]', '8.13 Anonymisierung');

  // ── 9) Lernlauf-Bausteine ──
  const LL = require('../lib/lernlauf');
  ok(LL.berlinTag(new Date(Date.UTC(2026, 11, 18, 22, 30))) === '2026-12-18' && LL.berlinTag(new Date(Date.UTC(2026, 11, 18, 23, 30))) === '2026-12-19', '9.1 Berliner Tag');
  ok(LL.tagBeginn('2026-12-18') === Date.UTC(2026, 11, 17, 23, 0, 0) && LL.tagBeginn('2026-07-01') === Date.UTC(2026, 5, 30, 22, 0, 0), '9.2 Tagesbeginn Winter/Sommer');
  ok(LL.TOOL.input_schema.required.length === 4 && /belegt/.test(LL.SYSTEM) && /Keine Namen/.test(LL.SYSTEM), '9.3 Werkzeug + Regeln');

  console.log('lena-lernt-a0464: ' + n + ' Prüfungen ok');
})().catch((e) => { console.error(e); process.exit(1); });
