'use strict';

/**
 * Keine leeren und keine erfundenen Wege in WhatsApp-Antworten (A-0473).
 * -----------------------------------------------------------------------------
 * Markus 18.12. 22:35: „Dein Profil … siehst du in der Fit-Inn-App unter *Einstellungen* → *Mein Profil* oder direkt hier:“
 * – ohne Link, und den Menüweg gibt es so nicht belegt. Ursachen:
 *  1. Der Concierge setzt den Marker [[screen:data]] („Meine Daten“ im Mitgliederbereich). In der App wird er ein Knopf,
 *     auf WhatsApp fiel er weg (lib/finn/channels.waOut kennt keinen Knopf) → „direkt hier:“ stand ohne Link da.
 *  2. Das Modell erfand einen Menüweg („Einstellungen → Mein Profil“) und behauptete, der Lena-Fragebogen liege in der App.
 *     Belegt ist: Fragebogen = hier im Chat („Profil zeigen“, „Fragebogen“, lib/waKennenlernen); persönliche Daten = Mitgliederbereich
 *     „Meine Daten“ (persönlicher Link, lib/actionlink); Menüwege nur, wenn sie wörtlich im Studio-Wissen stehen.
 *
 * sichern(text, { memberId, link }) → { text, geaendert:[…], url }
 *  - unbelegte Menüwege (Sätze mit „→“, deren Stationen nirgends im Studio-Wissen stehen) → belegter Satz bzw. weg
 *  - „Fragebogen … in der App/dort ändern“ → belegter Satz (Chat-Befehle)
 *  - [[screen:ID]] bzw. ein nötiger Daten-Link → echter Link (persönlich für data/contract/checkins/referral, sonst Mitgliederbereich)
 *  - „… direkt hier:“/„Hier der Link:“ ohne folgenden Link → Link einsetzen, sonst die leere Ankündigung streichen
 * Schalter WA_VERWEISE=0 schaltet alles ab.
 */

function on() { return process.env.WA_VERWEISE !== '0'; }

const SCREEN_LABEL = {
  contract: 'Vertragsverwaltung', data: 'Meine Daten', account: 'Beitragskonto', appt: 'Termine', checkins: 'Check-in-Verlauf',
  card: 'Mitgliedskarte', referral: 'Freunde werben', postfach: 'Postfach', help: 'Hilfe & Kontakt', settings: 'Einstellungen', home: 'Übersicht',
  inbody: 'InBody-Analyse', figur: 'Figur-Check', fort: 'Fortschritt', ern: 'Ernährung',
};
// Bereiche mit persönlichem Link (fragt das Geburtsdatum ab, lib/actionlink); alle anderen → Einstieg Mitgliederbereich
const SCREEN_AKTION = { data: 'address', contract: 'contract', checkins: 'attendance', referral: 'referral' };

const DATEN_SATZ = 'Deine persönlichen Daten (Name, Kontakt, Adresse) siehst und änderst du im Mitgliederbereich unter „Meine Daten“.';
const FRAGEBOGEN_SATZ = 'Deine Angaben aus dem Fragebogen (Ziele, Vorlieben, Lebensstil) siehst und änderst du direkt hier im Chat: schreib „Profil zeigen“ oder „Fragebogen“.';

