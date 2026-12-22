'use strict';
/**
 * A-0578 Empfehlung am Ende der Ergebnisseite: passend zu Mitglied, Interessent oder unklar.
 *
 * Der Status wird beim ÖFFNEN der Seite geholt (api/pt-ergebnis.js), nicht beim Versand: Der Link gilt 7 Tage,
 * und in dieser Zeit kann aus einem Interessenten ein Mitglied werden. An den Browser gehen nur die Texte einer Fassung.
 *
 *   mitglied    Magicline-Status MEMBER und laufender Vertrag
 *   interessent Magicline-Status PROSPECT
 *   unklar      alles andere: Ehemalige, kein lesbarer Vertrag, Fehler, zu langsam → neutrale Empfehlung
 *
 * Der Vertrag allein reicht nicht: getContract meldet auch bei Ehemaligen oft active. waIdentity.isActive passt hier nicht,
 * weil es einen Magicline-Fehler 6 Stunden lang als „kein Vertrag“ speichert und damit die WhatsApp-Erkennung stört.
 */

const FRIST_MS = 3000;   // für beide Abfragen zusammen, danach neutral: Die Werte sollen nicht auf Magicline warten
const WA = 'https://wa.me/17756184723?text=';
const { LINKS } = require('./lenaMenue');

function log(grund) { try { console.log('[pt-empfehlung] ' + JSON.stringify({ ev: 'unklar', grund: grund })); } catch (e) {} }

async function ermitteln(nr, M) {
  const kunde = await M.getMember(nr);
  if (!kunde) return { status: 'unklar', grund: 'kunde_nicht_lesbar' };
  const s = String(kunde.status || kunde.customerStatus || '').toUpperCase();
  if (s === 'PROSPECT') return { status: 'interessent' };
  if (s !== 'MEMBER') return { status: 'unklar', grund: 'anderer_status' };
  const vertrag = await M.getContract(nr);
  return vertrag && vertrag.active === true ? { status: 'mitglied' } : { status: 'unklar', grund: 'ohne_laufenden_vertrag' };
}

/** Magicline-Kundennummer → 'mitglied' | 'interessent' | 'unklar'. Wirft nie. Im Protokoll steht nur der Grund, nie die Person. */
async function statusFuer(nr, deps) {
  if (!/^\d{1,15}$/.test(String(nr == null ? '' : nr))) { log('ohne_nummer'); return 'unklar'; }
  let uhr = null;
  const frist = new Promise((r) => { uhr = setTimeout(() => r({ status: 'unklar', grund: 'zu_langsam' }), (deps && deps.fristMs) || FRIST_MS); });
  const abfrage = (async () => ermitteln(String(nr), (deps && deps.members) || require('./members')))().catch(() => ({ status: 'unklar', grund: 'abfrage_fehler' }));
  const r = await Promise.race([abfrage, frist]);
  clearTimeout(uhr);
  if (r.status === 'unklar') log(r.grund);
  return r.status;
}

// Vorbelegte Sätze: dieselben, die Lenas Menü auslöst (lib/lenaMenue.js WEITER). Nie Werte oder Namen anhängen.
const wa = (satz) => WA + encodeURIComponent(satz);
const TEXTE = {
  mitglied: {
    titel: 'So kommst du zu deinem Trainingsplan',
    einleitung: 'Deine Werte sind eine gute Grundlage dafür. Such dir aus, wie du ihn machen möchtest.',
    punkte: [
      { titel: 'Termin für deinen Trainingsplan', text: 'Ein Trainer geht deine Werte mit dir durch und stellt den Plan mit dir im Studio zusammen.', knopf: 'Termin mit Lena finden', url: wa('Ich möchte einen Termin buchen') },
      { titel: 'Trainingsplan mit Lena', text: 'Lena fragt dich auf WhatsApp nach deinem Ziel und stellt dir einen Plan zusammen.', knopf: 'Plan mit Lena starten', url: wa('Ich möchte einen neuen Trainingsplan von Lena') },
    ],
  },
  interessent: {
    titel: 'Wie geht es weiter?',
    einleitung: 'Lass die Werte in Ruhe wirken. Du entscheidest, ob und wann du weitermachst.',
    punkte: [
      { titel: 'Ergebnisse besprechen', text: 'Du hast Fragen zu deinen Werten oder zum Probetraining? Ein Trainer geht sie mit dir durch.', knopf: 'Nachricht ans Team', url: wa('Ich möchte mit dem Team sprechen') },
      { titel: 'Bei uns weitertrainieren', text: 'Wenn es dir gefallen hat, findest du hier alle Tarife zum Vergleichen.', knopf: 'Tarife ansehen', url: LINKS.preise },
    ],
  },
  unklar: {
    titel: 'Wie geht es weiter?',
    einleitung: 'Du entscheidest, was zu dir passt.',
    punkte: [
      { titel: 'Werte besprechen', text: 'Ein Trainer geht deine Ergebnisse mit dir durch und sagt dir, was sie für dein Ziel bedeuten. Sprich uns im Studio an oder schreib uns.', knopf: 'Nachricht ans Team', url: wa('Ich möchte mit dem Team sprechen') },
    ],
  },
};

module.exports = { statusFuer, TEXTE, FRIST_MS };
