'use strict';

/**
 * Lena-Kennenlernen auf WhatsApp (A-0413): kurzer, freiwilliger Fragebogen per Knopf.
 * -----------------------------------------------------------------------------
 * Start: Knopf „Los geht's" der Begrüßungs-Vorlage (fi_kl_hallo_v1 / fi_kl_checkin_v1, VPS-Dienst
 * kennenlernen/) oder das Wort „Fragebogen"/„Kennenlernen". Danach Schritt für Schritt eine Frage
 * mit Knöpfen; jede Frage lässt sich überspringen, „Später" pausiert, „weiter" macht weiter.
 *
 * Grundlage: die Onboarding-Fragen aus A-0385 (Ziel, Tage, Erfahrung, Ernährungstipps, Angebot) 1:1,
 * ergänzt um Trainingszeit, Vorlieben/Abneigungen, Ernährungsweise, Lebensstil, Einschränkungen und
 * Kontakt-Häufigkeit (im Code mit „Ergänzung A-0413" markiert).
 *
 * Gespeichert wird ins bestehende Mitglieder-Profil (lib/memberProfile, member:profile:<id>), das
 * Lena/FINN schon als Kontext nutzt. Lebensstil + Einschränkungen sind Gesundheitsangaben (Art. 9
 * DSGVO): Diese Fragen kommen NUR nach ausdrücklichem „Ja" (Nachweis lib/privacy wa_kennenlernen),
 * sonst werden sie übersprungen. „Profil zeigen" zeigt alles, „Profil löschen" löscht alles.
 *
 * Schalter: WA_KENNENLERNEN=1 (Standard AUS → turn() tut nichts). Wirft nie.
 *
 * A-0463 (Markus 18.12.: „Die KI soll auf Ausweichfragen reagieren können, also wirklich KI sein“): Antworten, die zu
 * keinem Knopf passen, deutet lib/waVerstehen (Option mit Zusatz-Notiz, freie Antwort, Zwischenfrage, Später/Stopp,
 * Dank, unklar → Nachfrage). Vorher fiel z. B. Mariams „manchmal, 4 schicht dienst“ bzw. eine lange freie Antwort aus
 * dem Fragebogen heraus, das Modell erfand eigene „Frage 7/13 …“, und die nächste Code-Frage passte nicht mehr.
 */

const KV = require('./finn/kv');

const VERSION = 'wa-kennenlernen-2026-12';
const STATE_KEY = (id) => 'wa:kl:' + String(id);
const STATE_TTL = 30 * 86400;          // angefangener Fragebogen wird 30 Tage gemerkt
const SKIP = 'Überspringen';
const LATER = 'Später';

function on() { return process.env.WA_KENNENLERNEN === '1'; }

// Wortlaut = Nachweistext (lib/privacy DEFINITIONS.wa_kennenlernen), eine Quelle.
const CONSENT_Q = require('./privacy').definition('wa_kennenlernen').text;
// A-0576: „ok“/„klar“ oder ein halbes Ja ist keine Gesundheits-Einwilligung → nachfragen statt annehmen
const CONSENT_RF = 'Nur damit ich es richtig mache: Darf ich auch Fragen zu deiner Gesundheit stellen und die Antworten speichern? Tippe bitte auf „Ja, alles“ oder „Ohne Gesundheit“.';
const CONSENT_OPTS = [['Ja, alles', 'alles'], ['Ohne Gesundheit', 'ohne'], [LATER, 'spaeter']];

