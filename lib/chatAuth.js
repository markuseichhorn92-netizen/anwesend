'use strict';

/**
 * Mitglieds-Anmeldung für den Website-Chat (A-0395 Teil 2) – Dokumente und angemeldete Links direkt im Chat.
 * -----------------------------------------------------------------------------
 * Markus 17.12.2026: „man authentifiziert sich am Anfang einmal … dann geht der ganze Versand nicht mehr über
 * E-Mail, sondern über den WhatsApp-Chat oder das Chat-Widget … und man bekommt personalisierte Links, wo man
 * schon angemeldet ist.“
 *
 * Markus 17.12.2026 22:59 (D-0481): „Geburtsdatum, Email oder WhatsApp Nummer … je nachdem was das Mitglied hat“.
 *  - Anmeldung: Geburtsdatum + E-Mail-Adresse ODER Handy-/WhatsApp-Nummer (Mitgliedsnummer optional als dritter Weg).
 *    Abgleich mit Magicline nur lesend; die Angaben müssen zu GENAU einem Kunden passen (sonst kein Code, kein Raten).
 *  - Der Code geht IMMER an die in Magicline HINTERLEGTE Adresse/Nummer, nie an eine eingegebene: per WhatsApp
 *    (Authentication-Vorlage wie beim Mitglieder-Login) oder per Mail (Resend, Fit-Inn-Absender). Hat das Mitglied
 *    beides, gilt der gewählte Weg (`kanal`); fehlt der gewählte Weg im Konto, nimmt der Server den anderen.
 *  - Die frühere Variante B (ohne Code) ist entfallen.
 *  - Gemerkt: Website-Chat 7 Tage ab Anmeldung (fest, nicht gleitend), Abmelden widerruft serverseitig.
 *  - Sensible Aktionen (Vertragskopie) brauchen einen Code, der höchstens 24 h alt ist (frisch) – sonst Code erneuern.
 *  - Angemeldeter Link: einmalig, 30 Min, an das Mitglied gebunden, nur ein Zufallswert in der URL.
 *
 * Datenschutz: Das Sitzungs-Token ist ein 256-Bit-Zufallswert (im Browser nur das Token, nie Mitgliedsdaten), in KV
 * nur als SHA-256-Hash. Fehlermeldungen verraten nicht, ob eine Nummer/ein Mitglied existiert. Codes werden gehasht
 * abgelegt, max. 5 Versuche, 10 Minuten. Keine Rufnummer/Code in Logs.
 *
 * A-0449 (Markus 18.12.): Anmeldung NUR mit Handynummer (ohne Geburtsdatum, ohne Mitgliedsnummer). Passt die eingegebene
 * Nummer in Magicline zu mindestens einem Mitglied (exakter Abgleich über alle Telefonfelder, M.findAllByPhone), geht der
 * Code per WhatsApp an GENAU DIESE Nummer – die Nummer selbst ist der Besitznachweis. Mehrere Mitglieder mit derselben
 * Nummer (Familie): erst nach richtigem Code eine Auswahl per Vorname (+ Jahrgang bei gleichem Vornamen), an die Challenge
 * gebunden, 5 Minuten, einmal einlösbar (Aktion „waehlen“). Antwort beim Start immer gleich; Limits je Besucher, je
 * Nummer und je Mitglied wie bei den anderen Wegen. Die bisherigen Wege (E-Mail/Nummer + Geburtsdatum) bleiben.
 *
 * Alles host-unabhängig: Aufruf nur über api/chat-auth (signiert vom Chat-Dienst). Test-Stubs über `o`.
 */

const crypto = require('node:crypto');

