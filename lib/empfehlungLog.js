'use strict';
// A-0421: Freunde werben nachverfolgen. Wird ein Probetraining oder ein Online-Vertrag MIT Werber-Code
// (referralCode aus /einladung?ref=…) abgeschlossen, merken wir uns das Ereignis – ohne Namen, nur Code,
// Kunden-Id/-Nummer und Zeit. Der VPS-Dienst empfehlung (--nachverfolgen) ordnet den Code dem Werber zu
// und legt bei einer neuen Mitgliedschaft eine Team-Aufgabe „Prämie prüfen“ an (keine Gutschrift).
// KV-Liste emp:ev (neueste zuerst, max. 2000, 400 Tage). Best effort, wirft nie.

const KEY = 'emp:ev';
const MAX = 2000;
const TTL = 400 * 86400;

function clean(code) { return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40); }

/** kind: 'probetraining' | 'vertrag'; o: { code, customerId, customerNumber } -> true/false */
async function record(kind, o) {
  o = o || {};
  const code = clean(o.code);
  if (!code || (kind !== 'probetraining' && kind !== 'vertrag')) return false;
  try {
    const S = require('./store');
    if (!S.hasStore) return false;
    const ev = { k: kind, code: code, cid: o.customerId != null ? String(o.customerId) : null, nr: o.customerNumber != null ? String(o.customerNumber) : null, at: Date.now() };
    await S.redisPipeline([['LPUSH', KEY, JSON.stringify(ev)], ['LTRIM', KEY, '0', String(MAX - 1)], ['EXPIRE', KEY, String(TTL)]]);
    return true;
  } catch (e) { return false; }
}

module.exports = { record, clean, KEY };
