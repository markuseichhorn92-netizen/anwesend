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
      // A-0464 (17.12. 14:31, Sprachnachricht „Schickt mir mal bitte den Link zu, zur Kündigung“ → Lena fragte „Bist du dir sicher?“ statt zu liefern)
      /\b(link|formular|unterlagen|weg)\b[^.!?]{0,40}\bk[uü]ndigung\b/i, /\bk[uü]ndigung\b[^.!?]{0,40}\b(link|formular|einreichen|durchf[uü]hren|machen|erledigen)\b/i,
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
  // ── Paket 2 ──
  { action: 'attendance',
    re: [/teilnahme-?best[äa]tigung/i, /anwesenheits-?(best[äa]tigung|nachweis)/i, /trainings-?nachweis/i,
      /(bescheinigung|best[äa]tigung|nachweis)\s+(\S+\s+){0,4}\b(krankenkasse|bonus-?programm|bonus-?heft|aok|tk|barmer|dak|ikk|hkk)\b/i,
      /\b(krankenkasse|bonus-?programm|bonus-?heft|aok|barmer|dak|ikk|hkk)\b\s+(\S+\s+){0,5}(bescheinigung|best[äa]tigung|nachweis|stempel|formular)/i] },
  { action: 'membership',
    re: [/mitglieds-?bescheinigung/i, /mitgliedschafts-?(bescheinigung|nachweis|best[äa]tigung)/i,
      /(bescheinigung|best[äa]tigung|nachweis),?\s+(\S+\s+){0,3}mitglied\b/i] },
  { action: 'referral',
    re: [/freunde?\s+werben/i, /freund(in|e|innen)?\s+(\S+\s+){0,3}(werben|empfehlen)/i, /(werbe|empfehlungs|einladungs|freundes)-?(code|link|pr[äa]mie|bonus)/i,
      /weiter-?empfehl/i, /\bwerber(in)?\b/i] },
  { action: 'shop',
    re: [/shop-?bestellung/i, /bestellung\s+(\S+\s+){0,4}(status|verschickt|versendet|angekommen|unterwegs|noch\s+nicht\s+da)/i,
      /\bwo\s+(bleibt|ist)\s+(mein|meine)\s+(paket|bestellung|lieferung|sendung)/i, /sendungs-?(verfolgung|nummer)/i, /tracking-?(nummer|link|code|id)/i,
      /(paket|lieferung|sendung)\s+(\S+\s+){0,3}(shop|bestellt)\b/i, /(paket|lieferung|bestellung)\s+(\S+\s+){0,3}(noch\s+nicht|nie)\s+(da|angekommen|gekommen)/i, /\bbestellt\b.{0,40}\b(shop|protein|whey|kreatin|supplement)/i,
      /\b(shop|protein|whey|kreatin|supplement)\w*\b.{0,40}\bbestellt\b/i] },
];

// Aktion im Chat -> Ziel im Mitgliederbereich (lib/actionlink). Ohne Eintrag: gleicher Name.
// 'shop' hat keinen Link – die Bestellungen liegen bei Shopify (lib/shopOrders).
const LINK_ACTION = { membership: 'contract' };
function linkAction(a) { return LINK_ACTION[a] || a; }

function hardEscalation(text) {
  const t = String(text || '');
  return !!t && HARD.some((re) => re.test(t));
}

