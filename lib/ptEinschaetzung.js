'use strict';
/**
 * A-0577 Einschätzung der Ergebnisse nach dem Probetraining: „Dein Gesamtbild“ und eine Note je Wert (Wunsch von Markus, 22.12.2026).
 *
 * HIER werden Schwellen, Texte und Quellen gepflegt. Gerechnet wird auf dem Server, wenn die Seite geöffnet wird (api/pt-ergebnis.js),
 * die Seite (lib/ptErgebnisAnsicht.js) zeigt nur an. Nichts davon wird gespeichert.
 *
 * Regeln für Änderungen:
 *  - Eine Schwelle nur mit Quelle (QUELLEN). Eigene Setzungen sind mit `eigen` gekennzeichnet und gehören von einem Trainer geprüft.
 *  - Fehlt etwas (Alter, Geschlecht, Gewicht vom selben Tag) oder ist ein Wert nicht plausibel: keine Note. Nie raten.
 *  - Unter 18 keine Note für Körperwerte, alle Bereiche gelten nur für Erwachsene.
 *  - Keine Diagnose, kein Heilversprechen, nichts über den Menschen („du bist …“). Arztpraxis nur nennen, wo es fachlich passt.
 *  - tests/pt-einschaetzung-a0577.test.js prüft Grenzwerte, fehlende und extreme Werte, Rundung und Wortwahl.
 */

/** Noten: Wort auf der Karte und Farbgruppe der Seite (gut = grün, neben = bernstein, start = petrol, ohne = grau). */
const STUFEN = {
  sehrgut: { wort: 'Sehr gut', farbe: 'gut' },
  gut: { wort: 'Gut', farbe: 'gut' },
  ausgeglichen: { wort: 'Ausgeglichen', farbe: 'gut' },
  darueber: { wort: 'Etwas darüber', farbe: 'neben' },
  darunter: { wort: 'Unter dem Bereich', farbe: 'neben' },
  feld: { wort: 'Ausbaufähig', farbe: 'neben' },
  spitze: { wort: 'Dein stärkster Wert', farbe: 'start' },
  start: { wort: 'Dein Startwert', farbe: 'start' },
  ohne: { wort: 'Ohne Note', farbe: 'ohne' },
};

/** Schwellen. `plausibel` = [von, bis]: außerhalb gibt es keine Note. */
const BEREICHE = {
  bmi: { plausibel: [12, 60], ab: 18.5, bis: 25, hoch: 30, quellen: ['bmi'] },
  // Je Altersgruppe [ab Alter, Bereich von, Bereich bis (ausschließlich), deutlich darüber ab]. Unter 20 nennt die Studie keinen Bereich.
  kfa: {
    plausibel: [3, 60],
    m: [[60, 13, 25, 30], [40, 11, 22, 28], [20, 8, 20, 25]],
    w: [[60, 24, 36, 42], [40, 23, 34, 40], [20, 21, 33, 39]],
    quellen: ['gallagher'],
  },
  // Skelettmuskeln, Anteil am Gewicht: Durchschnitt laut Studie (38,4 und 30,6 %). `rand` = wie weit daneben noch „Gut“ ist.
  muskel: { plausibel: [15, 60], m: 38, w: 31, rand: 3, quellen: ['janssen'], eigen: 'rand: 3 Prozentpunkte, weil die Messung schwankt' },
  wasser: { plausibel: [30, 75], m: [50, 65], w: [45, 60], alle: [45, 65], quellen: ['wasser'] },
  // Stufe des Geräts: unter 10 ist bei InBody und Tanita im Bereich, ab 13 bei beiden darüber. Dazwischen widersprechen sie sich → keine Note.
  visz: { plausibel: [1, 59], bis: 10, hoch: 13, flaeche: { plausibel: [5, 400], bis: 100 }, quellen: ['inbody', 'tanita'] },
  // Nur Geräte, die in lib/ptErklaerungen.js als Gegenstück genannt sind und ähnlich belastet werden. Keine Norm, nur Vergleich der eigenen Werte.
  kraft: { plausibel: [1, 500], paar: ['Brustpresse', 'Rudern'], verhaeltnis: 2 / 3, quellen: ['paar'], eigen: 'verhaeltnis: ab zwei Dritteln „Ausgeglichen“' },
};

