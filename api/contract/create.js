'use strict';

/**
 * POST /api/contract/create   (VERBINDLICHER Vertragsabschluss)
 * Body: { rateBundleTermId, startDate, paymentChoice, iban, accountHolder,
 *         firstname,lastname,email,phone,gender,dateOfBirth,
 *         street,houseNumber,zipCode,city, confirmedTextBlockIds[], referralCode, marketing }
 * Legt Kunde + Vertrag in Magicline an (POST /connect/v1/rate-bundle).
 * Bei referralCode wird der Werber verknüpft (member-gets-member).
 * A-0734, nur neue Seite: abschlussId (zufällige Kennung) verhindert doppelte Verträge, nurStand:true fragt nur den Stand ab.
 */

const C = require('../../lib/connect');
const M = require('../../lib/members');
const { sendMailRaw, hasMail } = require('../../lib/mail');
const { renderEmail, BASE } = require('../../lib/emailTemplate');
const { memberLink } = require('../../lib/magic');
const Sperre = require('../../lib/abschluss/sperre');
const Ablehnung = require('../../lib/abschluss/ablehnung');

function readBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

// Connect-API liefert die Mitgliedsnummer je nach Version unter verschiedenen Keys.
function pickCustomerNumber(j) {
  if (!j) return null;
  return j.customerNumber || j[' customer member number'] || j['customer member number'] || null;
}
function fmtDateDE(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? (m[3] + '.' + m[2] + '.' + m[1]) : (s || '');
}

// Eigene, gebrandete Willkommens-/Abschluss-Bestätigung ans Mitglied (best effort).
// Ergänzt die formellen Vertragsunterlagen (die separat aus Magicline kommen).
async function sendWelcomeMail(b, customerNumber) {
  if (!hasMail || !b.email) return;
  try {
    // Direkt-Anmelde-Link, sofern das neue Mitglied schon über die Open-API
    // auffindbar ist (sonst Fallback auf den normalen Link in memberLink()).
    let memberId = null;
    try { const found = await M.findByEmailDob(b.email, b.dateOfBirth); if (found) memberId = found.id; } catch (e) {}
    const portal = await memberLink(memberId, 'home');
    const panel = [];
    if (customerNumber) panel.push({ label: 'Mitgliedsnummer', value: customerNumber });
    if (b.startDate) panel.push({ label: 'Start', value: fmtDateDE(b.startDate) });
    panel.push({ label: 'Studio', value: 'Fit-Inn Trier · Auf Hirtenberg 8' });
    const em = renderEmail({
      preheader: 'Willkommen im Fit-Inn Trier – deine Mitgliedschaft ist abgeschlossen.',
      name: b.firstname || '',
      eyebrow: 'Willkommen',
      headline: 'Willkommen im Fit-Inn Trier!',
      intro: [
        'Schön, dass du dabei bist – deine Mitgliedschaft ist erfolgreich abgeschlossen. Ab sofort gehört der ganze Club dir.',
        'In deinem Mitgliederbereich kannst du dich jederzeit mit deiner Mitgliedsnummer und deinem Geburtsdatum anmelden, Termine buchen und deine Daten verwalten. Deine vollständigen Vertragsunterlagen erhältst du gesondert.',
      ],
      panel: panel,
      button: { label: 'Zum Mitgliederbereich', href: portal },
      promo: true,
      footer: 'member',
    });
    await sendMailRaw({ to: b.email, subject: 'Willkommen im Fit-Inn Trier!', text: em.text, html: em.html });
  } catch (e) { /* Bestätigungs-Mail ist optional */ }
}

