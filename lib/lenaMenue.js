'use strict';
// A-0475 Lena-Menü, Variante A (Markus 19.12.2026: „immer eine Art Menü mitschicken … Darüber wählt der Kunde, was er als Nächstes
// machen will“ – ~08:19: „Da kann sich Lena auf die entsprechenden Antwortmöglichkeiten vorbereiten, weil das immer
// Standardantworten sind – da kann nicht viel schiefgehen.“ – ~08:21 Nachtrag: eigene Menüs für Probetrainings-Gäste mit Termin,
// Mitglieder in Pause und Mitglieder mit laufender Kündigung).
//
// EINE Quelle für WhatsApp (Mitglied + Interessent) und den Website-Chat:
//   • Knopf „☰ Menü“ an Lenas Antworten: 2 Antwort-Knöpfe + Menü; 3–4 → Liste mit Menü als letztem Eintrag; ohne Rückfrage nur
//     der Menü-Knopf, höchstens jede 3. Antwort oder nach 10 Min Pause. Nie in festen Abläufen, nie bei Team-Übernahme/Team-Texten,
//     nie außerhalb des 24-h-Fensters.
//   • Stichwort „Menü“ / „Hilfe“ / „Was kannst du?“ (ganze Nachricht) öffnet die Liste jederzeit (nicht „Start“ = Journeys-Einwilligung).
//   • Menü je Kundentyp: mitglied · pause · kuendigung · lead · gast (Typ aus Magicline-Vertrag/Pause bzw. gebuchtem Probetraining).
//   • Jeder Menüpunkt läuft über einen FESTEN, vorbereiteten Weg – nie freies Modell-Raten:
//       text     – feste Antwort (Daten aus Magicline, Link vom System erzeugt – nie vom Modell abgetippt)
//       auswahl  – feste Unterauswahl (Knöpfe/Liste)
//       weiter   – fester Auslöser-Satz für einen vorhandenen Ablauf (Bericht, Fragebogen, Plan-Dialog, Termin-Weg …)
//       team     – Übergabe ans Team
// Schalter: WA_MENUE = 0 (aus, Standard) | markus/nur (nur Nummern aus WA_MENUE_NUR) | 1 (alle). WA_MENUE_TAKT (Standard 3).
// Kennungen: menu:<punkt>. KV nur Steuerdaten: wamenue:z:<id> {at} (2 h), wamenue:t:<id> {n,at} (24 h), wamenue:typ:<id> {typ,at} (10 Min).
// Wirft nie.

const KV = require('./finn/kv');
const ERN = require('./ernModul');

const KNOPF = { id: 'menu:open', title: '☰ Menü' };
const MENUE_TTL = 2 * 3600;
const TAKT_PAUSE_MS = 10 * 60 * 1000;
const TYP_TTL = 10 * 60;

function stufe() { const s = String(process.env.WA_MENUE || '0').trim().toLowerCase(); return s === '1' || s === 'alle' ? 'alle' : (s === 'markus' || s === 'nur' ? 'nur' : 'aus'); }
function digits(p) { let d = String(p || '').replace(/[^\d]/g, ''); if (d.indexOf('00') === 0) d = d.slice(2); if (d.indexOf('0') === 0) d = '49' + d.slice(1); return d; }
function nurListe() { return String(process.env.WA_MENUE_NUR || '').split(/[,;]+/).map(digits).filter((x) => x.length >= 8); }
function on() { return stufe() !== 'aus' || webAn() || regelAn(); }
/** Menü für diese Nummer an? */
function fuer(phone) {
  if (regelFuer(phone)) return true;   // A-0515: die Knopf-Regel schaltet das Menü für ihre Nummern mit ein
  const s = stufe();
  if (s === 'alle') return true;
  if (s !== 'nur' || !phone) return false;
  return nurListe().indexOf(digits(phone)) >= 0;
}
function regelAn() { try { return require('./knopfRegel').an(); } catch (e) { return false; } }
function regelFuer(phone) { try { return require('./knopfRegel').fuer(phone); } catch (e) { return false; } }
/** Website-/Portal-Chat (lib/kanal): eigener Schalter WA_MENUE_WEB=1 (Standard aus), unabhängig von der Nummer. */
function webAn() { return process.env.WA_MENUE_WEB === '1' || (function () { try { return require('./knopfRegel').webAn(); } catch (e) { return false; } })(); }
/** Menü für dieses Gespräch? Im Web-Kanal zählt WA_MENUE_WEB, sonst die Nummer. */
function fuerGespraech(phone) { let web = false; try { web = require('./kanal').web(); } catch (e) {} return web ? webAn() : fuer(phone); }
function takt() { const n = parseInt(process.env.WA_MENUE_TAKT, 10); return n >= 1 && n <= 20 ? n : 3; }