/** Satz auf der Karte je Wert und Ergebnis. {…} sind Platzhalter, `fuelle` ersetzt sie. */
const SAETZE = {
  bmi: {
    im: 'Dein BMI liegt im Orientierungsbereich von 18,5 bis unter 25.',
    darueber: 'Dein BMI liegt etwas über dem Orientierungsbereich von 18,5 bis unter 25. Ob das an Fett oder an Muskeln liegt, zeigt er nicht. Schau deshalb auf Körperfett und Muskelmasse.',
    muskeln: 'Dein BMI liegt über dem Orientierungsbereich, dein Körperfett aber nicht. Das spricht dafür, dass Muskeln einen guten Teil deines Gewichts ausmachen.',
    hoch: 'Dein BMI liegt über dem Orientierungsbereich von 18,5 bis unter 25. Mit regelmäßigem Training kannst du hier in kleinen Schritten viel bewegen. Wenn du Beschwerden hast oder unsicher bist, sprich vor dem Start mit deiner Arztpraxis.',
    darunter: 'Dein BMI liegt unter dem Orientierungsbereich von 18,5 bis unter 25. Für dich geht es eher um Aufbauen als um Abnehmen. War das nicht geplant oder fühlst du dich schlapp, sprich mit deiner Arztpraxis.',
  },
  kfa: {
    im: 'Dein Körperfett liegt im Orientierungsbereich von {von} bis unter {bis} % für {fuer}.',
    darueber: 'Dein Körperfett liegt etwas über dem Orientierungsbereich von {von} bis unter {bis} % für {fuer}. Krafttraining, Ausdauer und passendes Essen helfen dir, wenn du etwas ändern möchtest.',
    hoch: 'Dein Körperfett liegt über dem Orientierungsbereich von {von} bis unter {bis} % für {fuer}. Hier kannst du mit Training und Ernährung am meisten bewegen. Kleine Schritte reichen für den Anfang.',
    darunter: 'Dein Körperfett liegt unter dem Orientierungsbereich von {von} bis unter {bis} % für {fuer}. Weiter senken solltest du es nicht. War das nicht geplant, sprich mit deiner Arztpraxis.',
    // ersetzt „Was kannst du tun?“ aus lib/ptErklaerungen.js, dort geht es ums Senken
    tippDarunter: 'Iss genug und setz beim Training auf Muskelaufbau. Ein Trainer zeigt dir gern, womit du anfängst. Bei Fragen zu deinem Gewicht hilft dir deine Arztpraxis weiter.',
  },
  muskel: {
    hoch: 'Deine Skelettmuskeln machen rund {von} % deines Gewichts aus. Das ist mehr als der Durchschnitt von rund {bis} % bei {fuer}.',
    im: 'Deine Skelettmuskeln machen rund {von} % deines Gewichts aus. Das liegt nah am Durchschnitt von rund {bis} % bei {fuer}.',
    darunter: 'Deine Skelettmuskeln machen rund {von} % deines Gewichts aus. Der Durchschnitt bei {fuer} liegt bei rund {bis} %, mit dem Alter sinkt er. Mit Krafttraining kannst du hier etwas aufbauen.',
  },
  wasser: {
    im: 'Dein Körperwasser liegt im Orientierungsbereich von {von} bis {bis} %{fuer}.',
    darunter: 'Dein Körperwasser liegt unter dem Orientierungsbereich von {von} bis {bis} %{fuer}. Das hängt oft mit dem Körperfett zusammen, weil Fett weniger Wasser enthält als Muskeln. Es heißt nicht, dass du zu wenig trinkst.',
    darueber: 'Dein Körperwasser liegt über dem Orientierungsbereich von {von} bis {bis} %{fuer}. Muskeln enthalten mehr Wasser als Fett, deshalb kommt das bei viel Muskulatur vor.',
  },
  visz: {
    im: 'Dein Wert liegt im Orientierungsbereich unter {bis}.',
    hoch: 'Dein Wert liegt über dem Orientierungsbereich. Bewegung im Alltag, Ausdauer und Krafttraining helfen. Wenn du Beschwerden hast oder unsicher bist, sprich vor dem Start mit deiner Arztpraxis.',
    zwischen: 'Zwischen 10 und 12 ordnen die Hersteller den Wert unterschiedlich ein. Deshalb bekommst du hier keine Note. Ein Trainer schaut gern mit dir drauf.',
  },
  gewicht: { ohne: 'Das Gewicht allein sagt wenig, weil Größe und Muskeln darin nicht zu sehen sind. Deshalb gibt es hier keine Note.' },
  grundumsatz: { ohne: 'Hier gibt es kein Gut oder Schlecht. Der Wert zeigt nur, wie viel Energie dein Körper in Ruhe braucht.' },
  kraft: {
    paar: 'Beim Drücken und Ziehen liegst du nah beieinander: Brustpresse {von} kg, Rudern {bis} kg. Das ist eine gute Basis für den Oberkörper.',
    schwach: 'Verglichen mit deinem Wert {fuer} ist hier noch Luft nach oben. Ein fester Platz im Training lohnt sich.',
    spitze: 'Von allen Geräten in deinem Test hast du hier am meisten geschafft.',
    gewicht: 'Rechnerisch schaffst du hier mehr als dein eigenes Körpergewicht.',
    start: 'Beim nächsten Test vergleichst du dich mit dir selbst und siehst, was dazugekommen ist.',
  },
  ohne: {
    jugend: 'Unter 18 gelten eigene Tabellen. Deshalb gibt es hier keine Note.',
    alter: 'Für dein Alter nennt unsere Quelle keinen Bereich. Deshalb gibt es hier keine Note.',
    angabe: 'Für eine faire Einordnung fehlt uns eine Angabe. Deshalb gibt es hier keine Note. Ein Trainer schaut gern mit dir drauf.',
    unplausibel: 'Dieser Wert wirkt ungewöhnlich. Vielleicht gab es einen Messfehler, deshalb gibt es hier keine Note. Sprich uns im Studio an, dann messen wir noch einmal.',
  },
};

