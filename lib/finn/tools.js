'use strict';

/**
 * Lena – Tool-Registry und Ausführung.
 * -----------------------------------------------------------------------------
 * Jedes Tool: { name, description, input_schema, risk, scopes, actors, agents,
 *               run(ctx,args), preview?(ctx,args), validate?(ctx,args,result) }
 *
 *   risk   LOW    – lesen; läuft sofort
 *          MEDIUM – schreibt, aber gut umkehrbar (Termin, Kontaktdaten); Bestätigung nötig
 *          HIGH   – rechtlich/finanziell relevant (Kündigung, Pause, Modul, Bankdaten,
 *                   Datenschutz, Zugang); ausdrückliche Bestätigung + Ergebnisprüfung + Audit
 *   actors ['member','team','lead'] – wer das Tool überhaupt nutzen darf
 *   agents welche Agenten es sehen dürfen ('*' = alle)
 *
 * Ausführung (`execute`) ist die Durchsetzungsstelle – unabhängig davon, was ein
 * Modell „möchte": Aktor, Agent, Capability, Schema, Risiko, Rate-Limit, Audit.
 * Agenten erreichen Magicline NUR über diese Tools (lib/finn/magicline.js).
 *
 * Ziel-Kunde: Im Mitglieder-Kanal IMMER die Session-Id (ctx.actor.id) – nie ein
 * Argument. Im Team-Kanal darf `customerId` als Argument kommen (Team ist
 * serverseitig autorisiert), Lena prüft dann nur, dass es eine Id ist.
 */

const ML = require('./magicline');
const Cap = require('./capabilities');
const KV = require('./kv');
const U = require('./util');

