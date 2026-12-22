'use strict';

/**
 * Probetraining – Ziele + Gesundheit vorab (A-0478).
 * -----------------------------------------------------------------------------
 * Markus 19.12.2026: „Und baue bei Probetraining-Terminen ein: dass Lena den Kunden fragt, was seine Ziele sind,
 * Gesundheit abfragt für die Info für den Trainer und in seinem MyWellness-Profil hinterlegt.“
 *
 * Fester Ablauf (Knöpfe, { fest }) nach einer Probetraining-Buchung – per Nummer, nicht per Mitglieds-Id: Interessenten
 * aus Magicline würden im Mitglieder-Weg erst nach dem Geburtsdatum gefragt (wie A-0455 waStorno).
 *   Angebot  „Magst du mir vorab ein paar kurze Fragen beantworten?“  [Ja, gern] [Lieber nicht]
 *   1 Ziele        Mehrfachauswahl + Freitext, „Fertig“
 *   2 Erfahrung    Neu dabei / Etwas Erfahrung / Erfahren
 *   3 Einwilligung Gesundheitsdaten (Art. 9 DSGVO) – ausdrücklich, freiwillig, Hinweis „keine ärztliche Betreuung“.
 *                  Nein → Gesundheitsfragen entfallen, Ziele bleiben.
 *   4 Beschwerden  Mehrfach (Rücken, Nacken, Schulter, Knie, Hüfte, Andere) + Seite (Schulter/Knie/Hüfte) + kurzer Freitext
 *   5 Herz-Kreislauf · 6 Medikamente (fürs Training relevant) · 7 Schwangerschaft/kurz nach Geburt
 *   Ende: kurze Zusammenfassung an den Kunden; bei Warnzeichen Hinweis „bitte vorher kurz mit Arzt abklären“ + Team-Info
 *   (keine Diagnose, keine Bewertung).
 * Jede Frage lässt sich überspringen („weiter“), „Später“ pausiert, „Stopp“/„Lieber nicht“ beendet, „Angaben löschen“ löscht
 * alles (auch die MyWellness-Vermerke, die dieser Ablauf gesetzt hat). Freie Antworten deutet lib/waVerstehen (Schalter
 * WA_ECHTE_KI) – nur zum Zuordnen; die Fragen, Reihenfolge und Speicherung macht der Code.
 *
 * Ablage (Upstash/KV, gleiche Daten wie Zentrale + Teambereich):
 *   wa:ptv:<Nummer>        Gesprächsstand (14 Tage)
 *   pt:vorab:<Nummer>      Ergebnis für den Trainer (45 Tage): ziele, erfahrung, einwilligung, gesundheit, warn, termin, ml
 *   pt:vorab:hint:<Nummer> von der Buchung: { ml, vorname, nachname, trialAt } (für Termin + MyWellness-Zuordnung)
 *   pt:vorab:liste         letzte 300 Einträge { d, at, trialAt } für Ausdruck/Teambereich (ohne Gesundheitsdaten)
 * Trainer-Info: Notiz im Posteingang-Vorgang des Kontakts (Teambereich) + Ausdruck (outbox/probetraining-vorab-A-0478/ausdruck.py)
 *   + MyWellness-Anamnese (nur Beschwerden mit Körperstelle, über den Dienst aus A-0454; Herz/Medikamente/Schwangerschaft
 *   schreibt der Dienst bewusst NIE – die stehen nur in der Trainer-Info). Nur mit Einwilligung und Magicline-Id + Name.
 *
 * Schalter: WA_PT_VORAB=1 (Standard AUS → nichts), WA_PT_VORAB_MW=1 (MyWellness-Vermerk; zusätzlich MW_BESCHWERDE_URL).
 * Wirft nie. Keine Gesundheitsdaten im Log.
 */

const KV = require('./finn/kv');

const VERSION = 'wa-pt-vorab-2026-12';
const ST_TTL = 14 * 86400, INFO_TTL = 45 * 86400;
const K = {
  st: (d) => 'wa:ptv:' + d,
  info: (d) => 'pt:vorab:' + d,
  hint: (d) => 'pt:vorab:hint:' + d,
  liste: 'pt:vorab:liste',
};
const LISTE_MAX = 300;

function on() { return process.env.WA_PT_VORAB === '1'; }
function mwOn() { return on() && process.env.WA_PT_VORAB_MW === '1' && !!process.env.MW_BESCHWERDE_URL; }
function digits(p) { return String(p == null ? '' : p).replace(/\D/g, ''); }
function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N}+ ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
function log(o) { try { console.log('[pt-vorab] ' + JSON.stringify(o)); } catch (e) {} }

// ── Texte (Knopftitel ≤ 20 Zeichen für Quick-Reply, ≤ 24 für Listen) ──
const FERTIG = 'Fertig', SKIP = 'Überspringen', LATER = 'Später';
const TXT = {
  angebot: 'Damit sich dein Trainer gut auf dein Probetraining vorbereiten kann: Magst du mir vorab ein paar kurze Fragen beantworten? Dauert etwa 1 Minute.',
  ziele: 'Was möchtest du im Fit-Inn erreichen? Du kannst mehrere Punkte wählen oder es einfach in eigenen Worten schreiben.',
  zieleMehr: 'Notiert: {liste}. Noch etwas? Sonst tippe auf „Fertig“.',
  erfahrung: 'Wie viel Trainingserfahrung bringst du mit?',
  // Wortlaut = Nachweistext (lib/privacy DEFINITIONS.wa_pt_vorab), eine Quelle.
  einwilligung: require('./privacy').definition('wa_pt_vorab').text,
  einwNachfrage: 'Nur damit ich es richtig mache: Darf ich dir kurz Gesundheitsfragen stellen und die Antworten an deinen Trainer weitergeben? Tippe bitte auf „Ja, einverstanden“ oder „Nein, lieber nicht“.',
  beschwerden: 'Hast du aktuell Beschwerden oder alte Verletzungen, auf die wir beim Training achten sollen? Mehrfachauswahl geht – oder schreib es kurz.',
  beschwerdenMehr: 'Notiert: {liste}. Noch etwas? Sonst tippe auf „Fertig“.',
  seite: 'Welche Seite ist es bei „{stelle}“?',
  beschreibung: 'Magst du kurz sagen, was genau los ist? Zum Beispiel „Bandscheibe, seit 2 Jahren, Arzt sagt Training ok“. Oder tippe auf „Überspringen“.',
  herz: 'Hast du Herz-Kreislauf-Themen (z. B. Bluthochdruck, Herzerkrankung) oder hattest du bei Belastung schon mal Brustschmerzen, Schwindel oder starke Atemnot?',
  medis: 'Nimmst du Medikamente, die fürs Training wichtig sein könnten (z. B. gegen Bluthochdruck, Blutverdünner, Insulin)?',
  medisText: 'Welche Art Medikament ist es? Ein Stichwort reicht (z. B. „Betablocker“). Oder tippe auf „Überspringen“.',
  schwanger: 'Und zum Schluss: Bist du gerade schwanger oder hast du in den letzten Monaten ein Kind bekommen?',
  danke: 'Danke dir! 💪 Dein Trainer weiß jetzt Bescheid und kann sich gut auf dein Probetraining vorbereiten.',
  dankeMitMw: ' Deine Beschwerden stehen außerdem in deinem Trainingsprofil.',
  hinweis: 'Wichtig: Ich bin keine ärztliche Betreuung – bei Beschwerden sprich bitte auch mit deinem Arzt.',
  warn: 'Bei deinen Angaben ist es sicherer, vor dem Probetraining kurz mit deinem Arzt abzuklären, ob Training für dich gerade passt. '
    + 'Ich gebe deinem Trainer Bescheid, damit er besonders Rücksicht nimmt. 🙏',
  aendern: 'Ansehen: „Meine Angaben“ · ändern: „Vorab-Fragen“ · löschen: „Angaben löschen“.',
  nein: 'Alles klar, kein Problem! 🙂 Dann bis zum Probetraining – dein Trainer bespricht alles vor Ort mit dir. Wenn du doch magst: schreib „Vorab-Fragen“.',
  ohneGesundheit: 'Alles klar, dann lassen wir die Gesundheitsfragen weg. Dein Trainer bespricht das vor Ort mit dir.',
  spaeter: 'Kein Problem 🙂 Schreib einfach „weiter“, wenn du Zeit hast – ich merke mir, wo wir waren.',
  geloescht: 'Erledigt – deine Vorab-Angaben sind gelöscht. Dein Trainer bespricht alles vor Ort mit dir.',
  // A-0576: ehrlich, wenn etwas nicht gelöscht werden konnte
  geloeschtTeil: 'Deine Vorab-Angaben sind hier gelöscht. In deinem Trainingsprofil konnte ich den Eintrag gerade nicht entfernen – ich habe das Team gebeten, das von Hand zu tun.',
  loeschenFehler: 'Das Löschen hat gerade leider nicht vollständig geklappt. Schreib bitte in ein paar Minuten noch einmal „Angaben löschen“. 🙏',
  leer: 'Ich habe noch keine Vorab-Angaben von dir. Mit „Vorab-Fragen“ können wir sie kurz durchgehen.',
};

