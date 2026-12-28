'use strict';

/**
 * Lena – Kanal-Adapter.
 * -----------------------------------------------------------------------------
 * Gemeinsames Nachrichtenformat für den Orchestrator: der Kontext (`ctx`) wird
 * IMMER serverseitig aus einer geprüften Identität gebildet – nie aus dem Client.
 *
 *   memberTurn(sess, member, body)    Web/App (Bearer-Session) – Chat, Bestätigen, Ablehnen
 *   whatsapp({ memberId, vorgang, msg, phone })  verifizierte WhatsApp-Nummer
 *   emailDraft(memberId, vorgangId, text)        eingehende Mitglieder-Mail -> Entwurf als Team-Notiz
 *   publicTurn(visitorId, body)                  Website-Besucher (Lead), nur mit FINN_PUBLIC=1
 *   teamTurn(sess, body)                         Team-Backend (Team-Guardrail, customerId als Ziel)
 *
 * Antwortform für Clients: { ok, answer, link, confirm:{id,preview,risk}, handoff, agent, traceId }
 */

const Orc = require('./orchestrator');

function agentsOn() { return process.env.FINN_AGENTS === '1'; }
function publicOn() { return process.env.FINN_PUBLIC === '1'; }

// Antwortvorschläge fürs Frontend: nur Label (+ optional App-Bereich), nie mehr.
function cleanChoices(list) {
  return (Array.isArray(list) ? list : []).slice(0, 4).map((c) => {
    const o = { label: String((c && c.label) || '').slice(0, 40) };
    if (c && c.screen && /^[a-z]+$/.test(String(c.screen))) o.screen = String(c.screen);
    return o;
  }).filter((c) => c.label);
}
function reply(r) {
  return { ok: !!r.ok, answer: r.text || '', link: r.link || null, confirm: r.confirm ? { id: r.confirm.id, preview: r.confirm.preview, risk: r.confirm.risk, expiresAt: r.confirm.expiresAt || null } : null, handoff: r.handoff || null, agent: r.agent || null, traceId: r.traceId || null, error: r.ok ? undefined : (r.error || 'failed'), blocked: !!r.blocked, done: !!r.done, declined: !!r.declined, choices: cleanChoices(r.choices) };
}

// ── Web/App ──
async function memberTurn(sess, member, body) {
  body = body || {};
  const ctx = { actor: { kind: 'member', id: String(sess.id) }, channel: 'web', securityScope: 'member', member: { firstName: member && member.firstName } };
  const convId = String(body.conversationId || ('web:' + sess.id)).slice(0, 80);
  const action = String(body.action || '');
  if (action === 'confirm') return reply(await Orc.confirm(ctx, String(body.id || ''), convId));
  if (action === 'decline') return reply(await Orc.decline(ctx, String(body.id || ''), convId));
  const history = Array.isArray(body.history) ? body.history.filter((h) => h && typeof h.text === 'string').slice(-8).map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', text: String(h.text).slice(0, 1500) })) : [];
  if (body.live) ctx.live = String(body.live).slice(0, 4000);   // nur vom Server (coach.js) gesetzt
  if (body.noHealth === true) ctx.noHealth = true;               // kann nur einschränken (WhatsApp ohne Einwilligung)
  return reply(await Orc.handle(ctx, { message: String(body.question || body.message || ''), history: history, conversationId: convId }));
}

// ── WhatsApp (an der Nummer erkanntes Mitglied, lib/waIdentity; v = Vorgang des Threads) ──
// Rückgabe { handled, text, buttons? } für lib/waAssistant.handleInbound.
// o.noHealth: ohne Gesundheits-Einwilligung (lib/waHealth) – kein Gedächtnis-Kontext.
async function whatsapp(o) {
  o = o || {};
  const v = o.vorgang || {};
  const ctx = { actor: { kind: 'member', id: String(o.memberId) }, channel: 'whatsapp', securityScope: 'member', phone: o.phone || null, vorgangId: v.id != null ? String(v.id) : null, noHealth: o.noHealth === true, convContext: o.convContext ? String(o.convContext).slice(0, 2000) : null };
  if (o.terminKontext) ctx.terminKontext = true;   // A-0571: im Gespräch wird gerade ein Termin gesucht (nur vom Server)
  if (o.live) ctx.live = String(o.live).slice(0, 4000);   // A-0470: nach Knopf-Antwort vorgeladene Mitgliedsdaten (nur vom Server)
  const r = await Orc.handle(ctx, { message: String(o.text || ''), history: o.history || [], conversationId: 'wa:' + (v.id != null ? v.id : o.memberId), payload: o.payload || '' });
  // A-0473 (18.12. 22:35 „… oder direkt hier:“ ohne Link + erfundener App-Weg): der [[screen:…]]-Knopf wird auf WhatsApp zum echten Link,
  // leere Link-Ankündigungen und unbelegte Menüwege fliegen raus. Nicht bei Bestätigungen (deren Text ist die Vorschau).
  if (r && r.ok && r.text && !r.confirm && r.fest !== 'absage') {
    try { const x = await require('../waVerweise').sichern(r.text, { memberId: o.memberId, link: r.link }); r.text = x.text; if (x.url) r.link = null; } catch (e) {}
  }
  return waOut(r);
}

