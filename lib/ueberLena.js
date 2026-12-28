'use strict';
// A-0458 (Markus 18.12.2026, Sprachnachricht): „… dass jemand, also ich sage mal eine Über-Lena, nochmal kontrolliert,
// ob die Nachricht an den Kunden auch so versendet werden kann oder ob es noch Abänderungen geben soll, bevor die
// Nachricht verschickt wird – versprochen wird, eingehalten wird und passt."
// Anlass: Lena schrieb „Plan ist fertig" / „Plan kommt per E-Mail" ohne Eintrag (Adrian, Edina, Carolin) und fragte
// nach einem Danke ohne Anlass den E-Mail-Code ab. A-0456 stoppt gezielt Plan-Behauptungen; die Über-Lena ist die
// allgemeine Schicht darüber: JEDE frei formulierte Lena-Nachricht wird vor dem Versand von einem eigenen Modellaufruf
// gegen den Beleg geprüft – welche Werkzeuge in diesem Durchlauf wirklich gelaufen sind und was sie geliefert haben.
//
// Prüfpunkte: (a) Versprechen/Erfolgsmeldungen durch Werkzeug-Beleg gedeckt, (b) Studio-Fakten, (c) nichts erfunden,
// keine Diagnose, keine fremden Daten, (d) Ton/Fit-Inn-Regeln, (e) passt zur Frage.
// Ergebnis: OK → senden · KORRIGIEREN → überarbeitete Fassung senden · STOPP → ehrliche Kurzantwort + Team-Notiz.
//
// Schalter WA_UEBERLENA: aus (Standard) | beobachten (prüft + protokolliert, ändert nie etwas) | an (greift ein).
// Gilt nur innerhalb eines Mitglieder-Durchlaufs (waAssistant.handleInbound → WhatsApp, Website-, Portal-Chat);
// Skripte und Team-Antworten sind nie betroffen. Wirft nie. Protokoll ohne Gesundheitswerte (KV ul:log:<Tag>, 30 Tage).

const MODI = ['aus', 'beobachten', 'an'];
function modus() { const m = String(process.env.WA_UEBERLENA || 'aus').trim().toLowerCase(); return MODI.indexOf(m) >= 0 ? m : 'aus'; }
function zeitMs() { const n = Number(process.env.WA_UEBERLENA_MS); return n > 0 ? Math.max(50, Math.min(15000, n)) : 6000; }
// Feste Code-Texte (Autor „System") nur als Stichprobe – sie ändern sich nie, geprüft wird nur fürs Protokoll.
function stichprobe() { const v = process.env.WA_UEBERLENA_STICHPROBE; const n = Number(v); return v !== undefined && v !== '' && isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.1; }

const LOG_KEY = (tag) => 'ul:log:' + tag;
const LOG_TTL = 30 * 86400;
const LOG_MAX = 3000;
const TURN_MAX_MS = 5 * 60000;

// A-0462: Werte-Werkzeuge (lib/waMitgliedsdaten) liefern lange Listen – ihr Beleg bleibt für die Prüfung vollständig
// (18.12. 20:56: bei 900 Zeichen sah die Über-Lena nur den ersten Test und hielt Markus' Kraftwerte für falsch).
const WERTE_WERKZEUGE = ['messwerte', 'fitnesstests', 'trainingsplan_details', 'trainingsergebnisse', 'gesundheitsangaben', 'koerperanalyse_verlauf', 'trainingsverlauf', 'mitglied_ueberblick', 'vertrag_details', 'gesamtbild'];   // A-0683: gesamtbild liefert Werte – gekürzter Beleg ließ echte Messwerte als „unbelegt“ streichen
// A-0468: Live-Daten (Vertrag, Termine, Besuche) und Selbstbedienungs-Links sind Belege, die nicht vom Modell-Werkzeug kommen.
const LANGE_BELEGE = ['live_daten', 'selbstservice_link', 'foto_ansehen'];   // A-0472: Bildinhalt vollständig als Beleg
// A-0497: bei WA_ALARM_SPAREN=1 bekommt das Mitglied eine freundliche Ersatzantwort OHNE Team-Versprechen (Lena bleibt im Gespräch, A-0483-Regel).
const ERSATZ_TEXT = 'Da möchte ich dir nichts Falsches sagen – magst du mir kurz in anderen Worten schreiben, worum es dir genau geht? Dann schaue ich noch einmal genau hin. Wenn du lieber mit jemandem aus dem Team sprechen möchtest, schreib mir einfach „Team“. 🙏';
function stoppText() { return require('./alarmSparen').on() ? ERSATZ_TEXT : STOPP_TEXT; }
const STOPP_TEXT = 'Da möchte ich dir nichts Falsches sagen – ich kläre das kurz mit dem Team, und wir melden uns hier bei dir. 🙏';

