'use strict';

/**
 * A-0661 Herkunft des Probetraining-Interessenten (Hauptseite / Angebotsseite / Anzeige …).
 * Zugang nur über POST /api/wa-optin { herkunft: { kennung, kanal, kampagne, email, phone } } (Geheimnis, Aufrufer = Website-Server /api/herkunft).
 *
 * hk:e:<hash(email)>, hk:p:<hash(handy)>  { k: Seitenkennung, c: Kanal, m: Kampagne, at, n }   120 Tage, nur Seitenkennung + Kampagne, nie Namen/Nummern im Klartext
 * hk:z:<Tag>:<kennung>:<kanal>            Zähler für Auswertungen (120 Tage), ohne Personenbezug
 * First Touch: eine schon gespeicherte echte Herkunft bleibt; „direkt“ wird nur durch eine echte Herkunft ersetzt.
 *
 * Schalter: HERKUNFT_AN=1 (Standard AUS → annehmen() tut nichts). Lena liest die Herkunft nur intern (lib/finn/runtime.js, Zeile „HERKUNFT“),
 * sie erwähnt sie nie gegenüber dem Kunden. Magicline-Zusatzfeld (optional, getrennt schaltbar): HERKUNFT_ML_FELD=1 + HERKUNFT_ML_FELD_ID + HERKUNFT_ML_NUR.
 */

const crypto = require('node:crypto');
const KV = require('./finn/kv');
const Phone = require('./phone');

const TAG = 86400;
const TTL = 120 * TAG;
const KANAELE = ['meta', 'google', 'qr', 'direkt', 'organisch', 'blog', 'mail', 'whatsapp', 'empfehlung', 'sonstige'];
const KENNUNG_RE = /^[a-z0-9]+(-[a-z0-9]+){0,4}$/;
const KAMPAGNE_RE = /^[A-Za-z0-9_.-]{0,40}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

function on() { return process.env.HERKUNFT_AN === '1'; }
function hash(art, wert) {
  const k = process.env.JOURNEYS_HASH_KEY || process.env.MAGICLINE_WEBHOOK_KEY || process.env.CRON_SECRET || 'fitinn-journeys';
  return crypto.createHmac('sha256', k).update('hk.' + art + '.' + wert).digest('hex').slice(0, 32);
}
const tagVon = (t) => new Date(t).toISOString().slice(0, 10);

/** Eingabe prüfen und säubern. → { kennung, kanal, kampagne } oder null */
function normalisieren(h) {
  if (!h || typeof h !== 'object') return null;
  const kennung = String(h.kennung || '').trim().toLowerCase();
  const kanal = String(h.kanal || 'direkt').trim().toLowerCase();
  const kampagne = String(h.kampagne || '').trim();
  if (!KENNUNG_RE.test(kennung) || kennung.length > 40) return null;
  if (KANAELE.indexOf(kanal) < 0) return null;
  if (!KAMPAGNE_RE.test(kampagne)) return null;
  return { kennung, kanal, kampagne };
}

const istDirekt = (r) => !r || (r.k === 'direkt' && r.c === 'direkt');

/** Herkunft zu E-Mail und/oder Handynummer merken. Wirft nie. → { ok, error? } */
async function annehmen(o) {
  o = o || {};
  if (!on()) return { ok: false, error: 'off' };
  const h = normalisieren(o);
  if (!h) return { ok: false, error: 'bad_herkunft' };
  const email = String(o.email || '').trim().toLowerCase();
  const phone = o.phone ? Phone.canon(o.phone) : '';
  const keys = [];
  if (email && EMAIL_RE.test(email)) keys.push('hk:e:' + hash('e', email));
  if (phone) keys.push('hk:p:' + hash('p', phone));
  if (!keys.length) return { ok: false, error: 'bad_kontakt' };
  try {
    const now = Date.now();
    let erste = null;
    for (const k of keys) { const alt = await KV.getJSON(k); if (alt && !istDirekt(alt)) { erste = alt; break; } }
    const neu = { k: h.kennung, c: h.kanal, m: h.kampagne, at: now, n: 1 };
    const rec = erste || neu;                                    // First Touch bleibt, auch wenn jetzt eine andere Seite kam
    for (const k of keys) {
      const alt = await KV.getJSON(k);
      const n = (alt && alt.n ? alt.n : 0) + 1;
      const ok = await KV.set(k, JSON.stringify(Object.assign({}, rec, { n })), TTL);
      if (ok === false) return { ok: false, error: 'store_failed' };
    }
    await KV.incr('hk:z:' + tagVon(now) + ':' + h.kennung + ':' + h.kanal, 120 * TAG).catch(() => null);
    return { ok: true, erste: !erste };
  } catch (e) { return { ok: false, error: 'store_failed' }; }
}

/** Gespeicherte Herkunft zu Handynummer oder E-Mail (oder null). Wirft nie. */
async function fuerKontakt(o) {
  o = o || {};
  if (!on()) return null;
  try {
    const phone = o.phone ? Phone.canon(o.phone) : '';
    const email = String(o.email || '').trim().toLowerCase();
    if (phone) { const r = await KV.getJSON('hk:p:' + hash('p', phone)); if (r && r.k) return r; }
    if (email && EMAIL_RE.test(email)) { const r = await KV.getJSON('hk:e:' + hash('e', email)); if (r && r.k) return r; }
  } catch (e) { /* egal */ }
  return null;
}

