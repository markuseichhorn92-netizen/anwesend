'use strict';
/**
 * A-0670 Trainer-App (Web-App/PWA): Anmeldung, Geräte-Sitzung, Sperre, Protokoll, Limits. Daten: lib/trainerAppDaten.js, Push: lib/trainerAppPush.js.
 *
 * Anmeldung: Ein Trainer (Nummer in der Trainer-Liste, nur Hash-Vergleich, wie A-0657/A-0663) schreibt Lena „App“ → Lena antwortet mit einem
 * Einmal-Link /app/a/<Code> (15 Minuten, einmal einlösbar; die Vorschau von WhatsApp löst NICHT ein: erst der Tipp auf „Anmelden“).
 * Beim Einlösen entsteht eine Geräte-Sitzung (Cookie httpOnly/Secure/SameSite=Strict, 30 Tage gleitend, höchstens 90 Tage).
 *
 * Sicherheitsregeln (alle mit Tests):
 *  - Kunden/Unbekannte: nie ein Link. Erkennung nur über die Trainer-Liste, nie aus Freitext (nur das Stichwort „App“).
 *  - Sitzung ungültig, sobald: abgelaufen, Gerät/alle Geräte gesperrt (Zeitstempel je Trainer + global), Trainer aus der Liste entfernt, Schalter aus.
 *  - Sperre bei Inaktivität (10 Min): Daten-Aufrufe liefern 423, bis der Trainer „Entsperren“ tippt.
 *  - Protokoll nur „Trainer · Kunde-ID · Thema“ (KV ta:log + Konsole), nie Namen, Suchbegriffe, Inhalte oder Nummern.
 *  - Nur lesen. Es wird nie etwas an Kunden gesendet.
 * Schalter: WA_TRAINER_APP=1 (Standard AUS; aus = /app 404, kein Link per WhatsApp). TRAINER_APP_DEMO=1 nur in der Vorschau (nur ohne echten Speicher, erfundene Daten).
 */
const crypto = require('node:crypto');
const KV = require('./finn/kv');
const TL = require('./trainerLink');

const TAGE = 86400000;
const GLEITEND_MS = 30 * TAGE;
const MAX_MS = 90 * TAGE;
const IDLE_MS = 10 * 60000;
const LOGIN_MS = 15 * 60000;
const MAX_LOGIN_PRO_STUNDE = 5;
const MAX_GERAETE = 6;
const LOG_TTL = 120 * 86400;

function demo() { try { return process.env.TRAINER_APP_DEMO === '1' && !require('./store').hasStore; } catch (e) { return false; } }
function an() { return process.env.WA_TRAINER_APP === '1' || demo(); }
function basis() { return String(process.env.TRAINER_APP_BASIS || process.env.TRAINER_LINK_BASIS || 'https://wa.fit-inn-trier.de').replace(/\/$/, ''); }
function log(o) { try { console.log('[trainer-app] ' + JSON.stringify(o)); } catch (e) {} }
const trKey = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'x';

let _demoGeheim = null;
function geheim() {
  const g = String(process.env.TRAINER_APP_KEY || process.env.TRAINER_LINK_KEY || process.env.LENA_KERN_GEHEIMNIS || '');
  if (g) return g;
  if (demo()) { if (!_demoGeheim) _demoGeheim = crypto.randomBytes(24).toString('hex'); return _demoGeheim; }
  return '';
}
const sig = (zweck, id) => crypto.createHmac('sha256', geheim()).update('trainer-app-' + zweck + '-v1:' + id).digest('hex').slice(0, 24);
function neuesToken(zweck) { const id = crypto.randomBytes(12).toString('hex'); return id + sig(zweck, id); }
/** → id | null (nur Form + Signatur) */
function tokenId(zweck, t) {
  const s = String(t || ''); if (!/^[a-f0-9]{48}$/.test(s) || !geheim()) return null;
  const id = s.slice(0, 24), g = Buffer.from(sig(zweck, id)), b = Buffer.from(s.slice(24));
  return g.length === b.length && crypto.timingSafeEqual(g, b) ? id : null;
}
const K = { s: (id) => 'ta:s:' + id, a: (id) => 'ta:a:' + id, au: (id) => 'ta:au:' + id, sl: (tr) => 'ta:sl:' + tr, sperre: (tr) => 'ta:sperre:' + tr, log: 'ta:log',
  loginN: (tr, std) => 'ta:ln:' + tr + ':' + std };
const SPERRE_ALLE = '*';