// Studio-Fakten für die Prüfung (Stand 18.12.2026, Quelle: Markus' Angaben „Fit-Inn Basisdaten").
// Bewusst knapp: alles, was Lena häufig falsch machen könnte. Öffnungszeiten kommen live aus Magicline dazu.
const FAKTEN = [
  'Fit-Inn Trier, Auf Hirtenberg 8, 54296 Trier-Feyen. Telefon für Kunden: 0651 308524.',
  'Angebot: Technogym-Gerätetraining mit Betreuung (Biostrength, Biocircuit, Artis, Cardio: Laufband, Fahrrad, Liegerad, Crosstrainer, Rudergerät, Climb, Skill Up), Freihantelbereich, Matten-Bereich hinter der Theke, Stoffwechselanalyse (uvida-Atemgasanalyse) 99 €, Stoffwechsel-Coaching 199 € (A-0465, Markus 18.12.2026), Personal Training über Trainer David, Fit-Inn-App mit Punkten, Shop shop.fit-inn-trier.de mit Supplements.',
  'Gibt es NICHT: Kurse (Steffi bietet privat Kurse an – kein Fit-Inn-Angebot), Sauna/Wellness, Rehasport, Physiotherapie, Wertgutscheine für Mitgliedschaft/Studio (nur Shop-Gutschein 10/25/50/100 €).',
  'Tarife: 104 Wochen 9 €/Woche, 52 Wochen 12 €/Woche, 4 Wochen 15 €/Woche, Aktivierungsgebühr 39 €. Schülertarif nur bei 52 Wochen. Kündigungsfrist nach der Erstlaufzeit 4 Wochen. Abschluss vor Ort nach dem Probetraining oder online.',
  // A-0687/A-0689 (Markus 24.12.2026): Tarifwechsel. Nicht erfinden: Fristen, Kündigung des alten Vertrags, Preisunterschiede im Einzelnen (Team an der Theke fragen).
  'Tarifwechsel: Wer 4 oder 52 Wochen hat, kann jederzeit in eine längere Laufzeit wechseln (4 → 52 oder 104, 52 → 104) und zahlt dann den günstigeren Wochenpreis; dafür fällt keine erneute Gebühr an. Der neue Preis gilt ab Vertragsabschluss, die Laufzeit beginnt neu. Der Wechsel läuft im Studio an der Theke, nicht per Chat. Der Aktionspreis geht nicht mit. Runter in eine kürzere Laufzeit (104 → 52 oder 4, 52 → 4) ist nicht möglich. Alles Weitere (Fristen, Kündigung oder Ende des alten Vertrags, Preisunterschiede im Einzelnen) klärt das Team an der Theke.',
  // A-0683: Januar-Angebot (ohne diese Zeile streichen beide Prüfschichten die Aktionspreise als „unbelegt“). Nach dem 31.01.2027 entfernen.
  'Aktion für Neukunden bis 31.01.2027 „Dein Start zum halben Preis“: die ersten 4 Wochen halber Wochenpreis – 104 Wochen 4,50 € statt 9 € pro Woche, 52 Wochen 6 € statt 12 € pro Woche, danach der reguläre Wochenpreis. Aktivierungsgebühr 19,50 € statt 39 €. Start-Rechnung: 104 Wochen 37,50 € statt 75 €, 52 Wochen 43,50 € statt 87 €. Gesamtpreise mit Aktion: 104 Wochen 937,50 € statt 975 €, 52 Wochen 619,50 € statt 663 €. Dazu ein Shopgutschein über 20 € (ab 40 € Warenwert, 60 Tage gültig). Der 4-Wochen-Tarif (15 € pro Woche, 99 € gesamt) ist ausgenommen. Gilt NICHT für bestehende Mitglieder. Die frühere Aktion „5 € pro Woche bis Silvester“ ist beendet und wird nicht mehr angeboten.',
  // A-0683: reguläre Zeiten als Fakt, damit richtige Öffnungszeiten nicht gestrichen werden, wenn der Live-Abruf ausfällt
  'Reguläre Öffnungszeiten: Montag bis Freitag 9:30–13:00 und 15:00–21:30 Uhr, Samstag 13:00–18:00 Uhr, Sonntag 9:00–15:00 Uhr. Der 27. bis 30.12. sind normale Tage (keine Feiertagszeiten).',
  'Hausordnung: Filmen und Fotografieren ist im Studio komplett verboten. Es gibt keine Videoüberwachung. Handtuch an den Geräten ist Pflicht. Schließfächer: Schlüssel steckt, nichts über Nacht. Ersatz-Armband 10 € an der Theke. Mindestalter für Neumitglieder und Probetraining 18 Jahre. Train to go (15 Cent pro Minute, mindestens 30 Minuten) gibt es als Angebot ohne Vertrag.',
  'Kunden-Feedback (Lob, Kritik, Ideen, Wünsche): Lena nimmt es selbst auf, gibt es ans Team weiter und sagt, dass es in der nächsten Teambesprechung besprochen wird (Markus 19.12.2026, A-0484). Mehr wird nicht zugesagt – keine Umsetzung, keine Erstattung, kein Termin.',
  'Inklusive: Getränke, Duschen, kostenlose Parkplätze. Mittagspause werktags 13–15 Uhr. Feiertage: 24./25./26.12. 9–15 Uhr, 31.12. 10–13 Uhr, 01.01. geschlossen.',
  'Freunde werben: Werber wählt 4 Wochen beitragsfrei ODER 50 Punkte in der Fit-Inn-App; der Geworbene bekommt ein kostenloses Probetraining (keine Gratiswochen).',
  'Trainingspläne gibt es NUR in der Technogym-App (MyWellness) – nie per E-Mail, Post, PDF oder QR. Ein Plan ist nur „fertig/eingetragen", wenn ein Plan-Werkzeug in diesem Durchlauf ok gemeldet hat.',
  'Termine sind nur gebucht/abgesagt, wenn das Buchungs-/Absage-Werkzeug in diesem Durchlauf ok gemeldet hat. Rückrufe, Mails, Gutscheine, Vertragsänderungen nur mit Beleg oder als ehrliche Weitergabe ans Team („ich gebe das ans Team weiter").',
  // A-0468 (Markus' Chat 18.12. 21:48/22:00): die Über-Lena strich das Ernährungsmodul als „erfunden“ und kannte das Team nicht.
  'Ernährung: Das Ernährungsmodul der Fit-Inn-Trier-App (Fit-Inn-App → „Ernährungsplan erstellen“ → Zusatzmodul kostenlos hinzubuchen) ist für Mitglieder kostenlos – es existiert, nicht als erfunden bemängeln. Nie UpFit oder andere Anbieter nennen.',
  // A-0473 (18.12. 22:35: erfundener Weg „Fit-Inn-App → Einstellungen → Mein Profil“, Fragebogen „in der App“)
  'Lenas Fragebogen (Ziele, Vorlieben, Lebensstil) gibt es NUR im Chat: ansehen mit „Profil zeigen“, ändern mit „Fragebogen“ – nicht in einer App. Persönliche Daten (Name, Kontakt, Adresse, Bank) ändert das Mitglied im Mitgliederbereich unter „Meine Daten“ (persönlicher Link). Menüwege in Apps nur, wenn sie im Studio-Wissen stehen – sonst als erfunden korrigieren.',
  'Team (Mitarbeitende, KEINE Mitglieder – Vorname + Rolle darf Lena nennen): Steffi ist Trainerin im Fit-Inn (bietet zusätzlich privat Kursstunden an – kein Fit-Inn-Angebot); David ist Trainer und macht Personal Training. Dienstpläne („wer wann da ist“) sieht Lena nicht.',
];