/** Zeile unter der Skala. */
const SKALA = {
  bereich: 'Grün ist der Orientierungsbereich.',
  anteil: 'Skala in Prozent deines Gewichts. ',
  muskel: 'Die Marke zeigt den Durchschnitt. Grün heißt: nah dran oder darüber.',
  visz: 'Grün ist der Orientierungsbereich. Im grauen Teil sind sich die Hersteller nicht einig.',
};

/** Bausteine für „Dein Gesamtbild“. Reihenfolge der Listen = Reihenfolge der Wichtigkeit. */
const GESAMT = {
  titel: { sehrgut: 'Das sieht sehr gut aus', gut: 'Das sieht gut aus', gemischt: 'Gute Basis mit klarem Ziel', viel: 'Ein guter Zeitpunkt zum Loslegen', start: 'Dein Startpunkt steht' },
  staerken: {
    kfa: 'dein Körperfett liegt im Orientierungsbereich',
    muskelTop: 'dein Muskelanteil liegt über dem Durchschnitt',
    muskel: 'dein Muskelanteil liegt im Durchschnitt',
    visz: 'dein Viszeralfett liegt im Orientierungsbereich',
    bmi: 'dein BMI liegt im Orientierungsbereich',
    paar: 'beim Drücken und Ziehen liegen deine Werte nah beieinander',
    gewicht: 'am Gerät {geraet} schaffst du rechnerisch mehr als dein eigenes Körpergewicht',
    spitze: 'das meiste Gewicht hast du am Gerät {geraet} geschafft',
  },
  staerkeVor: 'das bringst du schon mit:',
  ohneStaerke: 'du hast den ersten Schritt gemacht und kennst jetzt deine Werte.',
  felder: { fett: 'beim Körperfett', bauch: 'beim Viszeralfett', gewicht: 'beim Verhältnis von Gewicht zu Größe', muskel: 'beim Muskelaufbau', Rudern: 'beim Ziehen am Rudergerät', Brustpresse: 'beim Drücken an der Brustpresse' },
  feldVor: 'Am meisten Luft nach oben hast du',
  aufbauen: 'Beim Gewicht geht es für dich eher um Aufbauen als um Abnehmen.',
  ohneNote: 'Beim nächsten Test siehst du, was sich verändert hat.',
  ohneFeld: 'Jetzt geht es darum, dranzubleiben und dich langsam zu steigern.',
  schritt: {
    fett: 'Plane zwei feste Krafttage pro Woche ein und dazu Ausdauer an den Cardiogeräten. Möchtest du auch bei der Ernährung ansetzen, sprich uns auf das Ernährungs-Coaching an.',
    muskel: 'Plane zwei feste Krafttage pro Woche an den Biostrength-Geräten ein, für alle großen Muskelgruppen. Fang leicht an und steigere dich langsam.',
    Rudern: 'Nimm Rudern fest in dein Training auf, am besten an zwei Tagen pro Woche zusammen mit den anderen großen Muskelgruppen.',
    Brustpresse: 'Nimm die Brustpresse fest in dein Training auf, am besten an zwei Tagen pro Woche zusammen mit den anderen großen Muskelgruppen.',
    aufbauen: 'Starte mit leichtem Krafttraining an zwei Tagen pro Woche und iss genug dazu. War das niedrige Gewicht nicht geplant, sprich vorher mit deiner Arztpraxis.',
    weiter: 'Plane zwei feste Krafttage pro Woche ein, für alle großen Muskelgruppen, und wiederhole die Messung nach einiger Zeit. So siehst du, was sich tut.',
  },
  trainer: 'Besprich die Einschätzung gern mit deinem Trainer. Er passt alles an dein Ziel an.',
  hinweis: 'Die Noten vergleichen deine Messwerte mit allgemeinen Orientierungsbereichen für Erwachsene. Sie sind keine Diagnose und gelten nicht in der Schwangerschaft. Alter und Geschlecht nehmen wir aus deinen Angaben im Studio.',
  hinweisKraft: 'Für die Kraft an unseren Geräten gibt es keine verlässliche Norm. Deshalb vergleichen wir dort nur deine eigenen Werte miteinander.',
  quellen: ['who'],
};

