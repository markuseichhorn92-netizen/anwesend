'use strict';
// A-0483 (Markus 19.12.2026, Jörg-Verlauf): Nach einer Weiterleitung ans Team bleibt Lena AKTIV – freundlich, kundenorientiert,
// mit klarem „Ich habe das an das Team weitergeleitet“. Stumm wird sie nur bei echter Übernahme (v.takeover.by, Knopf im Posteingang).
//
//   weitergeleitet  = v.escalation offen, v.takeover leer     → Lena antwortet weiter (dieses Modul liefert den Prompt-Block)
//   uebernommen     = v.takeover.by gesetzt                    → Lena schweigt (Webhook, lib/inbox.js, Menü-Kontext)
//   normal          = keine Übergabe
//
// Zwei Sperren sind bewusst NICHT Teil dieser Trennung: journeys/sender.js blocked() „handoff“ (7 Tage) hält nur
// Werbe-/Journey-Nachrichten zurück, nie Antworten auf Kundennachrichten; Über-Lena-Stopp ersetzt einzelne Antworten.

const KEIN_RUECKRUF_VERSPRECHEN = 'Wann genau sich jemand meldet, kann ich nicht versprechen';

function istMensch(a) {
  const s = String(a || '');
  return s !== '' && !/^(Lena|System|Team|FINN|Auto-Pilot)\b/i.test(s) && !/journey|entwurf|über-lena|ueber-lena/i.test(s);
}

/** 'uebernommen' | 'weitergeleitet' | 'normal' */
function status(v) {
  if (!v) return 'normal';
  if (v.takeover && v.takeover.by) return 'uebernommen';
  if (v.escalation && v.escalation.at && v.status !== 'abgeschlossen' && v.teamStatus !== 'abgeschlossen') return 'weitergeleitet';
  return 'normal';
}
function weitergeleitet(v) { return status(v) === 'weitergeleitet'; }
function uebernommen(v) { return status(v) === 'uebernommen'; }
/** Darf Lena auf eine Kundennachricht antworten? (nur Übernahme macht sie stumm) */
function lenaDarfAntworten(v) { return status(v) !== 'uebernommen'; }

function vor(at, now) {
  if (!at) return 'vorhin';
  const min = Math.max(0, Math.round(((now || Date.now()) - Number(at)) / 60000));
  if (min < 2) return 'gerade eben';
  if (min < 90) return 'vor ' + min + ' Min.';
  if (min < 36 * 60) return 'vor ' + Math.round(min / 60) + ' Std.';
  return 'vor ' + Math.round(min / 1440) + ' Tagen';
}

/** Letzte Nachricht eines Menschen aus dem Team (nur Text, gekürzt) – damit Lena ihr nicht widerspricht. */
function letzterTeamText(v) {
  const l = ((v && v.messages) || []).filter((m) => m && m.from === 'team' && m.text && istMensch(m.author) && !m.auto && !m.trigger).slice(-1)[0];
  return l ? { text: String(l.text).replace(/\s+/g, ' ').slice(0, 240), at: l.at, von: String(l.author || 'Team').slice(0, 40) } : null;
}

/**
 * Prompt-Block für alle Antwortwege (waAgent, Concierge, Lead-Chat, Coach) – nur bei „weitergeleitet“, sonst ''.
 * Wird an den GESPRÄCHSZUSTAND (convContext) angehängt.
 */
