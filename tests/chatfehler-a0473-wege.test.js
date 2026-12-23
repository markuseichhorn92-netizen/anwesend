'use strict';
// A-0473 (Markus 18.12. 22:35, Vorgang 49): „Dein Profil … siehst du in der Fit-Inn-App unter *Einstellungen* → *Mein Profil* oder direkt hier:“
// – der Link fehlte (Marker [[screen:data]] fiel auf WhatsApp weg) und Menüweg + „Fragebogen in der App“ waren erfunden.
// Jetzt: echter persönlicher Link statt leerem „direkt hier:“, nur belegte Orte (Mitgliederbereich „Meine Daten“, Fragebogen im Chat).
['WA_VERWEISE', 'FINN_AGENTS'].forEach((k) => { delete process.env[k]; });
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
let linksHeute = 0;
inject('lib/members.js', { rateLimit: async () => (++linksHeute <= 4), createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => null });
inject('lib/opsStat.js', { bump: async () => {} });
let antwort = null;
inject('lib/finn/orchestrator.js', { handle: async () => antwort, confirm: async () => ({}), decline: async () => ({}) });

const CH = require('../lib/finn/channels');
const WV = require('../lib/waVerweise');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const MEMBER = 1212753500;

// Original-Entwurf 18.12. 22:35:24 (Über-Lena-Protokoll, Vorgang 49) – mit dem Marker, den der Concierge gesetzt hatte
const ORIGINAL = 'Dein Profil mit allen persönlichen Daten (Name, Kontakt, Adresse) siehst du in der Fit-Inn-App unter *Einstellungen* → *Mein Profil* oder direkt hier:\n\n'
  + 'Die Angaben zu deinen Zielen, Trainingsvorlieben und Lebensstil (die ich dir gerade genannt habe) sind in deinem Fragebogen gespeichert – den kannst du auch dort aktualisieren. 📱';
// 22:35:56 (zweite Antwort, Über-Lena hatte sie „korrigiert“): Fragebogen angeblich in der App
const ZWEITE = 'Den Fragebogen findest du in der Fit-Inn-App unter *Einstellungen* → *Mein Profil*. Dort kannst du deine Ziele, Trainingsvorlieben und Lebensstil jederzeit ändern. 📱';

