'use strict';

/**
 * Zentrale Datenschutz-Schicht der Mitglieder-App.
 *
 * - beweissichere, versionierte Einwilligungsereignisse (Art. 7/9 DSGVO)
 * - vollständiger App-Datenexport (Art. 15/20 DSGVO)
 * - Löschung der freiwilligen App-Daten (Art. 17 DSGVO)
 *
 * Vertrags-, Beitrags- und steuerrechtlich aufzubewahrende Daten in Magicline
 * werden bewusst nicht automatisiert gelöscht. Sie werden im Export kenntlich
 * gemacht und müssen im Einzelfall nach dem gesetzlichen Löschkonzept behandelt
 * werden.
 */

const crypto = require('crypto');
const { redisPipeline, hasStore } = require('./store');

const POLICY_VERSION = '2026-07-21.1';
const CONSENT_SCHEMA_VERSION = 2;
const CONSENT_TTL = 6 * 365 * 24 * 3600; // minimales Nachweisprotokoll, danach automatische Löschung
const CONSENT_CAP = 100;
const CKEY = (id) => 'privacy:consent:' + String(id);

const DEFINITIONS = Object.freeze({
  ai_health_profile: {
    title: 'Gesundheitsangaben im Lena-Profil',
    purpose: 'Personalisierung sicherer Trainings- und Ernährungshinweise durch Lena',
    categories: ['Beschwerden', 'Schonhinweise', 'Körper- und Zieldaten'],
    recipients: ['Fit-Inn Trier', 'Vercel', 'Amazon Web Services (Amazon Bedrock)'],
    text: 'Ich willige ausdrücklich ein, dass Fit-Inn Trier meine freiwilligen Gesundheits- und Körperangaben verarbeitet und die für meine konkrete Anfrage erforderlichen Angaben an Lena über Amazon Bedrock innerhalb der EU übermittelt. Die Verarbeitung dient nur meinen persönlichen Trainings- und Ernährungshinweisen, nicht Werbung oder medizinischer Diagnose. Die Einwilligung ist freiwillig und jederzeit widerrufbar.',
  },
  nutrition_health: {
    title: 'Ernährungs- und Gesundheitsdaten',
    purpose: 'Ernährungsprotokoll, Berechnungen sowie persönliche KI-gestützte Ernährungspläne',
    categories: ['Ernährung', 'Gewicht', 'Körperdaten', 'Allergien und Unverträglichkeiten'],
    recipients: ['Fit-Inn Trier', 'Vercel', 'Amazon Web Services (Amazon Bedrock)'],
    text: 'Ich willige ausdrücklich ein, dass Fit-Inn Trier meine Angaben zu Ernährung, Gewicht, Körper und Gesundheit für mein Ernährungsmodul verarbeitet. Für von mir gestartete KI-Funktionen werden nur erforderliche Angaben über Amazon Bedrock innerhalb der EU verarbeitet. Keine Nutzung für Werbung oder Modelltraining. Die Einwilligung ist freiwillig und jederzeit widerrufbar.',
  },
  vital_health: {
    title: 'Vital- und Trainingsdaten',
    purpose: 'Persönliche Wellness-, Erholungs- und Trainingshinweise',
    categories: ['Puls', 'HRV', 'Schlaf', 'Vitalwerte', 'Trainingsbelastung'],
    recipients: ['Fit-Inn Trier', 'Vercel', 'Amazon Web Services (Amazon Bedrock)'],
    text: 'Ich willige ausdrücklich ein, dass Fit-Inn Trier meine Puls-, HRV-, Schlaf-, Vital- und Trainingsdaten für persönliche Wellness- und Trainingshinweise verarbeitet. Soweit ich eine Lena-Auswertung starte, werden nur erforderliche Angaben über Amazon Bedrock innerhalb der EU verarbeitet. Kein Medizinprodukt, keine Diagnose. Die Einwilligung ist freiwillig und jederzeit widerrufbar.',
  },
  vital_team_share: {
    title: 'Vitalstatus mit Trainerteam teilen',
    purpose: 'Anzeige eines zusammengefassten Bereitschaftsstatus für das Trainerteam',
    categories: ['aggregierte Trainingsbereitschaft'],
    recipients: ['Fit-Inn Trier Trainerteam'],
    text: 'Ich willige ein, dass das Fit-Inn-Trainerteam meinen zusammengefassten Bereitschaftsstatus sehen darf. Rohwerte werden nicht angezeigt. Diese zusätzliche Freigabe ist freiwillig und jederzeit widerrufbar.',
  },
  finn_memory: {
    title: 'Lena-Gedächtnis',
    purpose: 'Vom Mitglied ausgewählte Angaben für spätere Lena-Gespräche merken',
    categories: ['freiwillig gemerkte Präferenzen und Ziele'],
    recipients: ['Fit-Inn Trier', 'Vercel', 'Amazon Web Services (nur bei einer neuen Anfrage)'],
    text: 'Ich willige ein, dass Lena ausgewählte Angaben für meine späteren Gespräche speichern darf. Ich kann einzelne oder alle Merkpunkte jederzeit löschen und die Funktion jederzeit ausschalten.',
  },
  lifestyle_health: {
    title: 'Lebensstil-Selbstauskunft',
    // Seit September 2026 gibt es kein „Vitalalter“ mehr; die Selbstauskunft ist aus
    // der App genommen. Bereits erteilte Einwilligungen bleiben nachweisbar, gespeicherte
    // Angaben fließen nur noch in FINNs Kontext – bis zum Widerruf oder zur Löschung.
    purpose: 'Persönliche Wellness-Hinweise',
    categories: ['Schlaf', 'Stress', 'Sitzen', 'Rauchen'],
    recipients: ['Fit-Inn Trier', 'Vercel', 'Amazon Web Services (nur bei Lena-Auswertung)'],
    text: 'Ich willige ausdrücklich ein, dass Fit-Inn Trier meine freiwilligen Lebensstil-Angaben für persönliche Wellness-Hinweise verarbeitet. Die Einwilligung ist freiwillig und jederzeit widerrufbar.',
  },
  body_analysis_health: {
    title: 'KÃ¶rperanalyse- und Fortschrittsdaten',
    purpose: 'PersÃ¶nlicher KÃ¶rperwerteverlauf sowie auf Wunsch sichere Lena-Auswertung',
    categories: ['Gewicht', 'KÃ¶rperfett', 'Muskelmasse', 'UmfÃ¤nge', 'InBody-Messwerte'],
    recipients: ['Fit-Inn Trier', 'Vercel', 'Amazon Web Services (nur bei einer gestarteten Lena-Auswertung oder Foto-Auslese)'],
    text: 'Ich willige ausdrÃ¼cklich ein, dass Fit-Inn Trier meine freiwilligen KÃ¶rperanalyse-, Gewichts- und Umfangsdaten fÃ¼r meinen persÃ¶nlichen Verlauf verarbeitet. Wenn ich eine Foto-Auslese oder Lena-Auswertung starte, werden nur erforderliche Angaben Ã¼ber Amazon Bedrock innerhalb der EU verarbeitet. Keine Diagnose, keine Werbung und kein Modelltraining. Die Einwilligung ist freiwillig und jederzeit widerrufbar.',
  },
  // WhatsApp (Lena Journeys). Der Text ist derselbe, der bei der Einwilligung gezeigt wird
  // (lib/journeys/consent.TEXTS); die Einwilligung hängt dort an der Rufnummer und wird
  // hier für Mitglieder zusätzlich nachgewiesen.
  wa_service: {
    title: 'WhatsApp: Terminerinnerungen',
    purpose: 'Erinnerungen an gebuchte Termine und Hinweise zur Mitgliedschaft per WhatsApp',
    categories: ['Rufnummer', 'Vorname', 'Termine'],
    recipients: ['Fit-Inn Trier', 'Twilio (WhatsApp-Anbieter)', 'WhatsApp Ireland / Meta', 'Vercel'],
    text: 'Ich möchte von Fit-Inn Trier per WhatsApp an meine Termine (z. B. Probetraining oder Einführungstraining) erinnert werden und Hinweise zu meiner Anmeldung bzw. Mitgliedschaft erhalten. Abmeldung jederzeit mit der Nachricht „STOP".',
  },
  wa_marketing: {
    title: 'WhatsApp: Motivation, Tipps und Angebote',
    purpose: 'Motivation und Hinweise auf Basis der Trainingshäufigkeit (Check-ins), Tipps und Angebote per WhatsApp',
    categories: ['Rufnummer', 'Vorname', 'Anzahl und Häufigkeit der Check-ins'],
    recipients: ['Fit-Inn Trier', 'Twilio (WhatsApp-Anbieter)', 'WhatsApp Ireland / Meta', 'Vercel'],
    text: 'Ich möchte von Fit-Inn Trier per WhatsApp Motivation, Hinweise zu meinem Trainingsfortschritt, Tipps und Angebote erhalten (höchstens zwei Nachrichten pro Woche). Dafür wertet Fit-Inn die Anzahl und Häufigkeit meiner Check-ins aus. Einwilligung freiwillig, Abmeldung jederzeit mit „STOP".',
  },
  // Lena auf WhatsApp mit Gesundheitsdaten (lib/waHealth). Der Text ist wörtlich die
  // Rückfrage im Chat; „Ja" ist die ausdrückliche Einwilligung, „Gesundheitsdaten aus" der Widerruf.
  wa_ai_health: {
    title: 'WhatsApp: Lena mit Körper- und Gesundheitsangaben',
    purpose: 'Antworten von Lena auf WhatsApp unter Einbezug der eigenen Körperwerte und Gesundheitsangaben',
    categories: ['Körperwerte (z. B. InBody)', 'Lebensstil-Angaben', 'Vital- und Trainingsdaten', 'gemerkte Lena-Angaben'],
    recipients: ['Fit-Inn Trier', 'Vercel', 'Amazon Web Services (Amazon Bedrock)', 'Twilio (WhatsApp-Anbieter)', 'WhatsApp Ireland / Meta'],
    text: 'Dafür würde ich deine Körperwerte und Gesundheitsangaben aus deinem Fit-Inn-Konto nutzen (z. B. InBody-Messungen, Lebensstil- und Vital-Angaben). '
      + 'Sie werden nur für meine Antworten hier über Amazon Bedrock in der EU verarbeitet. Freiwillig – jederzeit widerrufbar mit „Gesundheitsdaten aus". '
      + 'Einverstanden? Antworte mit Ja oder Nein.',
  },
  // Kennenlern-Fragebogen auf WhatsApp (A-0413, lib/waKennenlernen). Der Text ist wörtlich die Frage im Chat;
  // „Ja, alles" = ausdrückliche Einwilligung (auch Schlaf/Stress/Alltag und grobe Einschränkungen), „Ohne Gesundheit" =
  // nur Training/Vorlieben/Ernährung, „Profil löschen" = Widerruf + Löschung.
  wa_kennenlernen: {
    title: 'WhatsApp: Kennenlern-Fragebogen mit Lena',
    purpose: 'Persönliche Begleitung durch Lena (Training, Tipps, Kontakt-Häufigkeit) auf Basis freiwilliger Angaben',
    categories: ['Ziele', 'Trainingsgewohnheiten', 'Vorlieben', 'Ernährungsweise', 'Schlaf/Stress/Alltag (nur mit Ja)', 'grobe Einschränkungen (nur mit Ja)'],
    recipients: ['Fit-Inn Trier', 'Amazon Web Services (Amazon Bedrock, EU)', 'Twilio (WhatsApp-Anbieter)', 'WhatsApp Ireland / Meta', 'Upstash (Speicher)'],
    text: 'Kurz vorweg: Deine Antworten speichere ich in deinem Mitgliedsprofil, damit ich dich persönlich begleiten kann '
      + '(Training, Tipps, wie oft ich mich melde). Ein paar Fragen betreffen Schlaf, Stress und Einschränkungen – das sind Gesundheitsangaben. '
      + 'Die speichere ich nur, wenn du „Ja, alles" wählst. Sie werden nur für deine persönlichen Hinweise über Amazon Bedrock in der EU verarbeitet, '
      + 'keine Diagnose, keine Werbung. Alles freiwillig. „Profil zeigen" zeigt deine Angaben, „Profil löschen" löscht sie jederzeit.',
  },
  // Probetraining vorab (A-0478, lib/waPtVorab): Gesundheitsfragen vor dem Probetraining. Der Text ist wörtlich die Frage im Chat
  // (waPtVorab.TXT.einwilligung); Nachweis-Id = 'wa' + Nummer (Interessenten haben keine Mitglieds-Id). „Angaben löschen" = Widerruf.
  pt_vorab_link: {
    title: 'Persönlicher Link: Gesundheitsangaben vor dem Probetraining',
    purpose: 'Vorbereitung des Probetrainings durch das Trainer-Team (Rücksicht auf Beschwerden, Hinweis auf ärztliche Abklärung)',
    categories: ['Ziele', 'Trainingserfahrung', 'Beschwerden/Verletzungen (grob, Körperstelle)', 'Herz-Kreislauf (ja/nein)', 'Medikamente (ja/nein, Stichwort)', 'Schwangerschaft (ja/nein)'],
    recipients: ['Fit-Inn Trier (Trainer-Team)', 'Technogym MyWellness (nur Beschwerden mit Körperstelle)', 'Upstash (Speicher)'],
    text: 'Ja, ich bin damit einverstanden, dass Fit-Inn Trier meine Gesundheitsangaben (Beschwerden, Herz-Kreislauf, Medikamente, Schwangerschaft) '
      + 'verarbeitet. Das sind Gesundheitsdaten nach Art. 9 DSGVO – deshalb brauchen wir deine ausdrückliche Einwilligung. '
      + 'Wir speichern sie nur für dein Trainer-Team: als Info zu deinem Probetraining und deine Beschwerden in deinem Trainingsprofil bei MyWellness (Technogym). '
      + 'Keine Werbung, keine Diagnose – wir ersetzen keine ärztliche Beratung. Alles ist freiwillig, jede Frage kannst du überspringen, '
      + 'und mit „Angaben löschen“ löschst du alles jederzeit. Die Einwilligung kannst du jederzeit widerrufen.',
  },
  // Anamnesebogen per Link (A-0540): erweiterter Bogen vor jedem Termin mit Trainer (Probetraining, Trainingsplanung, Einführung, Check-up …).
  // Wortlaut = Text neben dem Haken auf der Seite /b/<id> (lena-webchat bogen.html). ENTWURF – zur Prüfung durch die Datenschutz-Beratung.
  anamnese_link: {
    title: 'Anamnesebogen: Gesundheitsangaben vor dem Termin mit Trainer',
    purpose: 'Sichere Abstimmung des Trainings durch das Trainer-Team (Rücksicht auf Beschwerden, Hinweis auf ärztliche Abklärung)',
    categories: ['Beschwerden/alte Verletzungen (Körperstelle)', 'Operationen/Verletzungen der letzten 12 Monate', 'künstliches Gelenk', 'Herz-Kreislauf (ja/nein)',
      'Beschwerden bei Belastung (ja/nein)', 'chronische Erkrankungen (ja/nein, Stichwort)', 'Medikamente (ja/nein, Stichwort)', 'Schwangerschaft (ja/nein)', 'ärztliches Sportverbot (ja/nein)'],
    recipients: ['Fit-Inn Trier (Trainer-Team)', 'Technogym MyWellness (nur Beschwerden mit Körperstelle)', 'Upstash/eigener Server (verschlüsselter Speicher)'],
    text: 'Ich bin einverstanden, dass Fit-Inn Trier meine Gesundheitsangaben aus diesem Bogen speichert, damit meine Trainerin oder mein Trainer das Training '
      + 'sicher auf mich abstimmen kann. Die Angaben sehen nur Trainer von Fit-Inn. Sie werden verschlüsselt gespeichert und nicht weitergegeben. '
      + 'Beschwerden (z. B. Knie, Rücken) werden zusätzlich in meinem Trainingsprofil bei Technogym MyWellness vermerkt. Die Angabe ist freiwillig – ohne sie '
      + 'kann ich trotzdem trainieren. Ich kann die Einwilligung jederzeit widerrufen (Link „Angaben löschen“, an der Theke oder per Nachricht an Lena); dann '
      + 'werden die Angaben gelöscht. Das ist keine ärztliche Untersuchung und keine Diagnose.',
  },
  begleitung_link: {   // A-0596 Seite /b/<Code>: Begleitperson zum Probetraining (Wortlaut „selbst“; für „andere“ siehe lib/journeys/companionLink.TEXTE)
    title: 'Persönlicher Link: Anmeldung als Begleitung zum Probetraining',
    purpose: 'Anmeldung der Begleitperson zum selben Probetraining-Termin',
    categories: ['Vor- und Nachname', 'Handynummer', 'Geburtsdatum'],
    recipients: ['Fit-Inn Trier (Team)', 'Magicline (Studioverwaltung)', 'Server-Anbieter (Speicher)'],
    text: 'Ich bin einverstanden, dass Fit-Inn Trier meine Angaben speichert und mich für dieses Probetraining anmeldet.',
  },
  gesundheits_update: {   // A-0588 Seite /g/<Code> vor der Trainingsplanung
    title: 'Persönlicher Link: Gesundheits-Update vor der Trainingsplanung',
    purpose: 'Vorbereitung der Trainingsplanung durch das Trainer-Team',
    categories: ['Beschwerden an Gelenken und Muskeln (Körperstelle, Stärke, Stichwort)', 'Herz-Kreislauf (ja/nein)', 'Medikamente (ja/nein, Stichwort)', 'Schwangerschaft (ja/nein)', 'frische Operation oder Verletzung (ja/nein)', 'eigene Hinweise'],
    recipients: ['Fit-Inn Trier (Trainer-Team)', 'Technogym MyWellness (nur Beschwerden an Gelenken und Muskeln)'],
    text: 'Ich bin einverstanden, dass Fit-Inn Trier meine Gesundheitsangaben speichert und mein Trainer-Team sie für meine Trainingsplanung nutzt. '
      + 'Beschwerden an Gelenken und Muskeln werden auch in meinem Trainingsprofil bei MyWellness (Technogym) eingetragen. '
      + 'Das ist freiwillig, und ich kann meine Angaben jederzeit ansehen, ändern oder löschen.',
  },
  wa_pt_vorab: {
    title: 'WhatsApp: Gesundheitsangaben vor dem Probetraining',
    purpose: 'Vorbereitung des Probetrainings durch das Trainer-Team (Rücksicht auf Beschwerden, Hinweis auf ärztliche Abklärung)',
    categories: ['Ziele', 'Trainingserfahrung', 'Beschwerden/Verletzungen (grob, Körperstelle)', 'Herz-Kreislauf (ja/nein)', 'Medikamente (ja/nein, Stichwort)', 'Schwangerschaft (ja/nein)'],
    recipients: ['Fit-Inn Trier (Trainer-Team)', 'Technogym MyWellness (nur Beschwerden mit Körperstelle)', 'Amazon Web Services (Amazon Bedrock, EU – nur Zuordnung freier Antworten)', 'Twilio (WhatsApp-Anbieter)', 'WhatsApp Ireland / Meta', 'Upstash (Speicher)'],
    text: 'Damit dein Trainer Rücksicht nehmen kann, würde ich dich gern kurz nach deiner Gesundheit fragen '
      + '(Beschwerden, Herz-Kreislauf, Medikamente, Schwangerschaft). Das sind Gesundheitsdaten – deshalb frage ich vorher:\n\n'
      + 'Ich speichere deine Angaben nur für dein Trainer-Team: als Info zu deinem Probetraining und deine Beschwerden in deinem '
      + 'Trainingsprofil bei MyWellness (Technogym). Freie Antworten ordne ich mit KI (Amazon Bedrock, EU) zu. Keine Werbung, keine Diagnose – '
      + 'ich ersetze keine ärztliche Beratung. Alles ist freiwillig und jede Frage kannst du überspringen. Mit „Angaben löschen“ '
      + 'löschst du alles jederzeit.\n\nBist du damit einverstanden?',
  },
  // Ergebnisse (Kraft + Körperanalyse) nach dem Probetraining (A-0500/A-0512, lib/ptErgebnisse): der Text ist wörtlich die Rückfrage im Chat nach dem Probetraining;
  // „Ja, schick sie mir“ = ausdrückliche Einwilligung (Art. 9), „Nein danke“/STOP = nie senden. Nachweis-Id = 'wa' + Nummer.
  wa_pt_ergebnisse: {
    title: 'WhatsApp: Ergebnisse (Kraft und Körperanalyse) nach dem Probetraining',
    purpose: 'Zusendung der eigenen Messergebnisse vom Probetraining (Kraftmesswerte Biostrength und Körperanalyse) per WhatsApp samt persönlichem Ergebnis-Link',
    categories: ['Kraftmesswerte je Gerät mit Messdatum', 'Körperanalyse-Werte (z. B. Gewicht, Körperfett, Muskelmasse, Körperwasser) mit Messdatum', 'Rufnummer', 'Vorname'],
    recipients: ['Fit-Inn Trier', 'Technogym MyWellness (Quelle der Werte)', 'Twilio (WhatsApp-Anbieter)', 'WhatsApp Ireland / Meta', 'Upstash (Speicher des Ergebnis-Links, 7 Tage)'],
    text: 'Deine Messungen vom Probetraining sind ausgewertet. Das sind Gesundheitsdaten – deshalb frage ich vorher: Soll ich dir deine Ergebnisse hier per WhatsApp schicken '
      + '(mit einem persönlichen Link, der 7 Tage gilt und dein Geburtsdatum abfragt)? Freiwillig, jederzeit mit „STOP“ beendet. Keine ärztliche Beratung.',
  },
  // Jahresrückblick (A-0562): der Text steht wörtlich am Kästchen der Seite /jahr (Label + Erklärung). Ausdrückliche Einwilligung (Art. 9).
  // Änderst du den Text, dann auch jahr.html und waRueckblick.EINW_VERSION (Test rueckblick-einwilligung-a0562 prüft den Gleichlaut).
  rueckblick_health: {
    title: 'Jahresrückblick: Körperanalyse und Kraftwerte',
    purpose: 'Anzeige der eigenen Körperanalyse- und Kraftwerte im persönlichen Jahresrückblick',
    categories: ['Körperanalyse-Werte (z. B. Gewicht, Körperfett, Muskelmasse) mit Messdatum', 'Kraftwerte je Gerät mit Testdatum'],
    recipients: ['Fit-Inn Trier', 'Technogym MyWellness (Quelle der Werte)'],
    text: 'Ja, zeig mir in meinem Rückblick auch meine Körperanalyse und meine Kraftwerte. '
      + 'Das sind Gesundheitsdaten. Wir holen sie nur für deinen Rückblick aus MyWellness, nur du siehst sie. Freiwillig und ab 18: Ohne Häkchen bekommst du deinen Rückblick ohne diese Werte. '
      + 'Widerrufen kannst du jederzeit am Ende deines Rückblicks oder per E-Mail an info@fit-inn-trier.de.',
  },
  community: {
    title: 'Trainingspartner-Community',
    purpose: 'Freiwillige Vernetzung mit anderen Mitgliedern',
    categories: ['Anzeigename', 'Verbindungen', 'Nachrichten', 'freiwillig freigegebene Aktivitätssignale'],
    recipients: ['ausgewählte verbundene Mitglieder', 'Fit-Inn Trier', 'Vercel'],
    text: 'Ich willige ein, in der Trainingspartner-Community mit meinem gewählten Anzeigenamen sichtbar zu werden und die von mir ausgewählten Aktivitätssignale mit bestätigten Trainingspartnern zu teilen. Verbindungen entstehen nur nach Bestätigung. Ich kann die Community jederzeit deaktivieren; Verbindungen, Chats und Verabredungen werden dann entfernt.',
  },
});

