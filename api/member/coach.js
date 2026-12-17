'use strict';

/**
 * Lena – der KI-Coach im Mitgliederbereich.   (Authorization: Bearer <token>)
 *
 *   GET                 -> { ok, message, ai }   Tagesimpuls für die Übersicht
 *   POST { question, history:[{role,text}] }
 *                       -> { ok, answer }         Chat-Antwort von Lena
 *
 * Nutzt lib/ai.js (Anthropic Claude) + die Hilfe-Artikel als Wissensbasis.
 * Ohne ANTHROPIC_API_KEY fällt der Tagesimpuls auf einen rotierenden Standardtipp
 * zurück; der Chat meldet dann ehrlich, dass Lena gerade nicht verfügbar ist.
 */

const M = require('../../lib/members');
const AI = require('../../lib/ai');
const HELP = require('../../lib/help');
const MLAccount = require('../../lib/mlAccount');
const FinnMemory = require('../../lib/finnMemory');
const MemberProfile = require('../../lib/memberProfile');

// ── Live-Daten fürs Chat-Gespräch (nur die des angemeldeten Mitglieds) ──
// Vertrag, nächste Termine, Besuche, Beitragskonto – parallel und fehlertolerant
// geladen. BEWUSST ohne Bank-/Adressdaten. Liefert einen kompakten Textblock.
function fmtDT(iso) {
  try {
    const d = new Date(iso); if (isNaN(d.getTime())) return String(iso || '');
    const date = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }).format(d);
    const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }).format(d);
    return date + ', ' + time + ' Uhr';
  } catch (e) { return String(iso || ''); }
}
function euro(n) { return (typeof n === 'number') ? (n.toFixed(2).replace('.', ',') + ' €') : String(n); }

async function contractLine(id) {
  const ct = await M.getContract(id);
  if (!ct) return null;
  const status = ct.active === false ? (ct.reversed ? 'widerrufen' : 'beendet') : (ct.cancelled ? 'gekündigt' : 'aktiv');
  let s = 'Vertrag: Tarif ' + (ct.rateName || '—') + ', Status ' + status;
  if (ct.startDate) s += ', Beginn ' + ct.startDate;
  if (ct.cancelled) s += ', gekündigt zum ' + (ct.cancellationDate || ct.endDate || '—');
  else if (ct.endDate) s += ', Laufzeit bis ' + ct.endDate;
  if (ct.cancellationPeriod) s += ', Kündigungsfrist ' + ct.cancellationPeriod;
  if (!ct.cancelled && ct.nextCancellationDate) s += ', nächstmögliche Kündigung zum ' + ct.nextCancellationDate;
  if (ct.withdrawalEligible) s += ', 14-Tage-Widerruf noch möglich bis ' + (ct.withdrawalDeadline || '—');
  return { line: s, rateName: ct.rateName || null };
}
async function appointmentsLine(id) {
  const r = await M.ml('GET', '/appointments/booking?customerId=' + encodeURIComponent(id));
  const list = Array.isArray(r.json) ? r.json : [];
  const now = Date.now();
  const fut = list
    .filter((a) => a && a.startDateTime && new Date(a.startDateTime).getTime() > now
      && a.cancelled !== true && !/CANCEL/i.test(String(a.status || a.bookingStatus || '')))
    .sort((a, b) => new Date(a.startDateTime) - new Date(b.startDateTime))
    .slice(0, 3)
    .map((a) => (a.title || a.name || 'Termin') + ' am ' + fmtDT(a.startDateTime));
  return 'Nächste Termine: ' + (fut.length ? fut.join('; ') : 'keine gebucht');
}
async function visitsLine(id) {
  const list = await M.recentCheckins(id, { windows: 1 });   // letzte ~350 Tage
  if (!Array.isArray(list) || !list.length) return 'Besuche: noch keine Check-ins im letzten Jahr';
  const newest = list[0];
  const last = newest && newest.in ? fmtDT(newest.in) : null;
  const cutoff = Date.now() - 30 * 86400000;
  const n30 = list.filter((c) => c && c.in && new Date(c.in).getTime() >= cutoff).length;
  return 'Besuche: ' + n30 + ' in den letzten 30 Tagen' + (last ? (', letzter Besuch ' + last) : '');
}
async function accountLine(id) {
  const acc = await MLAccount.accountSummary(id);
  if (!acc || !acc.available) return null;
  if ((acc.openTotal || 0) > 0.0001) {
    return 'Beitragskonto: offener Betrag ' + euro(acc.openTotal)
      + (acc.openCount ? (' (' + acc.openCount + ' Posten)') : '')
      + (acc.dunningLevel ? (', Mahnstufe ' + acc.dunningLevel) : '')
      + (acc.inDebtCollection ? ', Vorgang beim Inkasso' : '');
  }
  return 'Beitragskonto: ausgeglichen';
}
// ── App-Navigation aus der Antwort ──
// Lena darf ans Ende seiner Antwort [[screen:ID]] anhängen; wir entfernen den
// Marker aus dem Text und geben – NUR bei bekannter ID (Whitelist) – ein
// link-Objekt an die App zurück, die daraus einen Button macht.
const SCREENS = {
  contract: 'Vertragsverwaltung', data: 'Meine Daten', account: 'Beitragskonto',
  appt: 'Termine', checkins: 'Check-in-Verlauf', fort: 'Fortschritt',
  card: 'Mitgliedskarte', referral: 'Freunde werben', postfach: 'Postfach',
  help: 'Hilfe & Kontakt', settings: 'Einstellungen', home: 'Übersicht',
  inbody: 'InBody-Analyse', figur: 'Figur-Check', ern: 'Ernährung (Upfit)',
};
function extractLink(answer) {
  let link = null;
  const text = String(answer || '')
    .replace(/\[\[\s*screen\s*:\s*([a-z]+)\s*\]\]/gi, (mm, id) => {
      id = String(id).toLowerCase();
      if (!link && SCREENS[id]) link = { screen: id, label: SCREENS[id] + ' öffnen' };
      return '';
    })
    .replace(/[ \t]+\n/g, '\n').trim();
  return { text, link };
}

