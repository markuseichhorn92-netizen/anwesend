'use strict';
// A-0514 „Lena weiß, was an den Terminals steht“ – Terminal-Wissen (lib/terminalWissen), Anbindung an die Wissenssuche
// (lib/finn/knowledge), Werkzeug studio_wissen (waAgent) und Sätze in lib/data/lena-wissen.json.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;
delete process.env.LENA_WLAN_PASSWORT; delete process.env.LENA_TERMINAL_WISSEN;
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Synthetische Terminal-Inhalte (Aufbau wie inhalte.json) – kein Zugriff auf Geräte oder Server.
const INHALTE = {
  faqThemen: [{ id: 'studio', titel: { de: 'Zeiten & Anfahrt' } }, { id: 'apps', titel: { de: 'Check-in & Apps' } }],
  start: { infoKasten: { de: 'Kostenlose Parkplätze direkt am Studio' }, unterzeile: { de: 'Technogym-Training mit Betreuung in Trier-Feyen' } },
  wlan: {
    ssid: 'Fit-Inn Mitglieder', lead: { de: 'Kostenloses WLAN für dein Training – ohne Passwort.' },
    schritte: [
      { titel: { de: 'WLAN-Einstellungen öffnen' }, text: { de: 'Am Handy unter Einstellungen → WLAN.' } },
      { titel: { de: '„Fit-Inn Mitglieder“ wählen' }, text: { de: 'Ohne Passwort – oder den QR-Code scannen.' } },
      { titel: { de: 'Nutzungsbedingungen bestätigen' }, text: { de: 'Haken setzen und „Jetzt verbinden“ tippen.' } },
    ],
    qrText: { de: 'Mit der Handy-Kamera scannen.' }, hilfe: { de: 'Keine Anmeldeseite? VPN kurz ausschalten.' }, recht: { de: 'Mit dem Verbinden akzeptierst du die Nutzungsbedingungen.' },
    passwort: 'GEHEIM-NIE-IN-DER-ANTWORT', psk: 'AUCH-GEHEIM', kioskNetz: 'Kiosk-WLAN-intern',   // dürfen nie übernommen werden
  },
  zeiten: {
    woche: { 1: [['09:30', '13:00'], ['15:00', '21:30']], 2: [['09:30', '13:00'], ['15:00', '21:30']], 3: [['09:30', '13:00'], ['15:00', '21:30']], 4: [['09:30', '13:00'], ['15:00', '21:30']], 5: [['09:30', '13:00'], ['15:00', '21:30']], 6: [['13:00', '18:00']], 0: [['09:00', '15:00']] },
    ausnahmen: [{ titel: { de: 'Weihnachten & Neujahr' }, tage: { '2026-12-31': { zeiten: [['10:00', '13:00']], text: { de: 'Silvester' } }, '2027-01-01': { zeiten: [], text: { de: 'Neujahr' } } } }],
  },
  faq: [
    { thema: 'apps', f: { de: 'Gibt es WLAN?' }, a: { de: 'Ja, kostenlos und ohne Passwort: „Fit-Inn Mitglieder“. Die Anleitung findest du unter WLAN.' } },
    { thema: 'studio', f: { de: 'Wo kann ich parken?' }, a: { de: 'Kostenlose Parkplätze gibt es direkt am Studio.' } },
    { thema: 'studio', f: { de: 'Böse Zeile' }, a: { de: 'Das Heim-WLAN heißt Fritzbox und das Passwort: hunter2' } },   // wird gesperrt
  ],
  kacheln: [{ titel: { de: 'Training' } }, { titel: { de: 'Shop' } }],
  shop: { an: true, kategorien: [{ titel: { de: 'Protein' } }], paket: { an: true, stufen: [{ ab: 3, prozent: 5 }, { ab: 5, prozent: 10 }], ohne: { de: 'ohne Whey & Sets' } } },
  rechtliches: { datenschutz: { de: 'Dieses Terminal speichert nichts über dich.' } },
};
const PAKET = { geraete: [{ id: 'legpress', gruppe: 'biostrength', name: 'Beinpresse', geraet: 'Leg Press Biostrength', wofuer: 'Oberschenkel und Po', einstellen: 'Rückenlehne so, dass die Knie rechtwinklig sind.', ausfuehrung: 'Platte wegdrücken.', fehler: ['Knie durchdrücken'] }] };
const ERN = { kategorien: [{ id: 'abnehmen', titel: 'Abnehmen', anzahl: 1 }], hinweis: 'Keine individuelle Beratung.', tipps: [{ titel: 'Eiweiß verteilen', text: 'Zu jeder Mahlzeit eine Eiweißquelle.' }],
  rezepte: [{ slug: 'oats', titel: 'Protein-Overnight-Oats', kurz: 'Abends vorbereiten.', zeit: 5, portionen: 1, veg: 'vegetarisch', naehr: { kcal: 435, eiweiss: 29 }, zutaten: ['50 g Haferflocken'] }],
  partner: { shake: { text: 'Proteinshake frisch an der Theke.', marke: 'Inkospor PRO 80', sorten: ['Vanille'], preise: [['Shake vor Ort', '2,50 €']] } } };

