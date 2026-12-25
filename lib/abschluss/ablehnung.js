'use strict';
/**
 * A-0737 · Warum hat Magicline den Abschluss abgelehnt? Nur Status, Fehlercode und Spur-Nummer, nie Magiclines Freitext:
 * der kann Namen, Mail oder IBAN enthalten. Feldnamen daraus sind erlaubt, wenn sie in der festen Liste stehen.
 */
const FELDER = ['firstname', 'lastname', 'email', 'dateOfBirth', 'street', 'houseNumber', 'zipCode', 'city', 'countryCode', 'telephone_mobile', 'gender',
  'iban', 'accountHolder', 'bankAccount', 'paymentChoice', 'startDate', 'rateBundleTermId', 'textBlockSignatures', 'textBlockId', 'sepaSignature', 'contractSignature', 'signOptionalUsingIp', 'referralCode', 'voucherCode'];
const TEL = '0651 603 443 42';

function grund(r) {
  const liste = [].concat((r && r.json) || []).filter((x) => x && typeof x === 'object');
  const codes = Array.from(new Set(liste.flatMap((x) => x.errorCodes || []).map(String).filter((c) => /^[A-Z_]{3,60}$/.test(c)))).slice(0, 5);
  const text = liste.map((x) => String(x.message || '')).join(' ');
  const felder = FELDER.filter((f) => new RegExp('(^|[^A-Za-z_])' + f + '([^A-Za-z_]|$)', 'i').test(text));
  const spur = liste.map((x) => String(x.traceId || '')).find((x) => /^[0-9a-f-]{8,64}$/i.test(x));
  return { status: (r && r.status) || 0, codes, felder, spur };
}
/** Text für den Kunden. Verspricht nur, was sicher ist: eine Ablehnung unter 500 legt keinen Vertrag an. */
function meldung(g) {
  const kein = 'Es wurde kein Vertrag abgeschlossen. ', ruf = 'ruf uns bitte an: ' + TEL + '.';
  if (g.codes.some((c) => c.indexOf('VOUCHER_') === 0)) return kein + 'Der Code gilt hier nicht. Entferne ihn bitte und versuch es noch einmal.';
  if (g.status === 409 || g.codes.includes('CONFLICT')) return kein + 'Mit diesen Angaben geht es online nicht weiter, zum Beispiel wenn du schon bei uns angemeldet bist. Dann ' + ruf;
  if (g.felder.includes('iban') || g.felder.includes('bankAccount')) return kein + 'Bitte prüf deine Bankdaten. Klappt es wieder nicht, ' + ruf;
  return kein + 'Bitte prüf deine Angaben. Klappt es wieder nicht, ' + ruf;
}
module.exports = { grund, meldung };