function kontext(v, opts) {
  if (!weitergeleitet(v)) return '';
  const now = (opts && opts.now) || Date.now();
  const e = v.escalation || {};
  const grund = e.notiz ? String(e.notiz).replace(/[\r\n]+/g, ' ').slice(0, 120) : null;
  const t = letzterTeamText(v);
  const zeilen = [
    'ÜBERGABE-STATUS (vom System geführt): Dieses Gespräch wurde ' + vor(e.at, now) + ' ans Team weitergeleitet' + (grund ? (' (Grund: ' + grund + ')') : '') + '. Das Team hat den Chat noch NICHT übernommen – DU BLEIBST FÜR DIE PERSON DA.',
    '• Freundlich, warm, kundenorientiert. Sag beim ersten Mal nach der Weiterleitung klar: „Ich habe das an das Team weitergeleitet.“ – danach nicht in jeder Nachricht wiederholen.',
    '• Rückmeldezeit: nur „das Team meldet sich hier im Chat bei dir, sobald jemand draufgeschaut hat (zu den Öffnungszeiten)“. ' + KEIN_RUECKRUF_VERSPRECHEN + ' – keine Uhrzeit, kein „in Kürze“, kein „heute noch“.',
    '• Beantworte weitere Fragen selbst wie sonst (Werkzeuge, Wissen, Öffnungszeiten, Termine, Pläne). Schreib NIE „ich leite weiter“ als Ersatz für eine Antwort, die du geben kannst. Biete passende nächste Schritte oder das ☰ Menü an.',
    '• Sammle neue Infos für das Team: fragt die Person etwas Neues zur Sache oder ergänzt sie etwas, bestätige kurz, dass du es ans Team mitgibst – ohne neue Übergabe-Meldung.',
    '• KEINE Zusagen zu Erstattung, Kulanz, Beitragsnachlass, Vertragsänderung, Rechtlichem oder Ausnahmen – sag freundlich, dass das Team darüber entscheidet. Ruf handoff_to_team wegen derselben Sache NICHT noch einmal auf.',
  ];
  if (t) zeilen.push('• Das Team hat der Person zuletzt geschrieben (' + vor(t.at, now) + ', ' + t.von + '): „' + t.text + '“ – widersprich dem nicht, entscheide nichts, was das Team offen ließ, und beantworte nur, was das Team nicht ohnehin beantwortet hat.');
  return zeilen.join('\n');
}

/**
 * Fester Übergabetext (statt kaltem „Ich leite dich jetzt weiter – die melden sich in Kürze“).
 * o: { schon: true wenn bereits weitergeleitet, ref? }
 */
function text(o) {
  o = o || {};
  const ref = o.ref ? (' Es liegt unter ' + o.ref + ' in deinem Postfach.') : '';
  if (o.schon) {
    return 'Das habe ich bereits ans Team weitergegeben und deine Angaben dazugelegt 🙌 Das Team meldet sich hier bei dir, sobald jemand draufgeschaut hat – ich bin in der Zwischenzeit weiter für dich da.';
  }
  return 'Ich habe das an das Team weitergeleitet 🙌' + ref + ' Das Team meldet sich hier im Chat bei dir, sobald jemand draufgeschaut hat (zu den Öffnungszeiten) – wann genau, kann ich dir nicht versprechen. Ich bin in der Zwischenzeit weiter für dich da: Wenn du Fragen hast oder noch etwas ergänzen möchtest, schreib mir einfach.';
}

/** Hinweis an das Modell im Werkzeug-Ergebnis von handoff_to_team (damit der Folgetext nicht kalt oder unbelegt wird). */
function werkzeugHinweis() {
  return 'Sag der Person freundlich in eigenen Worten: „Ich habe das an das Team weitergeleitet.“ Das Team meldet sich hier im Chat, sobald jemand draufgeschaut hat (zu den Öffnungszeiten) – '
    + KEIN_RUECKRUF_VERSPRECHEN + ', also KEIN „in Kürze“, keine Uhrzeit. Sag ausdrücklich, dass du weiter für Fragen da bist, und biete eine konkrete Hilfe an. Keine Zusagen zu Erstattung, Kulanz oder Recht.';
}

/** Kälte/unbelegte Versprechen in einem Antworttext nach einer Übergabe? (für Tests und Lernlauf) */
const KALT = /\bin k(ü|ue)rze\b|melden? sich (gleich|sofort|heute|morgen|in \d)|ich bin (dafür )?nicht zust(ä|ae)ndig|nicht meine aufgabe|nichts (mehr )?(für dich )?tun|schreib (dem|ans) team|ruf (doch )?(einfach )?(im studio )?an\b/i;
const ZUSAGE = /(erstatt|r(ü|ue)ckzahl|gutschrift|kulanz|beitragsnachlass|wir erlassen|ich erlasse|du hast anspruch)/i;
function bewerte(antwort) {
  const t = String(antwort || '');
  return { kalt: KALT.test(t), zusage: ZUSAGE.test(t), leer: !t.trim() };
}

module.exports = { status, weitergeleitet, uebernommen, lenaDarfAntworten, kontext, text, werkzeugHinweis, letzterTeamText, bewerte, KALT, ZUSAGE, KEIN_RUECKRUF_VERSPRECHEN };
