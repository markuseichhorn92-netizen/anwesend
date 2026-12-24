'use strict';
// A-0667 Trainer-Fragen (lib/trainerFragen.js): Erkennung nur Trainer-Liste, nachfragen bei Mehrdeutigkeit, Gesundheits-Schalter, keine Kontaktdaten,
// Protokoll ohne Inhalte, Rate-Limit, Schalter AUS. Nur Testdaten, kein Netz.
const path = require('path'); const fs = require('fs'); const os = require('os');
const ROOT = path.resolve(__dirname, '..');
const storePath = require.resolve(path.join(ROOT, 'lib/store.js'));
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: { hasStore: false, redisPipeline: async () => [] } };
process.env.LENA_KERN_GEHEIMNIS = 'test-geheimnis';
const TL = require(path.join(ROOT, 'lib/trainerLink.js'));
const TF = require(path.join(ROOT, 'lib/trainerFragen.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
let pass = true;
const ok = (l, c) => { if (!c) pass = false; (c ? console.log : console.error)((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const LOGS = []; const echt = console.log; console.log = (...a) => { LOGS.push(a.join(' ')); };
const NR_P = '+49 151 1000001', NR_K = 'whatsapp:+4915110000999';
const tmp = path.join(os.tmpdir(), 'tf-test-' + process.pid + '.json');
fs.writeFileSync(tmp, JSON.stringify({ trainer: [{ name: 'Peter', hash: TL.hashNr(TL.kanon(NR_P)) }] })); process.env.TRAINER_DATEI = tmp; TL.listeNeuLaden();
const JETZT = Date.UTC(2026, 11, 24, 8, 0);
const KUNDEN = [{ id: '101', name: 'Max Muster', nr: '2451', email: 'geheim@x.de', phone: '+49151999' }, { id: '102', name: 'Max Mustermann', nr: '2452', email: 'g2@x.de', phone: '0151' }, { id: '103', name: 'Anna Klein', nr: '3000' }];
const BOGEN = { at: JETZT - 86400000, bogen: { einwilligung: 'ja', gesundheit: { keine: false, beschwerden: [{ name: 'Schulter', seite: 'r' }], beschreibung: 'Impingement GEHEIMTEXT' } } };
const A = { K: {}, kurzvermerk: () => '🟡 Schulter rechts – vorher lesen', trainerZeilen: () => [['Ziele', 'Muskelaufbau'], ['Erfahrung', 'Fortgeschritten'], ['Beschwerden/alte Verletzungen', 'Schulter rechts']] };
const MD = { run: async (cid, name) => {
  if (name === 'vertrag_details') return { ok: true, vertrag: { tarif: 'Premium', beitrag: '29,90 € / Monat', beginn: '2025-01-01', gekuendigt: false, iban: 'DE00SECRET' }, beitragskonto: cid === '103' ? { ausgeglichen: true } : { ausgeglichen: false, offenerBetrag: '59,80 €', offenePosten: 2 } };
  if (name === 'mitglied_ueberblick') return { ok: true, besuche: { diesenMonat: 5, letzte30Tage: 9, letzterBesuch: '23.12.2026' }, termine: { anzahlKommend: 1, naechster: { titel: 'Trainingsplanung', beginn: 'Fr 14:00' } } };
  if (name === 'fitnesstests') return { ok: true, ergebnisse: [{ art: 'Beinpresse', wert: 120, einheit: 'kg', datum: '01.12.2026' }], letzterTest: '01.12.2026', trainingsziel: { ziel: 'Muskelaufbau' } };
  if (name === 'trainingsergebnisse') return { ok: true, letzteEinheit: '22.12.2026', rekorde: [] };
  return null; } };
async function f(von, text, extra) { const g = []; const r = await TF.turn(Object.assign({ from: von, text }, extra || {}), { jetzt: JETZT, suche: async () => KUNDEN, senden: async (to, t) => g.push(t), MD, A, bogen: async () => BOGEN }); return { r, t: g.join('\n') }; }

(async () => {
  process.env.WA_TRAINER_FRAGEN = '';
  let s = await f(NR_P, 'Beiträge von Anna Klein');
  ok('Schalter AUS: nichts', !s.r.handled && !s.t);
  process.env.WA_TRAINER_FRAGEN = '1';
  s = await f(NR_K, 'Beiträge von Anna Klein'); ok('Kunde (nicht in Liste): nie', !s.r.handled && !s.t);
  s = await f('+4915199999999', 'Beiträge von Anna Klein'); ok('Unbekannter: nie', !s.r.handled && !s.t);
  ok('Erkennung: Link-Wunsch bleibt beim Fragebogen-Link', TF.erkenne('Fragebogen 14 Uhr') === null && TF.erkenne('Fragebogen Max morgen') === null && TF.erkenne('hallo') === null && TF.erkenne('Wie geht es dir') === null);
  s = await f(NR_P, 'Beiträge von Anna Klein');
  ok('Beiträge: Status, kein Name der Bank', s.r.handled && /ausgeglichen/.test(s.t) && !/IBAN|DE00/i.test(s.t));
  s = await f(NR_P, 'Offene Beiträge Nr 2451');
  ok('Nr eindeutig: Betrag + Posten', /59,80 €/.test(s.t) && /2 Posten/.test(s.t));
  s = await f(NR_P, 'Ziele von Max Muster');
  ok('Mehrdeutig (Max Muster/Mustermann): nachfragen', s.r.grund === 'auswahl' && /1\)/.test(s.t) && /2\)/.test(s.t) && !/geheim|@|151/i.test(s.t));
  s = await f(NR_P, '2'); ok('Auswahl-Nummer → Antwort zu Kunde 2', s.r.grund === 'antwort' && /Muskelaufbau/.test(s.t));
  s = await f(NR_P, 'und die Beiträge?'); ok('Folgefrage nutzt letzten Kunden', s.r.grund === 'antwort' && /Beiträge/.test(s.t));
  s = await f(NR_P, 'Besuche Nr 2451'); ok('Besuche', /5x diesen Monat/.test(s.t));
  s = await f(NR_P, 'Termine Nr 2451'); ok('Termine', /Trainingsplanung/.test(s.t));
  s = await f(NR_P, 'Kraftwerte Nr 2451'); ok('Training/Kraftwerte', /Beinpresse/.test(s.t));
  s = await f(NR_P, 'Vertrag Nr 2451'); ok('Vertrag ohne Bank', /Premium/.test(s.t) && !/DE00/.test(s.t));
  s = await f(NR_P, 'Anamnese Nr 2451'); ok('Gesundheit AUS: keine Inhalte', /nicht heraus/.test(s.t) && !/Schulter/.test(s.t));
  process.env.WA_TRAINER_GESUNDHEIT = '1';
  s = await f(NR_P, 'Beschwerden Nr 2451'); ok('Gesundheit AN, Detail AUS: Stelle ja, Freitext nein', /Schulter rechts/.test(s.t) && !/GEHEIMTEXT/.test(s.t));
  s = await f(NR_P, 'Anamnese Nr 2451'); ok('Anamnese: Ampel', /🟡/.test(s.t));
  process.env.WA_TRAINER_DETAIL = '1';
  s = await f(NR_P, 'Beschwerden Nr 2451'); ok('Detail AN: Freitext sichtbar', /GEHEIMTEXT/.test(s.t));
  delete process.env.WA_TRAINER_DETAIL;
  s = await f(NR_P, 'Überblick Nr 2451'); ok('Überblick enthält Vertrag+Beiträge+Besuche', /Vertrag/.test(s.t) && /Beiträge/.test(s.t) && /Besuche/.test(s.t));
  s = await f(NR_P, 'Beiträge von Zoe Nixda', null); ok('Name passt auf niemanden → kein Treffer', s.r.grund === 'kein_treffer');
  const alle = LOGS.filter((x) => x.startsWith("[trainer-fragen]")).join("\n");
  ok('Protokoll enthält Kunde-ID + Thema, aber keine Namen/Inhalte/Nummern', /"cid":"101"/.test(alle) && /"thema":"beitraege"/.test(alle) && !/Anna|Muster|Klein|Schulter|59,80|1000001|DE00|geheim/.test(alle.replace(/Muskel/g, '')));
  const KV_LOG = (await KV.lrange('tf:log', 0, -1)).join('\n'); ok('KV-Protokoll ohne Inhalte', KV_LOG.length > 0 && !/Anna|Muster|Schulter|59,80/.test(KV_LOG));
  process.env.TRAINER_FRAGEN_MAX_STUNDE = '3';
  // Limit-Konstanten werden beim Laden gelesen → eigener Lauf
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, ['-e', `process.env.TRAINER_FRAGEN_MAX_STUNDE='2';process.env.WA_TRAINER_FRAGEN='1';process.env.LENA_KERN_GEHEIMNIS='x';
    const P=require('path'),R=${JSON.stringify(ROOT)};const sp=require.resolve(P.join(R,'lib/store.js'));require.cache[sp]={id:sp,filename:sp,loaded:true,exports:{hasStore:false,redisPipeline:async()=>[]}};
    process.env.TRAINER_DATEI=${JSON.stringify(tmp)};const TF=require(P.join(R,'lib/trainerFragen.js'));console.log=()=>{};
    (async()=>{const g=[];let l;for(let i=0;i<3;i++){l=await TF.turn({from:${JSON.stringify(NR_P)},text:'Beiträge Nr 2451'},{jetzt:${JETZT},suche:async()=>[{id:'101',name:'Max Muster',nr:'2451'}],senden:async(t,x)=>g.push(x),MD:{run:async()=>({ok:true,beitragskonto:{ausgeglichen:true}})},A:{},bogen:async()=>null});}
    process.stdout.write(l.grund);})()`], { encoding: 'utf8' });
  ok('Rate-Limit je Stunde greift', r.stdout.trim() === 'limit');
  // ── A-0669: Namenserkennung robuster ──
  const DIR = [{ id: '201', name: 'Sebastian Rumpf', nr: '5001' }, { id: '202', name: 'Kathrin Weidner', nr: '5002' }, { id: '203', name: 'Kathrin Maier', nr: '5003' }];
  async function g2(text, dir) { const gesendet = []; const gefragt = []; const r = await TF.turn({ from: NR_P, text }, { jetzt: JETZT + 1000 * (++zaehl), suche: async (k) => { const q = (k.name || [String(k.nr)]).map((w) => w.toLowerCase()); gefragt.push(q.join(' ')); return (dir || DIR).filter((d) => q.every((w) => d.name.toLowerCase().split(' ').some((h) => h.startsWith(w)))); }, senden: async (to, t) => gesendet.push(t), MD, A, bogen: async () => BOGEN }); return { r, t: gesendet.join('\n'), gefragt }; }
  let zaehl = 0;
  process.env.TRAINER_FRAGEN_MAX_STUNDE = '1000';
  s = await g2('Was kannst du mir zum Kunden Sebastian Rumpf sagen'); ok('A-0669 Satz 1: genau ein Kunde', s.r.handled && s.r.grund === 'antwort' && /Sebastian R\./.test(s.t));
  s = await g2('Zur Kundin Kathrin weidner'); ok('A-0669 Satz 2: klein geschriebener Nachname', s.r.handled && s.r.grund === 'antwort' && /Kathrin W\./.test(s.t));
  s = await g2('zur kundin kathrin weidner'); ok('A-0669 ganz klein nach „Kundin“', s.r.grund === 'antwort' && /Kathrin W\./.test(s.t));
  s = await g2('Was weißt du zu Rumpf'); ok('A-0669 nur Nachname', s.r.grund === 'antwort');
  s = await g2('Zum Kunden Kathrin'); ok('A-0669 mehrdeutig → nachfragen ' + s.r.grund, s.r.grund === 'auswahl' && /1\) Kathrin/.test(s.t));
  s = await g2('Zur Kundin Kathrin Mayer sagen'); ok('A-0669 Nachname leicht falsch → Einzelwörter, Rückfrage statt Raten', ['auswahl', 'kein_treffer'].includes(s.r.grund) && !/Beiträge|Vertrag/.test(s.t));
  s = await g2('Was kannst du mir zum Kunden Unbekannt Niemand sagen'); ok('A-0669 unbekannt → kein Treffer', s.r.grund === 'kein_treffer');
  const k1 = TF.kundeAus('Was kannst du mir zum Kunden Sebastian Rumpf sagen'); ok('kundeAus: Füllwörter und Verb raus', k1.name.join(' ') === 'Sebastian Rumpf');
  const k2 = TF.kundeAus('Zur Kundin Kathrin weidner'); ok('kundeAus: klein geschriebener Nachname nachrangig', k2.name.join(' ') === 'Kathrin Weidner' && k2.sicher.join(' ') === 'Kathrin');
  ok('varianten: erst alle, dann sichere, dann einzeln', JSON.stringify(TF.varianten(k2)) === JSON.stringify([['Kathrin', 'Weidner'], ['Kathrin'], ['Weidner']]));
  ok('Gegenfälle: normale Chat-Sätze keine Trainerfrage', ['Wie sind eure Öffnungszeiten', 'Was kostet die Mitgliedschaft', 'Hallo, ich möchte ein Probetraining buchen', 'Danke dir', 'Kann ich meinen Vertrag kündigen', 'Zum Kunden gehen wir später'].every((x) => TF.erkenne(x) === null));
  ok('Gegenfall: kleine Wörter ohne Anker kein Name', TF.kundeAus('was kannst du mir zu weidner sagen') === null);
  fs.unlinkSync(tmp);
  echt(pass ? 'ALLE GRÜN' : 'FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { echt('FEHLER', e); process.exit(1); });