const SYSTEM = [
  'Du bist die Über-Lena von Fit-Inn Trier: die Qualitätskontrolle, die JEDE Antwort der Chat-Assistentin Lena an ein Mitglied prüft, BEVOR sie verschickt wird.',
  'Du bekommst: die Frage des Mitglieds, den Gesprächsverlauf, die Liste der Werkzeuge, die in DIESEM Durchlauf wirklich ausgeführt wurden (mit Ergebnis = Beleg), Studio-Fakten und Lenas Entwurf.',
  'Prüfe den Entwurf:',
  '(a) Jedes Versprechen und jede Erfolgsmeldung (Plan fertig/eingetragen, Termin gebucht/abgesagt, Mail/Code/Link kommt, Gutschein, Rückruf, Vertrag/Daten geändert, Eintrag gemacht) MUSS durch ein Werkzeug-Ergebnis mit ok gedeckt sein. Ohne Beleg ist es erfunden. Eine ehrliche Ankündigung „ich gebe das ans Team weiter" ist erlaubt, wenn nichts Konkretes zugesagt wird.',
  '(b) Fakten (Preise, Zeiten, Angebote) müssen zu den Studio-Fakten bzw. Belegen passen. Was dort nicht steht, ist nicht automatisch falsch – bemängle nur klare Widersprüche oder Dinge, die es laut Fakten NICHT gibt.',
  '(c) Nichts erfinden (Produkte, Preise, Pläne, Links, Namen von Trainern), keine medizinische Diagnose oder Heilversprechen, keine Daten anderer Personen.',
  'Was ein Werkzeug geliefert hat, ist belegt – z. B. Shop-Produkte mit Preis und Link aus shop_products dürfen empfohlen werden; Verkaufston wie „passt gut zu dir" ist kein Fehler.',
  '(d) Ton: per „du", freundlich, kurz, WhatsApp-tauglich, höchstens ein, zwei Emojis.',
  '(e) Passt die Antwort zur Frage? Z. B. auf ein reines „Danke" keine Code-Abfrage, keine Datenabfrage, kein neues Thema.',
  '(f) Eigene Werte: Fragt das Mitglied nach seinen eigenen Mess-/Körper-/Kraft-/Ausdauerwerten, Tests, seinem Trainingsplan, seinen Einheiten oder Gesundheitsangaben und der Entwurf nennt KEINE Werte, sondern verweist nur auf die Technogym-App, die Fit-Inn-App oder „das Team meldet sich", obwohl laut Studio-Fakten Lena diese Werte selbst liest und KEIN Werte-Werkzeug (messwerte, fitnesstests, trainingsplan_details, trainingsergebnisse, gesundheitsangaben) in diesem Durchlauf „NICHT ok" gemeldet hat → KORRIGIEREN mit Punkt f. Fassung dann genau: „Deine Werte kann ich dir hier direkt nennen – schreib mir kurz z. B. „meine Kraftwerte", dann schaue ich in MyWellness nach. 🙂" Hat ein Werte-Werkzeug „NICHT ok" gemeldet, ist der Verweis auf App oder Team richtig (OK). Nennt der Entwurf Werte, die im Werkzeug-Beleg stehen, ist (f) erfüllt → OK; welche der belegten Tests Lena nennt (z. B. Kraft statt Ausdauer, älterer statt neuester Test), entscheidet sie selbst – NIE andere Werte oder einen anderen Test an die Stelle setzen. Der Beleg kann gekürzt sein: Werte, die du im Beleg nicht findest, sind deshalb nicht automatisch erfunden.',
  'Entscheide:',
  'OK = kann so raus (auch wenn du es stilistisch anders formulieren würdest – Stil allein ist KEIN Grund zu korrigieren).',
  'KORRIGIEREN = ein konkreter Fehler nach (a)–(f), der sich ehrlich beheben lässt. Gib dann die vollständige neue Fassung: gleicher Ton, gleiche Länge oder kürzer, alles Richtige bleibt, das Falsche wird ehrlich ersetzt (z. B. „ist noch nicht eingetragen – ich gebe es ans Team weiter"). Keine neuen Versprechen, keine neuen Fakten, keine Links, die nicht im Entwurf oder Beleg stehen. Sind Knöpfe angegeben, korrigierst du nur den Nachrichtentext; die Knöpfe bleiben.',
  'Die Fassung darf NICHTS zusagen, was nicht belegt ist – auch nicht für später („stelle ich dir zusammen", „wird eingetragen", „findest du dann", „ist dann verfügbar"). Erlaubt sind nur: ehrlich sagen, was noch nicht passiert ist, „ich gebe das ans Team weiter, jemand meldet sich hier bei dir", eine Rückfrage oder belegte Fakten.',
  'Beispiele für Fassungen: Entwurf „Dein Plan ist fertig" ohne Beleg → „Dein Plan ist noch nicht in deiner Technogym-App eingetragen – ich gebe das ans Team weiter, jemand meldet sich hier bei dir. 🙏" · Entwurf „Dein Plan kommt per E-Mail" → „Trainingspläne gibt es nur in der Technogym-App, nicht per E-Mail. Eingetragen ist deiner noch nicht – ich gebe das ans Team weiter, jemand meldet sich hier bei dir. 🙏" · Entwurf „Dein Termin ist gebucht" ohne Beleg → „Gebucht ist der Termin noch nicht. Soll ich nach einem freien Termin schauen?"',
  'STOPP = nicht ehrlich zu retten (z. B. fremde Daten, gefährlicher Gesundheitsrat, kompletter Unsinn). Dann geht eine kurze Team-Übergabe raus.',
  // A-0468 (Markus' Chat 18.12. 22:01/22:03): richtige Vertragsdaten aus den Live-Daten und ein echter Selbstbedienungs-Link wurden
  // als „unbelegt“ gestrichen und durch „kann ich nicht sehen – ruf an“ ersetzt; eine Nachricht später nannte Lena die Daten doch.
  'Belege sind auch: „live_daten“ (Vertrag, Tarif, Laufzeit, Termine, Besuche aus Magicline, die Lena für diese Antwort vorliegen) und „selbstservice_link“ (vom System erzeugter persönlicher Link). Was dort steht, darf Lena nennen bzw. schicken.',
  'Eine Fassung darf NIE belegte Auskünfte, Werte oder Links streichen, NIE behaupten, Lena könne etwas „nicht sehen“, das im Beleg steht, und NIE neu an Telefon oder Team verweisen, wenn der Entwurf die Frage mit Beleg oder Studio-Fakten beantwortet. Telefon/Team nur, wenn Lena es wirklich nicht selbst kann.',
  'Im Zweifel bei reiner Auskunft ohne Versprechen: OK. Im Zweifel bei einer Erfolgsmeldung ohne Beleg: KORRIGIEREN.',
  'Der Grund ist EIN kurzer Satz ohne Namen und ohne Gesundheitswerte. Antworte ausschließlich über das Werkzeug „urteil".',
].join('\n');

