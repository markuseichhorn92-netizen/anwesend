'use strict';
/**
 * A-0746 · Nach dem Abschluss (nur neue Seite): Vertrags-PDF per einmaligem Token und Anmeldelink zur Terminbuchung.
 * Gespeichert wird je Abschluss nur die Kunden-ID und die Mitgliedsnummer, 2 Stunden, nie Name, Adresse, Bankdaten.
 * Das Token steht nie in einer Adresse: Die Seite schickt es im Anfragetext (POST) an /api/contract/dokument.
 * Das PDF ist das von Magicline erzeugte Vertragsdokument (wie die Vertragskopie im Mitgliederbereich), nichts Nachgebautes.
 */
const crypto = require('node:crypto');
const { redisPipeline, hasStore } = require('../store');

const TTL = 7200;                       // 2 Stunden, danach ist beides weg
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const MAX_PDF = 9000000;
const FRISCH_MS = 2 * 86400000;         // nur ein Vertrag, der gerade erst angelegt wurde, nie ein älterer des Kontos
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const key = (t) => 'abschluss:dl:' + hash(t);
const benutzt = (t) => 'abschluss:dl-ok:' + hash(t);
const mitTimeout = (p, ms) => Promise.race([p, new Promise((r) => { setTimeout(() => r(null), ms).unref(); })]);

/** Kunden-ID: aus der Antwort von Magicline, sonst nur bei genau passender Mitgliedsnummer über E-Mail + Geburtsdatum. Nie raten. */
async function kundenId(b, json, nummer, o) {
  try { const id = (o.phoneApi || require('../phoneApi')).customerIdFrom(json); if (id) return String(id); } catch (e) { /* weiter */ }
  if (!nummer) return null;
  try {
    const M = o.M || require('../members');
    const l = await mitTimeout(M.findAllByEmailDob(b.email, b.dateOfBirth), 5000);
    const t = (l || []).filter((c) => String(c.customerNumber || '').replace(/\s+/g, '').toUpperCase() === String(nummer).replace(/\s+/g, '').toUpperCase());
    return t.length === 1 && (t[0].id != null || t[0].customerId != null) ? String(t[0].id != null ? t[0].id : t[0].customerId) : null;
  } catch (e) { return null; }
}

/** -> { dl, termin } (jeweils nur wenn möglich). Wirft nie. */
async function ausstellen(b, json, nummer, o) {
  o = o || {};
  const aus = {};
  try {
    if (!hasStore && !o.store) return aus;
    const cid = await kundenId(b, json, nummer, o);
    if (!cid) return aus;
    const pipe = o.store || redisPipeline;
    const t = crypto.randomBytes(24).toString('base64url');
    await pipe([['SET', key(t), JSON.stringify({ cid, nr: nummer || null, zeit: Date.now() }), 'EX', String(TTL)]]);
    aus.dl = t;
    try {   // Anmeldelink in den Mitgliederbereich, direkt bei den Terminen (2 Stunden, gleiche Art wie in der Willkommens-Mail)
      const M = o.M || require('../members'), base = o.base || require('../magic').PUBLIC_BASE;
      const ml = crypto.randomBytes(24).toString('hex');
      await M.mlinkSave(ml, { id: cid, exp: Date.now() + TTL * 1000, reusable: true }, TTL);
      aus.termin = base + '/?mlt=' + ml + '&go=appt';
    } catch (e) { /* ohne Anmeldelink bleibt der normale Weg über die Anmeldung */ }
  } catch (e) { /* nie den Abschluss stören */ }
  return aus;
}

async function nachschlagen(token, o) {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  try {
    const pipe = (o && o.store) || redisPipeline;
    const [v] = await pipe([['GET', key(token)]]);
    const x = v ? JSON.parse(v) : null;
    return x && x.cid ? x : null;
  } catch (e) { return null; }
}

/** Das Vertrags-PDF des gerade angelegten Vertrags. -> { ok:true, buf, name } | { ok:false, grund:'noch_nicht'|'fehler' } */
async function pdf(x, o) {
  o = o || {};
  try {
    const M = o.M || require('../members');
    const r = await M.ml('GET', '/customers/' + encodeURIComponent(x.cid) + '/contracts');
    if (r.status !== 200 || !Array.isArray(r.json)) return { ok: false, grund: 'fehler' };
    const jetzt = o.jetzt || Date.now();
    const frisch = r.json.filter((c) => !c.reversed && c.createdDate && jetzt - new Date(c.createdDate).getTime() < FRISCH_MS && jetzt - new Date(c.createdDate).getTime() > -3600000);
    frisch.sort((a, c) => new Date(c.createdDate) - new Date(a.createdDate));
    const c = frisch[0];
    if (!c || !/^https:\/\//.test(String(c.signedDocumentUrl || ''))) return { ok: false, grund: 'noch_nicht' };
    const f = await (o.fetch || fetch)(c.signedDocumentUrl, { signal: (o.fetch ? undefined : AbortSignal.timeout(20000)) });
    if (!f || !f.ok) return { ok: false, grund: 'noch_nicht' };
    const buf = Buffer.from(await f.arrayBuffer());
    if (buf.length < 100 || buf.length > MAX_PDF || !/pdf/i.test(String(f.headers.get('content-type') || ''))) return { ok: false, grund: 'noch_nicht' };
    return { ok: true, buf, name: 'Vertrag-' + String(x.nr || 'Fit-Inn-Trier').replace(/[^A-Za-z0-9-]/g, '') + '.pdf' };
  } catch (e) { return { ok: false, grund: 'fehler' }; }
}

/** true = dieses Token wird jetzt zum ersten und einzigen Mal eingelöst. */
async function verbrauchen(token, o) {
  try { const pipe = (o && o.store) || redisPipeline; const [r] = await pipe([['SET', benutzt(token), '1', 'EX', String(TTL), 'NX'], ['DEL', key(token)]]); return !!r; } catch (e) { return false; }
}

module.exports = { ausstellen, nachschlagen, pdf, verbrauchen, TOKEN_RE, TTL };
