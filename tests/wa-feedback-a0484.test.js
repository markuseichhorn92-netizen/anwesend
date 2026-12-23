'use strict';
// A-0484 (Markus 19.12.2026): Lena nimmt Kunden-Feedback selbst auf – ohne Team-Alarm, ohne Übergabe, ohne Zusagen.
// Echte Beschwerden (Schaden/Geld/Recht/Gesundheit/Vorfall) und der Wunsch nach einem Menschen bleiben beim alten Weg.
// Alle Beispiele sind erfunden bzw. anonymisiert.
process.env.MAGICLINE_MODE = 'mock';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let n = 0;
function ok(c, msg) { n++; assert.ok(c, msg); }

const FB = require('../lib/waFeedback');
const KV = require('../lib/finn/kv');
const Router = require('../lib/finn/router');
const WA = require('../lib/waAssistant');

let clock = Date.UTC(2026, 11, 19, 11, 0, 0);
const calls = []; const notes = [];
FB.D.now = () => new Date(clock);
FB.D.inbox = () => new Proxy({ addNote: async (mid, vid, note) => { notes.push({ mid, vid, text: note.text, author: note.author }); return { id: vid }; } },
  { get: (t, k) => (k in t ? t[k] : async () => { calls.push(String(k)); return null; }) });
FB.D.members = () => ({ getMember: async (id) => ({ firstName: 'Test', lastName: 'Person', memberNumber: '4711' }) });

const AB = (t) => /(in\s+K(ü|ue)rze|versprech|zusage|erstatt|wir\s+(ändern|aendern|setzen)|umgesetzt|garantier)/i.test(t);
const erkannt = (t) => FB.detect(t);