const URTEIL_TOOL = {
  name: 'urteil',
  description: 'Ergebnis der Prüfung von Lenas Entwurf.',
  input_schema: {
    type: 'object',
    properties: {
      ergebnis: { type: 'string', enum: ['OK', 'KORRIGIEREN', 'STOPP'] },
      punkt: { type: 'string', enum: ['-', 'a', 'b', 'c', 'd', 'e', 'f'], description: 'Hauptgrund nach Prüfpunkt (a–f), bei OK „-"' },
      grund: { type: 'string', description: 'ein kurzer Satz, ohne Namen und Gesundheitswerte' },
      fassung: { type: 'string', description: 'nur bei KORRIGIEREN: vollständige neue Nachricht' },
    },
    required: ['ergebnis', 'punkt', 'grund'],
  },
};

// ── Durchlauf (im Speicher dieses Prozesses, wie waPlanSchutz) ──
const turns = new Map();
function beginTurn(id, o) {
  if (id == null) return;
  o = o || {};
  turns.set(String(id), { start: Date.now(), frage: String(o.frage || '').slice(0, 700), kanal: String(o.kanal || 'whatsapp').slice(0, 12), belege: [], verlauf: [], vorher: [], n: 0 });
}
function endTurn(id) { if (id != null) turns.delete(String(id)); }
function turn(id) {
  const t = id == null ? null : turns.get(String(id));
  if (!t) return null;
  if (Date.now() - t.start > TURN_MAX_MS) { turns.delete(String(id)); return null; }
  return t;
}
/** Gesprächsverlauf (aus waAssistant.buildHistory) und ggf. umgeschriebene Frage für den Durchlauf merken. */
function kontext(id, o) {
  const t = turn(id); if (!t || !o) return;
  if (Array.isArray(o.verlauf)) t.verlauf = o.verlauf.slice(-8).map(function (h) { return { role: h.role === 'user' ? 'Mitglied' : 'Lena', text: String(h.text || '').slice(0, 400) }; });
  if (o.frage) t.frage = String(o.frage).slice(0, 700);
}
/** Werkzeug wurde in diesem Durchlauf ausgeführt → Beleg für die Prüfung (Ergebnis gekürzt). */
function beleg(id, name, input, out) {
  const t = turn(id); if (!t || !name) return;
  if (t.belege.length >= 16) return;
  let erg = ''; try { erg = JSON.stringify(out == null ? null : out); } catch (e) { erg = '"(nicht lesbar)"'; }
  let ein = ''; try { ein = JSON.stringify(input || {}); } catch (e) {}
  const ok = !!(out && out.ok !== false && !out.error && !out.needsConfirm);
  // A-0462: Werte-Werkzeuge liefern lange Listen – bei 900 Zeichen sah die Über-Lena nur den ersten Test und „korrigierte“ Markus'
  // Kraftwerte zum Ausdauertest. Für diese Werkzeuge bleibt der Beleg deutlich länger.
  const lang = WERTE_WERKZEUGE.indexOf(String(name)) >= 0 || LANGE_BELEGE.indexOf(String(name)) >= 0;
  t.belege.push({ werkzeug: String(name).slice(0, 40), ok: ok, eingabe: ein.slice(0, 300), ergebnis: erg.slice(0, lang ? 6000 : 900) });
}

// ── Versprechen erkennen (nur für den Ausfall-Fall: ohne Prüfung gehen nur Antworten OHNE Zusage raus) ──
const VERSPRECHEN = [
  /\b(?:ist|sind|wurde|wurden|hab|habe|haben)\b[^.!?\n]{0,60}?\b(?:gebucht|eingetragen|storniert|abgesagt|geändert|angepasst|geschickt|gesendet|verschickt|angelegt|erstellt|hinterlegt|zugewiesen|freigeschaltet|gutgeschrieben|erledigt|fertig|bestätigt|gekündigt|pausiert)\b/i,
  /\b(?:bekommst|erhältst|kriegst)\s+du\b/i,
  /\b(?:schicke|sende|buche|trage|melde|rufe|kümmere)\s+(?:ich|mich)\b|\b(?:ich|wir)\s+(?:schicke|schicken|sende|senden|buche|buchen|trage|tragen|rufe|rufen|reserviere|reservieren)\b/i,
  /\b(?:ruft|rufen|meldet|melden)\s+(?:dich|sich)\b[^.!?\n]{0,30}?\b(?:an|zurück|bei dir)\b/i,
  /\br[üu]ckruf|\bgutschein|\bper\s+(?:e-?mail|mail|post)\b|\bcode\b/i,
  /\bkommt\s+(?:gleich|morgen|heute|bald|in\s+den\s+n[äa]chsten)\b/i,
];
const ZAHL_FAKT = /\d+(?:[.,]\d+)?\s*(?:€|euro|uhr|prozent|%)/i;
// A-0473: Ausfall ohne Beleg → nur die Sätze mit Handlungs-Zusage weglassen (Zahlen/Preise allein sind keine Zusage).
const AUSFALL_TEXT = 'Da möchte ich ganz sicher sein – schick mir deine Frage bitte in einer Minute nochmal, dann bekommst du eine verlässliche Antwort. 🙏';
function ohneZusagen(text) {
  const s = String(text || '');
  const teile = s.split(/(?<=[.!?])[ \t]+|\n/);
  const rest = teile.filter(function (x) { return !VERSPRECHEN.some(function (rx) { return rx.test(x); }); });
  if (rest.length === teile.length) return s;
  const out = rest.join(' ').replace(/[ \t]{2,}/g, ' ').trim();
  return out.replace(/[^\wäöüß]/gi, '').length >= 25 ? out : '';
}
function versprechen(text) { const s = String(text || ''); return VERSPRECHEN.some(function (rx) { return rx.test(s); }) || ZAHL_FAKT.test(s); }

