'use strict';

/**
 * Lena – Agent-Runtime (ein Lauf eines Agenten).
 * -----------------------------------------------------------------------------
 * Baut den System-Prompt (Marke, Antwortregeln, Agent, Live-Kontext, Wissen),
 * führt die Tool-Schleife (max. MAX_STEPS) über lib/finn/models -> lib/ai aus und
 * setzt dabei die Sicherheitsregeln durch:
 *   • Tools nur aus der Registry, nur die des Agenten, nur mit Capability
 *   • LOW läuft sofort; MEDIUM/HIGH erzeugt einen Bestätigungsvorschlag und
 *     beendet den Lauf – das Modell kann nichts „einfach machen"
 *   • Tool-Ergebnisse gehen als unvertrauenswürdige Daten zurück (hardenPayload)
 *   • Das Modell darf nie behaupten, etwas sei ausgeführt – die Runtime formuliert
 *     den Bestätigungs-/Ergebnistext selbst
 *
 * Ergebnis: { ok, text, link, confirm, handoff, agent, steps, toolsUsed, error }
 */

const Models = require('./models');
const Tools = require('./tools');
const Confirm = require('./confirm');
const Agents = require('./agents');
const Knowledge = require('./knowledge');
const ML = require('./magicline');
const U = require('./util');

const MAX_STEPS = 6;
const TOOL_RESULT_MAX = 3500;

const BRAND = [
  'Du bist Lena, die digitale Assistentin von Fit-Inn Trier (Fitnessstudio, Auf Hirtenberg 8, 54296 Trier, Tel. 0651 308524, info@fit-inn-trier.de).',
  'Ton: freundlich, klar, auf Augenhöhe, „du". Kurze Absätze, keine Floskeln, höchstens ein Emoji.',
  'Sprache: Deutsch. Antworte so kurz wie möglich, aber vollständig; bei mehreren Optionen die Antwort-Knöpfe nutzen (siehe unten), Aufzählungen mit „•“ statt Nummern.',
  'Ehrlichkeit: Erfinde keine Daten, Preise, Fristen, Termine, Leistungen, Standorte oder Tarifunterschiede. Was du nicht über ein Werkzeug oder den Kontext weißt, sagst du offen – und bietest den Weg zum Team an.',
  'Live-Daten aus den Werkzeugen haben Vorrang vor der Wissensbasis.',
  'Aktionen: Rufe für Änderungen das passende Werkzeug auf. Das System zeigt der Person davor eine Bestätigung. Behaupte NIE, etwas sei erledigt oder gebucht – du schlägst vor, das System bestätigt und führt aus.',
  'Fehlt dir eine Angabe für ein Werkzeug, frage gezielt nach (eine Frage pro Nachricht).',
  'Kurze Antworten (ein Wort, ein Tag, eine Uhrzeit, ein Knopf-Text) beziehen sich auf deine letzte Frage im Verlauf – greif sie dort auf. Schreib NIE „Ich verstehe deine Eingabe nicht“ oder Ähnliches; ist etwas wirklich unklar, frag konkret nach.',
  'Wenn ein Werkzeug „forbidden" oder „unavailable" meldet: erkläre ohne Technik, dass das gerade nicht direkt geht, und biete die Übergabe ans Team an (handoff_to_team) – erfinde keinen anderen Weg.',
  'Messwerte und Trainingsplan: Eigene Werte oder den Plan nennst du nur einem erkannten Mitglied und nur, wenn dir dafür ein Werkzeug oder Live-Daten vorliegen. Sie stehen nicht in der Fit-Inn-App.',
  'Gesundheitsangaben: Nur aufgreifen, wenn die Person sie selbst nennt; keine Diagnosen, keine Therapieempfehlung.',
  'App-Navigation: Wenn ein Bereich der App hilft, hänge GENAU EINEN Marker ans Ende: [[screen:ID]] mit ID aus: home, data, contract, account, appt, checkins, postfach, help, settings, card, referral.',
  'Antwort-Knöpfe: Wenn du eine Rückfrage stellst oder mehrere Möglichkeiten anbietest (Terminart, Uhrzeiten, Gründe, Ja/Nein), hänge die Auswahl als Marker an: [[antworten: Option 1 | Option 2 | Option 3]] – höchstens 4, je höchstens 5 Wörter, so formuliert, dass die Person sie wörtlich zurückschicken kann. Die App zeigt sie als Knöpfe. Die Optionen im Text nicht noch einmal aufzählen.',
].join('\n');

