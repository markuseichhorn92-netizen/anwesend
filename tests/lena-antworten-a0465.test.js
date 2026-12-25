'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0465 (Markus 18.12.2026, Antworten auf die offenen Fragen aus A-0464) – alles mit Stubs, kein Netz, kein Versand:
//  1) Stoffwechsel: Analyse 99 €, Coaching 199 € (Fakten, Wissen, Hilfe-Artikel, einmalige Artikel-Korrektur)
//  2) Mehrere Konten unter einer Nummer: Mitgliedsnummer statt/zusätzlich zum Geburtsdatum
//  3) Fragebogen-Erinnerung: „Später“ auf der Erinnerungs-Vorlage behält den Fortschritt, „Weitermachen“ macht weiter
//  4) Website-Chat: Anmeldecode per E-Mail, wenn er per WhatsApp nicht ankommt
//  6) Kündigungslink aus dem Chat → direkt „Kündigung bestätigen“, ohne Halte-Schritte
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const PEOPLE = {
  // Familie an einer Nummer
  4712: { id: 4712, firstName: 'Mia', lastName: 'Muster', customerNumber: '100712', dateOfBirth: '2008-02-03', phoneMobile: '+4915100000002' },
  4713: { id: 4713, firstName: 'Ben', lastName: 'Muster', customerNumber: '100713', dateOfBirth: '1988-11-11', phoneMobile: '+4915100000002' },
  // Zwei Konten derselben Person mit gleichem Geburtsdatum (beide aktiv, z. B. Altvertrag + neuer Vertrag)
  4721: { id: 4721, firstName: 'Ali', lastName: 'Demir', customerNumber: '0012345', status: 'MEMBER', dateOfBirth: '1979-07-07', phoneMobile: '+4915100000005' },
  4722: { id: 4722, firstName: 'Ali', lastName: 'Demir', customerNumber: '0012399', status: 'MEMBER', dateOfBirth: '1979-07-07', phoneMobile: '+4915100000005' },
};
const BYPHONE = { '4915100000002': [4712, 4713], '4915100000005': [4721, 4722] };
const ACTIVE = { 4712: true, 4713: true, 4721: true, 4722: true };
inject('lib/members.js', {
  findAllByPhone: async (p) => (BYPHONE[String(p).replace(/\D/g, '')] || []).map((id) => PEOPLE[id]),
  getMember: async (id) => PEOPLE[id] || null,
  getContract: async (id) => ({ active: !!ACTIVE[id] }),
  rateLimit: async () => true,
});
inject('lib/leadflow.js', { resolveKnownLead: async () => null });
const replies = [], logs = [], alerts = [];
inject('lib/waAssistant.js', {
  ownerReply: async (m, v, text) => { replies.push(String(text)); return { ok: true }; },
  waLog: () => {}, teamAlert: async (m) => { alerts.push(m); },
});
inject('lib/inbox.js', { reply: async (m, v, text) => { logs.push(String(text)); return {}; }, resolve: async () => ({}) });