// Schritte. field: Feld im Profil (lib/memberProfile.sanitize). health: nur mit Gesundheits-Einwilligung.
// opts: [Knopftext (≤ 24 Zeichen), Wert]. Wert null = nichts speichern.
const STEPS = [
  { id: 'ziel', field: 'goal', q: 'Was ist dein wichtigstes Ziel im Fit-Inn?',
    opts: [['Abnehmen', 'Abnehmen'], ['Muskelaufbau', 'Muskelaufbau'], ['Fit bleiben', 'Fit bleiben'],
      // Ergänzung A-0413 (Ziele aus dem App-Profil):
      ['Ausdauer', 'Ausdauer & Fitness'], ['Rücken & Gesundheit', 'Gesundheit & Longevity'], ['Stress abbauen', 'Stressabbau & Kopf frei']] },
  { id: 'tage', field: 'freq', q: 'Wie oft pro Woche möchtest du trainieren?', opts: [['1–2 Tage', 2], ['3 Tage', 3], ['4+ Tage', 4]] },
  // Ergänzung A-0413:
  { id: 'zeit', field: 'trainTime', q: 'Wann trainierst du am liebsten?',
    opts: [['Morgens', 'morgens'], ['Mittags', 'mittags'], ['Abends', 'abends'], ['Ganz flexibel', 'flexibel']] },
  { id: 'erf', field: 'exp', q: 'Wie viel Trainingserfahrung bringst du mit?',
    opts: [['Einsteiger', 'einsteiger'], ['Etwas Erfahrung', 'gelegentlich'], ['Erfahren', 'erfahren']] },
  // Ergänzung A-0413 (Vorlieben/Abneigungen):
  { id: 'mag', field: 'likes', q: 'Was machst du im Studio am liebsten? (Du kannst auch einfach schreiben.)', free: true,
    opts: [['Kraft an Geräten', 'Kraft an Geräten'], ['Freie Gewichte', 'Freie Gewichte'], ['Cardio', 'Cardio'],
      ['Zirkel', 'Zirkeltraining'], ['Mit Trainer', 'Training mit Trainer'], ['Weiß ich noch nicht', null]] },
  { id: 'magnicht', field: 'dislikes', q: 'Und was magst du gar nicht? (Auch hier kannst du einfach schreiben.)', free: true,
    opts: [['Laufband & Cardio', 'Cardio'], ['Schwere Gewichte', 'schwere Gewichte'], ['Volle Zeiten', 'volle Zeiten'],
      ['Lange Einheiten', 'lange Einheiten'], ['Nichts Besonderes', null]] },
  // Ergänzung A-0413 (Ernährungsweise):
  { id: 'essen', field: 'diet', q: 'Wie isst du meistens?',
    opts: [['Alles', 'alles'], ['Vegetarisch', 'vegetarisch'], ['Vegan', 'vegan'], ['Pescetarisch', 'pescetarisch'],
      ['Low-Carb', 'low-carb'], ['Viel Eiweiß', 'high-protein']] },
  { id: 'ern', field: 'ernTipps', q: 'Möchtest du ab und zu einen kleinen Ernährungstipp von mir? Höchstens alle 2 Wochen, jederzeit abbestellbar.',
    opts: [['Ja, gern', true], ['Nein, danke', false]] },
  // Ergänzung A-0413 (Lebensstil + Einschränkungen) – NUR mit Gesundheits-Einwilligung:
  { id: 'schlaf', field: 'lifestyle.sleep', health: true, q: 'Wie viel schläfst du meistens pro Nacht?',
    opts: [['Unter 6 Stunden', 'wenig'], ['6–7 Stunden', 'mittel'], ['7–9 Stunden', 'gut']] },
  { id: 'stress', field: 'lifestyle.stress', health: true, q: 'Wie stressig ist dein Alltag gerade?',
    opts: [['Eher entspannt', 'niedrig'], ['Mittel', 'mittel'], ['Ziemlich stressig', 'hoch']] },
  { id: 'alltag', field: 'lifestyle.sitting', health: true, q: 'Wie viel sitzt du im Alltag?',
    opts: [['Wenig, viel Bewegung', 'wenig'], ['Mittel', 'mittel'], ['Viel (Büro, Auto)', 'viel']] },
  { id: 'achten', field: 'health.items', health: true,
    q: 'Gibt es etwas, worauf ich beim Training achten soll? Nur grob – Diagnosen brauche ich nicht. Bei Beschwerden sprich bitte auch mit Arzt oder Trainer.',
    opts: [['Nein, alles gut', null], ['Rücken', 'Rücken'], ['Knie oder Hüfte', 'Knie/Hüfte'], ['Schulter oder Nacken', 'Schulter/Nacken'],
      ['Herz-Kreislauf', 'Herz-Kreislauf'], ['Sag ich persönlich', null]] },
  // Ergänzung A-0413 (Kontaktweg/-häufigkeit, passt zu „Weniger Nachrichten" der Betreuung):
  { id: 'kontakt', field: 'contactPref', q: 'Wie oft darf ich mich von mir aus melden?',
    opts: [['Etwa 1× pro Woche', 'woche'], ['Lieber seltener', 'selten'], ['Nur wenn ich frage', 'nie']] },
  { id: 'angebot', field: null, q: 'Danke dir! Zum Schluss: Soll ich dir einen Trainingsplan erstellen oder lieber einen Termin mit einem Trainer anbieten?',
    opts: [['Plan von Lena', 'plan_lena'], ['Trainer-Termin', 'termin'], [LATER, 'spaeter']], noSkip: true },
];
const BY_ID = {}; STEPS.forEach((s) => { BY_ID[s.id] = s; });