const KANAL_TEXT = { meta: 'Meta-Anzeige (Facebook/Instagram)', google: 'Google-Anzeige', qr: 'QR-Code im Studio', organisch: 'ohne Anzeige', blog: 'Blog', mail: 'E-Mail', whatsapp: 'WhatsApp', empfehlung: 'Empfehlung', sonstige: 'sonstiger Weg' };

/** Lesbare Beschreibung, z. B. „Angebotsseite „januar“ · Meta-Anzeige (Facebook/Instagram) · Kampagne januar27“. */
function beschreiben(r) {
  if (!r || !r.k) return '';
  const k = String(r.k);
  let seite;
  if (k === 'hauptseite') seite = 'Hauptseite fit-inn-trier.de';
  else if (k.indexOf('angebot-') === 0) seite = 'Angebotsseite „' + k.slice(8) + '“';
  else if (k.indexOf('keyword-') === 0) seite = 'Keyword-Seite „' + k.slice(8) + '“';
  else if (k === 'direkt') seite = 'direkt (Herkunft unbekannt)';
  else seite = k;
  return seite + (r.c && r.c !== 'direkt' && KANAL_TEXT[r.c] ? ' · ' + KANAL_TEXT[r.c] : '') + (r.m ? ' · Kampagne ' + r.m : '');
}

/** Zeile für Lenas Systemtext (nur intern). Leer, wenn nichts bekannt oder „direkt“. */
function lenaZeile(r) {
  if (!r || !r.k || istDirekt(r)) return '';
  return 'HERKUNFT (nur intern): Diese Person ist über ' + beschreiben(r) + ' zum Probetraining gekommen. Nutze das nur, um Ton und Inhalt zur Seite passend zu wählen '
    + '(z. B. Bezug auf das Angebot dieser Seite, wenn sie danach fragt). Erwähne die Herkunft, die Seite oder die Anzeige NIE von dir aus und bestätige sie nicht, wenn jemand fragt, woher du das weißt.';
}

// ── Magicline-Zusatzfeld (optional, Standard AUS) ──────────────────────────────────────────────────
function mlOn() { return process.env.HERKUNFT_ML_FELD === '1' && /^\d+$/.test(String(process.env.HERKUNFT_ML_FELD_ID || '')) && !!String(process.env.HERKUNFT_ML_NUR || ''); }

/**
 * Zusatzfeld „Herkunft“ am Kunden mit dieser E-Mail setzen. PUT ersetzt ALLE Zusatzfelder des Kunden: erst lesen, bestehende mitsenden,
 * bei Lesefehler/unbekanntem Format NICHTS schreiben. HERKUNFT_ML_NUR = Kunden-Id (nur dort schreiben) oder * (alle, erst nach Test).
 * Nur wenn die E-Mail genau einen Kunden trifft. Wirft nie. → { ok, grund?, status? }
 */
async function mlSchreiben(email, rec, mlFn) {
  if (!mlOn()) return { ok: false, grund: 'aus' };
  const e = String(email || '').trim().toLowerCase();
  const text = ('Herkunft: ' + beschreiben(rec)).slice(0, 250);
  if (!e || !EMAIL_RE.test(e) || !rec || !rec.k) return { ok: false, grund: 'eingabe' };
  const ml = mlFn || require('./members').ml;
  try {
    const s = await ml('POST', '/customers/search', { email: e });
    if (!s || s.status !== 200 || !Array.isArray(s.json) || s.json.length !== 1) return { ok: false, grund: 'kunde' };
    const id = String(s.json[0].id || '').replace(/\D/g, '');
    const nur = String(process.env.HERKUNFT_ML_NUR);
    if (!id || (nur !== '*' && nur !== id)) return { ok: false, grund: 'nicht_testkunde' };
    const r0 = await ml('GET', '/customers/' + encodeURIComponent(id));
    if (!r0 || r0.status !== 200 || !r0.json || typeof r0.json !== 'object') return { ok: false, grund: 'lesen' };
    const alt = r0.json.additionalInformationFieldAssignments;
    if (alt != null && !Array.isArray(alt)) return { ok: false, grund: 'unbekanntes_format' };
    const feld = Number(process.env.HERKUNFT_ML_FELD_ID);
    const body = [];
    for (const a of alt || []) {
      if (!a || a.additionalInformationFieldId == null) return { ok: false, grund: 'unbekanntes_format' };
      if (Number(a.additionalInformationFieldId) === feld) { if (a.value) return { ok: true, grund: 'schon_gesetzt' }; continue; }   // First Touch auch hier: ein Wert bleibt
      body.push({ additionalInformationFieldId: a.additionalInformationFieldId, value: a.value == null ? '' : String(a.value) });
    }
    body.push({ additionalInformationFieldId: feld, value: text });
    const r = await ml('PUT', '/customers/' + encodeURIComponent(id) + '/additional-information-field-assignments', body);
    return { ok: !!r && r.status >= 200 && r.status < 300, status: r && r.status };
  } catch (e2) { return { ok: false, grund: 'fehler' }; }
}

module.exports = { on, annehmen, fuerKontakt, beschreiben, lenaZeile, normalisieren, mlOn, mlSchreiben, KANAELE };
