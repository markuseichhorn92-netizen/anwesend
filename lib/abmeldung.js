'use strict';

/**
 * Abmeldung erkennen – auch in ganzen Sätzen (A-0576).
 * -----------------------------------------------------------------------------
 *   erkenne(text) → 'klar' | 'mit_frage' | null
 *     klar       die Nachricht ist (nur) eine Abmeldung → sperren, bestätigen, fertig
 *     mit_frage  Abmeldung UND ein weiteres Anliegen → sperren, bestätigen, Anliegen normal beantworten
 *     null       keine Abmeldung. Termine, Verträge, Trainingspläne „abmelden/stoppen“ und
 *                „Ich bekomme keine Nachrichten mehr“ (Beschwerde!) gehören NICHT dazu.
 * Ohne Modell, ohne Speicher, wirft nie.
 */

function norm(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N}?.!, ]/gu, ' ').replace(/\s+/g, ' ').trim();
}

// Höflichkeit und Füllwörter rund um ein einzelnes Schlüsselwort („Stop bitte“, „Hallo, bitte abmelden, danke“)
const FUELL = /\b(?:hallo|hi|hey|moin|guten tag|guten morgen|guten abend|lena|bitte|danke|dankeschoen|vielen dank|sofort|jetzt|endlich|mich|wieder|einfach|lg|vg|viele gruesse|liebe gruesse|mfg|ok|okay|nein|whatsapp|whats app|damit|das|alles|es|die|den|der|diese|dieser)\b/g;
const WORT = /^(?:stop+|stopp+e?|stoppen|stoppt|abmelden|abmeldung|abbestellen|austragen|unsubscribe)$/;

const NACHR = '(?:(?:whats ?app|werbe|info|erinnerungs) ?)?(?:nachrichten?|mitteilungen|whats ?apps?|werbung|newsletter|erinnerungen|infos|tipps|angebote|mails|sms|sowas|so was|so etwas)';
const ADJ = '(?:(?:weiteren?|automatischen?|solchen?|diese[rn]?|eure[rn]?|deine[rn]?|solche|mehr|whats ?app|von euch|von dir|per whats ?app) )*';
// Worum es NICHT geht: etwas anderes abmelden/stoppen
const ANDERES = /\b(?:termin\w*|probetraining\w*|kurs\w*|training\w*|trainings?plan\w*|plan|mitgliedschaft|vertrag\w*|studio|fitnessstudio|fit ?inn|konto|app|geraet\w*|laufband|uhr|kuendig\w*|lastschrift|beitrag\w*|abo|check ?in|account)\b/;
const MUSTER = [
  // „(bitte) keine (weiteren) Nachrichten mehr“ – als Wunsch, nicht als Feststellung (siehe FESTSTELLUNG)
  // Mehrzahl-Nachrichten/Werbung reichen allein, alles Weichere („Tipps“, „Nachricht“, „Angebote“) nur mit „mehr“
  new RegExp('\\bkeine ' + ADJ + '(?:(?:(?:whats ?app|werbe) ?)?nachrichten|mitteilungen|whats ?apps?|werbung|newsletter|' + NACHR + '(?: (?:an mich|per whats ?app|von euch|von dir))* mehr)\\b'),
  new RegExp('\\b(?:' + NACHR + ')\\b.{0,30}\\b(?:abbestellen|abmelden|abstellen|stoppen|einstellen|austragen|ausschalten|beenden)\\b'),
  new RegExp('\\b(?:stopp?t?|stoppe|beende|beendet)\\b (?:bitte )?(?:mit )?(?:die|den|diese|eure|deine|alle)? ?' + ADJ + NACHR + '\\b'),
  /\b(?:nicht mehr|nie wieder|nie mehr|nichts mehr|nicht laenger|nicht weiter|bitte nicht|bitte nichts)\b.{0,25}\b(?:schreib\w*|anschreib\w*|angeschrieben|kontaktier\w*|schick\w*|zuschick\w*|send\w*|zusend\w*|belaestig\w*)\b/,
  /\b(?:schreib\w*|kontaktier\w*|schick\w*|send\w*|belaestig\w*)\b (?:(?:mir|mich|uns|bitte|hier|per whats ?app|auf whats ?app|in zukunft|ab sofort) )*(?:nicht mehr|nie wieder|nie mehr|nichts mehr|keine \w+ mehr|nicht weiter)\b/,
  /\bhoer(?:t|en sie)? (?:bitte |endlich |sofort )*auf\b.{0,25}\b(?:schreib\w*|schick\w*|send\w*|nachricht\w*|nerv\w*|belaestig\w*|kontaktier\w*)\b/,
  /\b(?:lasst?|lassen sie) mich (?:bitte |endlich |einfach )*in (?:ruhe|frieden)\b/,
  /\b(?:nehmt?|loescht?|streicht?|entfernt?|tragt?|nehmen sie)\b.{0,30}\b(?:verteiler|(?:whats ?app|empfaenger|nachrichten) ?liste)\b/,
  /\b(?:meine|die) (?:handy|telefon)?nummer\b.{0,25}\b(?:loeschen|entfernen|rausnehmen|austragen)\b/,
  // A-0691: umgekehrte Wortfolge („Bitte löschen Sie meine Nummer“), „entfernt mich“, englisch, „hört auf“ ohne Zusatz
  /\b(?:loesch\w*|entfern\w*|streich\w*) (?:sie |bitte )*(?:meine|die) (?:handy|telefon)?nummer\b/,
  /^(?:bitte )?(?:entfernt?|loescht?|streicht?) mich(?: bitte)?(?: (?:aus|von) (?:der|eurer|dem|eurem) (?:liste|verteiler))?$/,
  /\b(?:please )?stop (?:messaging|texting|writing|contacting|sending)\b/,
  /^(?:bitte )?(?:aufhoeren|hoert auf|hoer auf)(?: damit)?(?: bitte)?$/,
  /^nervt? (?:mich )?nicht(?: mehr)?$/,
  /\b(?:abmelden|abmeldung|austragen)\b.{0,25}\b(?:whats ?app|verteiler|newsletter|nachrichten|werbung|liste)\b/,
  /^(?:ich )?(?:moechte|will|wuerde|wollte) (?:mich )?(?:gerne? |hiermit |bitte |hier )*(?:abmelden|austragen)$/,
  /^(?:meldet?|melde|tragt?) mich (?:bitte |hier )*(?:ab|aus)$/,
];
// „Ich bekomme keine Nachrichten mehr“, „warum kommen keine Erinnerungen“, „ich habe keine Nachricht erhalten“ = Störung, keine Abmeldung
const FESTSTELLUNG = /\b(?:warum|wieso|weshalb|seit|leider|noch)\b.{0,40}\bkeine\b|\b(?:bekomme|bekam|erhalte|erhielt|kriege|kommen|kamen|kommt|habe|hab|hatte|haben|habt|hast|macht|sehe|gab|gibt|gehen|sind|waren|wurden?)\b (?:\w+ ){0,3}keine\b|\bkeine \w+(?: \w+){0,3} (?:bekommen|erhalten|gekriegt|angekommen|gesehen|da|an)\b/;
const WUNSCH = /\b(?:moechte|will|wuensche|bitte|wollte|wuerde|brauche|mag|wollen|moechten)\b/;
// Schreiben-Muster mit „ich“ als Handelndem („ich kann nicht mehr schreiben“)
const ICH_SELBST = /\bich (?:kann|konnte|darf|schreibe|schreib|schick|schicke|sende|melde|hab|habe|werde|muss)\b/;