(async () => {
  const TW = require('../lib/terminalWissen');
  const ex = TW.exportieren({ inhalte: INHALTE, paket: PAKET, ernaehrung: ERN });
  const byId = (id) => ex.docs.find((d) => d.id === id);
  const alles = JSON.stringify(ex.docs);

  // ── 1) WLAN: Schritte und Netzname vollständig, kein Passwort, keine Technik-Netze ──
  const w = byId('terminal:wlan');
  ok(w && /Fit-Inn Mitglieder/.test(w.body), '1.1 WLAN-Dokument nennt das Netz „Fit-Inn Mitglieder“');
  ok(/1\. WLAN-Einstellungen öffnen/.test(w.body) && /2\. .*Fit-Inn Mitglieder.* wählen/.test(w.body) && /3\. Nutzungsbedingungen bestätigen/.test(w.body), '1.2 alle Schritte stehen drin');
  ok(/ohne Passwort/i.test(w.body) && /VPN/.test(w.body) && /Jetzt verbinden/.test(w.body), '1.3 „ohne Passwort“, Problemhilfe VPN und „Jetzt verbinden“');
  ok(alles.indexOf('GEHEIM') < 0, '1.4 Passwort-Felder des Terminals werden nie übernommen');
  ok(!/Kiosk-WLAN|Fritzbox|hunter2|Heim-WLAN/i.test(alles), '1.5 keine Technik-/Mitarbeiter-/Heim-WLANs, keine Zugangsdaten');
  ok(!ex.docs.some((d) => /Böse Zeile/.test(d.title)), '1.6 FAQ mit Passwort/Heim-WLAN wird komplett gesperrt');
  ok(byId('terminal:faq:0') && /ohne Passwort/.test(byId('terminal:faq:0').body), '1.7 der Satz „ohne Passwort: „Fit-Inn…“ der WLAN-FAQ bleibt erhalten (kein Fehlalarm)');
  ok(TW.unbedenklich('Passwort: „Fit-Inn Mitglieder“') && !TW.unbedenklich('Passwort: abc12345') && !TW.unbedenklich('WLAN Kennwort=geheim1') && !TW.unbedenklich('Zugang über 192.168.1.5') && !TW.unbedenklich('UniFi Controller'), '1.8 Sperrliste trifft Zugangsdaten, nicht den offenen Hinweis');

  // ── 2) Zeiten: genau die Terminal-Zeiten, nichts erfunden ──
  const z = byId('terminal:zeiten').body;
  ok(/Montag–Freitag: 9:30–13:00 Uhr und 15:00–21:30 Uhr/.test(z) && /Samstag: 13:00–18:00 Uhr/.test(z) && /Sonntag: 9:00–15:00 Uhr/.test(z), '2.1 Regelzeiten wie am Terminal');
  ok(/31\.12\. Silvester: 10:00–13:00 Uhr/.test(z) && /01\.01\. Neujahr: geschlossen/.test(z), '2.2 Feiertage wie am Terminal');
  ok(/live/.test(z) && /Vorrang/.test(z), '2.3 Hinweis: Live-Zeiten aus Magicline haben Vorrang');
  const uhrzeiten = (z.match(/\d{1,2}:\d{2}/g) || []);
  ok(uhrzeiten.every((t) => ['9:30', '13:00', '15:00', '21:30', '18:00', '9:00', '10:00'].indexOf(t) >= 0), '2.4 keine erfundenen Uhrzeiten: ' + uhrzeiten.join(','));

  // ── 3) übrige Themen ──
  ok(/Kostenlose Parkplätze/.test(byId('terminal:anfahrt').body) && /Auf Hirtenberg 8/.test(byId('terminal:anfahrt').body), '3.1 Anfahrt/Parken');
  ok(/Rückenlehne so, dass die Knie rechtwinklig/.test(byId('terminal:geraet:legpress').body), '3.2 Geräte-Hilfe');
  ok(/Haferflocken/.test(byId('terminal:rezept:oats').body) && /435 kcal/.test(byId('terminal:rezept:oats').body), '3.3 Rezept mit Zutaten + Nährwerten');
  ok(/2,50 €/.test(byId('terminal:shake').body), '3.4 Proteinshake-Preis');
  ok(/ab 3 Produkten 5 %/.test(byId('terminal:shop').body) && /Gekauft wird nicht am Terminal/.test(byId('terminal:shop').body), '3.5 Shop-Hinweis ohne Kauf am Terminal');
  ok(ex.docs.every((d) => d.id && d.title && d.body && d.body.length <= 2800 && d.id.indexOf('terminal:') === 0), '3.6 jedes Dokument hat Id/Titel/Text, begrenzt');
  ok(ex.docs.length === new Set(ex.docs.map((d) => d.id)).size, '3.7 Ids eindeutig');

  // ── 4) Wissenssuche: Terminal-Quelle, WLAN-Frage findet die Schritte ──
  const K = require('../lib/finn/knowledge');
  ok(TW.SEED.docs.length > 80, '4.1 Stand im Bild enthält die Terminal-Dokumente (' + TW.SEED.docs.length + ')');
  const hits = await K.search('Wie komme ich ins WLAN im Studio?', 3, { chars: 3000 });
  ok(hits.some((h) => h.source === 'terminal' && /Fit-Inn Mitglieder/.test(h.snippet) && /Jetzt verbinden/.test(h.snippet)), '4.2 WLAN-Frage → Terminal-Dokument mit Netz und Schritten unter den Top 3: ' + hits.map((h) => h.title).join(' | '));
  const h2 = await K.search('Gibt es ein WLAN-Passwort?', 4, { chars: 3000 });
  ok(h2.some((h) => /ohne Passwort|kein Passwort/i.test(h.snippet)), '4.3 Passwort-Frage → „ohne Passwort“');
  ok(!h2.some((h) => /GEHEIM|psk/i.test(h.snippet)), '4.4 kein Zugangswert in den Treffern');
  const h3 = await K.search('Habt ihr ein Rezept mit Haferflocken?', 3, { chars: 3000 });
  ok(h3.some((h) => h.source === 'terminal' && /Haferflocken/.test(h.snippet)), '4.5 Rezept-Frage → Terminal-Rezept');
  const h4 = await K.search('Wie stelle ich die Beinpresse richtig ein?', 3, { chars: 3000 });
  ok(h4.some((h) => /Rückenlehne so, dass die Knie/.test(h.snippet)), '4.6 Geräte-Frage → Geräte-Hilfe');
  const h5 = await K.search('Habt ihr an Silvester auf?', 3, { chars: 3000 });
  ok(h5.some((h) => /Silvester[^|;.]*10:00–13:00/.test(h.snippet)), '4.7 Silvester-Frage → Terminal-Zeiten');
  const h6 = await K.search('Welche Prämien bekomme ich für meine Punkte?', 3, { chars: 3000 });
  ok(h6.some((h) => /Polar H9/.test(h.snippet)), '4.8 Prämien-Frage → Punkte/Prämien');
  const regel = (await K.docs()).find((d) => d.id === 'terminal:wlan-regel');
  ok(regel && /Mitarbeiter-, Kiosk-, Verwaltungs- und Heim-WLANs/.test(regel.body), '4.9 Regeldokument: Technik-WLANs werden nie genannt');

  // ── 5) Passwort-Regel mit Schalter ──
  ok(TW.wlanRegel() === 'mitglied' && /kein Passwort/.test(TW.wlanRegelSatz()), '5.1 Standard: Studio-WLAN hat kein Passwort');
  process.env.LENA_WLAN_PASSWORT = 'aus';
  ok(TW.wlanRegel() === 'aus' && /nennt Lena nie/.test(TW.wlanRegelSatz()), '5.2 Schalter „aus“: Zugangsdaten nie nennen');
  process.env.LENA_WLAN_PASSWORT = 'quatsch';
  ok(TW.wlanRegel() === 'mitglied', '5.3 ungültiger Wert fällt auf den Standard');
  delete process.env.LENA_WLAN_PASSWORT;

  // ── 6) Schalter + KV-Abgleich ──
  process.env.LENA_TERMINAL_WISSEN = '0'; TW._reset();
  ok((await TW.docs()).length === 0 && TW.docsSync().length === 0, '6.1 LENA_TERMINAL_WISSEN=0 schaltet ab');
  delete process.env.LENA_TERMINAL_WISSEN; TW._reset();
  const KV = require('../lib/finn/kv');
  const store = {}; const g0 = KV.getJSON, s0 = KV.set;
  KV.getJSON = async (k) => (store[k] === undefined ? null : store[k]); KV.set = async (k, v) => { store[k] = v; return true; };
  try {
    const r1 = await TW.sync({ inhalte: INHALTE, paket: PAKET, ernaehrung: ERN });
    ok(r1.geaendert === true && r1.n === ex.docs.length && store[TW.KEY].docs.length === ex.docs.length, '6.2 Abgleich schreibt den neuen Stand');
    const r2 = await TW.sync({ inhalte: INHALTE, paket: PAKET, ernaehrung: ERN });
    ok(r2.geaendert === false, '6.3 unveränderter Stand wird nicht noch einmal geschrieben');
    const neu = JSON.parse(JSON.stringify(INHALTE)); neu.wlan.schritte[2].text.de = 'NEUER-TEXT Haken setzen.';
    const r3 = await TW.sync({ inhalte: neu, paket: PAKET, ernaehrung: ERN });
    ok(r3.geaendert === true, '6.4 geänderter Terminal-Text wird erkannt');
    TW._reset();
    const kvDocs = await TW.docs();
    ok(kvDocs.some((d) => /NEUER-TEXT/.test(d.body)) && kvDocs.length === ex.docs.length, '6.5 Lena liest nach dem Abgleich den neuen Stand (KV ersetzt die Datei)');
  } finally { KV.getJSON = g0; KV.set = s0; TW._reset(); }

  // ── 7) WhatsApp: Werkzeug studio_wissen + Regeln im Prompt ──
  const WA = require('../lib/waAgent');
  ok(WA.activeTools({}).some((t) => t.name === 'studio_wissen') && WA.INFO_TOOLS.indexOf('studio_wissen') >= 0, '7.1 Werkzeug studio_wissen ist aktiv und ein Auskunfts-Werkzeug');
  const r = await WA.execInfoTool('m-test', 'studio_wissen', { frage: 'WLAN Studio verbinden' }, {});
  ok(r.ok && r.auszuege.some((a) => /Fit-Inn Mitglieder/.test(a.text) && /Jetzt verbinden/.test(a.text)), '7.2 WhatsApp-Lena bekommt die WLAN-Schritte über studio_wissen');
  ok(!/GEHEIM|psk\b/i.test(JSON.stringify(r)), '7.3 keine Zugangsdaten im Werkzeug-Ergebnis');
  const leer = await WA.execInfoTool('m-test', 'studio_wissen', { frage: 'qqqq xxxx' }, {});
  ok(leer.ok === false && /nichts Belegtes/.test(leer.message), '7.4 ohne Beleg: ehrliche Antwort statt Erfindung');
  const sys = WA.buildSys({}, '', '', false, false);
  ok(/studio_wissen/.test(sys) && /Mitarbeiter-, Kiosk-, Verwaltungs- und Heim-WLANs/.test(sys), '7.5 Systemtext: Werkzeug + WLAN-Regel');

  // ── 8) feste Sätze in lena-wissen.json (immer im Prompt) ──
  const LW = require('../lib/lenaWissen'); const zeilen = (await LW.zeilen()).join('\n');
  ok(/Fit-Inn Mitglieder[^\n]*OHNE Passwort/.test(zeilen) && /Jetzt verbinden/.test(zeilen), '8.1 WLAN-Schritte stehen fest im Prompt-Wissen');
  ok(/nie ein Passwort/.test(zeilen) && /Mitarbeiter-, Kiosk-, Verwaltungs- und Heim-WLANs/.test(zeilen), '8.2 Regel: nie Passwort/Technik-WLANs');
  ok(/52-Wochen-Tarif: 9 € statt 12 €/.test(zeilen), '8.3 Ermäßigung wie am Terminal');
  ok(LW.SEED.every((e) => String(e.text).length <= 300) && LW.SEED.filter((e) => !e.schalter || (process.env[e.schalter] && process.env[e.schalter] !== '0')).length === (await LW.eintraege()).length, '8.4 alle Sätze ≤ 300 Zeichen und werden geladen (nichts still verworfen)');

  console.log('terminal-wissen-a0514: ' + n + ' Prüfungen ok');
})().catch((e) => { console.error(e); process.exit(1); });
