'use strict';

/**
 * Ja oder Nein? Eine gemeinsame Deutung für alle festen Abläufe (A-0576).
 * -----------------------------------------------------------------------------
 * Grundsatz: Eine Verneinung irgendwo im Satz ist NIE ein Ja. Nein wird immer zuerst
 * geprüft, im Zweifel lautet das Ergebnis „unklar“ (der Aufrufer fragt nach oder lässt
 * den bisherigen Weg entscheiden) – nie „ja“.
 *
 *   deute(text)       → 'ja' | 'nein' | 'unklar' | null   für normale Rückfragen
 *   einwilligung(text)→ 'ja' | 'nein' | 'unklar' | null   für Einwilligungen (Gesundheit, Werbung):
 *                       nur ein eindeutiges Ja zählt, „ok“/„klar“/„passt“/👍 sind „unklar“
 *
 * null = die Nachricht ist erkennbar keine Ja/Nein-Antwort. Knöpfe und Nummern („1“/„2“)
 * prüft der Aufrufer selbst VOR dem Aufruf. Ohne Modell, ohne Speicher, wirft nie.
 */

const MAX = 90;

function norm(s) {
  return String(s == null ? '' : s)
    .replace(/👍[\u{1F3FB}-\u{1F3FF}]?/gu, ' daumenhoch ').replace(/👎[\u{1F3FB}-\u{1F3FF}]?/gu, ' nein ')
    .toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
}

// Redewendungen, in denen „kein/nicht“ keine Ablehnung ist.
const HARMLOS = /\b(?:gar )?(?:kein(?:e)? (?:problem|ding|thema|frage|sorge|stress)|no problem|nichts dagegen|(?:warum|wieso) (?:auch )?nicht|nicht schlecht)\b/g;
const NEG = /^(?:nein+|nee+|(?:noe)(?:oe|e)*|ne|no|nope|nicht|nich|net|ned|nit|kein(?:e|en|er|em|es)?|nichts|nix|nie|niemals|abbrechen|abbruch|stopp?)$/;
// Vor- und Nebenwörter, die an einem klaren Nein nichts ändern.
const NEIN_BEIWERK = new Set(('bitte danke dankeschoen lieber doch besser eher also hm hmm ach oh hi hallo hey lena mir mich dir euch das es sie die den ihn dies diese davon gar '
  + 'vielen dank ok okay gut klar alles ich moechte moecht will wollte mag brauche brauch noetig notwendig gewuenscht haben interesse bedarf lust bock mehr trotzdem auf fall '
  + 'mach mache machen schick schicke schicken send sende senden zuschicken eintragen hinterlegen entfernen ersetzen loeschen speichern bekommen sehen wissen').split(' '));
const LASS = /^(?:(?:ne|nee|nein|ach|ok|okay|danke|bitte|oh) )*lass(?:t|e)? (?:(?:mal|es|das|lieber|bitte|danke|gut|sein|stecken|bleiben) ?)+$/;
const STARK = /^(?:ja+|jo+|joa|jep|jap|jup|yes|yep|gerne?|natuerlich|selbstverstaendlich|unbedingt|einverstanden)$/;
const SCHWACH = /^(?:ok|okay|okey|oki|klar|passt|bitte|genau|mach|mache|macht|stimmt|richtig|super|prima|daumenhoch|verstanden|los|(?:ersetz|trag|hinterleg|entfern)(?:e|en)?|eintragen|leg|schick|sicher)$/;
// Einschränkung, Bedingung, Aufschub, Alternative → kein klares Ja.
const VORBEHALT = /^(?:aber|sondern|statt|stattdessen|ausser|erst|erstmal|spaeter|vorher|ohne|warte|moment|falls|wenn|oder|eigentlich|vielleicht|eventuell|evtl|lieber|andere[nrsm]?|anders|jein|ungern|weiss|nochmal|bevor|morgen)$/;
const JA_BEIWERK = new Set(('sehr auf jeden fall alles in ordnung na gut dann danke dir dankeschoen vielen dank lena das es sie die den ihn so mir mich ich bin damit dafuer stimme zu moechte will haette nehme '
  + 'bitte mal ruhig doch machen eintragen ein hinterlegen entfernen ersetzen ersetz ersetze legen an rein gehts geht schicken schicke sende senden send zuschicken her weiter plan app meine meinen in werte ergebnisse '
  + 'neuen neue daten ueber whatsapp per nachrichten tipps erinnerungen nutzen darfst du kannst duerft ihr koennt speichern erlaube erlaubt freue mich hallo hi hey schon gern perfekt top cool toll').split(' '));

function zerlegen(text) {
  const roh = String(text == null ? '' : text);
  const voll = norm(roh);
  let t = voll.replace(HARMLOS, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^aber (?=(?:ja|gerne?|klar|sicher|natuerlich|unbedingt)\b)/, '');   // „Aber gerne!“
  return { roh, t, w: t ? t.split(' ') : [], frage: /\?/.test(roh) };
}

function einordnen(text) {
  const z = zerlegen(text); const w = z.w;
  if (!w.length || z.t.length > MAX) return { art: null };
  const neg = w.some((x) => NEG.test(x)) || /\bauf keinen fall\b/.test(z.t);
  const stark = w.some((x) => STARK.test(x));
  // 1) Nein zuerst
  if (LASS.test(z.t)) return { art: 'nein' };
  if (neg) {
    if (stark) return { art: 'unklar' };                                            // „ja, lieber nicht“, „nein, doch, ja“
    if (/^(?:nein+|nee+|(?:noe)(?:oe|e)*|nope|niemals|auf keinen fall|abbrechen)\b/.test(z.t)) return { art: 'nein' };
    if (w.every((x) => NEG.test(x) || NEIN_BEIWERK.has(x))) return { art: z.frage ? 'unklar' : 'nein' };   // „ok, lieber nicht“, „bitte nicht“, „möchte ich nicht“
    return { art: SCHWACH.test(w[0]) ? 'unklar' : null };                           // „ok, aber nicht so“
  }
  // 2) Ja nur ohne Verneinung, Vorbehalt und Gegenfrage
  const wendung = /^(?:auf jeden fall|sehr gerne?|na klar|na gut|alles klar|in ordnung|(?:ich )?(?:bin )?(?:damit )?einverstanden|ich stimme zu)\b/.test(z.t);
  const s0 = STARK.test(w[0]) || /^(?:auf jeden fall|sehr gerne?|ich stimme zu|(?:ich )?(?:bin )?(?:damit )?einverstanden)\b/.test(z.t);
  if (!s0 && !wendung && !SCHWACH.test(w[0])) return { art: null };
  if (z.frage || w.some((x) => VORBEHALT.test(x))) return { art: 'unklar' };
  const nurJa = w.every((x) => STARK.test(x) || SCHWACH.test(x) || JA_BEIWERK.has(x));
  if (nurJa) return { art: 'ja', schwach: !s0 };
  return s0 ? { art: 'ja', rest: true } : { art: null };                            // „ok wann habt ihr offen“, „bitte ruf mich an“
}

function deute(text) { try { return einordnen(text).art; } catch (e) { return null; } }
function einwilligung(text) {
  try {
    const r = einordnen(text);
    return r.art === 'ja' && (r.schwach || r.rest) ? 'unklar' : r.art;
  } catch (e) { return null; }
}

module.exports = { deute, einwilligung, norm };