const ZIELE = [['Abnehmen', 'Abnehmen'], ['Muskelaufbau', 'Muskelaufbau'], ['Fitter werden', 'Fitter werden'], ['Rücken stärken', 'Rücken stärken'],
  ['Ausdauer', 'Ausdauer'], ['Beweglichkeit', 'Beweglichkeit'], ['Stress abbauen', 'Stress abbauen'], ['Wieder einsteigen', 'Wiedereinstieg']];
const ERFAHRUNG = [['Neu dabei', 'neu'], ['Etwas Erfahrung', 'etwas'], ['Erfahren', 'erfahren']];
const EINW = [['Ja, einverstanden', 'ja'], ['Nein, lieber nicht', 'nein']];
// Beschwerden: Wert, Seite nötig?, MyWellness-Stelle (art, stelle | {l, r})
const BESCHW = [
  ['Rücken', { k: 'ruecken', name: 'Rücken', art: 'muskel', stelle: 'LowerBack' }],
  ['Nacken', { k: 'nacken', name: 'Nacken', art: 'gelenk', stelle: 'CervicalVertebra' }],
  ['Schulter', { k: 'schulter', name: 'Schulter', art: 'gelenk', seite: { l: 'ShoulderLeft', r: 'ShoulderRight' } }],
  ['Knie', { k: 'knie', name: 'Knie', art: 'gelenk', seite: { l: 'KneeLeft', r: 'KneeRight' } }],
  ['Hüfte', { k: 'huefte', name: 'Hüfte', art: 'gelenk', seite: { l: 'HipLeft', r: 'HipRight' } }],
  ['Andere Stelle', { k: 'andere', name: 'andere Stelle' }],
];
const SEITE = [['Links', 'l'], ['Rechts', 'r'], ['Beide', 'b']];
const JANEIN = [['Nein', 'nein'], ['Ja', 'ja']];
const SCHWANGER = [['Nein/trifft nicht zu', 'nein'], ['Ja', 'ja']];

// Warnzeichen in freien Angaben → Arzt-Hinweis + Team-Info (keine Diagnose, nur „bitte abklären“).
const WARN_RE = /(brust ?schmerz|herzinfarkt|infarkt|stent|bypass|herzschrittmacher|schrittmacher|herzrhythmus|vorhofflimmern|ohnmacht|bewusstlos|kollaps|schlaganfall|thrombose|embolie|epilep|krampfanf|operiert|operation|\bop\b|frisch|akut|bandscheibenvorfall|vorfall|gebrochen|bruch|fraktur|chemo|krebs|tumor|dialyse|insulin|blutverd[uü]nn|marcumar|starke schmerzen|taub|l[aä]hmung)/i;

const HEALTH = ['beschwerden', 'seite', 'beschreibung', 'herz', 'medis', 'medisText', 'schwanger'];

// ── Reine Logik (ohne KV) ──

function opts(prefix, list) { return list.map((o, i) => ({ id: 'ptv:' + prefix + ':' + i, title: o[0] })); }
function beschwName(b) { return b.name + (b.seite === 'l' ? ' links' : b.seite === 'r' ? ' rechts' : b.seite === 'b' ? ' beidseitig' : ''); }

/** Frage zum Stand als { body, options }. */
function question(st) {
  st = st || {};
  const s = st.step;
  if (s === 'angebot') return { body: TXT.angebot, options: [{ id: 'ptv:angebot:0', title: 'Ja, gern' }, { id: 'ptv:angebot:1', title: 'Lieber nicht' }] };
  if (s === 'ziele') {
    const gew = st.ziele || [];
    const rest = ZIELE.map((z, i) => ({ id: 'ptv:ziele:' + i, title: z[0], v: z[1] })).filter((o) => gew.indexOf(o.v) < 0).map((o) => ({ id: o.id, title: o.title }));
    const tail = gew.length || st.zielFrei ? [{ id: 'ptv:ziele:f', title: FERTIG }] : [{ id: 'ptv:ziele:s', title: SKIP }];
    const liste = gew.concat(st.zielFrei ? [st.zielFrei] : []);
    const body = liste.length ? TXT.zieleMehr.replace('{liste}', liste.join(', ')) : TXT.ziele;
    return { body, options: rest.slice(0, 9).concat(tail) };
  }
  if (s === 'erfahrung') return { body: TXT.erfahrung + '\n\n(„weiter“ = überspringen)', options: opts('erfahrung', ERFAHRUNG) };
  if (s === 'einwilligung') return { body: TXT.einwilligung, options: opts('einwilligung', EINW) };
  if (s === 'beschwerden') {
    const gew = (st.beschwerden || []).map((b) => b.k);
    const rest = BESCHW.map((b, i) => ({ id: 'ptv:beschwerden:' + i, title: b[0], k: b[1].k })).filter((o) => gew.indexOf(o.k) < 0 || o.k === 'andere').map((o) => ({ id: o.id, title: o.title }));
    const head = gew.length ? [] : [{ id: 'ptv:beschwerden:k', title: 'Keine Beschwerden' }];
    const tail = gew.length ? [{ id: 'ptv:beschwerden:f', title: FERTIG }] : [{ id: 'ptv:beschwerden:s', title: SKIP }];
    const body = gew.length ? TXT.beschwerdenMehr.replace('{liste}', (st.beschwerden || []).map(beschwName).join(', ')) : TXT.beschwerden;
    return { body, options: head.concat(rest, tail).slice(0, 10) };
  }
  if (s === 'seite') { const b = (st.beschwerden || [])[st.seiteFuer || 0] || {}; return { body: TXT.seite.replace('{stelle}', b.name || ''), options: opts('seite', SEITE) }; }
  if (s === 'beschreibung') return { body: TXT.beschreibung, options: [{ id: 'ptv:beschreibung:s', title: SKIP }, { id: 'ptv:beschreibung:l', title: LATER }] };
  if (s === 'herz') return { body: TXT.herz, options: opts('herz', JANEIN).concat([{ id: 'ptv:herz:s', title: SKIP }]) };
  if (s === 'medis') return { body: TXT.medis, options: opts('medis', JANEIN).concat([{ id: 'ptv:medis:s', title: SKIP }]) };
  if (s === 'medisText') return { body: TXT.medisText, options: [{ id: 'ptv:medisText:s', title: SKIP }, { id: 'ptv:medisText:l', title: LATER }] };
  if (s === 'schwanger') return { body: TXT.schwanger, options: opts('schwanger', SCHWANGER).concat([{ id: 'ptv:schwanger:s', title: SKIP }]) };
  return null;
}