function definition(type) {
  const d = DEFINITIONS[String(type || '')];
  if (!d) throw Object.assign(new Error('Unbekannte Einwilligung'), { code: 'unknown_consent' });
  return d;
}

function textHash(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function cleanMeta(meta) {
  meta = meta && typeof meta === 'object' ? meta : {};
  return Object.assign(meta.version ? { textVersion: String(meta.version).slice(0, 40) } : {}, {   // A-0562: Version des gezeigten Wortlauts
    source: String(meta.source || 'member-app').slice(0, 60),
    appVersion: String(meta.appVersion || '').slice(0, 40),
    locale: String(meta.locale || 'de-DE').slice(0, 20),
  });
}

async function listConsents(id) {
  if (!hasStore || id == null) return [];
  try {
    const [raw] = await redisPipeline([['GET', CKEY(id)]]);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.slice(0, CONSENT_CAP) : [];
  } catch (e) { return []; }
}

async function recordConsent(id, type, granted, meta) {
  const d = definition(type);
  const now = Date.now();
  const event = Object.assign({
    schemaVersion: CONSENT_SCHEMA_VERSION,
    policyVersion: POLICY_VERSION,
    type: String(type),
    title: d.title,
    purpose: d.purpose,
    categories: d.categories.slice(),
    recipients: d.recipients.slice(),
    textHash: textHash(d.text),
    granted: !!granted,
    at: now,
    grantedAt: granted ? now : null,
    withdrawnAt: granted ? null : now,
  }, cleanMeta(meta));
  if (!hasStore || id == null) return event;
  const list = await listConsents(id);
  list.unshift(event);
  await redisPipeline([['SET', CKEY(id), JSON.stringify(list.slice(0, CONSENT_CAP)), 'EX', String(CONSENT_TTL)]]);
  return event;
}

function consentSummary(events) {
  const out = {};
  (Array.isArray(events) ? events : []).forEach((e) => {
    if (e && e.type && !Object.prototype.hasOwnProperty.call(out, e.type)) out[e.type] = e;
  });
  return out;
}

async function currentConsents(id) { return consentSummary(await listConsents(id)); }

// jr:st: / jr:eng: = Lena-Journeys (Zustand, Check-in-Zähler). Bewusst NICHT „jr:" allgemein:
// Kennzahlen-Schlüssel (jr:kpi:<monat>:…) oder Buchungs-Ids könnten zufällig einer
// Kundennummer gleichen und würden sonst mitgelöscht.
const APP_PREFIXES = ['member:', 'morning:', 'health:', 'workout:', 'workouts:', 'inbody:', 'finn:', 'nutri:', 'train:', 'soc:', 'push:', 'mpref:', 'nudge:', 'jr:st:', 'jr:eng:',
  // A-0576: WhatsApp-Lena, Trainingspläne, Berichte und Jahresrückblick (Körper-, Kraft- und Beschwerde-Angaben)
  'rueckblick:', 'bericht:', 'bs:vs:', 'bs:st:', 'wa:kl:', 'wactx:m:', 'finnconv:', 'finntl:', 'finnsig:', 'gz:frage:', 'kfb:s:',
  'tp:dlg:', 'tp:okat:', 'tp:verlauf:', 'tp:vl:', 'tp:wunsch:', 'tp:appkonto:', 'tp:auftrag:mitglied:', 'tpb:', 'tpg:', 'tpgz:', 'tph:', 'tm:slots:', 'tm:gebucht:',
  'gu:d:', 'gu:p:', 'gu:mwr:', 'gu:mwe:',   // A-0588 Gesundheits-Update vor der Trainingsplanung
  'wa:pb:', 'wa:shoprec:', 'wa:sslast:', 'waknopf:m:', 'wamenue:z:', 'wamenue:t:'];
// Nur Auskunft, nie löschen: Widerspruch/Versand-Nachweis (sonst käme der Rückblick erneut) und Aktions-Protokoll.
const NUR_AUSKUNFT = ['rueckblick:aus:', 'rueckblick:gesendet:', 'finnaud:m:'];
// Schlüssel je Telefonnummer (Ziffern). Zählen nur, wenn die Nummer eindeutig zu diesem Mitglied gehört.
const NUMMER_PREFIXES = ['wa:hc:', 'wa:hcask:', 'pt:vorab:', 'pt:vorab:hint:', 'wa:ptv:', 'ptanf:n:', 'ptanf:q:', 'ptanf:link:', 'sw:'];
// Vorgänge mit eigener Id, die das Mitglied im Inhalt tragen (Plan-Aufträge, Plan-Freigaben).
const INHALT_PREFIXES = ['tp:auftrag:', 'tpv:'];

function belongsToMember(key, id) {
  key = String(key || ''); id = String(id || '');
  if (!id || !APP_PREFIXES.some((p) => key.indexOf(p) === 0)) return false;
  return key.split(':').some((part) => part === id);
}
function nurAuskunft(key, id) { key = String(key || ''); return NUR_AUSKUNFT.some((p) => key.indexOf(p) === 0) && key.split(':').some((part) => part === String(id)); }

/** Telefonnummern (Ziffern): eigene = eindeutig dieses Mitglied; geteilt = Familie oder gerade nicht prüfbar. */
async function eigeneNummern(id) {
  const Phone = require('./phone'); const M = require('./members'); const kand = new Set(); const out = { eigene: [], geteilt: [] };
  try { const st = await require('./journeys/store').load(id); if (st && st.phone) kand.add(Phone.canon(st.phone)); } catch (e) {}
  try { const m = await M.getMember(id); if (m) [m.phonePrivateMobile, m.phoneMobile, m.phonePrivate].forEach((p) => { const c = p && Phone.canon(p); if (c) kand.add(c); }); } catch (e) {}
  for (const p of kand) {
    if (!p) continue;
    let alle = []; try { alle = (await M.findAllByPhone(p)) || []; } catch (e) { alle = []; }
    (alle.length && alle.every((x) => String(x.id) === String(id)) ? out.eigene : out.geteilt).push(p);
  }
  return out;
}

/** Alle Schlüssel einer Person: nach Mitglieds-Id, nach eigener Nummer, nach Inhalt. → { keys, nachweis } */
async function personenSchluessel(id) {
  id = String(id || ''); const alle = await scanAllKeys(); const N = await eigeneNummern(id); const nummern = N.eigene;
  const gehoert = async (k) => { try { const [v] = await redisPipeline([['GET', k]]); const o = maybeJson(v); return !!(o && typeof o === 'object' && [o.memberId, o.mitglied, o.ml].some((x) => x != null && String(x) === id)); } catch (e) { return false; } };
  const keys = new Set(alle.filter((k) => k !== CKEY(id) && !nurAuskunft(k, id) && belongsToMember(k, id)));
  const da = new Set(alle);
  for (const n of nummern) for (const p of NUMMER_PREFIXES) if (da.has(p + n)) keys.add(p + n);
  // Geteilte Nummer: nur, was im Inhalt ausdrücklich dieses Mitglied nennt – Angaben anderer bleiben unberührt
  for (const n of N.geteilt) for (const p of NUMMER_PREFIXES) if (da.has(p + n) && (await gehoert(p + n))) keys.add(p + n);
  // Probetraining-Ergebnisse: Nummer → Buchung → Vorgang
  for (const n of nummern) for (const p of ['ptdir:', 'pter:']) {
    if (!da.has(p + 'ph:' + n)) continue;
    keys.add(p + 'ph:' + n);
    try { const [b] = await redisPipeline([['GET', p + 'ph:' + n]]); if (b && da.has(p + b)) keys.add(p + b); } catch (e) {}
  }
  for (const k of alle) {
    if (keys.has(k) || !INHALT_PREFIXES.some((p) => k.indexOf(p) === 0)) continue;
    if (await gehoert(k)) keys.add(k);
  }
  return { keys: Array.from(keys).sort(), nachweis: alle.filter((k) => nurAuskunft(k, id)).sort(), nummern };
}

async function scanAllKeys() {
  if (!hasStore) return [];
  let cursor = '0'; const keys = [];
  do {
    const [reply] = await redisPipeline([['SCAN', cursor, 'COUNT', '250']]);
    if (!Array.isArray(reply)) break;
    cursor = String(reply[0] == null ? '0' : reply[0]);
    if (Array.isArray(reply[1])) keys.push.apply(keys, reply[1].map(String));
  } while (cursor !== '0' && keys.length < 500000);   // A-0576: 10.000 war eine stille Grenze
  return keys;
}

function flatToObject(v) {
  if (!Array.isArray(v)) return v || {};
  const o = {}; for (let i = 0; i + 1 < v.length; i += 2) o[v[i]] = v[i + 1];
  return o;
}

function maybeJson(v) {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch (e) { return v; }
}

async function readKeys(keys) {
  const out = {};
  for (const key of keys) {
    try {
      const [type] = await redisPipeline([['TYPE', key]]);
      let value = null;
      if (type === 'string') [value] = await redisPipeline([['GET', key]]);
      else if (type === 'set') [value] = await redisPipeline([['SMEMBERS', key]]);
      else if (type === 'hash') { [value] = await redisPipeline([['HGETALL', key]]); value = flatToObject(value); }
      else if (type === 'list') [value] = await redisPipeline([['LRANGE', key, '0', '-1']]);
      else if (type === 'zset') [value] = await redisPipeline([['ZRANGE', key, '0', '-1', 'WITHSCORES']]);
      out[key] = maybeJson(value);
    } catch (e) { out[key] = { unavailable: true }; }
  }
  return out;
}

async function appDataExport(id) {
  if (!hasStore) return { available: false, records: {} };
  const s = await personenSchluessel(id);
  return { available: true, records: await readKeys(s.keys.concat(s.nachweis)) };
}

async function removePushTokens(id) {
  try {
    const Push = require('./push');
    const tokens = await Push.tokensFor(id);
    for (const token of tokens) await Push.unregisterToken(id, token);
  } catch (e) {}
}

async function deleteAppData(id) {
  id = String(id || '');
  if (!id) return { ok: false, error: 'bad_member' };
  const results = {};
  // Schlüssel VOR den Teil-Löschungen einsammeln (danach fehlt die Nummern-Zuordnung)
  let schluessel = null;
  if (hasStore) { try { schluessel = await personenSchluessel(id); } catch (e) { schluessel = null; } }
  const run = async (name, fn) => { try { await fn(); results[name] = true; } catch (e) { results[name] = false; } };
  await run('profile', () => require('./memberProfile').clear(id));
  await run('morning', async () => { const x = require('./morning'); await x.setConsent(id, false); await x.clearRecovery(id); });
  await run('vitals', () => require('./vitals').clear(id));
  await run('workouts', () => require('./workouts').clear(id));
  await run('inbody', () => require('./inbody').clear(id));
  await run('social', async () => { const x = require('./social'); if (x.erase) await x.erase(id); else await x.disable(id); });
  await run('push', () => removePushTokens(id));
  // Probetraining-Vorab je eigener Nummer (inkl. MyWellness-Vermerke) + Gesundheits-Texte im Posteingang
  await run('vorab', async () => { const V = require('./waPtVorab'); for (const n of (schluessel && schluessel.nummern) || []) { const h = maybeJson((await redisPipeline([['GET', V.K.hint(n)]]))[0]); const w = await V.allesLoeschen(n, [id], h, undefined); if (!w.ok || w.offen) throw new Error('vorab'); } });
  await run('posteingang', async () => { const w = await require('./gesundheitLoeschen').posteingang([id].concat(((schluessel && schluessel.nummern) || []).map((n) => 'wa' + n)), { beschwerden: true }); if (!w.ok) throw new Error('posteingang'); });
  await run('finnMemory', async () => { const x = require('./finnMemory'); if (x.erase) await x.erase(id); else { await x.setOptIn(id, false); } });
  // WhatsApp-Journeys: Zustand, Zähler, Nummern-Zuordnung, Einwilligung der Nummer, Fenster.
  // Die STOP-Sperrliste (gehasht) bleibt als Nachweis eines Widerspruchs bestehen.
  await run('journeys', () => require('./journeys/store').erase(id));

  if (hasStore) {
    try {
      const keys = Array.from(new Set(((schluessel && schluessel.keys) || []).concat((await personenSchluessel(id)).keys)));
      for (const n of (schluessel && schluessel.nummern) || []) NUMMER_PREFIXES.forEach((p) => keys.push(p + n));
      const commands = Array.from(new Set(keys)).map((k) => ['DEL', k]);
      // Mitgliedsbezüge aus globalen Indizes entfernen.
      commands.push(['SREM', 'push:members', id], ['SREM', 'soc:members', id], ['SREM', 'soc:banned', id]);
      if (commands.length) await redisPipeline(commands);
      results.residualKeys = keys.length;
    } catch (e) { results.residualKeys = false; }
  }

  // Minimalen Widerrufs-/Löschungsnachweis getrennt von den gelöschten Nutzdaten behalten.
  for (const type of Object.keys(DEFINITIONS)) {
    try { await recordConsent(id, type, false, { source: 'privacy-delete-all' }); } catch (e) {}
  }
  return { ok: Object.keys(results).every((k) => results[k] !== false), deletedAt: Date.now(), results };
}

module.exports = {
  POLICY_VERSION, CONSENT_SCHEMA_VERSION, DEFINITIONS, CKEY,
  definition, textHash, listConsents, recordConsent, currentConsents,
  belongsToMember, personenSchluessel, appDataExport, deleteAppData,
};