// ── Menüpunkte (Titel ≤ 24, Beschreibung ≤ 72 Zeichen) ──
const P = {
  bereich: { id: 'menu:bereich', title: '🏠 Mitgliederbereich', beschreibung: 'Persönlicher Link, direkt angemeldet (30 Min gültig)' },
  bericht: { id: 'menu:bericht', title: '📊 Mein Fit-Inn-Bericht', beschreibung: 'Deine Werte und Erfolge auf einen Blick' },
  rueckblick: { id: 'menu:rueckblick', title: '🎉 Mein Fit-Inn-Jahr', beschreibung: 'Dein Jahresrückblick zum Durchwischen' },   // A-0482
  profil: { id: 'menu:profil', title: '📋 Fragebogen / Profil', beschreibung: 'Ziele, Beschwerden, Vorlieben ansehen oder ändern' },
  termine: { id: 'menu:termine', title: '📅 Meine Termine', beschreibung: 'Ansehen, buchen oder absagen' },
  voll: { id: 'menu:voll', title: '👥 Wie voll ist es?', beschreibung: 'Auslastung im Studio gerade jetzt' },
  plan: { id: 'menu:plan', title: '💪 Mein Trainingsplan', beschreibung: 'Plan ansehen oder einen neuen anfragen' },
  shop: { id: 'menu:shop', title: '🛍 Shop', beschreibung: 'Deine Bestellungen oder direkt zum Shop' },
  vertrag: { id: 'menu:vertrag', title: '⏸ Pause / Vertrag', beschreibung: 'Ruhezeit, Kündigung, Bankverbindung, Adresse, Unterlagen' },
  zeiten: { id: 'menu:zeiten', title: '🕘 Öffnungszeiten', beschreibung: 'Unsere Zeiten und Ausnahmen' },
  // A-0494: im Mitglieder-Menü (10 Plätze voll) fassen „Öffnungszeiten“, „Wie voll ist es?“ und „Anfahrt“ zusammen
  studio: { id: 'menu:studio', title: 'ℹ️ Studio-Infos', beschreibung: 'Öffnungszeiten, Auslastung und Anfahrt' },
  ernaehrung: { id: 'menu:ernaehrung', title: '🥗 Ernährungstipps', beschreibung: 'Abnehmen, Muskelaufbau, Rezepte, Ernährungsplan' },
  team: { id: 'menu:team', title: '🙋 Mit dem Team sprechen', beschreibung: 'Ein Mensch aus dem Team meldet sich bei dir' },
  probe: { id: 'menu:probe', title: '🎟 Probetraining buchen', beschreibung: 'Kostenlos ausprobieren – Termin hier im Chat oder online' },
  preise: { id: 'menu:preise', title: '💶 Preise & Tarife', beschreibung: 'Alle Tarife mit aktuellen Preisen' },
  mitglied: { id: 'menu:mitglied', title: '📝 Mitglied werden', beschreibung: 'Vertrag direkt online abschließen' },
  anfahrt: { id: 'menu:anfahrt', title: '📍 Anfahrt', beschreibung: 'Adresse und Parken' },
  // Probetrainings-Gast mit Termin
  g_termin: { id: 'menu:g_termin', title: '📅 Mein Probetraining', beschreibung: 'Wann dein Probetraining ist' },
  g_aendern: { id: 'menu:g_aendern', title: '🔁 Verschieben/Absagen', beschreibung: 'Anderen Termin finden oder absagen' },
  ergebnisse: { id: 'menu:ergebnisse', title: '📊 Meine Ergebnisse', beschreibung: 'Deine Werte vom Probetraining als persönlicher Link' },   // A-0518 (nur mit WA_PT_ERGEBNIS_ANFRAGE, nur WhatsApp)
  g_mitbringen: { id: 'menu:g_mitbringen', title: '🎒 Was mitbringen?', beschreibung: 'Handtuch, Hallenschuhe und was es vor Ort gibt' },
  // Mitglied in Pause
  p_zeigen: { id: 'menu:p_zeigen', title: '⏸ Meine Pause', beschreibung: 'Von wann bis wann deine Ruhezeit läuft' },
  p_aendern: { id: 'menu:p_aendern', title: '🔁 Pause ändern', beschreibung: 'Verlängern oder früher beenden – per persönlichem Link' },
  // Mitglied mit laufender Kündigung
  k_ende: { id: 'menu:k_ende', title: '📄 Mein Vertragsende', beschreibung: 'Bis wann dein Vertrag läuft' },
  k_bleiben: { id: 'menu:k_bleiben', title: '💬 Doch bleiben?', beschreibung: 'Kündigung zurücknehmen – das Team klärt es mit dir' },
};
const MENUES = {
  mitglied: ['bereich', 'bericht', 'profil', 'termine', 'plan', 'shop', 'vertrag', 'studio', 'ernaehrung', 'team'],
  pause: ['p_zeigen', 'p_aendern', 'bereich', 'zeiten', 'shop', 'ernaehrung', 'team'],
  kuendigung: ['k_ende', 'k_bleiben', 'bereich', 'termine', 'ernaehrung', 'team'],
  lead: ['probe', 'preise', 'mitglied', 'ergebnisse', 'zeiten', 'voll', 'anfahrt', 'ernaehrung', 'team'],
  gast: ['g_termin', 'g_aendern', 'g_mitbringen', 'ergebnisse', 'anfahrt', 'zeiten', 'voll', 'team'],
};
const TYPEN = Object.keys(MENUES);
function istLeadTyp(typ) { return typ === 'lead' || typ === 'gast'; }

const UNTER = {
  profil: { body: 'Dein Lena-Profil (Ziele, Beschwerden, Vorlieben) – was möchtest du?', options: [{ id: 'menu:profil_zeigen', title: 'Profil ansehen' }, { id: 'menu:fragebogen', title: 'Fragebogen starten' }] },
  plan: { body: 'Dein Trainingsplan – was möchtest du?', options: [{ id: 'menu:plan_zeigen', title: 'Plan ansehen' }, { id: 'menu:plan_neu', title: 'Neuen Plan anfragen' }] },
  shop: { body: 'Shop – was möchtest du?', options: [{ id: 'menu:shop_bestellungen', title: 'Meine Bestellungen' }, { id: 'menu:shop_oeffnen', title: 'Zum Shop' }] },
  termine: { options: [{ id: 'menu:termin_buchen', title: 'Termin buchen' }, { id: 'menu:termin_absagen', title: 'Termin absagen' }] },
  vertrag: { body: 'Pause / Vertrag – worum geht es? Du bekommst einen persönlichen Link in den Mitgliederbereich.', options: [
    { id: 'menu:v_pause', title: 'Ruhezeit / Pause' }, { id: 'menu:v_cancel', title: 'Kündigung' }, { id: 'menu:v_payment', title: 'Bankverbindung' },
    { id: 'menu:v_address', title: 'Adresse / Kontakt' }, { id: 'menu:v_documents', title: 'Unterlagen' }] },
  probe: { options: [{ id: 'menu:probe_chat', title: 'Hier im Chat buchen' }] },
  studio: { body: 'Studio-Infos – was möchtest du wissen?', options: [{ id: 'menu:zeiten', title: 'Öffnungszeiten' }, { id: 'menu:voll', title: 'Wie voll ist es?' }, { id: 'menu:anfahrt', title: 'Anfahrt' }] },
  // A-0494 Ernährungstipps: Mitglieder mit Ernährungsplan + Beratung, Interessenten ohne „Mein Ernährungsplan“ (Modul ist für Mitglieder)
  // Emoji vorn: Website-Gäste schicken beim Antippen nur den Titel (ohne Kennung) – mit Emoji erkennt sie das Menü sicher (siehe erkenne)
  ernaehrung: { body: 'Ernährungstipps – wobei darf ich dir helfen? Das sind allgemeine Tipps und keine ärztliche oder ernährungsmedizinische Beratung.', options: [
    { id: 'menu:ern_abnehmen', title: '⚖️ Abnehmen' }, { id: 'menu:ern_muskel', title: '💪 Muskelaufbau' }, { id: 'menu:ern_training', title: '🏋️ Rund ums Training' },
    { id: 'menu:ern_eiweiss', title: '🛍 Eiweiß & Supplements' }, { id: 'menu:ern_rezepte', title: '🍽 Rezepte' }, { id: 'menu:ern_plan', title: '📲 Mein Ernährungsplan' },
    { id: 'menu:ern_beratung', title: '🙋 Persönliche Beratung' }] },
  ernaehrungLead: { options: [
    { id: 'menu:ern_abnehmen', title: '⚖️ Abnehmen' }, { id: 'menu:ern_muskel', title: '💪 Muskelaufbau' }, { id: 'menu:ern_training', title: '🏋️ Rund ums Training' },
    { id: 'menu:ern_eiweiss', title: '🛍 Eiweiß & Supplements' }, { id: 'menu:ern_rezepte', title: '🍽 Rezepte' }, { id: 'menu:ern_beratung', title: '🙋 Persönliche Beratung' }] },
  ernMehr: { options: [{ id: 'menu:ernaehrung', title: '➕ Mehr Tipps' }] },
  ernFolge: { options: [{ id: 'menu:ern_plan', title: '📲 Ernährungsplan' }, { id: 'menu:ern_beratung', title: '🙋 Beratung anfragen' }] },
  ernBeratung: { options: [{ id: 'menu:team', title: '✅ Ja, bitte melden' }, { id: 'menu:nein', title: '🙅 Nein, danke' }] },
  bleiben: { options: [{ id: 'menu:team', title: 'Ja, bitte melden' }, { id: 'menu:nein', title: 'Nein, danke' }] },
};
const VERTRAG_AKTION = { v_pause: 'pause', v_cancel: 'cancel', v_payment: 'payment', v_address: 'address', v_documents: 'documents', p_aendern: 'pause' };