const RX = {
  start: /^(vorab ?fragen|vorabfragen|vorab fragen starten|fragen vorab)$/,
  weiter: /^(?:(?:ok|okay|ja|gut|alles klar|klar)[, ]*)?(?:weiter|weiter gehts?|weitermachen|machen wir weiter)$/,
  later: /^(sp[aä]ter|jetzt nicht|heute nicht)$/,
  stopp: /^(stopp?|abbrechen|lieber nicht|kein interesse)$/,
  loeschen: /^(angaben l[oö]schen|vorab angaben l[oö]schen|meine angaben l[oö]schen)$/,
  zeigen: /^(meine angaben|vorab angaben|was hast du notiert)$/,
  skip: /^([uü]berspringen|skip)$/,
  fertig: /^(fertig|das wars?|das ist alles|nichts weiter|nein das wars?)$/,
  ja: /^(ja|jo|ok|okay|gern|gerne|klar|ja gern|ja gerne|ja bitte|einverstanden|ja einverstanden)$/,
  nein: /^(nein|ne|nee|nö|keine|nichts|kein|nein danke|nein lieber nicht)$/,
};

/**
 * Antwort auf den aktuellen Schritt (Knopf-Id, Knopftitel, Nummer, Ja/Nein, Freitext wo erlaubt).
 * → { idx } | { skip } | { fertig } | { keine } | { later } | { frei:text } | null (nicht erkannt → deuten)
 */
function match(st, text, payload) {
  const s = st.step;
  const p = String(payload || '');
  const mp = /^ptv:([A-Za-z]+):([0-9]+|[a-z])$/.exec(p);
  const t = norm(text);
  if (mp && mp[1] === s) {
    if (mp[2] === 's') return { skip: true };
    if (mp[2] === 'f') return { fertig: true };
    if (mp[2] === 'k') return { keine: true };
    if (mp[2] === 'l') return { later: true };
    return { idx: +mp[2] };
  }
  if (!t) return null;
  if (RX.skip.test(t) || RX.weiter.test(t)) return { skip: true };
  const q = question(st);
  if (q) {
    const hit = q.options.find((o) => norm(o.title) === t);
    if (hit) return match(st, '', hit.id);
    const n = /^(\d{1,2})$/.exec(t);
    if (n && +n[1] >= 1 && +n[1] <= q.options.length) return match(st, '', q.options[+n[1] - 1].id);
  }
  if ((s === 'ziele' || s === 'beschwerden') && RX.fertig.test(t)) return { fertig: true };
  if (s === 'beschwerden' && RX.nein.test(t)) return { keine: true };
  if (s === 'einwilligung') {   // A-0576: Gesundheits-Einwilligung nur bei eindeutigem Ja; „ok“, „ja, aber …“ → nachfragen
    const jn = require('./jaNein').einwilligung(text);
    return jn === 'ja' ? { idx: 0 } : jn === 'nein' ? { idx: 1 } : jn === 'unklar' ? { nachfrage: true } : null;
  }
  if (s === 'angebot' || s === 'herz' || s === 'medis' || s === 'schwanger') {
    if (RX.ja.test(t)) return { idx: s === 'angebot' ? 0 : 1 };
    if (RX.nein.test(t)) return { idx: s === 'angebot' ? 1 : 0 };
  }
  if (s === 'seite') { if (/^links?$/.test(t)) return { idx: 0 }; if (/^rechts?$/.test(t)) return { idx: 1 }; if (/^(beide|beidseitig)$/.test(t)) return { idx: 2 }; }
  if ((s === 'beschreibung' || s === 'medisText') && t.length >= 2 && !/\?\s*$/.test(String(text))) return { frei: String(text).trim().slice(0, 300) };
  return null;
}

/** Warnzeichen? (nur grob, keine Diagnose) → Liste der Gründe */
function warnzeichen(info) {
  const g = (info && info.gesundheit) || {};
  const gruende = [];
  if (g.herz === 'ja') gruende.push('Herz-Kreislauf');
  if (g.schwanger === 'ja') gruende.push('Schwangerschaft/kurz nach Geburt');
  const frei = [g.beschreibung, g.medisText].concat(g.notizen || []).filter(Boolean).join(' ');
  if (WARN_RE.test(frei)) gruende.push('Hinweis in den eigenen Worten');
  return gruende;
}

const ERF_TXT = { neu: 'neu dabei', etwas: 'etwas Erfahrung', erfahren: 'erfahren' };
function zieleText(info) { return (info.ziele || []).concat(info.zielFrei ? [info.zielFrei] : []).join(', '); }

/** Trainer-Info als Text (Posteingang-Notiz, Ausdruck). */
function trainerText(info) {
  info = info || {};
  const z = [];
  z.push('Probetraining – Vorab-Angaben ' + (info.quelle === 'link' ? 'per persönlichem Link' : 'per WhatsApp') + (info.termin ? ' (Termin ' + info.termin + ')' : '') + ':');
  z.push('• Ziele: ' + (zieleText(info) || '–'));
  z.push('• Erfahrung: ' + (ERF_TXT[info.erfahrung] || '–'));
  if (info.einwilligung !== 'ja') { z.push('• Gesundheit: ' + (info.einwilligung === 'nein' ? 'nicht abgefragt (keine Einwilligung) – bitte vor Ort fragen' : '–')); return z.join('\n'); }
  const g = info.gesundheit || {};
  z.push('• Beschwerden: ' + (g.keine ? 'keine' : ((g.beschwerden || []).map(beschwName).join(', ') || '–')) + (g.beschreibung ? ' – „' + g.beschreibung + '“' : ''));
  z.push('• Herz-Kreislauf: ' + ({ ja: 'JA', nein: 'nein' }[g.herz] || '–'));
  z.push('• Medikamente (fürs Training relevant): ' + ({ ja: 'ja', nein: 'nein' }[g.medis] || '–') + (g.medisText ? ' – „' + g.medisText + '“' : ''));
  z.push('• Schwangerschaft/kurz nach Geburt: ' + ({ ja: 'JA', nein: 'nein' }[g.schwanger] || '–'));
  if ((g.notizen || []).length) z.push('• Notiz: ' + g.notizen.join('; '));
  const w = warnzeichen(info);
  if (w.length) z.push('⚠️ Bitte vor dem Training ansprechen (' + w.join(', ') + '). Kunde wurde gebeten, vorher ärztlich abzuklären. Keine Diagnose durch Lena.');
  if (info.mw && info.mw.length) z.push('MyWellness-Anamnese: ' + info.mw.filter((m) => m.ok).length + '/' + info.mw.length + ' Beschwerden eingetragen.');
  return z.join('\n');
}

