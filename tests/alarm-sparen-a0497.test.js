'use strict';
// A-0497 (Markus 19.12.2026): weniger Team-Alarme. Beispielfälle aus dem Bericht (16 Alarme in 7 Tagen; Namen/Nummern entfernt).
process.env.MAGICLINE_MODE = 'mock';
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

async function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
  const kv = new Map();
  const redisPipeline = async (cmds) => cmds.map((c) => {
    const op = String(c[0]).toUpperCase();
    if (op === 'GET') { const k = String(c[1]); return kv.has(k) ? kv.get(k) : null; }
    if (op === 'SET') { kv.set(String(c[1]), c[2]); return 'OK'; }
    if (op === 'DEL') { kv.delete(String(c[1])); return 1; }
    if (op === 'MGET') return c.slice(1).map((k) => (kv.has(String(k)) ? kv.get(String(k)) : null));
    return 0;
  });
  const listen = new Map();
  inject('lib/store.js', { hasStore: true, redisPipeline });
  inject('lib/finn/kv.js', {
    lpush: async (k, v) => { const l = listen.get(k) || []; l.push(v); listen.set(k, l); return true; },
    lrangeJSON: async (k) => (listen.get(k) || []).slice(),
    del: async (k) => { listen.delete(k); },
  });
  let pushes = 0; const pushLog = [];
  inject('lib/push.js', { hasPush: true, sendToTeam: async (m) => { pushes++; pushLog.push(m); }, sendToMember: async () => {} });
  const mails = [];
  inject('lib/mail.js', { sendMail: async (s, t) => { mails.push({ s, t }); return { ok: true }; } });
  const Inbox = require('../lib/inbox');
  const AS = require('../lib/alarmSparen');
  const neu = async (phone) => Inbox.addVorgang('m1', { type: 'allgemein', subject: 'WhatsApp', channel: 'whatsapp', phone: phone || '+4915100000001', teamText: 'Hallo', member: { name: 'Test Mitglied', customerNumber: '1234' } });

  // ── Schalter AUS (Standard): alles wie bisher, jede Übergabe sofort ──
  delete process.env.WA_ALARM_SPAREN;
  ok('0.1 Schalter aus: Plan-Info = sofort', AS.klasse({ code: 'plan', notiz: 'Neuer Lena-Plan zum Nachsehen' }, null) === 'sofort');
  let v = await neu(); pushes = 0;
  await Inbox.alertTeam('m1', v.id, { code: 'unsicher', notiz: 'Lena unsicher' });
  ok('0.2 Schalter aus: Push kommt sofort', pushes === 1);
  ok('0.3 Schalter aus: kein Sammel-Eintrag', listen.size === 0);

  process.env.WA_ALARM_SPAREN = '1';
  // ── (1) Neuer Lena-Plan zum Nachsehen = nur Notiz ──
  ok('1.1 Plan zum Nachsehen = still', AS.klasse({ code: 'plan', notiz: 'Neuer Lena-Plan zum Nachsehen' }, null) === 'still');
  v = await neu(); pushes = 0;
  const r1 = await Inbox.alertTeam('m1', v.id, { code: 'plan', notiz: 'Neuer Lena-Plan zum Nachsehen' });
  ok('1.2 kein Push', pushes === 0);
  ok('1.3 keine Übergabe markiert (Lena bleibt normal)', !r1.escalation);
  ok('1.4 kein Sammel-Eintrag', listen.size === 0);
  ok('1.5 Plan-Freigabe fürs Trainerteam bleibt sofort', AS.klasse({ code: 'plan', notiz: 'Plan-Vorschlag freigeben' }, null) === 'sofort');
  ok('1.6 Plan mit Beschwerden bleibt sofort', AS.klasse({ code: 'plan', notiz: 'Trainingsplan-Wunsch mit Beschwerden' }, null) === 'sofort');

  // ── (4) Technikfehler: 2 Nachversuche ──
  const WAA = fs.readFileSync(path.resolve(ROOT, 'lib/waAssistant.js'), 'utf8');
  ok('4.1 Nachversuche im Code (2 bei Schalter an)', /nachversuche = require\('\.\/alarmSparen'\)\.on\(\) \? 2 : 1/.test(WAA));
  v = await neu(); pushes = 0;
  const r4 = await Inbox.alertTeam('m1', v.id, { code: 'unsicher', notiz: 'Lena unsicher', text: 'Wie viele Kalorien hat ein Apfel?' });
  ok('4.2 „Lena unsicher“ nach den Nachversuchen = sammel, kein Push', pushes === 0 && r4.escalation && r4.escalation.code === 'unsicher');
  ok('4.3 steht in der Tagesliste', (listen.get('sa:' + AS.berlinTag()) || []).length === 1);

  // ── (2) Über-Lena-Stopp: Ersatzantwort, kein Sofort-Alarm ──
  const UL = require('../lib/ueberLena');
  ok('2.1 Stopp = sammel', AS.klasse({ code: 'ueberlena', notiz: 'Über-Lena gestoppt: Prüfung nicht möglich' }, null) === 'sammel');
  ok('2.2 „Team übernimmt“ (Lena hat Team versprochen) bleibt sofort', AS.klasse({ code: 'ueberlena', notiz: 'Über-Lena korrigiert, Team übernimmt: x' }, null) === 'sofort');
  const ULsrc = fs.readFileSync(path.resolve(ROOT, 'lib/ueberLena.js'), 'utf8');
  const m = ULsrc.match(/const ERSATZ_TEXT = '([^']+)'/);
  ok('2.3 Ersatzantwort ist freundlich und verspricht nichts vom Team', m && !/kläre|melden uns/i.test(m[1]) && /nichts Falsches/.test(m[1]));
  ok('2.4 Ersatztext nur bei Schalter an', /function stoppText\(\) \{ return require\('\.\/alarmSparen'\)\.on\(\)/.test(ULsrc));
  v = await neu(); pushes = 0;
  await Inbox.alertTeam('m1', v.id, { code: 'ueberlena', notiz: 'Über-Lena gestoppt: Prüfung nicht möglich' });
  ok('2.5 kein Push beim Stopp', pushes === 0);

  // ── (3) Sammelmeldung statt Einzel-Pushes, echte Fälle sofort ──
  ok('3.1 Wunsch Öffnungszeiten = sammel', AS.klasse({ code: 'mensch', notiz: 'Öffnungszeiten passen nicht', text: 'Ich gehe arbeiten und suche mir die Zeiten nicht aus' }, null) === 'sammel');
  ok('3.2 heikles Thema = sofort', AS.klasse({ code: 'heikel', notiz: 'heikles Thema' }, null) === 'sofort');
  ok('3.3 Gesundheit = sofort', AS.klasse({ code: 'mensch', text: 'Seit dem Training habe ich starke Schmerzen im Knie' }, null) === 'sofort');
  ok('3.4 Beschwerde mit Schaden = sofort', AS.klasse({ code: 'mensch', text: 'Ich möchte mich beschweren, mein Spind wurde aufgebrochen' }, null) === 'sofort');
  ok('3.5 Geld/Kündigung = sofort', AS.klasse({ code: 'mensch', text: 'Ich will kündigen' }, null) === 'sofort' && AS.klasse({ code: 'mensch', text: 'Die Rechnung ist doppelt abgebucht' }, null) === 'sofort');
  v = await neu(); pushes = 0;
  await Inbox.alertTeam('m1', v.id, { code: 'mensch', notiz: 'Frauenbereich', text: 'Gibt es einen Frauenbereich?' });
  ok('3.6 Info-Wunsch: kein Push', pushes === 0);
  v = await neu(); pushes = 0;
  const r36 = await Inbox.alertTeam('m1', v.id, { code: 'heikel', notiz: 'heikles Thema' });
  ok('3.7 heikel: Push sofort + Übergabe markiert', pushes === 1 && r36.escalation && r36.escalation.code === 'heikel');
  // Tagesliste → eine Zusammenfassung
  const tag = AS.berlinTag(); pushes = 0; mails.length = 0;
  const trocken = await AS.senden(tag, { trocken: true });
  ok('3.8 Trockenlauf: 3 Fälle (unsicher, Stopp, Wunsch), nichts gesendet', trocken.n === 3 && mails.length === 0 && pushes === 0);
  ok('3.9 Text nennt Gründe, keine Nachrichteninhalte', /Technik hakte/.test(trocken.text) && /Prüfung hat eine Antwort gestoppt/.test(trocken.text) && !/Kalorien/.test(trocken.text));
  const echt = await AS.senden(tag);
  ok('3.10 genau 1 Mail + 1 Push', echt.gesendet && mails.length === 1 && pushes === 1 && /Tageszusammenfassung/.test(pushLog[pushLog.length - 1].title));
  ok('3.11 Liste danach leer, nochmal senden = nichts', (await AS.senden(tag)).n === 0 && mails.length === 1);

  // ── Markus' eigene Test-Nachrichten ──
  process.env.WA_ALARM_TESTNUMMERN = '+49 151 000 00099, 0171 5551234';
  v = await neu('+4915100000099'); pushes = 0; listen.clear();
  await Inbox.alertTeam('m1', v.id, { code: 'heikel', notiz: 'heikles Thema' });
  ok('5.1 Testnummer: auch heikel löst keinen Alarm aus', pushes === 0 && listen.size === 0);
  ok('5.2 Testnummer ohne Länderkennung wird erkannt', AS.istTest({ phone: '+491715551234' }));
  ok('5.3 fremde Nummer ist kein Test', !AS.istTest({ phone: '+4915100000001' }));
  delete process.env.WA_ALARM_TESTNUMMERN;

  console.log(pass ? 'ALLE TESTS GRÜN' : 'FEHLER');
  process.exit(pass ? 0 : 1);
}
const fs = require('fs');
run().catch((e) => { console.error(e); process.exit(1); });