// Alle Quellen parallel; Ausfälle einzelner Quellen werden still übersprungen.
async function memberDetails(id) {
  const settle = (p) => p.then((v) => v).catch(() => null);
  const [ct, ap, vi, ac] = await Promise.all([
    settle(contractLine(id)), settle(appointmentsLine(id)), settle(visitsLine(id)), settle(accountLine(id)),
  ]);
  const lines = [];
  if (ct && ct.line) lines.push(ct.line);
  if (ap) lines.push(ap);
  if (vi) lines.push(vi);
  if (ac) lines.push(ac);
  return { text: lines.join('\n'), rateName: (ct && ct.rateName) || null };
}

const STATIC_TIPS = [
  'Trink vor dem Training ein großes Glas Wasser – das steigert deine Leistung spürbar. 💧',
  'Schon 20 Minuten zählen. Komm vorbei, dein Körper dankt es dir!',
  'Konstanz schlägt Intensität: lieber 3× kurz als 1× lang. 💪',
  'Wärm dich 5 Minuten auf – das beugt Verletzungen vor und macht jede Übung effektiver.',
  'Erholung ist Teil des Fortschritts: gönn dir guten Schlaf und genug Eiweiß.',
  'Setz dir für heute ein kleines, erreichbares Ziel – und feiere es danach. 🎯',
  'Ein fester Trainingspartner hält dich am Ball. Wen könntest du heute mitnehmen?',
];

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const sess = await M.getSession(M.bearer(req), { ep: 'coach', req });
  if (!sess) { res.statusCode = 401; return res.end(JSON.stringify({ ok: false, error: 'unauthorized' })); }
  const m = await M.getMember(sess.id);
  if (!m) { res.statusCode = 404; return res.end(JSON.stringify({ ok: false, error: 'not_found' })); }

  // ── Tagesimpuls für die Übersicht ──
  // Derselbe Live-Block wie im Chat (Vertrag, Termine, Besuche, Beitragskonto):
  // so kann der Impuls auf den nächsten Termin oder die Besuchspause eingehen.
  if (req.method === 'GET') {
    let det = { text: '' }; try { det = await memberDetails(sess.id); } catch (e) {}
    const statsLine = det.text || 'aktives Mitglied';
    let goal = ''; try { goal = new URL(req.url, 'http://x').searchParams.get('goal') || ''; } catch (e) {}
    if (AI.hasAI && (await M.rateLimit('coach-tip:' + sess.id, 30, 3600))) {
      const r = await AI.coachTip(statsLine, goal);
      if (r.ok) { res.statusCode = 200; return res.end(JSON.stringify({ ok: true, message: r.answer, ai: true })); }
    }
    const idx = (new Date().getDate()) % STATIC_TIPS.length;   // tagesstabil, kein Zufall nötig
    res.statusCode = 200; return res.end(JSON.stringify({ ok: true, message: STATIC_TIPS[idx], ai: false }));
  }

  // ── Chat mit Lena + Lena-Gedächtnis-Verwaltung ──
  if (req.method === 'POST') {
    const body = await M.readBody(req);
    const action = String(body.action || '');

    // Lena-Gedächtnis verwalten (Opt-in, ansehen, einzeln/alles vergessen) – für die Profil-UI.
    if (action.indexOf('memory-') === 0) {
      if (!(await M.rateLimit('coach-mem:' + sess.id, 60, 3600))) {
        res.statusCode = 200; return res.end(JSON.stringify({ ok: false, error: 'rate_limited' }));
      }
      let mem;
      if (action === 'memory-optin') mem = await FinnMemory.setOptIn(sess.id, !!body.on);
      else if (action === 'memory-forget') mem = await FinnMemory.forget(sess.id, String(body.text || ''));
      else if (action === 'memory-clear') mem = await FinnMemory.clear(sess.id);
      else mem = await FinnMemory.get(sess.id);   // memory-get
      res.statusCode = 200;
      return res.end(JSON.stringify({ ok: true, on: mem.on, decided: !!mem.decided, items: mem.items.map((x) => x.t) }));
    }

    // Lena-Agenten (FINN_AGENTS=1): Bestätigen/Ablehnen eines vorgeschlagenen Schritts sowie
    // der Chat selbst laufen über den Orchestrator (lib/finn). Ohne Schalter bleibt alles wie bisher.
    const Channels = require('../../lib/finn/channels');
    if (Channels.agentsOn() && (action === 'confirm' || action === 'decline')) {
      let r; try { r = await Channels.memberTurn(sess, m, body); } catch (e) { r = { ok: false, error: 'failed', answer: 'Da komme ich gerade nicht weiter. Magst du es unserem Team schreiben?' }; }
      res.statusCode = 200; return res.end(JSON.stringify(r));
    }
    if (!(await M.rateLimit('coach-chat:' + sess.id, 40, 3600))) {
      res.statusCode = 200; return res.end(JSON.stringify({ ok: false, error: 'rate_limited', message: 'Kurz durchatmen – das waren viele Fragen auf einmal. Versuch es gleich nochmal.' }));
    }
    const question = String(body.question || '').trim();
    // Nur einschränkend: WhatsApp ohne Gesundheits-Einwilligung (lib/waHealth) schickt noHealth.
    const noHealth = body.noHealth === true;
    // A-0384: Gesprächs-Zustand + Stilregeln vom WhatsApp-Weg (nur als Kontext für die KI, nie als Anweisung)
    const convContext = typeof body.convContext === 'string' ? body.convContext.slice(0, 1800) : '';
    if (Channels.agentsOn() && question && AI.hasAI) {
      let det = { text: '' }; try { det = await memberDetails(sess.id); } catch (e) {}
      let r;
      let fbErr = null;
      try { r = await Channels.memberTurn(sess, m, { question: question, history: body.history, conversationId: body.conversationId, live: det.text + (convContext ? ('\n\n' + convContext) : ''), noHealth: noHealth }); }
      catch (e) { r = null; fbErr = String(e && e.name || 'throw'); }
      if (r && (r.ok || r.blocked || r.error === 'rate_limited')) {
        try { require('../../lib/handled').record('ai', sess.id, 'chat'); } catch (e) {}
        res.statusCode = 200;
        return res.end(JSON.stringify({ ok: true, answer: r.answer, link: r.link, confirm: r.confirm, handoff: r.handoff, agent: r.agent, choices: r.choices || [] }));
      }
      // Agenten nicht verfügbar -> bisheriger Coach-Weg unten. Sichtbar machen (ohne Personenbezug),
      // sonst sieht ein Rückfall im Log aus wie ein normaler Coach-Aufruf.
      try { console.log('[finn]', JSON.stringify({ ch: 'web', path: 'fallback_coach', err: fbErr || (r && r.error) || 'unknown' })); } catch (e) {}
    }
    if (!question) { res.statusCode = 200; return res.end(JSON.stringify({ ok: false, error: 'empty' })); }
    if (!AI.hasAI) { res.statusCode = 200; return res.end(JSON.stringify({ ok: false, error: 'no_ai', message: 'Lena ist gerade nicht verfügbar. Magst du es direkt unserem Team schreiben?' })); }
    // Live-Daten (Vertrag, Termine, Besuche, Beitragskonto) für konkrete Antworten.
    let det = { text: '', rateName: null };
    try { det = await memberDetails(sess.id); } catch (e) {}
    // Themen-Kontext aus der App (Ernährungs-/Trainings-Bereich): schärft FINNs Fokus,
    // ohne die eigentliche Frage zu verändern. Fließt über die Live-Daten in den System-Prompt.
    const topic = String(body.topic || '').trim();
    const topicHint = topic === 'ernaehrung'
      ? 'App-Kontext: Das Mitglied stellt diese Frage gerade im Ernährungs-Bereich der App (Tagesziel, Kalorien, Makros, Eiweiß, Rezepte, Essen tracken). Beziehe dich – wenn es passt – auf diesen Kontext und die Live-Daten.'
      : topic === 'training'
      ? 'App-Kontext: Das Mitglied stellt diese Frage gerade im Trainings-Bereich der App (Trainingsplan, Übungen an unseren Geräten, richtige Technik, wie oft trainieren, Einheiten). Beziehe dich – wenn es passt – auf diesen Kontext.'
      : '';
    // Lena-Langzeitgedächtnis (nur bei Opt-in): gemerkte Fakten in den Kontext geben und
    // Lena erlauben, Neues via [[merke: …]] zu ergänzen (Anweisung nur, wenn aktiviert).
    let mem = { on: false, items: [] };
    if (!noHealth) { try { mem = await FinnMemory.get(sess.id); } catch (e) {} }
    const memoryText = FinnMemory.toPromptText(mem);
    // Onboarding-Profil (Ziel, Körperdaten, Rhythmus, Erfahrung, Vorlieben, Ernährung –
    // und, NUR bei Einwilligung, Gesundheit/Beschwerden): macht Lena persönlicher & sicherer.
    let profileText = '';
    if (!noHealth) { try { profileText = MemberProfile.toPromptText(await MemberProfile.get(sess.id)); } catch (e) {} }
    // InBody-Körperanalyse (falls eingescannt): Werte + Trend als Kontext für fundierte Tipps.
    let inbodyText = '';
    let mprof = null;
    try { mprof = await MemberProfile.get(sess.id); } catch (e) {}
    if (!noHealth) { try { const IB = require('../../lib/inbody'); inbodyText = IB.toPromptText(await IB.list(sess.id), mprof && mprof.sex); } catch (e) {} }
    // Vital-Check: Lena bekommt das ganze Bild – Ampel, Balance, HRV-Alter, Cardio-/Kraft-Empfehlung,
    // Trainings-Check-in, Übertrainings-Signal und erkannte Muster (nur bei Einwilligung).
    let morningText = '';
    let vitalsText = '';
    let batteryText = '';
    try {
      const MO = require('../../lib/morning');
      if (!noHealth && await MO.getConsent(sess.id)) {
        const mlist = await MO.list(sess.id);
        let mRecovery = null; try { mRecovery = await MO.getRecovery(sess.id); } catch (e) {}
        morningText = MO.toPromptText(mlist, { trList: await MO.trList(sess.id), age: (mprof && mprof.age) || 0, recovery: mRecovery });
        const V = require('../../lib/vitals');
        const vlist = await V.list(sess.id);
        vitalsText = V.toPromptText(vlist);
        // Vital-Akku (Tagesenergie) als kompakte Zeile – Lena kann darauf eingehen.
        try {
          const Battery = require('../../lib/battery');
          const WO = require('../../lib/workouts');
          const mR = mlist[0] ? MO.readiness(mlist[0], MO.baseline(mlist)) : null;
          let best = (mR && mR.score != null) ? mR : null;
          let sleepDetail = null;
          if (vlist && vlist.length) { const vLatest = V.latest(vlist), vBase = V.baseline(vlist); if (!best) { const vR = V.readiness(vLatest, vBase); if (vR && vR.score != null) best = vR; } sleepDetail = V.sleepDetail(vLatest); }
          if (best) {
            const bat = Battery.compute({ readiness: best, sleepDetail: sleepDetail, weekLoad: WO.weeklyLoad(await WO.list(sess.id)), recoveryActive: !!(await MO.getRecovery(sess.id)), overtraining: MO.overtraining(mlist) });
            if (bat && bat.hasData) batteryText = 'Vital-Akku (Tagesenergie, 0–100 %): ' + bat.level + '% – ' + bat.label + '. ' + bat.headline;
          }
        } catch (e) {}
      }
    } catch (e) {}
    // Datenminimierung: nur Vorname + Tarif + aggregierte Live-Daten (+ ggf. Profil/Gemerktes) an die KI –
    // Nachname/Mitgliedsnummer sind für die Antwort nicht erforderlich.
    const member = {
      firstName: m.firstName,
      rateName: det.rateName,
      details: det.text + ((convContext || body.channel === 'whatsapp') ? ('\n\n' + convContext + '\n' + require('../../lib/waFormat').STYLE_RULES) : '') + (topicHint ? ('\n\n' + topicHint) : '') + (profileText ? ('\n\n' + profileText) : '') + (inbodyText ? ('\n\n' + inbodyText) : '') + (morningText ? ('\n\n' + morningText) : '') + (vitalsText ? ('\n\n' + vitalsText) : '') + (batteryText ? ('\n\n' + batteryText) : '') + (memoryText ? ('\n\n' + memoryText) : ''),
      memoDirective: mem.on ? FinnMemory.MEMO_DIRECTIVE : '',
    };
    const r = await AI.coachReply(member, Array.isArray(body.history) ? body.history : [], question, HELP);
    res.statusCode = 200;
    if (r.ok) {
      try { require('../../lib/handled').record('ai', sess.id, 'chat'); } catch (e) {}
      // [[merke: …]]-Marker immer aus der sichtbaren Antwort entfernen; speichern nur bei Opt-in.
      const memParsed = FinnMemory.extractMemos(r.answer);
      if (memParsed.memos.length) { try { await FinnMemory.remember(sess.id, memParsed.memos); } catch (e) {} }
      const parsed = extractLink(memParsed.text);
      return res.end(JSON.stringify({ ok: true, answer: parsed.text, link: parsed.link }));
    }
    return res.end(JSON.stringify({ ok: false, error: r.error || 'ai_failed', message: 'Da komme ich gerade nicht weiter. Magst du es unserem Team schreiben?' }));
  }

  res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
};
// Derselbe Live-Block für die Coach-Erkenntnis (api/member/coach-insights) –
// eine Quelle, damit Chat und Analyse dasselbe über das Mitglied wissen.
module.exports.memberDetails = memberDetails;
// Für die Lena-Agenten (lib/finn/runtime.js): dieselbe Link-Whitelist und derselbe
// Marker-Parser – eine Quelle für erlaubte App-Ziele.
module.exports.extractLink = extractLink;
module.exports.SCREENS = SCREENS;