/** Kurze Zusammenfassung für den Kunden. */
function kundenText(info) {
  info = info || {};
  const z = ['Das habe ich für deinen Trainer notiert:'];
  z.push('• Ziele: ' + (zieleText(info) || '–'));
  z.push('• Erfahrung: ' + (ERF_TXT[info.erfahrung] || '–'));
  if (info.einwilligung === 'ja') {
    const g = info.gesundheit || {};
    const b = g.keine ? 'keine' : (g.beschwerden || []).map(beschwName).join(', ');
    if (b) z.push('• Beschwerden: ' + b);
    const s = [];
    if (g.herz === 'ja') s.push('Herz-Kreislauf');
    if (g.medis === 'ja') s.push('Medikamente');
    if (g.schwanger === 'ja') s.push('Schwangerschaft');
    if (s.length) z.push('• Außerdem: ' + s.join(', '));
  }
  return z.join('\n');
}

/** MyWellness-Einträge (nur Beschwerden mit eindeutiger Körperstelle und Seite). */
function mwEintraege(info) {
  if (!info || info.einwilligung !== 'ja') return [];
  const g = info.gesundheit || {};
  const out = [];
  const datum = new Date(info.at || Date.now()).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' });
  const vermerk = ('Laut Kunde vor Probetraining (' + (info.quelle === 'link' ? 'Online-Formular' : 'WhatsApp') + ', ' + datum + ')' + (g.beschreibung ? ': ' + g.beschreibung : '') + '. Keine ärztliche Angabe.').slice(0, 1000);
  for (const b of (g.beschwerden || [])) {
    const d = BESCHW.find((x) => x[1].k === b.k); if (!d) continue;
    const m = d[1];
    if (!m.art) continue;
    if (m.stelle) out.push({ art: m.art, stelle: m.stelle, vermerk });
    else if (m.seite) {
      if (b.seite === 'l' || b.seite === 'b') out.push({ art: m.art, stelle: m.seite.l, vermerk });
      if (b.seite === 'r' || b.seite === 'b') out.push({ art: m.art, stelle: m.seite.r, vermerk });
    }
  }
  return out;
}

/** Nächster Schritt nach dem aktuellen Stand (setzt bei „seite“ st.seiteFuer). */
function naechster(st) {
  const s = st.step;
  if (s === 'angebot') return 'ziele';
  if (s === 'ziele') return 'erfahrung';
  if (s === 'erfahrung') return 'einwilligung';
  if (s === 'einwilligung') return st.einwilligung === 'ja' ? 'beschwerden' : null;
  if (s === 'beschwerden' || s === 'seite') {
    const l = st.beschwerden || [];
    const i = l.findIndex((b) => { const d = BESCHW.find((x) => x[1].k === b.k); return d && d[1].seite && !b.seite; });
    if (i >= 0) { st.seiteFuer = i; return 'seite'; }
    return l.length ? 'beschreibung' : 'herz';
  }
  if (s === 'beschreibung') return 'herz';
  if (s === 'herz') return 'medis';
  if (s === 'medis') return st.medis === 'ja' ? 'medisText' : 'schwanger';
  if (s === 'medisText') return 'schwanger';
  return null;
}

function terminText(ms) {
  try { return new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }).format(new Date(Number(ms))) + ' Uhr'; } catch (e) { return ''; }
}

/** Stand → Ergebnis-Objekt für den Trainer. */
function infoAus(st, hint) {
  hint = hint || {};
  const info = { v: VERSION, quelle: st.quelle === 'link' ? 'link' : 'whatsapp', at: Date.now(), ziele: st.ziele || [], zielFrei: st.zielFrei || '', erfahrung: st.erfahrung || '', einwilligung: st.einwilligung || '' };
  if (hint.ml) info.ml = String(hint.ml);
  if (hint.trialAt) { info.trialAt = Number(hint.trialAt); info.termin = terminText(hint.trialAt); }
  if (st.einwilligung === 'ja') {
    info.gesundheit = { keine: !!st.keine, beschwerden: st.beschwerden || [], beschreibung: st.beschreibung || '', herz: st.herz || '', medis: st.medis || '', medisText: st.medisText || '', schwanger: st.schwanger || '', notizen: st.notizen || [] };
  }
  info.warn = warnzeichen(info);
  return info;
}

/** Antwort im Stand verbuchen (verändert st). → 'weiter' | 'gleich' (Mehrfachauswahl, gleiche Frage) | 'nein' | 'spaeter' */
function verbuchen(st, m) {
  const s = st.step;
  if (m.later) return 'spaeter';
  if (s === 'angebot') return m.idx === 1 ? 'nein' : 'weiter';
  if (s === 'ziele') {
    if (m.skip || m.fertig) return 'weiter';
    if (m.frei) { st.zielFrei = [st.zielFrei, m.frei].filter(Boolean).join('; ').slice(0, 200); return 'gleich'; }
    const z = ZIELE[m.idx]; if (!z) return 'gleich';
    st.ziele = (st.ziele || []).filter((x) => x !== z[1]).concat([z[1]]);
    return st.ziele.length >= ZIELE.length ? 'weiter' : 'gleich';
  }
  if (s === 'erfahrung') { if (!m.skip && ERFAHRUNG[m.idx]) st.erfahrung = ERFAHRUNG[m.idx][1]; return 'weiter'; }
  if (s === 'einwilligung') { st.einwilligung = (!m.skip && EINW[m.idx]) ? EINW[m.idx][1] : 'nein'; return 'weiter'; }
  if (s === 'beschwerden') {
    if (m.keine) { st.keine = true; st.beschwerden = []; return 'weiter'; }
    if (m.skip || m.fertig) return 'weiter';
    if (m.frei) { st.notizen = (st.notizen || []).concat([m.frei]).slice(-5); return 'gleich'; }
    const b = BESCHW[m.idx]; if (!b) return 'gleich';
    if (b[1].k !== 'andere' && (st.beschwerden || []).some((x) => x.k === b[1].k)) return 'gleich';
    st.keine = false;
    st.beschwerden = (st.beschwerden || []).concat([{ k: b[1].k, name: b[1].name }]);
    return 'gleich';
  }
  if (s === 'seite') {
    const b = (st.beschwerden || [])[st.seiteFuer || 0];
    if (b) b.seite = (!m.skip && SEITE[m.idx]) ? SEITE[m.idx][1] : '?';
    return 'weiter';
  }
  if (s === 'beschreibung') { if (m.frei) st.beschreibung = m.frei; return 'weiter'; }
  if (s === 'herz' || s === 'medis' || s === 'schwanger') {
    const L = s === 'schwanger' ? SCHWANGER : JANEIN;
    if (!m.skip && L[m.idx]) st[s] = L[m.idx][1];
    return 'weiter';
  }
  if (s === 'medisText') { if (m.frei) st.medisText = m.frei; return 'weiter'; }
  return 'weiter';
}

// ── KV-gebunden ──

async function load(d) { return (await KV.getJSON(K.st(d)).catch(() => null)) || null; }
async function store(d, st) { await KV.set(K.st(d), Object.assign({}, st, { at: Date.now() }), ST_TTL).catch(() => {}); }

/** Abmeldung per STOP (A-0576): laufende Vorab-Fragen still beenden, nichts weiter fragen. */
async function abmelden(p) {
  const d = digits(p); if (!d) return false;
  const st = await load(d); if (!st || !st.step || st.done) return false;
  await store(d, Object.assign(st, { step: null, done: true, declined: true, paused: false }));
  return true;
}

