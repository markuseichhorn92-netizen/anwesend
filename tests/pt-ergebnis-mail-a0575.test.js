'use strict';
// A-0575: E-Mail mit dem Link zur Ergebnisseite (lib/ptErgebnisMail) und ihr Weg durch lib/ausweich.sendMail. Ersatz-Speicher, es geht nichts nach außen.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
process.env.NODE_ENV = 'test'; process.env.WA_AUSWEICH = '1'; delete process.env.VERCEL_ENV;
delete process.env.AUSWEICH_MAIL_FROM; delete process.env.AUSWEICH_MAIL_REPLY;
const R = require('./_memredis').create();
const st = path.join(ROOT, 'lib/store.js');
require.cache[st] = { id: st, filename: st, loaded: true, exports: R.store };

const { ergebnisMail, BETREFF, KNOPF } = require(path.join(ROOT, 'lib/ptErgebnisMail.js'));
const AW = require(path.join(ROOT, 'lib/ausweich.js'));
const { HINWEIS, LINK_TAGE } = require(path.join(ROOT, 'lib/ptErgebnisse.js'));

let fehler = 0;
const ok = (n, c, x) => { if (!c) { fehler++; console.log('FAIL', n, x || ''); } else console.log('ok  ', n); };
const LINK = 'https://wa.fit-inn-trier.de/e/' + '0a1b2c3d'.repeat(6);
const zahl = (s, t) => s.split(t).length - 1;