const TOOL_LIMIT = { n: 80, sec: 3600 };   // Tool-Ausführungen je Aktor und Stunde
const RISK = { LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH' };

function targetId(ctx, args) {
  if (ctx && ctx.actor && ctx.actor.kind === 'member') return ctx.actor.id;
  if (ctx && ctx.actor && ctx.actor.kind === 'team') {
    const v = (args && args.customerId != null) ? String(args.customerId) : (ctx.customerId != null ? String(ctx.customerId) : '');
    return /^[0-9]{1,12}$/.test(v) ? v : null;
  }
  return null;
}
async function contractIdFor(ctx, args) {
  const cid = targetId(ctx, args); if (!cid) return null;
  const c = await ML.contract.get(cid);
  return c.ok && c.data && c.data.contractId != null ? c.data.contractId : null;
}
const S = (d, extra) => Object.assign({ type: 'string', description: d }, extra || {});
const obj = (props, required) => ({ type: 'object', properties: props || {}, required: required || [] });
const CUST = { customerId: S('Kunden-Id (nur Team-Kanal; im Mitglieder-Kanal ignoriert)') };

// WhatsApp (A-0337): Die Nummer ist kein starker Nachweis (neu vergebene Nummern). Dort
// ändert Lena Vertrag, Bankdaten und Kontaktdaten NICHT selbst, sondern schickt denselben
// persönlichen Link in den Mitgliederbereich wie lib/waSelfService (Geburtsdatum-gesichert).
const WA_LINK_INSTEAD = ['whatsapp'];
const SS_ACTIONS = ['cancel', 'payment', 'address', 'pause', 'documents', 'contract', 'attendance', 'membership', 'referral'];
async function selfServiceLink(ctx, a) {
  const r = await require('../waSelfService').reply({ memberId: targetId(ctx, a), action: String(a.action || '') });
  if (r && r.ok) return ML.ok({ antwortText: r.text, hinweis: 'antwortText unverändert an das Mitglied weitergeben.' }, null);
  return ML.fail(r && r.error === 'rate_limited' ? 'rate_limited' : 'failed', { status: 0 });
}
async function shopOrders(ctx) {
  const r = await require('../waSelfService').shopReply({ memberId: targetId(ctx, {}) });
  if (r && r.ok) return ML.ok({ antwortText: r.text, hinweis: 'antwortText unverändert an das Mitglied weitergeben.' }, null);
  return ML.fail(r && r.error === 'rate_limited' ? 'rate_limited' : 'failed', { status: 0 });
}

// ── Die Tools ──
const KEIN_TERMIN = 'In den nächsten 14 Tagen steht kein Termin im System; spätere Termine zeigt diese Liste NICHT an. Sag also nie „du hast keinen Termin“, sondern „in den nächsten 14 Tagen sehe ich keinen“. Spricht das Mitglied von einem bestehenden Termin (verschieben, absagen), sag, dass du ihn nicht findest, übergib mit handoff_to_team und biete an, schon nach einem neuen Termin zu schauen.';
const TOOLS = [
  // Lesen (LOW)
  { name: 'get_profile', risk: RISK.LOW, scopes: ['CUSTOMER_READ'], actors: ['member', 'team'], agents: ['*'],
    description: 'Stammdaten der Person (Name, Kontakt, Adresse, IBAN maskiert).', input_schema: obj(CUST),
    run: (ctx, a) => ML.customer.get(targetId(ctx, a)) },
  { name: 'get_contract', risk: RISK.LOW, scopes: ['CUSTOMER_READ'], actors: ['member', 'team'], agents: ['*'],
    description: 'Hauptvertrag: Tarif, Status, Laufzeit, Kündigungsfrist, nächstmögliche Kündigung, Widerrufsrecht.', input_schema: obj(CUST),
    run: (ctx, a) => ML.contract.get(targetId(ctx, a)) },
  { name: 'get_account', risk: RISK.LOW, scopes: ['CUSTOMER_ACCOUNT_READ'], actors: ['member', 'team'], agents: ['payment', 'contract', 'concierge', 'retention', 'support', 'crm', 'handoff'],
    description: 'Beitragskonto: Saldo, offene Posten, Mahnstufe, Inkasso.', input_schema: obj(CUST),
    run: (ctx, a) => ML.account.summary(targetId(ctx, a)) },
  // (KEIN_TERMIN: A-0571 – im System steht nichts, das Mitglied kann trotzdem einen Termin haben, z. B. am Telefon vereinbart)
  { name: 'list_appointments', risk: RISK.LOW, scopes: ['APPOINTMENTS_READ'], actors: ['member', 'team'], agents: ['appointment', 'concierge', 'member', 'crm', 'handoff'],
    description: 'Kommende gebuchte Termine der Person.', input_schema: obj(CUST),
    run: async (ctx, a) => { const A = absage(ctx); const r = A ? await A.kandidaten(ctx) : await ML.appointments.mine(targetId(ctx, a)); if (r && r.ok && Array.isArray(r.data)) { r.data = r.data.map((x) => Object.assign({}, x, { startText: U.fmtDT(x.start) })); if (!r.data.length) r.info = { hinweis: A ? A.KEINER : KEIN_TERMIN }; require('../terminPruefung').vermerke(targetId(ctx, a), r.data.length ? 'voll' : 'leer'); try { await require('../terminPruefung').merkeGebucht(targetId(ctx, a), r.data); } catch (e) {} } return r; } },   // A-0550
  { name: 'list_appointment_types', risk: RISK.LOW, scopes: ['BOOKABLE_APPOINTMENTS_READ'], actors: ['member', 'team', 'lead'], agents: ['appointment', 'concierge', 'lead', 'studio'],
    description: 'Buchbare Terminarten (z. B. Stoffwechselanalyse, Einführungstraining) mit Ids.', input_schema: obj(),
    run: () => ML.appointments.types() },
  { name: 'find_appointment_slots', risk: RISK.LOW, scopes: ['BOOKABLE_APPOINTMENTS_READ'], actors: ['member', 'team'], agents: ['appointment', 'concierge'],
    description: 'Freie Slots einer Terminart ab einem Datum (YYYY-MM-DD), bis 21 Tage. Eine Fehlermeldung heißt: Kalender NICHT gelesen – dann nie „ausgebucht“ sagen.',
    input_schema: obj(Object.assign({ typeId: S('Id der Terminart aus list_appointment_types (nie ausdenken)'), title: S('Name der Terminart aus list_appointment_types'), startDate: S('Startdatum YYYY-MM-DD'), days: { type: 'integer', description: 'Zeitraum in Tagen (1–21)' } }, CUST), ['typeId']),
    run: async (ctx, a) => {
      const heute = U.todayYMD();
      const start = /^\d{4}-\d{2}-\d{2}$/.test(String(a.startDate || '')) && a.startDate > heute ? a.startDate : heute;
      const r = await ML.appointments.slots(a.typeId, targetId(ctx, a), start, Math.max(1, Math.min(21, a.days || 14)), a.title);
      if (!r.ok) return r;   // A-0571: unbekannte Terminart / Kalender nicht lesbar – mit Klartext in detail
      // A-0550: echte Slots für die Ausgangsprüfung merken; dem Modell kompakt mit Tag-Text (40 Slots mit Trainerdaten wurden abgeschnitten)
      const TP = require('../terminPruefung');
      if (TP.on()) { const voll = r.voll || { slots: r.data, tage: r.tage }; await TP.merkeSlots(targetId(ctx, a), voll.slots, { art: r.art, tage: voll.tage }); const w = TP.fuerWerkzeug(r, 32, 16); r.data = w.slots; r.info = w.info; } else r.data = r.data.slice(0, 40);
      return r;
    } },
  { name: 'list_checkins', risk: RISK.LOW, scopes: ['CHECKIN_READ'], actors: ['member', 'team'], agents: ['member', 'access', 'concierge', 'retention', 'crm'],
    description: 'Letzte Besuche (Check-ins) der Person.', input_schema: obj(CUST),
    run: async (ctx, a) => { const r = await ML.checkins.recent(targetId(ctx, a)); if (r.ok) r.data = r.data.slice(0, 30); return r; } },
  { name: 'get_pause_options', risk: RISK.LOW, scopes: ['MEMBERSHIP_SELF_SERVICE_READ'], actors: ['member', 'team'], agents: ['contract', 'concierge', 'retention'],
    description: 'Pausen-Regeln des Vertrags: Gründe, Einheit, Maximum, frühester Start, Gebühr; plus bestehende Pausen.', input_schema: obj(CUST),
    run: async (ctx, a) => { const k = await contractIdFor(ctx, a); if (!k) return ML.fail('not_found', { status: 404 }); const [c, l] = await Promise.all([ML.pause.config(k), ML.pause.list(k)]); if (!c.ok) return c; c.data = Object.assign({ contractId: k }, c.data, { existing: l.ok ? l.data : null }); return c; } },
  { name: 'get_cancel_reasons', risk: RISK.LOW, scopes: ['MEMBERSHIP_SELF_SERVICE_READ'], actors: ['member', 'team'], agents: ['contract', 'retention'],
    description: 'Kündigungsgründe des Studios (Id + Name) – Pflichtangabe für eine Kündigung.', input_schema: obj(),
    run: () => ML.contract.cancelReasons() },
  { name: 'list_modules', risk: RISK.LOW, scopes: ['MEMBERSHIP_SELF_SERVICE_ADDITIONAL_MODULE_READ'], actors: ['member', 'team'], agents: ['contract', 'concierge', 'payment'],
    description: 'Buchbare Zusatzmodule des Vertrags (Name, Preis, Laufzeit, Kündigung). Gebuchte Module kann die API nicht auflisten.', input_schema: obj(CUST),
    run: async (ctx, a) => { const k = await contractIdFor(ctx, a); if (!k) return ML.fail('not_found', { status: 404 }); const r = await ML.modules.list(k); if (r.ok) r.data.contractId = k; return r; } },
  { name: 'list_documents', risk: RISK.LOW, scopes: ['CUSTOMER_DOCUMENT_READ'], actors: ['member', 'team'], agents: ['document', 'contract', 'concierge'],
    description: 'Dokumente der Person in Magicline (Name, Datum).', input_schema: obj(CUST),
    run: (ctx, a) => ML.documents.list(targetId(ctx, a)) },
  { name: 'list_access_media', risk: RISK.LOW, scopes: ['CUSTOMER_ACCESS_MEDIUM_READ'], actors: ['member', 'team'], agents: ['access', 'concierge', 'support'],
    description: 'Zugangsmedien (Chip/Karte/Band) mit Status aktiv/gesperrt.', input_schema: obj(CUST),
    run: (ctx, a) => ML.access.list(targetId(ctx, a)) },
  { name: 'get_comm_prefs', risk: RISK.LOW, scopes: ['COMMUNICATION_PREFERENCES_READ'], actors: ['member', 'team'], agents: ['member', 'support', 'crm'],
    description: 'Werbe-/Kommunikations-Einwilligungen (E-Mail, Telefon, Post, SMS).', input_schema: obj(CUST),
    run: (ctx, a) => ML.comm.get(targetId(ctx, a)) },
  { name: 'get_studio_hours', risk: RISK.LOW, scopes: ['STUDIO_READ'], actors: ['member', 'team', 'lead'], agents: ['*'],
    description: 'Öffnungszeiten und Sonderzeiten des Studios.', input_schema: obj(),
    run: async () => {
      const r = await ML.studio.hours();
      // A-0551: Feiertagszeiten mit Datum + Wochentag (Magicline kennt nur Schließtage)
      try { const W = require('../wahrheitsSchutz'); if (W.on() && r && r.ok && r.data) r.data = Object.assign({}, r.data, { tage: W.oeffnungFuersModell(await W.quelle()) }); } catch (e) {}
      return r;
    } },
  { name: 'get_utilization', risk: RISK.LOW, scopes: ['STUDIO_READ'], actors: ['member', 'team', 'lead'], agents: ['studio', 'concierge', 'member'],
    description: 'Aktuelle Auslastung des Studios.', input_schema: obj(),
    run: () => ML.studio.utilization() },
  { name: 'search_knowledge', risk: RISK.LOW, scopes: [], actors: ['member', 'team', 'lead'], agents: ['*'],
    description: 'Wissensbasis des Studios durchsuchen (Hilfe-Artikel, Regeln, Angebote). Live-Daten aus Magicline haben Vorrang.',
    input_schema: obj({ query: S('Suchbegriffe') }, ['query']),
    run: async (ctx, a) => { const K = require('./knowledge'); return ML.ok(await K.search(a.query, 4), null); } },

  // Schreiben, umkehrbar (MEDIUM)
  { name: 'book_appointment', risk: RISK.MEDIUM, scopes: ['APPOINTMENTS_WRITE'], actors: ['member', 'team'], agents: ['appointment', 'concierge'],
    description: 'Termin buchen. Slot MUSS aus find_appointment_slots stammen (start/end exakt übernehmen).',
    input_schema: obj(Object.assign({ typeId: S('Id der Terminart'), start: S('Startzeit ISO aus den Slots'), end: S('Endzeit ISO aus den Slots'), title: S('Titel der Terminart (für die Rückfrage)') }, CUST), ['typeId', 'start']),
    preview: (ctx, a) => 'Termin buchen: ' + (a.title || 'Termin') + ' am ' + U.fmtDT(a.start),
    // A-0571: Terminart gegen die echte Liste prüfen – in Rückfrage und Buchung steht immer die echte Art
    resolve: async (ctx, a) => { const t = await ML.appointments.art(a.typeId, a.title); return t.ok ? { args: Object.assign({}, a, { typeId: t.data.id, title: t.data.title || a.title }) } : t; },
    run: async (ctx, a) => {
      const r = await ML.appointments.book(targetId(ctx, a), a.typeId, { start: a.start, end: a.end || a.start });
      if (r && r.ok) { require('../terminPruefung').vermerke(targetId(ctx, a), 'geaendert'); try { await require('../terminPruefung').merkeGebucht(targetId(ctx, a), [{ start: a.start, end: a.end || null }]); } catch (e) {} }   // A-0550
      // A-0481: Stoffwechselanalyse im WhatsApp-Chat gebucht → Vorbereitung + uVida-App-Link (fester Text, Schalter WA_STOFFWECHSEL)
      try { await require('../waStoffwechsel').nachChatBuchung(ctx, a, r); } catch (e) {}
      return r;
    },
    validate: async (ctx, a) => { const r = await ML.appointments.mine(targetId(ctx, a)); return { ok: !!(r.ok && r.data.some((x) => x.start === a.start)), note: r.ok ? 'Termin in der Liste gefunden' : 'Liste nicht lesbar' }; } },
  { name: 'cancel_appointment', risk: RISK.MEDIUM, scopes: ['APPOINTMENTS_WRITE'], actors: ['member', 'team'], agents: ['appointment', 'concierge'],
    description: 'Gebuchten Termin stornieren. Rufe vorher IMMER list_appointments auf und nimm bookingId und Uhrzeit (startText) NUR von dort – nie raten oder aus dem Chatverlauf übernehmen.',
    input_schema: obj(Object.assign({ bookingId: S('Buchungs-Id'), title: S('Titel (für die Rückfrage)'), start: S('Startzeit ISO (für die Rückfrage)') }, CUST), ['bookingId']),
    preview: (ctx, a) => absage(ctx) ? absage(ctx).vorschau(a) : 'Termin stornieren: ' + (a.title || 'Termin') + (a.start ? (' am ' + U.fmtDT(a.start)) : ''),
    resolve: async (ctx, a, opts) => {
      const A = absage(ctx); if (A) return opts && opts.confirmed ? { args: a } : A.aufloesen(ctx, a);   // A-0728: bestätigt ist genau dieser Termin, nie neu auswählen
      const r = await ML.appointments.mine(targetId(ctx, a));
      if (!r.ok) return r;
      const list = r.data || [];
      if (!list.length) return ML.fail('no_appointments', { status: 404 });
      let hit = list.find((x) => String(x.bookingId) === String(a.bookingId));
      if (!hit && list.length === 1) hit = list[0];
      if (!hit && a.title) { const same = list.filter((x) => String(x.title).toLowerCase() === String(a.title).toLowerCase()); if (same.length === 1) hit = same[0]; }
      if (!hit) { const e = ML.fail('ambiguous', { status: 409 }); e.detail = 'Mehrere Termine, bookingId unklar – frage nach. Termine: ' + list.map((x) => x.bookingId + ' = ' + x.title + ' am ' + U.fmtDT(x.start)).join('; '); return e; }
      return { args: Object.assign({}, a, { bookingId: hit.bookingId, title: hit.title, start: hit.start }) };
    },
    run: async (ctx, a) => { const A = absage(ctx); const r = A ? await A.absagen(ctx, a.bookingId) : await ML.appointments.cancel(targetId(ctx, a), a.bookingId); if (r && r.ok) require('../terminPruefung').vermerke(targetId(ctx, a), 'geaendert'); return r; },
    validate: async (ctx, a, res) => { if (absage(ctx)) return { ok: !!(res && res.data && res.data.geprueft), note: 'Status in Magicline nachgelesen' }; const r = await ML.appointments.mine(targetId(ctx, a)); return { ok: !!(r.ok && !r.data.some((x) => String(x.bookingId) === String(a.bookingId))), note: 'Termin nicht mehr in der Liste' }; } },
  { name: 'update_contact', notChannels: WA_LINK_INSTEAD, risk: RISK.MEDIUM, scopes: ['CUSTOMER_SELF_SERVICE_WRITE'], actors: ['member', 'team'], agents: ['member', 'concierge'],
    description: 'E-Mail und/oder Telefonnummer ändern.',
    input_schema: obj(Object.assign({ email: S('Neue E-Mail-Adresse', { maxLength: 120 }), phone: S('Neue Telefonnummer', { maxLength: 40 }) }, CUST)),
    preview: (ctx, a) => 'Kontaktdaten ändern: ' + [a.email ? ('E-Mail → ' + a.email) : null, a.phone ? ('Telefon → ' + a.phone) : null].filter(Boolean).join(', '),
    run: (ctx, a) => { if (!a.email && !a.phone) return ML.fail('invalid', { status: 400 }); if (a.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)) return ML.fail('invalid', { status: 400 }); return ML.customer.updateContact(targetId(ctx, a), { email: a.email, phone: a.phone }); } },
  { name: 'update_address', notChannels: WA_LINK_INSTEAD, risk: RISK.MEDIUM, scopes: ['CUSTOMER_SELF_SERVICE_WRITE'], actors: ['member', 'team'], agents: ['member', 'concierge'],
    description: 'Postadresse ändern.',
    input_schema: obj(Object.assign({ street: S('Straße'), houseNumber: S('Hausnummer'), zipCode: S('PLZ'), city: S('Ort') }, CUST), ['street', 'houseNumber', 'zipCode', 'city']),
    preview: (ctx, a) => 'Adresse ändern → ' + a.street + ' ' + a.houseNumber + ', ' + a.zipCode + ' ' + a.city,
    run: (ctx, a) => ML.customer.updateAddress(targetId(ctx, a), a) },
  { name: 'set_comm_prefs', risk: RISK.MEDIUM, scopes: ['COMMUNICATION_PREFERENCES_WRITE'], actors: ['member', 'team'], agents: ['member', 'support'],
    description: 'Werbe-Einwilligungen ändern (true/false je Kanal).',
    input_schema: obj(Object.assign({ email: { type: 'boolean' }, phone: { type: 'boolean' }, post: { type: 'boolean' }, sms: { type: 'boolean' } }, CUST)),
    preview: (ctx, a) => 'Einwilligungen ändern: ' + Object.keys(a).filter((k) => typeof a[k] === 'boolean').map((k) => k + ' ' + (a[k] ? 'an' : 'aus')).join(', '),
    run: (ctx, a) => { const p = {}; ['email', 'phone', 'post', 'sms'].forEach((k) => { if (typeof a[k] === 'boolean') p[k] = a[k]; }); return ML.comm.set(targetId(ctx, a), p); } },
  { name: 'checkin_now', risk: RISK.MEDIUM, scopes: ['CHECKIN_WRITE'], actors: ['member'], agents: ['access', 'concierge'],
    description: 'Die Person jetzt im Studio einchecken.', input_schema: obj(),
    preview: () => 'Jetzt einchecken',
    run: (ctx) => ML.checkins.checkin(targetId(ctx)) },
  { name: 'create_lead', risk: RISK.MEDIUM, scopes: ['LEAD_WRITE'], actors: ['lead', 'team'], agents: ['lead'],
    description: 'Interessent (Lead) in Magicline anlegen.',
    input_schema: obj({ firstname: S('Vorname'), lastname: S('Nachname'), email: S('E-Mail'), telephone: S('Telefon') }, ['firstname', 'lastname', 'email']),
    preview: (ctx, a) => 'Interessent anlegen: ' + a.firstname + ' ' + a.lastname,
    run: async (ctx, a) => {
      const r = await ML.leads.create(a);
      // In die Team-Pipeline übernehmen und – bei WhatsApp – die Nummer dem neuen Kunden
      // zuordnen, damit Folgenachrichten beim richtigen Vorgang landen. Best effort.
      if (r && r.ok && r.data) {
        try {
          const LF = require('../leadflow');
          const name = (String(a.firstname || '') + ' ' + String(a.lastname || '')).trim();
          const phone = ctx.phone || a.telephone || null;
          await LF.recordLead({ phone: phone, name: name, email: a.email || null, source: ctx.channel === 'whatsapp' ? 'whatsapp' : 'website-chat', customerId: r.data.leadId || null });
          if (ctx.phone && r.data.leadId) await LF.linkPhone(ctx.phone, { id: String(r.data.leadId), name: name, nr: r.data.customerNumber || null });
        } catch (e) {}
      }
      return r;
    } },

  // Probetraining per WhatsApp (Lena Journeys). Connect-API ohne Schlüssel -> keine Scopes.
  // channels: nur im WhatsApp-Kanal – dort kennt das System die Rufnummer aus dem Webhook.
  { name: 'get_trial_slots', risk: RISK.LOW, scopes: [], actors: ['lead', 'team'], agents: ['lead'], channels: ['whatsapp', 'team'],
    description: 'Freie Termine für ein kostenloses Probetraining (mit Trainer) in den nächsten 7 Tagen. Optional ab Datum und Tageszeit.',
    input_schema: obj({ from: S('Ab Datum YYYY-MM-DD (Standard: heute)'), daypart: S('Tageszeit', { enum: ['morgens', 'mittags', 'abends', 'egal'] }) }),
    run: (ctx, a) => require('../journeys/leadtools').trialSlots(ctx, a) },
  { name: 'book_trial', risk: RISK.MEDIUM, scopes: [], actors: ['lead'], agents: ['lead'], channels: ['whatsapp'],
    description: 'Probetraining verbindlich buchen. startDateTime EXAKT aus get_trial_slots übernehmen. Vorher Vor- und Nachname und Geburtsdatum erfragen (Pflicht in Magicline); E-Mail optional. Die Rufnummer kennt das System.',
    input_schema: obj({ startDateTime: S('Slot exakt aus get_trial_slots'), firstname: S('Vorname', { maxLength: 60 }), lastname: S('Nachname', { maxLength: 60 }), dateOfBirth: S('Geburtsdatum TT.MM.JJJJ'), email: S('E-Mail (optional)', { maxLength: 120 }) }, ['startDateTime', 'firstname', 'lastname', 'dateOfBirth']),
    preview: (ctx, a) => 'Probetraining buchen: ' + require('../trialBooking').label(a.startDateTime) + ' Uhr für ' + a.firstname + ' ' + a.lastname + '. Ich erinnere dich hier per WhatsApp einen Tag und zwei Stunden vorher an den Termin (Abmeldung jederzeit mit STOP).',
    run: (ctx, a) => require('../journeys/leadtools').bookTrial(ctx, a) },
  // Begleitperson zum Probetraining (A-0382): nur mit Schalter WA_BEGLEITUNG=1 sichtbar.
  { name: 'book_companion', risk: RISK.MEDIUM, scopes: [], actors: ['lead'], agents: ['lead'], channels: ['whatsapp'], enabled: () => require('../journeys/companion').enabled() && !require('../journeys/companionLink').on(),   // A-0596: mit Link-Weg fragt Lena keine Daten im Chat ab
   
    description: 'Eine Begleitperson zum eigenen, schon gebuchten Probetraining anmelden (legt sie als Interessent im selben Termin an). Vorher fragen: Vorname, Nachname, EIGENE Handynummer, Geburtsdatum (Pflicht, mindestens 18), E-Mail optional – und ob die Person einverstanden ist (agreed=true). Nie raten, nie ohne Einverständnis.',
    input_schema: obj({ firstname: S('Vorname der Begleitung', { maxLength: 60 }), lastname: S('Nachname der Begleitung', { maxLength: 60 }), phone: S('Handynummer der Begleitung', { maxLength: 40 }), dateOfBirth: S('Geburtsdatum TT.MM.JJJJ'), email: S('E-Mail (optional)', { maxLength: 120 }), agreed: { type: 'boolean', description: 'true NUR wenn der/die Anmeldende bestätigt hat, dass die Begleitung einverstanden ist' } }, ['firstname', 'lastname', 'phone', 'dateOfBirth', 'agreed']),
    preview: (ctx, a) => 'Begleitung anmelden: ' + a.firstname + ' ' + a.lastname + ' kommt zu deinem Probetraining mit. Ich lege ' + a.firstname + ' dafür im Studio-System an. ' + a.firstname + ' bekommt eine WhatsApp-Bestätigung von uns, in der steht, dass du die Anmeldung gemacht hast (Abmeldung jederzeit mit STOP).',
    run: (ctx, a) => require('../journeys/companion').bookCompanion(ctx, a) },
  { name: 'save_lead_profile', risk: RISK.LOW, scopes: [], actors: ['lead'], agents: ['lead'], channels: ['whatsapp'],
    description: 'Antworten der Qualifizierung merken: Ziel, Erfahrung, bevorzugte Tageszeit. Nur diese drei festen Werte – keine Gesundheitsangaben.',
    input_schema: obj({ goal: S('Ziel', { enum: ['abnehmen', 'muskelaufbau', 'fitness', 'gesundheit', 'sonstiges'] }), experience: S('Erfahrung', { enum: ['einsteiger', 'wiedereinsteiger', 'erfahren'] }), daypart: S('Tageszeit', { enum: ['morgens', 'mittags', 'abends', 'egal'] }) }),
    run: (ctx, a) => require('../journeys/leadtools').saveProfile(ctx, a) },

  // Rechtlich/finanziell relevant (HIGH)
  { name: 'cancel_contract', notChannels: WA_LINK_INSTEAD, risk: RISK.HIGH, scopes: ['MEMBERSHIP_SELF_SERVICE_WRITE'], actors: ['member', 'team'], agents: ['contract'],
    description: 'Ordentliche Kündigung des Hauptvertrags zum nächstmöglichen Termin. Vorher get_contract (Datum) und get_cancel_reasons (Grund) aufrufen.',
    input_schema: obj(Object.assign({ contractId: S('Vertrags-Id aus get_contract'), cancelationReasonId: S('Grund-Id aus get_cancel_reasons'), cancelationDate: S('Kündigungsdatum YYYY-MM-DD = nächstmögliche Kündigung aus get_contract') }, CUST), ['contractId', 'cancelationReasonId', 'cancelationDate']),
    preview: (ctx, a) => 'Mitgliedschaft ordentlich kündigen zum ' + U.fmtDate(a.cancelationDate) + '. Danach endet der Vertrag zu diesem Datum.',
    run: async (ctx, a) => {
      // Datum und Vertrag gegen den echten Vertrag prüfen – das Modell darf nichts erfinden.
      const c = await ML.contract.get(targetId(ctx, a)); if (!c.ok) return c;
      if (String(c.data.contractId) !== String(a.contractId)) return ML.fail('invalid', { status: 400 });
      if (c.data.nextCancellationDateISO && a.cancelationDate < c.data.nextCancellationDateISO) return ML.fail('invalid_date', { status: 400 });
      return ML.contract.cancel(targetId(ctx, a), { contractId: a.contractId, cancelationReasonId: ML.num(a.cancelationReasonId) != null ? ML.num(a.cancelationReasonId) : a.cancelationReasonId, cancelationDate: a.cancelationDate });
    },
    validate: async (ctx, a) => { const c = await ML.contract.get(targetId(ctx, a)); return { ok: !!(c.ok && c.data.cancelled), note: c.ok ? ('Vertrag steht auf gekündigt: ' + (c.data.cancelled ? 'ja' : 'nein')) : 'Vertrag nicht lesbar' }; } },
  { name: 'withdraw_cancellation', notChannels: WA_LINK_INSTEAD, risk: RISK.HIGH, scopes: ['MEMBERSHIP_SELF_SERVICE_WRITE'], actors: ['member', 'team'], agents: ['contract', 'retention'],
    description: 'Eine bestehende Kündigung zurücknehmen (Mitgliedschaft läuft weiter).',
    input_schema: obj(Object.assign({ contractId: S('Vertrags-Id aus get_contract') }, CUST), ['contractId']),
    preview: () => 'Kündigung zurücknehmen – die Mitgliedschaft läuft danach regulär weiter.',
    run: (ctx, a) => ML.contract.withdrawCancel(targetId(ctx, a), a.contractId),
    validate: async (ctx, a) => { const c = await ML.contract.get(targetId(ctx, a)); return { ok: !!(c.ok && !c.data.cancelled), note: 'Kündigungsstatus nachgelesen' }; } },
  { name: 'withdraw_contract', notChannels: WA_LINK_INSTEAD, risk: RISK.HIGH, scopes: ['MEMBERSHIP_SELF_SERVICE_WRITE'], actors: ['member'], agents: ['contract'],
    description: '14-Tage-Widerruf eines online abgeschlossenen Vertrags. Nur wenn get_contract withdrawalEligible=true liefert.',
    input_schema: obj({ contractId: S('Vertrags-Id aus get_contract') }, ['contractId']),
    preview: () => 'Vertrag widerrufen (14-Tage-Widerruf). Der Vertrag gilt danach als nicht zustande gekommen.',
    run: async (ctx, a) => { const c = await ML.contract.get(targetId(ctx, a)); if (!c.ok) return c; if (!c.data.withdrawalEligible) return ML.fail('not_eligible', { status: 400 }); return ML.contract.withdrawal(targetId(ctx, a), a.contractId); },
    validate: async (ctx, a) => { const c = await ML.contract.get(targetId(ctx, a)); return { ok: !!(c.ok && c.data.reversed), note: 'Widerruf nachgelesen' }; } },
  { name: 'create_pause', notChannels: WA_LINK_INSTEAD, risk: RISK.HIGH, scopes: ['MEMBERSHIP_SELF_SERVICE_WRITE'], actors: ['member', 'team'], agents: ['contract'],
    description: 'Beitragspause anlegen. Vorher get_pause_options (Gründe, Einheit, frühester Start).',
    input_schema: obj(Object.assign({ startDate: S('Beginn YYYY-MM-DD'), termValue: { type: 'integer', description: 'Dauer in Einheiten (temporalUnit aus get_pause_options)' }, reasonId: S('Grund-Id aus get_pause_options'), reasonName: S('Grund (für die Rückfrage)') }, CUST), ['startDate', 'termValue', 'reasonId']),
    preview: (ctx, a) => 'Beitragspause ab ' + U.fmtDate(a.startDate) + ' für ' + a.termValue + ' Einheit(en)' + (a.reasonName ? (', Grund: ' + a.reasonName) : ''),
    run: async (ctx, a) => {
      const k = await contractIdFor(ctx, a); if (!k) return ML.fail('not_found', { status: 404 });
      const cfg = await ML.pause.config(k); if (!cfg.ok) return cfg;
      const data = { startDate: a.startDate, temporalUnit: cfg.data.temporalUnit || 'WEEK', termValue: Number(a.termValue), unlimited: false, reasonId: ML.num(a.reasonId) != null ? ML.num(a.reasonId) : a.reasonId };
      const v = await ML.pause.validate(k, data); if (!v.ok) return v; if (!v.data.creatable) return ML.fail('not_creatable', { status: 400 });
      return ML.pause.create(k, data);
    },
    validate: async (ctx, a) => { const k = await contractIdFor(ctx, a); const l = k ? await ML.pause.list(k) : null; return { ok: !!(l && l.ok && l.data.current.some((p) => p.startDate === a.startDate)), note: 'Pause in der Liste gesucht' }; } },
  { name: 'withdraw_pause', notChannels: WA_LINK_INSTEAD, risk: RISK.HIGH, scopes: ['MEMBERSHIP_SELF_SERVICE_WRITE'], actors: ['member', 'team'], agents: ['contract'],
    description: 'Eine geplante/beantragte Beitragspause zurückziehen (Id aus get_pause_options.existing).',
    input_schema: obj(Object.assign({ pauseId: S('Id der Pause') }, CUST), ['pauseId']),
    preview: () => 'Beitragspause zurückziehen',
    run: async (ctx, a) => { const k = await contractIdFor(ctx, a); if (!k) return ML.fail('not_found', { status: 404 }); return ML.pause.withdraw(k, a.pauseId); } },
  { name: 'book_module', notChannels: WA_LINK_INSTEAD, risk: RISK.HIGH, scopes: ['MEMBERSHIP_SELF_SERVICE_ADDITIONAL_MODULE_WRITE'], actors: ['member', 'team'], agents: ['contract'],
    description: 'Kostenpflichtiges Zusatzmodul buchen (Id aus list_modules). Preis, Laufzeit und Kündigung MÜSSEN vorher genannt worden sein.',
    input_schema: obj(Object.assign({ moduleId: S('Modul-Id'), name: S('Modulname'), price: S('Preis (für die Rückfrage)') }, CUST), ['moduleId']),
    preview: (ctx, a) => 'Zusatzmodul kostenpflichtig buchen: ' + (a.name || a.moduleId) + (a.price ? (' für ' + a.price) : '') + ' – Abrechnung über deinen Vertrag.',
    run: async (ctx, a) => { const k = await contractIdFor(ctx, a); if (!k) return ML.fail('not_found', { status: 404 }); return ML.modules.book(k, a.moduleId); } },
  { name: 'cancel_module', notChannels: WA_LINK_INSTEAD, risk: RISK.HIGH, scopes: ['MEMBERSHIP_SELF_SERVICE_ADDITIONAL_MODULE_WRITE'], actors: ['member', 'team'], agents: ['contract'],
    description: 'Gebuchtes Zusatzmodul kündigen (Modul-Vertrags-Id). Die Mitgliedschaft bleibt bestehen.',
    input_schema: obj(Object.assign({ moduleContractId: S('Modul-Vertrags-Id'), cancelationDate: S('Datum YYYY-MM-DD'), cancelationReasonId: S('Grund-Id aus get_cancel_reasons'), name: S('Modulname') }, CUST), ['moduleContractId', 'cancelationDate', 'cancelationReasonId']),
    preview: (ctx, a) => 'Zusatzmodul kündigen: ' + (a.name || a.moduleContractId) + ' zum ' + U.fmtDate(a.cancelationDate) + '. Die Mitgliedschaft bleibt.',
    run: async (ctx, a) => { const k = await contractIdFor(ctx, a); if (!k) return ML.fail('not_found', { status: 404 }); return ML.modules.cancel(k, a.moduleContractId, { cancelationDate: a.cancelationDate, cancelationReasonId: a.cancelationReasonId }); } },
  { name: 'update_payment', notChannels: WA_LINK_INSTEAD, risk: RISK.HIGH, scopes: ['CUSTOMER_SELF_SERVICE_WRITE'], actors: ['member'], agents: ['payment'],
    description: 'Bankverbindung (SEPA) ändern. IBAN wird serverseitig geprüft und nie zurückgegeben.',
    input_schema: obj({ accountHolder: S('Kontoinhaber'), iban: S('IBAN'), bic: S('BIC (optional)'), bankName: S('Bank (optional)') }, ['accountHolder', 'iban']),
    preview: (ctx, a) => 'Bankverbindung ändern auf IBAN ' + maskIban(a.iban) + ' (Kontoinhaber ' + a.accountHolder + ')',
    run: (ctx, a) => { const iban = String(a.iban || '').replace(/\s+/g, '').toUpperCase(); if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(iban)) return ML.fail('invalid', { status: 400 }); return ML.customer.updatePayment(targetId(ctx), { accountHolder: a.accountHolder, iban: iban, bic: a.bic, bankName: a.bankName }); } },
  { name: 'block_access_medium', risk: RISK.HIGH, scopes: ['CUSTOMER_ACCESS_MEDIUM_WRITE'], actors: ['member', 'team'], agents: ['access'],
    description: 'Zugangsmedium sperren (z. B. Chip verloren). Id aus list_access_media.',
    input_schema: obj(Object.assign({ mediumId: S('Id des Mediums'), label: S('Bezeichnung (für die Rückfrage)') }, CUST), ['mediumId']),
    preview: (ctx, a) => 'Zugangsmedium sperren: ' + (a.label || a.mediumId) + '. Danach funktioniert es am Eingang nicht mehr.',
    run: (ctx, a) => ML.access.block(targetId(ctx, a), a.mediumId) },
  { name: 'unblock_access_medium', risk: RISK.HIGH, scopes: ['CUSTOMER_ACCESS_MEDIUM_WRITE'], actors: ['team'], agents: ['access'],
    description: 'Zugangsmedium entsperren (nur Team).',
    input_schema: obj(Object.assign({ mediumId: S('Id des Mediums') }, CUST), ['mediumId']),
    preview: (ctx, a) => 'Zugangsmedium entsperren: ' + a.mediumId,
    run: (ctx, a) => ML.access.unblock(targetId(ctx, a), a.mediumId) },

  // Selbst-Service per Link + eigene Shop-Bestellungen (A-0337, nur WhatsApp, nur Mitglied, LOW: ändert nichts)
  { name: 'self_service_link', risk: RISK.LOW, scopes: [], actors: ['member'], agents: ['*'], channels: ['whatsapp'],
    description: 'Persönlicher Einmal-Link in den Mitgliederbereich (fragt dort das Geburtsdatum ab): cancel (kündigen, mit Frist), payment (Bankverbindung), address (Adresse/E-Mail/Telefon), pause (Ruhezeit), documents (Unterlagen), contract (Vertrag, Zusatzmodule, Kündigung zurücknehmen), attendance (Anwesenheits-/Teilnahmebestätigung), membership (Mitgliedsbescheinigung), referral (Freunde werben). Auf WhatsApp IMMER statt selbst zu ändern. Ergebnis antwortText unverändert weitergeben.',
    input_schema: obj({ action: S('Anliegen', { enum: SS_ACTIONS }) }, ['action']),
    run: (ctx, a) => selfServiceLink(ctx, a) },
  { name: 'shop_orders', risk: RISK.LOW, scopes: [], actors: ['member'], agents: ['*'], channels: ['whatsapp'],
    description: 'Eigene Bestellungen im Fit-Inn-Shop (letzte 6 Monate) mit Versandstatus und Sendungsverfolgung; Zuordnung nur über die E-Mail aus dem Mitgliedskonto. Ergebnis antwortText unverändert weitergeben.',
    input_schema: obj({}), run: (ctx) => shopOrders(ctx) },

  // Übergabe an Menschen (LOW – erzeugt nur einen Vorgang im eigenen System)
  { name: 'handoff_to_team', risk: RISK.LOW, scopes: [], actors: ['member', 'lead', 'team'], agents: ['*'],
    description: 'Anliegen an das Studio-Team übergeben (Mensch meldet sich). Nutze das bei heiklen Themen, Beschwerden, fehlenden Rechten oder wenn du unsicher bist.',
    input_schema: obj({ reason: S('Kurzer Grund (ohne Gesundheitsdetails)', { maxLength: 200 }), summary: S('Zusammenfassung des Anliegens für das Team', { maxLength: 600 }) }, ['reason']),
    run: async (ctx, a) => { const H = require('./handoff'); const r = await H.create(ctx, { reason: a.reason, summary: a.summary }); return r.ok ? ML.ok({ ref: r.ref, handoff: true, hinweis: require('../waUebergabe').werkzeugHinweis() }, null) : ML.fail('failed', { status: 0 }); } },
];