/** Fundstellen, gelesen am 22.12.2026. Nur für Pflege und Prüfung, nie auf der Seite. */
const QUELLEN = {
  bmi: 'WHO-Einteilung, Österreichisches Gesundheitsportal: https://www.gesundheit.gv.at/leben/ernaehrung/info/bmi.html',
  gallagher: 'Gallagher u. a. 2000, Am J Clin Nutr 72:694–701 (https://pubmed.ncbi.nlm.nih.gov/10966886/). Zahlen abgelesen aus der Tabelle „Body Fat Ranges for Standard Adults“ im Tanita-Handbuch: https://www.garmin.by/upload/manual/Body_Composition_Guide_Tanita_BC_1000.pdf, Seite 3',
  janssen: 'Janssen u. a. 2000, J Appl Physiol 89:81–88, 468 Personen von 18 bis 88 Jahren, Ganzkörper-MRT: Skelettmuskeln 38,4 % (Männer) und 30,6 % (Frauen) des Gewichts: https://pubmed.ncbi.nlm.nih.gov/10904038/',
  wasser: 'Tanita-Handbuch (wie oben), „Total Body Water Percentage“: Frauen 45 bis 60 %, Männer 50 bis 65 %; sinkt mit steigendem Körperfett',
  inbody: 'InBody, Result Sheet Interpretation: Viszeralfett-Stufe unter 10 oder Fläche unter 100 cm²: https://au.inbody.com/result-sheet-interpretation/',
  tanita: 'Tanita-Handbuch (wie oben), „Visceral Fat Rating“: 1 bis 12 im Bereich, 13 bis 59 darüber',
  who: 'WHO-Leitlinie Bewegung 2020 (zwei Krafttage pro Woche): https://pmc.ncbi.nlm.nih.gov/articles/PMC7719906/',
  paar: 'Keine Fundstelle: eigener Vergleich von Drücken und Ziehen, keine Norm. Von einem Trainer gegenlesen lassen.',
};