// Feste Auslöser-Sätze für vorhandene Abläufe (gehen im Eingang statt des Knopf-Titels weiter)
const WEITER = {
  bericht: 'Mein Fit-Inn-Bericht',
  rueckblick: 'Mein Jahresrückblick',
  profil_zeigen: 'Profil zeigen',
  fragebogen: 'Fragebogen',
  plan_zeigen: 'Zeig mir meinen aktuellen Trainingsplan',
  plan_neu: 'Ich möchte einen neuen Trainingsplan von Lena',
  termin_buchen: 'Ich möchte einen Termin buchen',
  termin_absagen: 'Ich möchte einen Termin absagen',
  probe_chat: 'Ich möchte ein Probetraining buchen',
  g_aendern: 'Ich möchte meinen Probetraining-Termin verschieben oder absagen',
  ern_eiweiss: 'Welches Protein empfiehlst du mir?',   // A-0494: geht in die feste Shop-Empfehlung (A-0425)
  ergebnisse: 'Meine Ergebnisse',   // A-0518
};

const LINKS = {
  start: 'https://www.fit-inn-trier.de/',
  shop: 'https://shop.fit-inn-trier.de/',
  preise: 'https://www.fit-inn-trier.de/preise',
  mitglied: 'https://mitglieder.fit-inn-trier.de/mitglied-werden',
  probe: 'https://angebot.fit-inn-trier.de/konfigurator',
  karte: 'https://maps.google.com/?q=Fit-Inn+Trier,+Auf+Hirtenberg+8,+54296+Trier',
  rezepte: 'https://angebot.fit-inn-trier.de/rezepte',
};
// Feste Texte – nur belegte Aussagen (Hilfe-Artikel „Ausstattung“, Studio-Daten); keine Preise/Angebote erfunden.
const TXT = {
  menue: 'Wobei kann ich dir helfen? Tipp auf „Auswählen“ und such dir etwas aus. 🙂',
  menueText: 'Wobei kann ich dir helfen? Schreib mir einfach die Nummer:',
  menueWeb: 'Wobei kann ich dir helfen? Wähl einfach aus: 🙂',
  teamWeb: 'Das Team erreichst du telefonisch unter 0651 308524 oder per E-Mail an info@fit-inn-trier.de. Oder du nutzt oben im Chat-Menü „Nachricht ans Team“ – wir melden uns so schnell wie möglich.',
  geparkt: 'Unser Gespräch von eben bleibt gespeichert – schreib „weiter“, wenn du dort weitermachen möchtest.',
  team: 'Alles klar – ich gebe dein Anliegen an das Team weiter. Jemand meldet sich hier bei dir. 🙌',
  nein: 'Alles klar – sag einfach Bescheid, wenn ich dir noch helfen kann. 🙂',
  shop: 'Hier geht’s direkt zu unserem Shop: ' + LINKS.shop + '\nWenn du eine Empfehlung möchtest, schreib mir einfach, was du suchst. 🙂',
  preise: 'Alle Tarife mit aktuellen Preisen findest du hier: ' + LINKS.preise + '\nAm besten probierst du uns vorher kostenlos aus – dafür gibt es im Menü „Probetraining buchen“.',
  mitglied: 'Mitglied werden geht direkt online – Tarif aussuchen, Daten eingeben, fertig: ' + LINKS.mitglied + '\nLieber erst ausprobieren? Dann buch dir ein kostenloses Probetraining.',
  probe: 'Ein Probetraining ist kostenlos. Du kannst es hier im Chat mit mir buchen oder online: ' + LINKS.probe,
  anfahrt: 'Du findest uns hier: Auf Hirtenberg 8, 54296 Trier (Feyen). Kostenlose Parkplätze gibt es direkt am Studio.\nKarte: ' + LINKS.karte,
  mitbringen: 'Für dein Probetraining brauchst du nur:\n• ein Handtuch (an den Geräten Pflicht)\n• saubere Hallenschuhe\n• bequeme Sportkleidung\n\nUmkleiden und Duschen gibt es kostenlos, für die Schließfächer wird ein Schloss gestellt. Parken kannst du kostenlos direkt am Studio. 🙂',
  gastOhneTermin: 'Ich finde gerade keinen gebuchten Probetraining-Termin für dich. Möchtest du einen buchen?',
  bleiben: 'Schön, dass du überlegst zu bleiben! 🙂 Ob und wie du deine Kündigung zurücknehmen kannst, klärt das Team persönlich mit dir. Soll sich jemand bei dir melden?',
  keinePause: 'Ich finde gerade keine laufende Ruhezeit in deinem Vertrag. Wenn du eine Pause einlegen möchtest, schicke ich dir gern den Link dafür.',
  keinVertrag: 'Deine Vertragsdaten kann ich gerade nicht abrufen – versuch es gleich nochmal oder wähl „Mit dem Team sprechen“.',
  zeitenFehler: 'Die Öffnungszeiten kann ich gerade nicht abrufen – versuch es gleich nochmal oder schau auf https://www.fit-inn-trier.de/.',
  geschlossen: '👥 Gerade ist das Studio geschlossen – also ganz leer. 🙂',
  vollFehler: 'Die aktuelle Auslastung kann ich gerade nicht abrufen – versuch es gleich nochmal.',
  termineFehler: 'Deine Termine kann ich gerade nicht abrufen – versuch es gleich nochmal.',
  aus: 'Das geht gerade nicht über das Menü – schreib mir einfach, was du brauchst. 🙂',
  limit: 'Für heute habe ich dir schon einige Links geschickt – schreib mir, wenn du noch einen brauchst, dann hole ich jemanden aus dem Team dazu.',
  // A-0494 Ernährungstipps – feste, geprüfte Antworten (Quellen: Ernährungs-Tipps am Infoterminal nach DGE-Richtwerten, Rezeptseite, Ernährungsmodul der App,
  // Studio-Preise Stand 18.12.2026). Keine Diagnosen, keine Heilversprechen, keine Wirkversprechen zu Produkten.
  ernHinweis: '\n\nAllgemeine Tipps – keine ärztliche oder ernährungsmedizinische Beratung.',
  ernAbnehmen: '🥗 Abnehmen – ohne Crash-Diät\n\n• Ein kleines, dauerhaftes Energiedefizit ist alltagstauglicher als hungern. Wer satt bleibt, hält länger durch.\n• Etwa die Hälfte des Tellers: Gemüse – es sättigt mit wenig Kalorien.\n• Dazu eine Eiweißquelle und eine Beilage.\n• Mindestens 30 g Ballaststoffe am Tag: Vollkorn, Hülsenfrüchte, Gemüse, Obst, Haferflocken.',
  ernMuskel: '💪 Muskelaufbau\n\n• Baue zu jeder Hauptmahlzeit eine Eiweißquelle ein – Ei, Quark, Skyr, Fisch, Geflügel, Hülsenfrüchte oder Tofu.\n• Als Richtwert bei regelmäßigem Krafttraining gelten etwa 1,4 bis 2,0 g Eiweiß pro kg Körpergewicht und Tag. Bei Nierenerkrankungen sprich vorher mit deiner Ärztin oder deinem Arzt.',
  ernTraining: '🏋️ Rund ums Training\n\n• Nach dem Training reicht eine ausgewogene Mahlzeit mit Eiweiß und Kohlenhydraten innerhalb einiger Stunden – Pulver und Riegel sind kein Muss.\n• Trinken: Als Richtwert gelten etwa 1,5 Liter am Tag, bei Training und Hitze mehr. Wasser und ungesüßter Tee sind die beste Wahl.',
  ernEiweiss: '🛍 Eiweiß & Supplements findest du in unserem Shop: ' + LINKS.shop + '\nVersand per DHL innerhalb Deutschlands 4,90 €, ab 50 € versandkostenfrei.\nNahrungsergänzung ersetzt keine abwechslungsreiche Ernährung.',
  ernRezepte: '🍽 Unsere Rezepte zum Nachkochen findest du hier: ' + LINKS.rezepte,
  ernPlan: '📲 Dein Ernährungsplan steckt als Ernährungsmodul in der Fit-Inn-App und ist für Mitglieder kostenlos.\n\nSo geht’s: Fit-Inn-App öffnen → „Ernährungsplan erstellen“ → dem Hinweis folgen → Zusatzmodul kostenlos hinzubuchen → Einführung.\n\nErklärung: ' + ERN.SEITE + '\nApp laden: ' + ERN.APP,
  ernBeratung: '🙋 Persönliche Beratung\n\nBei uns gibt es:\n• Stoffwechselanalyse (Atemgasanalyse) – 99 €\n• Stoffwechsel-Coaching – 199 €\n\nDas Team erklärt dir gern, was zu dir passt. Soll sich jemand bei dir melden?',
};