// Erkennt das Selbst-Service-Anliegen; null, wenn keins (oder ein heikles Thema dabei ist).
function detect(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 1500) return null;
  if (hardEscalation(t)) return null;
  for (const tp of TOPICS) {
    if (!tp.re.some((re) => re.test(t))) continue;
    if (tp.action === 'cancel' && tarifwechselFrage(t)) return null;   // A-0687: „kündigen und neu abschließen, um günstiger zu werden?“ ist keine Kündigung
    return tp.action;
  }
  return null;
}
// A-0687 (Markus 24.12.2026, Tarifwechsel-Regel): Frage nach einem anderen/günstigeren Tarif, in der „kündigen“ nur als möglicher Weg vorkommt.
// Bewusst eng: ein ausdrücklicher Kündigungswunsch (Link, Formular, „hiermit“) bleibt eine Kündigung.
const TARIFWECHSEL = [
  /\b(tarif|laufzeit)\w*\s+(\S+\s+){0,3}(wechsel\w*|(ä|ae)nder\w*)/i, /\bwechsel\w*\s+(\S+\s+){0,3}(tarif|laufzeit)/i,
  /\bneu\s+abschlie(ß|ss)\w*/i, /\bneue[nm]?\s+vertrag\b/i,
  /\bg(ü|ue)nstiger\w*\s+(tarif|vertrag)/i, /\b(tarif|vertrag)\w*\s+(\S+\s+){0,3}g(ü|ue)nstiger/i, /\b(anderen|l(ä|ae)ngeren|k(ü|ue)rzeren)\s+(tarif|laufzeit)/i,
];
const KUENDIGUNG_AUSDRUECKLICH = [/hiermit/i, /k[uü]ndigungs-?link/i, /\b(link|formular)\b/i];
function tarifwechselFrage(t) {
  return TARIFWECHSEL.some((re) => re.test(t)) && !KUENDIGUNG_AUSDRUECKLICH.some((re) => re.test(t));
}

// A-0468 (Markus 18.12. 22:05 „Brauche einen neuen Link“ → Lena gab es ans Team, statt selbst einen neuen zu erzeugen):
// Folgebitte nach einem schon geschickten Selbstbedienungs-Link → für dasselbe Thema einen NEUEN Link erzeugen.
const FOLGE_LINK = [
  /\b(neue[nrs]?|andere[nrs]?|frische[nrs]?|zweite[nrs]?)\s+link\b/i,
  /\blink\b[^.!?]{0,30}\b(nochmal|noch\s*mal|erneut|neu\s+(schicken|senden|machen|erstellen))\b/i,
  /\b(nochmal|noch\s*mal|erneut)\b[^.!?]{0,30}\blink\b/i,
  /\blink\b[^.!?]{0,40}\b(geht|funktioniert|klappt|l[äa]dt|[öo]ffnet)\s*(\S+\s+){0,2}nicht\b/i,
  /\blink\b[^.!?]{0,30}\b(abgelaufen|ung[üu]ltig|kaputt|verbraucht|schon\s+benutzt)\b/i,
  /^\s*(hast\s+du|gibt\s+es|schick(\s+mir)?|kannst\s+du\s+mir)\s+(mal\s+)?(einen|den|nen|ein)\s+link\b/i,
];
function folgeLink(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 200 || hardEscalation(t)) return false;
  return FOLGE_LINK.some((re) => re.test(t));
}
const LETZTE_KEY = (m) => 'wa:sslast:' + m;
const LETZTE_TTL = 2 * 86400;
async function merkeLetzte(memberId, action) {
  if (memberId == null || !action || action === 'shop') return;
  try { await require('./finn/kv').set(LETZTE_KEY(memberId), String(action), LETZTE_TTL); } catch (e) {}
}
async function letzte(memberId) {
  if (memberId == null) return null;
  try { const a = await require('./finn/kv').get(LETZTE_KEY(memberId)); return a && INTRO[String(a)] ? String(a) : null; } catch (e) { return null; }
}

