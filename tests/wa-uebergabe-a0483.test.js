'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0483 (Markus 19.12.2026, Jörg-Verlauf): Nach einer Weiterleitung ans Team bleibt Lena aktiv und freundlich;
// stumm ist sie nur nach echter Übernahme (takeover). Fälle sind aus einem echten WhatsApp-Verlauf abgeleitet
// (alle Namen, Nummern und Kennungen entfernt).
process.env.MAGICLINE_MODE = 'mock';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

let n = 0;
function ok(c, msg) { n++; assert.ok(c, msg); }

const U = require('../lib/waUebergabe');
const Router = require('../lib/finn/router');
const NOW = Date.UTC(2026, 11, 19, 9, 36, 0);

const verlauf = (extra) => Object.assign({ id: 2, status: 'beantwortet', teamStatus: 'neu', takeover: null, escalation: null, messages: [
  { from: 'member', text: 'Ich würde gerne öfters kommen aber die Öffnungszeiten sind für mich schlecht. Besonders geschlossen 13-15Uhr', at: NOW - 60000 },
  { from: 'team', author: 'Lena', text: 'Verstanden – die Mittagspause von 13–15 Uhr ist blöd …', at: NOW - 54000 },
  { from: 'member', text: 'Ich gehe arbeiten und suche mir die Zeiten nicht aus', at: NOW - 6000 },
  { from: 'team', author: 'Lena', text: 'Ich leite dich jetzt ans Team weiter – die melden sich in Kürze bei dir. 👍', at: NOW },
] }, extra || {});
const eskaliert = (extra) => verlauf(Object.assign({ escalation: { code: 'mensch', notiz: 'Öffnungszeiten passen nicht zu den Arbeitszeiten', at: NOW } }, extra || {}));

