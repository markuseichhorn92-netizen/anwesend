'use strict';
// A-0789 Lena leitet „ich möchte mit Markus sprechen“ an Markus weiter: Erkennung (nur Markus Eichhorn, Name Markus bei Mitgliedern
// → Rückfrage), fester Ablauf ohne Zusagen, EINE Zusammenfassung je Gespräch, Schalter AUS = wie bisher, Mail-Entwurf mit Vermerk.
// Nichts geht nach außen: KI ersetzt, Speicher im Arbeitsspeicher.
const path = require('path');
const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
delete process.env.WA_MARKUS_WEITER; delete process.env.LENA_MAIL_ENTWURF;
const MW = require(path.join(ROOT, 'lib/markusWeiterleiten.js'));

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const art = (t, o) => MW.erkennen(t, o).art;

(async () => {
  // ---- Erkennung ----
  ['Ist Markus Eichhorn da?', 'Ich möchte mit dem Inhaber sprechen', 'Kann ich bitte den Chef sprechen?', 'Ist Markus vom Studio erreichbar?',
    'Ich würde gern Herrn Eichhorn sprechen', 'Wann ist der Inhaber im Studio?'].forEach((t) => ok(art(t) === 'ja', 'ja: ' + t));
  ['Ist Markus da?', 'Ich möchte mit Markus sprechen', 'Kann ich Markus erreichen?'].forEach((t) => ok(art(t) === 'unklar', 'unklar: ' + t));
  ok(art('Ist Markus da?', { name: 'Markus Müller' }) === 'unklar', 'gleicher Vorname → unklar');
  ['Ich bin Markus und möchte mich melden', 'Mein Freund Markus trainiert auch bei euch', 'Ich trainiere mit Markus zusammen, bin hier',
    'Wann habt ihr geöffnet?', 'Ich will nicht mit dem Chef sprechen', 'Wer ist der Inhaber?', 'Mein Chef hat mir den Beitrag bezahlt',
    'Markus hat gesagt, ich soll mein Training ändern'].forEach((t) => ok(art(t) === 'nein', 'nein: ' + t));
  ok(MW.hatAnliegen('Ich möchte den Inhaber sprechen wegen meiner Kündigung zum Jahresende bitte'), 'Anliegen in erster Nachricht');
  ok(!MW.hatAnliegen('Kann ich bitte kurz Markus Eichhorn sprechen?'), 'kein Anliegen bei reiner Bitte');

  // ---- Schalter AUS / beobachten ----
  ok((await MW.eingang({ key: 'wa:1', text: 'Ich möchte den Inhaber sprechen' })) === null, 'aus → null');
  process.env.WA_MARKUS_WEITER = 'beobachten';
  ok((await MW.eingang({ key: 'wa:1', text: 'Ich möchte den Inhaber sprechen' })) === null, 'beobachten antwortet nie');
  ok((await MW.ohneKarte()).length === 0, 'beobachten legt nichts an');

  // ---- Ablauf WhatsApp ----
  process.env.WA_MARKUS_WEITER = 'an';
  const b = (x) => { ok(!MW.ZUSAGE.test(x.text), 'keine Zusage/Zeit: ' + x.text); ok(!/\d{1,2}:\d{2}\s*uhr/i.test(x.text), 'keine Uhrzeit'); return x; };
  const a1 = b(await MW.eingang({ key: 'wa:49151', kanal: 'whatsapp', text: 'Ist Markus Eichhorn da?', name: 'Anna Beispiel', phone: '49151', ref: 'V-12' }));
  ok(a1.stufe === 'anliegen' && /Worum geht es/.test(a1.text), 'fragt nach Anliegen');
  ok((await MW.ohneKarte()).length === 0, 'vor dem Anliegen keine Karte');
  const a2 = b(await MW.eingang({ key: 'wa:49151', kanal: 'whatsapp', text: 'Es geht um meinen Vertrag, ich brauche heute noch Hilfe', name: 'Anna Beispiel', phone: '49151' }));
  ok(a2.stufe === 'fertig' && /an Markus weitergegeben/.test(a2.text) && /0651 308524/.test(a2.text), 'bestätigt, dringlich → Studio-Telefon');
  ok(/nicht versprechen/.test(a2.text), 'kein Rückrufversprechen');
  let k = await MW.ohneKarte();
  ok(k.length === 1 && k[0].dringlich === 'hoch' && /Wer: Anna Beispiel/.test(k[0].zusammenfassung) && /Verlauf: https:\/\/mitglieder/.test(k[0].zusammenfassung), 'EINE Zusammenfassung mit Wer/Anliegen/Dringlichkeit/Link');
  ok(/Fall V-12/.test(k[0].zusammenfassung), 'Fallnummer');
  ok(/Lena hat zugesagt: nur, dass sie es weitergibt/.test(k[0].zusammenfassung), 'Zusagen ehrlich festgehalten');
  await MW.karteGemerkt(k[0].id, 'F-1');
  ok((await MW.ohneKarte()).length === 0, 'Karte angelegt → nichts offen');
  // spätere Nachrichten: gleiche Zusammenfassung, neue Version, Lena antwortet normal (null)
  ok((await MW.eingang({ key: 'wa:49151', text: 'Meine Mitgliedsnummer ist 4711' })) === null, 'danach normal weiter');
  k = await MW.ohneKarte();
  ok(k.length === 1 && k[0].neueVersion && /4711/.test(k[0].zusammenfassung) && k[0].titel === 'Markus gefragt: Anna Beispiel (WhatsApp)', 'gleiche Karte, neue Version, gleicher Titel');
  const s = b(await MW.eingang({ key: 'wa:49151', text: 'Kann ich nochmal den Chef sprechen?' }));
  ok(s.stufe === 'schon', 'nicht zweimal weitergegeben');
  ok((await MW.ohneKarte()).length === 1, 'weiterhin EIN Datensatz je Gespräch');

  // ---- Anliegen schon in der ersten Nachricht ----
  const d = b(await MW.eingang({ key: 'wa:49152', text: 'Ich möchte den Inhaber sprechen wegen einer Sponsoring-Anfrage für unseren Verein', name: 'Verein X', phone: '49152' }));
  ok(d.stufe === 'fertig' && !/0651/.test(d.text), 'direkt bestätigt, nicht dringlich');
  ok((await MW.ohneKarte()).length === 2, 'zweites Gespräch = zweiter Datensatz');

  // ---- Name Markus: Rückfrage ----
  const u = b(await MW.eingang({ key: 'wa:49153', text: 'Ist Markus da?', name: 'Markus Meier', phone: '49153' }));
  ok(u.stufe === 'nachfrage' && /Markus Eichhorn, den Inhaber/.test(u.text), 'Rückfrage');
  ok((await MW.ohneKarte()).length === 2, 'Rückfrage legt nichts an');
  const u2 = b(await MW.eingang({ key: 'wa:49153', text: 'Ja genau', name: 'Markus Meier' }));
  ok(u2.stufe === 'anliegen', 'Ja → Anliegen erfragen');
  await MW.eingang({ key: 'wa:49153', text: 'Wegen meiner Rechnung', name: 'Markus Meier', phone: '49153' });
  ok((await MW.ohneKarte()).length === 3, 'dann Datensatz');
  await MW.eingang({ key: 'wa:49154', text: 'Kann ich mit Markus sprechen?', name: 'Tom' });
  ok((await MW.eingang({ key: 'wa:49154', text: 'Nein, ich meine meinen Trainer' })) === null, 'nein → normal');
  ok((await MW.eingang({ key: 'wa:49154', text: 'Wann habt ihr offen?' })) === null, 'Zustand weg');
  await MW.eingang({ key: 'wa:49155', text: 'Ich will den Chef sprechen' });
  const ab = await MW.eingang({ key: 'wa:49155', text: 'Doch nicht, hat sich erledigt' });
  ok(ab.stufe === 'abbruch', 'Abbruch');

  // ---- Spam-Bremse ----
  let gebremst = 0;
  for (let i = 0; i < 40; i++) { const r = await MW.eingang({ key: 'wa:5' + i, text: 'Ich will den Chef sprechen' }); if (!r) gebremst++; }
  ok(gebremst > 0, 'Tagesdeckel');

  // ---- Zusammenfassung mit KI: Zusagen werden verworfen ----
  const rec = { anliegen: ['Vertrag'], verlauf: [] };
  ok((await MW.kiSatz(rec, { ai: { complete: async () => ({ ok: true, answer: 'Er ruft dich heute um 14 Uhr zurück, versprochen.' }) } })) === null, 'KI-Zusage verworfen');
  ok((await MW.kiSatz(rec, { ai: { complete: async () => ({ ok: true, answer: 'Anna fragt zu ihrem Vertrag und braucht Hilfe.' }) } })) !== null, 'KI-Satz ok');

  // ---- Mail ----
  process.env.WA_MARKUS_WEITER = 'aus';
  ok(MW.mailPruefen('Frage', 'Kann ich den Inhaber sprechen?', 'Anna') === null, 'Mail: Schalter aus');
  process.env.WA_MARKUS_WEITER = 'an';
  const m1 = MW.mailPruefen('Frage', 'Kann ich den Inhaber sprechen?', 'Anna');
  ok(m1 && m1.art === 'ja', 'Mail erkannt');
  ok(MW.mailPruefen('Öffnungszeiten', 'Wann habt ihr offen?', 'Anna') === null, 'Mail ohne Markus');
  const mt = MW.mailText('Anna', m1);
  ok(/Hallo Anna,/.test(mt) && /nicht versprechen/.test(mt) && !MW.ZUSAGE.test(mt) && /Lena von Fit-Inn$/.test(mt), 'Mail-Text ohne Zusage');
  ok(/Meinst du Markus Eichhorn/.test(MW.mailText('', { art: 'unklar' })), 'Mail-Rückfrage bei nur Vorname');

  // ---- Mail-Entwurf: Karte trägt Vermerk, Versand weiterhin nur nach Knopf ----
  process.env.LENA_MAIL_ENTWURF = '1';
  const ME = require(path.join(ROOT, 'lib/mailEntwurf.js'));
  const deps = { posteingang: async () => null, ai: { complete: async () => ({ ok: true, answer: 'x' }) }, wissen: { zeilen: async () => [] }, hours: { fetchHours: async () => ({}) }, ausweich: require(path.join(ROOT, 'lib/ausweich.js')) };
  const r = await ME.neu({ from: 'Anna <anna@example.org>', subject: 'Frage', text: 'Kann ich bitte den Inhaber sprechen?', messageId: '<a1@x>' }, {}, deps);
  ok(r.ok, 'Entwurf angelegt');
  const o = await ME.ohneKarte();
  ok(o.length === 1 && /Möchte Markus sprechen/.test(o[0].vermerk) && o[0].quelle === 'markus' && /an Markus weiter/.test(o[0].text), 'Karte mit Vermerk + festem Text');
  const r2 = await ME.neu({ from: 'Bernd <bernd@example.org>', subject: 'Kündigung', text: 'Ich will kündigen, kann ich den Chef sprechen?', messageId: '<a2@x>' }, {}, deps);
  ok(r2.ok && r2.art === 'kuendigung', 'Sensibel bleibt fester Text der Art');
  const o2 = (await ME.ohneKarte()).find((x) => x.eid === r2.eid);
  ok(/Möchte Markus sprechen · Kündigung/.test(o2.vermerk) && /angekommen/.test(o2.text), 'Kündigung + Markus: beide Vermerke, kein Zusagetext');

  console.log('markus-weiterleiten-a0789: ' + n + ' Prüfungen ✓');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