const INTRO = {
  cancel: 'Schade, dass du gehen möchtest! Kündigen kannst du ganz einfach selbst im Mitgliederbereich – dort siehst du dein genaues Enddatum und bekommst die Bestätigung schriftlich.',
  payment: 'Deine Bankverbindung änderst du am sichersten selbst im Mitgliederbereich – sie wird direkt in deinem Mitgliedskonto gespeichert. Bitte schick mir hier im Chat keine IBAN.',
  pause: 'Eine Ruhezeit beantragst du selbst im Mitgliederbereich – dort siehst du, ab wann und wie lange es geht und ob ein Nachweis (z. B. Attest) nötig ist.',
  address: 'Adresse, E-Mail und Telefonnummer änderst du selbst im Mitgliederbereich – das wird direkt in deinem Mitgliedskonto gespeichert.',
  documents: 'Deinen Vertrag und deine Unterlagen findest du im Mitgliederbereich – dort kannst du sie ansehen und herunterladen.',
  contract: 'Deinen Vertrag mit Zusatzmodulen und Ruhezeiten siehst und verwaltest du selbst im Mitgliederbereich unter „Vertrag".',
  attendance: 'Deine Teilnahmebestätigung (z. B. für die Krankenkasse oder ein Bonusprogramm) schicke ich dir direkt hier im Chat als PDF – schreib mir einfach „Teilnahmebestätigung für 2025" (oder „letztes Jahr", „letzte 6 Monate"). Mit „per Mail" bekommst du sie stattdessen per E-Mail. Braucht deine Kasse ein eigenes Formular, schick es an info@fit-inn-trier.de – das Team füllt es für dich aus.',
  membership: 'Deine Mitgliedschaftsbestätigung (z. B. für Arbeitgeber, Krankenkasse oder Behörden) schicke ich dir direkt hier im Chat als PDF – schreib mir einfach „Mitgliedschaftsbestätigung schicken". Mit „per Mail" kommt sie per E-Mail.',
  referral: 'Freunde werben lohnt sich: Für jede neue Mitgliedschaft mit deinem Code bekommst du wahlweise 4 Wochen beitragsfrei oder 50 Punkte in der Fit-Inn-App – du entscheidest. Dein Freund oder deine Freundin kann kostenlos zum Probetraining kommen. Deinen persönlichen Code und einen Link zum Teilen findest du im Mitgliederbereich unter „Freunde werben".',
};
const THEMA = { cancel: 'für die Kündigung', payment: 'für deine Bankverbindung', pause: 'für die Ruhezeit', address: 'für deine Adresse und Kontaktdaten', documents: 'für deine Unterlagen', contract: 'für deinen Vertrag', attendance: 'für deine Teilnahmebestätigung', membership: 'für deine Mitgliedschaftsbestätigung', referral: 'für „Freunde werben“' };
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
  if (action === 'shop') return shopReply(o);   // o.verified steuert die Detailtiefe
  if (!AL.actionMeta(linkAction(action)) || !INTRO[action]) return { ok: false, error: 'bad_action' };
  if (o.memberId == null || o.memberId === '') return { ok: false, error: 'no_member' };
  let allowed = true;
  try { allowed = await M.rateLimit('wa-sslink:' + o.memberId, LINKS_PER_DAY, 86400); } catch (e) { allowed = true; }
  if (!allowed) return { ok: false, error: 'rate_limited' };
  const link = await AL.create({ memberId: o.memberId, action: linkAction(action), createdBy: String(o.createdBy || 'Lena (WhatsApp)') });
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
  const parts = [o.neu ? ('Klar, hier ist ein neuer Link – ' + (THEMA[action] || 'für den Mitgliederbereich') + '.') : INTRO[action]];
  if (facts) parts.push(facts);
  parts.push('Hier dein persönlicher Link: ' + link.url);
  if (link.mehrfach) parts.push('Der Link gilt nur für dich und ' + (link.tage || 7) + ' Tage lang – du kannst ihn mehrmals öffnen; zur Sicherheit fragt er jedes Mal dein Geburtsdatum ab.');   // A-0480: Ansichts-Link
  else parts.push('Der Link gilt nur für dich, nur einmal' + (days ? (' und ' + days + (days === 1 ? ' Tag' : ' Tage') + ' lang') : '') + '; zur Sicherheit fragt er einmal dein Geburtsdatum ab.');
  if (action === 'cancel') parts.push(CANCEL_OTHER);
  parts.push(o.neu ? 'Klappt auch dieser nicht, schreib mir einfach – dann schicke ich dir noch einen.' : 'Klappt etwas nicht, schreib mir einfach – dann schicke ich dir einen neuen Link oder hole jemanden aus dem Team dazu.');
  await merkeLetzte(o.memberId, action);
  return { ok: true, action: action, url: link.url, text: parts.join('\n\n') };
}