// ── Rechnen ───────────────────────────────────────────────────────────────────
/** Zahl so, wie die Seite sie zeigt (zwei Nachkommastellen), damit Note und Anzeige nie auseinanderlaufen. Unklar → null. */
function zahl(v) { if (v == null || v === '' || typeof v === 'boolean') return null; const x = Number(v); return Number.isFinite(x) ? Math.round(x * 100) / 100 : null; }
function drin(x, von, bis) { return x != null && x >= von && x <= bis; }
function de(x) { return String(x).replace('.', ','); }
function fuelle(satz, o) { return satz.replace(/\{(\w+)\}/g, (m, k) => (o && o[k] != null ? String(o[k]) : '')); }
function note(stufe, satz, mehr) { return Object.assign({ stufe, wort: STUFEN[stufe].wort, farbe: STUFEN[stufe].farbe, satz }, mehr || {}); }
const ohne = (grund) => note('ohne', SAETZE.ohne[grund]);
/** Skala für die Seite: Zonen als [Ende, Farbgruppe], Marken als Zahlen, `text` steht darunter. */
function skala(von, bis, wert, zonen, marken, text) { return { von, bis, wert, zonen, marken, text: text || SKALA.bereich }; }

/** Magicline-Angabe → 'm' | 'w' | null. Alles andere (auch UNISEX) bleibt offen. */
function geschlechtAus(g) { const s = String(g || '').toUpperCase(); return s === 'MALE' ? 'm' : (s === 'FEMALE' ? 'w' : null); }

/** Anteil am Gewicht in Prozent: direkt aus %, aus kg oder Litern nur mit Gewicht vom selben Tag (dann ganze Zahl, wie auf der Seite). */
function anteil(w, werte) {
  const x = zahl(w.wert); if (x == null) return null;
  if (w.einheit === '%') return x;
  if (w.einheit !== 'kg' && w.einheit !== 'l') return null;
  const g = werte.find((v) => v.key === 'gewicht' && v.einheit === 'kg' && v.datum === w.datum);
  const kg = g ? zahl(g.wert) : null;
  return drin(kg, 30, 300) ? Math.round(x / kg * 100) : null;
}

function bmiNote(w, p) {
  const B = BEREICHE.bmi, x = zahl(w.wert);
  if (!drin(x, B.plausibel[0], B.plausibel[1])) return ohne('unplausibel');
  const sk = { skala: skala(15, 40, x, [[B.ab, 'neben'], [B.bis, 'gut'], [B.hoch, 'neben'], [40, 'mehr']], [B.ab, B.bis, B.hoch]) };
  if (x < B.ab) return note('darunter', SAETZE.bmi.darunter, sk);
  if (x < B.bis) return note('gut', SAETZE.bmi.im, sk);
  if (p.kfa && p.kfa.stufe === 'gut') return note('darueber', SAETZE.bmi.muskeln, Object.assign(x < B.hoch ? {} : { wort: 'Über dem Bereich' }, sk));
  return x < B.hoch ? note('darueber', SAETZE.bmi.darueber, sk) : note('feld', SAETZE.bmi.hoch, sk);
}