const TXT = {
  later: 'Kein Problem 🙂 Schreib einfach „weiter", wenn du Zeit hast – ich merke mir, wo wir waren.',
  nein: 'Alles klar, dann lassen wir den Fragebogen. Ich bin trotzdem jederzeit hier für dich da – schreib mir einfach.',
  fertig: 'Super, danke dir! 💪 Damit kann ich dich viel persönlicher begleiten. Ansehen oder ändern geht jederzeit: „Profil zeigen", „Fragebogen" oder „Profil löschen".',
  plan: 'Ich hätte gern einen Trainingsplan.',
  termin: 'Ich möchte einen Termin mit einem Trainer.',
  geloescht: 'Erledigt – dein Kennenlern-Profil ist gelöscht. Wenn du magst, kannst du jederzeit mit „Fragebogen" neu starten.',
  leer: 'Ich habe noch nichts über dich gespeichert. Mit „Fragebogen" können wir uns kurz kennenlernen.',
};

function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N}+ ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
const RX = {
  start: /^(los gehts?|fragebogen|kennenlernen|fragebogen starten|kennenlernen starten)$/,
  weiter: /^(?:(?:ok|okay|ja|gut|alles klar|klar)[, ]*)?(?:weiter|weiter gehts?|weitermachen|machen wir weiter|lass uns weitermachen)$/,   // A-0463: „okay weiter“ (Mariam 18.12.)
  later: /^(sp[aä]ter|jetzt nicht|heute nicht)$/,
  nein: /^(kein interesse)$/,
  loeschen: /^(profil l[oö]schen|fragebogen l[oö]schen)$/,
  zeigen: /^(profil zeigen|mein profil|was wei[sß]t du [uü]ber mich)$/,
  skip: /^([uü]berspringen|skip)$/,
  ja: /^(ja|ok|okay|gern|gerne|klar)$/,
  ohne: /^(nein|ohne)$/,
};

// ── Reine Logik (ohne KV) ──

/** Nächster Schritt nach `fromId` (null = Anfang); Gesundheits-Schritte nur mit Einwilligung. */
function nextStep(fromId, health, skip) {
  let i = fromId ? STEPS.findIndex((s) => s.id === fromId) + 1 : 0;
  while (i < STEPS.length && ((STEPS[i].health && !health) || (skip && skip.indexOf(STEPS[i].id) >= 0))) i++;
  return i < STEPS.length ? STEPS[i] : null;
}

function counted(health, skip) { return STEPS.filter((s) => (!s.health || health) && s.id !== 'angebot' && !(skip && skip.indexOf(s.id) >= 0)); }
function totalFor(health, skip) { return counted(health, skip).length; }

/** A-0418: Schritte, die der Trainingsplan-Dialog schon gespeichert hat (lib/waPlanProfil), fragt der erste Durchlauf nicht
 *  noch einmal. Wer den Fragebogen bewusst wiederholt („Fragebogen" nach einem fertigen Durchlauf), bekommt alle Fragen. */
function planSkip(p) {
  if (!p || !p.planZiel || p.kl || process.env.WA_PLAN_PROFIL !== '1') return [];
  const out = ['ziel'];
  if (p.exp) out.push('erf');
  if (p.freq) out.push('tage');
  return out;
}

/** Frage als Knopf-Nachricht: ≤ 3 Knöpfe als Quick-Reply, sonst Liste (inkl. Überspringen/Später). */
function question(step, health, skip) {
  const titles = step.opts.map((o) => o[0]);
  let opts = titles.slice(); let tail = '';
  if (!step.noSkip) {
    if (titles.length <= 2) opts.push(SKIP);
    else if (titles.length === 3) tail = '\n\n(„weiter" = überspringen, „Später" = Pause)';
    else opts = titles.concat([SKIP, LATER]);
  }
  const nr = counted(health, skip).findIndex((s) => s.id === step.id) + 1;
  const head = nr ? ('Frage ' + nr + '/' + totalFor(health, skip) + ': ') : '';
  return { body: head + step.q + tail, options: opts.slice(0, 10).map((t, i) => ({ id: 'kl:' + step.id + ':' + i, title: t })) };
}

