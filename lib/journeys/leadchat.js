'use strict';

/**
 * Lena Journeys – Interessenten-Gespräch auf WhatsApp („Antwort in Sekunden").
 * -----------------------------------------------------------------------------
 * leadTurn({ provider, memberId, vorgang, msg, firstContact, unknown })
 *   -> { handled } – handled:false heißt: Lead-KI aus -> der Webhook macht wie bisher weiter.
 *
 *   1. Nachricht still im Vorgang (kein Team-Alarm je Nachricht; nur beim ersten Kontakt)
 *   2. bestehende Lead-Automatik (KI-Hinweis, Name/E-Mail erkennen, Magicline-Lead) –
 *      ohne feste Begrüßung, die übernimmt jetzt der Agent
 *   3. Lead-Datensatz + Lead-Journey (Nachfassen, Erinnerungen)
 *   4. Lena-Lead-Agent antwortet: Ziel, Erfahrung, Tageszeit -> freie Termine -> Buchung
 *      mit ausdrücklicher Bestätigung (Risiko MEDIUM)
 *   5. Nach der Buchung EINMAL die Frage nach Tipps/Angeboten (Einwilligung „marketing",
 *      Ja/Nein wird in lib/journeys/inbound deterministisch ausgewertet – nicht vom Modell)
 * Kann die KI nicht antworten, gilt der alte Weg: feste Begrüßung + Team übernimmt.
 */

const Phone = require('../phone');
const Config = require('./config');
const Store = require('./store');

// Begleitung (A-0382): Knopftitel höchstens 20 Zeichen (WhatsApp-Quick-Reply).
const COMPANION_TEXT = 'Übrigens: Zum Probetraining darfst du gern jemanden mitbringen. Möchtest du jemanden mitbringen?';
const COMPANION_YES = 'Ja, jemand kommt mit';
const COMPANION_NO = 'Nein danke';
const ASK_TEXT = 'Noch eine kurze Frage: Darf ich dir nach dem Probetraining hier ab und zu Tipps und Angebote schicken? Höchstens zwei Nachrichten pro Woche, Abmeldung jederzeit mit STOP.';