function kfaNote(w, p) {
  const B = BEREICHE.kfa, x = w.einheit === '%' ? zahl(w.wert) : null;
  if (!drin(x, B.plausibel[0], B.plausibel[1])) return ohne('unplausibel');
  const zeile = p.geschlecht ? B[p.geschlecht].find((z) => p.alter >= z[0]) : null;
  if (!zeile) return ohne(p.geschlecht ? 'alter' : 'angabe');
  const [ab, von, bis, hoch] = zeile;
  const fuer = (p.geschlecht === 'm' ? 'Männer ' : 'Frauen ') + (ab === 60 ? 'ab 60 Jahren' : 'von ' + ab + ' bis ' + (ab + 19) + ' Jahren');
  const satz = (k) => fuelle(SAETZE.kfa[k], { von, bis, fuer });
  const sk = { skala: skala(von - 8, hoch + 10, x, [[von, 'neben'], [bis, 'gut'], [hoch, 'neben'], [hoch + 10, 'mehr']], [von, bis, hoch]) };
  if (x < von) return note('darunter', satz('darunter'), Object.assign({ tipp: SAETZE.kfa.tippDarunter }, sk));
  if (x < bis) return note('gut', satz('im'), sk);
  return x < hoch ? note('darueber', satz('darueber'), sk) : note('feld', satz('hoch'), sk);
}

function muskelNote(w, p, werte) {
  const B = BEREICHE.muskel, x = anteil(w, werte);
  if (w.art !== 'skelett' || !p.geschlecht || x == null) return ohne('angabe');   // „Muskelmasse“ ohne Zusatz zählt je nach Gerät auch Organe mit
  if (!drin(x, B.plausibel[0], B.plausibel[1])) return ohne('unplausibel');
  const mitte = B[p.geschlecht], von = mitte - B.rand, bis = mitte + B.rand;
  const satz = (k) => fuelle(SAETZE.muskel[k], { von: de(x), bis: mitte, fuer: p.geschlecht === 'm' ? 'Männern' : 'Frauen' });
  const sk = { skala: skala(mitte - 15, mitte + 15, x, [[von, 'neben'], [mitte + 15, 'gut']], [mitte], SKALA.anteil + SKALA.muskel) };
  if (x < von) return note('feld', satz('darunter'), sk);
  return x > bis ? note('sehrgut', satz('hoch'), sk) : note('gut', satz('im'), sk);
}

function wasserNote(w, p, werte) {
  const B = BEREICHE.wasser, x = anteil(w, werte);
  if (x == null) return ohne('angabe');
  if (!drin(x, B.plausibel[0], B.plausibel[1])) return ohne('unplausibel');
  const [von, bis] = B[p.geschlecht || 'alle'];
  const satz = (k) => fuelle(SAETZE.wasser[k], { von, bis, fuer: p.geschlecht ? (p.geschlecht === 'm' ? ' für Männer' : ' für Frauen') : ' für Erwachsene' });
  const sk = { skala: skala(von - 10, bis + 10, x, [[von, 'neben'], [bis, 'gut'], [bis + 10, 'neben']], [von, bis], (w.einheit === '%' ? '' : SKALA.anteil) + SKALA.bereich) };
  if (x < von) return note('darunter', satz('darunter'), sk);
  return x > bis ? note('darueber', satz('darueber'), sk) : note('gut', satz('im'), sk);
}

function viszNote(w) {
  const B = BEREICHE.visz, x = zahl(w.wert);
  if (/^cm(²|2)$/.test(w.einheit || '')) {
    const F = B.flaeche;
    if (!drin(x, F.plausibel[0], F.plausibel[1])) return ohne('unplausibel');
    const sf = { skala: skala(0, 200, x, [[F.bis, 'gut'], [200, 'neben']], [F.bis]) };
    return x < F.bis ? note('gut', fuelle(SAETZE.visz.im, { bis: F.bis + ' cm²' }), sf) : note('feld', SAETZE.visz.hoch, sf);
  }
  if (w.einheit) return ohne('angabe');
  if (!drin(x, B.plausibel[0], B.plausibel[1])) return ohne('unplausibel');
  const sk = { skala: skala(1, 20, x, [[B.bis, 'gut'], [B.hoch, 'offen'], [20, 'neben']], [B.bis, B.hoch], SKALA.visz) };
  if (x < B.bis) return note('gut', fuelle(SAETZE.visz.im, { bis: B.bis }), sk);
  return x < B.hoch ? note('ohne', SAETZE.visz.zwischen, sk) : note('feld', SAETZE.visz.hoch, sk);
}