/** Antwort auf einen Schritt erkennen: Knopf-ID, Knopftext, Nummer oder (bei free) freier Text. -> {value}|{skip}|null */
function matchAnswer(step, text, payload) {
  const titles = step.opts.map((o) => o[0]);
  const mp = /^kl:([a-z]+):(\d+)$/.exec(String(payload || ''));
  if (mp && mp[1] === step.id) return +mp[2] < titles.length ? { value: step.opts[+mp[2]][1] } : { skip: true };
  const t = norm(text);
  if (!t) return null;
  const hit = titles.findIndex((x) => norm(x) === t);
  if (hit >= 0) return { value: step.opts[hit][1] };
  if (RX.skip.test(t) || RX.weiter.test(t)) return step.noSkip ? null : { skip: true };
  const n = /^(\d{1,2})$/.exec(t);
  if (n && +n[1] >= 1 && +n[1] <= titles.length) return { value: step.opts[+n[1] - 1][1] };
  if (step.free && t.length >= 2 && t.length <= 60 && !/\?\s*$/.test(String(text))) return { value: String(text).trim().slice(0, 40) };
  return null;
}

/** Wert in ein Profil-Objekt (Rohform für memberProfile.sanitize) schreiben. Verändert `profile` nicht. */
function apply(profile, step, value, consent) {
  const p = JSON.parse(JSON.stringify(profile || {}));
  if (!step.field || value == null) return p;
  const f = step.field;
  if (f === 'likes' || f === 'dislikes') { p[f] = (p[f] || []).filter((x) => String(x).toLowerCase() !== String(value).toLowerCase()).concat([value]); return p; }
  if (f.indexOf('lifestyle.') === 0) { p.lifestyle = Object.assign({}, p.lifestyle || {}, { consent: !!consent }); p.lifestyle[f.slice(10)] = value; return p; }
  if (f === 'health.items') { p.health = Object.assign({ items: [], note: '' }, p.health || {}, { consent: !!consent }); p.health.items = (p.health.items || []).concat([value]); return p; }
  p[f] = value; return p;
}

/** Profil als lesbarer Text (Auskunft „Profil zeigen"). */
function summary(p) {
  const P = require('./memberProfile');
  const t = P.toPromptText(p);
  const extra = [];
  if (p && p.ernTipps === true) extra.push('• Ernährungstipps: ja'); else if (p && p.ernTipps === false) extra.push('• Ernährungstipps: nein');
  if (p && p.contactPref) extra.push('• Melden: ' + ({ woche: 'etwa 1× pro Woche', selten: 'seltener', nie: 'nur wenn du schreibst' }[p.contactPref] || p.contactPref));
  if (!t && !extra.length) return TXT.leer;
  const lines = (t ? t.split('\n').slice(1) : []).map((l) => l.replace(/^– /, '• ').replace(/\. (Berücksichtige|Nutze das).*$/, ''));
  return 'Das weiß ich über dich:\n' + lines.concat(extra).join('\n') + '\n\nÄndern: „Fragebogen". Alles löschen: „Profil löschen".';
}

// ── KV-gebunden ──

async function load(id) { return (await KV.getJSON(STATE_KEY(id)).catch(() => null)) || null; }
async function store(id, st) { await KV.set(STATE_KEY(id), Object.assign({}, st, { at: Date.now() }), STATE_TTL).catch(() => {}); }
async function record(id, granted) {
  try { await require('./privacy').recordConsent(String(id), 'wa_kennenlernen', !!granted, { version: VERSION, source: 'whatsapp-kennenlernen' }); } catch (e) {}
}
function ask(step, health, skip, vorab) {
  const q = question(step, health, skip);
  if (vorab) q.body = vorab + '\n\n' + q.body;   // A-0463: kurzer menschlicher Satz zur freien Antwort, dann die nächste Frage
  return { handled: true, reply: q };
}

