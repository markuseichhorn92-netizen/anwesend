'use strict';
// A-0337 Paket 1: WhatsApp-Lena schickt bei Kündigung, Bankverbindung, Adresse/Kontakt,
// Ruhezeit und Unterlagen einen Geburtsdatum-gesicherten Link in den Mitgliederbereich
// (lib/waSelfService) und beantwortet Vertrag, Besuche, Öffnungszeiten, Auslastung und
// offizielle Links nur lesend (lib/waAgent Auskunfts-Werkzeuge). Heikles bleibt beim Team.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.WA_SELFSERVICE;
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

// ── Stubs: keine Netz-/KV-Zugriffe, alles im Speicher ──
const links = [];
let rateOk = true;
inject('lib/members.js', {
  rateLimit: async () => rateOk, createSession: async () => 't', destroySession: async () => {}, getMember: async () => ({ id: 1001, firstName: 'Test' }),
});
let linkFail = false;
inject('lib/actionlink.js', {
  TTL_DAYS: 7,
  actionMeta: (a) => (['payment', 'address', 'contract', 'pause', 'cancel', 'documents'].indexOf(a) >= 0 ? { label: a } : null),
  create: async (o) => { if (linkFail) return { ok: false, error: 'no_store' }; links.push(o); return { ok: true, url: 'https://mitglieder.example.invalid/mitglieder?alt=' + 'x'.repeat(48), action: o.action }; },
});
const replies = [], alerts = [];
inject('lib/studioReply.js', {
  applyOwnerReply: async (mid, vid, text, opt) => { replies.push({ text: text, opt: opt }); return { ok: true, channel: 'whatsapp' }; },
  notifyStudio: async (o) => { alerts.push(o.subject); },
});
inject('lib/inbox.js', { reply: async () => ({}), alertTeam: async () => { alerts.push('alert'); } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/waHealth.js', { turn: async (o) => ({ question: o.text, health: false }) });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/finn/channels.js', { agentsOn: () => false });
inject('lib/ai.js', { hasAI: false });

const SS = require('../lib/waSelfService');
const WAA = require('../lib/waAssistant');
const WAG = require('../lib/waAgent');

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

  // 1) Erkennung
  const cases = [
    ['Ich möchte meinen Vertrag kündigen', 'cancel'], ['Hiermit kündige ich', 'cancel'], ['Wie kann ich die Mitgliedschaft beenden?', 'cancel'],
    ['Ich will meine IBAN ändern', 'payment'], ['Ich habe eine neue Bankverbindung', 'payment'], ['Neues Konto, wo trage ich das ein?', 'payment'],
    ['Kann ich meinen Vertrag pausieren?', 'pause'], ['Ich brauche eine Ruhezeit wegen OP', 'pause'], ['Kann ich die Mitgliedschaft für 2 Monate ruhen lassen?', 'pause'],
    ['Ich bin umgezogen', 'address'], ['Meine Adresse hat sich geändert', 'address'], ['Ich möchte meine E-Mail ändern', 'address'],
    ['Kannst du mir eine Kopie vom Vertrag schicken?', 'documents'],
  ];
  const wrong = cases.filter((c) => SS.detect(c[0]) !== c[1]).map((c) => c[0] + ' -> ' + SS.detect(c[0]));
  ok('1. Selbst-Service-Anliegen werden erkannt', wrong.length === 0, wrong.join(' | '));

  const none = ['Wie ist meine Kündigungsfrist?', 'Wann ist mein nächstmögliches Kündigungsdatum?', 'Wie lange Pause zwischen den Sätzen?', 'Wann habt ihr offen?', 'Wie oft war ich diesen Monat da?', 'Gib mir einen Trainingstipp'];
  const falsePos = none.filter((t) => SS.detect(t));
  ok('2. Info- und Trainingsfragen lösen KEINEN Link aus', falsePos.length === 0, falsePos.join(' | '));

  const hard = ['Ich will kündigen, ich habe eine Beschwerde', 'Ich will kündigen und mein Geld zurück', 'Ich widerrufe den Vertrag', 'Mir wurde doppelt abgebucht, IBAN prüfen', 'Ich will kündigen, ruft mich bitte an'];
  const leaked = hard.filter((t) => SS.detect(t));
  ok('3. Heikles (Beschwerde, Geld, Widerruf, Rückruf) bleibt beim Team', leaked.length === 0, leaked.join(' | '));

  // 2) Antworttext
  const r = await SS.reply({ memberId: '1001', action: 'cancel' });
  ok('4. Kündigung: Link + Vertragsdaten aus Magicline (Mock)', r.ok && /alt=x{48}/.test(r.text) && /Kündigungsfrist: 4 Wochen/.test(r.text) && /31\.01\.2027/.test(r.text), r.text);
  ok('5. Kündigung: Alternativen Mail/Post + Geburtsdatum-Hinweis', /info@fit-inn-trier\.de/.test(r.text) && /Geburtsdatum/.test(r.text) && /7 Tage/.test(r.text), r.text);
  ok('6. Link wird für die erkannte Person und Aktion erzeugt', links.length === 1 && links[0].memberId === '1001' && links[0].action === 'cancel');
  const rp = await SS.reply({ memberId: '1001', action: 'payment' });
  ok('7. Bankverbindung: bittet, keine IBAN im Chat zu schicken', rp.ok && /keine IBAN/.test(rp.text) && !/Kündigungsfrist/.test(rp.text), rp.text);
  ok('8. Unbekannte Aktion -> ok:false', (await SS.reply({ memberId: '1001', action: 'delete_all' })).ok === false);
  rateOk = false;
  ok('9. Tageslimit -> ok:false (rate_limited)', (await SS.reply({ memberId: '1001', action: 'address' })).error === 'rate_limited');
  rateOk = true;
  ok('10. contractLine: schon gekündigt', /schon eine Kündigung eingetragen – zum 31\.03\.2027/.test(SS.contractLine({ cancelled: true, cancellationDate: '31.03.2027' })));

  // 3) Ablauf im WhatsApp-Eingang (handleInbound)
  const v = { id: 'v1', messages: [] };
  replies.length = 0; alerts.length = 0;
  await WAA.handleInbound({ req: { headers: { host: 'x' } }, memberId: '1001', msg: { from: '+4915100000000', text: 'Ich möchte kündigen', id: 'm1' }, vorgang: v });
  ok('11. Eingang „kündigen": Lena antwortet mit Link, kein Team-Alarm', replies.length === 1 && /alt=x{48}/.test(replies[0].text) && replies[0].opt.author === 'Lena' && alerts.length === 0, JSON.stringify({ replies: replies.length, alerts: alerts }));

  replies.length = 0; alerts.length = 0;
  await WAA.handleInbound({ req: { headers: { host: 'x' } }, memberId: '1001', msg: { from: '+4915100000000', text: 'Ich habe eine Beschwerde und will kündigen', id: 'm2' }, vorgang: v });
  ok('12. Eingang Beschwerde: Übergabe ans Team, kein Link', alerts.length > 0 && replies.length === 1 && !/alt=/.test(replies[0].text), JSON.stringify({ replies: replies.map((x) => x.text), alerts: alerts }));

  linkFail = true; replies.length = 0; alerts.length = 0;
  await WAA.handleInbound({ req: { headers: { host: 'x' } }, memberId: '1001', msg: { from: '+4915100000000', text: 'Ich will meine IBAN ändern', id: 'm3' }, vorgang: v });
  ok('13. Link nicht möglich: wie bisher ans Team', alerts.length > 0 && replies.length === 1 && !/alt=/.test(replies[0].text), JSON.stringify({ replies: replies.map((x) => x.text), alerts: alerts }));
  linkFail = false;

  process.env.WA_SELFSERVICE = '0'; replies.length = 0; alerts.length = 0;
  await WAA.handleInbound({ req: { headers: { host: 'x' } }, memberId: '1001', msg: { from: '+4915100000000', text: 'Ich möchte kündigen', id: 'm4' }, vorgang: v });
  ok('14. Schalter WA_SELFSERVICE=0: alter Weg (Team)', alerts.length > 0 && !/alt=/.test((replies[0] || {}).text || ''));
  delete process.env.WA_SELFSERVICE;

  // 4) Auskunfts-Werkzeuge (nur lesen)
  const names = WAG.ACTION_TOOLS.map((t) => t.name);
  ok('15. Auskunfts-Werkzeuge angeboten', WAG.INFO_TOOLS.every((n) => names.indexOf(n) >= 0));
  const ci = await WAG.execInfoTool('1001', 'contract_info', {});
  ok('16. contract_info: Tarif, Frist, nächstmögliche Kündigung', ci.ok && ci.vertrag.tarif === 'Flex 12' && ci.vertrag.kuendigungsfrist === '4 Wochen' && ci.vertrag.naechstmoeglicheKuendigung === '31.01.2027', JSON.stringify(ci));
  ok('17. contract_info: keine Bank-/Kontodaten im Ergebnis', !/iban|bank|konto|balance/i.test(JSON.stringify(ci)));
  const vs = await WAG.execInfoTool('1001', 'visits_summary', {});
  ok('18. visits_summary: Trainingstage gezählt', vs.ok && vs.trainingstageLetzte30Tage === 2 && /^\d\d\.\d\d\.\d{4}$/.test(vs.letzterBesuch), JSON.stringify(vs));
  const st = WAG.visitStats([{ in: '2026-12-01T08:00:00Z' }, { in: '2026-12-01T17:00:00Z' }, { in: '2026-11-20T08:00:00Z' }], new Date('2026-12-16T12:00:00Z'));
  ok('19. visitStats: 1 Tag je Kalendertag, Monat getrennt', st.trainingstageDiesenMonat === 1 && st.trainingstageLetzte30Tage === 2 && st.letzterBesuch === '01.12.2026', JSON.stringify(st));
  const sh = await WAG.execInfoTool('1001', 'studio_hours', {});
  ok('20. studio_hours: lesbare Zeiten', sh.ok && sh.oeffnungszeiten[0] === 'Mo 06:00–22:00', JSON.stringify(sh));
  const ut = await WAG.execInfoTool('1001', 'utilization_now', {});
  ok('21. utilization_now: Ampel', ut.ok && ut.level === 'green', JSON.stringify(ut));
  const sl = await WAG.execInfoTool('1001', 'studio_links', { topic: 'rezepte' });
  ok('22. studio_links: nur feste offizielle Adressen', sl.ok && sl.link === 'https://angebot.fit-inn-trier.de/rezepte' && (await WAG.execInfoTool('1001', 'studio_links', { topic: 'https://evil.example' })).ok === false);
  const ssl = await WAG.execInfoTool('1001', 'self_service_link', { action: 'pause' });
  ok('23. self_service_link: fertiger Text mit Link', ssl.ok && /Ruhezeit/.test(ssl.antwortText) && /alt=x{48}/.test(ssl.antwortText), JSON.stringify(ssl));
  ok('24. Werkzeuge ohne Personen-Parameter (Person = erkannte Nummer)', WAG.ACTION_TOOLS.filter((t) => WAG.INFO_TOOLS.indexOf(t.name) >= 0).every((t) => !('memberId' in (t.input_schema.properties || {})) && !('customerId' in (t.input_schema.properties || {}))));

  console.log(pass ? 'WA-SELFSERVICE PASS' : 'WA-SELFSERVICE FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.log('FAIL crash ' + (e && e.stack)); process.exit(1); });