function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }

const STICHWORT = /^(?:☰\s*)?(?:(?:das\s+)?(?:haupt)?men[üu]e?|menu|hilfe|optionen|was\s+kannst\s+du(?:\s+(?:alles|so))?(?:\s+(?:machen|tun))?|was\s+geht\s+hier)\s*[?!.]*$/i;
function stichwort(text) { const t = String(text || '').trim(); return t.length <= 40 && STICHWORT.test(t); }

// A-0482: „Mein Fit-Inn-Jahr“ (Jahresrückblick) nur für Nummern mit WA_RUECKBLICK; die Liste bleibt bei höchstens 10 Punkten
// (Öffnungszeiten entfallen dafür – die kennt Lena auch auf Zuruf).
function rueckblickAn(phone) { try { return require('./waRueckblick').an(phone); } catch (e) { return false; } }
function ergebnisAn(phone) { try { const A = require('./ptAnfrage'); let web = false; try { web = require('./kanal').web(); } catch (e) {} return !web && !!phone && A.fuer(phone); } catch (e) { return false; } }   // A-0518
function punkte(typ, phone) {
  let l = (MENUES[typ] || MENUES.mitglied).slice();
  if (!ergebnisAn(phone)) l = l.filter((k) => k !== 'ergebnisse');   // A-0518: Eintrag nur mit Schalter und nur auf WhatsApp
  if ((typ === 'mitglied' || !MENUES[typ]) && phone && rueckblickAn(phone)) { l = l.filter((k) => k !== 'zeiten' && k !== 'studio'); l.splice(Math.min(2, l.length), 0, 'rueckblick'); }
  return l.map((k) => P[k]);
}
const ALLE_UNTER = Object.keys(UNTER).reduce((a, k) => a.concat(UNTER[k].options || []), []).concat([{ id: 'menu:nein', title: 'Nein, danke' }]);
const IDS = new Set(Object.keys(P).map((k) => P[k].id).concat(ALLE_UNTER.map((o) => o.id)).concat([KNOPF.id]));