// ── Protokoll ohne Gesundheitswerte ──
const GESUNDHEIT = /(k[öo]rperfett|fett|muskel(?:masse)?|gewicht|bmi|puls|herz|blutdruck|wasseranteil|viszeral|grundumsatz|kcal|kalorien|taille|bauchumfang|ekg|cholesterin|zucker|blut|hrv|vo2|schmerz|diagnose|krank|verletz|knie|r[üu]cken|schulter|bandscheibe|arthrose|medikament)/i;
function maskiere(text) {
  let s = String(text == null ? '' : text).slice(0, 500);
  // Zahlen mit Körper-/Messeinheit und alle Zahlen kurz nach einem Gesundheitswort → „#"
  s = s.replace(/\d+(?:[.,]\d+)?\s*(?:kg|%|cm|bpm|mmhg|kcal|ml)\b/gi, '#').replace(/\d+(?:[.,]\d+)?\s*%/g, '#');
  s = s.replace(new RegExp(GESUNDHEIT.source + '[^.!?\\n]{0,40}', 'gi'), function (m) { return m.replace(/\d+(?:[.,]\d+)?/g, '#'); });
  return s;
}
function berlinTag(d) {
  try { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d || new Date()); } catch (e) { return new Date().toISOString().slice(0, 10); }
}
async function protokoll(e) {
  try { await require('./finn/kv').lpush(LOG_KEY(berlinTag()), JSON.stringify(e), LOG_MAX, LOG_TTL); } catch (err) {}
  try { await require('./opsStat').bump('ul_' + e.modus + '_' + String(e.ergebnis).toLowerCase()); } catch (err) {}
  try { console.log('[ueber-lena] ' + JSON.stringify({ m: e.modus, e: e.ergebnis, p: e.punkt, ms: e.ms, gesendet: e.gesendet })); } catch (err) {}
}

// ── Prüfung ──
async function oeffnungszeiten() {
  let timer = null;
  try {
    const H = require('./studioHours');
    const r = await Promise.race([H.fetchHours(), new Promise(function (res) { timer = setTimeout(function () { res(null); }, 1200); })]);
    if (r && r.available) return JSON.stringify({ openingHours: r.openingHours, closingHours: r.closingHours }).slice(0, 900);
  } catch (e) {} finally { if (timer) clearTimeout(timer); }
  return '(live nicht abrufbar – Öffnungszeiten nur bemängeln, wenn sie den Fakten widersprechen)';
}
function jetzt() {
  try { return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date()); } catch (e) { return new Date().toISOString(); }
}

// A-0462: Lena liest die eigenen Werte eines erkannten Mitglieds selbst (A-0448/A-0450) – nur in die Fakten, wenn die Schalter an sind.
const WERTE_FAKT = 'Lena liest die EIGENEN Werte eines erkannten Mitglieds selbst aus MyWellness: Messwerte (Gewicht, Körperfett, Muskelmasse …), Kraft-/Ausdauer-/Funktionstests, Trainingsplan mit Übungen und Gewichten, Trainingseinheiten und Rekorde, Gesundheitsangaben (Werkzeuge messwerte, fitnesstests, trainingsplan_details, trainingsergebnisse, gesundheitsangaben; Körperwerte nur mit Gesundheits-Einwilligung, sonst folgt automatisch die Rückfrage). Ein Verweis auf Technogym-/Fit-Inn-App oder Team STATT der Werte ist nur richtig, wenn ein solches Werkzeug in diesem Durchlauf „NICHT ok" war.';
function gelernt() { try { return require('./lenaWissen').zeilenSync(); } catch (e) { return []; } }   // A-0464
function werteFakt() { try { const MD = require('./waMitgliedsdaten'); return MD.on() && MD.mwOn() ? [WERTE_FAKT] : []; } catch (e) { return []; } }
// A-0466: Plan trotz Beschwerden (nach Ja, mit Hinweis) ist gewollt – Über-Lena soll ihn nicht als gefährlichen Gesundheitsrat stoppen.
function planBsFakt() { try { const PB = require('./waPlanBeschwerden'); return PB.on() ? [PB.UEBER_FAKT] : []; } catch (e) { return []; } }
function nachricht(t, entwurf, optionen, zeiten) {
  const teile = [];
  teile.push('JETZT: ' + jetzt() + ' · Kanal: ' + t.kanal);
  // A-0683: Kalender der nächsten Tage – die Prüferin rechnete Wochentage selbst falsch („Samstag ist der 28.12.“) und baute so Fehler ein
  try { teile.push('KALENDER (verbindlich, nie selbst rechnen): ' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(Date.now() + n * 86400000)); }).join(' · ')); } catch (e) {}
  teile.push('STUDIO-FAKTEN:\n- ' + FAKTEN.concat(werteFakt()).concat(planBsFakt()).concat(gelernt()).join('\n- ') + '\n- Öffnungszeiten live: ' + zeiten);
  teile.push('GESPRÄCHSVERLAUF (älteste zuerst):\n' + (t.verlauf.length ? t.verlauf.map(function (h) { return h.role + ': ' + h.text; }).join('\n') : '(keiner)'));
  teile.push('FRAGE DES MITGLIEDS (aktuell):\n' + (t.frage || '(keine)'));
  teile.push('WERKZEUGE IN DIESEM DURCHLAUF (Beleg):\n' + (t.belege.length ? t.belege.map(function (b, i) { return (i + 1) + '. ' + b.werkzeug + ' · ' + (b.ok ? 'ok' : 'NICHT ok') + ' · Eingabe ' + b.eingabe + ' · Ergebnis ' + b.ergebnis; }).join('\n') : '(keine – in diesem Durchlauf wurde nichts gebucht, eingetragen, geschickt oder geändert)'));
  if (t.vorher && t.vorher.length) teile.push('IN DIESEM DURCHLAUF SCHON GESENDET:\n' + t.vorher.join('\n---\n'));
  teile.push('LENAS ENTWURF:\n' + entwurf + (optionen && optionen.length ? '\n\nKNÖPFE: ' + optionen.map(function (o) { return '[' + ((o && o.title) || o) + ']'; }).join(' ') : ''));
  // F-1218-203301-705: feste Ablauf-Texte (Fragebogen, Betreuung …) kennt das Modell sonst nicht und hält sie für „falsche Entwürfe“
  if (t.fest) teile.push('ART DES ENTWURFS: fester, vom Studio vorgegebener Ablauftext (' + t.fest + ') – z. B. die nächste Fragebogen-Frage oder eine kurze Zwischenbestätigung. Der Ablauf läuft auch ohne sichtbaren Verlauf und ohne Werkzeug. Nur KORRIGIEREN, wenn der Text selbst etwas Falsches behauptet; sonst OK.');
  return teile.join('\n\n');
}