/**
 * A-0576: Angaben an ALLEN Stellen löschen – Ergebnis, Gesprächsstand, Terminliste, Trainer-Notiz und Chat-Antworten im
 * Posteingang, MyWellness-Vermerke. → { ok, info, n (MyWellness entfernt), offen (MyWellness nicht entfernt) }
 */
async function allesLoeschen(d, ids, hint, fetchFn) {
  const info = await KV.getJSON(K.info(d)).catch(() => null);
  const n = info ? await mwEntfernen(info, hint, fetchFn) : 0;
  const soll = info && Array.isArray(info.mw) ? info.mw.filter((x) => x.ok).length : 0;
  let ok = (await KV.del(K.info(d)).catch(() => false)) !== false;
  await store(d, { step: null, done: true, declined: true, geloescht: Date.now() });   // auch bei Link-Kennungen: stoppt einen noch laufenden MyWellness-Eintrag
  try { const l = (await KV.getJSON(K.liste).catch(() => null)) || []; if (l.some((x) => x && x.d === d)) await KV.set(K.liste, l.filter((x) => x && x.d !== d), INFO_TTL); } catch (e) { ok = false; }
  const p = await require('./gesundheitLoeschen').posteingang([subjekt(d), hint && hint.ml].concat(ids || []));
  return { ok: ok && p.ok, info, n, offen: Math.max(0, soll - n) };
}
async function hintOf(d) { return (await KV.getJSON(K.hint(d)).catch(() => null)) || null; }
async function record(d, granted) {
  try { await require('./privacy').recordConsent('wa' + String(d), 'wa_pt_vorab', !!granted, { version: VERSION, source: 'whatsapp-probetraining-vorab' }); } catch (e) {}
}
async function listeMerken(d, info) {
  try {
    const l = (await KV.getJSON(K.liste).catch(() => null)) || [];
    const neu = l.filter((x) => x && x.d !== d).concat([{ d, at: Date.now(), trialAt: info.trialAt || null }]).slice(-LISTE_MAX);
    await KV.set(K.liste, neu, INFO_TTL);
  } catch (e) {}
}

// Schlüssel wie bei der Ablage: Rufnummer (nur Ziffern) bzw. 'c<Kunden-Id>' beim Link ohne Nummer (A-0564: das „c“ nie abschneiden).
function schluessel(x) { return /^c[A-Za-z0-9]+$/.test(String(x || '')) ? String(x) : digits(x); }

/** Buchung bekannt machen (Lead-Agent nach book_trial bzw. Bestätigungs-Dienst). Merkt Termin + Magicline-Zuordnung. */
async function merkeBuchung(phone, h) {
  const d = schluessel(phone); if (!d || !h) return false;
  const v = { offen: !!h.offen, ml: h.ml != null ? String(h.ml) : '', vorname: String(h.vorname || '').slice(0, 60), nachname: String(h.nachname || '').slice(0, 60), trialAt: Number(h.trialAt) || null, at: Date.now() };
  await KV.set(K.hint(d), v, INFO_TTL).catch(() => {});
  return true;
}

/** Angebot starten (im 24-h-Fenster, z. B. nach der Buchung im Chat). → { body, options } | null (Schalter aus / schon gefragt) */
async function angebot(phone) {
  if (!on()) return null;
  const d = digits(phone); if (!d) return null;
  const st = await load(d);
  if (st && (st.done || st.declined || st.step)) return null;   // nie doppelt fragen
  const neu = { step: 'angebot', started: Date.now() };
  await store(d, neu);
  return question(neu);
}

/**
 * Angebot nachholen, wenn es bei der Buchung zurückgestellt wurde (erst Begleitung/Werbe-Frage, nie zwei offene Fragen zugleich).
 * Aufruf: Webhook nach beantworteter Werbe-Frage bzw. Lead-Agent. → true, wenn gesendet.
 */
async function nachFrage(phone, memberId, vorgangId) {
  if (!on()) return false;
  const d = digits(phone); if (!d) return false;
  const h = await hintOf(d);
  if (!h || !h.offen) return false;
  h.offen = false; await KV.set(K.hint(d), h, INFO_TTL).catch(() => {});
  if (h.trialAt && Number(h.trialAt) < Date.now()) return false;   // Termin schon vorbei
  const q = await angebot(d);
  if (!q) return false;
  log({ ev: 'angebot' });
  return answer(memberId, vorgangId, d, null, q);
}

function mwKopf() { return { 'Content-Type': 'application/json', Authorization: 'Bearer ' + String(process.env.MW_BESCHWERDE_TOKEN || '') }; }

/** MyWellness-Vermerke setzen (nur Beschwerden, Dienst aus A-0454). → [{ art, stelle, ok, error? }] */
async function mwSchreiben(info, hint, fetchFn) {
  if (!mwOn() || !info || info.einwilligung !== 'ja' || !hint || !hint.ml || !hint.vorname || !hint.nachname) return [];
  const f = fetchFn || fetch;
  const out = [];
  for (const e of mwEintraege(info)) {
    let r = { ok: false, error: 'unbekannt' };
    const ctl = new AbortController();
    const timer = setTimeout(() => { try { ctl.abort(); } catch (x) {} }, Number(process.env.MW_BESCHWERDE_TIMEOUT_MS) || 110000);
    try {
      const res = await f(process.env.MW_BESCHWERDE_URL, { method: 'POST', signal: ctl.signal, headers: mwKopf(),
        body: JSON.stringify({ ml: String(hint.ml), vorname: hint.vorname, nachname: hint.nachname, aktion: 'setzen', art: e.art, stelle: e.stelle, vermerk: e.vermerk }) });
      let j = null; try { j = await res.json(); } catch (x) {}
      r = j && j.ok === true ? { ok: true } : { ok: false, error: j && j.error ? String(j.error).slice(0, 30) : 'http_' + (res && res.status) };
    } catch (x) { r = { ok: false, error: x && x.name === 'AbortError' ? 'timeout' : 'unreachable' }; } finally { clearTimeout(timer); }
    out.push({ art: e.art, stelle: e.stelle, ok: r.ok, error: r.error });
  }
  log({ ev: 'mw', n: out.length, ok: out.filter((x) => x.ok).length, fehler: out.filter((x) => !x.ok).map((x) => x.error) });
  return out;
}
async function mwEntfernen(info, hint, fetchFn) {
  if (!process.env.MW_BESCHWERDE_URL || !info || !Array.isArray(info.mw) || !hint || !hint.ml) return 0;
  const f = fetchFn || fetch; let n = 0;
  for (const e of info.mw.filter((x) => x.ok)) {
    try {
      const res = await f(process.env.MW_BESCHWERDE_URL, { method: 'POST', headers: mwKopf(),
        body: JSON.stringify({ ml: String(hint.ml), vorname: hint.vorname, nachname: hint.nachname, aktion: 'entfernen', art: e.art, stelle: e.stelle }) });
      const j = await res.json().catch(() => null); if (j && j.ok) n++;
    } catch (x) {}
  }
  return n;
}