/** Die Menü-Nachricht (Liste mit Beschreibungen; content = eigene Twilio-Vorlage je Typ, sonst allgemeine Liste). */
function nachricht(typ, o) {
  o = o || {};
  if (!MENUES[typ]) typ = 'mitglied';
  const p = punkte(typ, o.phone);
  const vor = o.geparkt ? TXT.geparkt + '\n\n' : '';
  let web = false; try { web = require('./kanal').web(); } catch (e) {}
  return {
    typ: typ,
    body: vor + (web ? TXT.menueWeb : TXT.menue),
    options: p.map((x) => ({ id: x.id, title: x.title, beschreibung: x.beschreibung })),
    content: 'menue_' + typ,
    nummeriert: vor + TXT.menueText + '\n' + p.map((x, i) => (i + 1) + '. ' + x.title).join('\n'),
  };
}

async function gezeigtMerken(key, typ) { if (!key) return; try { await KV.set('wamenue:z:' + key, { at: Date.now(), typ: typ || null }, MENUE_TTL); } catch (e) {} }
async function gezeigt(key) { if (!key) return null; try { return (await KV.getJSON('wamenue:z:' + key)) || null; } catch (e) { return null; } }
function punktVon(id) { return id === KNOPF.id ? 'open' : String(id).slice(5); }

/**
 * Eingang prüfen. msg: { text, payload } · typ: Kundentyp · key: Merker (Mitglied-Id bzw. Nummer)
 * → null | { punkt: 'open' | '<name>', wie: 'id'|'titel'|'stichwort'|'nummer' }
 * Getippte Titel ohne Emoji und Nummern zählen nur, wenn das Menü in den letzten 2 h gezeigt wurde.
 */
async function erkenne(msg, typ, key) {
  msg = msg || {};
  const payload = String(msg.payload || '').trim(), text = String(msg.text || '').trim();
  for (const c of [payload, text]) { if (/^menu:[a-z_]{2,30}$/.test(c) && IDS.has(c)) return { punkt: punktVon(c), wie: 'id' }; }
  if (!text) return null;
  if (stichwort(text)) return { punkt: 'open', wie: 'stichwort' };
  const alle = Object.keys(P).map((k) => P[k]).concat(ALLE_UNTER).concat([KNOPF]);
  const exakt = alle.find((x) => x.title === text && /[^\p{L}\p{N}\s,./-]/u.test(x.title.charAt(0)));   // Titel mit Emoji vorne = sicher ein Menü-Knopf
  if (exakt) return { punkt: punktVon(exakt.id), wie: 'titel' };
  const z = await gezeigt(key);
  if (!z) return null;
  const n = norm(text);
  const eigene = punkte(z.typ || typ, msg.phone).concat(ALLE_UNTER);
  const lose = eigene.find((x) => norm(x.title) === n);
  if (lose) return { punkt: punktVon(lose.id), wie: 'titel' };
  if (/^([1-9]|10)$/.test(text)) { const p = punkte(z.typ || typ, msg.phone)[parseInt(text, 10) - 1]; if (p) return { punkt: punktVon(p.id), wie: 'nummer' }; }
  return null;
}

// ── Menü-Knopf an Lenas Antwort hängen ──
async function taktLaden(key) { try { return (await KV.getJSON('wamenue:t:' + key)) || { n: 0, at: 0 }; } catch (e) { return { n: 0, at: 0 }; } }
async function taktSetzen(key, v) { try { await KV.set('wamenue:t:' + key, v, 24 * 3600); } catch (e) {} }

/**
 * Optionen für Lenas Nachricht mit Menü-Knopf. options: [{id,title}] (0–9 Antwort-Optionen).
 * o: { fest, team, fensterOffen, key, jetzt } → { options, art: 'qr'|'liste'|'nur_menue' } | null (kein Menü – Original bleibt)
 */
async function anhaengen(options, o) {
  o = o || {};
  if (o.fest || o.team || o.fensterOffen === false) return null;
  const op = (Array.isArray(options) ? options : []).filter((x) => x && x.title);
  if (op.some((x) => /^menu:/.test(String(x.id || ''))) || op.length > 9) return null;   // schon ein Menü / zu viele
  if (op.some((x) => /^(finn:(ok|no):|wa:resume:|jr:)/.test(String(x.id || '')))) return null;   // Bestätigen/Abbrechen, Weitermachen, Einwilligung: nicht ablenken
  const jetzt = o.jetzt || Date.now();
  if (op.length === 0) {
    const t = o.key ? await taktLaden(o.key) : { n: 0, at: 0 };
    const zeigen = !t.at || (t.n + 1) >= takt() || (jetzt - Number(t.at || 0)) >= TAKT_PAUSE_MS;
    if (!zeigen) { if (o.key) await taktSetzen(o.key, { n: (t.n || 0) + 1, at: t.at }); return null; }
    if (o.key) await taktSetzen(o.key, { n: 0, at: jetzt });
    return { options: [KNOPF], art: 'nur_menue' };
  }
  if (o.key) await taktSetzen(o.key, { n: 0, at: jetzt });
  const neu = op.map((x) => ({ id: String(x.id || ''), title: String(x.title) })).concat([KNOPF]);
  return { options: neu, art: neu.length <= 3 ? 'qr' : 'liste' };
}