function maskIban(iban) { const s = String(iban || '').replace(/\s+/g, ''); return s.length > 6 ? (s.slice(0, 4) + '…' + s.slice(-4)) : '…'; }

const BY_NAME = {}; TOOLS.forEach((t) => { BY_NAME[t.name] = t; });
function get(name) { return BY_NAME[String(name || '')] || null; }
function list() { return TOOLS.slice(); }

// ── Schema-Prüfung (klein, ausreichend für unsere flachen Schemata) ──
function validateArgs(schema, args) {
  args = args && typeof args === 'object' ? args : {};
  const props = (schema && schema.properties) || {};
  for (const k of ((schema && schema.required) || [])) {
    if (args[k] == null || args[k] === '') return { ok: false, error: 'missing_' + k };
  }
  const clean = {};
  for (const k of Object.keys(args)) {
    const p = props[k]; if (!p) continue;   // Unbekannte Felder verwerfen
    let v = args[k];
    if (v == null) continue;
    if (p.type === 'string') { v = String(v).trim(); if (p.maxLength && v.length > p.maxLength) return { ok: false, error: 'too_long_' + k }; if (v.length > 2000) return { ok: false, error: 'too_long_' + k }; }
    else if (p.type === 'integer') { v = parseInt(v, 10); if (!Number.isFinite(v)) return { ok: false, error: 'invalid_' + k }; }
    else if (p.type === 'number') { v = Number(v); if (!Number.isFinite(v)) return { ok: false, error: 'invalid_' + k }; }
    else if (p.type === 'boolean') { v = v === true || v === 'true'; }
    if (p.enum && p.enum.indexOf(v) < 0) return { ok: false, error: 'invalid_' + k };
    clean[k] = v;
  }
  return { ok: true, args: clean };
}