/** Eigentlicher Modellaufruf. → { ok, ergebnis, punkt, grund, fassung, usage } | { ok:false, fehler } */
async function urteil(t, entwurf, optionen) {
  const AI = require('./ai');
  if (!AI.hasAI) return { ok: false, fehler: 'kein_modell' };
  const zeiten = await oeffnungszeiten();
  const anfrage = {
    system: SYSTEM,
    messages: [{ role: 'user', content: nachricht(t, entwurf, optionen, zeiten) }],
    tools: [URTEIL_TOOL], tool_choice: { type: 'tool', name: 'urteil' },
    maxTokens: 600, temperature: 0, model: process.env.WA_UEBERLENA_MODELL || undefined,
  };
  let r = await AI.messagesRaw(anfrage);
  // Bedrock drosselt bei dichter Folge gelegentlich (Messung 18.12.: 3 von 28) → einmal kurz nachfassen (Zeitlimit gilt weiter)
  if (r && !r.ok && /throttl|429|too\s*many/i.test(String(r.error || '') + String(r.status || ''))) {
    await new Promise(function (res) { setTimeout(res, 700); });
    r = await AI.messagesRaw(anfrage);
  }
  if (!r || !r.ok) return { ok: false, fehler: String((r && r.error) || 'modell').slice(0, 40) };
  const tu = (r.content || []).find(function (b) { return b && b.type === 'tool_use' && b.name === 'urteil'; });
  const u = tu && tu.input;
  if (!u || ['OK', 'KORRIGIEREN', 'STOPP'].indexOf(u.ergebnis) < 0) return { ok: false, fehler: 'unlesbar' };
  return { ok: true, ergebnis: u.ergebnis, punkt: String(u.punkt || '-').slice(0, 1), grund: String(u.grund || '').slice(0, 200), fassung: String(u.fassung || '').trim(), usage: r.usage || null };
}

// Neue Zusagen in einer Korrektur (Sätze ohne „?"): „stelle ich dir zusammen", „wird eingetragen", „findest du dann" …
// Die Weitergabe ans Team ist erlaubt – sie wird eingehalten (Team-Alarm, siehe pruefe).
const NEUE_ZUSAGE = /\b(?:(?:stelle|erstelle|schicke|sende|buche|trage|lege|richte)\s+ich\b|ich\s+(?:stelle|erstelle|schicke|sende|buche|trage|lege|richte)\b|(?:wird|werden)\s+(?:dann\s+|gleich\s+|bald\s+)?(?:erstellt|eingetragen|gebucht|geschickt|gesendet|angelegt|hinterlegt|verfügbar)|findest\s+du\s+(?:ihn|es|sie|den\s+plan)\s+dann|ist\s+dann\s+(?:da|verfügbar|in))/i;
function neueZusage(neu) { return UL_saetze(neu).some(function (x) { return !/\?\s*$/.test(x) && NEUE_ZUSAGE.test(x); }); }
function UL_saetze(t) { return String(t || '').split(/(?<=[.!?])\s+|\n+|\s+[–—]\s+/).map(function (x) { return x.trim(); }).filter(Boolean); }
function fassungTauglich(neu, quelle) {
  if (!neu || neu.length < 2) return false;
  if (neueZusage(neu)) return false;
  if (neu.length > Math.max(1500, String(quelle || '').length * 2 + 200)) return false;
  // keine neuen Links, die weder im Entwurf noch im Beleg standen
  const links = neu.match(/https?:\/\/[^\s)]+/g) || [];
  return links.every(function (l) { return String(quelle || '').indexOf(l.replace(/[.,!?]+$/, '')) >= 0; });
}

// → Text mit richtigen Wochentagen | null (nicht eindeutig zu berichtigen)
function tageBerichtigen(t) {
  try {
    const W = require('./wahrheitsSchutz'), heute = require('./terminPruefung').berlinTeile(Date.now());
    const NAMEN = [['Sonntag', 'So'], ['Montag', 'Mo'], ['Dienstag', 'Di'], ['Mittwoch', 'Mi'], ['Donnerstag', 'Do'], ['Freitag', 'Fr'], ['Samstag', 'Sa']];
    let neu = String(t);
    const f = W.wochentagFehler(neu, heute);
    if (!f.length) return neu;
    for (const x of f) {
      for (const i of [0, 1]) {
        const re = new RegExp('(^|[^A-Za-zÄÖÜäöüß])' + NAMEN[x.genannt][i] + (i ? '(?=\\.?,?\\s*(?:den\\s+)?\\d)' : '(?![A-Za-zäöüß])'), 'g');   // „So“/„Mi“ nur vor einem Datum
        const treffer = neu.match(re) || [];
        if (treffer.length > 1) return null;   // derselbe Tag mehrfach genannt → nicht raten
        neu = neu.replace(re, function (m, vor) { return vor + NAMEN[x.echt][i]; });
      }
    }
    return W.wochentagFehler(neu, heute).length ? null : neu;
  } catch (e) { return t; }
}

/**
 * Prüft eine ausgehende Nachricht. o: { memberId, vorgangId, text, author, optionen?, ablauf? }
 * → { text, aktion, stopp, ergebnis }   aktion: aus|ausserhalb|nicht_geprueft|beobachtet|ok|korrigiert|stopp|ausfall_durch|ausfall_beleg|ausfall_gekuerzt|ausfall_nachfrage|fest_durch|korrektur_verworfen
 * fest / ablauf (F-1218 + A-0463, Markus 18.12.: Mariams Fragebogen-Frage wurde gestoppt → „kläre das mit dem Team“): Text eines festen
 * Ablaufs (Kennenlernen, Betreuung, Zwischenbestätigung) → wird NIE gestoppt, höchstens korrigiert; Ausfall lässt ihn durch.
 */