(async function () {
  const m = ergebnisMail({ vorname: 'Anna', url: LINK, hinweis: HINWEIS });
  const sichtbar = m.html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

  // 1. Betreff, Vorschauzeile, Anrede
  ok('1. Betreff', m.betreff === BETREFF && /Ergebnisse/.test(m.betreff) && m.betreff.length <= 60, m.betreff);
  ok('1a. Vorschauzeile steht versteckt vor dem Inhalt', m.html.indexOf(m.preheader) > 0 && m.html.indexOf(m.preheader) < m.html.indexOf('<table') && /display:none/.test(m.html.slice(m.html.indexOf('<body'), m.html.indexOf(m.preheader))));
  ok('1b. Anrede mit Vorname', sichtbar.includes('Hi Anna, deine Ergebnisse sind da') && m.text.includes('Hi Anna, deine Ergebnisse sind da'));
  ['', undefined, 'du', '  '].forEach((v) => { const x = ergebnisMail({ vorname: v, url: LINK, hinweis: HINWEIS }); ok('1c. ohne Vorname (' + JSON.stringify(v) + ')', x.text.includes('Deine Ergebnisse sind da') && !/Hi |undefined|null/.test(x.text + x.html)); });

  // 2. Knopf und Ersatz-Link
  ok('2. Knopf-Text', KNOPF === 'Meine Ergebnisse ansehen' && sichtbar.includes(KNOPF));
  ok('2a. Knopf ist ein Link auf die Ergebnisseite', new RegExp('<a [^>]*href="' + LINK + '"[^>]*>\\s*' + KNOPF).test(m.html));
  ok('2b. Knopf für Outlook', /<v:roundrect[^>]*href="https:\/\/wa\.fit-inn-trier\.de\/e\/[a-f0-9]{48}"/.test(m.html));
  ok('2c. Link als Text unter dem Knopf', sichtbar.includes('Der Knopf geht nicht?') && sichtbar.indexOf(LINK) > sichtbar.indexOf(KNOPF));
  ok('2d. Gültigkeit und Geburtsdatum', [sichtbar, m.text].every((s) => s.includes(LINK_TAGE + ' Tage') && s.includes('Geburtsdatum')));

  // 3. Textfassung
  ok('3. Textfassung: Link und Inhalt, kein HTML', m.text.includes(LINK) && /Das findest du auf der Seite/.test(m.text) && !/<[a-z]|&nbsp;|&amp;/i.test(m.text));

  // 4. Pflichtangaben und Ablehnen
  [['HTML', sichtbar + m.html], ['Text', m.text]].forEach(([n, s]) => {
    ok('4. ' + n + ': Impressum und Datenschutz', s.includes('/impressum-fit-inn-trier') && s.includes('/datenschutz-fit-inn-trier'));
    ok('4a. ' + n + ': Ablehnen möglich', /antworte einfach/.test(s) && s.includes('0651 308524'));
    ok('4b. ' + n + ': keine ärztliche Beratung', /keine ärztliche Beratung/.test(s));
  });

  // 5. Darstellung
  ok('5. Handy und Dunkelmodus', m.html.includes('name="viewport"') && /prefers-color-scheme:\s*dark/.test(m.html) && m.html.includes('name="color-scheme"'));
  ok('5a. Tabellen sind für Vorleser nur Gestaltung', zahl(m.html, '<table') > 0 && (m.html.match(/<table[^>]*>/g) || []).every((t) => t.includes('role="presentation"')));
  ok('5b. jedes Bild mit alt-Text und voller Adresse', (m.html.match(/<img[^>]+>/g) || []).every((i) => /alt="/.test(i) && /src="https:\/\//.test(i)));
  ok('5c. klein genug für Gmail', Buffer.byteLength(m.html) < 100000, String(Buffer.byteLength(m.html)));
  ok('5d. Mailfoto liegt im Repo', m.html.includes('/assets/pt-ergebnisse-studio.jpg') && fs.existsSync(path.join(ROOT, 'assets/pt-ergebnisse-studio.jpg')));

  // 6. Sicherheit: keine Messwerte, fremder Text entschärft
  ok('6. keine Messwerte', ![sichtbar, m.text].some((s) => /\d\s*(kg|kcal|%)/.test(s)));
  const boese = ergebnisMail({ vorname: '<img src=x onerror=1>"', url: 'https://x.invalid/"><script>1</script>', hinweis: '<b>x</b>' });
  ok('6a. Name, Link und Hinweis entschärft', !/<script|<img src=x|<b>x/.test(boese.html));

  // 7. Versand: Absender und Antwortadresse wie bisher, eigene Gestaltung nur, wenn sie vollständig mitgegeben wird
  const RAUS = []; const mail = { sendMailRaw: async (o) => { RAUS.push(o); return { ok: true, id: 'test' }; } };
  const an = { to: 'anna.test@example.invalid', vorname: 'Anna', anlass: 'pt-ergebnis' };
  const r = await AW.sendMail(Object.assign({}, an, { betreff: m.betreff, absaetze: ['Kurzfassung'], fertig: m }), { mail });
  ok('7. gesendet mit eigener Gestaltung', r && r.ok && RAUS.length === 1 && RAUS[0].html === m.html && RAUS[0].text === m.text, JSON.stringify(r));
  ok('7a. Betreff, Absender und Antwortadresse', RAUS[0] && RAUS[0].subject.startsWith(BETREFF) && RAUS[0].from === 'Lena von Fit-Inn <lena@fit-inn-trier.de>' && RAUS[0].replyTo === AW.mailAdresse(), RAUS[0] && RAUS[0].from + ' / ' + RAUS[0].replyTo);
  const o2 = Object.assign({}, an, { betreff: 'Nachricht von Lena', absaetze: ['Andere Mail'] });
  await AW.sendMail(o2, { mail });
  ok('7b. andere Mails sehen aus wie vorher', RAUS.length === 2 && RAUS[1].html === AW.mailInhalt(o2).html && RAUS[1].text === AW.mailInhalt(o2).text);
  await AW.sendMail(Object.assign({}, an, { betreff: 'x', absaetze: ['Halbe Vorlage'], fertig: { html: m.html } }), { mail });
  ok('7c. unvollständige Gestaltung → gewohnte Mail', RAUS.length === 3 && RAUS[2].text.includes('Halbe Vorlage'));

  if (fehler) { console.log(fehler + ' Fehler'); process.exit(1); }
  console.log('alle ok');
})().catch((e) => { console.log('FAIL', e && e.stack); process.exit(1); });
