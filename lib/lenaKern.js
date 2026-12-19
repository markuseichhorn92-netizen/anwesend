'use strict';

/**
 * Ein Lena für alle Chats (A-0446) · Kern-Einstieg für Website- und Portal-Chat.
 * -----------------------------------------------------------------------------
 * Markus 18.12.2026: „Alle Chats sollen immer gleich reagieren … Jeder Chat kann immer ein Mitglied identifizieren
 * und darauf reagieren, hat alle Fragen parat, Supplements, Trainingsplanerstellung und und und."
 *
 * Statt die WhatsApp-Lena nachzubauen, läuft eine Chat-Nachricht eines ANGEMELDETEN Mitglieds durch genau denselben
 * Ablauf wie eine WhatsApp-Nachricht (lib/waAssistant.handleInbound → Selbst-Service, Dokumente, Plan-Dialog,
 * Shop-Empfehlung, Termine über die Agenten, Coach) – nur in einem Kanal-Kontext (lib/kanal), der jede Ausgabe als
 * Chat-Antwort einsammelt und NICHTS per WhatsApp/Mail/Push verschickt.
 *
 * Identität: ausschließlich die Chat-Sitzung aus lib/chatAuth (Code an hinterlegte Nummer/Adresse = Stufe „code",
 * Einmal-Schlüssel aus dem eingeloggten Mitgliederportal = Stufe „portal"). Nie eine vom Client behauptete Id.
 * Die Nachricht steht im Postfach in einem eigenen Vorgang „Website-Chat" (Team sieht alles, Team-Antworten gehen
 * dort wie bei Portal-Vorgängen per Mail/Postfach).
 *
 *   antworte({ token, text, payload, kanal })  → { ok, nachrichten: [{ text, optionen? }], vorname }
 *                                              | { ok:false, grund: 'sitzung'|'eingabe'|'aus'|'fehler' }
 */

const crypto = require('node:crypto');
const Kanal = require('./kanal');

const STUFEN = ['code', 'portal'];
const MAX_TEXT = 1000;

function an() { return process.env.LENA_KERN !== '0'; }

// Vorschau ohne echte Daten: nur mit Magicline-Attrappe und ohne Speicher-Anbindung (A-0446 Vorschau-Container).
function attrappe() {
  // nie mit dem echten Speicher (Upstash) – die Vorschau nutzt einen Ersatz-Speicher im Arbeitsspeicher
  return process.env.LENA_KERN_ATTRAPPE === '1' && process.env.MAGICLINE_MODE === 'mock'
    && !/upstash\.io/i.test(process.env.KV_REST_API_URL || '') && process.env.NODE_ENV !== 'production';
}

async function sitzung(token) {
  const CA = require('./chatAuth');
  if (!CA.TOKEN_RE.test(String(token || ''))) return null;
  if (attrappe()) return { ok: true, memberId: '1001', firstName: 'Test', level: 'code' };
  const s = await CA.getSession({ token: token });
  if (!s || !s.ok || !s.memberId || STUFEN.indexOf(s.level) < 0) return null;
  return s;
}

function webKennung(memberId) { return '999' + String(memberId).replace(/[^0-9]/g, '').slice(0, 15); }

const VORGANG_BETREFF = 'Website-Chat';
async function vorgang(memberId, snapshot) {
  const Inbox = require('./inbox');
  let list = [];
  try { list = await Inbox.list(memberId); } catch (e) {}
  const offen = (list || []).find((v) => v && v.channel === 'portal' && v.subject === VORGANG_BETREFF && v.status !== 'abgeschlossen');
  if (offen) return offen;
  return Inbox.addVorgang(memberId, {
    type: 'allgemein', channel: 'portal', subject: VORGANG_BETREFF, member: snapshot || undefined,
    systemText: 'Chat mit Lena auf der Website bzw. im Mitgliederbereich gestartet.', notifyTeam: false,
  });
}

