'use strict';

/**
 * Twilio WhatsApp Inbound-Webhook.
 *   POST (application/x-www-form-urlencoded) -> eingehende Nachricht ins Postfach.
 *
 * Twilio ruft diese URL bei jeder eingehenden WhatsApp-Nachricht auf. Die Nummer
 * ordnet das Mitglied zu (lib/waIdentity), die Nachricht hängt an einen WhatsApp-
 * Vorgang (channel:'whatsapp'); Studio-Antworten gehen über lib/whatsapp.sendText
 * automatisch per Twilio zurück. Ohne Zuordnung -> Hinweis-Mail ans Studio.
 *
 * Signaturprüfung: X-Twilio-Signature (lib/whatsapp.verifyTwilioSignature).
 * Antwortet mit leerem TwiML (keine automatische Antwort), Status 200.
 */

const WAIdentity = require('../lib/waIdentity');
const Inbox = require('../lib/inbox');
const SR = require('../lib/studioReply');
const WA = require('../lib/whatsapp');
const LF = require('../lib/leadflow');
const AI = require('../lib/ai');
const WAAssistant = require('../lib/waAssistant');
// Lena Journeys: 24-h-Fenster, STOP/START, Opt-in-Codes – vor jedem anderen Routing.
const Journeys = require('../lib/journeys');
const WebchatHandover = require('../lib/webchatHandover');
const M = require('../lib/members');

// WhatsApp-KI (siehe api/whatsapp-webhook.js): per Flag, standardmäßig AUS,
// fail-closed. Gleiche zentrale Behandlung wie beim Meta-Webhook.
const WA_ASSISTANT = process.env.WA_ASSISTANT === '1';

function readRaw(req) {
  return new Promise((resolve) => {
    let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => resolve(b));
    req.on('error', () => resolve(''));
  });
}
function parseForm(raw) {
  const o = {};
  try { new URLSearchParams(raw || '').forEach((v, k) => { o[k] = v; }); } catch (e) {}
  return o;
}

function initialsOf(name) {
  const p = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '';
  return ((p[0][0] || '') + (p.length > 1 ? (p[p.length - 1][0] || '') : '')).toUpperCase();
}

// Offenen WhatsApp-Vorgang finden/anlegen: gemeinsam mit „Neue Nachricht“ (A-0556).
const { findOpen: findOpenWaVorgang, create: createWaVorgang } = require('../lib/waVorgang');

// A-0570: Antwort in einem festen Ablauf öffnet das 24-h-Fenster genauso → wartenden Team-Text (A-0553) gleich mit ausliefern,
// sonst bliebe er liegen und verfiele nach 72 h mit „Kunde hat nicht reagiert“. Wirft nie.
async function wartendesZustellen(msg) {
  if (process.env.WA_FREITEXT_FENSTER !== '1') return;
  try { await require('../lib/waFreitext').zustellen({ phone: msg.from }); } catch (e) { WAAssistant.waLog('freitext_fehler', { name: String(e && e.name) }); }
}

// A-0570: STOP beendet offene feste Abläufe still (keine eigene Antwort – die Bestätigung schickt Journeys.onInbound). Wirft nie.
async function festeAblaeufeBeenden(msg, memberId, v) {
  if (process.env.WA_PT_VORAB === '1') {
    try { await require('../lib/waPtVorab').beenden({ phone: msg.from, memberId: memberId, vorgangId: v.id }); } catch (e) {}
  }
  if (process.env.WA_PT_ERGEBNISSE === '1') {
    try { await require('../lib/ptDirekt').turn({ phone: msg.from, text: 'stop' }, { senden: async () => null }); } catch (e) {}
  }
}