function koerperNoten(werte, p) {
  const kfa = werte.find((w) => w.key === 'kfa');
  const mit = Object.assign({ kfa: kfa && p.alter >= 18 ? kfaNote(kfa, p) : null }, p);
  const je = { bmi: bmiNote, kfa: kfaNote, muskel: muskelNote, wasser: wasserNote, visz: viszNote };
  return werte.map((w) => {
    if (w.key === 'gewicht' || w.key === 'grundumsatz') return note('ohne', SAETZE[w.key].ohne);
    if (!Object.prototype.hasOwnProperty.call(je, w.key)) return null;
    if (p.alter == null) return ohne('angabe');
    return p.alter < 18 ? ohne('jugend') : je[w.key](w, mit, werte);
  });
}

function kraftNoten(kraft, koerper) {
  const B = BEREICHE.kraft, wert = (k) => { const x = (k.einheit || 'kg') === 'kg' ? zahl(k.wert) : null; return drin(x, B.plausibel[0], B.plausibel[1]) ? x : null; };
  const gueltig = kraft.filter((k) => wert(k) != null);
  const top = gueltig.length > 1 ? gueltig.reduce((a, b) => (wert(b) > wert(a) ? b : a)) : null;
  const [a, b] = B.paar.map((n) => gueltig.find((k) => k.name === n));
  const paar = a && b && a.datum === b.datum ? { klein: wert(a) < wert(b) ? a : b, gross: wert(a) < wert(b) ? b : a } : null;
  const eben = paar ? wert(paar.klein) / wert(paar.gross) >= B.verhaeltnis : false;
  return kraft.map((k) => {
    const x = wert(k); if (x == null) return ohne('unplausibel');
    const g = koerper.find((w) => w.key === 'gewicht' && w.einheit === 'kg' && w.datum === k.datum), kg = g ? zahl(g.wert) : null;
    const mehr = { ueberGewicht: drin(kg, 30, 300) && x > kg };
    const S = SAETZE.kraft, dazu = mehr.ueberGewicht ? ' ' + S.gewicht : '';
    if (paar && eben && (k === a || k === b)) return note('ausgeglichen', fuelle(S.paar, { von: de(wert(a)), bis: de(wert(b)) }) + dazu, mehr);
    if (paar && !eben && k === paar.klein) return note('feld', fuelle(S.schwach, { fuer: paar.gross.name === 'Rudern' ? 'beim Rudern' : 'an der Brustpresse' }) + dazu, mehr);
    if (k === top) return note('spitze', S.spitze + dazu, mehr);
    return note('start', (mehr.ueberGewicht ? S.gewicht + ' ' : '') + S.start, mehr);
  });
}

