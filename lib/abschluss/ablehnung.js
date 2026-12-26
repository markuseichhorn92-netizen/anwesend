'use strict';
/**
 * A-0737 · Warum hat Magicline den Abschluss abgelehnt? Status, Fehlercode, Spur-Nummer und Feldnamen aus der festen Liste.
 * A-0739 · Dazu Magiclines Text, aber geschwärzt (hinweis), und Ja/Nein-Merkmale der Angaben. Nie Namen, Mail, Adresse oder Bankdaten.
 */
const FELDER = ['firstname', 'lastname', 'email', 'dateOfBirth', 'street', 'houseNumber', 'zipCode', 'city', 'countryCode', 'telephone_mobile', 'gender',
  'iban', 'accountHolder', 'bankAccount', 'paymentChoice', 'startDate', 'rateBundleTermId', 'textBlockSignatures', 'textBlockId', 'sepaSignature', 'contractSignature', 'signOptionalUsingIp', 'referralCode', 'voucherCode'];
// So nennt Magicline Felder in ganzen Sätzen, z. B. „The name of account holder contains invalid characters“.
const UMSCHREIBUNG = [[/account ?holder/i, 'accountHolder'], [/bank ?account|\bbic\b|sepa/i, 'bankAccount'], [/phone|mobile/i, 'telephone_mobile'], [/e-?mail/i, 'email'], [/date ?of ?birth|birth ?date|\bage\b/i, 'dateOfBirth'], [/start ?date/i, 'startDate'], [/zip|postal/i, 'zipCode'], [/referral/i, 'referralCode']];
const TEL = '0651 603 443 42';

// Wörter, die im Protokoll stehen dürfen. Alles andere wird zu „…“, damit auch unbekannte Texte keine Personendaten verraten.
const WORTE = new Set(('a able about accept accepted account accountholder active address after age all allowed already an and another any are as at bank bankaccount be been before between bic birth but by can cannot characters choice city code combination conclude configuration configured contain contains contract contracts could country countrycode create created credit customer customers data date day days debit direct does duplicate duplicated e-mail email empty enabled error exist existing exists expired failed field first firstname for format found future gender greater has have holder house housenumber iban id in incorrect invalid ip is it last lastname least length less limit long mail mandate mandatory match maximum may member members minimum missing mobile more must name no not null number of offer on one online only optional or past payment person phone postal possible preuse privacy provided rate recruiter referral referralcode required same selected sepa sepasignature short signature signatures signed size start startdate street studio supported tax telephone telephone_mobile term text textblock textblocksignatures than that the there this to too unique unknown used valid validation value voucher was with within without wrong year years young zip zipcode').split(' '));
function schwaerzen(text) {
  return String(text || '').slice(0, 600).split(/([^A-Za-z0-9_À-ž@-]+)/).map((w, i) => (i % 2 ? w.replace(/[^\s.,:;()\[\]'"/]/g, '') : !w || WORTE.has(w.toLowerCase()) ? w : '…')).join('').replace(/\s+/g, ' ').slice(0, 300);
}
/** Nur Merkmale, keine Werte. */
function merkmale(b) {
  const tel = String(b.phone || '').trim();
  return { start: String(b.startDate || '').slice(0, 10), tarif: Number(b.rateBundleTermId) || 0, land: /^[A-Z]{2}$/.test(b.countryCode || '') ? b.countryCode : '', anrede: !!b.gender,
    telefon: !tel ? 'leer' : !/^[+\d\s()\/-]+$/.test(tel) ? 'andere Zeichen' : (/^(\+|00)/.test(tel) ? 'mit' : 'ohne') + ' Vorwahl, ' + tel.replace(/\D/g, '').length + ' Ziffern',
    halterUmgeschrieben: sepaName(b.accountHolder) !== String(b.accountHolder || '').trim(), code: !!b.voucherCode, werber: !!b.referralCode, bestaetigungen: [].concat(b.confirmedTextBlockIds || []).length };
}
/** Magicline erlaubt beim Kontoinhaber nur A-Z a-z 0-9 / - ? : ( ) . , ' + und Leerzeichen, „Müller“ gilt dort als ungültig. */
function sepaName(s) {
  const U = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'Ae', ø: 'o', Ø: 'O', œ: 'oe', Œ: 'Oe', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', '’': "'", '‘': "'", '´': "'", '`': "'", '–': '-', '—': '-', '&': '+' };
  return String(s || '').normalize('NFC').replace(/[^\x00-\x7f]|[`&]/g, (c) => U[c] || c).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9/\-?:().,' +]/g, ' ').replace(/ +/g, ' ').trim();
}

function grund(r) {
  const liste = [].concat((r && r.json) || []).filter((x) => x && typeof x === 'object');
  const codes = Array.from(new Set(liste.flatMap((x) => x.errorCodes || []).map(String).filter((c) => /^[A-Z_]{3,60}$/.test(c)))).slice(0, 5);
  const text = liste.map((x) => String(x.message || '')).join(' ');
  const felder = FELDER.filter((f) => new RegExp('(^|[^A-Za-z_])' + f + '([^A-Za-z_]|$)', 'i').test(text));
  UMSCHREIBUNG.forEach(([re, f]) => { if (re.test(text) && !felder.includes(f)) felder.push(f); });
  const spur = liste.map((x) => String(x.traceId || '')).find((x) => /^[0-9a-f-]{8,64}$/i.test(x));
  return { status: (r && r.status) || 0, codes, felder, spur, hinweis: schwaerzen(text) || undefined };
}
/** Text für den Kunden. Verspricht nur, was sicher ist: eine Ablehnung unter 500 legt keinen Vertrag an. */
function meldung(g) {
  const kein = 'Es wurde kein Vertrag abgeschlossen. ', ruf = 'ruf uns bitte an: ' + TEL + '.';
  // A-0741: Magicline lehnt ohne Feldnamen ab, und E-Mail + Geburtsdatum gehören zu einem aktiven Vertrag: Die Person ist schon Mitglied.
  if (g.codes.includes('VALIDATION_FAILED') && !g.felder.length && g.angaben && g.angaben.schonMitglied === true) return 'Du bist schon Mitglied bei uns. Für einen Tarifwechsel oder zweiten Vertrag komm bitte kurz an die Theke oder ruf uns an: ' + TEL + '.';
  if (g.codes.some((c) => c.indexOf('VOUCHER_') === 0)) return kein + 'Der Code gilt hier nicht. Entferne ihn bitte und versuch es noch einmal.';
  if (g.status === 409 || g.codes.includes('CONFLICT')) return kein + 'Mit diesen Angaben geht es online nicht weiter, zum Beispiel wenn du schon bei uns angemeldet bist. Dann ' + ruf;
  if (g.felder.includes('iban') || g.felder.includes('accountHolder') || g.felder.includes('bankAccount')) return kein + 'Bitte prüf deine Bankdaten. Klappt es wieder nicht, ' + ruf;
  return kein + 'Bitte prüf deine Angaben. Klappt es wieder nicht, ' + ruf;
}
module.exports = { grund, meldung, merkmale, sepaName, schwaerzen };
