'use strict';
// A-0367: WhatsApp-Lena – Uhrzeit (Europe/Berlin, Sommer/Winter), Storno aus Live-Daten statt geratener
// Buchungs-Id, Knöpfe (Quick-Reply/Liste) und Auswertung der Knopf-Antwort. Kein Netz.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
process.env.MAGICLINE_MODE = 'mock';
delete process.env.KV_REST_API_URL; delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.STORAGE_REST_API_URL;
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test'; delete process.env.ML_SCOPES;
global.fetch = async function () { throw new Error('NETZ VERBOTEN'); };
let pass = true;
const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
const U = require(path.join(ROOT, 'lib/finn/util.js'));
const ML = require(path.join(ROOT, 'lib/finn/magicline.js'));
const Tools = require(path.join(ROOT, 'lib/finn/tools.js'));
const Mock = require(path.join(ROOT, 'lib/finn/mock.js'));
const Confirm = require(path.join(ROOT, 'lib/finn/confirm.js'));
const Orc = require(path.join(ROOT, 'lib/finn/orchestrator.js'));
const Channels = require(path.join(ROOT, 'lib/finn/channels.js'));
const WA = require(path.join(ROOT, 'lib/whatsapp.js'));

(async function () {
  // 1) Zeit
  ok('1a. Winter mit Offset: 15:00+01:00 -> 15:00', /15:00 Uhr/.test(U.fmtDT('2026-12-18T15:00:00+01:00')));
  ok('1b. Winter ohne Zone = Berlin, nicht UTC (war +1 h)', /15:00 Uhr/.test(U.fmtDT('2026-12-18T15:00:00')), U.fmtDT('2026-12-18T15:00:00'));
  ok('1c. Sommer ohne Zone = Berlin', /15:00 Uhr/.test(U.fmtDT('2026-07-18T15:00:00')), U.fmtDT('2026-07-18T15:00:00'));
  ok('1d. Sommer mit Offset +02:00', /15:00 Uhr/.test(U.fmtDT('2026-07-18T15:00:00+02:00')));
  ok('1e. UTC-Z Winter 14:00Z -> 15:00', /15:00 Uhr/.test(U.fmtDT('2026-12-18T14:00:00Z')));
  ok('1f. Umstellungstag Herbst (25.10.) 12:00 ohne Zone', /12:00 Uhr/.test(U.fmtDT('2026-10-25T12:00:00')));
  ok('1g. Datum Freitag 18.12.2026', /Fr\.?, 18\.12\.2026/.test(U.fmtDT('2026-12-18T15:00:00')), U.fmtDT('2026-12-18T15:00:00'));

  // 2) Storno: Modell rät falsche Id/Zeit -> Live-Daten gewinnen
  Mock.reset();
  const member = { actor: { kind: 'member', id: '1001' }, channel: 'whatsapp', securityScope: 'member', traceId: 't1', agent: 'appointment' };
  const mine = (await ML.appointments.mine('1001')).data;
  ok('2a. Mock hat genau 1 Termin', mine.length === 1, JSON.stringify(mine));
  const real = mine[0];
  const prop = await Tools.execute(member, 'cancel_appointment', { bookingId: '1219790999', title: 'Trainingsplanung', start: '2026-12-18T16:00:00' });
  ok('2b. Falsche Id + falsche Zeit -> Vorschlag mit ECHTER Id/Zeit', prop.needsConfirm && String(prop.args.bookingId) === String(real.bookingId) && prop.args.start === real.start && prop.args.title === real.title, JSON.stringify(prop).slice(0, 300));
  ok('2c. Vorschautext zeigt Live-Uhrzeit', prop.preview.indexOf(U.fmtDT(real.start)) > 0, prop.preview);
  const done = await Tools.execute(member, 'cancel_appointment', prop.args, { confirmed: true });
  ok('2d. Storno-Erfolg (bestätigt, nachgeprüft)', done.ok && done.validated && done.validated.ok && !(await ML.appointments.mine('1001')).data.length, JSON.stringify(done).slice(0, 200));
  const none = await Tools.execute(member, 'cancel_appointment', { bookingId: '1' });
  ok('2e. Kein Termin mehr -> ehrlicher Fehler no_appointments', !none.ok && none.error === 'no_appointments');
  // Mehrere Termine, Id unklar -> Rückfrage-Fehler mit Liste, nichts storniert
  Mock.reset();
  const slots = await ML.appointments.slots('301', '1001', null, 3);
  await ML.appointments.book('1001', '301', { start: slots.data[0].start, end: slots.data[0].end });
  const amb = await Tools.execute(member, 'cancel_appointment', { bookingId: '555' });
  ok('2f. Mehrere Termine + unbekannte Id -> ambiguous mit Liste, nichts storniert', !amb.ok && amb.error === 'ambiguous' && /bookingId|=/.test(amb.detail || '') && (await ML.appointments.mine('1001')).data.length === 2, JSON.stringify(amb));
  const byTitle = await Tools.execute(member, 'cancel_appointment', { bookingId: '555', title: 'Einführungstraining' });
  ok('2g. Eindeutiger Titel löst die Id auf', byTitle.needsConfirm && String(byTitle.args.bookingId) === '9001', JSON.stringify(byTitle).slice(0, 200));
  // Storno-Fehler (Magicline lehnt ab) -> ok:false, Termin bleibt
  Mock.reset();
  const origCancel = ML.appointments.cancel;
  ML.appointments.cancel = async () => ML.fail('failed', { status: 500 });
  const bad = await Tools.execute(member, 'cancel_appointment', { bookingId: '9001' }, { confirmed: true });
  ML.appointments.cancel = origCancel;
  ok('2h. Magicline-Fehler beim Storno -> ok:false, Termin bleibt', !bad.ok && (await ML.appointments.mine('1001')).data.length === 1);
  const lst = await Tools.execute(member, 'list_appointments', {});
  ok('2i. list_appointments liefert startText in Berliner Zeit', lst.ok && /Uhr/.test(lst.data[0].startText), JSON.stringify(lst.data[0]));

  // 3) Knöpfe
  const c3 = { body: 'Termin stornieren?', options: [{ id: 'finn:ok:AAAAAAAAAAAA', title: 'Ja, bestätigen' }, { id: 'finn:no:AAAAAAAAAAAA', title: 'Abbrechen' }] };
  const v2 = WA.twilioButtonVars(c3);
  ok('3a. 2 Knöpfe -> Quick-Reply-Inhalt, Titel 2..3, IDs 4..5', v2.sid === 'HX49e24463356ee073aa98b6e27a7d3800' && v2.vars[1] === 'Termin stornieren?' && v2.vars[2] === 'Ja, bestätigen' && v2.vars[3] === 'Abbrechen' && v2.vars[4] === 'finn:ok:AAAAAAAAAAAA' && v2.vars[5] === 'finn:no:AAAAAAAAAAAA', JSON.stringify(v2));
  const mk = (n) => ({ body: 'Wähle', options: Array.from({ length: n }, (_, i) => ({ id: 'finn:q:' + i, title: 'Option Nummer ' + i + ' ist sehr lang' })) });
  const v3 = WA.twilioButtonVars(mk(3));
  ok('3b. 3 Knöpfe: Titel auf 20 Zeichen gekürzt', v3.sid === 'HXff3d004ae77dc5a0339c658cd6e2c5d9' && v3.vars[2].length <= 20 && v3.vars[5] === 'finn:q:0' && v3.vars[7] === 'finn:q:2', JSON.stringify(v3));
  const v4 = WA.twilioButtonVars(mk(4));
  ok('3c. 4 Einträge -> Listenauswahl, Knopfname, Titel ≤24', v4.sid === 'HXa4c0425b716830b9edfd362877983fdd' && v4.vars[2] === 'Auswählen' && v4.vars[3].length <= 24 && v4.vars[7] === 'finn:q:0' && v4.vars[10] === 'finn:q:3', JSON.stringify(v4));
  const v10 = WA.twilioButtonVars(mk(10));
  ok('3d. 10 Einträge -> Liste 10, letzte ID in Variable 22', v10.sid === 'HXba3c1e1ec7727085ef86600fb0167ef6' && v10.vars[22] === 'finn:q:9', JSON.stringify(Object.keys(v10.vars)));
  ok('3e. 11 oder 1 Eintrag -> null (Fallback Text)', WA.twilioButtonVars(mk(11)) === null && WA.twilioButtonVars(mk(1)) === null);
  const out5 = Channels.__waOut ? Channels.__waOut({ ok: true, text: 'Welcher Termin?', choicesExplicit: true, choices: [1, 2, 3, 4, 5].map((i) => ({ label: 'Termin ' + i })) }) : null;
  ok('3f. 5 Rückfrage-Optionen werden als Liste (5 Einträge) + nummerierter Fallback ausgegeben', out5 && out5.buttons.options.length === 5 && /5\) Termin 5/.test(out5.text));

  // 4) Knopf-Antwort auswerten
  const inb = WA.parseTwilioInbound({ From: 'whatsapp:+4915100000000', Body: 'Ja, bestätigen', ButtonText: 'Ja, bestätigen', ButtonPayload: 'finn:ok:AAAAAAAAAAAA', MessageSid: 'SM1' });
  ok('4a. Eingang: Text + Payload', inb.length === 1 && inb[0].text === 'Ja, bestätigen' && inb[0].payload === 'finn:ok:AAAAAAAAAAAA');
  const lis = WA.parseTwilioInbound({ From: 'whatsapp:+4915100000000', Body: 'Termin 2', ListId: 'finn:q:1', MessageSid: 'SM2' });
  ok('4b. Listenantwort: Payload aus ListId', lis[0].payload === 'finn:q:1' && lis[0].text === 'Termin 2');
  Mock.reset();
  const ctx = { actor: { kind: 'member', id: '1001' }, channel: 'whatsapp', securityScope: 'member', agent: 'appointment', traceId: 't9' };
  const pr = await Tools.execute(ctx, 'cancel_appointment', { bookingId: '9001' });
  const p = await Confirm.propose(ctx, pr.tool, pr.args, pr.preview, pr.risk);
  // Fremder Knopf (andere Person) darf nichts auslösen
  const foreign = await Orc.handle({ actor: { kind: 'member', id: '2002' }, channel: 'whatsapp', securityScope: 'member' }, { message: 'Ja, bestätigen', payload: 'finn:ok:' + p.id, conversationId: 'wa:x' });
  ok('4c. Knopf einer anderen Person löst nichts aus', (await ML.appointments.mine('1001')).data.length === 1 && !foreign.done, JSON.stringify(foreign).slice(0, 200));
  const yes = await Orc.handle(ctx, { message: 'Ja, bestätigen', payload: 'finn:ok:' + p.id, conversationId: 'wa:y' });
  ok('4d. Knopf „Ja, bestätigen“ (Payload) führt aus, auch ohne Gedächtnis', yes.done === true && (await ML.appointments.mine('1001')).data.length === 0, JSON.stringify(yes).slice(0, 200));
  Mock.reset();
  const pr2 = await Tools.execute(ctx, 'cancel_appointment', { bookingId: '9001' });
  const p2 = await Confirm.propose(ctx, pr2.tool, pr2.args, pr2.preview, pr2.risk);
  const no = await Orc.handle(ctx, { message: 'Abbrechen', payload: 'finn:no:' + p2.id, conversationId: 'wa:z' });
  ok('4e. Knopf „Abbrechen“ lässt den Termin stehen', no.declined === true && (await ML.appointments.mine('1001')).data.length === 1);
  const num = await Orc.handle(ctx, { message: '1', conversationId: 'wa:q' });
  ok('4f. Zahl ohne offene Auswahl bleibt harmlos (Rückfall, kein Absturz)', typeof num === 'object');

  console.log(pass ? '\nALLE OK' : '\nFEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.log('FAIL Ausnahme', e && e.stack); process.exit(1); });