// A-0728: Termine ansehen/absagen auch für Interessenten auf WhatsApp, nur mit Schalter WA_ABSAGE (Probetraining auf diese Nummer)
const ABSAGE_TOOLS = ['list_appointments', 'cancel_appointment'];
const absage = (ctx) => { const A = require('../waAbsage'); return A.on(ctx) ? A : null; };
function allowedFor(tool, ctx) {
  const kind = ctx && ctx.actor && ctx.actor.kind;
  if (kind === 'lead' && ABSAGE_TOOLS.indexOf(tool.name) >= 0) return !!absage(ctx) && (!ctx.agent || ctx.agent === 'lead');
  if (tool.actors.indexOf(kind) < 0) return false;
  if (tool.enabled && !tool.enabled()) return false;
  if (ctx && ctx.readOnly && tool.risk !== RISK.LOW) return false;   // z. B. E-Mail-Entwurf: nur lesen
  if (tool.channels && tool.channels.indexOf((ctx && ctx.channel) || 'web') < 0) return false;
  if (tool.notChannels && tool.notChannels.indexOf((ctx && ctx.channel) || 'web') >= 0) return false;
  const agent = ctx && ctx.agent;
  if (agent && tool.agents.indexOf('*') < 0 && tool.agents.indexOf(agent) < 0) return false;
  return true;
}

