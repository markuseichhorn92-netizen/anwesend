'use strict';
// A-0337 Paket 2: Termin-Erinnerung am Vortag (Journey „reminder"). Standard AUS, nur mit
// Vorlage fi_appt_24h (UTILITY, Einwilligung „service"), ohne Terminart im Text, kurzfristig
// Gebuchtes wird nicht erinnert, abgesagte Termine auch nicht.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; delete process.env.JOURNEYS_MODE; delete process.env.JOURNEYS_TEST_NUMBERS; delete process.env.JOURNEY_REMINDER;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const sends = [];
inject('lib/journeys/sender.js', {
  isDryFor: () => false,
  send: async (st, o) => { sends.push({ subj: st.subj, tpl: o.tpl, vars: o.vars }); return { status: 'sent' }; },
  inboxFor: async () => null,
});
inject('lib/journeys/live.js', { kick: () => {} });
inject('lib/mlEvents.js', { getAppointment: async () => null });

const Config = require(path.join(ROOT, 'lib/journeys/config.js'));
const Templates = require(path.join(ROOT, 'lib/journeys/templates.js'));
const Defs = require(path.join(ROOT, 'lib/journeys/defs.js'));
const Hooks = require(path.join(ROOT, 'lib/journeys/hooks.js'));
const Store = require(path.join(ROOT, 'lib/journeys/store.js'));
const Engine = require(path.join(ROOT, 'lib/journeys/engine.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));

const HOUR = 3600000, DAY = 86400000;

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

  // 1) Vorlage
  const t = Templates.get('fi_appt_24h');
  ok('1. Vorlage fi_appt_24h: UTILITY, Einwilligung service, Metas Regeln erfüllt', t && t.category === 'UTILITY' && t.consent === 'service' && Templates.lint('fi_appt_24h').length === 0, JSON.stringify(Templates.lint('fi_appt_24h')));
  ok('1a. Text ohne Terminart (nur Vorname, Datum, Uhrzeit)', t.vars.join('|') === 'Vorname|Datum|Uhrzeit' && !/\{\{4\}\}/.test(t.text));

  // 2) Standard aus
  Config._clearCache();
  ok('2. Journey „reminder" ist standardmäßig AUS', (await Config.journeyOn('reminder')) === false && Config.JOURNEY_KEYS.indexOf('reminder') >= 0);
  const start = Date.now() + 3 * DAY;
  ok('2a. Ausgeschaltet: Buchung legt nichts an', (await Hooks.remindAppt('7100', 'b1', start)) === false && !(await Store.load('7100')));

  // 3) Einschalten (wie im Team-Backend) → Buchung merkt den Termin
  await Config.save({ journeys: { reminder: { on: true } } }, 'Test');
  ok('3. Eingeschaltet: Buchung wird gemerkt', (await Hooks.remindAppt('7100', 'b1', start)) === true);
  let st = await Store.load('7100');
  ok('3a. Lauf „reminder" aktiv, Termin + Buchungszeit gemerkt, Profil wird nachgeladen', st && st.runs.reminder && !st.runs.reminder.exit && st.facts.apptAt === start && st.facts.apptBid === 'b1' && st.facts.needsProfile === true, JSON.stringify(st && st.facts));
  ok('3b. Vergangener Termin wird ignoriert', (await Hooks.remindAppt('7100', 'b0', Date.now() - HOUR)) === false);
  ok('3c. Späterer zweiter Termin verdrängt den früheren nicht', (await Hooks.remindAppt('7100', 'b2', start + 5 * DAY)) === false && (await Store.load('7100')).facts.apptBid === 'b1');

  // 4) Fälligkeit
  st = await Store.load('7100'); st.phone = '4915100000001'; st.firstName = 'Ina'; st.facts.needsProfile = false; await Store.save(st);
  let res = await Engine.process(st, start - 30 * HOUR);
  ok('4. 30 h vorher: noch nichts', sends.length === 0 && res.sent === 0);
  res = await Engine.process(st, start - 23 * HOUR);
  ok('4a. ~23 h vorher: genau eine Erinnerung mit Vorlage fi_appt_24h', sends.length === 1 && sends[0].tpl === 'fi_appt_24h' && sends[0].vars[1] === 'Ina' && sends[0].vars[3] === Templates.fmtTime(start), JSON.stringify(sends));
  res = await Engine.process(st, start - 22 * HOUR);
  ok('4b. kein zweites Mal', sends.length === 1);

  // 5) Neuer Termin nach erledigter Erinnerung → Schritt wieder offen
  const start2 = start + 2 * DAY;
  st.facts.apptAt = Date.now() - HOUR; await Store.save(st);   // erster Termin vorbei
  ok('5. Neuer Termin nach dem alten → wieder gemerkt', (await Hooks.remindAppt('7100', 'b3', start2)) === true);
  st = await Store.load('7100');
  ok('5a. Schritt wieder offen', !st.runs.reminder.done.appt_24h, JSON.stringify(st.runs.reminder));
  await Engine.process(st, start2 - 23 * HOUR);
  ok('5b. Erinnerung für den neuen Termin', sends.length === 2);

  // 6) Abgesagt → keine Erinnerung
  const start3 = start2 + 7 * DAY;
  st.facts.apptAt = Date.now() - HOUR; await Store.save(st);
  await Hooks.remindAppt('7100', 'b4', start3);
  await Hooks.onAppointmentCancelled({ entityId: 'b4' }, { content: { bookingId: 'b4' } });
  st = await Store.load('7100');
  ok('6. Absage merkt sich der Zustand', !!st.facts.apptCancelledAt, JSON.stringify(st.facts));
  await Engine.process(st, start3 - 23 * HOUR);
  ok('6a. Abgesagter Termin: keine Erinnerung', sends.length === 2, JSON.stringify(sends.slice(2)));

  // 7) Kurzfristig gebucht (unter 20 h) → keine Erinnerung
  const d = Defs.get('reminder').steps[0];
  const fake = { facts: { apptAt: Date.now() + 10 * HOUR, apptBookedAt: Date.now() } };
  ok('7. Kurzfristig gebucht: Bedingung verhindert die Erinnerung', d.when(fake) === false);

  // 8) Notaus per Env
  process.env.JOURNEY_REMINDER = '0'; Config._clearCache();
  ok('8. JOURNEY_REMINDER=0 schaltet hart ab', (await Config.journeyOn('reminder')) === false);
  delete process.env.JOURNEY_REMINDER;
  ok('9. jr:bka-Verweis gespeichert (für Absagen)', !!(await KV.getJSON('jr:bka:b1')));

  console.log(pass ? 'JOURNEYS REMINDER PASS' : 'JOURNEYS REMINDER FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