// Anfrage, wie sie der Webhook für /api/member/coach verwenden würde (Coach-Rückfall läuft über die Live-Adresse).
function anfrage() {
  const host = String(process.env.LENA_KERN_API_HOST || 'mitglieder.fit-inn-trier.de').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return { headers: { host: host, 'x-forwarded-proto': 'https' }, method: 'POST', url: '/intern/lena' };
}

function bildAus(b) {
  if (!b || typeof b !== 'object') return null;
  try { if (!require('./waBild').on()) return null; } catch (e) { return null; }
  const mt = String(b.mediaType || '').toLowerCase();
  const d = String(b.base64 || '').replace(/^data:[^,]*,/, '');
  if (!/^image\/(jpeg|png|webp)$/.test(mt) || d.length < 100 || d.length > 950000 || !/^[A-Za-z0-9+/=]+$/.test(d)) return null;
  return { base64: d, mediaType: mt };
}

async function antworte(o) {
  o = o || {};
  if (!an()) return { ok: false, grund: 'aus' };
  const text = String(o.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  const payload = String(o.payload || '').slice(0, 80);
  // A-0472: Foto aus dem Website-/Portal-Chat (base64, im Browser verkleinert) – nur mit Schalter WA_BILDER, nur JPEG/PNG/WebP,
  // höchstens ~700 KB. Es geht nur durch den Speicher dieses Aufrufs (lib/waBild), nie in Postfach, KV oder Log.
  const bild = bildAus(o.bild);
  if (!text && !payload && !bild) return { ok: false, grund: 'eingabe' };
  const s = await sitzung(o.token);
  if (!s) return { ok: false, grund: 'sitzung' };
  const memberId = s.memberId;

  let snapshot;
  try {
    const m = await require('./members').getMember(memberId);
    if (m) snapshot = { name: ((m.firstName || '') + ' ' + (m.lastName || '')).trim(), customerNumber: m.customerNumber || null, email: m.email || null };
  } catch (e) {}
  const v = await vorgang(memberId, snapshot);
  if (!v) return { ok: false, grund: 'fehler' };

  const kanal = o.kanal === 'portal' ? 'portal' : 'web';
  // Eigene Kennung je Mitglied statt Telefonnummer (999… ist keine Ländervorwahl → nie eine echte Nummer, nie eine
  // geteilte WhatsApp-Einwilligung). Gesundheits-Einwilligung im Web wird damit getrennt von WhatsApp gefragt.
  const msg = { id: 'web:' + crypto.randomBytes(12).toString('hex'), from: webKennung(memberId), text: text || payload, payload: payload, name: s.firstName || '' };
  if (bild) msg.image = bild;
  const WAA = require('./waAssistant');
  const t0 = Date.now();
  let ctx;
  try {
    ctx = await Kanal.lauf({ kanal: kanal, memberId: String(memberId) }, () => WAA.handleInbound({ req: anfrage(), memberId: memberId, msg: msg, vorgang: v }));
  } catch (e) {
    WAA.waLog('kern_error', { name: String(e && e.name) });
    return { ok: false, grund: 'fehler' };
  }
  WAA.waLog('kern', { kanal: kanal, n: ctx.ausgabe.length, blockiert: ctx.blockiert, ms: Date.now() - t0 });
  try { await require('./opsStat').bump('kern_' + kanal); } catch (e) {}
  const nachrichten = ctx.ausgabe.length ? ctx.ausgabe
    : [{ text: 'Bei mir hakt es gerade technisch, deshalb kann ich dir das im Moment nicht sicher beantworten. Ein Kollege aus dem Team schaut drauf und meldet sich bei dir – oder du versuchst es in ein paar Minuten nochmal. 🙌' }];   // A-0468: mit Grund
  return { ok: true, nachrichten: nachrichten, vorname: s.firstName || '' };
}

// Gäste (nicht angemeldet, öffentliche Seiten): nur Funktionen OHNE Personenbezug aus demselben Kern –
// Etappe 1: Shop-Empfehlung (Supplements) mit gleichem Text, gleichen Regeln (Gesundheits-Sperre, keine Wirkversprechen).
const GAST_THEMA = [
  [/kreatin|creatin/i, 'kreatin'], [/whey|protein|eiwei/i, 'protein'], [/booster|pre.?workout/i, 'booster'],
  [/\beaa\b|amino|glutamin/i, 'aminosaeuren'], [/elektrolyt/i, 'elektrolyte'], [/magnesium/i, 'magnesium'],
  [/\bzink\b|\beisen\b|mineral/i, 'mineralstoffe'], [/kollagen/i, 'kollagen'], [/omega/i, 'omega3'], [/vitamin/i, 'vitamine'],
  [/muskelaufbau|masse ?aufbau|muskeln aufbauen/i, 'muskelaufbau'], [/schlaf|erholung|abends?\b/i, 'abend'], [/\bsets?\b/i, 'sets'],
];
async function gast(o) {
  o = o || {};
  if (!an()) return { ok: false, grund: 'aus' };
  const text = String(o.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  // A-0475 Lena-Menü für Gäste im Website-Chat (Schalter WA_MENUE_WEB=1): „Menü“ oder ein Menü-Knopf → Interessenten-Menü,
  // jeder Punkt feste Antwort ohne Modell. „Hier im Chat buchen“ u. ä. bleiben beim Website-Chat (eigene Buchung).
  try {
    const LM = require('./lenaMenue');
    if (LM.webAn() && text) {
      const e = await LM.erkenne({ text: text, payload: String(o.payload || '') }, 'lead', null);
      if (e) {
        const a = await LM.ausfuehren(e.punkt, { typ: 'lead' });
        try { await require('./opsStat').bump('kern_gast_menue_' + e.punkt); } catch (e2) {}
        if (a.art === 'menue') return { ok: true, gast: true, nachrichten: [{ text: LM.TXT.menueWeb, optionen: a.nachricht.options }] };
        if (a.art === 'auswahl') return { ok: true, gast: true, nachrichten: [{ text: a.body, optionen: a.options }] };
        if (a.art === 'text') return { ok: true, gast: true, nachrichten: [a.menue ? { text: a.text, optionen: [LM.KNOPF] } : { text: a.text }] };   // A-0494: „☰ Menü“ nach jeder festen Antwort
        if (a.art === 'team') return { ok: true, gast: true, nachrichten: [{ text: LM.TXT.teamWeb, optionen: [LM.KNOPF] }] };
      }
    }
  } catch (e) {}
  const SE = require('./waShopEmpfehlung');
  if (!text || !SE.on() || !SE.detect(text)) return { ok: false, grund: 'kein_thema' };
  const t = GAST_THEMA.find((x) => x[0].test(text));
  const r = await SE.empfehlen({ anlass: 'frage', thema: t ? t[1] : null, suche: t ? '' : text, frage: text, anzahl: 2 });
  if (!r || !r.ok || !r.antwortText) return { ok: false, grund: 'kein_thema' };
  try { await require('./opsStat').bump('kern_gast_shop'); } catch (e) {}
  return { ok: true, nachrichten: [{ text: r.antwortText }], gast: true };
}

// Signatur wie lib/chatAuth (x-lena-zeit / x-lena-signatur, HMAC-SHA256 über "<zeit>.<body>", ±5 Min).
function signaturOk(headers, raw, geheim, jetzt) {
  geheim = geheim || process.env.LENA_KERN_GEHEIMNIS || '';
  if (!geheim) return false;
  const zeit = Number(headers && headers['x-lena-zeit']);
  const sig = String((headers && headers['x-lena-signatur']) || '');
  if (!zeit || Math.abs((jetzt || Date.now()) - zeit) > 300000 || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const soll = crypto.createHmac('sha256', geheim).update(zeit + '.' + raw).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(soll), Buffer.from(sig));
}

module.exports = { antworte, gast, signaturOk, sitzung, an, attrappe, webKennung, VORGANG_BETREFF, bildAus };