const SESSION_DAYS = () => Math.max(1, parseInt(process.env.CHAT_SESSION_DAYS || '7', 10));
const FRESH_MS = () => Math.max(1, parseFloat(process.env.CHAT_FRESH_HOURS || '24')) * 3600 * 1000;
const CODE_TTL = 600;                 // 10 Minuten
const LINK_TTL = 1800;                // angemeldeter Link: 30 Minuten
const MAX_TRIES = 5;
const SCREENS = { home: 1, data: 1, contract: 1, appt: 1, checkins: 1, postfach: 1, help: 1 };
const KINDS_CHAT = ['attendance', 'membership', 'contract'];
const PUBLIC_BASE = () => (process.env.PUBLIC_BASE_URL || 'https://mitglieder.fit-inn-trier.de').replace(/\/+$/, '');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const mode = () => 'a';                // Variante B (ohne Code) entfallen (Markus 17.12.); bleibt nur für alte Aufrufer
const KANAELE = { whatsapp: 1, email: 1 };
const kvOf = (o) => (o && o.KV) || require('./finn/kv');
const mOf = (o) => (o && o.M) || require('./members');
const nowOf = (o) => (o && o.now) || Date.now();
const SESS = (token) => 'chatsess:' + sha(token);
const CHAL = (ch) => 'chatotp:' + sha(ch);
const SEL = (ch) => 'chatsel:' + sha(ch);       // A-0449: Auswahl nach richtigem Code (mehrere Mitglieder, eine Nummer)
const SEL_TTL = 300;                            // 5 Minuten
const MAX_WAHL = 8;                             // mehr Mitglieder an einer Nummer: kein Code (nicht raten, Team hilft)
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function newToken() { return crypto.randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function normNum(v) {
  const n = String(v || '').trim().toUpperCase().replace(/\s+/g, '');
  return /^M?-?\d{1,12}$/.test(n) && n.length <= 16 ? n.replace(/^M-?/, '') : null;
}
function normEmail(v) {
  const e = String(v || '').trim().toLowerCase();
  return e.length <= 120 && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/.test(e) ? e : null;
}
function normPhoneIn(v) { const d = String(v || '').replace(/[^\d]/g, ''); return d.length >= 8 && d.length <= 16 ? d : null; }
// A-0449: Handynummer kanonisch (DE): 0049/00 weg, führende 0 -> 49 – wie lib/whatsapp.toWaNumber / members.normDePhone.
function canonPhone(v) {
  const roh = String(v || '');
  if (/[^\d\s+()\/.-]/.test(roh)) return null;
  let d = roh.replace(/[^\d]/g, '');
  if (d.indexOf('00') === 0) d = d.slice(2);
  else if (d.indexOf('0') === 0) d = '49' + d.slice(1);
  return d.length >= 10 && d.length <= 15 ? d : null;
}
function normDob(v, M) {
  const iso = M.isoDate(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(iso + 'T00:00:00Z');
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return null;
  const age = (Date.now() - d.getTime()) / (365.25 * 86400000);
  return age < 10 || age > 120 ? null : iso;
}
const idOf = (c) => (c && (c.id != null ? c.id : c.customerId));

// Zähler mit Fenster; null (Store tot) gilt als überschritten = fail closed.
async function hit(o, key, max, ttl) {
  const n = await kvOf(o).incr(key, ttl);
  return n != null && n <= max;
}

// Mitglied zu (E-Mail | Handy | Mitgliedsnummer) + Geburtsdatum finden. Nur ein EINDEUTIGER Treffer zählt.
// -> Magicline-Kunde | null (kein Treffer ODER mehrere = nicht raten)
async function findMember(o, who, dob) {
  const M = mOf(o);
  if (who.number) {
    const c = await M.findByNumberDob(who.number, dob).catch(() => null);
    return c || null;
  }
  const list = who.email
    ? await M.findAllByEmailDob(who.email, dob).catch(() => [])
    : (await M.findAllByPhone(who.phone).catch(() => [])).filter((c) => M.isoDate(c.dateOfBirth) === dob);
  const ids = new Set((list || []).map((c) => String(idOf(c))));
  return ids.size === 1 ? list[0] : null;          // geteilte Adresse/Nummer + gleiches Datum oder Dubletten: nicht raten
}

// Hinterlegte Kontaktwege aus Magicline (Suchtreffer haben oft keine Telefonfelder -> Vollprofil nachladen).
async function contactOf(o, c) {
  const M = mOf(o);
  let phone = c.phonePrivate || c.phoneMobile || c.phoneBusiness || null;
  let email = c.email || null;
  if (!phone || !email) {
    try {
      const f = await M.getMember(idOf(c));
      if (f) { phone = phone || f.phonePrivate || f.phoneMobile || f.phoneBusiness || null; email = email || f.email || null; }
    } catch (e) {}
  }
  return { phone: phone, email: email ? String(email).trim() : null };
}

// Gewählter Weg, wenn im Konto hinterlegt – sonst der andere. -> 'whatsapp' | 'email' | null
function pickKanal(wunsch, kontakt, hatWa, hatMail) {
  const wa = !!(kontakt.phone && hatWa), mail = !!(kontakt.email && hatMail);
  if (wunsch === 'email') return mail ? 'email' : (wa ? 'whatsapp' : null);
  return wa ? 'whatsapp' : (mail ? 'email' : null);
}

async function openSession(o, memberId, level, firstName, kanal, phone) {
  const token = newToken(); const t = nowOf(o);
  const rec = { m: String(memberId), at: t, fresh: level === 'code' ? t : 0, lv: level, fn: String(firstName || '').slice(0, 40), k: KANAELE[kanal] ? kanal : 'whatsapp' };
  if (phone) rec.p = String(phone);              // A-0449: per Handynummer angemeldet -> Erneuern geht an dieselbe Nummer
  const ok = await kvOf(o).set(SESS(token), rec, SESSION_DAYS() * 86400);
  if (!ok) return null;
  return { token: token, firstName: rec.fn, expiresAt: t + SESSION_DAYS() * 86400000, level: level };
}

const GENERIC = { ok: false, error: 'angaben', text: 'Das hat nicht geklappt. Bitte prüf dein Geburtsdatum und deine E-Mail-Adresse bzw. Handynummer.' };

// Antworttext hängt NUR an der Eingabe (gewählter Weg), nie daran, ob es das Mitglied gibt oder was hinterlegt ist.
function startText(kanal) {
  return kanal === 'email'
    ? 'Wenn die Angaben zu einem Mitglied passen, ist jetzt ein 6-stelliger Code per E-Mail an die bei uns hinterlegte Adresse unterwegs (ist keine hinterlegt: per WhatsApp an die hinterlegte Nummer). Er gilt 10 Minuten.'
    : 'Wenn die Angaben zu einem Mitglied passen, ist jetzt ein 6-stelliger Code per WhatsApp an die bei uns hinterlegte Nummer unterwegs (ist keine hinterlegt: per E-Mail an die hinterlegte Adresse). Er gilt 10 Minuten.';
}

const HANDY_TEXT = 'Wenn die Nummer zu einem Mitglied passt, ist jetzt ein 6-stelliger Code per WhatsApp an diese Nummer unterwegs. Er gilt 10 Minuten.';
const GENERIC_HANDY = { ok: false, error: 'angaben', text: 'Das sieht nicht nach einer Handynummer aus. Bitte gib sie so ein: 0151 23456789.' };
const ZU_VIELE = { ok: false, error: 'zu_viele', text: 'Zu viele Versuche. Bitte versuch es in ein paar Minuten nochmal.' };

/**
 * A-0449 Schritt 1 (nur Handynummer). o = { phone, clientKey }
 *  -> { ok:true, step:'code', challenge, kanal:'whatsapp', text }  (immer gleiche Antwort, ob die Nummer passt oder nicht)
 * Code geht NUR an die eingegebene (kanonische) Nummer und nur, wenn sie in Magicline bei mind. einem Mitglied steht.
 */
async function startPhoneLogin(o) {
  const KV = kvOf(o); const M = mOf(o);
  const phone = canonPhone(o.phone);
  const ck = String(o.clientKey || 'x').slice(0, 64);
  if (!phone) return GENERIC_HANDY;
  if (!(await hit(o, 'chatauth:ip:' + ck, 10, 600))) return ZU_VIELE;
  if (!(await hit(o, 'chatauth:id:h' + phone, 5, 1800))) return ZU_VIELE;
  const challenge = newToken();
  const list = await M.findAllByPhone(phone).catch(() => []);
  const seen = new Set(); const members = [];
  for (const c of list || []) { const id = idOf(c); if (id == null || seen.has(String(id))) continue; seen.add(String(id)); members.push(c); }
  let senden = members.length > 0 && members.length <= MAX_WAHL;
  // Begrenzung je Mitglied (gleicher Zähler wie die anderen Wege): still, damit die Antwort gleich bleibt.
  if (senden) for (const c of members) if (!(await hit(o, 'chatauth:to:' + idOf(c), 5, 1800))) { senden = false; break; }
  if (senden) await sendPhoneCode(o, challenge, members, phone);
  else await KV.set(CHAL(challenge), { none: true, exp: nowOf(o) + CODE_TTL * 1000, tries: 0 }, CODE_TTL);   // gleiche Form, nie einlösbar
  return { ok: true, step: 'code', challenge: challenge, kanal: 'whatsapp', text: HANDY_TEXT };
}

async function sendPhoneCode(o, challenge, members, phone) {
  const WA = (o && o.WA) || require('./whatsapp');
  const M = mOf(o);
  const code = String((o && o.code) || crypto.randomInt(100000, 1000000));
  const rec = { h: sha(code), exp: nowOf(o) + CODE_TTL * 1000, tries: 0, k: 'whatsapp', p: phone };
  if (members.length === 1) { rec.m = String(idOf(members[0])); rec.fn = String(members[0].firstName || '').slice(0, 40); }
  else {
    rec.ms = [];
    for (const c0 of members) {
      let c = c0;
      if (!c.firstName || !c.dateOfBirth) { try { const f = await M.getMember(idOf(c0)); if (f) c = Object.assign({}, f, c0, { firstName: c0.firstName || f.firstName, dateOfBirth: c0.dateOfBirth || f.dateOfBirth, lastName: c0.lastName || f.lastName }); } catch (e) {} }
      const iso = M.isoDate ? M.isoDate(c.dateOfBirth) : '';
      rec.ms.push({ m: String(idOf(c0)), fn: String(c.firstName || '').slice(0, 40), ln: String(c.lastName || '').trim().slice(0, 1).toUpperCase(), y: /^\d{4}/.test(iso || '') ? iso.slice(0, 4) : '' });
    }
  }
  await kvOf(o).set(CHAL(challenge), rec, CODE_TTL);
  if (!WA.hasWaLogin) return false;
  try { const r = await WA.sendLoginTemplate(phone, code); return !!(r && r.ok); } catch (e) { return false; }
}

// Auswahl-Knöpfe: Vorname; bei gleichem Vornamen + Jahrgang; ist auch der gleich, + Nachnamen-Initiale bzw. Nummer.
// Die Wahl-Id ist ein Zufallswert je Option (keine Mitgliedsnummer im Browser).
function auswahlOptionen(ms) {
  const label = (x) => x.fn || 'Mitglied';
  const opts = ms.map((x) => ({ w: crypto.randomBytes(4).toString('hex'), m: x.m, fn: x.fn, text: label(x), _x: x }));
  const gleich = (f) => { const n = {}; opts.forEach((p) => { const k = f(p); n[k] = (n[k] || 0) + 1; }); return (p) => n[f(p)] > 1; };
  let d = gleich((p) => p.text.toLowerCase());
  opts.forEach((p) => { if (d(p) && p._x.y) p.text = label(p._x) + ' (Jahrgang ' + p._x.y + ')'; });
  d = gleich((p) => p.text.toLowerCase());
  opts.forEach((p) => { if (d(p) && p._x.ln) p.text = label(p._x) + ' ' + p._x.ln + '.' + (p._x.y ? ' (Jahrgang ' + p._x.y + ')' : ''); });
  d = gleich((p) => p.text.toLowerCase());
  const z = {}; opts.forEach((p) => { if (d(p)) { const k = p.text.toLowerCase(); z[k] = (z[k] || 0) + 1; p.text += ' · ' + z[k]; } });
  return opts.map((p) => ({ w: p.w, m: p.m, fn: p.fn, text: p.text }));
}

/**
 * A-0449 Schritt 3 (nur bei mehreren Mitgliedern an einer Nummer). o = { challenge, wahl, clientKey }
 *  -> { ok, token, firstName, expiresAt, level:'code' } | { ok:false, error, text }
 * Nur nach richtigem Code (Auswahl liegt erst dann vor), an die Challenge gebunden, 5 Minuten, einmal einlösbar.
 */
async function chooseMember(o) {
  o = o || {}; const KV = kvOf(o);
  const ch = String(o.challenge || ''), wahl = String(o.wahl || '');
  const bad = { ok: false, error: 'auswahl', text: 'Die Auswahl ist abgelaufen. Bitte fordere einen neuen Code an.' };
  if (!TOKEN_RE.test(ch) || !/^[a-f0-9]{8}$/.test(wahl)) return bad;
  if (!(await hit(o, 'chatauth:ver:' + String(o.clientKey || 'x').slice(0, 64), 30, 600))) return ZU_VIELE;
  const rec = await KV.getJSON(SEL(ch));
  await KV.del(SEL(ch));                         // einmalig – auch bei falscher Wahl sofort verbraucht
  if (!rec || !Array.isArray(rec.o) || nowOf(o) > rec.exp) return bad;
  const x = rec.o.find((p) => p.w === wahl);
  if (!x) return bad;
  const s = await openSession(o, x.m, 'code', x.fn, 'whatsapp', rec.p);
  return s ? { ok: true, token: s.token, firstName: s.firstName, expiresAt: s.expiresAt, level: 'code' } : bad;
}

/**
 * Schritt 1. o = { dob, email? | phone? | number?, kanal?: 'whatsapp'|'email', clientKey }
 * A-0449: nur `phone` ohne Geburtsdatum (und ohne E-Mail/Mitgliedsnummer) -> Handy-Anmeldung (startPhoneLogin).
 *  -> { ok:true, step:'code', challenge, kanal, text }   (immer gleiche Antwort, ob Mitglied existiert oder nicht)
 *   | { ok:false, error:'angaben'|'zu_viele'|'store', text }
 * Ohne `kanal`: E-Mail eingegeben -> Mail, sonst WhatsApp.
 */
async function startLogin(o) {
  o = o || {};
  const M = mOf(o); const KV = kvOf(o);
  if (!KV.available()) return { ok: false, error: 'store', text: 'Die Anmeldung ist gerade nicht möglich. Das Team hilft dir gern.' };
  if (o.phone && !String(o.email || '').trim() && !String(o.number || '').trim() && !String(o.dob || '').trim()) return startPhoneLogin(o);
  const email = normEmail(o.email);
  const number = email ? null : normNum(o.number);
  const phone = email || number ? null : normPhoneIn(o.phone);
  const dob = normDob(o.dob, M);
  const ck = String(o.clientKey || 'x').slice(0, 64);
  if ((!email && !number && !phone) || !dob) return GENERIC;
  const kanal = KANAELE[o.kanal] ? o.kanal : (email ? 'email' : 'whatsapp');
  const idKey = email ? 'e' + sha(email).slice(0, 32) : number ? 'n' + number : 'p' + phone;
  if (!(await hit(o, 'chatauth:ip:' + ck, 10, 600))) return { ok: false, error: 'zu_viele', text: 'Zu viele Versuche. Bitte versuch es in ein paar Minuten nochmal.' };
  if (!(await hit(o, 'chatauth:id:' + idKey, 5, 1800))) return { ok: false, error: 'zu_viele', text: 'Zu viele Versuche. Bitte versuch es in ein paar Minuten nochmal.' };

  const challenge = newToken();
  const c = await findMember(o, email ? { email: email } : number ? { number: number } : { phone: phone }, dob);
  // Begrenzung je hinterlegter Adresse/Nummer (= je Mitglied): still, damit die Antwort gleich bleibt.
  if (c && (await hit(o, 'chatauth:to:' + idOf(c), 5, 1800))) await sendCode(o, challenge, c, null, kanal);
  else await KV.set(CHAL(challenge), { none: true, exp: nowOf(o) + CODE_TTL * 1000, tries: 0 }, CODE_TTL);   // Attrappe: gleiche Form, nie einlösbar
  return { ok: true, step: 'code', challenge: challenge, kanal: kanal, text: startText(kanal) };
}

// Kurze Code-Mail im Fit-Inn-Look (lib/emailTemplate, Absender MAIL_FROM = Fit-Inn) an die HINTERLEGTE Adresse.
async function sendCodeMail(o, to, code, firstName) {
  const Mail = (o && o.Mail) || require('./mail');
  if (!Mail.hasMail || !to) return false;
  const { renderEmail } = require('./emailTemplate');
  const mail = renderEmail({
    preheader: 'Dein Code für den Fit-Inn-Chat: ' + code + ' (10 Minuten gültig)',
    name: firstName || '',
    eyebrow: 'Chat-Anmeldung',
    headline: 'Dein Code für den Chat',
    intro: 'Gib diesen Code im Chat auf unserer Website ein. Er gilt 10 Minuten.',
    code: { label: 'Dein Code', value: code, spacing: 12, size: 36 },
    note: 'Du hast dich nicht im Chat angemeldet? Dann ignoriere diese E-Mail einfach – ohne den Code kommt niemand an deine Daten.',
    footer: 'security',
  });
  try {
    const r = await Mail.sendMailRaw({ to: to, subject: 'Dein Code für den Fit-Inn-Chat: ' + code, text: mail.text, html: mail.html });
    return !!(r && r.ok);
  } catch (e) { return false; }
}

async function sendCode(o, challenge, c, forSess, wunsch, festeNummer) {
  const WA = (o && o.WA) || require('./whatsapp');
  const Mail = (o && o.Mail) || require('./mail');
  const code = String((o && o.code) || crypto.randomInt(100000, 1000000));
  // A-0449: nach Handy-Anmeldung geht ein erneuerter Code an dieselbe (geprüfte) Nummer, nicht an eine andere hinterlegte.
  const kontakt = festeNummer ? { phone: festeNummer, email: null } : await contactOf(o, c);
  const kanal = pickKanal(festeNummer ? 'whatsapp' : wunsch, kontakt, !!WA.hasWaLogin, !!Mail.hasMail);
  const rec = { m: String(idOf(c)), h: sha(code), exp: nowOf(o) + CODE_TTL * 1000, tries: 0, fn: String(c.firstName || '').slice(0, 40), k: kanal || wunsch };
  if (forSess) rec.s = forSess;
  await kvOf(o).set(CHAL(challenge), rec, CODE_TTL);
  if (kanal === 'email') return sendCodeMail(o, kontakt.email, code, c.firstName);
  if (kanal !== 'whatsapp') return false;
  try { const r = await WA.sendLoginTemplate(kontakt.phone, code); return !!(r && r.ok); } catch (e) { return false; }
}

/**
 * A-0465 (Markus 18.12.2026 „ja“): Kommt der Code der Handy-Anmeldung per WhatsApp nicht an (Nummer ohne WhatsApp,
 * Zustellfehler), bietet der Website-Chat an, ihn per E-Mail zu schicken. o = { challenge, clientKey }
 *  -> { ok:true, step:'code', challenge, kanal:'email', text }  (immer gleiche Antwort – verrät nicht, ob es ein
 *     Mitglied oder eine Adresse gibt) | { ok:false, error, text } (Challenge abgelaufen/unbekannt, zu viele Versuche)
 * Der Code geht NUR an die in Magicline HINTERLEGTE E-Mail des Mitglieds, nie an eine eingegebene; einmal je Challenge,
 * nur für die Handy-Anmeldung (nicht fürs Erneuern). Mehrere Mitglieder an der Nummer: nur wenn genau EINES eine
 * E-Mail-Adresse hat – dann gilt die Challenge ab jetzt nur noch für dieses Konto; sonst still nichts (Text nennt den
 * anderen Weg). Neuer Code, alter WhatsApp-Code ist damit ungültig.
 */
const MAIL_TEXT = 'Wenn zu deiner Nummer eine E-Mail-Adresse bei uns hinterlegt ist, ist jetzt ein neuer 6-stelliger Code dorthin unterwegs. Er gilt 10 Minuten. Kommt nichts an: „Andere Möglichkeit“ (E-Mail + Geburtsdatum) oder ruf uns an: 0651 308524.';
async function mailCode(o) {
  o = o || {}; const KV = kvOf(o); const M = mOf(o);
  const ch = String(o.challenge || '');
  const bad = { ok: false, error: 'code', text: 'Der Code ist abgelaufen. Bitte fordere einen neuen an.' };
  if (!TOKEN_RE.test(ch)) return bad;
  if (!(await hit(o, 'chatauth:mail:' + String(o.clientKey || 'x').slice(0, 64), 3, 1800))) return ZU_VIELE;
  const rec = await KV.getJSON(CHAL(ch));
  if (!rec || nowOf(o) > rec.exp) return bad;
  const antwort = { ok: true, step: 'code', challenge: ch, kanal: 'email', text: MAIL_TEXT };
  if (rec.mail) return antwort;                                   // schon einmal per Mail – nicht erneut
  const ttl = () => Math.max(1, Math.ceil((rec.exp - nowOf(o)) / 1000));
  rec.mail = 1;
  if (rec.none || rec.k !== 'whatsapp' || !rec.p || rec.s) { await KV.set(CHAL(ch), rec, ttl()); return antwort; }
  const ids = rec.m ? [{ m: rec.m, fn: rec.fn }] : (Array.isArray(rec.ms) ? rec.ms.map((x) => ({ m: x.m, fn: x.fn })) : []);
  const mitMail = [];
  for (const x of ids) {
    let c = null; try { c = await M.getMember(x.m); } catch (e) {}
    const mail = c && c.email ? String(c.email).trim() : '';
    if (mail) mitMail.push({ m: String(x.m), fn: String(x.fn || (c && c.firstName) || '').slice(0, 40), mail: mail });
  }
  if (mitMail.length !== 1 || !(await hit(o, 'chatauth:to:' + mitMail[0].m, 5, 1800))) { await KV.set(CHAL(ch), rec, ttl()); return antwort; }
  const t = mitMail[0];
  const code = String((o && o.code) || crypto.randomInt(100000, 1000000));
  // ohne p: die Sitzung gilt als E-Mail-Anmeldung, „Erneuern“ geht dann auch per E-Mail (nicht an die Nummer ohne WhatsApp)
  const neu = { m: t.m, fn: t.fn, h: sha(code), exp: nowOf(o) + CODE_TTL * 1000, tries: 0, k: 'email', mail: 1 };
  await KV.set(CHAL(ch), neu, CODE_TTL);
  await sendCodeMail(o, t.mail, code, t.fn);
  return antwort;
}

/**
 * Schritt 2. o = { challenge, code, clientKey } -> { ok, token, firstName, expiresAt, level } | { ok:false, error, text }
 * Gehört die Challenge zu einer bestehenden Sitzung (Erneuern), wird deren „frisch“-Zeit gesetzt.
 */
async function verifyCode(o) {
  o = o || {}; const KV = kvOf(o);
  const ch = String(o.challenge || ''), code = String(o.code || '').trim();
  const bad = { ok: false, error: 'code', text: 'Der Code stimmt nicht oder ist abgelaufen. Bitte fordere einen neuen an.' };
  if (!TOKEN_RE.test(ch) || !/^\d{6}$/.test(code)) return bad;
  if (!(await hit(o, 'chatauth:ver:' + String(o.clientKey || 'x').slice(0, 64), 30, 600))) return { ok: false, error: 'zu_viele', text: 'Zu viele Versuche. Bitte versuch es in ein paar Minuten nochmal.' };
  const rec = await KV.getJSON(CHAL(ch));
  if (!rec || rec.none || nowOf(o) > rec.exp) { if (rec) await KV.del(CHAL(ch)); return bad; }
  rec.tries = (rec.tries || 0) + 1;
  if (rec.tries > MAX_TRIES) { await KV.del(CHAL(ch)); return { ok: false, error: 'versuche', text: 'Zu viele Fehlversuche. Bitte fordere einen neuen Code an.' }; }
  if (sha(code) !== rec.h) {
    await KV.set(CHAL(ch), rec, Math.max(1, Math.ceil((rec.exp - nowOf(o)) / 1000)));
    return { ok: false, error: 'code', text: 'Der Code stimmt nicht. Noch ' + Math.max(0, MAX_TRIES - rec.tries) + ' Versuche.' };
  }
  await KV.del(CHAL(ch));
  if (Array.isArray(rec.ms) && !rec.s) {         // A-0449: mehrere Mitglieder an der Nummer -> erst jetzt Auswahl zeigen
    const opts = auswahlOptionen(rec.ms);
    await KV.set(SEL(ch), { o: opts, p: rec.p, exp: nowOf(o) + SEL_TTL * 1000 }, SEL_TTL);
    return { ok: true, step: 'auswahl', challenge: ch, optionen: opts.map((p) => ({ wahl: p.w, text: p.text })), text: 'Unter dieser Nummer sind mehrere Mitglieder eingetragen. Wer bist du?' };
  }
  if (rec.s) {                                   // Erneuern: bestehende Sitzung wird wieder „frisch“
    const key = 'chatsess:' + rec.s; const s = await KV.getJSON(key);
    if (!s || String(s.m) !== String(rec.m)) return bad;
    s.fresh = nowOf(o); s.lv = 'code';
    await KV.set(key, s, Math.max(1, Math.ceil((s.at + SESSION_DAYS() * 86400000 - nowOf(o)) / 1000)));
    return { ok: true, erneuert: true, firstName: s.fn, expiresAt: s.at + SESSION_DAYS() * 86400000, level: 'code' };
  }
  const s = await openSession(o, rec.m, 'code', rec.fn, rec.k, rec.p);
  return s ? { ok: true, token: s.token, firstName: s.firstName, expiresAt: s.expiresAt, level: 'code' } : bad;
}

// Sitzung lesen. -> { ok, memberId, firstName, level, fresh, expiresAt } | { ok:false }
async function getSession(o) {
  const token = String((o && o.token) || '');
  if (!TOKEN_RE.test(token)) return { ok: false };
  const s = await kvOf(o).getJSON(SESS(token));
  if (!s || !s.m) return { ok: false };
  const exp = s.at + SESSION_DAYS() * 86400000;
  if (nowOf(o) > exp) { await kvOf(o).del(SESS(token)); return { ok: false }; }
  return { ok: true, memberId: s.m, firstName: s.fn || '', kanal: s.k || 'whatsapp', nummer: s.p || null, level: s.lv || 'wissen', fresh: s.lv === 'code' && s.fresh > 0 && nowOf(o) - s.fresh < FRESH_MS(), expiresAt: exp };
}

async function logout(o) {
  const token = String((o && o.token) || '');
  if (TOKEN_RE.test(token)) await kvOf(o).del(SESS(token));
  return { ok: true };
}

// Frischen Code anfordern (Sitzung bleibt, wird nach Eingabe wieder frisch). Nur Code-Sitzungen.
async function startRenew(o) {
  const s = await getSession(o);
  if (!s.ok) return { ok: false, error: 'sitzung', text: 'Bitte melde dich neu an.' };
  if (s.level !== 'code') return { ok: false, error: 'stufe', text: 'Für diese Aktion ist die Anmeldung mit Code nötig.' };
  if (!(await hit(o, 'chatauth:renew:' + s.memberId, 5, 1800))) return { ok: false, error: 'zu_viele', text: 'Zu viele Versuche. Bitte versuch es später nochmal.' };
  const M = mOf(o);
  const c = await M.getMember(s.memberId).catch(() => null);
  if (!c) return { ok: false, error: 'angaben', text: GENERIC.text };
  c.id = c.id != null ? c.id : s.memberId;
  const challenge = newToken();
  if (!(await hit(o, 'chatauth:to:' + s.memberId, 5, 1800))) return { ok: false, error: 'zu_viele', text: 'Zu viele Versuche. Bitte versuch es später nochmal.' };
  await sendCode(o, challenge, c, sha(String(o.token)), s.nummer ? 'whatsapp' : s.kanal, s.nummer);
  if (s.nummer) return { ok: true, step: 'code', challenge: challenge, kanal: 'whatsapp', text: 'Zur Sicherheit schicke ich dir einen neuen Code per WhatsApp an deine Nummer.' };
  return { ok: true, step: 'code', challenge: challenge, kanal: s.kanal, text: s.kanal === 'email' ? 'Zur Sicherheit schicke ich dir einen neuen Code per E-Mail an die hinterlegte Adresse.' : 'Zur Sicherheit schicke ich dir einen neuen Code per WhatsApp an die hinterlegte Nummer.' };
}

/**
 * A-0443 · Übergabe aus dem Mitgliederportal: Das angemeldete Portal holt (Bearer-Sitzung, api/member/chat-handover)
 * einen Einmal-Schlüssel – 256 Bit Zufall, 2 Minuten, einmal einlösbar, in KV nur als Hash. Der Chat-Dienst löst ihn
 * signiert ein (api/chat-auth aktion „portal“) und bekommt eine normale Chat-Sitzung (Stufe „portal“: Teilnahme-/
 * Mitgliedschaftsbestätigung ja, Vertragskopie und Einmal-Link nur nach Code wie bisher). Der Browser trägt nie
 * Mitgliedsnummer oder Namen als Beweis – nur den Zufallswert.
 */
const HANDOVER_TTL = 120;
const HO = (t) => 'chatho:' + sha(t);
async function issueHandover(o) {
  o = o || {};
  if (o.memberId == null || !kvOf(o).available()) return null;
  if (!(await hit(o, 'chatauth:hoi:' + o.memberId, 30, 3600))) return null;
  const token = newToken(); const t = nowOf(o);
  const ok = await kvOf(o).set(HO(token), { m: String(o.memberId), fn: String(o.firstName || '').slice(0, 40), exp: t + HANDOVER_TTL * 1000 }, HANDOVER_TTL);
  return ok ? { token: token, expiresAt: t + HANDOVER_TTL * 1000 } : null;
}
async function redeemHandover(o) {
  o = o || {}; const KV = kvOf(o);
  const bad = { ok: false, error: 'uebergabe', text: 'Die Anmeldung aus dem Mitgliederbereich ist abgelaufen. Lade die Seite bitte neu.' };
  const u = String(o.uebergabe || '');
  if (!TOKEN_RE.test(u)) return bad;
  if (!(await hit(o, 'chatauth:hor:' + String(o.clientKey || 'x').slice(0, 64), 30, 600))) return { ok: false, error: 'zu_viele', text: 'Zu viele Versuche. Bitte versuch es in ein paar Minuten nochmal.' };
  const rec = await KV.getJSON(HO(u));
  await KV.del(HO(u));                            // einmalig – auch bei Fehlern sofort verbraucht
  if (!rec || !rec.m || nowOf(o) > rec.exp) return bad;
  const s = await openSession(o, rec.m, 'portal', rec.fn, 'whatsapp');
  return s ? { ok: true, token: s.token, firstName: s.firstName, expiresAt: s.expiresAt, level: 'portal' } : bad;
}

const FAIL_TEXT = {
  no_attendance: 'Für den Zeitraum finde ich keine Trainingstage – deshalb kann ich keine Teilnahmebestätigung ausstellen. Nenn mir gern einen anderen Zeitraum, z. B. „letztes Jahr“.',
  no_contract: 'Zu deiner Anmeldung finde ich gerade keinen Vertrag. Das Team schaut gern nach.',
  no_document: 'Für deinen Vertrag liegt kein digitales Dokument vor. Das Team schickt ihn dir gern zu.',
};

/**
 * Dokument im Chat. o = { token, kind, text?|range? } -> { ok, url, filename, summary, expiresAt }
 *   | { ok:false, needFresh:true } (Vertragskopie ohne frischen Code) | { ok:false, error, text }
 * Kein Versand an irgendeine Adresse: der Chat zeigt nur einen Download-Knopf mit Kurzzeit-Link (10 Min).
 */
async function document(o) {
  o = o || {};
  const s = await getSession(o);
  if (!s.ok) return { ok: false, error: 'sitzung', text: 'Deine Anmeldung ist abgelaufen. Bitte melde dich neu an.' };
  if (KINDS_CHAT.indexOf(o.kind) < 0) return { ok: false, error: 'art', text: 'Dieses Dokument kann ich hier nicht ausstellen.' };
  if (o.kind === 'contract') {
    if (s.level !== 'code') return { ok: false, error: 'stufe', text: 'Die Vertragskopie gibt es nur nach der Anmeldung mit Code.' };
    if (!s.fresh) return { ok: false, needFresh: true, text: 'Für die Vertragskopie bestätige ich dich kurz noch einmal mit einem frischen Code.' };
  }
  if (!(await hit(o, 'chatauth:doc:' + s.memberId, 20, 3600))) return { ok: false, error: 'zu_viele', text: 'Du hast gerade sehr viele Dokumente angefordert. Bitte versuch es später nochmal.' };
  const WD = o.WD || require('./waDoc');
  const range = o.range || (o.kind === 'attendance' ? WD.parseRange(String(o.text || '').slice(0, 200), nowOf(o)) : undefined);   // Zeitraum aus dem Chat-Text („für 2025“), sonst letzte 12 Monate
  const built = await WD.buildDoc({ memberId: s.memberId, kind: o.kind, range: range, M: o.M, A: o.A, loadMagicline: o.loadMagicline, loadMyWellness: o.loadMyWellness, fetch: o.fetch, now: nowOf(o) });
  if (!built.ok) return { ok: false, error: built.error, text: FAIL_TEXT[built.error] || 'Das Dokument kann ich dir gerade nicht ausstellen. Versuch es gleich nochmal oder schreib dem Team.' };
  const link = await WD.issueLink({ pdf: built.pdf, kind: built.kind, filename: built.filename, KV: o.KV, multi: true });
  if (!link.ok) return { ok: false, error: link.error, text: 'Das Dokument kann ich dir gerade nicht bereitstellen. Versuch es gleich nochmal.' };
  return { ok: true, url: link.url, filename: built.filename, summary: built.summary, kind: built.kind, expiresAt: link.expiresAt };
}

/**
 * Angemeldeter Link in den Mitgliederbereich. o = { token, screen? } -> { ok, url, expiresAt }
 * Einmalig (wird erst beim Einlösen per login-magic verbraucht – Link-Vorschauen durch Messenger/Scanner zählen nicht),
 * 30 Minuten, an das Mitglied gebunden, nur Zufallswert in der URL. Nur nach Code-Anmeldung.
 */
async function personalLink(o) {
  o = o || {};
  const s = await getSession(o);
  if (!s.ok) return { ok: false, error: 'sitzung', text: 'Deine Anmeldung ist abgelaufen. Bitte melde dich neu an.' };
  if (s.level !== 'code') return { ok: false, error: 'stufe', text: 'Den Link in den Mitgliederbereich gibt es nur nach der Anmeldung mit Code.' };
  const link = await memberLinkOnce(s.memberId, o.screen, o);
  if (!link) return { ok: false, error: 'link', text: 'Den Link kann ich gerade nicht erstellen. Versuch es gleich nochmal.' };
  return { ok: true, url: link.url, expiresAt: link.expiresAt };
}

// Einmal-Link (30 Min) – auch für WhatsApp nutzbar (lib/magic.memberLink hat die 14-Tage-Mehrfach-Variante für Mails).
async function memberLinkOnce(memberId, screen, o) {
  if (memberId == null) return null;
  const M = mOf(o);
  if (!M.hasStore && !(o && o.M)) return null;
  const go = SCREENS[screen] && screen !== 'home' ? screen : '';
  const t = nowOf(o);
  const token = crypto.randomBytes(24).toString('hex');
  try { await M.mlinkSave(token, { id: memberId, exp: t + LINK_TTL * 1000, src: 'chat' }, LINK_TTL); } catch (e) { return null; }
  return { url: PUBLIC_BASE() + '/?mlt=' + token + (go ? '&go=' + go : ''), expiresAt: t + LINK_TTL * 1000 };
}

// WhatsApp: ist die Bestätigung frisch genug für sensible Daten (Vertragskopie)? ver = WAAuth.getVerified(phone)
function waFresh(ver, now) {
  return !!(ver && ver.verifiedAt && (now || Date.now()) - ver.verifiedAt < FRESH_MS());
}

// WhatsApp: „Link zum Mitgliederbereich“ -> angemeldeter Einmal-Link (Nummer wurde vom Webhook dem Mitglied zugeordnet)
const WA_LINK_RX = /(link|zugang)\s+(zum|zu\s+meinem|in\s+den|f[üu]r\s+den)\s+(mitglieder\w*|konto|bereich)|mitglieder\w*\s+(\S+\s+)?([öo]ffnen|link)|\b(einloggen|anmelde-?link|login-?link)\b/i;
function waLinkWant(text) { return WA_LINK_RX.test(String(text || '')); }
async function waLinkReply(memberId, o) {
  const l = await memberLinkOnce(memberId, 'home', o);
  if (!l) return { ok: false, text: 'Den Link kann ich dir gerade nicht erstellen. Versuch es gleich nochmal oder schreib „Team“.' };
  return { ok: true, text: 'Hier ist dein persönlicher Link in den Mitgliederbereich – damit bist du direkt angemeldet:\n' + l.url + '\nEr gilt 30 Minuten und lässt sich einmal öffnen. Danach schreib mir einfach nochmal „Link zum Mitgliederbereich“.' };
}

module.exports = { mailCode, MAIL_TEXT, chooseMember, canonPhone, issueHandover, redeemHandover, HANDOVER_TTL, waLinkWant, waLinkReply, startLogin, verifyCode, getSession, logout, startRenew, document, personalLink, memberLinkOnce, waFresh, mode, TOKEN_RE, SESSION_DAYS, FRESH_MS, LINK_TTL, KINDS_CHAT };
