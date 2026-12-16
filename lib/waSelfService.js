'use strict';

/**
 * WhatsApp-Lena: Selbst-Service-Links statt Übergabe ans Team (A-0337, Paket 1).
 * -----------------------------------------------------------------------------
 * Will ein an der Nummer erkanntes Mitglied kündigen, die Bankverbindung, Adresse
 * oder Kontaktdaten ändern, eine Ruhezeit beantragen oder seine Vertragsunterlagen
 * sehen, erklärt Lena kurz und schickt einen persönlichen Link in den Mitglieder-
 * bereich (lib/actionlink). Dort erledigt das Mitglied es selbst; der Mitglieder-
 * bereich schreibt über die Magicline-Self-Service-API (cancel.js, pause.js,
 * payment-*.js, update.js) – Lena selbst ändert nichts.
 *
 * Sicherheit: Der Link allein reicht nicht – das Portal fragt einmal das
 * Geburtsdatum ab (5 Versuche), der Link ist einmal einlösbar und läuft ab. Die
 * WhatsApp-Nummer ist damit nur der Zustellweg, nicht der Nachweis.
 *
 * Bewusst deterministisch (kein Modell): Erkennung per Muster, feste Texte. Heikles
 * (Beschwerde, Geld zurück, Mahnung, Widerruf, Notfall, „Mensch sprechen") geht
 * weiter ans Team (HARD hat Vorrang).
 */

// Themen, die IMMER ein Mensch übernimmt – auch wenn zusätzlich „kündigen" o. Ä. drinsteht.
const HARD = [
  /widerrufen/i, /\bich\s+widerrufe\b/i, /\bwiderruf\b/i,
  /beschwer/i, /unzufrieden/i, /anwalt/i, /\bklage\b/i, /verklag/i, /betrug/i, /abzock/i,
  /r[uü]ck(erstatt|zahl)/i, /geld\s*zur[uü]ck/i, /mahnung/i, /inkasso/i, /r[uü]cklastschrift/i,
  /(doppelt|zu\s*viel|falsch)\s*(abgebucht|abgezogen)/i,
  /todesfall/i, /verstorben/i, /\bunfall/i, /notfall/i, /suizid/i, /selbstmord/i,
  /(mitarbeiter|mensch(en)?|kollege|jemand(en)?)\s*(sprechen|reden|erreichen)/i,
  /(ruf|ruft|rufen)\s+mich\b/i, /r[uü]ckruf/i, /zur[uü]ckrufen/i, /pers[oö]nlich\s*sprechen/i,
];

// Reihenfolge = Vorrang. Eines der Muster muss passen.
const TOPICS = [
  { action: 'cancel',
    re: [/\bk[uü]ndigen\b/i, /\bk[uü]ndige\b/i, /hiermit\s+k[uü]ndig/i, /k[uü]ndigungs-?link/i,
      /vertrag\s+(beenden|aufl[oö]sen)/i, /mitgliedschaft\s+(beenden|aufl[oö]sen)/i, /\baustreten\b/i] },
  { action: 'payment',
    re: [/\biban\b/i, /bankverbindung/i, /bankdaten/i, /kontonummer/i, /\bsepa\b/i, /zahlungsdaten/i,
      /neue[sn]?\s+(bank)?konto/i, /(konto|bank)\s*(ge)?(ä|ae)nder/i, /(konto|bank)\s*wechsel/i, /lastschrift\s+(ä|ae)nder/i] },
  { action: 'pause',
    re: [/ruhezeit/i, /\bpausier/i, /stilll?eg/i, /(vertrag|mitgliedschaft|beitrag)\w*\s+(\S+\s+){0,3}(pause|aussetzen|ruhen)/i,
      /(pause|ruhen\s+lassen)\s+(\S+\s+){0,3}(vertrag|mitgliedschaft|beitrag)/i] },
  { action: 'address',
    re: [/(adresse|anschrift)\s+(\S+\s+){0,3}(ge)?(ä|ae)nder/i, /(ä|ae)nder\w*\s+(\S+\s+){0,3}(adresse|anschrift)/i,
      /neue\s+(adresse|anschrift)/i, /\bumgezogen\b/i,
      /(e-?mail|telefonnummer|handynummer)\s+(\S+\s+){0,3}(ge)?(ä|ae)nder/i,
      /(ä|ae)nder\w*\s+(\S+\s+){0,3}(e-?mail|telefonnummer|handynummer)/i, /neue\s+(e-?mail|telefonnummer|handynummer)/i] },
  { action: 'documents',
    re: [/(vertrag|vertragsunterlagen|unterlagen|dokumente?)\s+(\S+\s+){0,4}(kopie|pdf|zuschicken|schicken|herunterladen|download|ansehen)/i,
      /(kopie|pdf)\s+(\S+\s+){0,3}(vertrag|unterlagen)/i] },
];