// Antwortvorschläge aus dem Modelltext ziehen ([[antworten: a | b]]) und den Marker entfernen.
const CHOICE_MAX = 4, CHOICE_LEN = 40;
function extractChoices(text) {
  const out = [];
  const cleaned = String(text || '').replace(/\[\[\s*(?:antworten|optionen|auswahl|choices)\s*:\s*([^\]]*)\]\]/gi, (m, list) => {
    String(list).split('|').map((s) => s.trim().replace(/^(?:[-–•]\s*|\d{1,2}[.)]\s+(?!\d|(?:jan|feb|m[aä]r|apr|mai|jun|jul|aug|sep|okt|nov|dez|woche|tag|mal)))/i, '').trim()).filter(Boolean).forEach((s) => {
      if (out.length < CHOICE_MAX && !out.some((o) => o.label.toLowerCase() === s.toLowerCase())) out.push({ label: s.slice(0, CHOICE_LEN) });
    });
    return '';
  }).replace(/[ \t]+\n/g, '\n').trim();
  return { text: cleaned, choices: out };
}

function liveBlock(ctx) {
  // Bereits vom Aufrufer geladen (api/member/coach.js liefert memberDetails) oder aus dem Tool-Layer.
  return (async () => {
    if (ctx.live) return ctx.live;
    if (!ctx.actor || ctx.actor.kind !== 'member') return '';
    if (!ML.mockOn()) {
      try { const Coach = require('../../api/member/coach'); const d = await Coach.memberDetails(ctx.actor.id); return d && d.text ? d.text : ''; } catch (e) { return ''; }
    }
    const lines = [];
    try { const c = await ML.contract.get(ctx.actor.id); if (c.ok) lines.push('Vertrag: Tarif ' + (c.data.rateName || '—') + ', Status ' + (c.data.cancelled ? 'gekündigt' : (c.data.active ? 'aktiv' : 'beendet')) + (c.data.nextCancellationDate ? (', nächstmögliche Kündigung zum ' + c.data.nextCancellationDate) : '')); } catch (e) {}
    try { const a = await ML.appointments.mine(ctx.actor.id); if (a.ok) lines.push('Nächste Termine: ' + (a.data.length ? a.data.slice(0, 3).map((x) => x.title + ' am ' + U.fmtDT(x.start)).join('; ') : 'keine gebucht')); } catch (e) {}
    return lines.join('\n');
  })();
}

// Begleitperson zum Probetraining (A-0382). Nur mit Schalter WA_BEGLEITUNG=1.
function companionOn() { try { return require('../journeys/companion').enabled() && !require('../journeys/companionLink').on(); } catch (e) { return false; } }
// A-0596: Begleitung per persönlichem Link (WA_BEGLEITUNG_LINK) – hat Vorrang vor der Datenabfrage im Chat
function companionLinkRule(ctx) { try { const L = require('../journeys/companionLink'); return L.fuer(ctx && ctx.phone) ? L.REGEL : ''; } catch (e) { return ''; } }
const COMPANION_RULE = '\nBEGLEITUNG (Probetraining): Zum Probetraining darf man gern jemanden mitbringen. Direkt nach einer Buchung stellt das System die Frage „Möchtest du jemanden mitbringen?“ selbst (Knöpfe „Ja, jemand kommt mit“ / „Nein danke“) – frage das dann NICHT noch einmal. Fragt die Person von sich aus danach, bestätige es freundlich und biete die Anmeldung an. Bei „Nein danke“ nicht nachhaken. Bei „Ja“ (oder „Ja, jemand kommt mit“): frage nacheinander (eine Frage pro Nachricht) Vorname und Nachname, die EIGENE Handynummer der Begleitung, das Geburtsdatum (Pflicht, Mindestalter 18, ohne Ausnahme) und optional die E-Mail. Weise kurz darauf hin, dass die Begleitung einverstanden sein sollte, und frage nach: „Ist sie/er einverstanden, dass ich sie/ihn anmelde?“. Erst danach book_companion mit agreed=true. Ohne eigene gebuchte Probetraining-Buchung der Person nicht anmelden. Sag ehrlich, dass die Begleitung eine WhatsApp-Bestätigung von uns bekommt, in der steht, dass die Person sie angemeldet hat. Meldet das Werkzeug duplicate oder teamTask, melde NICHT erneut an, sondern sag, dass das Team die Begleitung zum Termin einträgt.';

