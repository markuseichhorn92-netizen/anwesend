'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0509 Teil 1: Nachbetreuung nach dem Probetraining auch bei Online-Buchung (lib/ptNachfass + api/pt-report-intern).
// Prüft: reine Planung (nur ab jetzt, Einwilligung, STOP, kein WhatsApp, Mitglied), Lead mit Termin (kein Doppel, Absage),
// Gleichlauf mit lib/journeys/defs.js, und den ganzen Weg bis zur Danke-Nachricht (Ersatz-Speicher, nichts geht nach außen).
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto'; delete process.env.JOURNEYS_TEST_NUMBERS; delete process.env.JOURNEY_LEAD;
process.env.TWILIO_ACCOUNT_SID = 'ACtest'; process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.LENA_KERN_GEHEIMNIS = 'geheim-fuer-den-test-0123456789abcdef';
delete process.env.PT_NACHFASS; delete process.env.WA_KEIN_WHATSAPP_MERKEN;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const WASENT = [];
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, { hasWhatsApp: true, hasTwilio: true, hasMeta: false, hasWaButtons: false,
  sendText: async (to, t) => { WASENT.push({ k: 'text', to: to }); return { ok: true, id: 'SMt' + WASENT.length }; },
  twilioSendTemplate: async (to, sid, vars) => { WASENT.push({ k: 'tpl', to: to, sid: sid, vars: vars }); return { ok: true, id: 'SMwa' + WASENT.length }; } }));