// Anthropic-Tool-Definitionen für einen Agenten/Kontext – nur was erlaubt UND
// (soweit bekannt) freigeschaltet ist.
async function toolsFor(ctx) {
  const out = [];
  for (const t of TOOLS) {
    if (!allowedFor(t, ctx)) continue;
    if (!(await Cap.canAll(t.scopes))) continue;
    const desc = t.description + (t.risk === RISK.LOW ? '' : (' [Aktion – wird dem Nutzer vor der Ausführung zur Bestätigung angezeigt; ' + (t.risk === RISK.HIGH ? 'rechtlich/finanziell relevant' : 'umkehrbar') + ']'));
    out.push({ name: t.name, description: desc, input_schema: t.input_schema });
  }
  return out;
}

// Vorschau-Text für die Bestätigung.
function preview(tool, ctx, args) {
  try { return tool.preview ? String(tool.preview(ctx, args)) : (tool.name + ' ausführen'); } catch (e) { return tool.name + ' ausführen'; }
}

/**
 * Tool ausführen. opts.confirmed = true nur aus der Confirmation Engine.
 * Rückgabe: Magicline-Format plus ggf. { needsConfirm:true, risk, preview } oder
 * { ok:false, error:'not_allowed'|'forbidden'|'rate_limited'|'invalid' }.
 */