// ── Feste Antworten ──
const TAG = { MONDAY: 'Mo', TUESDAY: 'Di', WEDNESDAY: 'Mi', THURSDAY: 'Do', FRIDAY: 'Fr', SATURDAY: 'Sa', SUNDAY: 'So' };
const hm = (t) => String(t || '').slice(0, 5);
function datumDe(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? (m[3] + '.' + m[2] + '.' + m[1]) : ''; }
function zeitenText(d, jetzt) {
  d = d || {};
  const gruppen = [];
  (Array.isArray(d.openingHours) ? d.openingHours : []).forEach((h) => {
    if (!h) return;
    const von = h.dayOfWeekFrom || h.dayOfWeek, bis = h.dayOfWeekTo || h.dayOfWeek;
    const tage = TAG[von] ? (bis && bis !== von && TAG[bis] ? TAG[von] + '–' + TAG[bis] : TAG[von]) : '';
    const a = hm(h.timeFrom || h.from), b = hm(h.timeTo || h.to);
    if (!tage || !a || !b) return;
    const g = gruppen.find((x) => x.tage === tage);
    if (g) g.zeiten.push(a + '–' + b); else gruppen.push({ tage: tage, zeiten: [a + '–' + b] });
  });
  if (!gruppen.length) return null;
  const heute = new Date(jetzt || Date.now()).toISOString().slice(0, 10);
  const sonder = (Array.isArray(d.closingHours) ? d.closingHours : []).filter((c) => c && String(c.dateTimeTo || c.dateTimeFrom || '').slice(0, 10) >= heute).slice(0, 4)
    .map((c) => '• ' + datumDe(c.dateTimeFrom) + (c.reason ? ' (' + String(c.reason).slice(0, 40) + ')' : '') + ': geschlossen');
  return '🕘 Unsere Öffnungszeiten:\n' + gruppen.map((g) => g.tage + ': ' + g.zeiten.join(' und ') + ' Uhr').join('\n') + (sonder.length ? '\n\nAusnahmen:\n' + sonder.join('\n') : '');
}
function vollText(d) {
  d = d || {};
  const max = Number.isFinite(d.max) ? d.max : (Number.isFinite(d.capacity) ? d.capacity : null);
  const p = Number.isFinite(d.percent) ? d.percent : (Number.isFinite(d.count) && max > 0 ? Math.round(d.count / max * 100) : null);
  const st = d.status || (d.level === 'red' ? 'high' : d.level === 'yellow' ? 'medium' : d.level === 'green' ? 'low' : null) || (p == null ? null : (p >= 70 ? 'high' : p >= 40 ? 'medium' : 'low'));
  if (!st) return null;
  const satz = st === 'high' ? 'Gerade ist es ziemlich voll' : st === 'medium' ? 'Gerade ist gut was los, es gibt aber noch Platz' : 'Gerade ist es angenehm ruhig';
  return '👥 ' + satz + (p != null ? ' (etwa ' + p + ' % Auslastung)' : '') + '.';
}
const FMT = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function wann(iso) { try { return FMT.format(new Date(iso)).replace(',', '') + ' Uhr'; } catch (e) { return String(iso); } }
function termineText(list) {
  const z = (Array.isArray(list) ? list : []).filter((a) => a && a.start).slice(0, 5).map((a) => '• ' + wann(a.start) + ' – ' + String(a.title || 'Termin').slice(0, 60));
  return z.length ? '📅 Deine nächsten Termine:\n' + z.join('\n') + '\n\nMöchtest du einen Termin buchen oder absagen?' : '📅 Du hast gerade keinen Termin gebucht. Möchtest du einen buchen?';
}
function pauseText(per) {
  if (!per) return TXT.keinePause;
  const bis = per.unlimited ? 'ohne festes Ende' : (per.endDate ? 'bis ' + datumDe(per.endDate) : '');
  return '⏸ Deine Ruhezeit läuft' + (per.startDate ? ' seit ' + datumDe(per.startDate) : '') + (bis ? ' ' + bis : '') + '.'
    + (per.state === 'PENDING_VERIFICATION' ? ' Sie wird gerade noch vom Team geprüft.' : '')
    + '\n\nVerlängern oder früher beenden geht über „Pause ändern“ im Menü.';
}
function endeText(c) {
  if (!c) return TXT.keinVertrag;
  const tarif = c.rateName ? ' Tarif: ' + c.rateName + '.' : '';
  if (!(c.cancelled || c.cancellationDate)) {   // keine Kündigung eingetragen → nur die Vertragsdaten, nichts behaupten
    return '📄 Für deinen Vertrag ist keine Kündigung eingetragen.' + tarif + (c.nextCancellationDate ? ' Nächstmöglich kündbar zum ' + (datumDe(c.nextCancellationDate) || c.nextCancellationDate) + '.' : '');
  }
  const bis = c.endDate || c.cancellationDate;
  return '📄 ' + (bis ? 'Dein Vertrag ist gekündigt und läuft bis zum ' + (datumDe(bis) || bis) + '.' : 'Für deinen Vertrag ist eine Kündigung eingetragen.') + tarif
    + '\n\nBis dahin kannst du ganz normal weiter trainieren. 💪';
}

// Hat das Studio gerade geöffnet? (Berliner Zeit, Wochenzeiten + Schließtage) → true | false | null (unbekannt)
const WT = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const REIHE = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
function berlin(jetzt) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(jetzt || Date.now()));
  const g = (t) => (f.find((x) => x.type === t) || {}).value;
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[g('weekday')];
  return { tag: WT[wd], hm: g('hour') + ':' + g('minute'), iso: g('year') + '-' + g('month') + '-' + g('day') + 'T' + g('hour') + ':' + g('minute') };
}
function offenJetzt(d, jetzt) {
  const rows = d && Array.isArray(d.openingHours) ? d.openingHours : [];
  if (!rows.length) return null;
  const b = berlin(jetzt);
  if ((Array.isArray(d.closingHours) ? d.closingHours : []).some((c) => c && String(c.dateTimeFrom || '').slice(0, 16) <= b.iso && b.iso < String(c.dateTimeTo || '').slice(0, 16))) return false;
  return rows.some((h) => {
    const von = REIHE.indexOf(h.dayOfWeekFrom || h.dayOfWeek), bis = REIHE.indexOf(h.dayOfWeekTo || h.dayOfWeek), t = REIHE.indexOf(b.tag);
    if (von < 0 || bis < 0 || t < von || t > bis) return false;
    return hm(h.timeFrom || h.from) <= b.hm && b.hm < hm(h.timeTo || h.to);
  });
}

// Laufende Pause (heute zwischen Start und Ende bzw. ohne Ende)
function laufendePause(list, jetzt) {
  const heute = new Date(jetzt || Date.now()).toISOString().slice(0, 10);
  const cur = (list && Array.isArray(list.current) ? list.current : (list && list.current ? [list.current] : []));
  return cur.find((p) => p && (!p.startDate || String(p.startDate).slice(0, 10) <= heute) && (p.unlimited || !p.endDate || String(p.endDate).slice(0, 10) >= heute)) || null;
}

function standardDeps() {
  const ML = () => require('./finn/magicline');
  return {
    hours: async () => { const r = await ML().studio.hours(); return r && r.ok ? r.data : null; },
    utilization: async () => { const r = await ML().studio.utilization(); return r && r.ok ? r.data : null; },
    termine: async (mid) => { const r = await ML().appointments.mine(mid); return r && r.ok ? r.data : null; },
    vertrag: async (mid) => { const r = await ML().contract.get(mid); return r && r.ok ? r.data : null; },
    pausen: async (contractId) => { const r = await ML().pause.list(contractId); return r && r.ok ? r.data : null; },
    mitgliederLink: async (mid) => require('./chatAuth').waLinkReply(mid),
    selbst: async (mid, action, verified) => require('./waSelfService').reply({ memberId: mid, action: action, verified: verified }),
    berichtAn: () => { try { return require('./waBericht').on(); } catch (e) { return false; } },
    kennenlernenAn: () => { try { return require('./waKennenlernen').on(); } catch (e) { return false; } },
    shopEmpfehlungAn: () => { try { return require('./waShopEmpfehlung').on(); } catch (e) { return false; } },
  };
}
let deps = standardDeps();
function _setDeps(d) { deps = Object.assign(standardDeps(), d || {}); }   // nur Tests