// A-0426: Nie „kein Zugriff auf Mitgliedsdaten" / „du bist kein Mitglied" behaupten – die Zuordnung kann
// schlicht fehlen (Vertrag gerade erst abgeschlossen, andere Nummer hinterlegt). Ehrlich sagen + Team holen.
const MEMBER_UNKNOWN_RULE = ' WICHTIG: Sag NIE, dass du keinen Zugriff auf Mitgliedsdaten hast, dass du nur mit Interessenten arbeitest oder dass die Person kein Mitglied ist.'
  + ' Sagt die Person, sie sei Mitglied, oder fragt nach ihrem Vertrag, ihrer Laufzeit, ihrem Trainingsplan oder ihren Daten: antworte ehrlich „Ich konnte dich mit dieser Nummer gerade nicht eindeutig deinem Mitgliedskonto zuordnen." und biete an, das Team zu holen (handoff_to_team mit kurzem Grund „Mitglied nicht zugeordnet“) – das Team prüft die hinterlegte Nummer und meldet sich. Nenne dabei keine Vertragsdetails.'
  + ' Sprachnachrichten: Sag NIE, dass du keine Sprachnachrichten abhören kannst – sie werden normalerweise automatisch abgeschrieben. Ist keine angekommen, sag „Bei mir ist leider keine Sprachnachricht angekommen – schick sie gern nochmal oder schreib mir kurz, worum es geht."';