(async () => {
  // ════════ A) Markus' Nachricht 22:35:24 über den Concierge-Weg ════════
  antwort = { ok: true, text: ORIGINAL, link: { screen: 'data', label: 'Meine Daten öffnen' }, agent: 'concierge' };
  let out = await CH.whatsapp({ memberId: MEMBER, vorgang: { id: '49' }, text: 'Wo sehe ich mein Profil?' });
  const t = out.text;
  ok(out.handled && !/direkt hier:\s*(\n\n|$)/.test(t), 'A kein leeres „direkt hier:“ mehr: ' + t);
  const m = t.match(/https:\/\/mitglieder\.fit-inn-trier\.de\/mitglieder\?alt=([0-9a-f]{48})/);
  ok(!!m, 'A echter persönlicher Link im Text: ' + t);
  const [raw] = await MR.store.redisPipeline([['GET', 'alink:' + m[1]]]);
  const rec = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
  ok(rec && String(rec.id) === String(MEMBER) && rec.action === 'address' && rec.screen === 'data', 'A Link existiert, gehört Markus, führt zu „Meine Daten“');
  ok(!/Einstellungen\*? → \*?Mein Profil/.test(t) && /Mitgliederbereich unter „Meine Daten“/.test(t), 'A erfundener Menüweg ersetzt durch belegten Ort');
  ok(!/Fragebogen gespeichert – den kannst du auch dort/.test(t) && /schreib „Profil zeigen“ oder „Fragebogen“/.test(t), 'A Fragebogen: belegter Weg im Chat statt „in der App“');
  ok(/fragt er einmal dein Geburtsdatum ab/.test(t), 'A Sicherheitshinweis zum persönlichen Link');
  ok((t.match(/https?:\/\//g) || []).length === 1, 'A genau ein Link');

  // ════════ B) 22:35:56: Fragebogen „in der Fit-Inn-App unter Einstellungen → Mein Profil“ ════════
  antwort = { ok: true, text: ZWEITE, link: null, agent: 'concierge' };
  out = await CH.whatsapp({ memberId: MEMBER, vorgang: { id: '49' }, text: 'Wo finde ich den Fragebogen?' });
  ok(/schreib „Profil zeigen“ oder „Fragebogen“/.test(out.text) && !/Fit-Inn-App unter/.test(out.text), 'B Fragebogen nur im Chat: ' + out.text);

  // ════════ C) Ohne Marker: leere Ankündigung wird gestrichen statt Link zu erfinden ════════
  antwort = { ok: true, text: 'Deine Rechnungen findest du im Shop-Kundenkonto oder direkt hier:\n\nSonst helfe ich dir gern weiter.', link: null, agent: 'concierge' };
  out = await CH.whatsapp({ memberId: MEMBER, vorgang: { id: '49' }, text: 'Rechnung?' });
  ok(!/hier:/.test(out.text) && /Shop-Kundenkonto\./.test(out.text) && !/https?:/.test(out.text), 'C leeres „direkt hier:“ entfernt: ' + out.text);

  // ════════ D) Belegte Wege und echte Links bleiben unverändert ════════
  const BELEGT = 'Termine buchst du in der Fit-Inn-App: Übersicht → „Meine Mitgliedschaft“ → „Termin buchen“.';
  antwort = { ok: true, text: BELEGT, link: null, agent: 'concierge' };
  out = await CH.whatsapp({ memberId: MEMBER, vorgang: { id: '49' }, text: 'Wie buche ich einen Termin?' });
  ok(out.text === BELEGT, 'D belegter Menüweg aus dem Studio-Wissen bleibt: ' + out.text);
  const MIT_LINK = 'Hier ist der Link:\nhttps://shop.fit-inn-trier.de/account';
  antwort = { ok: true, text: MIT_LINK, link: null, agent: 'concierge' };
  out = await CH.whatsapp({ memberId: MEMBER, vorgang: { id: '49' }, text: 'Shop-Konto?' });
  ok(out.text === MIT_LINK, 'D Ankündigung mit folgendem Link bleibt');
  antwort = { ok: true, text: 'Klar, das geht. Möchtest du das wirklich?', link: null, agent: 'concierge', confirm: { id: 'c1', preview: 'x' } };
  out = await CH.whatsapp({ memberId: MEMBER, vorgang: { id: '49' }, text: 'ja' });
  ok(/^Klar, das geht\./.test(out.text) && out.buttons, 'D Bestätigungen unangetastet');

  // ════════ E) Andere Bereiche → Mitgliederbereich (kein persönlicher Link nötig), Tagesgrenze → Einstieg ════════
  antwort = { ok: true, text: 'Deine offenen Beiträge siehst du im Beitragskonto.', link: { screen: 'account' }, agent: 'concierge' };
  out = await CH.whatsapp({ memberId: MEMBER, vorgang: { id: '49' }, text: 'Offene Beiträge?' });
  ok(/👉 Beitragskonto im Mitgliederbereich: https:\/\/mitglieder\.fit-inn-trier\.de\/$/.test(out.text), 'E Marker ohne persönliche Aktion → Mitgliederbereich-Link: ' + out.text);
  linksHeute = 99;
  antwort = { ok: true, text: ORIGINAL, link: { screen: 'data' }, agent: 'concierge' };
  out = await CH.whatsapp({ memberId: MEMBER, vorgang: { id: '49' }, text: 'Profil?' });
  ok(/https:\/\/mitglieder\.fit-inn-trier\.de\/(\n|$)/.test(out.text) && !/Geburtsdatum/.test(out.text) && !/hier:\s*\n\n/.test(out.text), 'E Tagesgrenze erreicht → Einstieg Mitgliederbereich statt leerem Satz: ' + out.text);

  // ════════ F) Agent-/Coach-Texte (guardModelText) und Schalter ════════
  const WAAgent = require('../lib/waAgent');
  const g = await WAAgent.guardModelText('Das findest du in der App unter *Einstellungen* → *Ziele*. Oder direkt hier:', new Set(), MEMBER);
  ok(!/Einstellungen/.test(g) && !/hier:/.test(g), 'F Modelltext ohne erfundenen Weg/leere Ankündigung: ' + JSON.stringify(g));
  process.env.WA_VERWEISE = '0';
  ok((await WV.sichern(ORIGINAL, { memberId: MEMBER, link: { screen: 'data' } })).text === ORIGINAL, 'F Schalter WA_VERWEISE=0 → unverändert');
  delete process.env.WA_VERWEISE;
  ok(WV.stationen('unter *Einstellungen* → *Mein Profil*').join('|') === 'einstellungen|mein profil', 'F Stationen erkannt');
  ok(/Profil zeigen/.test(WV.REGEL) && /waVerweise'\)\.REGEL/.test(require('fs').readFileSync(path.join(ROOT, 'lib/finn/runtime.js'), 'utf8')), 'F Regel im Concierge-Prompt (WhatsApp)');
  ok(/Profil zeigen/.test(require('../lib/ueberLena').FAKTEN.join(' ')), 'F Über-Lena kennt den belegten Fragebogen-Weg');

  console.log('chatfehler-a0473-wege: ' + n + ' ✓');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