async function execute(ctx, name, rawArgs, opts) {
  opts = opts || {};
  const t = get(name);
  const started = Date.now();
  const Audit = require('./audit');
  const Metrics = require('./metrics');
  const base = { tool: name, agent: ctx && ctx.agent, actor: ctx && ctx.actor, channel: ctx && ctx.channel, traceId: ctx && ctx.traceId };
  const done = async (r, status, extra) => {
    // A-0458: Ergebnis als Beleg für die Über-Lena (nur Mitglieder-Durchlauf, sonst wirkungslos)
    if (ctx && ctx.actor && ctx.actor.kind === 'member') { try { require('../ueberLena').beleg(ctx.actor.id, name, rawArgs, r); } catch (e) {} }
    try { await Audit.record(Object.assign({}, base, { risk: t ? t.risk : null, status: status, via: r && r.via, code: r && r.error, ms: Date.now() - started }, extra || {})); } catch (e) {}
    try { await Metrics.bump('finn.tool.' + (t ? t.name : 'unknown') + '.' + status); } catch (e) {}
    return r;
  };
  if (!t) return done({ ok: false, forbidden: false, status: 0, data: null, error: 'unknown_tool', via: null }, 'rejected');
  // Bewusst KEIN 403-Status: „nicht erlaubt" ist eine Regel von uns, kein fehlender Magicline-Scope.
  if (!allowedFor(t, ctx)) return done(ML.fail('not_allowed', { status: 0 }), 'rejected');
  if (!(await Cap.canAll(t.scopes))) { const r = ML.fail('forbidden', { status: 403 }); r.forbidden = true; return done(r, 'forbidden'); }
  const v = validateArgs(t.input_schema, rawArgs);
  if (!v.ok) { const r = ML.fail('invalid', { status: 400 }); r.detail = v.error; return done(r, 'invalid'); }
  let args = v.args;
  if (ctx && ctx.actor && ctx.actor.kind !== 'team') delete args.customerId;   // nie vom Modell im Mitglieder-Kanal
  // Angaben, die das Modell nicht raten darf (Buchungs-Id, Uhrzeit), kommen aus den Live-Daten (A-0367).
  if (t.resolve) {
    let rr; try { rr = await t.resolve(ctx, args, opts); } catch (e) { rr = ML.fail('unavailable', { status: 0 }); }
    if (!rr || rr.error) return done(rr || ML.fail('failed', { status: 0 }), 'failed');
    args = rr.args;
  }
  if (t.risk !== RISK.LOW && !opts.confirmed) {
    const nc = { ok: false, needsConfirm: true, risk: t.risk, preview: preview(t, ctx, args), tool: t.name, args: args, error: 'needs_confirm', forbidden: false, status: 0, data: null, via: null };
    if (ctx && ctx.actor && ctx.actor.kind === 'member') { try { require('../ueberLena').beleg(ctx.actor.id, name, rawArgs, { ok: false, needsConfirm: true, hinweis: 'wartet auf Bestätigung des Mitglieds – noch NICHT ausgeführt' }); } catch (e) {} }   // A-0458
    return nc;
  }
  // Rate-Limit je Aktor (Bestätigungen zählen mit).
  const actorKey = ctx && ctx.actor ? (ctx.actor.kind + ':' + ctx.actor.id) : 'anon';
  const n = await KV.incr('finnrl:tool:' + actorKey, TOOL_LIMIT.sec);
  if (n != null && n > TOOL_LIMIT.n) return done(ML.fail('rate_limited', { status: 429 }), 'rate_limited');

  let r;
  try { r = await t.run(ctx, args); } catch (e) { r = ML.fail('unavailable', { status: 0 }); }
  if (!r || typeof r !== 'object') r = ML.fail('failed', { status: 0 });
  if (r.ok && opts.confirmed && t.validate) {
    try { r.validated = await t.validate(ctx, args, r); } catch (e) { r.validated = { ok: false, note: 'Prüfung nicht möglich' }; }
  }
  return done(r, r.ok ? 'ok' : (r.forbidden ? 'forbidden' : 'failed'), { validated: r.validated ? !!r.validated.ok : null });
}

module.exports = { TOOLS, RISK, get, list, toolsFor, execute, validateArgs, preview, allowedFor, targetId, TOOL_LIMIT };