async function buildSystem(ctx, agent, message) {
  const parts = [BRAND];
  const today = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }).format(new Date());
  // A-0683: Uhrzeit + die nächsten Tage mit Wochentag (Lena sagte um 18 Uhr „heute noch bis 15 Uhr offen“ und „Dienstag, der 30.12.“)
  const uhr = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }).format(new Date());
  const tage = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' }).format(new Date(Date.now() + n * 86400000))).join(' · ');
  parts.push('Jetzt ist es ' + uhr + ' Uhr. Fragt jemand nach „heute“/„jetzt noch“, vergleiche mit dieser Uhrzeit (nach Ladenschluss: heute geschlossen, nächste Öffnung nennen). Die nächsten Tage: ' + tage + '. Nimm Wochentag und Datum NUR aus dieser Liste, rechne nie selbst.');
  parts.push('Rechne Gesamt- oder Jahresbeträge nie selbst aus und schätze sie nicht („etwa 390–420 €“): nenne nur Gesamtpreise, die wörtlich in der Wissensbasis stehen, sonst die Wochenpreise. '
    + 'Äußert jemand Lebensmüdigkeit oder eine seelische Krise: einfühlsam bleiben und NUR diese Nummern nennen – Telefonseelsorge 0800 111 0 111 oder 0800 111 0 222 (kostenlos, rund um die Uhr) und den Notruf 112; keine anderen Krisennummern.');
  parts.push('Heute ist ' + today + '. Kanal: ' + (ctx.channel || 'web') + (ctx.channel === 'whatsapp' ? ' (kurze Nachrichten, keine Markdown-Tabellen).' : '.'));
  if (ctx.channel === 'whatsapp') parts.push(require('../waFormat').STYLE_RULES);   // A-0384: ein Ton + Format für alle WhatsApp-Wege
  if (ctx.convContext) parts.push(String(ctx.convContext).slice(0, 2000));            // A-0384: Gesprächs-Zustand (offene Frage, zuletzt Gesendetes)
  try { const K = require('../waKnoepfe'); if (K.on() && ctx.channel !== 'team' && ctx.channel !== 'email') parts.push(K.REGEL); } catch (e) {}   // A-0470
  parts.push('DEIN BEREICH (' + agent.name + '): ' + agent.system);
  if (agent.key === 'appointment' || agent.key === 'concierge') { try { const tr = require('../terminPruefung').regel(); if (tr) parts.push(tr); } catch (e) {} }   // A-0550
  if (!(ctx.actor && ctx.actor.kind === 'team') && ctx.channel !== 'team') { try { const wr = require('../wahrheitsSchutz').regel(); if (wr) parts.push(wr); } catch (e) {} }   // A-0551 Wahrheits-Regel + geprüfte Studio-Fakten (Mitglieder, Interessenten, Website)
  if (agent.key === 'appointment' || agent.key === 'lead') { const A = require('../waAbsage'); if (A.on(ctx)) parts.push(A.REGEL); }   // A-0728
  if (ctx.actor && ctx.actor.kind === 'member') {
    parts.push('Die Person ist ein serverseitig angemeldetes Mitglied' + (ctx.member && ctx.member.firstName ? (', Vorname ' + ctx.member.firstName) : '') + '. Alle Werkzeuge arbeiten automatisch mit dieser Person – frage nie nach Name oder Mitgliedsnummer.');
    // A-0462 (18.12. 20:11: Concierge verwies Markus für seine Kraftwerte auf die Technogym-App): kann Lena die Werte selbst lesen,
    // gibt der Concierge nur den Marker aus – das System übernimmt mit den Werte-Werkzeugen. Sonst wie bisher Technogym-App nennen.
    let mdOn = false; try { mdOn = require('../waMitgliedsdaten').on(); } catch (e) {}
    parts.push(mdOn
      ? 'EIGENE WERTE: Fragt die Person nach ihren eigenen Mess-, Körper-, Kraft- oder Ausdauerwerten, Tests, ihrem Trainingsplan, ihren Trainingseinheiten, Erfolgen oder Gesundheitsangaben (auch „schau nochmal nach“), antworte NUR mit dem Marker [[werte]] und sonst nichts – das System schaut dann in MyWellness nach. Verweise dafür NIE auf die Technogym-App, die Fit-Inn-App oder das Team.'
      : 'Messwerte und Trainingsplan sieht das Mitglied in der Technogym-App (nicht in der Fit-Inn-App) – ohne Werkzeug dorthin verweisen.');
    // A-0468 (Markus' Chat 18.12.: Rehasport, „Wer ist Steffi“, Pause, Jahreskosten → jedes Mal „ruf uns an“): erst selbst antworten.
    parts.push('SELBST ANTWORTEN: Verweise NUR dann aufs Telefon, die E-Mail oder „das Team“, wenn du es mit deinen Werkzeugen, den Live-Daten, dem Studio-Wissen und dem Selbstbedienungs-Link wirklich nicht kannst – und sag dann kurz, warum. Vertragsdaten aus den Live-Daten oder get_contract nennst du selbst; sag nie, du könntest sie nicht sehen. Fragt jemand nach einer Person mit Vornamen (z. B. „Wer ist Steffi?“), meint er meist jemanden aus dem Team – nenne Vorname und Rolle aus dem Studio-Wissen; Daten anderer Mitglieder gibst du nie heraus.');
    try { parts.push(require('../linkSchutz').HINWEIS); } catch (e) {}   // A-0471
    if (ctx.channel === 'whatsapp') parts.push('WHATSAPP-REGEL (A-0337): Hier änderst du Vertrag, Ruhezeit, Zusatzmodule, Bank- und Kontaktdaten NICHT selbst – die Nummer allein ist kein sicherer Nachweis. Nutze self_service_link (persönlicher Link, fragt das Geburtsdatum ab) und gib antwortText unverändert weiter. Shop-Bestellungen: shop_orders. Beschwerde, Geld zurück, Widerruf, Notfall → handoff_to_team.'
      // A-0456: der Concierge hat kein Plan-Werkzeug – am 18.12. meldete er trotzdem „Dein Plan ist fertig … in der App“.
      + ' TRAININGSPLÄNE: Du hast hier KEIN Plan-Werkzeug. Schreib NIE, ein Trainingsplan sei fertig, erstellt, eingetragen oder in der App – das darf nur das Plan-System nach echtem Eintrag. Geht es um einen neuen Plan, sag nur, dass du ihn gern erstellst, wenn die Person „Trainingsplan“ schreibt.');
    if (ctx.channel === 'whatsapp') { try { parts.push(require('../waVerweise').REGEL); } catch (e) {} }   // A-0473: keine erfundenen App-Wege, keine leeren Link-Ankündigungen
  } else if (ctx.actor && ctx.actor.kind === 'team') {
    parts.push('Du arbeitest für ein angemeldetes Teammitglied' + (ctx.customerId ? (' zum Kunden mit Id ' + ctx.customerId) : '') + '. Minimiere angezeigte Personendaten auf die Aufgabe.');
  } else if (ctx.channel === 'whatsapp') {
    // Interessent per WhatsApp (Lena Journeys). Zweckbindung nach den WhatsApp-Business-Regeln:
    // Lena ist kein allgemeiner Chatbot, sondern nur für Fit-Inn da.
    parts.push('Die Person ist mit dieser WhatsApp-Nummer keinem laufenden Mitgliedsvertrag zugeordnet und wird wie ein Interessent behandelt. Die Rufnummer kennt das System – frage nicht danach.'
      + MEMBER_UNKNOWN_RULE
      + ' Du beantwortest nur Fragen rund um Fit-Inn Trier: Studio, Training im Studio, Mitgliedschaft, Probetraining. Alles andere (allgemeines Wissen, Hausaufgaben, andere Firmen) lehnst du in einem Satz freundlich ab und kommst aufs Probetraining zurück.'
      + (ctx.leadInfo ? ('\nBEREITS BEKANNT: ' + ctx.leadInfo) : '')
      + (companionLinkRule(ctx) || (companionOn() ? COMPANION_RULE : ' Zum Probetraining darf man gern eine weitere Person mitbringen (auch sie mindestens 18) – das sagst du direkt zu, ohne ans Team zu verweisen; Name und Termin der Begleitung nimmt das Team vor Ort auf.')));   // A-0464
  } else {
    parts.push('Die Person ist nicht angemeldet (Website-Besucher). Du hast keinen Zugriff auf Mitgliedsdaten und fragst auch nicht danach.');
  }
  if (!(ctx.actor && ctx.actor.kind === 'team') && ctx.channel !== 'team' && ctx.phone) {   // A-0661: Herkunft nur intern, nie dem Kunden gegenüber nennen
    try { const HK = require('../herkunft'); const z = HK.lenaZeile(await HK.fuerKontakt({ phone: ctx.phone })); if (z) parts.push(z); } catch (e) {}
  }
  const live = await liveBlock(ctx);
  if (live) parts.push('LIVE-DATEN DER PERSON (aus Magicline, maßgeblich):\n' + live);
  // A-0468 (18.12. 22:01): Lena nannte richtige Vertragsdaten aus diesen Live-Daten – ohne Werkzeugaufruf. Die Über-Lena sah keinen Beleg,
  // strich sie und schrieb „kann ich nicht sehen“. Die Live-Daten sind deshalb ein Beleg für die Prüfung.
  if (live && ctx.actor && ctx.actor.kind === 'member') { try { require('../ueberLena').beleg(ctx.actor.id, 'live_daten', {}, { ok: true, daten: String(live).slice(0, 3000) }); } catch (e) {} }
  if (ctx.memoryText) parts.push(ctx.memoryText);
  // Interessenten (Website, WhatsApp-Lead) fragen oft ohne Bezug („Kann ich das als bestehendes
  // Mitglied nutzen?") – die aktuelle Aktion steht deshalb immer im Prompt, nicht nur als Suchtreffer.
  const pinned = [];
  if (ctx.actor && ctx.actor.kind === 'lead') {
    try {
      const pr = await Knowledge.promos();
      if (pr.length) {
        pr.forEach((p) => pinned.push(p.id));
        parts.push('AKTUELLE AKTION (aus dem Team-Backend, gilt so): Fragen wie „Kann ich das …", „Gilt das auch …", „Was kostet das …" ohne anderen Bezug meinen diese Aktion. '
          + '„Heute" ist immer das Datum oben; liegt der früheste Start später, sag das so.\n'
          + pr.map((p) => '• ' + p.title + ':\n' + p.body).join('\n\n'));
      }
    } catch (e) {}
  }
  try { const k = await Knowledge.contextFor(message, 3, { exclude: pinned }); if (k) parts.push(k); } catch (e) {}
  // A-0464: gelerntes Studio-Wissen (lib/lenaWissen – Datei + Lernlauf-Ergänzungen) steht immer im Prompt
  try { const w = await require('../lenaWissen').textBlock(); if (w) parts.push(w); } catch (e) {}
  return parts.join('\n\n');
}