const REQUIRED = ['rateBundleTermId', 'startDate', 'firstname', 'lastname', 'email', 'dateOfBirth', 'street', 'houseNumber', 'zipCode', 'city'];

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' })); }

  // Missbrauchsschutz: unauthentifizierter Schreib-Endpunkt (legt echte Verträge an
  // + versendet Mail). IP-Drossel; ohne KV-Store no-op (blockiert keine echten Nutzer).
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'ip';
  const b = await readBody(req);
  const id = Sperre.gueltig(b.abschlussId) ? b.abschlussId : null;
  if (b.nurStand) {   // A-0734: legt nie etwas an
    if (!id || !(await M.rateLimit('contract-stand:' + ip, 120, 900))) { res.statusCode = id ? 429 : 400; return res.end(JSON.stringify({ ok: false })); }
    // verwerfen: Kennung ist nie angekommen. Sie wird verbraucht, damit eine verspätete Anfrage nichts mehr anlegt.
    const weg = !!b.verwerfen && (await Sperre.belegen(id, 'fehlgeschlagen'));
    res.statusCode = 200;
    return res.end(JSON.stringify(Object.assign({ ok: true, verworfen: weg || undefined }, await Sperre.stand(id))));
  }
  if (!(await M.rateLimit('contract-create:' + ip, 8, 900))) {
    res.statusCode = 429;
    return res.end(JSON.stringify({ ok: false, message: 'Zu viele Anfragen. Bitte in ein paar Minuten erneut versuchen.' }));
  }

  for (const f of REQUIRED) {
    if (!b[f] || !String(b[f]).trim()) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ ok: false, error: 'missing_field', field: f, message: 'Bitte alle Pflichtfelder ausfüllen.' }));
    }
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email)) {
    res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error: 'invalid_email', message: 'Bitte eine gültige E-Mail angeben.' }));
  }
  const pay = b.paymentChoice || 'DIRECT_DEBIT';
  if (pay === 'DIRECT_DEBIT' && !String(b.iban || '').replace(/\s+/g, '')) {
    res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error: 'missing_iban', message: 'Bitte IBAN angeben.' }));
  }

  if (id && !(await Sperre.belegen(id))) {
    res.statusCode = 200;
    return res.end(JSON.stringify(Object.assign({ ok: false, doppelt: true }, await Sperre.stand(id))));
  }

  try {
    // A-0739: Umlaute im Kontoinhaber lehnt Magicline ab. Fremde Schrift ohne ein lateinisches Zeichen bleibt, wie sie ist.
    const halter = id ? Ablehnung.sepaName(b.accountHolder || ((b.firstname || '') + ' ' + (b.lastname || ''))) : '';
    const r = await C.createContract(/[A-Za-z]/.test(halter) ? Object.assign({}, b, { accountHolder: halter }) : b);
    // Ab 500 ist offen, ob Magicline den Vertrag noch angelegt hat. Darunter ist es eine klare Ablehnung.
    const g = id && !r.ok ? Ablehnung.grund(r) : null;   // A-0737: Grund festhalten, ohne Personendaten
    if (g && r.status < 500) {   // A-0739: Merkmale statt Werte, dazu ob Mail + Geburtsdatum schon zu einem aktiven Mitglied gehören
      g.angaben = Ablehnung.merkmale(b);
      try { const m = await Promise.race([M.findAllByEmailDob(b.email, b.dateOfBirth), new Promise((s) => { setTimeout(() => s(undefined), 5000).unref(); })]); g.angaben.schonMitglied = m === undefined ? 'unbekannt' : m.some((c) => c.status === 'MEMBER'); } catch (e) { g.angaben.schonMitglied = 'unbekannt'; }
    }
    if (g) console.error('[abschluss] Magicline-Fehler ' + JSON.stringify(g));
    // A-0746: nur neue Seite. Einmal-Token fürs Vertrags-PDF und Anmeldelink zur Terminbuchung (ohne Personendaten gespeichert, höchstens 6 s Wartezeit).
    let weiter = null;
    if (id && r.ok) { try { const w = await Promise.race([require('../../lib/abschluss/danach').ausstellen(b, r.json, pickCustomerNumber(r.json)), new Promise((s) => { setTimeout(() => s(null), 6000).unref(); })]); if (w && (w.dl || w.termin)) weiter = w; } catch (e) { weiter = null; } }
    if (id) await Sperre.merken(id, r.ok ? 'fertig' : r.status >= 500 ? 'unklar' : 'fehlgeschlagen', r.ok ? pickCustomerNumber(r.json) : null, g, weiter);
    if (r.ok) {
      const customerNumber = pickCustomerNumber(r.json);
      // A-0745: Mit Schalter WELCOME_VOLL kommt EINE volle Willkommens-Mail (Merker welcomed:<id>, gleicher wie beim Webhook) statt der kurzen Abschluss-Mail + Zugangs-Mail.
      let voll = false, vollCid = null;
      try { const W = require('../../lib/welcome'); voll = W.vollFuer(b.email); if (voll) vollCid = require('../../lib/phoneApi').customerIdFrom(r.json) || null; } catch (e) { voll = false; }
      if (!voll) await sendWelcomeMail(b, customerNumber);
      else if (vollCid) { try { await require('../../lib/welcome').welcomeForContract(String(vollCid)); } catch (e) {} }   // ohne Kunden-ID: der Webhook CONTRACT_CREATED sendet sie
      // A-0421: Freunde werben – Online-Vertrag mit Werber-Code merken (Team-Aufgabe „Prämie prüfen“, keine Gutschrift). Best effort.
      if (b.referralCode) { try { let cid = null; try { cid = require('../../lib/phoneApi').customerIdFrom(r.json); } catch (e) {} await require('../../lib/empfehlungLog').record('vertrag', { code: b.referralCode, customerId: cid, customerNumber: customerNumber }); } catch (e) { /* egal */ } }
      res.statusCode = 200;
      return res.end(JSON.stringify({
        ok: true,
        customerNumber: customerNumber,
        weiter: weiter || undefined,
        message: 'Willkommen im Fit-Inn Trier! Dein Vertrag ist abgeschlossen – du erhältst alle Unterlagen per E-Mail.',
      }));
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({
      ok: false,
      stand: id ? (r.status >= 500 ? 'unklar' : 'fehlgeschlagen') : undefined,
      message: g && r.status < 500 ? Ablehnung.meldung(g) : 'Der Abschluss hat nicht geklappt. Bitte Eingaben prüfen oder später erneut versuchen.',
      detail: String(r.text || '').slice(0, 400),
    }));
  } catch (e) {
    // Zeitlimit oder Netzfehler zu Magicline: unklar, außer der Vertrag ist schon als fertig vermerkt.
    let st; if (id) { st = await Sperre.stand(id); if (st.stand === 'laeuft') { await Sperre.merken(id, 'unklar'); st = { stand: 'unklar' }; } }
    res.statusCode = 500;
    return res.end(JSON.stringify({ ok: false, stand: st && st.stand, message: 'Es ist ein Fehler aufgetreten. Bitte später erneut.' }));
  }
};