/**
 * Kundentyp bestimmen (10 Min gemerkt). ctx: { lead, memberId, gast: { at } | null }
 * Mitglied: laufende Pause → 'pause', eingetragene Kündigung → 'kuendigung', sonst 'mitglied'. Interessent: gebuchtes
 * Probetraining in der Zukunft → 'gast', sonst 'lead'. Daten nicht abrufbar → normales Menü (nie raten).
 */
async function typ(ctx) {
  ctx = ctx || {};
  if (ctx.lead) return ctx.gast && ctx.gast.at && Number(ctx.gast.at) > Date.now() - 2 * 3600 * 1000 ? 'gast' : 'lead';
  const mid = ctx.memberId;
  if (mid == null || /^wa/i.test(String(mid))) return 'mitglied';
  try { const m = await KV.getJSON('wamenue:typ:' + mid); if (m && MENUES[m.typ]) return m.typ; } catch (e) {}
  let t = 'mitglied';
  try {
    const c = await deps.vertrag(mid);
    if (c && (c.cancelled || c.cancellationDate)) t = 'kuendigung';
    else if (c && c.contractId != null) { const l = await deps.pausen(c.contractId); if (laufendePause(l)) t = 'pause'; }
  } catch (e) { t = 'mitglied'; }
  try { await KV.set('wamenue:typ:' + mid, { typ: t, at: Date.now() }, TYP_TTL); } catch (e) {}
  return t;
}

// A-0494: feste Ernährungs-Antworten, jede mit Folge-Knöpfen (der Menü-Knopf kommt in ausfuehren() dazu)
function ernMit(text, options) { return { art: 'auswahl', body: text, options: options }; }
function ernAntwort(p, lead) {
  const mehr = UNTER.ernMehr.options;
  const plan = UNTER.ernFolge.options[0], beratung = UNTER.ernFolge.options[1];
  const folge = lead ? [mehr[0], beratung] : [mehr[0], plan];
  if (p === 'ern_abnehmen') return ernMit(TXT.ernAbnehmen + TXT.ernHinweis, folge);
  if (p === 'ern_muskel') return ernMit(TXT.ernMuskel + TXT.ernHinweis, folge);
  if (p === 'ern_training') return ernMit(TXT.ernTraining + TXT.ernHinweis, folge);
  if (p === 'ern_rezepte') return ernMit(TXT.ernRezepte, folge);
  if (p === 'ern_eiweiss') {   // Mitglied: feste Shop-Empfehlung (A-0425, mit Kauf-Link), sonst fester Shop-Link; Interessent: immer der feste Text
    if (!lead && deps.shopEmpfehlungAn()) return { art: 'weiter', text: WEITER.ern_eiweiss };
    return ernMit(TXT.ernEiweiss, [mehr[0]]);
  }
  if (p === 'ern_plan') return lead ? ernMit(TXT.ernPlan, [mehr[0], beratung]) : ernMit(TXT.ernPlan + TXT.ernHinweis, [beratung, mehr[0]]);
  if (p === 'ern_beratung') return ernMit(TXT.ernBeratung + TXT.ernHinweis, UNTER.ernBeratung.options);
  return { art: 'menue', nachricht: nachricht(lead ? 'lead' : 'mitglied') };
}

/**
 * Einen Menüpunkt ausführen (fester Weg). ctx: { typ, memberId, verified, gast: { at } }
 * → { art:'menue', nachricht } | { art:'text', text, link? } | { art:'auswahl', body, options } | { art:'weiter', text, plan?, daten? } | { art:'team', text }
 */