function norm(s) {
  return String(s || '').toLowerCase().replace(/[*_„“"'‚‘»«]/g, ' ').replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9→ ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Belegte Texte: Studio-Wissen (lib/data/lena-wissen.json + KV über lenaWissen), Über-Lena-Fakten, Hilfe-Artikel.
let korpusCache = null;
function korpus() {
  if (korpusCache) return korpusCache;
  const teile = [];
  try { teile.push(JSON.stringify(require('./data/lena-wissen.json'))); } catch (e) {}
  try { teile.push(require('./lenaWissen').zeilenSync().join('\n')); } catch (e) {}
  try { teile.push(require('./ueberLena').FAKTEN.join('\n')); } catch (e) {}
  try { const H = require('./help'); teile.push(JSON.stringify(Array.isArray(H) ? H : [])); } catch (e) {}
  korpusCache = norm(teile.join('\n'));
  return korpusCache;
}
function _setKorpus(t) { korpusCache = t == null ? null : norm(t); }

// Stationen eines Menüwegs: „unter *Einstellungen* → *Mein Profil*“ → ['einstellungen', 'mein profil']
function stationen(satz) {
  const s = String(satz || '');
  if (s.indexOf('→') < 0) return [];
  const out = [];
  s.split('→').forEach(function (teil, i) {
    let lab = null;
    const mark = i === 0 ? teil.match(/[*„"]([^*„“"\n]{1,40})[*“"]\s*$/) : teil.match(/^\s*[*„"]([^*„“"\n]{1,40})[*“"]/);
    if (mark) lab = mark[1];
    else {
      const w = norm(teil).split(' ').filter(Boolean);
      lab = i === 0 ? w.slice(-1).join(' ') : w.slice(0, 1).join(' ');
    }
    lab = norm(lab);
    if (lab) out.push(lab);
  });
  return out;
}
function wegBelegt(satz) {
  const st = stationen(satz);
  if (!st.length) return true;
  // belegt = genau diese Folge von Stationen steht so im Studio-Wissen (einzelne Wörter wie „Einstellungen“ reichen nicht)
  return korpus().indexOf(st.join(' → ')) >= 0;
}

// Satz über den Fragebogen bzw. seine Inhalte, der einen Ort außerhalb des Chats nennt (App, Einstellungen, „dort“ …) und ansehen/ändern verspricht
const FB_THEMA = /fragebogen|\b(ziele?n?|trainingsvorlieben|vorlieben|lebensstil)\b/i;
const FB_ORT = /\b(app|dort|mitgliederbereich|einstellungen)\b/i;
const FB_VERB = /aktualisier|änder|aender|bearbeit|anpass|find|sieh|gespeichert/i;
function fragebogenOrt(satz) { return /fragebogen/i.test(satz) ? (FB_ORT.test(satz) && FB_VERB.test(satz)) : (FB_THEMA.test(satz) && /\b(dort|app|einstellungen)\b/i.test(satz) && /änder|aender|aktualisier|bearbeit|anpass/i.test(satz)); }
const DATEN_RE = /profil|pers[öo]nliche[nr]? daten|\bdaten\b|adresse|kontakt|\bname\b|telefon|e-?mail|bank/i;

function saetze(zeile) { return String(zeile).split(/(?<=[.!?])\s+/); }

/** Menüwege und Fragebogen-Orte prüfen. → { text, geaendert:[], brauchtDaten:bool } */
function wegePruefen(text) {
  const geaendert = [];
  let brauchtDaten = false;
  const gesehen = {};
  const zeilen = String(text || '').split('\n').map(function (zeile) {
    if (!zeile.trim()) return zeile;
    const neu = [];
    let vorherErsetzt = false;
    saetze(zeile).forEach(function (satz) {
      let ersatz = null;
      // „Dort kannst du …“ direkt nach einem ersetzten Satz zeigt auf den erfundenen Ort → mit weg
      if (vorherErsetzt && /^\s*(dort|da|darin|darunter)\b/i.test(satz)) { geaendert.push('folgesatz_weg'); return; }
      vorherErsetzt = false;
      if (fragebogenOrt(satz) && !/profil zeigen|hier im chat/i.test(satz)) { ersatz = FRAGEBOGEN_SATZ; geaendert.push('fragebogen_ort'); }
      else if (satz.indexOf('→') >= 0 && !wegBelegt(satz)) {
        if (DATEN_RE.test(satz)) { ersatz = DATEN_SATZ; brauchtDaten = true; geaendert.push('menueweg_daten'); }
        else { geaendert.push('menueweg_weg'); vorherErsetzt = true; return; }
      }
      if (ersatz) { if (!gesehen[ersatz]) neu.push(ersatz); gesehen[ersatz] = true; vorherErsetzt = true; return; }
      neu.push(satz);
    });
    return neu.join(' ');
  });
  return { text: zeilen.join('\n').replace(/\n{3,}/g, '\n\n').trim(), geaendert: geaendert, brauchtDaten: brauchtDaten };
}

// „… oder direkt hier:“ / „Hier der Link:“ / „über diesen Link:“ am Zeilenende, ohne dass ein Link folgt
const LEER_ANKUENDIGUNG = /(?:\s*,?\s*(?:oder|und|bzw\.?)\s+)?(?:(?:ganz\s+)?direkt\s+)?(?:hier(?:\s+(?:ist\s+)?(?:der|dein|ein)\s+(?:pers[öo]nliche[rn]?\s+)?link)?|(?:über|unter|mit)\s+(?:diesem|dem|deinem)\s+link|hier\s+entlang|folgende[nm]?\s+link)\s*:\s*$/i;
function leereAnkuendigungen(text) {
  const zeilen = String(text || '').split('\n');
  const stellen = [];
  for (let i = 0; i < zeilen.length; i++) {
    if (!LEER_ANKUENDIGUNG.test(zeilen[i])) continue;
    let j = i + 1; while (j < zeilen.length && !zeilen[j].trim()) j++;
    if (j < zeilen.length && /^\s*(?:👉\s*)?https?:\/\//i.test(zeilen[j])) continue;   // Link folgt → in Ordnung
    stellen.push(i);
  }
  return stellen;
}

async function linkFuer(screen, memberId) {
  const AL = require('./actionlink');
  const aktion = SCREEN_AKTION[screen];
  if (aktion && memberId != null && AL.actionMeta(aktion)) {
    let erlaubt = true;
    try { erlaubt = await require('./members').rateLimit('wa-sslink:' + memberId, require('./waSelfService').LINKS_PER_DAY, 86400); } catch (e) { erlaubt = true; }
    if (erlaubt) {
      try {
        const l = await AL.create({ memberId: memberId, action: aktion, createdBy: 'Lena (WhatsApp, A-0473)' });
        if (l && l.ok && l.url) return { url: l.url, persoenlich: true };
      } catch (e) {}
    }
  }
  const base = (process.env.PUBLIC_BASE_URL || 'https://mitglieder.fit-inn-trier.de').replace(/\/+$/, '');
  return { url: base + '/', persoenlich: false };
}

/**
 * o: { memberId, link?: { screen } (vom Concierge-Marker), ohneLink?: true (nur prüfen, keinen Link erzeugen) }
 */
async function sichern(text, o) {
  o = o || {};
  const t0 = String(text == null ? '' : text);
  if (!on() || !t0.trim()) return { text: t0, geaendert: [], url: null };
  const w = wegePruefen(t0);
  let t = w.text;
  const geaendert = w.geaendert.slice();
  let screen = o.link && o.link.screen && SCREEN_LABEL[o.link.screen] ? String(o.link.screen) : null;
  if (!screen && w.brauchtDaten) screen = 'data';
  const leer = leereAnkuendigungen(t);
  let url = null;
  if (screen && !o.ohneLink) {
    const l = await linkFuer(screen, o.memberId);
    url = l.url;
    const zeilen = t.split('\n');
    if (leer.length) {
      // Link direkt unter die erste Ankündigung, weitere leere Ankündigungen streichen
      leer.slice(1).forEach(function (i) { zeilen[i] = zeilen[i].replace(LEER_ANKUENDIGUNG, '').replace(/\s+$/, '') + '.'; });
      zeilen.splice(leer[0] + 1, 0, url);
      geaendert.push('link_eingesetzt');
      t = zeilen.join('\n');
    } else {
      t = t.replace(/\s+$/, '') + '\n\n👉 ' + SCREEN_LABEL[screen] + (l.persoenlich ? ' (dein persönlicher Link)' : ' im Mitgliederbereich') + ': ' + url;
      geaendert.push('link_angehaengt');
    }
    if (l.persoenlich) t += '\nDer Link gilt nur für dich und nur einmal; zur Sicherheit fragt er einmal dein Geburtsdatum ab.';
  } else if (leer.length) {
    const zeilen = t.split('\n');
    leer.forEach(function (i) {
      const z = zeilen[i].replace(LEER_ANKUENDIGUNG, '').replace(/\s+$/, '');
      zeilen[i] = z && !/[.!?:]$/.test(z) ? z + '.' : z;
    });
    t = zeilen.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    geaendert.push('leere_ankuendigung_entfernt');
  }
  if (geaendert.length) {
    try { console.log('[wa-verweise] ' + JSON.stringify({ g: geaendert, screen: screen || null })); } catch (e) {}
    try { await require('./opsStat').bump('wa_verweise_' + geaendert[0]); } catch (e) {}
  }
  return { text: t, geaendert: geaendert, url: url };
}

const REGEL = 'WEGE UND LINKS (A-0473): Beschreibe Menüwege in Apps (z. B. „Einstellungen → Profil“) NUR, wenn sie wörtlich im Studio-Wissen stehen – sonst keinen Weg erfinden. '
  + 'Persönliche Daten (Name, Kontakt, Adresse, Bank) liegen im Mitgliederbereich unter „Meine Daten“ – setz dafür den Marker [[screen:data]] bzw. nutze self_service_link; das System hängt den echten Link an. '
  + 'Den Lena-Fragebogen (Ziele, Vorlieben, Lebensstil) gibt es NUR hier im Chat: ansehen mit „Profil zeigen“, neu ausfüllen mit „Fragebogen“ – nie in einer App. '
  + 'Kündige nie einen Link an („direkt hier:“), den du nicht selbst aus einem Werkzeug hast.';

module.exports = { on, sichern, wegePruefen, leereAnkuendigungen, stationen, wegBelegt, linkFuer, REGEL, DATEN_SATZ, FRAGEBOGEN_SATZ, SCREEN_LABEL, SCREEN_AKTION, _setKorpus };
