'use strict';
process.env.WA_PLAN_WARTESCHLANGE = '0';
process.env.WA_PLAN_PRO_TAG = '1';   // A-0457: Standard ist jetzt 3 je Tag (tests/wa-plan-zuverlaessig-a0457), hier die alte Grenze 1 über den Schalter   // A-0457: dieser Test prüft den Ablauf OHNE Warteschlange (neuer Ablauf: tests/wa-plan-zuverlaessig-a0457)
// A-0339: WhatsApp-Lena – Trainingspläne schicken (Stufe 1), zuweisen (Stufe 2), mit Trainer-Freigabe
// erstellen (Stufe 3). Regeln: Anfänger nie Artis/Kurzhantel, jeder Ziel-Plan mit Cardio außer „nur Kraft",
// Beschwerden → kein Automatik-Plan (und nichts gespeichert), Zuweisung nur bestätigt + 1×/Tag.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.MW_ASSIGN_URL; delete process.env.MW_ASSIGN_TOKEN; delete process.env.WA_PLAENE; delete process.env.WA_PLAN_ASSIGN; delete process.env.WA_PLAN_CUSTOM;
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
let rateOk = true; const rateKeys = [];
const MEMBER = { id: 1001, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', {
  rateLimit: async (k) => { rateKeys.push(k); return rateOk; }, createSession: async () => 't', destroySession: async () => {}, getMember: async () => MEMBER,
  readBody: async (req) => req.body || {},
});
const notes = [], alerts = [], studio = [], replies = [], bumps = [];
inject('lib/inbox.js', {
  addNote: async (m, id, n) => { notes.push({ m, id, text: n.text }); return {}; },
  alertTeam: async (m, id) => { alerts.push(id); return {}; },
});
inject('lib/studioReply.js', {
  notifyStudio: async (o) => { studio.push(o); return { ok: true }; },
  applyOwnerReply: async (m, id, text, opt) => { replies.push({ m, id, text, opt }); return { ok: true, channel: 'whatsapp' }; },
});
inject('lib/opsStat.js', { bump: async (k) => { bumps.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
let SESS = null;
inject('lib/teamAuth.js', { requireTeam: async () => SESS });
inject('lib/capabilities.js', { requireCap: () => true });

const R = require('../lib/planRegeln');
const TP = require('../lib/waTrainingsplan');
const WAG = require('../lib/waAgent');
const API = require('../api/team/trainingsplan');

function call(method, url, body) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s || '{}') }); } };
    API({ method, url, headers: {}, body }, res);
  });
}

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
  const K = TP.KAT;

  // ── Katalog ──
  ok('1. 54 fertige Pläne: 6 Ziele × 3 Niveaus × 30/45/60, je genau einer', K.basis.length === 54 && ['muskelaufbau', 'abnehmen', 'fit', 'ruecken', 'kraft', 'cardio'].every((z) => ['a', 'f', 'p'].every((n) => [30, 45, 60].every((m) => K.basis.filter((p) => p.ziel === z && p.niveau === n && p.min === m).length === 1))));
  const codes = R.alleCodes();
  ok('2. Jeder Regel-Code hat ein angelegtes MyWellness-Programm (284)', codes.length === 284 && codes.every((c) => K.individuell.some((x) => x.code === c)), codes.length);
  const progs = new Set(K.basis.map((p) => p.prog).concat(K.individuell.map((p) => p.prog)));
  ok('3. Für jedes Programm liegt ein QR-Bild bereit', Array.from(progs).every((p) => fs.existsSync(path.join(ROOT, 'assets/plan-qr', p + '.png'))), progs.size);
  ok('3a. QR-Adresse nur für echte Programm-IDs', TP.qrUrl('../../etc/passwd') === null && /\/assets\/plan-qr\/[0-9a-f-]{36}\.png$/.test(TP.qrUrl(K.basis[0].prog)));

  // ── Regeln ──
  let anfOk = true, cardioOk = true, kraftOk = true;
  codes.forEach((c) => {
    const p = TP.planPreview(c); const r = R.lesen(c); const b = R.planBauen(r.a);
    if (!p) { anfOk = false; return; }
    if (r.a.niveau === 'a' && b.einheiten.some((e) => e.uebungen.some((x) => ['Biostrength', 'Körpergewicht'].indexOf(R.UEBUNGEN[x.key].art) < 0))) anfOk = false;
    if (r.a.art === 'mix' && b.einheiten.some((e) => !(e.cardioMin > 0))) cardioOk = false;
    if (r.a.art === 'kraft' && b.einheiten.some((e) => e.cardioMin > 0)) kraftOk = false;
  });
  ok('4. Anfänger: nur Biostrength + Eigengewicht (nie Artis/Kurzhantel), alle 284 plausibel', anfOk);
  ok('5. Jeder Ziel-Plan „Kraft + Cardio" enthält Cardio', cardioOk);
  ok('5a. „Nur Kraft" ohne Cardio', kraftOk);

  // ── Stufe 1 ──
  const s1 = TP.planSend({ ziel: 'fit', niveau: 'a', minuten: 30 });
  ok('6. Stufe 1: passender fertiger Plan, ohne Direkt-Weg Trainer-Hinweis statt QR (A-0436)', s1.ok && /Fit & gesund · Anfänger · 30 Min/.test(s1.antwortText) && !/plan-qr|QR|Scanner/.test(s1.antwortText) && /Trainer hinterlegt/.test(s1.antwortText), s1.antwortText);
  ok('6a. Stufe 1: kein nackter Plan-Link (Antippen lädt den Plan nicht)', !/s\.technogym\.com/.test(s1.antwortText));
  ok('6b. Stufe 1: 40 Min → 45-Min-Plan', /45 Min/.test(TP.planSend({ ziel: 'abnehmen', niveau: 'f', minuten: 40 }).antwortText));
  ok('6c. Stufe 1: unvollständige Angaben → Rückfrage', TP.planSend({ ziel: 'fit' }).ok === false);

  // ── Stufe 2 ──
  const prog = K.basis[0].prog;
  ok('7. Stufe 2: nicht bestätigte Nummer → keine Zuweisung', (await TP.planAssign({ memberId: 1001, prog, verified: false })).error === 'not_verified');
  ok('7a. Stufe 2: ohne Dienst → not_configured (Trainer hinterlegt den Plan)', (await TP.planAssign({ memberId: 1001, prog, verified: true })).error === 'not_configured');
  ok('7b. Stufe 2: unbekannte Plan-ID wird abgewiesen', (await TP.planAssign({ memberId: 1001, prog: 'x', verified: true })).error === 'unknown_plan');
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  const calls = [];
  global.fetch = async (u, o) => { calls.push({ u: String(u), body: JSON.parse(o.body), auth: o.headers.Authorization }); return { status: 200, json: async () => ({ ok: true }) }; };
  const a1 = await TP.planAssign({ memberId: 1001, prog, verified: true });
  ok('8. Stufe 2: Dienst bekommt nur Zuordnung + Programm (keine Gesundheitsdaten)', a1.ok && calls.length === 1 && Object.keys(calls[0].body).sort().join(',') === 'geburt,ml,nachname,prog,vorname' && calls[0].body.prog === prog, JSON.stringify(calls[0] && calls[0].body));
  ok('8a. Stufe 2: Begrenzung je Mitglied und Tag (1)', TP.ASSIGN_PER_DAY === 1 && rateKeys.indexOf('wa-planassign:1001') >= 0);
  rateOk = false;
  ok('8b. Stufe 2: zweite Zuweisung am Tag → rate_limited', (await TP.planAssign({ memberId: 1001, prog, verified: true })).error === 'rate_limited' && calls.length === 1);
  rateOk = true;
  global.fetch = async () => ({ status: 200, json: async () => ({ ok: false, error: 'needs_weight' }) });
  const a2 = await TP.planAssign({ memberId: 1001, prog, verified: true });
  ok('8c. Stufe 2: fehlen Angaben im Technogym-Konto → Trainer-Hinweis, kein QR als Lösung', a2.error === 'needs_weight' && /Trainer hinterlegt/.test(TP.assignReply(a2, prog, K.basis[0].name)) && !/plan-qr|Scanner/.test(TP.assignReply(a2, prog, K.basis[0].name)));
  ok('8d. Stufe 2: aktiver Plan wird nicht ersetzt', /ersetze ich nicht/.test(TP.assignReply({ ok: false, error: 'has_plan' }, prog, 'x')));
  ok('8e. Protokoll nur Zähler', bumps.every((b) => /^wa_plan_[a-z_]+$/.test(b)));

  // ── Stufe 3 ──
  notes.length = 0; alerts.length = 0; studio.length = 0;
  const keysVorher = MR.keys().length;
  const h = await TP.planPropose({ memberId: 1001, vorgangId: 'V1', input: { ziel: 'ruecken', niveau: 'a', minuten: 45, beschwerden: true } });
  ok('9. Stufe 3: Beschwerden → kein Automatik-Plan, Übergabe an Trainer', h.ok && h.uebergabe && /Trainer/.test(h.antwortText) && alerts.indexOf('V1') >= 0);
  // A-0464: nur der inhaltslose Wiederholungs-Merker (tph:, 2 h) darf dazukommen – kein Vorschlag, keine Beschwerde-Inhalte
  ok('9a. Stufe 3: bei Beschwerden wird kein Vorschlag gespeichert', MR.keys().filter((k) => /^tpv:/.test(k)).length === 0 && MR.keys().filter((k) => !/^tph:/.test(k)).length === keysVorher);
  const h2 = await TP.planPropose({ memberId: 1001, vorgangId: 'V1', input: { ziel: 'ruecken', niveau: 'a', minuten: 45, beschwerden: true } });
  ok('9b. Stufe 3 (A-0464): zweite Übergabe binnen 2 h nur kurz, nicht derselbe Text', h2.ok && h2.uebergabe && h2.wiederholt === true && /Wie eben gesagt/.test(h2.antwortText) && !/Danke, dass du das sagst/.test(h2.antwortText));
  const pr = await TP.planPropose({ memberId: 1001, vorgangId: 'V1', verified: true, input: { ziel: 'fit', niveau: 'a', tage: 2, minuten: 30, fokus: 'rund', beschwerden: false } });
  const rec = MR.json('tpv:' + pr.vorschlag);
  ok('10. Stufe 3: Vorschlag gespeichert, Status offen, Code aus den Regeln', pr.ok && rec && rec.status === 'offen' && rec.code === 'fit.a.30.mix.rund', JSON.stringify(rec));
  ok('10a. Stufe 3: Trainer bekommt Notiz mit Übungen + Freigabe-Link (Posteingang + Mail)', notes.some((n) => /Beinpresse/.test(n.text) && /team-plan\.html\?id=/.test(n.text)) && studio.length === 1);
  ok('10b. Stufe 3: Mitglied bekommt noch KEINEN Plan (erst nach Freigabe)', replies.length === 0 && !/plan-qr/.test(pr.antwortText));
  ok('10c. Stufe 3: Ziel „Reine Kraft" → nur Kraft ohne Cardio', MR.json('tpv:' + (await TP.planPropose({ memberId: 1001, input: { ziel: 'kraft', niveau: 'f', tage: 2, minuten: 45, beschwerden: false } })).vorschlag).code.indexOf('.kraft.') > 0);
  ok('10d. Stufe 3: ohne Angabe immer mit Cardio', MR.json('tpv:' + (await TP.planPropose({ memberId: 1001, input: { ziel: 'abnehmen', niveau: 'p', minuten: 60, beschwerden: false } })).vorschlag).code.indexOf('.mix.') > 0);
  ok('10e. Stufe 3: Muskelaufbau Fortgeschritten 4 Tage → 2er-Split', /^muskelaufbau\.f\.4\.(45|60)\./.test(MR.json('tpv:' + (await TP.planPropose({ memberId: 1001, input: { ziel: 'muskelaufbau', niveau: 'f', tage: 4, minuten: 60, art: 'kraft', fokus: 'ober', beschwerden: false } })).vorschlag).code));

  // ── Trainer-Freigabe (API) ──
  SESS = null;
  ok('11. Freigabe-API nur mit Team-Anmeldung', (await call('GET', '/api/team/trainingsplan?id=' + pr.vorschlag)).status === 401);
  SESS = { user: 'Harald', role: 'trainer' };
  const g = await call('GET', '/api/team/trainingsplan?id=' + pr.vorschlag);
  ok('11a. Trainer sieht Vorschau mit Übungen', g.status === 200 && g.body.vorschlag.vorschau.einheiten[0].uebungen.length >= 3);
  ok('11b. Vorschau verrät keine Mitglieds-ID', JSON.stringify(g.body).indexOf('1001') < 0);
  global.fetch = async () => ({ status: 200, json: async () => ({ ok: true }) });
  const f = await call('POST', '/api/team/trainingsplan', { id: pr.vorschlag, entscheidung: 'frei', direkt: false });
  ok('12. Freigabe → Nachricht per WhatsApp an den Vorgang des Mitglieds (Trainer-Hinweis, kein QR – A-0436)', f.status === 200 && f.body.status === 'freigegeben' && replies.length === 1 && replies[0].id === 'V1' && !/plan-qr|QR/.test(replies[0].text) && /Trainer hinterlegt/.test(replies[0].text) && replies[0].opt.author === 'Harald', JSON.stringify(f.body));
  ok('12a. Zweite Entscheidung wird abgewiesen', (await call('POST', '/api/team/trainingsplan', { id: pr.vorschlag, entscheidung: 'ab' })).status === 409);
  const pr2 = await TP.planPropose({ memberId: 1001, vorgangId: 'V2', input: { ziel: 'fit', niveau: 'f', minuten: 45, beschwerden: false } });
  const ab = await call('POST', '/api/team/trainingsplan', { id: pr2.vorschlag, entscheidung: 'ab' });
  ok('12b. Ablehnen → nichts ans Mitglied, Notiz fürs Team', ab.body.status === 'abgelehnt' && replies.length === 1 && notes.some((n) => n.id === 'V2' && /abgelehnt/.test(n.text)));
  ok('12c. Unsinnige ID → 404', (await call('POST', '/api/team/trainingsplan', { id: '../x', entscheidung: 'frei' })).status === 404);

  // ── Lena-Werkzeuge ──
  delete process.env.MW_ASSIGN_URL; delete process.env.MW_ASSIGN_TOKEN;
  const names = (o) => WAG.activeTools(o).map((t) => t.name);
  ok('13. Ohne WA_PLAN_CUSTOM=1: nur plan_send (Stufe 3 aus)', names({}).indexOf('plan_send') >= 0 && names({}).indexOf('plan_custom') < 0 && /Trainingsplanung/.test(WAG.buildSys(false)));
  process.env.WA_PLAN_CUSTOM = '1';
  ok('13-. Mit WA_PLAN_CUSTOM=1: plan_custom da', names({}).indexOf('plan_custom') >= 0);
  ok('13a. plan_assign nur bei bestätigter Nummer UND laufendem Dienst', names({ verified: true }).indexOf('plan_assign') < 0);
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  ok('13b. A-0379: plan_assign wird dem Modell nie angeboten (Zuweisen nur über den Ja-Knopf)', names({ verified: true }).indexOf('plan_assign') < 0 && names({ verified: false }).indexOf('plan_assign') < 0);
  process.env.WA_PLAENE = '0';
  ok('13c. WA_PLAENE=0 schaltet alle Plan-Werkzeuge ab', names({ verified: true }).filter((n) => /^plan_/.test(n)).length === 0);
  delete process.env.WA_PLAENE;
  const sysNo = WAG.buildSys(false), sysYes = WAG.buildSys(true);
  ok('14. Ohne Gesundheits-Einwilligung fragt Lena nicht nach Beschwerden', /Frag NICHT nach Gesundheit/.test(sysNo) && !/Frag NICHT nach Gesundheit/.test(sysYes));
  ok('14a. Lena-Regel: Anfänger nur Biostrength + Eigengewicht, Trainer-Freigabe', /Biostrength/.test(sysNo) && /Freigabe an einen Trainer/.test(sysNo));
  const ex = await WAG.execInfoTool(1001, 'plan_send', { ziel: 'ruecken', niveau: 'f', minuten: 60 }, { verified: true });
  ok('15. Werkzeug plan_send liefert Vorschlag mit Ja-Knopf (bestätigt, Dienst an), kein QR-Knopf', ex.ok && ex.choice && /Rücken stärken · Fortgeschritten · 60 Min/.test(ex.choice.text) && ex.choice.buttons.options[0].title === 'Ja, in meine App' && !/QR/.test(ex.choice.text));
  global.fetch = async () => ({ status: 200, json: async () => ({ ok: true }) });
  const ex2 = await WAG.execInfoTool(1001, 'plan_assign', { ziel: 'ruecken', niveau: 'f', minuten: 60 }, { verified: true });
  ok('15a. Werkzeug plan_assign → „liegt jetzt in deiner Technogym-App"', ex2.ok && /Technogym-App/.test(ex2.antwortText));
  const ex3 = await WAG.execInfoTool(1001, 'plan_custom', { ziel: 'fit', niveau: 'a', minuten: 30, beschwerden: true }, { vorgangId: 'V3' });
  ok('15b. Werkzeug plan_custom mit Beschwerden → Übergabe', ex3.uebergabe === true);
  const pc = WAG.ACTION_TOOLS.find((t) => t.name === 'plan_custom');
  ok('16. plan_custom nimmt keine Beschwerde-Texte an (nur ja/nein im Schema)', pc && pc.input_schema.properties.beschwerden.type === 'boolean' && Object.keys(pc.input_schema.properties).every((k) => ['ziel', 'niveau', 'tage', 'minuten', 'art', 'fokus', 'beschwerden'].indexOf(k) >= 0));

  console.log(pass ? 'WA TRAININGSPLAN PASS' : 'WA TRAININGSPLAN FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