async function ausfuehrenRoh(punkt, ctx) {
  ctx = ctx || {};
  const t = MENUES[ctx.typ] ? ctx.typ : 'mitglied';
  const lead = istLeadTyp(t);
  const p = String(punkt || '');
  try {
    if (p === 'open') return { art: 'menue', nachricht: nachricht(t, { geparkt: !!ctx.geparkt, phone: ctx.phone }) };
    if (p === 'team') return { art: 'team', text: TXT.team };
    if (p === 'nein') return { art: 'text', text: TXT.nein };
    if (p === 'studio') return { art: 'auswahl', body: UNTER.studio.body, options: UNTER.studio.options };
    if (p === 'ernaehrung') return { art: 'auswahl', body: UNTER.ernaehrung.body, options: (lead ? UNTER.ernaehrungLead : UNTER.ernaehrung).options };
    if (/^ern_/.test(p)) return ernAntwort(p, lead);
    if (p === 'zeiten') { const x = zeitenText(await deps.hours()); return { art: 'text', text: x || TXT.zeitenFehler }; }
    if (p === 'voll') {
      const h = await deps.hours().catch(() => null);
      if (offenJetzt(h, ctx.jetzt) === false) return { art: 'text', text: TXT.geschlossen + (zeitenText(h, ctx.jetzt) ? '\n\n' + zeitenText(h, ctx.jetzt) : '') };
      const x = vollText(await deps.utilization()); return { art: 'text', text: x || TXT.vollFehler };
    }
    if (p === 'anfahrt') return { art: 'text', text: TXT.anfahrt };
    if (p === 'g_mitbringen' || p === 'mitbringen') return { art: 'text', text: TXT.mitbringen };
    if (lead) {
      if (p === 'preise' || p === 'mitglied') return { art: 'text', text: TXT[p] };
      if (p === 'probe') return { art: 'auswahl', body: TXT.probe, options: UNTER.probe.options };
      if (p === 'probe_chat' || p === 'g_aendern') return { art: 'weiter', text: WEITER[p] };
      if (p === 'ergebnisse') return ergebnisAn(ctx.phone) ? { art: 'weiter', text: WEITER.ergebnisse } : { art: 'text', text: TXT.aus };   // A-0518
      if (p === 'g_termin') {
        if (!(ctx.gast && ctx.gast.at)) return { art: 'auswahl', body: TXT.gastOhneTermin, options: UNTER.probe.options };
        return { art: 'auswahl', body: '📅 Dein Probetraining ist am ' + wann(new Date(Number(ctx.gast.at)).toISOString()) + '. Wir freuen uns auf dich! 💪', options: [{ id: 'menu:g_aendern', title: 'Verschieben/Absagen' }, { id: 'menu:g_mitbringen', title: 'Was mitbringen?' }] };
      }
      return { art: 'menue', nachricht: nachricht(t, { phone: ctx.phone }) };   // Mitglieder-Punkt bei einem Interessenten → eigenes Menü
    }
    if (p === 'bereich') { const r = await deps.mitgliederLink(ctx.memberId); return { art: 'text', text: (r && r.text) || TXT.aus, link: !!(r && r.ok) }; }
    if (p === 'rueckblick') return rueckblickAn(ctx.phone) ? { art: 'weiter', text: WEITER.rueckblick } : { art: 'text', text: TXT.aus };   // A-0482
    if (p === 'bericht') return deps.berichtAn() ? { art: 'weiter', text: WEITER.bericht } : { art: 'text', text: TXT.aus };
    if (p === 'profil') return deps.kennenlernenAn() ? { art: 'auswahl', body: UNTER.profil.body, options: UNTER.profil.options } : { art: 'text', text: TXT.aus };
    if (p === 'profil_zeigen' || p === 'fragebogen') return deps.kennenlernenAn() ? { art: 'weiter', text: WEITER[p] } : { art: 'text', text: TXT.aus };
    if (p === 'termine') {
      const l = await deps.termine(ctx.memberId);
      if (!l) return { art: 'text', text: TXT.termineFehler };
      return { art: 'auswahl', body: termineText(l), options: l.length ? UNTER.termine.options : [UNTER.termine.options[0], { id: 'menu:nein', title: 'Nein, danke' }] };
    }
    if (p === 'termin_buchen' || p === 'termin_absagen') return { art: 'weiter', text: WEITER[p] };
    if (p === 'plan') return { art: 'auswahl', body: UNTER.plan.body, options: UNTER.plan.options };
    if (p === 'plan_zeigen') return { art: 'weiter', text: WEITER.plan_zeigen, daten: true };
    if (p === 'plan_neu') return { art: 'weiter', text: WEITER.plan_neu, plan: true };
    if (p === 'shop') return { art: 'auswahl', body: UNTER.shop.body, options: UNTER.shop.options };
    if (p === 'shop_oeffnen') return { art: 'text', text: TXT.shop };
    if (p === 'shop_bestellungen') { const r = await deps.selbst(ctx.memberId, 'shop', ctx.verified); return { art: 'text', text: (r && r.ok && r.text) || TXT.aus }; }
    if (p === 'vertrag') return { art: 'auswahl', body: UNTER.vertrag.body, options: UNTER.vertrag.options };
    if (p === 'p_zeigen') {
      const c = await deps.vertrag(ctx.memberId);
      if (!c) return { art: 'text', text: TXT.keinVertrag };
      const per = c.contractId != null ? laufendePause(await deps.pausen(c.contractId)) : null;
      return { art: 'text', text: pauseText(per) };
    }
    if (p === 'k_ende') return { art: 'text', text: endeText(await deps.vertrag(ctx.memberId)) };
    if (p === 'k_bleiben') return { art: 'auswahl', body: TXT.bleiben, options: UNTER.bleiben.options };
    if (VERTRAG_AKTION[p]) {
      const r = await deps.selbst(ctx.memberId, VERTRAG_AKTION[p], ctx.verified);
      if (r && r.ok) return { art: 'text', text: r.text, link: r.url || null, thema: VERTRAG_AKTION[p] };
      return { art: 'text', text: r && r.error === 'rate_limited' ? TXT.limit : TXT.aus };
    }
    if (p === 'preise' || p === 'mitglied' || p === 'probe') return { art: 'text', text: TXT[p] };
  } catch (e) { return { art: 'text', text: TXT.aus }; }
  return { art: 'menue', nachricht: nachricht(t, { phone: ctx.phone }) };
}

/**
 * A-0494 (Markus 19.12.2026: „Hier fehlt als Beispiel auch noch mal der Menüpunkt“): JEDE Unterauswahl und jede feste Folgeantwort im Menü
 * trägt „☰ Menü“. auswahl → Knopf als letzter Eintrag (2 Optionen + Menü = 3 Knöpfe, mehr = Liste); text/team → menue: true
 * (Aufrufer schickt den Text mit dem Menü-Knopf). „weiter“ geht in einen Ablauf, dessen Rückfragen den Knopf über anhaengen() bekommen.
 */
async function ausfuehren(punkt, ctx) {
  const r = await ausfuehrenRoh(punkt, ctx);
  if (!r) return r;
  if (r.art === 'auswahl') {
    const op = Array.isArray(r.options) ? r.options.filter(Boolean) : [];
    if (!op.some((x) => x.id === KNOPF.id)) r.options = op.slice(0, 9).concat([KNOPF]);
  } else if (r.art === 'text' || r.art === 'team') r.menue = true;
  return r;
}

/** Nach einem Menü-Weg in einen Ablauf: die nächste Info-Antwort bekommt den Menü-Knopf (nicht erst jede 3.). */
async function naechsteMitMenue(key) {
  if (!key) return;
  const t = await taktLaden(key);
  await taktSetzen(key, { n: Math.max(0, takt() - 1), at: t.at || Date.now() });
}

/** Inhalt der eigenen Twilio-Menü-Vorlage je Typ (Liste mit Beschreibungen, Text {{1}}). */
function vorlagenInhalt(typ) {
  return {
    friendly_name: 'fi_wa_menue_' + typ + (typ === 'gast' ? '_v1' : '_v2'), language: 'de',
    variables: { 1: TXT.menue },
    types: { 'twilio/list-picker': { body: '{{1}}', button: 'Auswählen', items: punkte(typ).map((x) => ({ id: x.id, item: x.title, description: x.beschreibung })) } },
  };
}

module.exports = { on, fuer, webAn, fuerGespraech, stufe, takt, KNOPF, P, MENUES, TYPEN, UNTER, WEITER, LINKS, TXT, IDS, istLeadTyp, stichwort, punkte, nachricht, erkenne, gezeigtMerken, gezeigt, anhaengen, typ, ausfuehren, naechsteMitMenue, zeitenText, vollText, termineText, pauseText, endeText, offenJetzt, laufendePause, vorlagenInhalt, _setDeps, digits };