module.exports = async function handler(req, res) {
  // Health/GET: nur ok. Twilio nutzt immer POST.
  if (req.method !== 'POST') { res.statusCode = 200; res.setHeader('Content-Type', 'text/plain'); return res.end('ok'); }

  const raw = await readRaw(req);
  const params = parseForm(raw);

  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0];
  const host = req.headers['x-forwarded-host'] || req.headers['host'] || '';
  const fullUrl = process.env.TWILIO_WEBHOOK_URL || (proto + '://' + host + req.url);
  if (!WA.verifyTwilioSignature(fullUrl, params, req.headers['x-twilio-signature'])) {
    res.statusCode = 403; res.setHeader('Content-Type', 'text/plain'); return res.end('bad_signature');
  }

  // Status-Callback (kein Body, aber MessageStatus/SmsStatus) -> Zustell-/Lesestatus setzen.
  const twStatus = params.MessageStatus || params.SmsStatus;
  if (twStatus && !params.Body) {
    const sid = params.MessageSid || params.SmsSid;
    const code = params.ErrorCode ? String(params.ErrorCode).replace(/[^0-9]/g, '').slice(0, 8) : null;
    try { const Receipts = require('../lib/receipts'); await Receipts.applyStatus(sid, twStatus, { code: code }); } catch (e) {}
    // Journeys: Fenster zu (63016), Meta-Marketingdeckel (63049), ungültige Nummer -> Schritt neu planen.
    try { await Journeys.onStatus(sid, twStatus, code); } catch (e) {}
    // A-0505: Twilio 63024 („kein WhatsApp") → Nummer vermerken (Journey-/Vorlagen-Versand überspringt sie, Ersatzweg E-Mail).
    if (code === '63024' && /^whatsapp:/i.test(String(params.To || ''))) { try { await require('../lib/keinWhatsapp').merke(params.To, 63024); } catch (e) {} }
    res.statusCode = 200; res.setHeader('Content-Type', 'text/xml');
    return res.end('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  }

  const msgs = WA.parseTwilioInbound(params);
  let handled = 0, leads = 0;
  for (const msg of msgs) {
    try {
      // Doppelte Zustellung desselben Webhooks (Retry des Anbieters) nur einmal verarbeiten.
      // Eigener Schlüssel – die WhatsApp-KI führt ihre eigene Sperre (wa:seen:).
      if (!(await Journeys.firstDelivery(msg.id))) continue;
      // A-0505: Person schreibt selbst per WhatsApp → Vermerk „kein WhatsApp" löschen.
      try { await require('../lib/keinWhatsapp').loesche(msg.from); } catch (e) {}
      // A-0570: 24-h-Fenster sofort merken – die festen Abläufe unten beenden die Bearbeitung teils vor onInbound.
      try { await require('../lib/journeys/window').touch(msg.from); } catch (e) {}
      // A-0670: Trainer schreibt „App“ → Anmelde-Link zur Trainer-App (nur Nummern aus der Trainer-Liste). Schalter WA_TRAINER_APP=1; sonst nichts.
      if (process.env.WA_TRAINER_APP === '1') {
        try { const ta = await require('../lib/trainerApp').turn(msg); if (ta && ta.handled) { handled++; continue; } } catch (e) {}
      }
      // A-0671: Trainer fragen „Wer hat am 30.12. um 15 Uhr einen Termin?“ (nur lesen, feste Antwort). Schalter WA_TRAINER_TERMINE=1; sonst nichts. Vor Fragen und Link.
      if (process.env.WA_TRAINER_TERMINE === '1') {
        try { const ta = await require('../lib/terminAuskunft').turn(msg); if (ta && ta.handled) { handled++; continue; } } catch (e) {}
      }
      // A-0667: Trainer fragen zu Kunden (nur lesen, feste Antworten). Schalter WA_TRAINER_FRAGEN=1; sonst nichts. Vor dem Fragebogen-Link.
      if (process.env.WA_TRAINER_FRAGEN === '1') {
        try { const tf = await require('../lib/trainerFragen').turn(msg); if (tf && tf.handled) { handled++; continue; } } catch (e) {}
      }
      // A-0657: Trainer (nur Nummern aus der Trainer-Liste) bekommt den Fragebogen-Link seines Termins. Schalter WA_TRAINER_LINK=1; sonst nichts.
      if (process.env.WA_TRAINER_LINK === '1') {
        try { const tl = await require('../lib/trainerLink').turn(msg); if (tl && tl.handled) { handled++; continue; } } catch (e) {}
      }
      // A-0357: Code aus dem Website-Chat (LENA-XXXX) → Gespräch übernehmen, Text ersetzen. Nur mit WEBCHAT_HANDOVER=1.
      try {
        const wh = await WebchatHandover.process(msg, { rateLimit: M.rateLimit });
        if (wh.handled) { msg.text = wh.text; WAAssistant.waLog('webchat_handover', { ok: !!wh.ok, grund: wh.grund || null, projekt: wh.projekt || null }); }
      } catch (e) { WAAssistant.waLog('webchat_handover_error', { name: String(e && e.name) }); }
      // Wer schreibt? (lib/waIdentity) – gemerkte Verknüpfung, sonst Magicline-Nummernsuche:
      // genau ein Kunde mit laufendem Vertrag → Mitglied; geteilte Nummer / kein laufender
      // Vertrag → Geburtsdatum im Chat; kein Treffer → Interessent (Pseudo-Id im Posteingang).
      const who = await WAIdentity.resolve(msg);
      let memberId = who.memberId, snapshot = who.snapshot;
      const isLead = !!who.isLead;
      if (isLead) leads++;
      // A-0426: Mitglied mit laufendem Vertrag (Nummer eindeutig oder gemerkt) nie in den Interessenten-Weg,
      // auch wenn die Nummer aus der Zeit vor dem Vertrag noch an einem offenen Lead hängt.
      let activeMember = false;
      if (!isLead && !who.pick) {
        try { activeMember = who.via === 'phone' || (await WAIdentity.isActive(memberId)); } catch (e) { activeMember = false; }
      }
      const open = await findOpenWaVorgang(memberId);
      const firstContact = !open;
      let v = open || await createWaVorgang(memberId, msg.from, msg.name, snapshot);
      if (!v) continue;
      // A-0576: Abmeldung ist die ALLERERSTE Prüfung – vor Rückblick, Nachfassen, Vorab-Fragen, Ergebnissen und jedem anderen Ablauf.
      if (msg.text) {
        let ab = null;
        try { ab = await Journeys.abmeldung({ provider: 'twilio', phone: msg.from, text: msg.text, payload: msg.payload, msgId: msg.id, name: msg.name, memberId: memberId, vorgangId: v.id }); } catch (e) { ab = null; }
        if (ab) msg.abmeldungGeprueft = true;
        if (ab && ab.kind) WAAssistant.waLog('journeys', { provider: 'twilio', kind: ab.kind });
        if (ab && ab.consumed) { handled++; continue; }
      }
      // A-0482 Jahresrückblick: Knöpfe der Vorlage fi_rueckblick_v1 („Ansehen“ / „Mit Lena sprechen“ / „Keinen Rückblick mehr“)
      // werden zu festen Auslöser-Sätzen und laufen dann wie getippt (Schalter WA_RUECKBLICK=0 → nichts).
      if (msg.payload && process.env.WA_RUECKBLICK && process.env.WA_RUECKBLICK !== '0') {
        try { const rbt = require('../lib/waRueckblick').knopfText(msg.payload); if (rbt) { msg.text = rbt; msg.payload = ''; } } catch (e) {}
      }
      // A-0570: STOP geht IMMER zu onInbound (Abmeldung + Sperrliste). Die festen Abläufe davor (Vorab-Fragen, Kraftwerte …)
      // verstehen „Stopp“ auch als Abbruch – sie werden hier still beendet und antworten nicht selbst.
      const istStop = require('../lib/journeys/inbound').STOP_RE.test(String(msg.text || ''));
      if (istStop) await festeAblaeufeBeenden(msg, memberId, v);
      // A-0455 Nachfassen nach Terminabsage (Schalter WA_STORNO_NACHFASSEN=1): Knöpfe der Vorlagen fi_storno_*_v1.
      // VOR onInbound, damit „Ja, Termin finden" nicht als Ja auf eine offene Journey-Frage zählt.
      // Probetraining/„Später" → feste Antwort; anderer Termin → als normale Termin-Nachricht weiter an Lena.
      // A-0463: auch eine freie Kurzantwort („ja gerne“ / „später“) kurz nach der Vorlage zählt – nur ohne andere offene Frage.
      let snFrei = false;
      if (!istStop && !msg.payload && msg.text && process.env.WA_ECHTE_KI === '1' && !(v.takeover && v.takeover.by)) {
        try { const WAC = require('../lib/waContext'); snFrei = !WAC.offeneFrage(await WAC.load(memberId)); } catch (e) { snFrei = false; }
      }
      const snKnopf = !istStop && msg.payload && !(v.takeover && v.takeover.by);
      // A-0594: „Kein Interesse“ widerruft auch dann, wenn gerade ein Mensch das Gespräch führt (dann ohne automatische Antwort).
      let snWiderruf = null;
      if (msg.payload && !snKnopf) { try { const S = require('../lib/waStorno'); const w = S.which({ payload: msg.payload }); if (w && w.which === 'kein') snWiderruf = await S.keinInteresse(msg.from); } catch (e) { snWiderruf = false; } }
      const snWarnen = async () => { if (snWiderruf !== false) return; snWiderruf = null; try { await require('../lib/inbox').alertTeam(memberId, v.id, { code: 'fehler', notiz: '„Kein Interesse“ konnte nicht gespeichert werden – bitte von Hand vermerken' }); } catch (e) {} };
      await snWarnen();
      if (snKnopf || snFrei) {
        let SN = null;
        try { SN = await require('../lib/waStorno').turn({ phone: msg.from, payload: msg.payload, text: msg.payload ? '' : msg.text }); } catch (e) { SN = null; }
        if (SN && SN.handled) {
          if (SN.widerruf === false) snWiderruf = false;
          WAAssistant.waLog('storno', { typ: SN.typ, knopf: SN.which });
          try { await require('../lib/opsStat').bump('wa_storno_' + SN.typ + '_' + SN.which); } catch (e) {}
          await snWarnen();
          if (SN.reply) { await require('../lib/waStorno').answer(memberId, v.id, msg.from, msg.text, SN.reply); await wartendesZustellen(msg); handled++; continue; }
          if (SN.question) msg.text = SN.question;
        }
      }
      // A-0478 Probetraining vorab (WA_PT_VORAB=1): Ziele + Gesundheit vor dem Probetraining, fester Ablauf je Nummer
      // (Interessenten aus Magicline würden sonst erst nach dem Geburtsdatum gefragt). VOR onInbound: das Ja/Nein einer
      // Gesundheitsfrage darf nie als Ja auf eine offene Werbe-Frage zählen. Bei Übernahme durch das Team: nichts.
      if (!istStop && process.env.WA_PT_VORAB === '1' && !(v.takeover && v.takeover.by)) {
        let PV = null;
        try { PV = await require('../lib/waPtVorab').turn({ phone: msg.from, text: msg.text, payload: msg.payload, memberId: memberId, vorgangId: v.id }); } catch (e) { PV = null; }
        if (PV && PV.handled) {
          WAAssistant.waLog('pt_vorab', { fertig: !!PV.fertig, warn: !!(PV.warn && PV.warn.length) });
          try { await require('../lib/opsStat').bump('wa_pt_vorab' + (PV.fertig ? '_fertig' : '')); } catch (e) {}
          await require('../lib/waPtVorab').answer(memberId, v.id, msg.from, msg.text, PV.reply); await wartendesZustellen(msg); handled++; continue;
        }
      }
      // A-0509 Kraftwerte nach dem Probetraining (WA_PT_ERGEBNISSE=1): „Ja, schick sie mir“ / „Nein danke“ auf die Frage-Vorlage.
      // Die Antwort ist die Einwilligung (Art. 9); VOR onInbound, damit das Ja nicht als Ja auf eine offene Werbe-Frage zählt. Nur mit offener Frage dieser Nummer.
      if (!istStop && process.env.WA_PT_ERGEBNISSE === '1' && !(v.takeover && v.takeover.by)) {
        let PEr = null;
        // A-0517 Ablehnen nach dem Direktversand („Nein danke“ → Link löschen, nichts mehr)
        try { PEr = await require('../lib/ptDirekt').turn({ phone: msg.from, text: msg.text, payload: msg.payload, memberId: memberId, vorgangId: v.id }); } catch (e) { PEr = null; }
        if (!(PEr && PEr.handled))
        try { PEr = await require('../lib/ptErgebnisDienst').turn({ phone: msg.from, text: msg.text, payload: msg.payload, memberId: memberId, vorgangId: v.id }); } catch (e) { PEr = null; }
        if (PEr && PEr.handled) { WAAssistant.waLog('pt_ergebnis', {}); try { await require('../lib/opsStat').bump('wa_pt_ergebnis'); } catch (e) {} await wartendesZustellen(msg); handled++; continue; }
      }
      // A-0518 Report auf Anfrage (WA_PT_ERGEBNIS_ANFRAGE=1|markus): Interessent/Probetraining-Kunde fragt nach seinen Werten
      // (Menü „📊 Meine Ergebnisse“ oder Freitext). Fester Weg, Nummer muss zur Magicline-Person passen; Mitglieder gehen weiter
      // zum bisherigen Bericht-Weg (handled:false). VOR onInbound, damit „Nein danke“ nicht als Antwort auf eine Werbe-Frage zählt.
      if (!istStop && process.env.WA_PT_ERGEBNIS_ANFRAGE && process.env.WA_PT_ERGEBNIS_ANFRAGE !== '0' && !(v.takeover && v.takeover.by)) {
        let PA = null;
        try { PA = await require('../lib/ptAnfrage').turn({ phone: msg.from, text: msg.text, payload: msg.payload, memberId: memberId, vorgangId: v.id }); } catch (e) { PA = null; }
        if (PA && PA.handled) { WAAssistant.waLog('pt_anfrage', { status: PA.status }); try { await require('../lib/opsStat').bump('wa_pt_anfrage'); } catch (e) {} await wartendesZustellen(msg); handled++; continue; }
      }
      // A-0481 Stoffwechselanalyse (WA_STOFFWECHSEL=markus|1): Vorbereitung + uVida-App-Link nach einer Buchung, feste Texte.
      // Erste Antwort nach der Bestätigungs-/Erinnerungs-Vorlage → Paket bzw. Checkliste; „Termin verschieben" → normaler Termin-Weg.
      if (!istStop && process.env.WA_STOFFWECHSEL && process.env.WA_STOFFWECHSEL !== '0' && !(v.takeover && v.takeover.by)) {
        let SW = null;
        try { SW = await require('../lib/waStoffwechsel').turn({ phone: msg.from, text: msg.text, payload: msg.payload }); } catch (e) { SW = null; }
        if (SW && (SW.handled || SW.vorab)) {
          WAAssistant.waLog('stoffwechsel', { art: SW.handled ? 'antwort' : 'vorab' });
          try { await require('../lib/opsStat').bump('wa_stoffwechsel_' + (SW.handled ? 'antwort' : 'vorab')); } catch (e) {}
          await require('../lib/waStoffwechsel').answer(memberId, v.id, msg.from, SW.handled ? msg.text : null, SW.reply || SW.vorab);
          if (SW.handled) { await wartendesZustellen(msg); handled++; continue; }
        }
        if (SW && SW.question) msg.text = SW.question;
      }
      // STOP/START/Opt-in-Code/Ja-Nein auf eine offene Frage: erledigt, ohne KI oder Team-Alarm.
      const jr = await Journeys.onInbound({ provider: 'twilio', phone: msg.from, text: msg.text, msgId: msg.id, name: msg.name, memberId: memberId, vorgangId: v.id, abmeldungGeprueft: !!msg.abmeldungGeprueft });
      // A-0553 Freitext nach Ablauf des 24-h-Fensters (WA_FREITEXT_FENSTER=1): STOP verwirft den wartenden Text, jede andere
      // Nachricht (auch der Türöffner-Knopf „Nachricht anzeigen“) öffnet das Fenster → gespeicherter Team-Text geht raus.
      // Nur der Knopf allein ist damit erledigt (Lena schweigt); schreibt der Kunde selbst etwas, läuft der normale Weg weiter.
      if (process.env.WA_FREITEXT_FENSTER === '1') {
        try {
          const FT = require('../lib/waFreitext');
          if (jr && jr.kind === 'stop') { await FT.verwerfen(msg.from, 'stop'); }
          else {
            const z = await FT.zustellen({ phone: msg.from });
            if (FT.istTuerKnopf(msg)) {
              WAAssistant.waLog('freitext_tuer', { zugestellt: z.delivered });
              if (!(jr && jr.consumed)) { try { await Inbox.reply(memberId, v.id, msg.text || '', null, { notifyTeam: false }); } catch (e) {} }
              handled++; continue;
            }
          }
        } catch (e) { WAAssistant.waLog('freitext_fehler', { name: String(e && e.name) }); }
      }
      if (jr && jr.consumed) {
        handled++; WAAssistant.waLog('journeys', { provider: 'twilio', kind: jr.kind });
        // A-0478: Werbe-Frage nach der Buchung beantwortet → jetzt erst das zurückgestellte Vorab-Angebot (nie zwei offene Fragen)
        if ((jr.kind === 'optin' || jr.kind === 'optin_no') && process.env.WA_PT_VORAB === '1') { try { await require('../lib/waPtVorab').nachFrage(msg.from, memberId, v.id); } catch (e) {} }
        continue;
      }
      // Übernahme durch einen Menschen (A-0365): Lena schweigt komplett (keine KI, kein Lead-Agent,
      // keine Auto-Antwort, keine Links). Nachricht + Medien still protokollieren, Team alarmieren.
      if (v.takeover && v.takeover.by) {
        await Inbox.reply(memberId, v.id, msg.text || '', null, { media: msg.media, voice: !!msg.voice });
        handled++; WAAssistant.waLog('takeover', { provider: 'twilio' });
        continue;
      }
      // Nur Medien ohne Text/Bild: Datei oder Video (z. B. eine Kündigung als PDF) kann Lena nicht lesen → ablegen + Team
      // benachrichtigen (A-0570, vorher spurlos weg). Sprachnachrichten beantwortet die Weiche selbst.
      if (!msg.text && !msg.image) {
        if ((msg.media || []).some((x) => x && (x.type === 'document' || x.type === 'video'))) {
          await Inbox.reply(memberId, v.id, '', null, { media: msg.media });
          handled++; WAAssistant.waLog('datei_ohne_text', { provider: 'twilio' });
        }
        continue;
      }
      // Nummer mehreren Konten (bzw. keinem laufenden Vertrag) zugeordnet: erst per Geburtsdatum
      // die richtige Person finden – ohne KI, ohne Lead-Weg. Danach die ursprüngliche Frage
      // im Vorgang des gewählten Mitglieds beantworten.
      let inMsg = msg;
      const choosing = !!who.pick && !!(WA_ASSISTANT && AI.hasAI && WA.hasWhatsApp);   // KI aus → Team-Weg wie bisher
      if (choosing) {
        const pr = await WAIdentity.pickTurn({ msg: msg, memberId: memberId, vorgang: v, pick: who.pick });
        if (!pr || !pr.picked) { handled++; continue; }
        memberId = pr.picked; snapshot = pr.snapshot;
        v = (await findOpenWaVorgang(memberId)) || await createWaVorgang(memberId, msg.from, msg.name, snapshot);
        if (!v) continue;
        if (!pr.replay) { handled++; continue; }
        inMsg = Object.assign({}, msg, { text: pr.replay, id: msg.id ? (msg.id + ':replay') : '', image: null });
      }
      // Diagnose (ohne Personenbezug): Mitglied erkannt? WhatsApp-KI scharf? (Provider: twilio)
      WAAssistant.waLog('inbound', {
        provider: 'twilio', known: !isLead, via: who.via,
        gate: !!(WA_ASSISTANT && AI.hasAI && WA.hasWhatsApp), flag: WA_ASSISTANT, ai: !!AI.hasAI, wa: !!WA.hasWhatsApp,
      });
      // Interessent: Lena-Lead-Agent antwortet in Sekunden (Lena Journeys, nur mit JOURNEYS=1).
      // Auch wenn die Nummer schon einem Magicline-Lead zugeordnet ist. Ohne Schalter wie bisher.
      if (activeMember) { try { const cl = await Journeys.closeLeadForMember(msg.from); if (cl && cl.closed) WAAssistant.waLog('lead_to_member', { provider: 'twilio' }); } catch (e) {} }
      if (isLead || (!choosing && !activeMember && (await Journeys.isLeadConversation(msg.from)))) {
        const lr = await Journeys.leadTurn({ provider: 'twilio', memberId: memberId, vorgang: v, msg: msg, firstContact: firstContact, unknown: isLead });
        if (lr && lr.handled) { handled++; continue; }
      }
      if (isLead) {
        await SR.applyMemberReply(memberId, v.id, msg.text, { voice: !!msg.voice, media: msg.voice ? msg.media : undefined }); handled++;
        const fresh = await Inbox.get(memberId, v.id);
        await LF.onLeadMessage({ memberId: memberId, vorgang: fresh || v, phone: msg.from, profileName: msg.name, firstContact: firstContact });
      } else if (WA_ASSISTANT && AI.hasAI && WA.hasWhatsApp) {
        // Bekanntes Mitglied: WhatsApp-KI protokolliert die Nachricht selbst (still) und
        // benachrichtigt das Team NUR bei Eskalation.
        handled++;
        try { await WAAssistant.handleInbound({ req: req, memberId: memberId, msg: inMsg, vorgang: v }); } catch (e) { WAAssistant.waLog('error', { name: String(e && e.name) }); }
      } else {
        await SR.applyMemberReply(memberId, v.id, msg.text, { voice: !!msg.voice, media: msg.voice ? msg.media : undefined }); handled++;
      }
    } catch (e) { WAAssistant.waLog('loop_error', { name: String(e && e.name) }); }
  }

  res.statusCode = 200; res.setHeader('Content-Type', 'text/xml');
  return res.end('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
};