const PT = require(path.join(ROOT, 'lib/ptNachfass.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Config = require(path.join(ROOT, 'lib/journeys/config.js'));
const Store = require(path.join(ROOT, 'lib/journeys/store.js'));
const Tick = require(path.join(ROOT, 'lib/journeys/tick.js'));
const Defs = require(path.join(ROOT, 'lib/journeys/defs.js'));
const LF = require(path.join(ROOT, 'lib/leadflow.js'));
const KW = require(path.join(ROOT, 'lib/keinWhatsapp.js'));
const handler = require(path.join(ROOT, 'api/pt-report-intern.js'));
const crypto = require('crypto');

const H = 3600e3, D = 86400e3;
const T0 = Date.parse('2026-12-19T13:30:00Z');             // 14:30 Berlin, heute
const NOW = Date.parse('2026-12-19T14:50:00Z');            // 15:50 Berlin
const NR = '4915111110099';

function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
function sign(body) { const z = String(Date.now()); const sig = crypto.createHmac('sha256', process.env.LENA_KERN_GEHEIMNIS).update(z + '.' + body).digest('hex'); return { 'x-lena-zeit': z, 'x-lena-signatur': sig }; }

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const base = { schalter: true, trialAt: T0, jetzt: NOW, consent: { service: true, marketing: true, suppressed: false } };

  // 1. Planung (rein)
  const p1 = PT.planen(base);
  ok('1. heute 14:30, jetzt 15:50: geplant (Danke 17:30, Angebot +2 Tage, Letzte +6 Tage)', p1.ok && p1.schritte.length === 3 && p1.schritte[0].at === T0 + 3 * H && p1.schritte[1].at === T0 + 2 * D && p1.schritte[2].at === T0 + 6 * D && p1.schritte.every((s) => s.gesendet), JSON.stringify(p1));
  ok('1a. Schalter aus → nichts', PT.planen(Object.assign({}, base, { schalter: false })).grund === 'schalter_aus');
  ok('1b. Termin gestern (Danke längst vorbei) → nicht rückwirkend', PT.planen(Object.assign({}, base, { trialAt: T0 - D })).grund === 'danke_schon_vorbei');
  ok('1c. heutiger Termin, Danke-Zeit schon vorbei (Termin 11:00) → überspringen', PT.planen(Object.assign({}, base, { trialAt: Date.parse('2026-12-19T10:00:00Z') })).grund === 'danke_schon_vorbei');
  ok('1d. Termin in der Zukunft ok', PT.planen(Object.assign({}, base, { trialAt: NOW + 2 * D })).ok);
  ok('1e. STOP → nichts', PT.planen(Object.assign({}, base, { consent: { service: true, marketing: true, suppressed: true } })).grund === 'stop');
  ok('1f. Vermerk „kein WhatsApp“ → nichts', PT.planen(Object.assign({}, base, { vermerkt: true })).grund === 'kein_whatsapp');
  ok('1g. keine Einwilligung → nichts', PT.planen(Object.assign({}, base, { consent: { service: false, marketing: false } })).grund === 'keine_einwilligung');
  ok('1h. Mitglied / schon gewonnen → nichts', PT.planen(Object.assign({}, base, { mitglied: true })).grund === 'mitglied' && PT.planen(Object.assign({}, base, { gewonnen: true })).grund === 'schon_gewonnen');
  ok('1i. abgesagt → nichts', PT.planen(Object.assign({}, base, { abgesagt: true })).grund === 'abgesagt');
  const p2 = PT.planen(Object.assign({}, base, { consent: { service: true, marketing: false } }));
  ok('1j. nur Termin-Haken (service): Lead ja, aber keine der 3 Werbe-Nachrichten', p2.ok && p2.schritte.every((s) => !s.gesendet && s.grund === 'keine_werbe_einwilligung'));
  // Gleichlauf mit der Journey-Definition
  const def = Defs.get('lead').steps; const st = { facts: { trialAt: T0 } };
  ok('1k. Zeiten und Gnadenfristen = lib/journeys/defs.js', PT.SCHRITTE.every((s) => { const d = def.find((x) => x.id === s.id); return d && d.tpl === s.tpl && d.at(st) === T0 + s.nach && d.grace === s.grace; }));

  // 2. Schalter aus: nichts passiert
  let r = await PT.verbuche({ phone: NR, vorname: 'Robert', trialAt: T0, bid: '5001', jetzt: NOW });
  ok('2. Schalter aus: nichts angelegt', r.status === 'aus' && !(await LF.getLeadByPhone(NR)));
  process.env.PT_NACHFASS = '1';

  // 3. ohne Einwilligung: nichts
  r = await PT.verbuche({ phone: NR, vorname: 'Robert', trialAt: T0, bid: '5001', jetzt: NOW });
  ok('3. ohne Einwilligung: übersprungen, kein Lead', r.status === 'uebersprungen' && r.grund === 'keine_einwilligung' && !(await LF.getLeadByPhone(NR)), JSON.stringify(r));

  // 4. mit Einwilligung: Trockenlauf legt nichts an, zeigt Art + Zeit
  await Consent.grant(NR, ['service', 'marketing'], { src: 'test' });
  r = await PT.verbuche({ phone: NR, vorname: 'Robert', trialAt: T0, bid: '5001', jetzt: NOW, trocken: true });
  ok('4. Trockenlauf: würde anlegen, Danke 17:30, kein Lead gespeichert', r.status === 'wuerde_anlegen' && r.schritte[0].art === 'Danke' && r.schritte[0].at === T0 + 3 * H && !(await LF.getLeadByPhone(NR)) && JSON.stringify(r).indexOf(NR) < 0 && JSON.stringify(r).indexOf('Robert') < 0, JSON.stringify(r));

  // 4b. „Was wäre wenn“ nur im Trockenlauf: ohne Einwilligung zeigt es Art + Zeit, legt aber nie etwas an
  const NR9 = '4915111110089';
  r = await PT.verbuche({ phone: NR9, vorname: 'Ohne', trialAt: T0, bid: '5099', jetzt: NOW, trocken: true });
  ok('4b. ohne Einwilligung (Trockenlauf): übersprungen', r.grund === 'keine_einwilligung');
  r = await PT.verbuche({ phone: NR9, vorname: 'Ohne', trialAt: T0, bid: '5099', jetzt: NOW, trocken: true, wennEinwilligung: 'marketing' });
  ok('4c. „wenn Werbe-Einwilligung da wäre“: Danke 17:30 geplant, nichts gespeichert', r.status === 'wuerde_anlegen' && r.schritte[0].at === T0 + 3 * H && r.schritte[0].gesendet && !(await LF.getLeadByPhone(NR9)));
  r = await PT.verbuche({ phone: NR9, vorname: 'Ohne', trialAt: T0, bid: '5099', jetzt: NOW, wennEinwilligung: 'marketing' });
  ok('4d. ohne Trockenlauf wirkt „wenn“ nie', r.grund === 'keine_einwilligung' && !(await LF.getLeadByPhone(NR9)));

  // 5. echt anlegen
  r = await PT.verbuche({ phone: NR, vorname: 'Robert', email: 'r@example.org', customerId: '777001', trialAt: T0, bid: '5001', jetzt: NOW });
  const lead = await LF.getLeadByPhone(NR);
  ok('5. Lead mit Termin angelegt', r.status === 'angelegt' && lead && lead.trialAt === T0 && lead.status === 'probetraining', JSON.stringify(r));
  const stt = await Store.load(lead.id);
  ok('5a. Journey „lead“ läuft, Termin gesetzt, Vor-Termin-Nachrichten entfallen (bookedAt = Termin)', stt && stt.runs.lead && !stt.runs.lead.exit && stt.facts.trialAt === T0 && stt.facts.trialBookedAt === T0);
  r = await PT.verbuche({ phone: NR, vorname: 'Robert', trialAt: T0, bid: '5001', jetzt: NOW });
  ok('5b. zweite Meldung desselben Termins: nichts doppelt', r.status === 'schon_erfasst');
  r = await PT.verbuche({ phone: '+49 151 1111 0099', vorname: 'Robert', trialAt: T0, bid: '5002', jetzt: NOW });
  const lead2 = await LF.getLeadByPhone('+49 151 1111 0099');
  ok('5c. andere Schreibweise der Nummer / neue Buchung: derselbe Lead, kein Doppel', lead2 && lead2.id === lead.id, JSON.stringify(lead2 && lead2.id));

  // 6. Weg bis zur Danke-Nachricht (Ersatz-Versand): erst um 17:30, mit Vorlage, nur Art/Zeit
  await Config.save({ templates: { fi_trial_after: { sid: 'HXafter', status: 'approved' }, fi_trial_offer: { sid: 'HXoffer', status: 'approved' }, fi_lead_last: { sid: 'HXlast', status: 'approved' } } });
  const budget = { ml: 0 };
  WASENT.length = 0;
  await Tick.processOne(lead.id, NOW, budget);
  ok('6. 15:50: noch nichts (Vor-Termin-Nachrichten kommen nicht doppelt)', WASENT.length === 0, JSON.stringify(WASENT));
  await Tick.processOne(lead.id, T0 + 3 * H + 5 * 60e3, budget);
  ok('6a. 17:35: Danke-Vorlage (fi_trial_after) geht raus', WASENT.length === 1 && WASENT[0].k === 'tpl' && WASENT[0].sid === 'HXafter', JSON.stringify(WASENT));

  // 7. Absage stoppt die Nachbetreuung
  const NR2 = '4915111110098';
  await Consent.grant(NR2, ['service', 'marketing'], { src: 'test' });
  await PT.verbuche({ phone: NR2, vorname: 'Mara', trialAt: NOW + D, bid: '5003', jetzt: NOW });
  const l2 = await LF.getLeadByPhone(NR2);
  r = await PT.absage({ bid: '5003' });
  const s2 = await Store.load(l2.id);
  ok('7. Absage: Termin als abgesagt vermerkt', r.status === 'gestoppt' && s2.facts.trialCancelledAt > 0, JSON.stringify(r));
  WASENT.length = 0;
  await Tick.processOne(l2.id, NOW + D + 4 * H, budget);
  ok('7a. nach der Absage keine Danke-Nachricht', WASENT.length === 0, JSON.stringify(WASENT));

  // 8. STOP, kein WhatsApp, Mitglied, Festnetz, alter Termin
  const NR3 = '4915111110097';
  await Consent.grant(NR3, ['service', 'marketing'], { src: 'test' }); await Consent.suppress(NR3);
  r = await PT.verbuche({ phone: NR3, vorname: 'Stop', trialAt: NOW + D, bid: '5004', jetzt: NOW });
  ok('8. STOP: nichts', r.grund === 'stop' && !(await LF.getLeadByPhone(NR3)), JSON.stringify(r));
  const NR4 = '4915111110096'; process.env.WA_KEIN_WHATSAPP_MERKEN = '1';
  await Consent.grant(NR4, ['service', 'marketing'], { src: 'test' }); await KW.merke(NR4, 63024);
  r = await PT.verbuche({ phone: NR4, vorname: 'Kein', trialAt: NOW + D, bid: '5005', jetzt: NOW });
  ok('8a. Vermerk „kein WhatsApp“: nichts', r.grund === 'kein_whatsapp' && !(await LF.getLeadByPhone(NR4)), JSON.stringify(r));
  const NR5 = '4915111110095';
  await Consent.grant(NR5, ['service', 'marketing'], { src: 'test' }); await Store.linkPhone(NR5, '8123456');
  r = await PT.verbuche({ phone: NR5, vorname: 'Mitglied', trialAt: NOW + D, bid: '5006', jetzt: NOW });
  ok('8b. Nummer gehört einem Mitglied: nichts', r.grund === 'mitglied' && !(await LF.getLeadByPhone(NR5)), JSON.stringify(r));
  r = await PT.verbuche({ phone: '4930123456', vorname: 'Festnetz', trialAt: NOW + D, bid: '5007', jetzt: NOW });
  ok('8c. Festnetz/ungültig: nichts', r.grund === 'keine_mobilnummer');
  r = await PT.verbuche({ phone: NR, vorname: 'Alt', trialAt: NOW - 3 * D, bid: '5008', jetzt: NOW });
  ok('8d. alter Termin: keine Welle an alte Leads', r.status === 'uebersprungen' && r.grund === 'danke_schon_vorbei');

  // 9. nur Termin-Haken: Lead ja, Werbe-Nachrichten übersprungen (Sender prüft die Werbe-Einwilligung selbst)
  const NR6 = '4915111110094';
  await Consent.grant(NR6, ['service'], { src: 'probetraining_haken' });
  r = await PT.verbuche({ phone: NR6, vorname: 'Haken', trialAt: T0, bid: '5009', jetzt: NOW });
  const l6 = await LF.getLeadByPhone(NR6);
  WASENT.length = 0; await Tick.processOne(l6.id, T0 + 3 * H + 5 * 60e3, budget);
  ok('9. nur Termin-Haken: Lead angelegt, aber Danke nicht gesendet (Werbe-Einwilligung fehlt)', r.status === 'angelegt' && r.schritte.every((s) => !s.gesendet) && WASENT.length === 0, JSON.stringify(r));

  // 10. Schnittstelle: Signatur, Trockenlauf, keine Personendaten in der Antwort
  async function call(obj, signed) {
    const raw = JSON.stringify(obj); const res = res0();
    await handler({ method: 'POST', headers: signed === false ? {} : sign(raw) }, res, raw); return res;
  }
  let c = await call({ art: 'nachfass', phone: NR, trialAt: T0 }, false);
  ok('10. ohne Signatur: 403', c.statusCode === 403);
  c = await call({ art: 'nachfass', phone: '4915111110093', vorname: 'Neu', at: NOW + D, bid: '5010', trocken: true });
  ok('10a. signiert + Trockenlauf: 200, keine Nummer/Name in der Antwort', c.statusCode === 200 && JSON.parse(c.body).status === 'uebersprungen' && c.body.indexOf('4915111110093') < 0 && c.body.indexOf('Neu') < 0, c.body);
  c = await call({ art: 'gibtesnicht' });
  ok('10b. unbekannte Art: 400', c.statusCode === 400);

  console.log(pass ? '\nA-0509 Teil 1: alle Prüfungen grün' : '\nA-0509 Teil 1: FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