/** Protokoll: nur diese Felder, nur kurze Werte – nie Name des Kunden, Suchbegriff, Inhalt. */
const LOG_FELDER = ['ev', 'ok', 'grund', 'trainer', 'cid', 'thema', 'geraet', 'tid', 'n'];
async function protokollieren(o) {
  const e = { at: Date.now() };
  LOG_FELDER.forEach((k) => { if (o && o[k] != null) e[k] = typeof o[k] === 'string' ? o[k].slice(0, 40) : o[k]; });
  log(e);
  try { await KV.lpush(K.log, JSON.stringify(e), 2000, LOG_TTL); } catch (x) {}
}

function geraetAus(ua) {
  const u = String(ua || '');
  if (/iPhone/i.test(u)) return 'iPhone'; if (/iPad/i.test(u)) return 'iPad'; if (/Android/i.test(u)) return 'Android';
  if (/Windows/i.test(u)) return 'Windows'; if (/Macintosh|Mac OS/i.test(u)) return 'Mac'; return 'Gerät';
}
function cookieWert(header) {
  const m = /(?:^|;\s*)ta_s=([a-f0-9]{48})(?:;|$)/.exec(String(header || ''));
  return m ? m[1] : null;
}
function cookieSetzen(wert, maxAgeSek) {
  return 'ta_s=' + (wert || '') + '; Path=/app; HttpOnly; Secure; SameSite=Strict; Max-Age=' + Math.max(0, Math.floor(maxAgeSek));
}

// ── Anmelde-Link ──
/** Link ausstellen (nur für Trainer aus der Liste). → { url, bis } | wirft { code:'zu_oft' } */
async function loginLinkAusstellen(trainer, jetzt) {
  jetzt = jetzt || Date.now();
  const tr = trKey(trainer.name), std = TL._intern.berlinTag(jetzt) + 'T' + new Date(jetzt).toISOString().slice(11, 13);
  const n = await KV.incr(K.loginN(tr, std), 2 * 3600);
  if (n && n > MAX_LOGIN_PRO_STUNDE) { await protokollieren({ ev: 'login_link', ok: false, grund: 'zu_oft', trainer: trainer.name }); const e = new Error('zu_oft'); e.code = 'zu_oft'; throw e; }
  const token = neuesToken('login'), id = token.slice(0, 24);
  const rec = { tr: trainer.name, th: String(trainer.hash || '').slice(0, 16), at: jetzt, bis: jetzt + LOGIN_MS };
  await KV.set(K.a(id), JSON.stringify(rec), Math.ceil(LOGIN_MS / 1000) + 600);
  await protokollieren({ ev: 'login_link', ok: true, trainer: trainer.name, tid: id.slice(0, 8) });
  return { url: basis() + '/app/a/' + token, bis: rec.bis };
}
function trainerNochDa(name, th) { return TL.listeLesen().find((t) => t.name === name && String(t.hash).slice(0, 16) === th) || null; }

/** Einlösen (Tipp auf „Anmelden“). → { ok, cookie } | { ok:false, grund } */
async function loginEinloesen(token, ua, jetzt) {
  jetzt = jetzt || Date.now();
  if (!an()) return { ok: false, grund: 'aus' };
  const id = tokenId('login', token);
  if (!id) { await protokollieren({ ev: 'login', ok: false, grund: 'ungueltig' }); return { ok: false, grund: 'ungueltig' }; }
  const rec = await KV.getJSON(K.a(id));
  if (!rec) { await protokollieren({ ev: 'login', ok: false, grund: 'unbekannt', tid: id.slice(0, 8) }); return { ok: false, grund: 'ungueltig' }; }
  if (rec.bis <= jetzt) { await protokollieren({ ev: 'login', ok: false, grund: 'abgelaufen', trainer: rec.tr, tid: id.slice(0, 8) }); return { ok: false, grund: 'abgelaufen' }; }
  const tr = trainerNochDa(rec.tr, rec.th);
  if (!tr) { await protokollieren({ ev: 'login', ok: false, grund: 'trainer_entfernt', tid: id.slice(0, 8) }); return { ok: false, grund: 'ungueltig' }; }
  const erster = await KV.set(K.au(id), '1', 3600, { nx: true });   // genau einmal
  if (erster !== true) { await protokollieren({ ev: 'login', ok: false, grund: 'schon_benutzt', trainer: rec.tr, tid: id.slice(0, 8) }); return { ok: false, grund: 'benutzt' }; }
  if (await sperrenSeit(tr.name) >= rec.at) { await protokollieren({ ev: 'login', ok: false, grund: 'gesperrt', trainer: rec.tr }); return { ok: false, grund: 'ungueltig' }; }
  const s = await sitzungAnlegen(tr, ua, jetzt);
  await protokollieren({ ev: 'login', ok: true, trainer: tr.name, geraet: s.geraet, tid: s.id.slice(0, 8) });
  return { ok: true, cookie: s.cookie, maxAge: Math.floor(GLEITEND_MS / 1000), trainer: tr.name };
}

