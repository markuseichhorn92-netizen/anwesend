'use strict';

/**
 * POST /api/chat-auth   (A-0395 Teil 2)  – nur für den Lena-Website-Chat-Dienst (Server-zu-Server).
 * Header: x-lena-zeit (ms), x-lena-signatur = HMAC-SHA256(CHAT_AUTH_SECRET, `${zeit}.${roher Body}`), max. 5 Min alt.
 * Ohne CHAT_AUTH_SECRET antwortet der Endpunkt 503 (aus). Der Browser spricht NIE direkt hierher.
 * Body: { aktion, … }  aktion: start | pruefen | waehlen (A-0449) | status | abmelden | erneuern | dokument | link | portal (A-0443: Einmal-Schlüssel aus dem Mitgliederportal)
 * A-0449: start nur mit { handy } (ohne geburtsdatum) = Handy-Anmeldung, Code per WhatsApp an genau diese Nummer;
 *         pruefen kann bei mehreren Mitgliedern an der Nummer { step:'auswahl', optionen:[{wahl,text}] } liefern -> waehlen { challenge, wahl }.
 * start: { geburtsdatum, email | handy | nummer, kanal: whatsapp|email }. Die Logik steckt in lib/chatAuth (Anmeldung, 7 Tage gemerkt, frisch 24 h, Dokumente, Einmal-Link 30 Min).
 */

const crypto = require('node:crypto');
const Auth = require('../lib/chatAuth');

function raw(req, max) {
  return new Promise((resolve) => {
    let b = ''; let dead = false;
    req.on('data', (c) => { b += c; if (b.length > max) { dead = true; req.destroy(); resolve(null); } });
    req.on('end', () => { if (!dead) resolve(b); });
    req.on('error', () => resolve(null));
  });
}

function signaturOk(req, body, secret) {
  const zeit = +req.headers['x-lena-zeit'] || 0;
  if (Math.abs(Date.now() - zeit) > 300000) return false;
  const soll = crypto.createHmac('sha256', secret).update(zeit + '.' + body).digest('hex');
  const ist = String(req.headers['x-lena-signatur'] || '');
  return ist.length === soll.length && crypto.timingSafeEqual(Buffer.from(ist), Buffer.from(soll));
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store');
  const out = (code, obj) => { res.statusCode = code; return res.end(JSON.stringify(obj)); };
  const secret = process.env.CHAT_AUTH_SECRET || '';
  if (!secret) return out(503, { ok: false, error: 'aus' });
  if (req.method !== 'POST') return out(405, { ok: false });
  const body = await raw(req, 20000);
  if (body == null || !signaturOk(req, body, secret)) return out(403, { ok: false });
  let d = {}; try { d = JSON.parse(body || '{}'); } catch (e) { return out(400, { ok: false }); }
  const o = { token: d.token, clientKey: d.clientKey };
  try {
    switch (d.aktion) {
      case 'start': return out(200, await Auth.startLogin(Object.assign(o, { email: d.email, number: d.nummer, phone: d.handy, dob: d.geburtsdatum, kanal: d.kanal })));
      case 'pruefen': return out(200, await Auth.verifyCode(Object.assign(o, { challenge: d.challenge, code: d.code })));
      case 'waehlen': return out(200, await Auth.chooseMember(Object.assign(o, { challenge: d.challenge, wahl: d.wahl })));
      case 'mailen': return out(200, await Auth.mailCode(Object.assign(o, { challenge: d.challenge })));   // A-0465: Code per E-Mail statt WhatsApp
      case 'status': { const s = await Auth.getSession(o); return out(200, s.ok ? { ok: true, vorname: s.firstName, kanal: s.kanal, stufe: s.level, frisch: s.fresh, gueltigBis: s.expiresAt } : { ok: false }); }
      case 'abmelden': return out(200, await Auth.logout(o));
      case 'erneuern': return out(200, await Auth.startRenew(o));
      case 'dokument': return out(200, await Auth.document(Object.assign(o, { kind: d.art, text: d.text })));
      case 'portal': return out(200, await Auth.redeemHandover(Object.assign(o, { uebergabe: d.uebergabe })));
      case 'link': return out(200, await Auth.personalLink(Object.assign(o, { screen: d.ziel })));
      default: return out(400, { ok: false });
    }
  } catch (e) {
    return out(500, { ok: false, error: 'fehler', text: 'Das hat gerade nicht geklappt. Versuch es bitte gleich nochmal.' });
  }
};