/** Abschluss: Ergebnis speichern, Trainer-Notiz, Team-Info bei Warnzeichen, MyWellness im Hintergrund. */
async function abschluss(d, st, ctx) {
  ctx = ctx || {};
  const hint = ctx.hint || await hintOf(d);
  const info = infoAus(st, hint);
  await KV.set(K.info(d), info, INFO_TTL).catch(() => {});
  await listeMerken(d, info);
  const Inbox = require('./inbox');
  if (ctx.memberId != null && ctx.vorgangId) {
    try { await Inbox.addNote(ctx.memberId, ctx.vorgangId, { author: 'Lena', text: trainerText(info) }); } catch (e) {}
    if (info.warn.length) { try { await Inbox.alertTeam(ctx.memberId, ctx.vorgangId, { code: 'mensch', notiz: 'Probetraining: Gesundheits-Hinweis vorab – bitte vor dem Termin lesen' }); } catch (e) {} }
  }
  let mwPlan = false;
  if (mwOn() && info.einwilligung === 'ja' && hint && hint.ml && hint.vorname && hint.nachname && mwEintraege(info).length) {
    mwPlan = true;
    const job = (async () => {
      const r = await mwSchreiben(info, hint, ctx.fetchFn);
      info.mw = r;
      const jetztSt = await load(d);
      if (jetztSt && jetztSt.geloescht) { await mwEntfernen(info, hint, ctx.fetchFn); return; }   // A-0576: inzwischen gelöscht → nichts zurückschreiben, Vermerke wieder entfernen
      await KV.set(K.info(d), info, INFO_TTL).catch(() => {});
      if (ctx.memberId != null && ctx.vorgangId && r.some((x) => !x.ok)) {
        try { await Inbox.addNote(ctx.memberId, ctx.vorgangId, { author: 'Lena', text: 'Probetraining-Vorab: MyWellness-Eintrag ging nicht vollständig (' + r.filter((x) => x.ok).length + '/' + r.length + ') – Beschwerden bitte vor Ort in der Anamnese ergänzen.' }); } catch (e) {}
      }
    })().catch(() => {});
    if (ctx.warteMw) await job;
  }
  log({ ev: 'fertig', einw: info.einwilligung, warn: info.warn.length > 0, mw: mwPlan });
  const teile = [TXT.danke + (mwPlan ? TXT.dankeMitMw : ''), kundenText(info)];
  if (info.warn.length) teile.push(TXT.warn);
  if (info.einwilligung === 'ja') teile.push(TXT.hinweis);
  teile.push(TXT.aendern);
  return { info, text: teile.join('\n\n') };
}

/** Freie Antwort deuten (lib/waVerstehen, nur mit WA_ECHTE_KI=1). → m (wie match) | { reply } | { frage } | { stopp } | null */
async function deuten(st, q, text) {
  let V = null; try { V = require('./waVerstehen'); } catch (e) { V = null; }
  if (!V || !V.on()) return null;
  const frei = ['ziele', 'beschwerden', 'beschreibung', 'medisText'].indexOf(st.step) >= 0;
  const d = await V.deuten({ ablauf: 'pt-vorab', frage: q.body, optionen: q.options.map((o) => o.title), text: text, frei: frei });
  if (d.art === 'spaeter') return { later: true };
  if (d.art === 'stopp') return { stopp: true };
  if (d.art === 'option' && d.option != null && q.options[d.option]) {
    if (st.step === 'einwilligung' && d.option === 0) return { nachfrage: true };   // A-0576: eine Einwilligung wird nie vom Modell erraten
    const m = match(st, '', q.options[d.option].id);
    if (m) { m.notiz = d.notiz; m.vorab = V.bestaetigung(d); }
    return m;
  }
  if (d.art === 'frei' && d.wert) return { frei: String(d.wert).slice(0, 300), notiz: d.notiz, vorab: V.bestaetigung(d) };
  if (d.art === 'dank') return { reply: V.TXT.dank };
  if (d.art === 'unklar') return { reply: d.antwort || V.TXT.unklar };
  return { frage: true };
}

/**
 * Im Webhook VOR Journeys.onInbound aufrufen (wie waStorno), nur ohne Übernahme durch das Team.
 * o: { phone, text, payload, memberId, vorgangId } → { handled:false[, zwischenfrage] } | { handled:true, reply:{ body, options? }, fertig?, warn? }
 */
async function turn(o) {
  o = o || {};
  if (!on()) return { handled: false };
  const d = digits(o.phone); if (!d) return { handled: false };
  const t = norm(o.text);
  const payload = String(o.payload || '');
  try {
    if (RX.loeschen.test(t)) {
      const info = await KV.getJSON(K.info(d)).catch(() => null);
      const st0 = await load(d);
      if (!info && !st0) return { handled: false };
      const w = await allesLoeschen(d, [o.memberId], await hintOf(d), o.fetchFn); const n = w.n;
      await record(d, false);
      if (o.memberId != null && o.vorgangId) { try { await require('./inbox').addNote(o.memberId, o.vorgangId, { author: 'Lena', text: 'Probetraining-Vorab: Kunde hat seine Angaben gelöscht' + (n ? ' (auch ' + n + ' MyWellness-Vermerk/e entfernt)' : '') + '.' }); } catch (e) {} }
      if (w.offen && o.memberId != null && o.vorgangId) { try { await require('./inbox').alertTeam(o.memberId, o.vorgangId, { code: 'fehler', notiz: 'Vorab-Angaben gelöscht – ' + w.offen + ' Vermerk(e) in MyWellness bitte von Hand entfernen' }); } catch (e) {} }
      log({ ev: 'geloescht', mw: n, offen: w.offen, ok: w.ok });
      return { handled: true, reply: { body: !w.ok ? TXT.loeschenFehler : w.offen ? TXT.geloeschtTeil : TXT.geloescht } };
    }
    if (RX.zeigen.test(t)) {
      const info = await KV.getJSON(K.info(d)).catch(() => null);
      if (!info) { const st0 = await load(d); if (!st0) return { handled: false }; return { handled: true, reply: { body: TXT.leer } }; }
      return { handled: true, reply: { body: kundenText(info) + '\n\n' + TXT.aendern } };
    }
    let st = await load(d);
    // Vorlage (nur Entwurf, für Buchungen außerhalb des 24-h-Fensters): fi_pt_vorab_v1 Knopf 1 „Ja, gern“ / 2 „Lieber nicht“
    const tp = /^fi_pt_vorab_v\d+_([12])$/.exec(payload);
    if (tp && tp[1] === '2') { await store(d, { step: null, done: true, declined: true }); return { handled: true, reply: { body: TXT.nein } }; }
    if (RX.start.test(t) || (tp && tp[1] === '1')) {
      if (st && st.step && st.step !== 'angebot' && !st.done) { st.paused = false; await store(d, st); return { handled: true, reply: question(st) }; }
      st = { step: 'ziele', started: Date.now() };
      await store(d, st);
      return { handled: true, reply: question(st) };
    }
    if (!st || !st.step || st.done) return { handled: false };
    if (st.paused) {
      if (RX.weiter.test(t)) { st.paused = false; await store(d, st); return { handled: true, reply: question(st) }; }
      return { handled: false };
    }
    // Ohne Knopf dieses Ablaufs nur reagieren, solange die Frage frisch ist (sonst meint „ja“ etwas anderes)
    if (!/^ptv:/.test(payload) && Date.now() - Number(st.at || 0) > 36 * 3600 * 1000) return { handled: false };
    if (RX.later.test(t)) { st.paused = true; await store(d, st); return { handled: true, reply: { body: TXT.spaeter } }; }
    if (RX.stopp.test(t) && st.step !== 'angebot') {
      await abbrechen(d, st, o);
      return { handled: true, reply: { body: TXT.nein } };
    }
    const q = question(st);
    let m = match(st, o.text, payload);
    let vorab = '';
    if (m && m.nachfrage) return { handled: true, reply: { body: TXT.einwNachfrage, options: q.options } };
    if (!m) {
      const dd = q ? await deuten(st, q, o.text) : null;
      if (dd && dd.nachfrage) return { handled: true, reply: { body: TXT.einwNachfrage, options: q.options } };
      if (!dd || dd.frage) {
        // Zwischenfrage/unbekannt: normal beantworten lassen; Stand pausiert, „weiter“ bringt die Frage zurück
        st.paused = true; await store(d, st);
        return { handled: false, zwischenfrage: true };
      }
      if (dd.reply) return { handled: true, reply: { body: dd.reply + '\n\n' + q.body, options: q.options } };
      if (dd.stopp) { await store(d, Object.assign(st, { step: null, done: true, declined: true })); return { handled: true, reply: { body: TXT.nein } }; }
      m = dd; vorab = dd.vorab || '';
      if (dd.notiz && HEALTH.indexOf(st.step) >= 0 && st.einwilligung === 'ja') st.notizen = (st.notizen || []).concat([String(dd.notiz).slice(0, 200)]).slice(-5);
    }
    const was = verbuchen(st, m);
    if (was === 'spaeter') { st.paused = true; await store(d, st); return { handled: true, reply: { body: TXT.spaeter } }; }
    if (was === 'nein') { await store(d, { step: null, done: true, declined: true }); log({ ev: 'abgelehnt' }); return { handled: true, reply: { body: TXT.nein } }; }
    if (st.step === 'einwilligung') {
      await record(d, st.einwilligung === 'ja');
      if (st.einwilligung !== 'ja') vorab = TXT.ohneGesundheit;
    }
    if (was === 'gleich') { await store(d, st); const q2 = question(st); return { handled: true, reply: { body: (vorab ? vorab + '\n\n' : '') + q2.body, options: q2.options } }; }
    const nxt = naechster(st);
    if (!nxt) {
      const r = await abschluss(d, st, o);
      await store(d, Object.assign(st, { step: null, done: true, finished: Date.now() }));
      return { handled: true, reply: { body: (vorab ? vorab + '\n\n' : '') + r.text }, fertig: true, warn: r.info.warn };
    }
    st.step = nxt; await store(d, st);
    const q3 = question(st);
    return { handled: true, reply: { body: (vorab ? vorab + '\n\n' : '') + q3.body, options: q3.options } };
  } catch (e) {
    log({ ev: 'fehler', name: String(e && e.name) });
    return { handled: false };
  }
}

