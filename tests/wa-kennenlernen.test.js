'use strict';
// Kennenlern-Fragebogen auf WhatsApp (A-0413, lib/waKennenlernen.js): Schalter, Einwilligung,
// Schritte mit/ohne Gesundheit, Überspringen/Später/Weiter, freie Antworten, Profil zeigen/löschen,
// Knopf-Längen (Quick-Reply ≤ 20, Liste ≤ 24) – gegen einen In-Memory-KV-Mock.

const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const storePath = require.resolve(path.join(ROOT, 'lib/store.js'));
const KV = new Map();
function fakePipeline(cmds) {
  return Promise.resolve((cmds || []).map((c) => {
    const op = String(c[0]).toUpperCase();
    if (op === 'GET') return KV.has(c[1]) ? KV.get(c[1]) : null;
    if (op === 'SET') { KV.set(c[1], c[2]); return 'OK'; }
    if (op === 'DEL') { const had = KV.delete(c[1]); return had ? 1 : 0; }
    return null;
  }));
}
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: { hasStore: true, redisPipeline: fakePipeline } };

const K = require(path.join(ROOT, 'lib/waKennenlernen.js'));
const P = require(path.join(ROOT, 'lib/memberProfile.js'));
const Priv = require(path.join(ROOT, 'lib/privacy.js'));