// ── A-0463: freie Antwort verstehen ──
/**
 * Keine Knopf-Antwort auf den aktuellen Schritt → deuten (lib/waVerstehen).
 * → { handled, reply }              fertige Antwort (Später/Stopp/Dank/unklar)
 * → { handled:false, zwischenfrage, frage, label }   eigene Frage des Mitglieds: normal beantworten, danach stellt das System `frage` wieder
 * → { m, vorab, notiz }             erkannte Antwort (wie matchAnswer) + Satz davor + Zusatz-Notiz
 * → { handled:false }               Schalter aus (alter Stand)
 */
async function verstehen(id, step, st, o) {
  const V = require('./waVerstehen');
  if (!V.on()) return { handled: false };
  const q = question(step, st.health, st.skip);
  const titles = step.opts.map((x) => x[0]);
  const d = await V.deuten({ ablauf: 'kennenlernen', frage: step.q, optionen: titles, text: o.text, frei: !!step.free, verlauf: o.verlauf });
  if (d.art === 'spaeter' && !step.noSkip) { await store(id, Object.assign(st, { paused: true })); return { handled: true, reply: { body: TXT.later } }; }
  if (d.art === 'stopp') { await store(id, { step: null, done: true, declined: true }); return { handled: true, reply: { body: TXT.nein } }; }
  if (d.art === 'dank') return { handled: true, reply: { body: V.TXT.dank + '\n\n' + q.body, options: q.options } };
  if (d.art === 'unklar') return { handled: true, reply: { body: (d.antwort || V.TXT.unklar) + '\n\n' + q.body, options: q.options } };
  if (d.art === 'option' && d.option != null && step.opts[d.option]) return { m: { value: step.opts[d.option][1] }, vorab: V.bestaetigung(d), notiz: d.notiz, titel: d.titel };
  if (d.art === 'frei' && d.wert) return { m: { value: d.wert.slice(0, 40) }, vorab: V.bestaetigung(d), notiz: d.notiz };
  if (d.art === 'spaeter') return { handled: true, reply: { body: TXT.later } };   // letzte Frage (Angebot): nur bestätigen, Stand bleibt
  return { handled: false, zwischenfrage: true, frage: q, label: 'kennenlernen' };   // frage (auch Modell-Ausfall)
}

/** Zusatz-Notiz aus einer freien Antwort merken: Gesundheits-Schritte nur mit Einwilligung in health.note, sonst notes. */
async function merkeNotiz(id, step, st, notiz) {
  if (!notiz) return;
  try {
    const P = require('./memberProfile');
    const p = JSON.parse(JSON.stringify((await P.get(id)) || {}));
    if (step.health) {
      if (!st.health) return;
      p.health = Object.assign({ items: [], note: '' }, p.health || {}, { consent: true });
      p.health.note = [p.health.note, notiz].filter(Boolean).join('; ').slice(0, 200);
    } else {
      p.notes = (p.notes || []).concat([notiz]);
    }
    await P.save(id, p);
  } catch (e) {}
}

/**
 * Vor dem Gesprächs-Zustand (lib/waAssistant 1b) aufrufen.
 * o: { memberId, text, payload } -> { handled, reply?:{body, options?}, question?, prefix? }
 *   handled=true: nur `reply` senden, sonst nichts. handled=false + question: mit diesem Text normal weitermachen
 *   (z. B. Trainingsplan-Wunsch nach „Plan von Lena"); prefix vorher als eigene Nachricht senden.
 */