function log(o) { try { console.log('[journeys]', JSON.stringify(o)); } catch (e) {} }
function firstNameOf(n) { const f = String(n || '').trim().split(/\s+/)[0] || ''; return /^[A-Za-zÄÖÜäöüß'’-]{2,24}$/.test(f) ? f : null; }

async function active() {
  if (process.env.JOURNEYS_LEAD_AI === '0') return false;
  if (!(await Config.journeyOn('lead'))) return false;
  try { if (!require('../ai').hasAI) return false; } catch (e) { return false; }
  try { if (!require('../whatsapp').hasWhatsApp) return false; } catch (e) { return false; }
  return true;
}

// Läuft zu dieser Nummer ein Interessenten-Gespräch? (auch wenn die Nummer schon einem
// Magicline-Lead-Kunden zugeordnet ist – der Webhook hielte ihn sonst für ein Mitglied)
async function isLeadConversation(phone) {
  if (!Config.on()) return false;
  if (!Config.aiAllowedFor(phone)) return false;        // Pilot: fremde Nummern gehen den bisherigen Weg
  const subj = await Store.forPhone(phone);
  if (!subj || !Store.isLeadId(subj)) return false;
  const st = await Store.load(subj);
  return !!(st && !st.facts.wonAt);
}

// A-0426: Wer als Interessent anfing und inzwischen Mitglied ist (Vertrag NACH dem ersten WhatsApp-
// Kontakt, Magicline-Webhooks kommen nicht an), blieb sonst für immer im Interessenten-Weg („kein Zugriff
// auf Mitgliedsdaten"). Der Webhook ruft das für erkannte Mitglieder mit laufendem Vertrag: Lead-Journey
// als gewonnen schließen (keine Interessenten-Nachrichten mehr). Die Nummer wird bewusst NICHT aufs
// Mitglied umgehängt – das macht der Mitglieder-Durchlauf selbst, sonst startet hier ungewollt Versand.
async function closeForMember(phone) {
  const subj = await Store.forPhone(phone);
  if (!subj || !Store.isLeadId(subj)) return { closed: false };
  const st = await Store.load(subj);
  if (!st || st.facts.wonAt) return { closed: false, leadId: subj };
  const at = Date.now();
  st.facts.wonAt = at;
  try { require('./engine').exitRun(st, 'lead', 'won', at); } catch (e) {}
  await Store.save(st);
  try { await Store.unschedule(st.subj); } catch (e) {}
  return { closed: true, leadId: subj };
}

function historyOf(v) {
  const msgs = ((v && v.messages) || []).filter((m) => m && (m.from === 'member' || m.from === 'team') && m.text);
  // die gerade eingegangene Nachricht ist die Eingabe, nicht Teil der Historie
  const hist = msgs.slice(0, -1).slice(-20);
  return hist.map((m) => ({ role: m.from === 'team' ? 'assistant' : 'user', text: String(m.text).slice(0, 800) }));
}

function leadInfo(st, lead) {
  const f = (st && st.facts) || {};
  const bits = [];
  const name = (lead && lead.name && !/^\+?\d+$/.test(lead.name)) ? lead.name : null;
  if (name) bits.push('Name ' + name);
  if (f.profile && f.profile.goal) bits.push('Ziel ' + f.profile.goal);
  if (f.profile && f.profile.exp) bits.push('Erfahrung ' + f.profile.exp);
  if (f.profile && f.profile.daypart) bits.push('Tageszeit ' + f.profile.daypart);
  if (f.trialAt && !f.trialCancelledAt) {
    try { bits.push('Probetraining ist bereits gebucht für ' + require('../trialBooking').label(new Date(f.trialAt).toISOString()) + ' Uhr – nicht erneut buchen'); } catch (e) {}
  }
  if (f.companions && f.companions.length) bits.push('Begleitung bereits angemeldet: ' + f.companions.join(', ') + ' – nicht erneut anbieten');
  return bits.join('; ');
}

async function logBot(memberId, vorgangId, text, providerId) {
  try {
    const Inbox = require('../inbox');
    const v = await Inbox.get(memberId, vorgangId); if (!v) return;
    const at = Date.now();
    v.messages = v.messages || [];
    v.messages.push({ from: 'team', text: String(text || '').slice(0, 4000), at: at, author: 'Lena', ch: 'whatsapp', st: 'sent' });
    v.updatedAt = at;
    await Inbox.save(memberId, v);
    if (providerId) { try { await require('../receipts').track(providerId, { m: memberId, v: vorgangId, at: at }); } catch (e) {} }
  } catch (e) {}
}

async function sendOut(phone, text, buttons) {
  const WA = require('../whatsapp');
  let r = null;
  if (buttons && Array.isArray(buttons.options) && (buttons.options.length >= 2 || (buttons.options.length === 1 && buttons.options[0] && buttons.options[0].id === 'menu:open')) && WA.hasWaButtons) {   // A-0475: auch nur „☰ Menü“
    try { r = await WA.sendButtons(phone, buttons); } catch (e) { r = null; }
    if (r && r.ok !== false) return r;
  }
  try { r = await WA.sendText(phone, text); } catch (e) { r = null; }
  return r && r.ok !== false ? r : null;
}

async function askMarketing(phone, memberId, v, lead) {
  try {
    await require('./inbound').ask(phone, ['marketing'], 'lead_booking', lead && lead.id);
    const s2 = await sendOut(phone, ASK_TEXT + '\n\n1) Ja, gern\n2) Nein, danke', { body: ASK_TEXT, options: [{ id: 'jr:ask:yes', title: 'Ja, gern' }, { id: 'jr:ask:no', title: 'Nein, danke' }] });
    await logBot(memberId, v.id, ASK_TEXT, s2 && s2.id);
  } catch (e) {}
}

/**
 * A-0596: Kommt jemand mit? → persönlicher Link als Antwort (Schalter WA_BEGLEITUNG_LINK). null = nicht zuständig, alles wie bisher.
 * Danach die zurückgestellte Frage (Tipps/Angebote bzw. Vorab-Fragen), genau wie nach der Anmeldung im Chat.
 */
async function begleitungLink(o) {
  const L = require('./companionLink'); const { phone, msg, lead, memberId, v } = o; const f = (o.st && o.st.facts) || {};
  if (!L.fuer(phone) || !f.trialAt || f.trialCancelledAt || f.trialAt <= Date.now()) return null;
  const offen = !!f.companionAsked && !f.companionAnswered;
  const a = L.antwort(msg, f);
  if (a === 'nein') { await merkeAntwort(lead, 'nein'); return null; }          // Lena antwortet normal, Schritt 5b fragt danach weiter
  if (a !== 'ja' && !L.willBegleitung(msg.text)) return null;
  const wer = { phone: phone, trialAt: f.trialAt };
  const r = await L.anfordern(Object.assign({ quelle: 'chat', vorname: firstNameOf((lead && lead.name) || msg.name), cid: lead && lead.customerId, email: lead && lead.email, inboxId: memberId, vorgangId: v.id }, wer));
  if (!r.ok || !r.text) return null;
  const s = await sendOut(phone, require('../waFormat').toWhatsApp(r.text));
  if (!s) { if (r.status === 'gesendet') await L.zuruecknehmen(wer); return null; }
  await logBot(memberId, v.id, r.text, s.id);
  await merkeAntwort(lead, 'ja');
  log({ ev: 'lead_begleitung_link', status: r.status });
  if (offen) {
    try {
      const st = lead && await Store.load(lead.id);
      if (st && st.facts.mktDeferred) { st.facts.mktDeferred = false; await Store.save(st); await askMarketing(phone, memberId, v, lead); }
      else await require('../waPtVorab').nachFrage(phone, memberId, v.id);
    } catch (e) {}
  }
  return { handled: true, ai: false, begleitung: r.status };
}
async function merkeAntwort(lead, wert) {
  if (!lead) return;
  try { const st = await Store.load(lead.id); if (st && st.facts) { st.facts.companionAnswered = wert; await Store.save(st); } } catch (e) {}
}

async function leadTurn(o) {
  o = o || {};
  if (!(await active())) return { handled: false };
  const msg = o.msg || {};
  const phone = Phone.canon(msg.from);
  if (!phone || !o.vorgang) return { handled: false };
  // Pilot: Die KI antwortet nur, wo auch gesendet werden dürfte (Testnummern bzw.
  // Echtbetrieb). Sonst bleibt alles beim bisherigen Weg – keine KI, keine Buchung.
  if (!Config.aiAllowedFor(phone)) return { handled: false, reason: 'pilot' };
  const Inbox = require('../inbox');
  const LF = require('../leadflow');
  let memberId = String(o.memberId), v = o.vorgang;

  // 1. still protokollieren
  try { await Inbox.reply(memberId, v.id, msg.text || '', null, { notifyTeam: false, voice: !!msg.voice, media: msg.voice ? msg.media : undefined }); } catch (e) {}

  // 2. bestehende Lead-Automatik (KI-Hinweis, Magicline-Lead bei Name + E-Mail)
  try {
    if (o.unknown) {
      const fresh = await Inbox.get(memberId, v.id);
      const res = await LF.onLeadMessage({ memberId: memberId, vorgang: fresh || v, phone: msg.from, profileName: msg.name, firstContact: o.firstContact, noIntro: true });
      if (res && res.vorgang && res.customerId != null) { memberId = String(res.customerId); v = res.vorgang; }
    } else {
      await require('../waIntro').discloseOnce(msg.from);
    }
  } catch (e) {}

  // 3. Lead + Journey
  let lead = null, st = null;
  try {
    lead = await LF.getLeadByPhone(phone);
    if (!lead) lead = await LF.recordLead({ phone: phone, name: msg.name || null, source: 'whatsapp' });
    if (lead) st = await require('./hooks').onLeadContact({ leadId: lead.id, phone: phone, firstName: firstNameOf(msg.name), inbox: memberId, source: 'whatsapp' });
  } catch (e) {}
  if (o.firstContact) { try { await Inbox.alertTeam(memberId, v.id, { code: 'neu_kontakt', notiz: 'Neuer Interessent auf WhatsApp' }); } catch (e) {} }

  // 3a. A-0596 Begleitung per Link: „Ja, jemand kommt mit“ bzw. „ich bringe eine Freundin mit“ → fester Weg ohne Modell, eine Antwort mit Link.
  try { const b = await begleitungLink({ phone, msg, st, lead, memberId, v }); if (b) return b; } catch (e) { log({ ev: 'lead_begleitung_error', name: String(e && e.name) }); }

  // 3b. A-0475 Lena-Menü (Schalter WA_MENUE / WA_MENUE_NUR): Menü-Knopf, Stichwort oder Menüpunkt → fester Weg ohne Modell.
  //     Probetraining gebucht → Gast-Menü, sonst Interessenten-Menü. „weiter“-Punkte gehen als fester Satz an den Lead-Agenten.
  let text = msg.text || '';
  const LM = require('../lenaMenue');
  const menueAn = LM.fuer(phone);
  const fx = (st && st.facts) || {};
  const gast = fx.trialAt && !fx.trialCancelledAt ? { at: fx.trialAt } : null;
  if (menueAn) {
    try {
      const typ = await LM.typ({ lead: true, gast: gast });
      const e = await LM.erkenne({ text: text, payload: msg.payload || '' }, typ, 'p' + phone);
      if (e) {
        log({ ev: 'lead_menue', punkt: e.punkt, wie: e.wie, typ: typ });
        try { await require('../opsStat').bump('wa_menue_' + e.punkt); } catch (e2) {}
        const a = await LM.ausfuehren(e.punkt, { typ: typ, gast: gast });
        const Fmt = require('../waFormat');
        if (a.art === 'menue') {
          const n = a.nachricht; const s0 = await sendOut(phone, n.nummeriert, { body: n.body, options: n.options, content: n.content });
          await logBot(memberId, v.id, n.nummeriert, s0 && s0.id); await LM.gezeigtMerken('p' + phone, n.typ);
          return { handled: true, ai: false, menue: e.punkt };
        }
        if (a.art === 'auswahl') {
          const nt = a.body + '\n\n' + a.options.map(function (o, i) { return (i + 1) + ') ' + o.title; }).join('\n');
          const s1 = await sendOut(phone, Fmt.toWhatsApp(nt), { body: Fmt.toWhatsApp(a.body), options: a.options });
          await logBot(memberId, v.id, nt, s1 && s1.id);
          return { handled: true, ai: false, menue: e.punkt };
        }
        if (a.art === 'team') { try { await Inbox.alertTeam(memberId, v.id, { code: 'mensch', notiz: 'Menü „Mit dem Team sprechen“' }); } catch (e2) {} }
        if (a.art === 'text' || a.art === 'team') {
          const s2 = await sendOut(phone, Fmt.toWhatsApp(a.text), a.menue ? { body: Fmt.toWhatsApp(a.text), options: [LM.KNOPF] } : undefined);   // A-0494: auch feste Texte mit „☰ Menü“
          await logBot(memberId, v.id, a.text, s2 && s2.id);
          return { handled: true, ai: false, menue: e.punkt };
        }
        if (a.art === 'weiter' && a.text) { text = a.text; try { await LM.naechsteMitMenue('p' + phone); } catch (e2) {} }
      }
    } catch (e) { log({ ev: 'lead_menue_error', name: String(e && e.name) }); }
  }

  // 4. Lena-Lead-Agent
  let fresh = null; try { fresh = await Inbox.get(memberId, v.id); } catch (e) {}
  let r = null;
  try {
    r = await require('../finn/channels').whatsappLead({ phone: phone, text: text, history: historyOf(fresh || v), vorgangId: v.id, inboxId: memberId, leadInfo: leadInfo(st, lead) });
  } catch (e) { r = { handled: false, error: 'exception' }; }
  if (!r || !r.handled || !r.text) {
    // alter Weg: feste Begrüßung beim ersten Kontakt, Team übernimmt
    if (o.firstContact) { const t = LF.leadIntro(msg.name); const s = await sendOut(phone, t); if (s) await logBot(memberId, v.id, t, s.id); }
    try { await Inbox.alertTeam(memberId, v.id, { code: 'fehler', notiz: 'Lena konnte dem Interessenten nicht antworten' }); } catch (e) {}
    log({ ev: 'lead_turn', ai: false, err: r && r.error ? String(r.error).slice(0, 20) : null });
    return { handled: true, ai: false };
  }
  { const Fmt = require('../waFormat'); r.text = Fmt.toWhatsApp(r.text); if (r.buttons && r.buttons.body) r.buttons.body = Fmt.toWhatsApp(r.buttons.body); }   // A-0384
  // A-0475: Menü-Knopf an die Antwort (2 Knöpfe + Menü, 3–4 → Liste, ohne Rückfrage nur „☰ Menü“ im Takt); Interessent schreibt gerade → Fenster offen
  if (menueAn) {
    try {
      const mm = await LM.anhaengen(r.buttons && Array.isArray(r.buttons.options) ? r.buttons.options : [], { key: 'p' + phone, fensterOffen: true });
      if (mm) { r.buttons = { body: (r.buttons && r.buttons.body) || r.text, options: mm.options }; log({ ev: 'lead_menue_knopf', art: mm.art }); }
    } catch (e) {}
  }
  const sent = await sendOut(phone, r.text, r.buttons);
  await logBot(memberId, v.id, r.text, sent && sent.id);

  // 5. nach der Buchung: Begleitung anbieten (A-0382, nur mit WA_BEGLEITUNG=1) – DANACH einmal nach Tipps/Angeboten fragen.
  //    Nie beide Fragen zugleich: ein bloßes „Ja“ würde sonst die Werbe-Einwilligung erteilen.
  let compOn = false; try { compOn = require('./companion').enabled() || require('./companionLink').fuer(phone); } catch (e) {}
  if (r.done && r.tool === 'book_trial' && r.data && compOn && r.data.booked) {
    try {
      const s3 = await sendOut(phone, COMPANION_TEXT + '\n\n1) ' + COMPANION_YES + '\n2) ' + COMPANION_NO, { body: COMPANION_TEXT, options: [{ id: 'jr:comp:yes', title: COMPANION_YES }, { id: 'jr:comp:no', title: COMPANION_NO }] });
      await logBot(memberId, v.id, COMPANION_TEXT, s3 && s3.id);
      if (lead) { const st = await Store.load(lead.id); if (st) { st.facts.companionAsked = Date.now(); st.facts.companionAnswered = null; st.facts.mktDeferred = !!r.data.askMarketing; await Store.save(st); } }
    } catch (e) {}
  } else if (r.done && r.tool === 'book_trial' && r.data && r.data.askMarketing) {
    await askMarketing(phone, memberId, v, lead);
  } else if (r.done && r.tool === 'book_trial' && r.data && r.data.booked) {
    // A-0478: keine weitere Frage offen → gleich die Vorab-Fragen anbieten (sonst nach Werbe-Frage bzw. Begleitung)
    try { await require('../waPtVorab').nachFrage(phone, memberId, v.id); } catch (e) {}
  }
  // 5b. Begleitung erledigt oder abgelehnt -> jetzt die zurückgestellte Frage nach Tipps/Angeboten
  if (compOn && lead) {
    try {
      const st = await Store.load(lead.id);
      if (st && st.facts.mktDeferred && ((r.done && r.tool === 'book_companion') || (st.facts.companionAsked && /^\s*nein/i.test(String(msg.text || ''))))) {
        st.facts.mktDeferred = false; await Store.save(st);
        await askMarketing(phone, memberId, v, lead);
      } else if (st && !st.facts.mktDeferred && st.facts.companionAsked && ((r.done && r.tool === 'book_companion') || /^\s*nein/i.test(String(msg.text || '')))) {
        // A-0478: Begleitung erledigt, keine Werbe-Frage offen → Vorab-Fragen anbieten
        try { await require('../waPtVorab').nachFrage(phone, memberId, v.id); } catch (e) {}
      }
    } catch (e) {}
  }
  if (r.handoff) { try { await Inbox.alertTeam(memberId, v.id, { code: 'mensch', notiz: 'Interessent: Übergabe an Team' }); } catch (e) {} }
  log({ ev: 'lead_turn', ai: true, agent: r.agent, done: !!r.done, tool: r.tool || null });
  return { handled: true, ai: true, agent: r.agent };
}

module.exports = { leadTurn, isLeadConversation, closeForMember, active, historyOf, leadInfo, ASK_TEXT, COMPANION_TEXT, COMPANION_YES, COMPANION_NO };