(async () => {
  // ── Fall 1 (Jörg, 10:36): Übergabe an das Team → Lena bleibt DA ──
  ok(U.status(eskaliert()) === 'weitergeleitet', '1.1 offene Übergabe ohne Übernahme = weitergeleitet');
  ok(U.lenaDarfAntworten(eskaliert()) === true, '1.2 weitergeleitet: Lena darf antworten');
  const k1 = U.kontext(eskaliert(), { now: NOW + 120000 });
  ok(/ÜBERGABE-STATUS/.test(k1) && /BLEIBST FÜR DIE PERSON DA/.test(k1), '1.3 Prompt-Block sagt: Lena bleibt da');
  ok(/an das Team weitergeleitet/.test(k1), '1.4 Block verlangt das klare „Ich habe das an das Team weitergeleitet“');
  ok(/Öffnungszeiten passen nicht/.test(k1), '1.5 Grund der Übergabe steht im Block (für gezielte Antworten)');
  ok(/nicht versprechen/.test(k1) && /kein „in Kürze“/.test(k1), '1.6 keine Uhrzeit/„in Kürze“ versprechen');
  ok(/KEINE Zusagen zu Erstattung, Kulanz/.test(k1), '1.7 keine Kulanz-/Erstattungs-/Rechtszusagen');
  ok(/NICHT noch einmal auf/.test(k1), '1.8 keine zweite Übergabe wegen derselben Sache');
  ok(!/ÜBERGABE-STATUS/.test(U.kontext(verlauf())), '1.9 ohne Übergabe kein Block');

  // ── Fall 2: Markus/Team übernimmt (Übernahme-Knopf) → Lena stumm ──
  const uebern = eskaliert({ takeover: { by: 'Markus', at: NOW } });
  ok(U.status(uebern) === 'uebernommen' && U.uebernommen(uebern), '2.1 takeover = übernommen (hat Vorrang vor offener Übergabe)');
  ok(U.lenaDarfAntworten(uebern) === false, '2.2 übernommen: Lena schweigt');
  ok(U.kontext(uebern) === '', '2.3 übernommen: kein Prompt-Block');

  // ── Fall 3: „Zurück an Lena“ (clearTakeover setzt takeover=null, escalation=null) → wieder normal aktiv ──
  const zurueck = eskaliert({ takeover: null, escalation: null });
  ok(U.status(zurueck) === 'normal' && U.lenaDarfAntworten(zurueck), '3.1 zurück an Lena: aktiv, Status normal');
  ok(U.kontext(zurueck) === '', '3.2 … ohne Übergabe-Block');

  // ── Fall 4: abgeschlossener Vorgang gilt nicht mehr als „weitergeleitet“ ──
  ok(U.status(eskaliert({ status: 'abgeschlossen' })) === 'normal', '4.1 abgeschlossen = normal');
  ok(U.status(eskaliert({ teamStatus: 'abgeschlossen' })) === 'normal', '4.2 Team-Status abgeschlossen = normal');
  ok(U.status(null) === 'normal' && U.lenaDarfAntworten(null), '4.3 kein Vorgang = normal');

  // ── Fall 5: Team hat von Hand geschrieben (ohne Übernahme) → Lena widerspricht nicht ──
  const mitTeam = eskaliert();
  mitTeam.messages.push({ from: 'team', author: 'Steffi', text: 'Hi, wir schauen mal, ob wir dir mittags etwas anbieten können.', at: NOW + 30000 });
  mitTeam.messages.push({ from: 'team', author: 'System', text: 'Systemtext darf nie als Team-Text zählen', at: NOW + 40000 });
  mitTeam.messages.push({ from: 'team', author: 'Lena', trigger: 'x', auto: true, text: 'Automatischer Text', at: NOW + 50000 });
  const kt = U.kontext(mitTeam, { now: NOW + 120000 });
  ok(/Das Team hat der Person zuletzt geschrieben/.test(kt) && /wir schauen mal/.test(kt), '5.1 letzter Menschen-Text des Teams steht im Block');
  ok(!/Systemtext|Automatischer Text/.test(kt), '5.2 System-/Auto-Texte zählen nicht als Team-Text');
  ok(/widersprich dem nicht/.test(kt), '5.3 Lena widerspricht dem Team nicht');
  ok(U.letzterTeamText(eskaliert()) === null, '5.4 ohne Menschen-Text keine Team-Zeile');

  // ── Fall 6: Wortlaut – das kalte Original vs. neuer Text ──
  const kalt = 'Ich leite dich jetzt ans Team weiter – die melden sich in Kürze bei dir. 👍';
  ok(U.bewerte(kalt).kalt, '6.1 Original („melden sich in Kürze“) wird als kalt/unbelegt erkannt');
  const neu = U.text({});
  ok(!U.bewerte(neu).kalt && !U.bewerte(neu).zusage, '6.2 neuer Text ohne „in Kürze“ und ohne Zusagen');
  ok(/Ich habe das an das Team weitergeleitet/.test(neu) && /weiter für dich da/.test(neu), '6.3 neuer Text: weitergeleitet + weiter da');
  ok(/nicht versprechen/.test(neu), '6.4 neuer Text verspricht keine Zeit');
  ok(/bereits ans Team weitergegeben/.test(U.text({ schon: true })), '6.5 zweite Übergabe wird freundlich als „dazugelegt“ gemeldet');
  ok(!U.bewerte(U.text({ schon: true })).kalt, '6.6 … ebenfalls ohne Kälte');
  ok(U.bewerte('Wir erstatten dir den Beitrag zurück, das ist Kulanz.').zusage, '6.7 Erstattungs-/Kulanz-Zusage wird erkannt');
  ok(/Postfach/.test(U.text({ ref: 'V-12' })) && /V-12/.test(U.text({ ref: 'V-12' })), '6.8 mit Referenz (App) steht der Postfach-Hinweis dabei');
  ok(/Ich habe das an das Team weitergeleitet/.test(U.werkzeugHinweis()) && /KEIN „in Kürze“/.test(U.werkzeugHinweis()), '6.9 Werkzeug-Hinweis ans Modell');

  // ── Fall 7: Router – nach einer Übergabe löst eine Kurznachricht KEINE neue Übergabe aus ──
  const r1 = Router.route('Ich gehe arbeiten und suche mir die Zeiten nicht aus', { actor: { kind: 'member' } }, { agent: 'handoff' });
  ok(r1.agent !== 'handoff' && !r1.escalate, '7.1 Kurznachricht nach Übergabe → nicht wieder Übergabe-Agent (' + r1.agent + ')');
  const r2 = Router.route('ok danke', { actor: { kind: 'member' } }, { agent: 'handoff' });
  ok(r2.agent === 'concierge', '7.2 „ok danke“ nach Übergabe → Concierge (Lena antwortet)');
  const r3 = Router.route('Ich will mich beschweren, das ist eine Unverschämtheit', { actor: { kind: 'member' } }, { agent: 'concierge' });
  ok(r3.escalate === true, '7.3 echte Beschwerde bleibt Übergabe');
  const r4 = Router.route('Wann ist heute die Auslastung am niedrigsten?', { actor: { kind: 'member' } }, { agent: 'handoff' });
  ok(r4.agent !== 'handoff', '7.4 Sachfrage nach Übergabe → normaler Agent');

  // ── Fall 8: zweite Übergabe derselben Sache → nur Notiz, keine zweite Team-Mail (Handoff.create) ──
  const log = { alert: 0, note: 0, notify: 0, notes: [] };
  let stored = eskaliert();
  inject('lib/inbox.js', {
    get: async () => stored,
    alertTeam: async () => { log.alert++; return stored; },
    addNote: async (m, id, o) => { log.note++; log.notes.push(o.text); return Object.assign({}, stored, { ref: 'V-2' }); },
    addVorgang: async () => ({ id: 99, ref: 'V-99' }),
  });
  inject('lib/studioReply.js', { notifyStudio: async () => { log.notify++; return { ok: true }; } });
  inject('lib/members.js', { getMember: async () => ({ id: 1, firstName: 'Test' }) });
  inject('lib/finn/timeline.js', { add: async () => {} });
  inject('lib/finn/audit.js', { record: async () => {} });
  inject('lib/finn/metrics.js', { bump: async () => {}, latency: async () => {} });
  inject('lib/handled.js', { record: async () => {} });
  delete require.cache[path.resolve(ROOT, 'lib/finn/handoff.js')];
  const H = require('../lib/finn/handoff');
  const ctx = { actor: { kind: 'member', id: '1' }, channel: 'whatsapp', vorgangId: '2', agent: 'concierge', traceId: 't' };
  const h1 = await H.create(ctx, { reason: 'Zeiten passen nicht', summary: 'Mitglied arbeitet mittags' });
  ok(h1.ok && h1.schon === true, '8.1 bereits weitergeleitet → Ergebnis „schon“');
  ok(log.alert === 0 && log.notify === 0 && log.note === 1, '8.2 keine zweite Team-Mail/kein neuer Alarm, nur eine Notiz');
  ok(/Ergänzung des Mitglieds/.test(log.notes[0]), '8.3 Ergänzung landet als Notiz fürs Team');
  stored = verlauf();
  const h2 = await H.create(ctx, { reason: 'Zeiten passen nicht', summary: 'x' });
  ok(h2.ok && !h2.schon && log.alert === 1 && log.notify === 1, '8.4 erste Übergabe: Alarm + Team-Mail wie bisher');
  stored = eskaliert({ takeover: { by: 'Markus', at: NOW } });
  log.alert = 0; log.notify = 0;
  const h3 = await H.create(ctx, { reason: 'noch eine Sache', summary: 'y' });
  ok(!h3.schon && log.alert === 1, '8.5 nach Übernahme gilt eine neue Übergabe wieder als neu');

  // ── Fall 9: 7-Tage-Sperre betrifft nur Journey-Nachrichten, nicht Antworten ──
  const Sender = require('../lib/journeys/sender');
  const b = await Sender.blocked({ facts: { handoffAt: NOW - 86400000 }, kind: 'member' }, 'motivation', NOW);
  ok(b === 'handoff', '9.1 Werbe-/Journey-Versand pausiert 7 Tage nach Übergabe (wie bisher)');
  ok(U.lenaDarfAntworten(eskaliert({ facts: { handoffAt: NOW } })), '9.2 … die Antwort auf eine Kundennachricht hängt nicht daran');

  // ── Verdrahtung ──
  const src = (rel) => fs.readFileSync(path.resolve(ROOT, rel), 'utf8');
  ok(/waUebergabe'\)\.kontext\(v\)/.test(src('lib/waAssistant.js')), '10.1 WhatsApp-Gesprächszustand bekommt den Übergabe-Block');
  ok(/memo\.agent !== 'handoff'\) \? memo\.agent : 'concierge'/.test(src('lib/finn/orchestrator.js')), '10.2 Orchestrator merkt sich nach der Übergabe nicht den Übergabe-Agenten');
  ok(/waUebergabe'\)\.text\(/.test(src('lib/finn/orchestrator.js')), '10.3 Orchestrator nutzt den freundlichen Übergabetext');
  ok(/werkzeugHinweis\(\)/.test(src('lib/finn/tools.js')), '10.4 handoff_to_team gibt dem Modell den Hinweis mit');
  ok(/v\.takeover && v\.takeover\.by/.test(src('api/whatsapp-twilio.js')) && /Lena schweigt komplett/.test(src('api/whatsapp-twilio.js')), '10.5 Twilio-Webhook: Stille nur bei takeover (unverändert)');
  ok(/v\.takeover && v\.takeover\.by/.test(src('api/whatsapp-webhook.js')), '10.6 Meta-Webhook: Stille nur bei takeover (unverändert)');

  // ── Lena-Lehren (wie A-0468) ──
  const W = require('../lib/data/lena-wissen.json');
  const L1 = W.find((e) => e.id === 'nach-weiterleitung'), L2 = W.find((e) => e.id === 'oeffnungszeiten-unpassend');
  ok(L1 && L2 && L1.text.length <= 300 && L2.text.length <= 300, '11.1 zwei neue Lehren im Wissen (≤ 300 Zeichen)');
  ok(/weitergeleitet/.test(L1.text) && /echter Übernahme/.test(L1.text) && /in Kürze/.test(L1.text), '11.2 Lehre „nach Weiterleitung bleibt Lena da“');
  const LW = require('../lib/lenaWissen');
  const zeilen = await LW.zeilen();
  ok(zeilen.some((z) => /Nach einer Weiterleitung ans Team bleibt Lena da/.test(z)), '11.3 Lehre erreicht die Prompts (lenaWissen.zeilen)');

  console.log('wa-uebergabe-a0483: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