const WAI = require(path.join(ROOT, 'lib/waIdentity.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

  // ── 1) Preise ──
  const ul = read('lib/ueberLena.js');
  ok('1a. Studio-Fakten (Über-Lena): Analyse 99 €, Coaching 199 €', /Stoffwechselanalyse \(uvida-Atemgasanalyse\) 99 €, Stoffwechsel-Coaching 199 €/.test(ul));
  for (const f of ['lib/help.js', 'lib/helpSeed.js', 'mitglieder.html']) {
    const s = read(f);
    ok('1b. ' + f + ': keine alten Pakete/Preise mehr', !/Complete\+|Basic Paket|19 € \(für Mitglieder\)|29 € \(für Mitglieder\)/.test(s));
    ok('1c. ' + f + ': neue Preise im uvida-Artikel', /1\. Stoffwechselanalyse – 99 €/.test(s) && /2\. Stoffwechsel-Coaching – 199 €/.test(s));
  }
  const W = JSON.parse(read('lib/data/lena-wissen.json'));
  const wp = W.find((x) => x.id === 'stoffwechsel-preise');
  ok('1d. Lena-Wissen: Preis-Satz mit Quelle Markus', wp && /99 €/.test(wp.text) && /199 €/.test(wp.text) && /Markus/.test(wp.quelle));
  ok('1e. Lena-Wissen: Kündigung sofort + Mitgliedsnummer erlaubt', W.some((x) => x.id === 'kuendigung-direkt') && /Mitgliedsnummer/.test(W.find((x) => x.id === 'mehrere-konten').text));
  const AM = require(path.join(ROOT, 'lib/articleMigrations.js'));
  ok('1f. einmalige Artikel-Korrektur uvida1812 ist eingetragen', AM.MIGRATIONS.some((m) => m.key === 'uvida1812'));
  const altBody = 'Unsere Pakete & Preise\n\n1. Basic Paket – Ideal für einen schnellen Check-up deiner Werte. Sämtliche Stoffwechselanalysewerte, ausführliche Ergebnisbesprechung. Preis: 19 € (für Mitglieder) | 49 € (für Nicht-Mitglieder)\n\n2. Complete+ Paket – Das Rundum-sorglos-Paket. Preis: 29 € (für Mitglieder) | 99 € (für Nicht-Mitglieder)\n\nWichtig vor dem Termin: nüchtern.';
  const saved = [];
  await AM.uvida1812({ save: async (a) => { saved.push(a); } }, [{ id: 'a7', body: altBody }, { id: 'a8', body: 'Öffnungszeiten …' }]);
  ok('1g. Korrektur ändert nur den uvida-Artikel, Rest bleibt', saved.length === 1 && saved[0].id === 'a7' && /99 €: sämtliche/.test(saved[0].body) && /Wichtig vor dem Termin/.test(saved[0].body) && !/19 €/.test(saved[0].body));

  // ── 2) Mitgliedsnummer ──
  ok('2a. Nummer erkennen (mit Wort/führenden Nullen), Datum ist keine Nummer, „34“ auch nicht',
    WAI.parseNr('Mitgliedsnummer 0100713') === '100713' && WAI.parseNr('24.05.1990') === null && WAI.parseNr('ich bin 34') === null && WAI.parseNr('100712') === '100712');
  ok('2b. Vergleich tolerant („Nr4711“ ↔ „4711“, „0012345“ ↔ „12345“), anderes bleibt anders',
    WAI.nrGleich('4711', 'NR4711') && WAI.nrGleich('0012345', '12345') && !WAI.nrGleich('100712', '100713'));
  ok('2c. Frage nennt beide Wege', /Geburtsdatum/.test(WAI.TXT.askShared) && /Mitgliedsnummer/.test(WAI.TXT.askShared) && /Mitgliedsnummer/.test(WAI.TXT.again));

  let who = await WAI.resolve({ from: '4915100000002' });
  ok('2d. Familien-Nummer → nachfragen', who.via === 'choose' && who.pick.candidates.length === 2);
  const turn = (from, text, w, vid) => WAI.pickTurn({ msg: { from: from, text: text }, memberId: w.memberId, vorgang: { id: vid }, pick: w.pick });
  replies.length = 0;
  await turn('4915100000002', 'Wann endet mein Vertrag?', who, 'p1');
  let pr = await turn('4915100000002', 'Meine Mitgliedsnummer ist 100713', who, 'p1');
  ok('2e. nur Mitgliedsnummer → richtiges Konto (Ben), Frage wird nachgeholt', pr.picked === '4713' && pr.replay === 'Wann endet mein Vertrag?' && /Ben/.test(replies[replies.length - 1]), JSON.stringify(pr));
  ok('2f. Posteingang: nur „Mitgliedsnummer angegeben“, nie die Nummer selbst', logs.includes('(Mitgliedsnummer angegeben)') && !logs.some((l) => /100713/.test(l)));
  await KV.del('wa:pick:4915100000002');

  who = await WAI.resolve({ from: '4915100000005' });
  replies.length = 0;
  await turn('4915100000005', 'Hallo', who, 'p2');
  pr = await turn('4915100000005', '07.07.1979', who, 'p2');
  ok('2g. Geburtsdatum passt zu zwei Konten → Lena fragt nach der Mitgliedsnummer (kein Fehlversuch)', pr.done && replies[replies.length - 1] === WAI.TXT.mehrdeutig && !(await KV.get('wa:pickfail2:4915100000005')));
  pr = await turn('4915100000005', '12399', who, 'p2');
  ok('2h. dann Mitgliedsnummer → eindeutig', pr.picked === '4722', JSON.stringify(pr));
  await KV.del('wa:pick:4915100000005');
  who = await WAI.resolve({ from: '4915100000005' });
  await turn('4915100000005', 'Hallo', who, 'p3');
  pr = await turn('4915100000005', '07.07.1979 und 0012345', who, 'p3');
  ok('2i. Geburtsdatum + Mitgliedsnummer in einer Nachricht → beide müssen passen', pr.picked === '4721', JSON.stringify(pr));
  await KV.del('wa:pick:4915100000005');
  who = await WAI.resolve({ from: '4915100000005' });
  replies.length = 0;
  await turn('4915100000005', 'Hallo', who, 'p4');
  pr = await turn('4915100000005', '01.01.1980 12345', who, 'p4');
  ok('2j. Mitgliedsnummer richtig, Geburtsdatum falsch → kein Treffer', !pr.picked && replies[replies.length - 1] === WAI.TXT.nomatch);

  // ── 3) Fragebogen: Erinnerungs-Knöpfe ──
  process.env.WA_KENNENLERNEN = '1';
  const K = require(path.join(ROOT, 'lib/waKennenlernen.js'));
  await KV.set('wa:kl:900', { step: 'essen', health: false, paused: false, started: 1, skip: [] });
  let r = await K.turn({ memberId: '900', text: 'Später', payload: 'fi_kl_erinnerung_v1_2' });
  let st = await KV.getJSON('wa:kl:900');
  ok('3a. „Später“ auf der Erinnerung: Fortschritt bleibt (Schritt essen), nur pausiert', r.handled && st.step === 'essen' && st.paused === true, JSON.stringify(st));
  r = await K.turn({ memberId: '900', text: 'Weitermachen', payload: 'fi_kl_erinnerung_v1_1' });
  st = await KV.getJSON('wa:kl:900');
  ok('3b. „Weitermachen“: genau dort weiter (Frage zur Ernährung)', r.handled && /Wie isst du meistens/.test(r.reply.body) && st.paused === false, JSON.stringify(r));
  r = await K.turn({ memberId: '900', text: 'Kein Interesse', payload: 'fi_kl_erinnerung_v1_3' });
  st = await KV.getJSON('wa:kl:900');
  ok('3c. „Kein Interesse“: beendet, nie wieder erinnern', st.declined === true && st.done === true);
  r = await K.turn({ memberId: '901', text: 'Später', payload: 'fi_kl_hallo_v1_2' });
  st = await KV.getJSON('wa:kl:901');
  ok('3d. Begrüßung ohne Stand: „Später“ wie bisher (Einwilligungs-Schritt, pausiert)', st.step === 'consent' && st.paused === true);

  // ── 4) Website-Chat: Code per E-Mail ──
  const Auth = require(path.join(ROOT, 'lib/chatAuth.js'));
  const crypto = require('crypto');
  const mails = [], was = [];
  const P2 = [
    { id: '3001', firstName: 'Ola', dateOfBirth: '1991-01-01', phonePrivate: '0151 3333333', email: 'ola@example.invalid' },
    { id: '3002', firstName: 'Kai', dateOfBirth: '1980-01-01', phonePrivate: '0151 4444444' },
    { id: '3003', firstName: 'Ute', dateOfBirth: '1970-01-01', phonePrivate: '0151 4444444', email: 'ute@example.invalid' },
    { id: '3004', firstName: 'Lars', dateOfBirth: '1975-01-01', phonePrivate: '0151 5555555', email: 'lars@example.invalid' },
    { id: '3005', firstName: 'Lea', dateOfBirth: '1977-01-01', phonePrivate: '0151 5555555', email: 'lea@example.invalid' },
  ];
  const dig = (s) => { let d = String(s).replace(/\D/g, ''); if (d[0] === '0') d = '49' + d.slice(1); return d; };
  const base = {
    KV: KV, now: Date.parse('2026-12-18T12:00:00Z'),
    M: { hasStore: true, isoDate: (x) => String(x || '').slice(0, 10), findAllByPhone: async (p) => P2.filter((c) => dig(c.phonePrivate) === dig(p)), findAllByEmailDob: async () => [], findByNumberDob: async () => null, getMember: async (id) => P2.find((c) => c.id === String(id)) || null },
    WA: { hasWaLogin: true, sendLoginTemplate: async (to, code) => { was.push({ to: to, code: code }); return { ok: true }; } },
    Mail: { hasMail: true, sendMailRaw: async (m) => { mails.push({ to: m.to, code: (/(\d{6})/.exec(m.subject) || [])[1] }); return { ok: true }; } },
  };
  const o = (x) => Object.assign({}, base, x);
  // ein Mitglied, WhatsApp kommt nicht an
  const s1 = await Auth.startLogin(o({ phone: '0151 3333333', clientKey: 'c1' }));
  const waCode = was[was.length - 1].code;
  const m1 = await Auth.mailCode(o({ challenge: s1.challenge, clientKey: 'c1' }));
  ok('4a. „Code per E-Mail“: gleiche Challenge, Weg E-Mail, Text verrät nichts', m1.ok && m1.step === 'code' && m1.kanal === 'email' && m1.challenge === s1.challenge && m1.text === Auth.MAIL_TEXT && !/Ola|ola@/.test(JSON.stringify(m1)));
  ok('4b. Mail geht an die HINTERLEGTE Adresse, neuer Code', mails.length === 1 && mails[0].to === 'ola@example.invalid' && /^\d{6}$/.test(mails[0].code));
  const alt = await Auth.verifyCode(o({ challenge: s1.challenge, code: waCode === mails[0].code ? '000000' : waCode, clientKey: 'c1' }));
  ok('4c. alter WhatsApp-Code gilt nicht mehr', !alt.ok);
  const v1 = await Auth.verifyCode(o({ challenge: s1.challenge, code: mails[0].code, clientKey: 'c1' }));
  ok('4d. Code aus der Mail meldet an (Ola)', v1.ok && v1.token && v1.firstName === 'Ola', JSON.stringify(v1));
  const ss = await Auth.getSession(o({ token: v1.token }));
  ok('4e. Sitzung gilt als E-Mail-Anmeldung (Erneuern dann per E-Mail, nicht an die Nummer ohne WhatsApp)', ss.ok && ss.kanal === 'email');
  // nur einmal je Challenge
  const s2 = await Auth.startLogin(o({ phone: '0151 3333333', clientKey: 'c2' }));
  await Auth.mailCode(o({ challenge: s2.challenge, clientKey: 'c2' }));
  const n = mails.length;
  const m2b = await Auth.mailCode(o({ challenge: s2.challenge, clientKey: 'c2' }));
  ok('4f. zweites „per E-Mail“ auf dieselbe Challenge: gleiche Antwort, keine zweite Mail', m2b.ok && m2b.text === Auth.MAIL_TEXT && mails.length === n);
  // unbekannte Nummer: gleiche Antwort, keine Mail
  const s3 = await Auth.startLogin(o({ phone: '0151 9999999', clientKey: 'c3' }));
  const m3 = await Auth.mailCode(o({ challenge: s3.challenge, clientKey: 'c3' }));
  ok('4g. unbekannte Nummer: gleiche Antwort, keine Mail (nichts verraten)', m3.ok && m3.text === Auth.MAIL_TEXT && mails.length === n);
  // Familie: nur ein Mitglied mit E-Mail → nur dieses Konto
  const s4 = await Auth.startLogin(o({ phone: '0151 4444444', clientKey: 'c4' }));
  await Auth.mailCode(o({ challenge: s4.challenge, clientKey: 'c4' }));
  ok('4h. Familien-Nummer, nur Ute hat E-Mail → Mail an Ute', mails.length === n + 1 && mails[mails.length - 1].to === 'ute@example.invalid');
  const v4 = await Auth.verifyCode(o({ challenge: s4.challenge, code: mails[mails.length - 1].code, clientKey: 'c4' }));
  ok('4i. … und der Code meldet direkt Ute an (keine Auswahl anderer Konten)', v4.ok && v4.token && v4.firstName === 'Ute', JSON.stringify(v4));
  // Familie: zwei Adressen → still nichts
  const s5 = await Auth.startLogin(o({ phone: '0151 5555555', clientKey: 'c5' }));
  const m5 = await Auth.mailCode(o({ challenge: s5.challenge, clientKey: 'c5' }));
  ok('4j. zwei Konten mit je eigener E-Mail → keine Mail (nicht raten), gleiche Antwort mit anderem Weg', m5.ok && mails.length === n + 1 && /Andere Möglichkeit/.test(m5.text));
  ok('4k. ungültige/abgelaufene Challenge → Fehlertext', !(await Auth.mailCode(o({ challenge: crypto.randomBytes(32).toString('base64url'), clientKey: 'c6' }))).ok);
  ok('4l. API kennt die Aktion „mailen“', /case 'mailen': return out\(200, await Auth\.mailCode/.test(read('api/chat-auth.js')));

  // ── 6) Kündigungslink ohne Halteangebot ──
  const html = read('mitglieder.html');
  ok('6a. Link-Aufgabe „cancel“ startet direkt bei Schritt 5 (Kündigung bestätigen)', /else if\(sc==='cancel'\)\{ rcEnsure\(\); if\(!\(DATA\.contract&&DATA\.contract\.cancelled\)\) ACT\.startCancelDirekt\(\); \}/.test(html)
    && /startCancelDirekt:function\(\)\{ loadCancelReasons\(\); setS\(\{cancelStep:5,/.test(html));
  ok('6b. „Kündigung starten“ nach Abbruch im Link: ebenfalls direkt', /taskStartCancel:function\(\)\{ ACT\.startCancelDirekt\(\); \}/.test(html));
  ok('6c. normaler Vertrags-Bereich behält seinen Ablauf (startCancel mit Schritt 1 bleibt)', /startCancel:function\(\)\{ loadCancelReasons\(\); setS\(\{cancelStep:1,/.test(html));
  const SS = require(path.join(ROOT, 'lib/waSelfService.js'));
  ok('6d. WhatsApp: „Schick mir den Link zur Kündigung“ → sofort Kündigungs-Link (kein Nachfragen)', SS.detect('Schickt mir mal bitte den Link zu, zur Kündigung') === 'cancel' && SS.detect('ich will kündigen') === 'cancel');
  ok('6e. Antworttext ohne Rabatt-/Pausen-Angebot', !/rabatt|pause|pausier|statt zu k/i.test(SS.INTRO.cancel));

  console.log(pass ? 'LENA-ANTWORTEN A-0465 PASS' : 'LENA-ANTWORTEN A-0465 FAIL');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