// ── WhatsApp-Interessent (Lena Journeys, Lead-Agent) ──
// o: { phone (aus dem Webhook), text, history, vorgangId, inboxId, leadInfo }
// Aktor = die Nummer; Mitglieds-Guardrail wie auf der Website. Werkzeuge mit channels:['whatsapp']
// (Probetraining-Termine, Buchung mit Bestätigung) sind nur hier sichtbar.
async function whatsappLead(o) {
  o = o || {};
  const phone = String(o.phone || '').replace(/[^0-9]/g, '');
  const ctx = { actor: { kind: 'lead', id: 'wa' + phone }, channel: 'whatsapp', securityScope: 'member', phone: phone || null,
    vorgangId: o.vorgangId != null ? String(o.vorgangId) : null, inboxId: o.inboxId != null ? String(o.inboxId) : null, leadInfo: o.leadInfo ? String(o.leadInfo).slice(0, 400) : null };
  const r = await Orc.handle(ctx, { message: String(o.text || ''), history: o.history || [], conversationId: 'wal:' + phone });
  // Bei Interessenten lieber übergeben als eine Fehlermeldung schicken: jeder technische
  // Fehler (außer dem Tempolimit) -> handled:false, dann übernimmt der alte Weg (Team).
  if (!r.ok && !r.blocked && r.error !== 'rate_limited') return { handled: false, error: r.error || 'failed' };
  return waOut(r);
}

function waOut(r) {
  if (!r.ok && !r.blocked && (r.error === 'no_ai' || r.error === 'ai_failed' || r.error === 'runtime_error' || r.error === 'empty')) return { handled: false, error: r.error };
  const out = { handled: true, text: r.text, agent: r.agent, traceId: r.traceId, done: !!r.done, tool: r.tool || null, data: r.resultData || null, handoff: r.handoff || null };
  if (r.fest) out.fest = r.fest;   // A-0728: fester Text zur Terminabsage
  if (r.confirm) {
    const kn = r.confirm.knoepfe || ['Ja, bestätigen', 'Abbrechen'];
    out.buttons = { body: r.text, options: [{ id: 'finn:ok:' + r.confirm.id, title: kn[0] }, { id: 'finn:no:' + r.confirm.id, title: kn[1] }] };
    out.text = r.text + '\n\n1) ' + kn[0] + '\n2) ' + kn[1];
  } else if (r.choicesExplicit && Array.isArray(r.choices) && r.choices.length >= 2) {
    // Rückfrage mit Optionen -> als Quick-Reply-Buttons (Meta: max. 3, Titel ≤ 20 Zeichen);
    // der nummerierte Text ist der Fallback ohne Buttons (Twilio ohne Vorlage).
    // 2–3 Optionen = Knöpfe, 4–10 = Auswahlliste (A-0367); Titel gekürzt auf die Knopf-Grenze.
    const lim = r.choices.length > 3 ? 24 : 20;
    const list = r.choices.slice(0, 10);
    out.buttons = { body: r.text, options: list.map((c, i) => ({ id: 'finn:q:' + i, title: String(c.label).slice(0, lim) })) };
    out.text = r.text + '\n\n' + list.map((c, i) => (i + 1) + ') ' + c.label).join('\n');
  }
  return out;
}

// ── E-Mail: Antwortentwurf als Team-Notiz (kein Versand, keine Aktionen) ──
async function emailDraft(memberId, vorgangId, text) {
  if (process.env.FINN_EMAIL_DRAFT !== '1') return { ok: false, skipped: 'off' };
  const ctx = { actor: { kind: 'member', id: String(memberId) }, channel: 'email', securityScope: 'member', readOnly: true, vorgangId: String(vorgangId) };
  const r = await Orc.handle(ctx, { message: String(text || '').slice(0, 4000), conversationId: 'mail:' + vorgangId });
  if (!r.ok || !r.text) return { ok: false, error: r.error || 'failed' };
  try {
    const Inbox = require('../inbox');
    await Inbox.addNote(memberId, vorgangId, { author: 'Lena (Entwurf)', text: 'Antwortvorschlag – bitte prüfen, bevor du antwortest:\n\n' + r.text });
  } catch (e) { return { ok: false, error: 'note_failed' }; }
  return { ok: true, agent: r.agent };
}

// ── Website (nicht angemeldet) ──
async function publicTurn(visitorId, body) {
  body = body || {};
  const ctx = { actor: { kind: 'lead', id: String(visitorId) }, channel: 'public', securityScope: 'member' };
  const convId = 'pub:' + String(visitorId);
  const action = String(body.action || '');
  if (action === 'confirm') return reply(await Orc.confirm(ctx, String(body.id || ''), convId));
  if (action === 'decline') return reply(await Orc.decline(ctx, String(body.id || ''), convId));
  const history = Array.isArray(body.history) ? body.history.slice(-6).filter((h) => h && typeof h.text === 'string').map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', text: String(h.text).slice(0, 800) })) : [];
  return reply(await Orc.handle(ctx, { message: String(body.message || ''), history: history, conversationId: convId }));
}

// ── Team ──
async function teamTurn(sess, body) {
  body = body || {};
  const cid = body.customerId != null && /^[0-9]{1,12}$/.test(String(body.customerId)) ? String(body.customerId) : null;
  const ctx = { actor: { kind: 'team', id: String(sess.user || sess.name || sess.id || 'team') }, channel: 'team', securityScope: 'team', customerId: cid };
  const convId = 'team:' + ctx.actor.id + ':' + (cid || '-');
  const action = String(body.action || '');
  if (action === 'confirm') return reply(await Orc.confirm(ctx, String(body.id || ''), convId));
  if (action === 'decline') return reply(await Orc.decline(ctx, String(body.id || ''), convId));
  const history = Array.isArray(body.history) ? body.history.slice(-8).filter((h) => h && typeof h.text === 'string').map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', text: String(h.text).slice(0, 1500) })) : [];
  return reply(await Orc.handle(ctx, { message: String(body.message || ''), history: history, conversationId: convId }));
}

module.exports = { __waOut: waOut, agentsOn, publicOn, reply, memberTurn, whatsapp, whatsappLead, emailDraft, publicTurn, teamTurn };