/** Antwort senden (Knöpfe, sonst nummeriert) + im Posteingang protokollieren (Eingang still, Antwort als Lena). */
async function answer(memberId, vorgangId, phone, inText, reply) {
  const Inbox = require('./inbox');
  const WA = require('./whatsapp');
  const body = require('./waFormat').toWhatsApp(String((reply && reply.body) || ''));
  const options = (reply && Array.isArray(reply.options)) ? reply.options : [];
  const numbered = options.length ? body + '\n\n' + options.map((x, i) => (i + 1) + '. ' + x.title).join('\n') : body;
  if (inText != null) { try { await Inbox.reply(memberId, vorgangId, inText || '', null, { notifyTeam: false }); } catch (e) {} }
  let r = null;
  if (options.length >= 2 && WA.hasWaButtons) { try { r = await WA.sendButtons(phone, { body: body, options: options }); } catch (e) { r = null; } }
  if (!r || r.ok === false) { try { r = await WA.sendText(phone, numbered); } catch (e) { r = null; } }
  try {
    const v = await Inbox.get(memberId, vorgangId);
    if (v) {
      const at = Date.now();
      v.messages = v.messages || [];
      v.messages.push({ from: 'team', text: numbered.slice(0, 4000), at: at, author: 'Lena', ch: 'whatsapp', st: r && r.ok !== false ? 'sent' : 'failed' });
      v.updatedAt = at;
      await Inbox.save(memberId, v);
      if (r && r.id) { try { await require('./receipts').track(r.id, { m: memberId, v: vorgangId, at: at }); } catch (e) {} }
    }
  } catch (e) {}
  return !!(r && r.ok !== false);
}

/** Für Ausdruck/Teambereich: Einträge mit Termin im Zeitraum (ms), ohne Rufnummer. */
async function liste(von, bis) {
  const l = (await KV.getJSON(K.liste).catch(() => null)) || [];
  const out = [];
  for (const x of l) {
    if (!x || !x.trialAt || x.trialAt < von || x.trialAt > bis) continue;
    const info = await KV.getJSON(K.info(x.d)).catch(() => null);
    if (!info) continue;
    out.push({ trialAt: x.trialAt, termin: info.termin || '', ml: info.ml || '', warn: info.warn || [], text: trainerText(info) });
  }
  return out.sort((a, b) => a.trialAt - b.trialAt);
}


// ── A-0493 Persönliche Vorab-Seite (Webformular statt WhatsApp) ──
// Gleicher Speicherweg wie der WhatsApp-Ablauf: pt:vorab:<Schlüssel> + Liste (Ausdruck/Teambereich) + Trainer-Notiz im Posteingang
// + MyWellness-Vermerk (nur Beschwerden mit Körperstelle) über abschluss(). Schlüssel = Rufnummer (wie WhatsApp) bzw. 'c<Kunden-Id>' ohne Nummer.
// Kommt nur von api/pt-vorab-form.js (signiert von lena-webchat). Schalter PT_VORAB_FORM=1 (Standard aus). Wirft nie. Kein Klartext im Log.
function formOn() { return process.env.PT_VORAB_FORM === '1'; }
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const JN = { ja: 1, nein: 1 };
function subjekt(d) { return /^\d+$/.test(d) ? 'wa' + d : 'pt' + d; }

/** Eingabe der Seite → Stand (st) wie im WhatsApp-Ablauf; nur erlaubte Werte, alles gekürzt. */
function formularStand(e) {
  e = e || {};
  const st = { quelle: 'link', step: null, done: true, finished: Date.now() };
  const zul = ZIELE.map((z) => z[1]);
  st.ziele = (Array.isArray(e.ziele) ? e.ziele : []).map((x) => String(x)).filter((x, i, a) => zul.indexOf(x) >= 0 && a.indexOf(x) === i).slice(0, ZIELE.length);
  st.zielFrei = clip(e.zielFrei, 200);
  st.erfahrung = ERFAHRUNG.some((x) => x[1] === e.erfahrung) ? e.erfahrung : '';
  st.einwilligung = e.einwilligung === 'ja' ? 'ja' : 'nein';
  if (st.einwilligung === 'ja') {
    const g = e.gesundheit || {};
    st.keine = g.keine === true;
    st.beschwerden = [];
    if (!st.keine) {
      for (const b of (Array.isArray(g.beschwerden) ? g.beschwerden : [])) {
        const d = BESCHW.find((x) => x[1].k === (b && b.k)); if (!d) continue;
        if (st.beschwerden.some((x) => x.k === d[1].k)) continue;
        const o = { k: d[1].k, name: d[1].name };
        if (d[1].seite) o.seite = ['l', 'r', 'b'].indexOf(b.seite) >= 0 ? b.seite : '?';
        st.beschwerden.push(o);
      }
    }
    st.beschreibung = clip(g.beschreibung, 300);
    st.herz = JN[g.herz] ? g.herz : '';
    st.medis = JN[g.medis] ? g.medis : '';
    st.medisText = st.medis === 'ja' ? clip(g.medisText, 200) : '';
    st.schwanger = JN[g.schwanger] ? g.schwanger : '';
    st.notizen = [];
  }
  return st;
}

