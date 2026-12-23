'use strict';

/**
 * Konfigurator „Kontakt zuerst“ (A-0598, Variante B): Vorname + EIN Kontaktweg werden schon bei „Weiter“ gespeichert, nicht erst bei der Buchung.
 * Zugang nur über POST /api/wa-optin (Geheimnis), Aufrufer ist der Website-Server (/api/kontakt).
 * Die Erinnerung nach einem Abbruch verschickt der Dienst kontakt.py (outbox/kontakt-zuerst-a0598/dienst), hier wird nur gespeichert.
 *
 * kz:l:<id>            { id, vorname, kanal, phone|email, ph, ja, neu, v, text, h, src, gruppe, at, upd, stand:'offen'|'gebucht'|'u18' }
 *                      30 Tage mit Einwilligung, 7 Tage ohne (dann nur Buchungsdaten einer angefangenen Buchung)
 * kz:tag:<JJJJ-MM-TT>  Liste der IDs des Tages (UTC, 32 Tage) – damit der Dienst nicht den ganzen Speicher durchsuchen muss
 * kz:e:<id>            { at, kanal } Erinnerung ging raus (schreibt nur der Dienst)
 * kz:z:<Tag>:<Name>    Zähler ohne Personenbezug (120 Tage)
 */

const crypto = require('node:crypto');
const KV = require('./finn/kv');
const Phone = require('./phone');
const Consent = require('./journeys/consent');
const Optin = require('./journeys/optin');

const TAG = 86400;
const VERSION = '2026-12-23.3';      // .3 (22.12.) Wortlaut ohne „Lena“/„die KI“; 23.12.1 = A-0604: Haken ist PFLICHT (Bestätigung + Terminerinnerung), Nachfassen bei Abbruch eigener freiwilliger Haken; 23.12.2 = A-0613: EIN Haken für WhatsApp UND E-Mail (statt je Kanal ein Text); 23.12.3 = A-0613 v2: EIN Ankreuzfeld, das auch das Nachfassen abdeckt (kein zweites Kästchen mehr)
// Der Wortlaut MUSS dem Haken im Konfigurator entsprechen (Website src/content/11-wizard.json: kontaktText). live.sh vergleicht beide.
// A-0613: Beide Kanäle tragen denselben Text (ein Ankreuzfeld deckt WhatsApp und E-Mail ab); die Schlüssel bleiben, damit Speicherung und Erinnerungsdienst unverändert arbeiten. Ältere Einträge behalten ihren gespeicherten Wortlaut (rec.v/text/h).
const EIN_TEXT = 'Fit-Inn Trier darf mir zu meinem Probetraining per WhatsApp und E-Mail schreiben: Bestätigung, Terminerinnerung und, falls ich nicht abschließe, höchstens eine Nachfrage. Widerrufen geht jederzeit (WhatsApp: „STOPP“, E-Mail: Abmeldelink).';
// A-0613 v2: Es gibt nur noch EINEN Haken. Er deckt Bestätigung, Terminerinnerung und höchstens eine Nachfrage bei nicht abgeschlossener Buchung ab. Das Nachfass-Merkmal (nf) wird deshalb aus diesem einen Haken gesetzt; der Nachweis (nftext/nfh) ist derselbe Wortlaut.
const EIN_NACHFASS = EIN_TEXT;
const TEXTE = Object.freeze({ whatsapp: EIN_TEXT, email: EIN_TEXT });
const NACHFASS = Object.freeze({ whatsapp: EIN_NACHFASS, email: EIN_NACHFASS });
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SRC_RE = /^[a-z0-9-]{1,24}$/;

const K = (id) => 'kz:l:' + id;
const tag = (t) => new Date(t).toISOString().slice(0, 10);
function personHash(kontakt) {      // erkennt dieselbe Person wieder, ohne Nummer/Adresse zu zeigen
  const k = process.env.JOURNEYS_HASH_KEY || process.env.MAGICLINE_WEBHOOK_KEY || process.env.CRON_SECRET || 'fitinn-journeys';
  return crypto.createHmac('sha256', k).update('kz.' + kontakt).digest('hex').slice(0, 32);
}
async function zaehle(name, now) { await KV.incr('kz:z:' + tag(now) + ':' + name, 120 * TAG).catch(() => null); }
function vornameOk(v) { const s = String(v || '').replace(/\s+/g, ' ').trim(); return s.length >= 2 && s.length <= 40 && !/[<>{}\[\]\\\/@:]|\d/.test(s) ? s : ''; }