function teile(t) { return t.split(/[.!?,]+| und zwar | aber (?=wann|wie|was|wo|ich|habt|gibt)/).map((x) => x.trim()).filter(Boolean); }

function satz(s) {
  const kern = s.replace(FUELL, ' ').replace(/\s+/g, ' ').trim();
  if (WORT.test(kern) || /^(?:stopp? ){1,4}stopp?$/.test(kern) || /^s t o p+$/.test(kern)) return true;
  if (ANDERES.test(s) && !/\b(?:nachrichten?|werbung|whats ?apps?|newsletter|verteiler)\b/.test(s)) return false;
  if (/^(?:warum|wieso|weshalb|wie|wann|kann|kannst|koennt|soll|muss|darf|werden|bekomme)\b/.test(s) && !/\b(?:abmelden|abbestellen|abstellen|austragen)\b/.test(s)) return false;
  return MUSTER.some((m, i) => {
    if (!m.test(s)) return false;
    if (i === 0) return !FESTSTELLUNG.test(s) || (WUNSCH.test(s) && !/\b(?:warum|wieso|weshalb|leider)\b/.test(s));
    if (i === 3 || i === 4) return !ICH_SELBST.test(s) && !/\b(?:heute|morgen|gleich|so spaet|so frueh|nachts|jetzt)\b/.test(s);
    return true;
  });
}

function erkenne(text) {
  try {
    const t = norm(text);
    if (!t || t.length > 400) return null;
    const alle = teile(t);
    const treffer = alle.filter(satz);
    if (!treffer.length) return satz(t.replace(/[.!?,]+/g, ' ').replace(/\s+/g, ' ').trim()) ? 'klar' : null;
    const rest = alle.filter((x) => treffer.indexOf(x) < 0);
    // Ein einzelnes „Stop“ mitten in anderem Text („Stopp, ich meinte Dienstag“) ist eine Korrektur, keine Abmeldung
    const nurWort = treffer.every((x) => WORT.test(x.replace(FUELL, ' ').replace(/\s+/g, ' ').trim()) && !/abmeld|abbestell|austrag|unsub/.test(x));
    const echterRest = rest.filter((x) => x.replace(FUELL, ' ').replace(/\s+/g, '').length > 2);
    if (nurWort && echterRest.length) return null;
    return /\?/.test(t) && echterRest.length ? 'mit_frage' : 'klar';
  } catch (e) { return null; }
}

module.exports = { erkenne };