function historyMessages(history) {
  const out = [];
  (Array.isArray(history) ? history : []).slice(-20).forEach((h) => {
    if (!h || !h.text) return;
    const role = h.role === 'assistant' ? 'assistant' : 'user';
    // Zwei gleiche Rollen hintereinander zusammenziehen (API verlangt Wechsel).
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += '\n' + String(h.text).slice(0, 1500);
    else out.push({ role: role, content: String(h.text).slice(0, 1500) });
  });
  if (out.length && out[0].role === 'assistant') out.shift();
  return out;
}

function toolResultText(r) {
  if (!r) return JSON.stringify({ ok: false, error: 'unavailable' });
  const o = { ok: !!r.ok };
  if (r.ok) { o.data = r.data; if (r.info && Object.keys(r.info).length) o.info = r.info; } else { o.error = r.error || 'failed'; if (r.forbidden) o.hint = 'Recht fehlt – Übergabe ans Team anbieten'; if (r.detail) o.detail = r.detail; }
  try { const W = require('../wahrheitsSchutz'); if (W.on()) return W.ergebnisText(o, TOOL_RESULT_MAX); } catch (e) {}   // A-0551: nie still kürzen
  return U.clip(JSON.stringify(o), TOOL_RESULT_MAX);
}

async function run(o) {
  const ctx = o.ctx, agent = Agents.get(o.agent) || Agents.get('concierge');
  ctx.agent = agent.key;
  ctx.agentPath = (ctx.agentPath || []).concat([agent.key]);
  ctx.attempted = ctx.attempted || [];
  const message = String(o.message || '').trim();
  ctx.userText = message; ctx.letzteAntwort = require('../waAbsage').letzte(o.history);   // A-0728: welcher Termin ist gemeint?
  const allowed = await Tools.toolsFor(ctx);
  const tools = allowed.filter((t) => agent.tools.indexOf(t.name) >= 0);
  const system = await buildSystem(ctx, agent, message);
  const messages = historyMessages(o.history);
  if (messages.length && messages[messages.length - 1].role === 'user') messages[messages.length - 1].content += '\n' + message;
  else messages.push({ role: 'user', content: message });

  let text = '', link = null, handoff = null, confirm = null, steps = 0;
  const LS = require('../linkSchutz');
  const linkKarte = {};   // A-0471: {{LINK_n}} → echter Link
  let festText = '', auswahl = null;
  const toolsUsed = [];
  for (let step = 0; step < MAX_STEPS; step++) {
    steps++;
    const r = await Models.chat('chat', { system: system, messages: messages, tools: tools.length ? tools : undefined, securityScope: ctx.securityScope || 'member' });
    if (!r.ok) return { ok: false, error: r.error || 'ai_failed', agent: agent.key, steps: steps, toolsUsed: toolsUsed };
    const content = Array.isArray(r.content) ? r.content : [];
    const texts = content.filter((b) => b.type === 'text').map((b) => b.text || '').join('\n').trim();
    const uses = content.filter((b) => b.type === 'tool_use');
    if (texts) {
      // A-0427: Schreibt das Modell die Frage VOR einem Werkzeugaufruf und danach nur noch Knöpfe
      // („[[antworten: …]]"), bleibt die Frage erhalten – sonst kam „Da komme ich gerade nicht weiter“.
      if (text && uses.length === 0 && !extractChoices(texts).text) text = extractChoices(text).text + '\n' + texts;
      else text = texts;
    }
    if (!uses.length) break;

    messages.push({ role: 'assistant', content: content });
    const results = [];
    for (const tu of uses) {
      const res = await Tools.execute(ctx, tu.name, tu.input || {}, {});
      toolsUsed.push(tu.name);
      ctx.attempted.push({ tool: tu.name, status: res.needsConfirm ? 'vorgeschlagen' : (res.ok ? 'ok' : (res.forbidden ? 'kein Recht' : (res.error || 'fehler'))) });
      if (res.needsConfirm) {
        const p = await Confirm.propose(ctx, res.tool, res.args, res.preview, res.risk);
        if (!p.ok) {
          results.push({ type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify({ ok: false, error: 'confirmation_unavailable', hint: 'Übergabe ans Team anbieten' }) });
          continue;
        }
        confirm = { id: p.id, preview: p.preview, risk: p.risk, tool: p.tool, expiresAt: p.expiresAt };
        { const A = require('../waAbsage'); if (res.tool === 'cancel_appointment' && A.on(ctx)) { confirm.frage = A.frage(res.args); confirm.knoepfe = A.KNOEPFE; } }   // A-0728
        break;
      }
      if (res.auswahl) { auswahl = res.auswahl; break; }   // A-0728: mehrere Termine → feste Nachfrage
      if (res.ok && res.data && res.data.handoff) handoff = { ref: res.data.ref || null };
      // A-0471: Selbstbedienungs-Link/Bestellungen als fester Text – das Modell tippte den Link ab (18.12. 22:03, Token gab es nie)
      if ((tu.name === 'self_service_link' || tu.name === 'shop_orders') && res.ok && res.data && res.data.antwortText) { festText = String(res.data.antwortText); break; }
      results.push({ type: 'tool_result', tool_use_id: tu.id, content: toolResultText(res.ok ? Object.assign({}, res, { data: LS.platzhalter(res.data, linkKarte, ctx.actor && ctx.actor.id) }) : res) });
    }
    if (confirm || festText || auswahl) break;
    messages.push({ role: 'user', content: results });
  }

  if (festText) return { ok: true, text: festText, link: null, confirm: null, handoff: null, agent: agent.key, steps: steps, toolsUsed: toolsUsed, choices: [], choicesExplicit: false, fest: true };
  // A-0728: Rückfrage/Auswahl zur Absage sind feste Texte; was das Modell davor schrieb (alte Nebenfrage, Link), fällt weg
  if (auswahl || (confirm && confirm.frage)) return { ok: true, text: auswahl ? auswahl.text : confirm.frage, link: null, confirm: confirm, handoff: null, agent: agent.key, steps: steps, toolsUsed: toolsUsed, choices: auswahl ? auswahl.choices : [], choicesExplicit: !!auswahl, fest: 'absage' };
  text = LS.einsetzen(text, linkKarte);   // A-0471
  // Antwortvorschläge: vom Modell genannt (Marker) oder – ohne Marker – die Standardvorschläge
  // des Agenten. Bei einem Bestätigungsvorschlag keine (die Karte hat ihre eigenen Knöpfe).
  const ch = extractChoices(text); text = ch.text;
  let choices = ch.choices, choicesExplicit = ch.choices.length > 0;
  if (confirm) {
    // Der Bestätigungstext kommt von der Runtime, nicht vom Modell.
    const lead = text ? (text.replace(/\[\[\s*screen\s*:[^\]]*\]\]/gi, '').trim() + '\n\n') : '';
    text = lead + (confirm.risk === 'HIGH' ? 'Bitte bestätige ausdrücklich:\n' : 'Soll ich das so machen?\n') + '→ ' + confirm.preview;
    choices = []; choicesExplicit = false;
  } else if (handoff) {
    choices = ctx.actor && ctx.actor.kind === 'member' ? [{ label: 'Postfach öffnen', screen: 'postfach' }] : []; choicesExplicit = false;
  } else if (!choices.length) {
    // A-0470: Rückfrage ohne Marker → passende Antwort-Knöpfe ergänzen (Standard je Thema, sonst kurzer Modellschritt)
    let k = null;
    try { const K = require('../waKnoepfe'); if (K.on() && ['whatsapp', 'web', 'public'].indexOf(ctx.channel) >= 0) k = await K.ergaenzen(text, { verlauf: o.history }); } catch (e) {}
    if (k && k.optionen.length >= 2) { choices = k.optionen.map((l) => ({ label: l })); choicesExplicit = true; }
    else choices = Agents.quickFor(agent.key);
  }
  try { const Coach = require('../../api/member/coach'); const p = Coach.extractLink(text); text = p.text; link = ctx.actor && ctx.actor.kind === 'member' ? p.link : null; } catch (e) { text = String(text).replace(/\[\[\s*screen\s*:[^\]]*\]\]/gi, '').trim(); }
  if (!text) text = confirm ? ('→ ' + confirm.preview) : (handoff ? require('../waUebergabe').text({}) : U.safeMessage('failed'));
  return { ok: true, text: text, link: link, confirm: confirm, handoff: handoff, agent: agent.key, steps: steps, toolsUsed: toolsUsed, choices: choices, choicesExplicit: choicesExplicit };
}

module.exports = { run, buildSystem, historyMessages, extractChoices, BRAND, MAX_STEPS };