async function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
  const say = (id, text, payload) => K.turn({ memberId: id, text: text, payload: payload });
  const st = (id) => JSON.parse(KV.get('wa:kl:' + id));

  // 0) Schalter aus: nichts passiert
  delete process.env.WA_KENNENLERNEN;
  ok('0 Schalter aus → nicht behandelt', (await say('1', 'Fragebogen')).handled === false && !KV.has('wa:kl:1'));
  process.env.WA_KENNENLERNEN = '1';

  // 1) Knopf-Längen und Nachweistext
  let lenOk = true;
  for (const s of K.STEPS) {
    for (const h of [true, false]) {
      const q = K.question(s, h); const max = q.options.length <= 3 ? 20 : 24;
      q.options.forEach((o) => { if (o.title.length > max) lenOk = false; });
      if (q.options.length > 10) lenOk = false;
    }
  }
  K.CONSENT_OPTS.forEach((o) => { if (o[0].length > 20) lenOk = false; });
  ok('1a alle Knopftexte passen (QR ≤ 20, Liste ≤ 24, ≤ 10 Einträge)', lenOk);
  ok('1b Einwilligungstext steht im Nachweis (privacy wa_kennenlernen)', /Gesundheitsangaben/.test(Priv.definition('wa_kennenlernen').text));
  ok('1c Onboarding-Fragen A-0385 1:1 enthalten',
    ['ziel', 'tage', 'erf', 'ern', 'angebot'].every((id) => K.STEPS.some((s) => s.id === id))
    && K.STEPS.find((s) => s.id === 'erf').opts.map((o) => o[0]).join('|') === 'Einsteiger|Etwas Erfahrung|Erfahren');

  // 2) Start → Einwilligung „Ja, alles" → 13 Fragen
  let r = await say('7', 'Los geht\'s');
  ok('2a Start zeigt Einwilligung mit 3 Knöpfen', r.handled && r.reply.options.length === 3 && /Gesundheitsangaben/.test(r.reply.body));
  r = await say('7', 'Ja, alles', 'kl:consent:0');
  ok('2b nach Ja: Frage 1/13 (Ziel, Liste mit Später)', r.handled && /^Frage 1\/13/.test(r.reply.body) && r.reply.options.some((o) => o.title === 'Später'));
  r = await say('7', 'Muskelaufbau');
  ok('2c Ziel per Text gespeichert, weiter zu Tage', /^Frage 2\/13/.test(r.reply.body) && (await P.get('7')).goal === 'Muskelaufbau');
  r = await say('7', '2');
  ok('2d Nummer „2" = 3 Tage', (await P.get('7')).freq === 3 && /^Frage 3\/13/.test(r.reply.body));
  r = await say('7', 'weiter');
  ok('2e „weiter" überspringt Trainingszeit ohne Speichern', (await P.get('7')).trainTime === '' && /^Frage 4\/13/.test(r.reply.body));
  r = await say('7', 'x', 'kl:erf:2');
  ok('2f Knopf-ID wird erkannt (erfahren)', (await P.get('7')).exp === 'erfahren');
  r = await say('7', 'Wann habt ihr Silvester offen?');
  ok('2g freie Frage mitten drin → nicht behandelt, Stand bleibt', r.handled === false && st('7').step === 'mag');
  r = await say('7', 'Boxen und Seilspringen');
  ok('2h freie Antwort bei Vorlieben gespeichert', (await P.get('7')).likes.indexOf('Boxen und Seilspringen') >= 0);
  r = await say('7', 'Später');
  ok('2i „Später" pausiert', r.handled && st('7').paused === true);
  r = await say('7', 'Was kostet ein Shake?');
  ok('2j pausiert: normale Fragen nicht abgefangen', r.handled === false);
  r = await say('7', 'weiter');
  ok('2k „weiter" setzt bei Abneigungen fort', r.handled && /gar nicht/.test(r.reply.body));
  await say('7', 'Nichts Besonderes'); await say('7', 'Vegetarisch'); await say('7', 'Ja, gern');
  r = await say('7', '7–9 Stunden');
  ok('2l Schlaf gespeichert (mit Einwilligung)', (await P.get('7')).lifestyle.sleep === 'gut' && (await P.get('7')).lifestyle.consent === true);
  await say('7', 'Mittel'); await say('7', 'Viel (Büro, Auto)');
  r = await say('7', 'Rücken');
  const p7 = await P.get('7');
  ok('2m Einschränkung grob gespeichert, Diät + Tipps', p7.health.consent && p7.health.items[0] === 'Rücken' && p7.diet === 'vegetarisch' && p7.ernTipps === true && p7.lifestyle.sitting === 'viel');
  r = await say('7', 'Lieber seltener');
  ok('2n Kontakt-Wunsch gespeichert, Angebot ohne Überspringen', (await P.get('7')).contactPref === 'selten' && r.reply.options.length === 3 && !r.reply.options.some((o) => o.title === 'Überspringen'));
  r = await say('7', 'Plan von Lena');
  ok('2o „Plan von Lena" → normaler Planweg, Dankeschön vorab', r.handled === false && /Trainingsplan/.test(r.question) && /danke/i.test(r.prefix) && st('7').done === true);
  const pt = P.toPromptText(await P.get('7'));
  ok('2p Lena-Kontext enthält Kontakt-Wunsch + Einschränkung', /selten anschreiben/.test(pt) && /Rücken/.test(pt));
  r = await say('7', 'Später');
  ok('2q nach Abschluss: „Später" nicht abgefangen', r.handled === false);

  // 3) Ohne Gesundheit: 9 Fragen, keine Lebensstil-Fragen
  await say('8', 'Fragebogen');
  r = await say('8', 'Ohne Gesundheit');
  ok('3a ohne Gesundheit: Frage 1/9', /^Frage 1\/9/.test(r.reply.body));
  for (const a of ['Abnehmen', '1–2 Tage', 'Abends', 'Einsteiger', 'Cardio', 'Volle Zeiten', 'Alles']) r = await say('8', a);
  r = await say('8', 'Nein, danke');
  ok('3b nach Ernährungstipps direkt Kontakt-Frage (Schlaf/Stress übersprungen)', /melden/.test(r.reply.body));
  const p8 = await P.get('8');
  ok('3c keine Gesundheitsangaben, Tipps=nein', !p8.health.consent && !p8.lifestyle.consent && p8.ernTipps === false);

  // 4) Profil zeigen / löschen
  r = await say('8', 'Profil zeigen');
  ok('4a Profil zeigen listet Ziel', r.handled && /Abnehmen/.test(r.reply.body) && /Profil löschen/.test(r.reply.body));
  r = await say('8', 'Profil löschen');
  ok('4b Profil löschen → leer + Fragebogen-Stand weg', r.handled && (await P.get('8')).goal === '' && !KV.has('wa:kl:8'));
  r = await say('8', 'Profil zeigen');
  ok('4c danach: nichts gespeichert', /noch nichts/.test(r.reply.body));

  // 5) Kein Interesse; ohne Stand werden normale Nachrichten nie abgefangen
  r = await say('9', 'Kein Interesse');
  ok('5a „Kein Interesse" → freundlich, gemerkt', r.handled && st('9').declined === true);
  ok('5b „Später" ohne Fragebogen-Stand nicht abgefangen', (await say('10', 'Später')).handled === false);
  ok('5c „weiter" ohne Stand nicht abgefangen', (await say('10', 'weiter')).handled === false);
  ok('5d „Nein, danke" ohne Stand nicht abgefangen (Betreuungs-Knopf)', (await say('10', 'Nein, danke')).handled === false);

  // 6) Knöpfe der Begrüßungs-Vorlage
  r = await say('11', 'Später', 'fi_kl_hallo_v1_2');
  ok('6a Vorlagen-Knopf „Später" → Pause gemerkt', r.handled && st('11').paused === true);
  r = await say('11', 'weiter');
  ok('6b danach „weiter" → Einwilligungsfrage', r.handled && /Gesundheitsangaben/.test(r.reply.body));
  r = await say('12', 'Kein Interesse', 'fi_kl_checkin_v1_3');
  ok('6c Vorlagen-Knopf „Kein Interesse" → gemerkt', r.handled && st('12').declined === true);
  r = await say('13', 'Los geht’s', 'fi_kl_checkin_v1_1');
  ok('6d Vorlagen-Knopf „Los geht\'s" (typografisches Apostroph) → Einwilligung', r.handled && /Gesundheitsangaben/.test(r.reply.body));

  console.log(pass ? '\nwa-kennenlernen: alle OK' : '\nwa-kennenlernen: FEHLER');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