async function formularRecord(d, granted) {
  try { await require('./privacy').recordConsent(subjekt(d), 'pt_vorab_link', !!granted, { version: VERSION, source: 'link-formular-probetraining-vorab' }); } catch (e) {}
}

/**
 * Zuordnung für den Link (A-0564): Der Link gehört zu genau einer Person und geht vor. Aus dem gemerkten Hinweis kommt nur, was im Link
 * fehlt – und nie von einer anderen Person (gleiche Nummer in der Familie), sonst landet der Vermerk im falschen Profil.
 */
function hintAusLink(h0, hint) {
  if (!hint) return h0;
  const alt = h0 && (!h0.ml || !hint.ml || String(h0.ml) === String(hint.ml)) ? h0 : {};
  const h = { offen: false };
  for (const k of ['ml', 'vorname', 'nachname', 'trialAt']) h[k] = hint[k] || alt[k] || null;
  return h;
}

/** Trainer-Vorgang im Posteingang finden/anlegen (Pseudo-Id wa<Nr> bzw. pt<Schlüssel>). → { memberId, vorgangId } | {} */
async function formularVorgang(d, hint) {
  try {
    const Inbox = require('./inbox'); const memberId = subjekt(d);
    const l = await Inbox.list(memberId).catch(() => []);
    let v = (l || []).find((x) => x.status !== 'abgeschlossen');
    const name = hint ? [hint.vorname, hint.nachname].filter(Boolean).join(' ') : '';
    if (!v) v = await Inbox.addVorgang(memberId, { type: 'allgemein', channel: 'portal', subject: 'Probetraining vorab (persönlicher Link)' + (hint && hint.vorname ? ' · ' + hint.vorname : ''), systemText: 'Vorab-Angaben zum Probetraining über den persönlichen Link.', notifyTeam: false,
      member: name ? { name: name, nr: null, initials: name[0].toUpperCase() } : null });
    return v ? { memberId: memberId, vorgangId: v.id } : {};
  } catch (e) { return {}; }
}

/**
 * Seite → speichern. d = Schlüssel, e = Eingabe, hint = { ml, vorname, nachname, trialAt } aus dem Link.
 * → { ok, text (Zusammenfassung), warn, hinweis } | { ok:false, grund }
 */
async function formularSpeichern(d, e, hint, ctx) {
  ctx = ctx || {};
  if (!formOn() || !d) return { ok: false, grund: 'aus' };
  try {
    const st = formularStand(e);
    if (!st.ziele.length && !st.zielFrei && !st.erfahrung && st.einwilligung !== 'ja') return { ok: false, grund: 'leer' };
    const alt = await KV.getJSON(K.info(d)).catch(() => null);
    const h0 = await hintOf(d);
    const h = hintAusLink(h0, hint);
    if (alt && Array.isArray(alt.mw)) await mwEntfernen(alt, h0 || h, ctx.fetchFn);   // Neuaufnahme ersetzt, nie doppelt (dort, wo es eingetragen wurde)
    if (hint) await merkeBuchung(d, h);
    await formularRecord(d, st.einwilligung === 'ja');
    if (((await load(d)) || {}).geloescht) await KV.del(K.st(d)).catch(() => {});   // neue Angaben nach einer Löschung zählen wieder
    const v = Object.assign({}, ctx.vorgang || await formularVorgang(d, h));
    const r = await abschluss(d, st, Object.assign({}, ctx, v, { hint: h }));
    if (/^\d+$/.test(d)) await store(d, { step: null, done: true, finished: Date.now(), quelle: 'link' });   // WhatsApp fragt danach nicht noch einmal
    log({ ev: 'formular', einw: r.info.einwilligung, warn: r.info.warn.length > 0, neu: !alt });
    return { ok: true, text: kundenText(r.info), warn: r.info.warn.length > 0, hinweis: r.info.warn.length ? TXT.warn : '', erneut: !!alt };
  } catch (x) { log({ ev: 'formular_fehler', name: String(x && x.name) }); return { ok: false, grund: 'fehler' }; }
}

/** Stand der Seite (ohne Gesundheitsdaten): { hat, at, einwilligung } */
async function formularStatus(d) {
  if (!formOn() || !d) return { ok: false, grund: 'aus' };
  const info = await KV.getJSON(K.info(d)).catch(() => null);
  return { ok: true, hat: !!info, at: info ? info.at : null, einwilligung: info ? info.einwilligung : '' };
}

/** „Meine Angaben“ → Zusammenfassung (wie WhatsApp „Meine Angaben“). */
async function formularZeigen(d) {
  if (!formOn() || !d) return { ok: false, grund: 'aus' };
  const info = await KV.getJSON(K.info(d)).catch(() => null);
  return info ? { ok: true, hat: true, text: kundenText(info) } : { ok: true, hat: false };
}

/** „Angaben löschen“ – alles weg (auch die MyWellness-Vermerke dieses Ablaufs), Einwilligung widerrufen. */
async function formularLoeschen(d, ctx) {
  ctx = ctx || {};
  if (!formOn() || !d) return { ok: false, grund: 'aus' };
  try {
    const h = await hintOf(d) || ctx.hint || null;
    const v = ctx.vorgang || await formularVorgang(d, h);
    const w = await allesLoeschen(d, [v.memberId], h, ctx.fetchFn); const info = w.info, n = w.n;
    await formularRecord(d, false);
    if (info && v.memberId != null && v.vorgangId) { try { await require('./inbox').addNote(v.memberId, v.vorgangId, { author: 'Lena', text: 'Probetraining-Vorab: Kunde hat seine Angaben über den Link gelöscht' + (n ? ' (auch ' + n + ' MyWellness-Vermerk/e entfernt)' : '') + '.' }); } catch (e) {} }
    if (w.offen && v.memberId != null && v.vorgangId) { try { await require('./inbox').alertTeam(v.memberId, v.vorgangId, { code: 'fehler', notiz: 'Vorab-Angaben gelöscht – ' + w.offen + ' Vermerk(e) in MyWellness bitte von Hand entfernen' }); } catch (e) {} }
    log({ ev: 'formular_geloescht', mw: n, offen: w.offen, ok: w.ok });
    if (!w.ok) return { ok: false, grund: 'fehler' };
    return { ok: true, geloescht: !!info };
  } catch (x) { return { ok: false, grund: 'fehler' }; }
}

// Abbruch: was schon da ist (z. B. Ziele), bekommt der Trainer trotzdem
async function abbrechen(d, st, o) {
  const hat = (st.ziele || []).length || st.zielFrei || st.erfahrung;
  if (hat) await abschluss(d, st, o);
  await store(d, Object.assign(st, { step: null, done: true, declined: !hat }));
}

/** A-0570: STOP (Abmeldung) – offenen Ablauf still beenden, auch wenn er pausiert ist. Keine Antwort. o: { phone, memberId, vorgangId } → beendet? */
async function beenden(o) {
  const d = digits(o && o.phone); if (!d) return false;
  const st = await load(d);
  if (!st || !st.step || st.done) return false;
  await abbrechen(d, st, o);
  return true;
}

module.exports = {
  beenden,
  on, mwOn, turn, answer, angebot, nachFrage, merkeBuchung, liste, question, match, verbuchen, naechster, infoAus, trainerText, kundenText,
  mwEintraege, mwSchreiben, warnzeichen, abschluss, formOn, formularStand, formularSpeichern, formularStatus, formularZeigen, formularLoeschen, TXT, ZIELE, BESCHW, K, VERSION, WARN_RE, RX,
};
Object.assign(module.exports, { abmelden, allesLoeschen });   // A-0576
