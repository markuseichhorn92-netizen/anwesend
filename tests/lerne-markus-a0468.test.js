'use strict';
// A-0468 Lena lernt aus Markus' eigenem Chat (18.12.2026, 20:07–22:05). Geprüft mit den echten Fragen:
//   „Kann ich pausieren ?" / „Brauche einen neuen Link" (Link selbst, neuer Link statt Team), „Was kostet meine Mitgliedschaft im Jahr"
//   (Live-Daten sind Beleg), Körperfett-Datum (nur das eigene Datum des Werts), „Wer ist Steffi" / „Macht ihr Rehasport" / „Was bringt das
//   Einchecken" (Studio-Wissen im Prompt), ehrlicher Rückfalltext mit Grund. Die Urteile des echten Modells misst outbox/lerne-markus-a0468/eval.
// Nur erfundene Testdaten.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_SCHUTZ', 'FINN_AGENTS', 'WA_MITGLIEDSDATEN', 'WA_SELFSERVICE',
  'WA_UEBERLENA', 'WA_UEBERLENA_MS', 'WA_UEBERLENA_STICHPROBE', 'WA_UEBERLENA_MODELL', 'WA_KENNENLERNEN', 'WA_PLAN_PROFIL', 'WA_LINK_ONCE', 'LENA_WISSEN'].forEach((k) => { delete process.env[k]; });
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1218707568, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER });
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/studioHours.js', { fetchHours: async () => ({ available: true, openingHours: [], closingHours: [] }) });
const alerts = [];
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async (m, v, g) => { alerts.push(g); return {}; }, reply: async () => ({}), appendSend: async () => ({}) });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
inject('lib/waBetreuung.js', { turn: async () => ({ handled: false }) });
let linkNr = 0;
inject('lib/actionlink.js', { TTL_DAYS: 7, actionMeta: () => ({ label: 'x' }), create: async () => ({ ok: true, url: 'https://mitglieder.fit-inn-trier.de/mitglieder?alt=test' + (++linkNr) }) });
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async () => ({ handled: false }) });

const AI = require('../lib/ai');
const UL = require('../lib/ueberLena');
const WA = require('../lib/waAssistant');
const SS = require('../lib/waSelfService');
const MD = require('../lib/waMitgliedsdaten');
const RT = require('../lib/finn/runtime');
const LW = require('../lib/lenaWissen');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

let urteile = []; const pruefungen = [];
AI.hasAI = true;
AI.messagesRaw = async (opts) => {
  if (opts.tools && opts.tools[0] && opts.tools[0].name === 'urteil') {
    pruefungen.push(opts.messages[0].content);
    const u = urteile.shift() || { ergebnis: 'OK', punkt: '-', grund: 'passt' };
    return { ok: true, content: [{ type: 'tool_use', id: 'u1', name: 'urteil', input: u }], usage: { input_tokens: 100, output_tokens: 10 } };
  }
  throw new Error('Lena-Modell darf hier nicht gefragt werden');
};
global.fetch = async () => { throw new Error('kein Netz im Test'); };

async function eingang(text) {
  sent.length = 0; pruefungen.length = 0;
  await WA.handleInbound({ req: { headers: { host: 'x' } }, memberId: MEMBER.id, msg: { from: '4915100000000', text, id: 'm' + Math.random() }, vorgang: { id: 'V49', messages: [] } });
}