// ── Gesamtbild ────────────────────────────────────────────────────────────────
function gross(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

function gesamtbild(vorname, kraft, kn, werte, wn) {
  const G = GESAMT, je = {};
  werte.forEach((w, i) => { if (wn[i]) je[w.key] = wn[i].stufe; });
  const ist = (key, ...stufen) => stufen.includes(je[key]);

  // Stärken: höchstens zwei, möglichst eine vom Körper und eine von der Kraft
  const koerper = [], stark = [];
  if (ist('kfa', 'gut')) koerper.push(G.staerken.kfa);
  if (ist('muskel', 'sehrgut')) koerper.push(G.staerken.muskelTop);
  if (ist('visz', 'gut')) koerper.push(G.staerken.visz);
  if (ist('bmi', 'gut') && !ist('kfa', 'darueber', 'feld', 'darunter')) koerper.push(G.staerken.bmi);
  if (ist('muskel', 'gut')) koerper.push(G.staerken.muskel);
  const finde = (f) => { const i = kn.findIndex(f); return i < 0 ? '' : kraft[i].name; };
  if (kn.some((n) => n.stufe === 'ausgeglichen')) stark.push(G.staerken.paar);
  const ueber = finde((n) => n.ueberGewicht), top = finde((n) => n.stufe === 'spitze');
  if (ueber) stark.push(fuelle(G.staerken.gewicht, { geraet: ueber }));
  else if (top) stark.push(fuelle(G.staerken.spitze, { geraet: top }));
  const staerken = (stark.length ? koerper.slice(0, 1).concat(stark) : koerper).slice(0, 2);

  // Entwicklungsfelder: Fett, Bauch und BMI sind EIN Thema
  const aufbauen = ist('bmi', 'darunter') || ist('kfa', 'darunter');
  const felder = [];
  if (!aufbauen) {
    if (ist('kfa', 'feld', 'darueber')) felder.push('fett');
    else if (ist('visz', 'feld')) felder.push('bauch');
    else if (ist('bmi', 'feld', 'darueber') && !ist('kfa', 'gut')) felder.push('gewicht');
  }
  if (ist('muskel', 'feld')) felder.push('muskel');
  const schwach = finde((n) => n.stufe === 'feld');
  if (schwach) felder.push(schwach);

  const bewertet = ['bmi', 'kfa', 'muskel', 'visz'].filter((k) => je[k] && je[k] !== 'ohne').length + (kn.some((n) => n.stufe === 'ausgeglichen' || n.stufe === 'feld') ? 1 : 0);
  let titel = 'start';
  if (aufbauen || !bewertet) titel = 'start';
  else if (!felder.length) titel = bewertet >= 2 && ist('kfa', 'gut') ? 'sehrgut' : 'gut';
  else titel = koerper.length || kn.some((n) => n.stufe === 'ausgeglichen') ? 'gemischt' : 'viel';

  const name = String(vorname || '').trim(), anrede = (s) => (name ? name + ', ' + s : gross(s));
  const saetze = [staerken.length ? anrede(G.staerkeVor) + ' ' + gross(staerken.join(', und ')) + '.' : anrede(G.ohneStaerke)];
  if (aufbauen) saetze.push(G.aufbauen);
  const f2 = felder.slice(0, aufbauen ? 1 : 2).map((f) => G.felder[f]);
  if (f2.length) saetze.push(G.feldVor + ' ' + f2.join(' und ') + '.');
  else if (!aufbauen) saetze.push(bewertet ? G.ohneFeld : G.ohneNote);

  const erst = aufbauen ? 'aufbauen' : (felder[0] || 'weiter');
  return {
    titel: G.titel[titel], art: titel, saetze, schritt: G.schritt[erst === 'bauch' || erst === 'gewicht' ? 'fett' : erst], trainer: G.trainer,
    hinweise: (werte.length ? [G.hinweis] : []).concat(kraft.length ? [G.hinweisKraft] : []),
  };
}

/**
 * daten = Inhalt der Ergebnisseite (lib/ptErgebnisse.js seitenDaten), person = { alter, geschlecht: 'm'|'w'|null }.
 * → { gesamt, kraft: [Note je Gerät], koerper: [Note je Wert] } in derselben Reihenfolge wie die Werte | null ohne Werte.
 */
function einschaetzen(daten, person) {
  const kraft = (daten && daten.kraft) || [], werte = (daten && daten.koerper && daten.koerper.werte) || [];
  if (!kraft.length && !werte.length) return null;
  const alter = person && Number.isInteger(person.alter) ? person.alter : null;
  const p = { alter, geschlecht: person && (person.geschlecht === 'm' || person.geschlecht === 'w') ? person.geschlecht : null };
  const kn = kraftNoten(kraft, werte), wn = koerperNoten(werte, p);
  const gesamt = gesamtbild(daten.vorname, kraft, kn, werte, wn);
  kn.forEach((n) => { delete n.ueberGewicht; });
  return { gesamt, kraft: kn, koerper: wn };
}

module.exports = { einschaetzen, geschlechtAus, STUFEN, BEREICHE, SAETZE, GESAMT, QUELLEN };
