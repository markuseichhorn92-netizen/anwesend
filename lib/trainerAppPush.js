'use strict';
/**
 * A-0670 Trainer-App – Mitteilungen (Web-Push) OHNE Inhalt.
 *  - Es wird nie eine Nutzlast gesendet. Der Service Worker zeigt einen festen Text („Neue Meldung von Lena“). Kein Name, keine Ampelfarbe, keine Gesundheitsdaten.
 *  - Zustimmung pro Gerät (Abo hängt an der Geräte-Sitzung), jederzeit abschaltbar; Abmelden/Sperren löscht das Abo bzw. macht es wirkungslos.
 *  - Nur bei neuer ROTER Fragebogen-Meldung (einmal je Termin), nie bei „ausgefüllt/fehlt“.
 *  - VAPID (ES256) per node:crypto. Schlüssel: TRAINER_APP_VAPID_PUB / TRAINER_APP_VAPID_PRIV (base64url) – werden nie ausgegeben außer dem öffentlichen Teil an das Gerät.
 *  - Endpunkt-Allowlist (nur bekannte Push-Dienste), 404/410 = Abo löschen.
 * Schalter: WA_TRAINER_APP_PUSH=1 (Standard AUS).
 */
const crypto = require('node:crypto');
const KV = require('./finn/kv');
const TL = require('./trainerLink');
const TA = require('./trainerApp');

const ERLAUBT = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
const TTL_SEK = 3600;
const pk = (id) => 'ta:p:' + id;

const an = () => process.env.WA_TRAINER_APP_PUSH === '1';
const schluesselDa = () => /^[A-Za-z0-9_-]{86,88}$/.test(String(process.env.TRAINER_APP_VAPID_PUB || '')) && /^[A-Za-z0-9_-]{42,44}$/.test(String(process.env.TRAINER_APP_VAPID_PRIV || ''));
function status() { return { verfuegbar: an() && schluesselDa() }; }
const b64u = (b) => Buffer.from(b).toString('base64url');

function endpunktOk(ep) {
  try { const u = new URL(String(ep)); return u.protocol === 'https:' && !u.username && !u.password && !u.port && String(ep).length <= 600 && ERLAUBT.some((r) => r.test(u.hostname)); } catch (e) { return false; }
}
/** VAPID-Kopf für einen Endpunkt (JWT, aud = Ursprung des Push-Dienstes, 12 h). */
function vapidKopf(endpoint, jetzt) {
  const pub = Buffer.from(String(process.env.TRAINER_APP_VAPID_PUB), 'base64url'), d = String(process.env.TRAINER_APP_VAPID_PRIV);
  const aud = new URL(endpoint).origin;
  const kopf = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const nutz = b64u(JSON.stringify({ aud, exp: Math.floor((jetzt || Date.now()) / 1000) + 12 * 3600, sub: TA.basis() }));
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d }, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(kopf + '.' + nutz), { key, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + kopf + '.' + nutz + '.' + b64u(sig) + ', k=' + String(process.env.TRAINER_APP_VAPID_PUB);
}

/** Schnittstelle der App: push-schluessel · push-an { sub } · push-aus */
async function api(name, b, s, jetzt) {
  if (!an() || !schluesselDa()) return { ok: false, status: 404, grund: 'aus' };
  if (name === 'push-schluessel') return { ok: true, key: String(process.env.TRAINER_APP_VAPID_PUB) };
  if (name === 'push-aus') { await KV.del(pk(s.id)); await TA.protokollieren({ ev: 'push_aus', ok: true, trainer: s.trainer.name, tid: s.id.slice(0, 8) }); return { ok: true }; }
  if (name === 'push-an') {
    const ep = b && b.sub && b.sub.endpoint;
    if (!endpunktOk(ep)) { await TA.protokollieren({ ev: 'push_an', ok: false, grund: 'endpunkt', trainer: s.trainer.name }); return { ok: false, grund: 'endpunkt' }; }
    await KV.set(pk(s.id), JSON.stringify({ ep: String(ep), tr: s.trainer.name, at: jetzt || Date.now() }), 90 * 86400);
    await TA.protokollieren({ ev: 'push_an', ok: true, trainer: s.trainer.name, tid: s.id.slice(0, 8) });
    return { ok: true };
  }
  return { ok: false, status: 404 };
}

/** Eine Mitteilung ohne Inhalt an alle Geräte dieses Trainers. deps (Tests): fetch(url, opts) → { status } */
async function sendenAn(trainerName, jetzt, deps) {
  jetzt = jetzt || Date.now(); deps = deps || {};
  const f = deps.fetch || ((u, o) => fetch(u, o));
  const trk = TA.trKey(trainerName), seit = await TA.sperrenSeit(trainerName);
  const ids = (await KV.smembers(TA.K.sl(trk))) || [];
  let n = 0;
  for (const id of ids) {
    const rec = await KV.getJSON(TA.K.s(id)); const abo = await KV.getJSON(pk(id));
    if (!abo) continue;
    if (!rec || rec.at <= seit || rec.bis <= jetzt) { await KV.del(pk(id)); continue; }
    if (!endpunktOk(abo.ep)) { await KV.del(pk(id)); continue; }
    try {
      const r = await f(abo.ep, { method: 'POST', headers: { Authorization: vapidKopf(abo.ep, jetzt), TTL: String(TTL_SEK), Urgency: 'normal', 'Content-Length': '0' }, signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
      if (r.status === 404 || r.status === 410) await KV.del(pk(id)); else if (r.status >= 200 && r.status < 300) n++;
    } catch (e) {}
  }
  return n;
}

/** Durchlauf (scripts/trainer-app-push-scan.js): neue ROTE Meldungen heute → eine Mitteilung je Termin an alle Trainer mit Abo. */
async function scan(jetzt, deps) {
  jetzt = jetzt || Date.now(); deps = deps || {};
  if (!an() || !schluesselDa()) return { ok: false, grund: 'aus' };
  const D = require('./trainerAppDaten');
  const liste = TL.listeLesen(); if (!liste.length) return { ok: true, neu: 0, gesendet: 0 };
  const tag = await D.tagesDaten(liste[0], jetzt, deps);
  const rote = tag.filter((x) => x.ampel === 'rot' && !x.vorbei);
  let neu = 0, gesendet = 0;
  for (const x of rote) {
    const erster = await KV.set('ta:pn:' + x.bid, '1', 2 * 86400, { nx: true });
    if (erster !== true) continue;
    neu++;
    for (const t of liste) gesendet += await sendenAn(t.name, jetzt, deps);
  }
  if (neu) await TA.protokollieren({ ev: 'push_scan', ok: true, n: neu });
  return { ok: true, neu, gesendet };
}

module.exports = { an, status, api, sendenAn, scan, endpunktOk, vapidKopf, ERLAUBT, schluesselDa };