// Kontakt aus Schritt 1 speichern. Nochmal „Weiter“ mit derselben id = aktualisieren (Kanal gewechselt, Tippfehler korrigiert).
async function speichern(o) {
  o = o || {};
  const id = String(o.id || '');
  if (!ID_RE.test(id)) return { ok: false, error: 'bad_id' };
  const vorname = vornameOk(o.vorname);
  if (!vorname) return { ok: false, error: 'bad_name' };
  if (o.kanal !== 'whatsapp' && o.kanal !== 'email') return { ok: false, error: 'bad_kanal' };
  const phone = o.kanal === 'whatsapp' ? Phone.canon(o.wert) : '';
  const email = o.kanal === 'email' ? String(o.wert || '').trim().toLowerCase() : '';
  if (o.kanal === 'whatsapp' && (!phone || !Optin.mobileOk(phone))) return { ok: false, error: 'bad_phone' };
  if (o.kanal === 'email' && !Optin.emailOk(email)) return { ok: false, error: 'bad_email' };

  if (o.ja !== true) return { ok: false, error: 'no_consent' };      // A-0604: ohne Pflicht-Haken wird nichts gespeichert (auch nicht, wenn jemand die Oberfläche umgeht)
  const now = Date.now(), ja = true, nf = o.nf !== false;      // A-0613 v2: der eine Haken deckt das Nachfassen ab; nur ein älterer, noch zwischengespeicherter Browser mit zwei Kästchen kann ausdrücklich nf:false schicken (dann gilt: kein Nachfassen)
  const alt = await KV.getJSON(K(id));
  if (alt && (alt.stand !== 'offen' || await KV.get('kz:e:' + id))) return { ok: true, unveraendert: true };   // gebucht oder schon erinnert: nichts mehr ändern

  let neu = false;
  const warJa = !!(alt && alt.ja && alt.phone);
  if (warJa && alt.neu && !(ja && phone === alt.phone)) await Consent.withdraw(alt.phone, ['service'], { src: 'kontakt_zuerst_zurueck' });   // Haken wieder raus oder andere Nummer
  if (ja && phone) {
    if (warJa && phone === alt.phone) neu = !!alt.neu;
    else {
      neu = !(await Consent.get(phone)).service;
      if (neu) await Consent.grant(phone, ['service'], { src: 'kontakt_zuerst', texte: { service: TEXTE.whatsapp }, v: VERSION });
      const r = await KV.getJSON('jr:con:' + phone);       // ohne lesbaren Nachweis keine Zusage
      if (!r || !((r.service && r.service.g) || (r.marketing && r.marketing.g))) { if (!(await Consent.suppressed(phone))) return { ok: false, error: 'store_failed' }; }
    }
  }
  const rec = {
    id, vorname, kanal: o.kanal, ph: personHash(phone || email), ja, neu, src: SRC_RE.test(String(o.src || '')) ? String(o.src) : 'konfigurator', gruppe: 'b',
    at: (alt && alt.at) || now, upd: now, stand: 'offen',
  };
  if (phone) rec.phone = phone; else rec.email = email;
  if (ja) { rec.v = VERSION; rec.text = TEXTE[o.kanal]; rec.h = Consent.textHash(TEXTE[o.kanal]); rec.nf = nf; if (nf) { rec.nftext = NACHFASS[o.kanal]; rec.nfh = Consent.textHash(NACHFASS[o.kanal]); } }
  if (!(await KV.set(K(id), rec, (ja ? 30 : 7) * TAG))) return { ok: false, error: 'store_failed' };
  if (!alt || tag(alt.upd) !== tag(now)) await KV.lpush('kz:tag:' + tag(now), id, 2000, 32 * TAG);
  if (!alt) { await zaehle('kontakt', now); await zaehle('kontakt_' + o.kanal, now); await zaehle('kontakt_ja', now); if (nf) await zaehle('kontakt_nf', now); }
  return { ok: true };
}

// Gebucht (keine Erinnerung mehr) oder beim Geburtsdatum als unter 18 erkannt (nie anschreiben).
async function melden(o) {
  const id = String((o && o.id) || ''), stand = o && o.stand;
  if (!ID_RE.test(id) || (stand !== 'gebucht' && stand !== 'u18')) return { ok: false, error: 'bad_id' };
  const alt = await KV.getJSON(K(id));
  if (!alt || alt.stand === 'gebucht' || alt.stand === stand) return { ok: true };
  const now = Date.now();
  if (!(await KV.set(K(id), Object.assign(alt, { stand, fertig: now }), (alt.ja ? 30 : 7) * TAG))) return { ok: false, error: 'store_failed' };
  if (stand === 'gebucht') { await zaehle('gebucht', now); if (await KV.get('kz:e:' + id)) await zaehle('erinnert_gebucht', now); }
  return { ok: true };
}

async function annehmen(o) { return o && o.stand ? melden(o) : speichern(o); }

module.exports = { VERSION, TEXTE, NACHFASS, annehmen, speichern, melden, personHash, ID_RE };