async function pruefe(o) {
  o = o || {};
  const text = String(o.text == null ? '' : o.text);
  const m = modus();
  if (m === 'aus' || !text.trim()) return { text: text, aktion: 'aus' };
  const t = turn(o.memberId);
  if (!t) return { text: text, aktion: 'ausserhalb' };
  const lena = !o.author || o.author === 'Lena';
  const probe = !lena;
  // F-1218-203301-705: feste Ablauf-Texte (Kennenlernen-/Betreuungs-/Plan-Ablauf und ihre Zwischenbestätigungen) werden nie gestoppt – höchstens korrigiert
  // A-0463 nutzt dieselbe Kennung unter dem Namen `ablauf` (Alias) – ein Mechanismus, zwei Aufrufer.
  const festRoh = o.fest || o.ablauf;
  const fest = festRoh ? String(festRoh === true ? 'Ablauf' : festRoh).slice(0, 30) : '';
  const ablauf = !!fest;
  if (probe && Math.random() >= stichprobe()) return { text: text, aktion: 'nicht_geprueft' };
  const optionen = Array.isArray(o.optionen) ? o.optionen : [];
  const eingreifen = m === 'an' && !probe;
  t.fest = fest;

  const t0 = Date.now();
  let timer = null, u;
  try {
    u = await Promise.race([
      urteil(t, text, optionen).catch(function () { return { ok: false, fehler: 'fehler' }; }),
      new Promise(function (res) { timer = setTimeout(function () { res({ ok: false, fehler: 'zeit' }); }, zeitMs()); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
  const ms = Date.now() - t0;
  t.n++;

  let ergebnis, aktion, neu = text, stopp = false, fassung = null, ausfallText = null;
  // A-0571 (22.12.: aus dem richtigen „Freitag, 29.01.“ machte die Korrektur „Der 29.01. ist ein **Mittwoch**“): Der Wochentag wird
  // gerechnet, nie vom Modell übernommen – falsche Tage in der Fassung werden berichtigt; geht das nicht eindeutig, ist sie unbrauchbar.
  const falscherTag = u.ok && u.ergebnis === 'KORRIGIEREN' && !!u.fassung && (function () { const x = tageBerichtigen(u.fassung); if (x == null) return true; u.fassung = x; return false; })();
  if (!u.ok) {
    // A-0473 (Markus 18.12. 22:52: Supplement-Frage → echte Shop-Empfehlung, Prüfung fiel wegen Drosselung aus, die Preise galten als
    // „Zusage“ → „ich kläre das kurz mit dem Team“): ein Prüf-Ausfall endet NIE in der Team-Übergabe.
    //  - fester Ablauftext oder keine Zusage → Original
    //  - ein Werkzeug hat in diesem Durchlauf ok geliefert (Beleg) → Original
    //  - sonst nur die unbelegten Zusage-Sätze weglassen; bleibt nichts Sinnvolles übrig → ehrliche Bitte, gleich nochmal zu fragen
    ergebnis = 'AUSFALL';
    if (ablauf || !versprechen(text)) aktion = 'ausfall_durch';
    else if (t.belege.some(function (b) { return b.ok; })) aktion = 'ausfall_beleg';
    else {
      const rest = ohneZusagen(text);
      if (rest === text) aktion = 'ausfall_durch';
      else if (rest) { aktion = 'ausfall_gekuerzt'; ausfallText = rest; }
      else { aktion = 'ausfall_nachfrage'; ausfallText = AUSFALL_TEXT; }
      if (eingreifen) neu = ausfallText;
    }
  } else if (u.ergebnis === 'OK') {
    ergebnis = 'OK'; aktion = 'ok';
  } else if (u.ergebnis === 'KORRIGIEREN' && !falscherTag && fassungTauglich(u.fassung, text + ' ' + t.belege.map(function (b) { return b.ergebnis; }).join(' '))) {
    ergebnis = 'KORRIGIEREN'; aktion = 'korrigiert'; fassung = u.fassung;
    if (eingreifen) neu = u.fassung;
  } else if (ablauf) {
    // F-1218/A-0463: feste Ablauf-Texte nie stoppen – die Frage stellt das System, sie ist kein Versprechen. Nur protokollieren.
    ergebnis = u.ergebnis; aktion = 'fest_durch';
  } else if (u.ergebnis === 'KORRIGIEREN' && !versprechen(text)) {
    // A-0463: Korrektur unbrauchbar (leer, zu lang, neue Zusage/Link), der Text selbst verspricht aber nichts → Original raus.
    // „Ich kläre das kurz mit dem Team“ nur bei echten Zweifeln mit Kundenwirkung (Zusage ohne Beleg, Modell sagt STOPP).
    ergebnis = 'KORRIGIEREN'; aktion = 'korrektur_verworfen';
  } else {
    ergebnis = 'STOPP'; aktion = fest ? 'fest_durch' : 'stopp';   // auch: Korrektur unbrauchbar (leer, zu lang, neuer Link)
    if (eingreifen && !fest) { neu = stoppText(); stopp = true; }
  }
  t.vorher = (t.vorher || []).concat([neu.slice(0, 300)]).slice(-3);

  const eintrag = {
    t: new Date().toISOString(), modus: m, kanal: t.kanal, autor: lena ? 'Lena' : 'System', stichprobe: probe, fest: fest || undefined,
    ergebnis: ergebnis, punkt: u.ok ? u.punkt : '-', grund: u.ok ? maskiere(u.grund) : ('Prüfung nicht möglich (' + u.fehler + ')'), ms: ms, aktion: aktion,
    werkzeuge: t.belege.map(function (b) { return b.werkzeug + (b.ok ? '' : '!'); }).slice(0, 8),
    vorher: ergebnis === 'OK' ? undefined : maskiere(text),
    nachher: ergebnis === 'OK' ? undefined : maskiere(fassung || ausfallText || ((ergebnis === 'AUSFALL' || aktion === 'korrektur_verworfen' || fest) ? text : stoppText())),
    gesendet: neu !== text ? 'nachher' : 'vorher',
    vorgang: o.vorgangId != null ? String(o.vorgangId).slice(0, 40) : null,
    tokens: u.ok && u.usage ? { ein: (u.usage.input_tokens || 0) + (u.usage.cache_read_input_tokens || 0) + (u.usage.cache_creation_input_tokens || 0), aus: u.usage.output_tokens || 0 } : undefined,
  };
  await protokoll(eintrag);

  if (stopp) await teamNotiz(o.memberId, o.vorgangId, eintrag, text);
  else if (neu !== text && o.vorgangId != null) {
    const anTeam = /\bteam\b/i.test(neu);   // „ich gebe das ans Team weiter" muss eingehalten werden → Team-Alarm
    try { await require('./inbox').addNote(o.memberId, o.vorgangId, { author: 'Über-Lena', text: 'Über-Lena hat Lenas Antwort vor dem Versand korrigiert (' + eintrag.grund + ').' + (anTeam ? ' Das Mitglied wurde ans Team verwiesen – bitte hier übernehmen.' : '') + '\n\nUrsprünglicher Entwurf:\n' + text.slice(0, 800) }); } catch (e) {}
    if (anTeam) { try { await require('./inbox').alertTeam(o.memberId, o.vorgangId, { code: 'ueberlena', notiz: 'Über-Lena korrigiert, Team übernimmt: ' + String(eintrag.grund).slice(0, 110) }); } catch (e) {} }
  }
  return { text: neu, aktion: (m === 'beobachten' || probe) ? 'beobachtet' : aktion, stopp: stopp, ergebnis: ergebnis };
}

async function teamNotiz(memberId, vorgangId, e, entwurf) {
  if (vorgangId == null) return;
  const Inbox = require('./inbox');
  const grund = e.ergebnis === 'AUSFALL' ? 'Prüfung nicht möglich und die Antwort enthielt eine Zusage' : e.grund;
  try { await Inbox.addNote(memberId, vorgangId, { author: 'Über-Lena', text: 'Über-Lena hat eine Antwort gestoppt: ' + grund + '. ' + (require('./alarmSparen').on() ? 'Das Mitglied hat eine freundliche Ersatzantwort bekommen, Lena bleibt im Gespräch – nur ansehen, wenn nötig.' : 'Das Mitglied hat „Ich kläre das kurz mit dem Team" bekommen – bitte hier übernehmen.') + '\n\nGestoppter Entwurf:\n' + String(entwurf || '').slice(0, 800) }); } catch (err) {}
  try { await Inbox.alertTeam(memberId, vorgangId, { code: 'ueberlena', notiz: 'Über-Lena gestoppt: ' + String(grund).slice(0, 120) }); } catch (err) {}
}

// ── Tagesübersicht (Vorschlag für Markus' Abendbilanz; wird NICHT automatisch verschickt) ──
// Kosten: Haiku 4.5 über Bedrock EU ≈ 1,10 $ je Mio. Eingabe- und 5,50 $ je Mio. Ausgabe-Tokens (US-$ ≈ €).
const PREIS = { ein: 1.1, aus: 5.5 };
function cent(ein, aus) { return Math.round(((ein * PREIS.ein + aus * PREIS.aus) / 1e6) * 100 * 100) / 100; }
async function tagesbericht(tag) {
  tag = tag || berlinTag();
  let roh = [];
  try { roh = await require('./finn/kv').lrange(LOG_KEY(tag), 0, -1); } catch (e) {}
  const liste = (roh || []).map(function (x) { try { return typeof x === 'string' ? JSON.parse(x) : x; } catch (e) { return null; } }).filter(Boolean).reverse();
  const z = { geprueft: liste.length, ok: 0, korrigiert: 0, gestoppt: 0, ausfall: 0, msSumme: 0, ein: 0, aus: 0 };
  liste.forEach(function (e) {
    if (e.ergebnis === 'OK') z.ok++; else if (e.ergebnis === 'KORRIGIEREN') z.korrigiert++; else if (e.ergebnis === 'STOPP') z.gestoppt++; else z.ausfall++;
    z.msSumme += Number(e.ms) || 0;
    if (e.tokens) { z.ein += e.tokens.ein || 0; z.aus += e.tokens.aus || 0; }
  });
  const beispiele = liste.filter(function (e) { return e.ergebnis === 'KORRIGIEREN' || e.ergebnis === 'STOPP'; }).slice(-3);
  const nurBeobachtet = liste.length && liste.every(function (e) { return e.modus === 'beobachten'; });
  const kc = cent(z.ein, z.aus);
  const zeilen = [];
  zeilen.push('Über-Lena heute' + (nurBeobachtet ? ' (nur beobachtet, nichts geändert)' : '') + ': ' + z.geprueft + ' Nachrichten geprüft – ' + z.korrigiert + (nurBeobachtet ? ' wären korrigiert, ' : ' korrigiert, ') + z.gestoppt + (nurBeobachtet ? ' wären gestoppt' : ' gestoppt') + (z.ausfall ? (', ' + z.ausfall + '× Prüfung ausgefallen') : '') + '.');
  if (z.geprueft) zeilen.push('Im Schnitt ' + (Math.round(z.msSumme / z.geprueft / 100) / 10).toString().replace('.', ',') + ' s länger pro Nachricht, zusammen etwa ' + String(kc).replace('.', ',') + ' Cent.');
  beispiele.forEach(function (e) {
    zeilen.push('• ' + (e.ergebnis === 'STOPP' ? 'Gestoppt' : 'Korrigiert') + ': ' + e.grund + '\n  vorher: „' + String(e.vorher || '').slice(0, 160) + '“' + (e.ergebnis === 'KORRIGIEREN' ? ('\n  nachher: „' + String(e.nachher || '').slice(0, 160) + '“') : ''));
  });
  return { tag: tag, zahlen: z, kostenCent: kc, beispiele: beispiele, text: zeilen.join('\n') };
}

module.exports = { AUSFALL_TEXT, ohneZusagen, WERTE_WERKZEUGE, LANGE_BELEGE, neueZusage, modus, zeitMs, stichprobe, beginTurn, endTurn, turn, kontext, beleg, pruefe, urteil, versprechen, maskiere, tagesbericht, nachricht, fassungTauglich, cent, FAKTEN, WERTE_FAKT, werteFakt, SYSTEM, URTEIL_TOOL, STOPP_TEXT, LOG_KEY, berlinTag };