/**
 * Shop-Bestellungen (Paket 2): kein Link, sondern die eigenen Bestellungen samt Versandstatus.
 * Zuordnung NUR über die in Magicline hinterlegte E-Mail des Mitglieds (nie aus dem Chat).
 * Ohne Shopify-Zugang (lib/shopOrders nicht eingerichtet) bzw. ohne E-Mail: fester Hinweis
 * aufs Kundenkonto im Shop. -> { ok:true, text, action:'shop', count? }
 */
const SHOP_PER_DAY = 6;
const SHOP_ACCOUNT = 'https://shop.fit-inn-trier.de/account';
const SHOP_FALLBACK = 'Deine Bestellungen mit Versandstatus findest du in der Bestätigungs-Mail und in deinem Kundenkonto im Shop: ' + SHOP_ACCOUNT + ' – dort meldest du dich mit der E-Mail-Adresse an, mit der du bestellt hast.';
const SHOP_TEAM = 'Stimmt etwas mit einer Lieferung nicht, schreib mir einfach – dann übernimmt jemand aus dem Team.';
async function shopReply(o) {
  o = o || {};
  if (o.memberId == null || o.memberId === '') return { ok: false, error: 'no_member' };
  const SO = require('./shopOrders');
  if (!SO.configured()) return { ok: true, action: 'shop', text: SHOP_FALLBACK + '\n\n' + SHOP_TEAM };
  const M = require('./members');
  let allowed = true;
  try { allowed = await M.rateLimit('wa-shop:' + o.memberId, SHOP_PER_DAY, 86400); } catch (e) { allowed = true; }
  if (!allowed) return { ok: false, error: 'rate_limited' };
  let m = null; try { m = await M.getMember(o.memberId); } catch (e) {}
  const email = m && m.email ? String(m.email) : '';
  if (!email) return { ok: true, action: 'shop', text: 'Zu deinem Mitgliedskonto ist keine E-Mail-Adresse hinterlegt, deshalb kann ich deine Bestellungen nicht zuordnen. ' + SHOP_FALLBACK + '\n\n' + SHOP_TEAM };
  const r = await SO.ordersForEmail(email);
  if (!r || !r.ok) return { ok: true, action: 'shop', text: 'Ich komme gerade nicht an die Bestellungen. ' + SHOP_FALLBACK + '\n\n' + SHOP_TEAM };
  if (!r.orders.length) return { ok: true, action: 'shop', count: 0, text: 'Unter der E-Mail-Adresse aus deinem Mitgliedskonto finde ich in den letzten 6 Monaten keine Shop-Bestellung. Hast du vielleicht mit einer anderen Adresse bestellt? ' + SHOP_FALLBACK + '\n\n' + SHOP_TEAM };
  // Nur an der Nummer erkannt (kein Link-/Geburtsdatum-Nachweis): ohne Inhalt und Sendungsverfolgung –
  // eine neu vergebene Nummer soll nicht Waren und Paketweg des Vorbesitzers sehen.
  const full = o.verified === true;
  const lines = r.orders.map((x) => SO.orderLine(full ? x : Object.assign({}, x, { artikel: [], tracking: null })));
  const hint = full ? '' : '\n\nInhalt und Sendungsverfolgung stehen in der Versandbestätigung per E-Mail und im Kundenkonto: ' + SHOP_ACCOUNT;
  return { ok: true, action: 'shop', count: r.orders.length, text: (r.orders.length === 1 ? 'Deine letzte Shop-Bestellung:' : 'Deine letzten Shop-Bestellungen:') + '\n\n' + lines.join('\n\n') + hint + '\n\n' + SHOP_TEAM };
}

module.exports = { detect, tarifwechselFrage, folgeLink, letzte, merkeLetzte, hardEscalation, reply, contractLine, linkAction, shopReply, TOPICS, HARD, LINKS_PER_DAY, INTRO, SHOP_FALLBACK };