function hardEscalation(text) {
  const t = String(text || '');
  return !!t && HARD.some((re) => re.test(t));
}

// Erkennt das Selbst-Service-Anliegen; null, wenn keins (oder ein heikles Thema dabei ist).
function detect(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 1500) return null;
  if (hardEscalation(t)) return null;
  for (const tp of TOPICS) { if (tp.re.some((re) => re.test(t))) return tp.action; }
  return null;
}

const INTRO = {
  cancel: 'Schade, dass du gehen möchtest! Kündigen kannst du ganz einfach selbst im Mitgliederbereich – dort siehst du dein genaues Enddatum und bekommst die Bestätigung schriftlich.',
  payment: 'Deine Bankverbindung änderst du am sichersten selbst im Mitgliederbereich – sie wird direkt in deinem Mitgliedskonto gespeichert. Bitte schick mir hier im Chat keine IBAN.',
  pause: 'Eine Ruhezeit beantragst du selbst im Mitgliederbereich – dort siehst du, ab wann und wie lange es geht und ob ein Nachweis (z. B. Attest) nötig ist.',
  address: 'Adresse, E-Mail und Telefonnummer änderst du selbst im Mitgliederbereich – das wird direkt in deinem Mitgliedskonto gespeichert.',
  documents: 'Deinen Vertrag und deine Unterlagen findest du im Mitgliederbereich – dort kannst du sie ansehen und herunterladen.',
};
const CANCEL_OTHER = 'Lieber anders? Per E-Mail an info@fit-inn-trier.de oder per Post an Fit-Inn Trier, Auf Hirtenberg 8, 54296 Trier geht es auch.';

function contractLine(c) {
  if (!c) return '';
  if (c.cancelled || c.cancellationDate) {
    return 'Für deinen Vertrag ist schon eine Kündigung eingetragen' + (c.cancellationDate ? (' – zum ' + c.cancellationDate) : (c.endDate ? (' – Ende ' + c.endDate) : '')) + '.';
  }
  const bits = [];
  if (c.rateName) bits.push('Dein Tarif: ' + c.rateName + '.');
  if (c.cancellationPeriod) bits.push('Kündigungsfrist: ' + c.cancellationPeriod + '.');
  if (c.nextCancellationDate) bits.push('Nächstmöglich kündbar zum ' + c.nextCancellationDate + '.');
  return bits.join(' ');
}

/**
 * Baut die Antwort samt Link. o: { memberId, action, createdBy? }
 * -> { ok:true, text, action, url }  |  { ok:false, error }  (Aufrufer übergibt dann ans Team)
 * Grenze: höchstens LINKS_PER_DAY Links je Mitglied und Tag.
 */
const LINKS_PER_DAY = 4;
async function reply(o) {
  o = o || {};
  const AL = require('./actionlink');
  const M = require('./members');
  const action = String(o.action || '');
  if (!AL.actionMeta(action) || !INTRO[action]) return { ok: false, error: 'bad_action' };
  if (o.memberId == null || o.memberId === '') return { ok: false, error: 'no_member' };
  let allowed = true;
  try { allowed = await M.rateLimit('wa-sslink:' + o.memberId, LINKS_PER_DAY, 86400); } catch (e) { allowed = true; }
  if (!allowed) return { ok: false, error: 'rate_limited' };
  const link = await AL.create({ memberId: o.memberId, action: action, createdBy: String(o.createdBy || 'Lena (WhatsApp)') });
  if (!link || !link.ok || !link.url) return { ok: false, error: (link && link.error) || 'link_failed' };

  let facts = '';
  if (action === 'cancel') {
    try {
      const ML = require('./finn/magicline');
      const r = await ML.contract.get(o.memberId);
      if (r && r.ok) facts = contractLine(r.data);
    } catch (e) {}
  }
  const days = Number(AL.TTL_DAYS) || 0;
  const parts = [INTRO[action]];
  if (facts) parts.push(facts);
  parts.push('Hier dein persönlicher Link: ' + link.url);
  parts.push('Der Link gilt nur für dich, nur einmal' + (days ? (' und ' + days + (days === 1 ? ' Tag' : ' Tage') + ' lang') : '') + '; zur Sicherheit fragt er einmal dein Geburtsdatum ab.');
  if (action === 'cancel') parts.push(CANCEL_OTHER);
  parts.push('Klappt etwas nicht, schreib mir einfach – dann übernimmt jemand aus dem Team.');
  return { ok: true, action: action, url: link.url, text: parts.join('\n\n') };
}

module.exports = { detect, hardEscalation, reply, contractLine, TOPICS, HARD, LINKS_PER_DAY, INTRO };