(async () => {
  // ── 1) Erkennung: echte Sätze aus dem Verlauf ──
  ok(SS.detect('Kann ich pausieren ?') === 'pause', 'Pausieren → Ruhezeit-Link');
  ok(SS.folgeLink('Brauche einen neuen Link'), '„Brauche einen neuen Link“ = Folgebitte');
  ok(SS.folgeLink('Hast du einen Link'), '„Hast du einen Link“ = Folgebitte');
  ok(SS.folgeLink('Der Link funktioniert nicht'), 'Link klappt nicht = Folgebitte');
  ok(SS.folgeLink('link ist abgelaufen'), 'abgelaufen = Folgebitte');
  ['Was kostet meine Mitgliedschaft im Jahr', 'Wer ist Steffi', 'Macht ihr Rehasport', 'Was bringt das Einchecken im Fitnessstudio?', 'Ich will mich beschweren, neuer Link bitte']
    .forEach((t) => ok(!SS.folgeLink(t), 'keine Folgebitte: ' + t));
  ok((await SS.letzte(MEMBER.id)) === null, 'ohne vorherigen Link kein Thema');

  // ── 2) Selbstbedienungs-Link: Text, gemerktes Thema, neuer Link ──
  let r = await SS.reply({ memberId: MEMBER.id, action: 'pause' });
  ok(r.ok && /Ruhezeit/.test(r.text) && /alt=test1/.test(r.text), 'Ruhezeit-Text mit Link');
  ok(/schicke ich dir einen neuen/.test(r.text) && !/übernimmt jemand aus dem Team/.test(r.text), 'Link-Text verspricht neuen Link statt Team');
  ok((await SS.letzte(MEMBER.id)) === 'pause', 'letztes Thema gemerkt');
  r = await SS.reply({ memberId: MEMBER.id, action: 'pause', neu: true });
  ok(/^Klar, hier ist ein neuer Link – für die Ruhezeit/.test(r.text) && /alt=test2/.test(r.text), 'neuer Link zum selben Thema');

  // ── 3) Über-Lena sieht den Link als Beleg (vorher: „Link ohne Werkzeug-Beleg – erfunden“ → „ruf uns an“) ──
  UL.beginTurn(MEMBER.id, { frage: 'Kann ich pausieren ?' });
  UL.beleg(MEMBER.id, 'selbstservice_link', { thema: 'pause' }, { ok: true, url: 'https://mitglieder.fit-inn-trier.de/mitglieder?alt=test9' });
  const t = UL.turn(MEMBER.id);
  const msg = UL.nachricht(t, 'Hier dein persönlicher Link: https://mitglieder.fit-inn-trier.de/mitglieder?alt=test9', [], '-');
  ok(/selbstservice_link · ok/.test(msg) && /alt=test9/.test(msg), 'Über-Lena sieht den Link als Beleg');
  ok(UL.fassungTauglich('Hier dein Link: https://mitglieder.fit-inn-trier.de/mitglieder?alt=test9', 'x ' + t.belege.map((b) => b.ergebnis).join(' ')), 'Link aus dem Beleg darf in einer Fassung bleiben');
  UL.endTurn(MEMBER.id);

  // ── 4) Jahreskosten: Live-Daten sind Beleg (vorher: „Vertragsdaten kann ich nicht sehen“, eine Nachricht später doch) ──
  UL.beginTurn(MEMBER.id, { frage: 'Was kostet meine Mitgliedschaft im Jahr' });
  const sys = await RT.buildSystem({ channel: 'whatsapp', actor: { kind: 'member', id: MEMBER.id }, member: { firstName: 'Test' }, live: 'Vertrag: Tarif Premium, 9 € pro Woche, Laufzeit bis 08.11.2028, Status aktiv' }, { name: 'Vertrag', system: 'x' }, 'Was kostet meine Mitgliedschaft im Jahr');
  const t2 = UL.turn(MEMBER.id);
  ok(t2.belege.some((b) => b.werkzeug === 'live_daten' && b.ok && /08\.11\.2028/.test(b.ergebnis)), 'Live-Vertragsdaten als Beleg');
  ok(/SELBST ANTWORTEN/.test(sys) && /nie, du könntest sie nicht sehen/.test(sys), 'Regel: Vertragsdaten selbst nennen, Telefon nur wenn nötig');
  ok(/Steffi ist Trainerin/.test(sys) && /Rehasport und Physiotherapie bietet Fit-Inn nicht an/.test(sys) && /1 App-Punkt pro Tag/.test(sys), 'Studio-Wissen (Team, Rehasport, Einchecken) im Prompt');
  UL.endTurn(MEMBER.id);
  // Interessent ohne Mitgliedskonto: kein Live-Beleg
  UL.beginTurn('lead1', { frage: 'x' });
  await RT.buildSystem({ channel: 'whatsapp', actor: { kind: 'lead', id: 'lead1' }, live: 'egal' }, { name: 'Lead', system: 'x' }, 'x');
  ok(!UL.turn('lead1').belege.length, 'Lead bekommt keinen Live-Beleg');
  UL.endTurn('lead1');

  // ── 5) Über-Lena-Regeln und Fakten ──
  ok(/NIE belegte Auskünfte, Werte oder Links streichen/.test(UL.SYSTEM), 'Fassung darf Belegtes nicht streichen');
  ok(/live_daten/.test(UL.SYSTEM) && /selbstservice_link/.test(UL.SYSTEM), 'neue Beleg-Arten erklärt');
  ok(UL.FAKTEN.some((f) => /Ernährungsmodul der Fit-Inn-Trier-App/.test(f) && /kostenlos/.test(f)), 'Ernährungsmodul ist Studio-Fakt (vorher als „erfunden“ gestrichen)');
  ok(UL.FAKTEN.some((f) => /Steffi ist Trainerin/.test(f) && /David ist Trainer/.test(f)), 'Team-Personen als Fakt');
  ok(UL.FAKTEN.some((f) => /Rehasport/.test(f)), 'Rehasport bleibt „gibt es nicht“');

  // ── 6) Körperfett-Datum: neueste Messung gilt nur für die dort gemessenen Werte ──
  const MW = { on: () => true, werteFor: async () => ({ ok: true, found: true, werte: { koerper: { kategorien: [{ name: 'Körperzusammensetzung', werte: [
    { name: 'Gewicht', wert: '80 kg', datum: '2026-12-17' }, { name: 'Körperfett', wert: '20 %', datum: '2026-06-01', bewertung: 'Normal' }] }] } } }) };
  const D0 = { ML: MD.D.ML, mwWerte: MD.D.mwWerte, now: MD.D.now };
  MD.D.ML = () => ({ customer: { get: async () => ({ ok: true, data: MEMBER }) } });
  MD.D.mwWerte = () => MW; MD.D.now = () => new Date('2026-12-18T21:48:00Z');
  const mw = await MD.messwerte(MEMBER.id, {});
  ok(mw.letzteMessung === '17.12.2026' && JSON.stringify(mw.neuesteMessungWerte) === '["Gewicht"]', 'neueste Messung nur Gewicht');
  ok(/NUR die Werte in neuesteMessungWerte/.test(mw.hinweis) && /eigenes datum/.test(mw.hinweis), 'Hinweis: je Wert eigenes Datum');
  const kf = mw.kategorien[0].werte.find((w) => w.name === 'Körperfett');
  ok(kf.datum === '01.06.2026' && kf.alterMonate === 7, 'Körperfett behält sein Datum (7 Monate)');
  ok(Object.keys(mw).indexOf('neuesteMessungWerte') < Object.keys(mw).indexOf('kategorien'), 'Zuordnung steht vorne (wird nicht weggekürzt)');
  Object.assign(MD.D, D0);

  // ── 7) Wissens-Sätze (Datei → alle Prompts, Über-Lena und Lernlauf) ──
  const ids = LW.SEED.map((e) => e.id);
  ['team-personen', 'rehasport', 'einchecken', 'ruhezeit-link', 'neuer-link', 'vertragsdaten-selbst', 'selbst-antworten'].forEach((id) => ok(ids.indexOf(id) >= 0, 'Wissens-Satz ' + id));
  const z = LW.zeilenSync();
  ok(z.some((s) => /neuen persönlichen Link/.test(s)) && z.some((s) => /Vertragsdaten/.test(s)) && z.some((s) => /Telefon, E-Mail oder „das Team“ nur/.test(s)), 'Lehren im Wissen');
  ok(z.every((s) => s.length <= 300), 'jeder Satz ≤ 300 Zeichen');

  // ── 8) Ende-zu-Ende über die Weiche: „Kann ich pausieren ?“ → „Brauche einen neuen Link“ ──
  process.env.WA_UEBERLENA = 'an';
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'Link belegt' }];
  await eingang('Kann ich pausieren ?');
  ok(sent.length === 1 && /alt=test\d/.test(sent[0].text) && !/0651/.test(sent[0].text), 'Pausieren: Link statt Telefon');
  ok(pruefungen.length === 1 && /selbstservice_link · ok/.test(pruefungen[0]) && /fester, vom Studio vorgegebener Ablauftext/.test(pruefungen[0]), 'Über-Lena prüfte mit Link-Beleg (fester Text)');
  const vorLink = sent[0].text.match(/alt=test\d+/)[0];
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'Link belegt' }];
  await eingang('Brauche einen neuen Link');
  ok(sent.length === 1 && /neuer Link – für die Ruhezeit/.test(sent[0].text), 'neuer Link statt „gebe ans Team weiter“');
  ok(sent[0].text.indexOf(vorLink) < 0 && /alt=test\d/.test(sent[0].text), 'nicht der alte Link wiederholt');
  ok(!alerts.length, 'kein Team-Alarm nötig');
  // Selbst wenn die Über-Lena trotzdem „korrigiert“ und den Link streicht, kommt ein fester Ablauftext nie als STOPP/Team-Übergabe
  urteile = [{ ergebnis: 'STOPP', punkt: 'a', grund: 'test' }];
  await eingang('Brauche einen neuen Link');
  ok(sent.length === 1 && /alt=test\d/.test(sent[0].text), 'fester Link-Text wird nie gestoppt');
  delete process.env.WA_UEBERLENA;

  // ── 9) Rückfall mit Grund (vorher: „kann ich nicht sicher beantworten“ ohne Grund) ──
  const quelle = fs.readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  ok(/UNSICHER_TEXT = 'Bei mir hakt es gerade technisch/.test(quelle) && /answer_retry/.test(quelle), 'ehrlicher Grund + 1 Nachversuch');
  ok(/hakt es gerade technisch/.test(fs.readFileSync(path.join(ROOT, 'lib/lenaKern.js'), 'utf8')), 'Website-Chat: gleicher ehrlicher Grund');

  console.log('lerne-markus-a0468: ' + n + ' ✓');
})().catch((e) => { console.error(e); process.exit(1); });