(async () => {
  KV._reset();
  // ── 1. Erkennung: Feedback ──
  const JA = [
    ['Ich habe ein Feedback', true], ['Wo kann ich Feedback geben?', true], ['Ich habe einen Verbesserungsvorschlag', true],
    ['Ich möchte euch mal loben, das Team ist richtig toll', false], ['Die Musik im Trainingsbereich ist abends viel zu laut', false],
    ['Es wäre schön, wenn ihr mehr Kurzhanteln hättet', false], ['Das Studio ist super sauber und die Trainer sind so nett', false],
    ['Ich bin unzufrieden mit der Sauberkeit in der Umkleide', false], ['Ich habe eine Anregung zu den Öffnungszeiten, die Mittagspause ist für Berufstätige schwierig', false],
    ['Kann ich euch Feedback geben?', true], ['Ich möchte ein Lob aussprechen', true], ['Mir ist aufgefallen, dass die Geräte am Abend oft besetzt sind, das stört mich ein bisschen', false],
  ];
  JA.forEach(([t, leer]) => { const d = erkannt(t); ok(!!d, '1 Feedback erkannt: ' + t); ok(d.leer === leer, '1 leer=' + leer + ': ' + t); });
  ok(erkannt('Die Musik im Trainingsbereich ist abends viel zu laut').art === 'kritik' && erkannt('Die Musik im Trainingsbereich ist abends viel zu laut').thema === 'Atmosphäre & Musik', '1.a Kritik/Musik');
  ok(erkannt('Das Studio ist super sauber und die Trainer sind so nett').art === 'lob', '1.b Lob');
  ok(erkannt('Es wäre schön, wenn ihr mehr Kurzhanteln hättet').art === 'idee', '1.c Idee');

  // ── 2. Grenzfälle: echte Beschwerden/Vorfälle/Mensch → NICHT Feedback (alter Weg) ──
  const HART = [
    'Ich möchte mich beschweren, mir wurde zu Unrecht doppelt abgebucht', 'Ich will eine Rückerstattung', 'Ich bin gestern am Laufband gestürzt und habe mich verletzt',
    'Mir wurde mein Handy aus dem Spind gestohlen', 'Ich will mit dem Chef sprechen', 'Ein Trainer hat mich beleidigt und das ist nicht in Ordnung',
    'Ich werde einen Anwalt einschalten', 'Ich habe Feedback: ich wurde belästigt', 'Ich möchte meinen Vertrag kündigen, euer Service ist schlecht',
    'Bitte ruft mich zurück, ich habe Kritik', 'Im Duschbereich ist Schimmel', 'Ihr habt mich heimlich gefilmt',
  ];
  HART.forEach((t) => { ok(FB.hart(t) === true, '2 hart: ' + t); ok(erkannt(t) === null, '2 kein Feedback: ' + t); });
  // ── 3. Normale Nachrichten bleiben unberührt ──
  ['Kannst du mir einen Termin buchen?', 'ok super danke', 'Wie sind die Öffnungszeiten?', 'Mach mir bitte einen Trainingsplan Vorschlag', 'Danke für den Plan, der ist super',
    'Die App ist super, aber der Login klappt nicht', 'Wann ist die Mittagspause?', 'Der Kurs am Dienstag, kann ich da buchen?', 'Hallo', '👍'].forEach((t) => ok(erkannt(t) === null, '3 unberührt: ' + t));

  // ── 4. Schalter aus → null ──
  delete process.env.WA_FEEDBACK;
  ok((await FB.step({ key: 'm1', text: 'Ich habe ein Feedback', id: '1' })) === null, '4 ohne Schalter nichts');
  process.env.WA_FEEDBACK = '1';

  // ── 5. Dialog Lob: ein Satz mit Inhalt → Zusammenfassung → „Passt so“ → still abgelegt ──
  let r = await FB.step({ key: 'm10', text: 'Das Studio ist super sauber und die Trainer sind so nett', kanal: 'whatsapp', typ: 'mitglied', id: '10', vorgangId: 7 });
  ok(r && r.handled && /Ich halte fest \(Lob/.test(r.text), '5.1 Zusammenfassung statt Rückfrage');
  ok(r.buttons && r.buttons.options.length === 2 && r.buttons.options[0].title === FB.OPT_PASST, '5.2 zwei Knöpfe: passt / ergänzen');
  ok((await KV.lrangeJSON(FB.ALL_KEY, 0, 50)).length === 0, '5.3 vor der Bestätigung noch nichts abgelegt');
  r = await FB.step({ key: 'm10', text: 'Passt so ✓', kanal: 'whatsapp', typ: 'mitglied', id: '10', vorgangId: 7 });
  ok(r && r.handled && r.eintrag && /an das Team weitergegeben/.test(r.text) && /nächsten Teambesprechung/.test(r.text), '5.4 Schluss: weitergegeben + nächste Teambesprechung');
  ok(!AB(r.text), '5.5 keine Zusagen im Schlusstext');
  let sammlung = await KV.lrangeJSON(FB.ALL_KEY, 0, 50);
  ok(sammlung.length === 1 && sammlung[0].art === 'lob' && sammlung[0].stimmung === 'positiv' && sammlung[0].kanal === 'whatsapp', '5.6 Eintrag mit Art, Stimmung, Kanal');
  ok(sammlung[0].tag === '2026-12-19' && /^KF-/.test(sammlung[0].id) && sammlung[0].wer.nr === '4711' && sammlung[0].wer.name === 'Test Person', '5.7 Datum, ID, Mitglied nur intern');
  ok(!/4711|Test Person/.test(r.text), '5.8 Name/Nummer nie beim Kunden');
  ok(notes.length === 1 && notes[0].vid === 7 && /kein Handlungsbedarf/.test(notes[0].text) && notes[0].author === 'Lena', '5.9 interne Notiz am Chat-Vorgang');
  ok(calls.length === 0, '5.10 KEIN Team-Alarm / keine andere Inbox-Funktion (' + calls.join(',') + ')');
  ok((await KV.get('kfb:s:m10')) == null, '5.11 Zustand aufgeräumt');

  // ── 6. Ankündigung → Worum geht’s → Inhalt → Ergänzen → fertig ──
  r = await FB.step({ key: 'm11', text: 'Wo kann ich Feedback geben?', typ: 'mitglied', id: '11', vorgangId: 8 });
  ok(r.handled && /direkt hier schreiben/.test(r.text) && !r.buttons, '6.1 „Wo kann ich Feedback geben?“ → Lena nimmt es selbst auf');
  r = await FB.step({ key: 'm11', text: 'Die Musik im Trainingsbereich ist abends viel zu laut', typ: 'mitglied', id: '11', vorgangId: 8 });
  ok(/Ich halte fest \(Kritik · Atmosphäre & Musik\)/.test(r.text), '6.2 Zusammenfassung Kritik/Atmosphäre');
  r = await FB.step({ key: 'm11', text: 'Ich ergänze', typ: 'mitglied', id: '11', vorgangId: 8 });
  ok(r.handled && /was möchtest du ergänzen/i.test(r.text), '6.3 Ergänzen fragt nach');
  r = await FB.step({ key: 'm11', text: 'Vor allem ab 19 Uhr im Kraftbereich', typ: 'mitglied', id: '11', vorgangId: 8 });
  ok(r.eintrag && /an das Team weitergegeben/.test(r.text) && /Danke, dass du es uns so offen sagst/.test(r.text), '6.4 Schluss nach Ergänzung (Kritik freundlich)');
  sammlung = await KV.lrangeJSON(FB.ALL_KEY, 0, 50);
  ok(sammlung[0].zitat.indexOf('zu laut') >= 0 && sammlung[0].zitat.indexOf('19 Uhr') >= 0 && sammlung[0].art === 'kritik', '6.5 Zitat enthält beides');

  // ── 7. Zu vage → genau EINE Rückfrage ──
  r = await FB.step({ key: 'm12', text: 'Ich habe Feedback: Duschen schlecht', typ: 'mitglied', id: '12', vorgangId: 9 });
  ok(r.handled && /Was genau meinst du/.test(r.text) && !r.buttons, '7.1 eine Rückfrage');
  r = await FB.step({ key: 'm12', text: 'Die Duschen am Abend, das Wasser wird nie richtig warm', typ: 'mitglied', id: '12', vorgangId: 9 });
  ok(r.handled && /Ich halte fest/.test(r.text) && r.buttons, '7.2 danach direkt Zusammenfassung (keine zweite Rückfrage)');
  r = await FB.step({ key: 'm12', text: 'Ja', typ: 'mitglied', id: '12', vorgangId: 9 });
  ok(r.eintrag && /weitergegeben/.test(r.text), '7.3 „Ja“ bestätigt');
  // Lob mit genug Inhalt braucht keine Rückfrage, Idee ohne Ort schon
  r = await FB.step({ key: 'm13', text: 'Eine Idee: Obstkorb', typ: 'mitglied', id: '13' });
  ok(/Was genau wünschst du dir/.test(r.text), '7.4 Idee → passende Rückfrage');
  r = await FB.step({ key: 'm13', text: 'weiß nicht', typ: 'mitglied', id: '13' });
  ok(r.handled && /Ich halte fest/.test(r.text), '7.5 „weiß nicht“ führt trotzdem zur Zusammenfassung');
  await FB.step({ key: 'm13', text: 'passt', typ: 'mitglied', id: '13' });

  // ── 8. Grenzfall im Gespräch: echte Beschwerde nach der Ankündigung → alter Weg, nichts abgelegt ──
  const vorher = (await KV.lrangeJSON(FB.ALL_KEY, 0, 50)).length;
  await FB.step({ key: 'm14', text: 'Ich habe ein Feedback', typ: 'mitglied', id: '14' });
  r = await FB.step({ key: 'm14', text: 'Ich bin am Gerät gestürzt und will mit dem Chef sprechen', typ: 'mitglied', id: '14' });
  ok(r === null, '8.1 Vorfall mitten im Feedback → null = alter Weg (Übergabe)');
  ok((await KV.get('kfb:s:m14')) == null, '8.2 Zustand gelöscht');
  ok((await KV.lrangeJSON(FB.ALL_KEY, 0, 50)).length === vorher, '8.3 nichts als Feedback abgelegt');
  ok((await FB.step({ key: 'm15', text: 'Ich habe Feedback: ich wurde belästigt', typ: 'mitglied', id: '15' })) === null, '8.4 „Feedback“ + Belästigung → alter Weg');

  // ── 9. Andere Frage mitten im Gespräch: Feedback bleibt erhalten, die Frage wird normal beantwortet ──
  await FB.step({ key: 'm16', text: 'Das Team ist wirklich freundlich und hilft immer sofort weiter', typ: 'mitglied', id: '16', vorgangId: 12 });
  r = await FB.step({ key: 'm16', text: 'Kannst du mir einen Termin buchen?', typ: 'mitglied', id: '16', vorgangId: 12 });
  ok(r && r.handled === false && r.abgelegt && r.abgelegt.art === 'lob', '9.1 abgelegt, Nachricht läuft normal weiter');
  ok((await KV.get('kfb:s:m16')) == null, '9.2 Zustand aufgeräumt');

  // ── 10. Interessent (Website / WhatsApp-Lead): ohne Mitgliedsdaten, ohne Vorgangsnotiz ──
  const nNotes = notes.length;
  await FB.step({ key: 'l+4915', text: 'Euer Studio sieht auf den Bildern super sauber aus und das Team wirkt richtig nett', kanal: 'website', typ: 'interessent', id: 'wa4915' });
  r = await FB.step({ key: 'l+4915', text: 'passt so', kanal: 'website', typ: 'interessent', id: 'wa4915' });
  sammlung = await KV.lrangeJSON(FB.ALL_KEY, 0, 50);
  ok(r.eintrag && sammlung[0].kanal === 'website' && sammlung[0].wer.typ === 'interessent' && sammlung[0].wer.nr == null && sammlung[0].wer.name == null, '10.1 Interessent: nur Kanal/Typ');
  ok(notes.length === nNotes, '10.2 keine Notiz an fremdem Vorgang');

  // ── 11. Zustand läuft nach 2 Stunden ab ──
  await FB.step({ key: 'm17', text: 'Ich habe ein Feedback', typ: 'mitglied', id: '17' });
  clock += 3 * 3600 * 1000;
  r = await FB.step({ key: 'm17', text: 'Danke', typ: 'mitglied', id: '17' });
  ok(r === null, '11.1 nach 3 h ist „Danke“ keine Feedback-Antwort mehr');
  clock -= 3 * 3600 * 1000;

  // ── 12. Texte: nie Zusagen, immer „Teambesprechung“, freundlich ──
  [FB.TXT.start, FB.TXT.startWo, FB.TXT.ende, FB.TXT.ergaenzen].forEach((t) => ok(!AB(t), '12 keine Zusage: ' + t.slice(0, 30)));
  ok(/nächsten Teambesprechung/.test(FB.TXT.ende) && /an das Team weitergegeben/.test(FB.TXT.ende), '12.1 Schlusssatz wie von Markus gewünscht');
  ok(FB.TXT.ende.length < 220, '12.2 kurz');

  // ── 13. Wochenbericht ──
  KV._reset();
  const t0 = Date.UTC(2026, 11, 18, 14, 0, 0);
  const seed = [
    [0, 'kritik', 'Atmosphäre & Musik', 'negativ', 'Die Musik ist abends zu laut', 'whatsapp'], [1, 'lob', 'Trainer & Team', 'positiv', 'Das Team ist toll', 'whatsapp'],
    [2, 'idee', 'Geräte & Training', 'neutral', 'Mehr Kurzhanteln wären schön', 'web'], [3, 'kritik', 'Atmosphäre & Musik', 'negativ', 'Musik zu laut im Kraftbereich', 'whatsapp'],
    [9, 'lob', 'Trainer & Team', 'positiv', 'Alte Woche – gehört nicht rein', 'whatsapp'], [10, 'kritik', 'Geräte & Training', 'negativ', 'Auch alt', 'whatsapp'],
  ];
  for (const s of seed) { const at = new Date(t0 - s[0] * 86400000); await KV.lpush(FB.ALL_KEY, { id: 'KF-' + s[0], at: at.toISOString(), tag: at.toISOString().slice(0, 10), kanal: s[5], wer: { typ: 'mitglied', id: '1', nr: '4711', name: 'Test Person' }, art: s[1], thema: s[2], stimmung: s[3], zitat: s[4] }, 3000, 99999); }
  const b = await FB.wochenbericht({ jetzt: new Date(t0 + 3600000) });
  ok(b.n === 4, '13.1 nur die letzten 7 Tage (' + b.n + ')');
  ok(/^# Kunden-Feedback der Woche/.test(b.text) && /:::hinweis empfehlung Was jetzt\?/.test(b.text), '13.2 Titel + Handlungsempfehlung oben');
  ok(/4 Rückmeldungen/.test(b.text) && /Wichtigstes Thema: Atmosphäre & Musik/.test(b.text), '13.3 Anzahl und Haupt-Thema');
  ok(/Atmosphäre & Musik 2/.test(b.text) && /Kritik 2/.test(b.text) && /Lob 1/.test(b.text) && /Idee 1/.test(b.text), '13.4 Zählung nach Thema und Art');
  ok(/zu laut/.test(b.text) && !/Alte Woche|Auch alt/.test(b.text), '13.5 Zitate nur aus der Woche');
  ok(!/4711|Test Person/.test(b.text), '13.6 keine Namen/Nummern im Bericht');
  ok(/weniger|mehr|gleich viel/.test(b.text), '13.7 Trend zur Vorwoche');
  KV._reset();
  const leer = await FB.wochenbericht({ jetzt: new Date(t0) });
  ok(leer.n === 0 && /Nichts zu tun/.test(leer.text), '13.8 leere Woche: „Nichts zu tun“');

  // ── 14. Verdrahtung ──
  const wa = fs.readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  const iFb = wa.indexOf("require('./waFeedback')"), iEsc = wa.indexOf('if (!bsWish && needsEscalation(text))'), iFinn = wa.indexOf('Channels.whatsapp({');
  ok(iFb > 0 && iFb < iFinn && iFb < iEsc, '14.1 Feedback-Schritt läuft VOR Concierge und VOR der Team-Eskalation');
  ok(/fest: 'feedback'/.test(wa), '14.2 Feedback-Texte sind feste Texte (Über-Lena stoppt sie nicht)');
  const orc = fs.readFileSync(path.join(ROOT, 'lib/finn/orchestrator.js'), 'utf8');
  ok(orc.indexOf("require('../waFeedback')") > 0 && orc.indexOf("require('../waFeedback')") < orc.indexOf('Router.routeWithModel'), '14.3 Orchestrator (Web/App/Website) vor dem Routing');
  ok(/Kunden-Feedback/.test(require('../lib/ueberLena').FAKTEN.join('\n')), '14.4 Über-Lena kennt die Regel (kein „unbelegtes Versprechen“)');
  // Echte Beschwerden laufen unverändert in die Eskalation
  ok(WA.needsEscalation('Ich möchte mich beschweren, ich wurde falsch abgebucht') === true, '14.5 alte Team-Eskalation unverändert');
  ok(Router.route('Ich will mit dem Chef sprechen und eine Rückerstattung', { actor: { kind: 'member' } }, {}).escalate === true, '14.6 Router-Eskalation unverändert');

  // ── 15. Orchestrator-Kanal Web: Feedback wird dort aufgenommen, echte Beschwerde nicht ──
  const Orc = require('../lib/finn/orchestrator');
  const ctx = () => ({ actor: { kind: 'member', id: '77' }, channel: 'web', securityScope: 'member' });
  let o = await Orc.handle(ctx(), { message: 'Ich habe einen Verbesserungsvorschlag', history: [], conversationId: 'web:77' });
  ok(o.agent === 'feedback' && /Lob, Kritik oder eine Idee/.test(o.text) && !o.handoff, '15.1 Web-Chat: Lena nimmt Feedback auf, keine Übergabe');
  o = await Orc.handle(ctx(), { message: 'Die Trainer sind richtig freundlich und das Training macht mir Spaß', history: [], conversationId: 'web:77' });
  ok(o.agent === 'feedback' && /Ich halte fest/.test(o.text) && o.choices.length === 2, '15.2 Web: Zusammenfassung mit zwei Antwortvorschlägen');
  o = await Orc.handle(ctx(), { message: 'Passt so ✓', history: [], conversationId: 'web:77' });
  ok(/an das Team weitergegeben/.test(o.text) && !o.handoff, '15.3 Web: weitergegeben, ohne Übergabe');

  console.log('wa-feedback-a0484: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