async function turn(o) {
  o = o || {};
  if (!on() || o.memberId == null) return { handled: false };
  const id = String(o.memberId);
  const t = norm(o.text);
  try {
    const P = require('./memberProfile');
    if (RX.loeschen.test(t)) {
      await P.clear(id); await KV.del(STATE_KEY(id)).catch(() => {}); await record(id, false);
      return { handled: true, reply: { body: TXT.geloescht } };
    }
    if (RX.zeigen.test(t)) return { handled: true, reply: { body: summary(await P.get(id)) } };
    const st = await load(id);
    // Knöpfe der Begrüßungs-Vorlage (fi_kl_hallo_v1 / fi_kl_checkin_v1): _1 Los geht's, _2 Später, _3 Kein Interesse
    // A-0465: gleiche Knöpfe auf der Erinnerung fi_kl_erinnerung_v1 (Weitermachen/Später/Kein Interesse) – „Später“ behält
    // einen angefangenen Fragebogen (Schritt, Einwilligung), statt ihn auf den Anfang zurückzusetzen.
    const tp = /^fi_kl_[a-z]+_v\d+_(\d)$/.exec(String(o.payload || ''));
    if (tp && tp[1] === '2') { await store(id, st && st.step && !st.done && !st.declined ? Object.assign(st, { paused: true }) : { step: 'consent', health: false, paused: true }); return { handled: true, reply: { body: TXT.later } }; }
    if (tp && tp[1] === '3') { await store(id, { step: null, done: true, declined: true }); return { handled: true, reply: { body: TXT.nein } }; }
    if (RX.start.test(t) || (tp && tp[1] === '1') || (st && st.paused && RX.weiter.test(t))) {
      if (st && st.step && st.step !== 'consent' && !st.done && !st.declined) { await store(id, Object.assign(st, { paused: false })); return ask(BY_ID[st.step], st.health, st.skip); }
      await store(id, { step: 'consent', health: false, paused: false });
      return { handled: true, reply: { body: CONSENT_Q, options: CONSENT_OPTS.map((x, i) => ({ id: 'kl:consent:' + i, title: x[0] })) } };
    }
    if (!st || !st.step || st.done) {
      if (RX.nein.test(t)) { await store(id, { step: null, done: true, declined: true }); return { handled: true, reply: { body: TXT.nein } }; }
      return { handled: false };
    }
    if (st.paused) return { handled: false };
    if (RX.later.test(t) && st.step !== 'angebot') { await store(id, Object.assign(st, { paused: true })); return { handled: true, reply: { body: TXT.later } }; }
    if (st.step === 'consent') {
      const mp = /^kl:consent:(\d)$/.exec(String(o.payload || ''));
      const jn = o.payload ? null : require('./jaNein').einwilligung(o.text);
      const hit = CONSENT_OPTS.find((x) => norm(x[0]) === t);
      const pick = mp ? CONSENT_OPTS[+mp[1]][1] : hit ? hit[1] : RX.ohne.test(t) || jn === 'nein' ? 'ohne' : jn === 'ja' ? 'alles' : null;
      if (!pick && jn === 'unklar') return { handled: true, reply: { body: CONSENT_RF, options: CONSENT_OPTS.map((x, i) => ({ id: 'kl:consent:' + i, title: x[0] })) } };
      if (!pick) return { handled: false };
      if (pick === 'spaeter') { await store(id, Object.assign(st, { paused: true })); return { handled: true, reply: { body: TXT.later } }; }
      const health = pick === 'alles';
      await record(id, health);
      const skip = planSkip(await P.get(id));
      const first = nextStep(null, health, skip);
      await store(id, { step: first.id, health: health, paused: false, started: Date.now(), skip: skip });
      return ask(first, health, skip);
    }
    const step = BY_ID[st.step];
    if (!step) return { handled: false };
    let m = matchAnswer(step, o.text, o.payload);
    let vorab = '';
    if (!m) {
      // A-0463: keine Knopf-Antwort → verstehen statt herausfallen. Ohne Schalter wie bisher: freie Frage normal beantworten, Stand bleibt.
      const d = await verstehen(id, step, st, o);
      if (!d.m) return d;
      m = d.m; vorab = d.vorab || '';
      if (d.notiz) await merkeNotiz(id, step, st, d.notiz);
    }
    if (step.id === 'angebot') {
      await store(id, { step: null, done: true, health: st.health, finished: Date.now() });
      if (m.value === 'plan_lena') return { handled: false, question: TXT.plan, prefix: TXT.fertig };
      if (m.value === 'termin') return { handled: false, question: TXT.termin, prefix: TXT.fertig };
      return { handled: true, reply: { body: TXT.fertig } };
    }
    if (!m.skip && m.value != null) {
      const nxtRaw = apply(await P.get(id), step, m.value, st.health);
      nxtRaw.kl = { v: VERSION, at: Date.now() };
      await P.save(id, nxtRaw);
    }
    const nxt = nextStep(step.id, st.health, st.skip);
    await store(id, Object.assign(st, { step: nxt ? nxt.id : null, done: !nxt }));
    return nxt ? ask(nxt, st.health, st.skip, vorab) : { handled: true, reply: { body: (vorab ? vorab + '\n\n' : '') + TXT.fertig } };
  } catch (e) {
    return { handled: false };
  }
}

module.exports = { turn, on, nextStep, planSkip, question, matchAnswer, apply, summary, totalFor, verstehen, merkeNotiz, STEPS, CONSENT_OPTS, TXT, VERSION, STATE_KEY };