// ── Sitzungen ──
async function sitzungAnlegen(tr, ua, jetzt) {
  const id = crypto.randomBytes(12).toString('hex');
  const geraet = geraetAus(ua), trk = trKey(tr.name);
  const rec = { tr: tr.name, th: String(tr.hash).slice(0, 16), geraet, at: jetzt, last: jetzt, act: jetzt, bis: jetzt + MAX_MS };
  await KV.set(K.s(id), JSON.stringify(rec), Math.ceil(GLEITEND_MS / 1000));
  await KV.sadd(K.sl(trk), id, Math.ceil(MAX_MS / 1000) + 86400);
  // zu viele Geräte: die ältesten abmelden
  try {
    const ids = (await KV.smembers(K.sl(trk))) || [];
    if (ids.length > MAX_GERAETE) {
      const recs = await KV.mgetJSON(ids.map(K.s));
      const lebend = ids.map((x, i) => ({ id: x, r: recs[i] })).filter((x) => x.r).sort((a, b) => a.r.last - b.r.last);
      for (const x of lebend.slice(0, Math.max(0, lebend.length - MAX_GERAETE))) { await KV.del(K.s(x.id)); await KV.srem(K.sl(trk), x.id); }
    }
  } catch (e) {}
  return { id, geraet, cookie: id + sig('session', id) };
}
async function sperrenSeit(name) {
  const [a, b] = await Promise.all([KV.get(K.sperre(trKey(name))), KV.get(K.sperre(SPERRE_ALLE))]);
  return Math.max(Number(a) || 0, Number(b) || 0);
}

/**
 * Sitzung aus dem Cookie prüfen. → { ok:true, id, rec, trainer, gesperrt? } | { ok:false, grund }
 * opts.aktiv = Daten-Aufruf (zählt als Aktivität, bei Inaktivität > 10 Min → gesperrt:true)
 */
async function sitzung(cookieHeader, jetzt, opts) {
  jetzt = jetzt || Date.now(); opts = opts || {};
  if (!an()) return { ok: false, grund: 'aus' };
  const c = cookieWert(cookieHeader);
  if (!c || !geheim()) return { ok: false, grund: 'keine' };
  const id = c.slice(0, 24), g = Buffer.from(sig('session', id)), b = Buffer.from(c.slice(24));
  if (g.length !== b.length || !crypto.timingSafeEqual(g, b)) return { ok: false, grund: 'keine' };
  const rec = await KV.getJSON(K.s(id));
  if (!rec) return { ok: false, grund: 'abgelaufen' };
  if (rec.bis <= jetzt || jetzt - rec.last > GLEITEND_MS) { await KV.del(K.s(id)); return { ok: false, grund: 'abgelaufen' }; }
  if (rec.at <= await sperrenSeit(rec.tr)) { await KV.del(K.s(id)); return { ok: false, grund: 'gesperrt' }; }
  const trainer = trainerNochDa(rec.tr, rec.th);
  if (!trainer) { await KV.del(K.s(id)); return { ok: false, grund: 'entfernt' }; }
  const gesperrt = jetzt - (rec.act || rec.at) > IDLE_MS;
  if (opts.aktiv && !gesperrt) rec.act = jetzt;
  if (opts.entsperren) rec.act = jetzt;
  if ((opts.aktiv && !gesperrt) || opts.entsperren || jetzt - rec.last > 5 * 60000) {
    rec.last = jetzt;
    await KV.set(K.s(id), JSON.stringify(rec), Math.max(600, Math.floor(Math.min(GLEITEND_MS, rec.bis - jetzt) / 1000)));
  }
  return { ok: true, id, rec, trainer, gesperrt: opts.entsperren ? false : gesperrt };
}
async function entsperren(cookieHeader, jetzt) {
  const s = await sitzung(cookieHeader, jetzt, { entsperren: true });
  if (s.ok) await protokollieren({ ev: 'entsperrt', ok: true, trainer: s.trainer.name, tid: s.id.slice(0, 8) });
  return s;
}
async function abmelden(id, trainerName) {
  await KV.del(K.s(id)); await KV.srem(K.sl(trKey(trainerName)), id);
  try { await KV.del('ta:p:' + id); } catch (e) {}
  await protokollieren({ ev: 'abmeldung', ok: true, trainer: trainerName, tid: String(id).slice(0, 8) });
  return { ok: true };
}
/** Geräte eines Trainers (nur Anzeige, ohne Kennungen) */
async function geraete(trainerName, eigeneId, jetzt) {
  jetzt = jetzt || Date.now();
  const trk = trKey(trainerName), ids = (await KV.smembers(K.sl(trk))) || [];
  const recs = await KV.mgetJSON(ids.map(K.s));
  const seit = await sperrenSeit(trainerName);
  const out = [];
  ids.forEach((id, i) => {
    const r = recs[i];
    if (!r) { KV.srem(K.sl(trk), id).catch(() => {}); return; }
    if (r.at <= seit || r.bis <= jetzt) return;
    out.push({ dieses: id === eigeneId, geraet: r.geraet, seit: r.at, zuletzt: r.last, gueltigBis: Math.min(r.bis, r.last + GLEITEND_MS) });
  });
  return out.sort((a, b) => (b.dieses ? 1 : 0) - (a.dieses ? 1 : 0) || b.zuletzt - a.zuletzt);
}
/** Alle Geräte eines Trainers (oder aller: name = '*') sofort ungültig machen („Handy verloren“). */
async function sperren(name, jetzt) {
  jetzt = jetzt || Date.now();
  const k = name === SPERRE_ALLE ? SPERRE_ALLE : trKey(name);
  await KV.set(K.sperre(k), String(jetzt), 100 * 86400);
  await protokollieren({ ev: 'sperre', ok: true, trainer: name === SPERRE_ALLE ? 'alle' : String(name) });
  return { ok: true, ab: jetzt };
}

