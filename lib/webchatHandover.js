'use strict';

/**
 * Übergabe Website-Chat → WhatsApp (A-0357).
 * -----------------------------------------------------------------------------
 * Im Lena-Website-Chat erzeugt der Knopf „Auf WhatsApp weiterschreiben" einen
 * Einmal-Code (LENA-7K3Q, 30 Min gültig) und öffnet WhatsApp mit diesem Code als
 * Text. Kommt die Nachricht hier an, holt diese Datei das Gespräch beim
 * Lena-Webchat-Dienst ab (signiert, Code danach verbraucht) und baut daraus den
 * Text, mit dem der normale Weg (Mitglied → WhatsApp-KI, Interessent → Lead-Agent)
 * weiterläuft – Lena weiß so, worüber vorher gesprochen wurde.
 *
 * Schalter (Vercel): WEBCHAT_HANDOVER=1, WEBCHAT_URL (z. B. https://…/lena-chat),
 * WEBCHAT_SECRET (gleich UEBERGABE_GEHEIMNIS im Dienst). Ohne Schalter: nichts.
 * Keine Personendaten im Log; je Nummer höchstens 6 Einlöse-Versuche pro Stunde.
 */

const crypto = require('crypto');

const CODE_RE = /\bLENA-([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4})\b/i;
const STANDARD_SATZ = /^[\s–—-]*hallo lena,? ich m[öo]chte unser gespr[äa]ch von der website hier weiterf[üu]hren\.?\s*$/i;

function enabled() {
  return process.env.WEBCHAT_HANDOVER === '1' && !!process.env.WEBCHAT_URL && !!process.env.WEBCHAT_SECRET;
}

function detect(text) {
  const m = CODE_RE.exec(String(text || ''));
  return m ? ('LENA-' + m[1].toUpperCase()) : null;
}

// Was der Kunde außer Code + vorausgefülltem Satz selbst geschrieben hat.
function restText(text) {
  const ohne = String(text || '').replace(CODE_RE, ' ').replace(/\s+/g, ' ').trim();
  return STANDARD_SATZ.test(ohne) || /^[\s–—-]*$/.test(ohne) ? '' : ohne.replace(/^[\s–—-]+/, '');
}

function sign(code, now, secret) {
  const zeit = String(now);
  return { zeit: zeit, signatur: crypto.createHmac('sha256', secret).update(zeit + '.' + code).digest('hex') };
}

async function fetchHandover(code, opts) {
  opts = opts || {};
  const base = String(process.env.WEBCHAT_URL || '').replace(/\/$/, '');
  const s = sign(code, opts.now || Date.now(), process.env.WEBCHAT_SECRET || '');
  const f = opts.fetch || fetch;
  const ctrl = new AbortController();
  const t = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, opts.timeoutMs || 5000);
  try {
    const r = await f(base + '/intern/uebergabe/' + encodeURIComponent(code), { headers: { 'x-lena-zeit': s.zeit, 'x-lena-signatur': s.signatur }, signal: ctrl.signal });
    const j = await r.json().catch(() => null);
    if (r.status === 200 && j && j.ok) return j;
    return { ok: false, grund: (j && j.grund) || ('http_' + r.status) };
  } catch (e) {
    return { ok: false, grund: 'nicht_erreichbar' };
  } finally { clearTimeout(t); }
}

function short(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// Text, der statt „LENA-XXXX – Hallo Lena …" in den normalen Ablauf geht.
function buildText(h, rest) {
  const kunde = (h.verlauf || []).filter((x) => x && x.rolle === 'kunde').map((x) => x.text);
  const letzte = kunde.length ? kunde[kunde.length - 1] : '';
  const zeilen = ['[Vom Website-Chat übernommen – bitte direkt daran anknüpfen, nicht neu begrüßen] ' + short(h.zusammenfassung, 400)];
  const lena = (h.verlauf || []).filter((x) => x && x.rolle === 'lena');
  if (lena.length) zeilen.push('Lenas letzte Antwort im Web-Chat: ' + short(lena[lena.length - 1].text, 300));
  zeilen.push(rest ? ('Neue Nachricht: ' + short(rest, 600)) : ('Offene Frage: ' + short(letzte || 'Hallo Lena', 600)));
  return zeilen.join('\n');
}

/**
 * msg: { from, text, … } (lib/whatsapp.parseTwilioInbound)
 * → { handled:false } ohne Code/Schalter;
 *   { handled:true, ok:true, text } Gespräch gefunden – text ersetzt msg.text;
 *   { handled:true, ok:false, grund, text } Code ungültig – text = Kundentext ohne Code (oder „Hallo Lena").
 */
async function process_(msg, opts) {
  opts = opts || {};
  const code = detect(msg && msg.text);
  if (!code || !enabled()) return { handled: false };
  const rest = restText(msg.text);
  let allowed = true;
  try { if (opts.rateLimit) allowed = await opts.rateLimit('wa-webchat:' + String(msg.from || ''), 6, 3600); } catch (e) { allowed = true; }
  if (!allowed) return { handled: true, ok: false, grund: 'limit', text: rest || 'Hallo Lena' };
  const h = await fetchHandover(code, opts);
  if (!h.ok) return { handled: true, ok: false, grund: h.grund, text: rest || 'Hallo Lena' };
  return { handled: true, ok: true, text: buildText(h, rest), projekt: h.projekt || null };
}

module.exports = { process: process_, detect, restText, buildText, fetchHandover, enabled, sign, CODE_RE };