// ── WhatsApp: „App“ → Link ──
const APP_WORT = /^\s*(?:lena[\s,.:-]*)?(?:trainer[\s-]*)?app(?:[\s-]*(?:link|login|anmeldung|anmelden|oeffnen|öffnen|starten))?\s*[.!?]*\s*$|^\s*(?:trainer[\s-]*)?(?:app\s+)?anmelden\s*[.!?]*\s*$/i;
const STOP_RE = /^\s*(?:stop+|stopp|abmelden|abbestellen|abmeldung|unsubscribe|keine\s+nachrichten(?:\s+mehr)?)\s*[.!]*\s*$/i;
/** deps (nur Tests): senden(to, text), jetzt */
async function turn(msg, deps) {
  deps = deps || {};
  if (process.env.WA_TRAINER_APP !== '1') return { handled: false };
  const trainer = TL.trainerAus(msg && msg.from);
  if (!trainer) return { handled: false };               // Kunden/Unbekannte: nie
  const text = String((msg && msg.text) || '').trim();
  if (!text || msg.payload || msg.voice || (msg.media && msg.media.length) || msg.image || STOP_RE.test(text) || text.length > 40 || !APP_WORT.test(text)) return { handled: false };
  const jetzt = deps.jetzt || Date.now();
  const senden = deps.senden || ((to, t) => require('./whatsapp').sendText(to, t));
  if (!geheim()) { await senden(msg.from, 'Die Trainer-App ist gerade nicht bereit. Bitte melde dich bei Markus.'); return { handled: true, grund: 'kein_schluessel' }; }
  let l;
  try { l = await loginLinkAusstellen(trainer, jetzt); }
  catch (e) { await senden(msg.from, e && e.code === 'zu_oft' ? 'Du hast gerade schon mehrere Anmelde-Links bekommen. Bitte versuch es in einer Stunde nochmal oder melde dich bei Markus.' : 'Das hat gerade nicht geklappt. Bitte versuch es gleich nochmal.'); return { handled: true, grund: 'fehler' }; }
  await senden(msg.from, 'Deine Trainer-App:\n' + l.url + '\n\nDer Link gilt 15 Minuten und nur für ein Gerät. Danach bleibt das Gerät angemeldet (bis 30 Tage ohne Nutzung). Auf dem iPhone: Teilen → „Zum Home-Bildschirm“. Bitte nicht weiterleiten.');
  return { handled: true, grund: 'link' };
}

/** Nur Vorschau (TRAINER_APP_DEMO=1, ohne echten Speicher): Sitzung für den ersten Trainer der (Demo-)Liste. Keine echten Daten. */
async function demoAnmelden(ua, jetzt) {
  if (!demo()) return { ok: false };
  const tr = TL.listeLesen()[0]; if (!tr) return { ok: false };
  const s = await sitzungAnlegen(tr, ua, jetzt || Date.now());
  await protokollieren({ ev: 'login', ok: true, trainer: tr.name, geraet: s.geraet, grund: 'demo' });
  return { ok: true, cookie: s.cookie, maxAge: Math.floor(GLEITEND_MS / 1000) };
}

module.exports = { an, demo, demoAnmelden, sperrenSeit, basis, geheim, trKey, K, IDLE_MS, GLEITEND_MS, MAX_MS, LOGIN_MS, loginLinkAusstellen, loginEinloesen, tokenId, neuesToken, sitzung, entsperren, abmelden, geraete, sperren, sitzungAnlegen,
  cookieSetzen, cookieWert, geraetAus, protokollieren, turn, trainerNochDa, SPERRE_ALLE, _intern: { APP_WORT, sig } };
