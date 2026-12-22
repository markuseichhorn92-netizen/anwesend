'use strict';

/**
 * A-0552 Buchungs-Absicherung für den WhatsApp-Aktions-Agenten (lib/waAgent.js, Werkzeug book_appointment).
 *
 * Anlass 21.12.2026: Auf „Ja" hat das Modell book_appointment direkt aufgerufen – ohne in diesem Zug
 * Terminart und freie Slots zu holen (jede WhatsApp-Nachricht ist ein neuer Lauf ohne Werkzeug-Ergebnisse).
 * Terminart-Id, Trainer und Zeitformat waren geraten → Magicline lehnte ab → Lena schrieb „doch nicht
 * verfügbar", obwohl der Slot frei war.
 *
 * Jetzt (Schalter WA_BUCHUNG_SICHER=1):
 *  1. Terminart gegen die echte Liste prüfen (Id, sonst Titel/Wunsch über bookable.matchType).
 *  2. Gewünschte Zeit in Berliner Ortszeit lesen (mit/ohne Zeitzone) und im echten Slot-Kalender suchen.
 *  3. Gebucht wird nur mit den Werten des echten Slots (Start, Ende, Trainer).
 *  4. Ergebnis mit klarem Grund: gebucht | nicht_frei (+ echte freie Zeiten) | terminart_unklar | zeit_unklar | technik.
 *     Bei „technik" (Slot frei, Magicline lehnt trotzdem ab) gibt es einen festen Text: nie „nicht verfügbar",
 *     das Team bekommt einen Hinweis im Vorgang.
 * Wirft nie. Log ohne Personendaten (nur Grund + HTTP-Status).
 */

const TZ = 'Europe/Berlin';
const WT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function on() { return process.env.WA_BUCHUNG_SICHER === '1'; }

function p2(n) { return (n < 10 ? '0' : '') + n; }

// Berliner Ortszeit eines Zeitpunkts → { ymd:'2026-12-22', hm:'19:00', wt:'Di' }
function berlin(ms) {
  try {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const o = {}; f.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
    const ymd = o.year + '-' + o.month + '-' + o.day;
    const wd = new Date(Date.UTC(+o.year, +o.month - 1, +o.day)).getUTCDay();
    return { ymd: ymd, hm: o.hour + ':' + o.minute, wt: WT[wd] };
  } catch (e) { return null; }
}

/**
 * Gewünschten Start in Berliner Ortszeit lesen.
 * „2026-12-22T19:00:00+01:00" / „…Z" → umrechnen; „2026-12-22T19:00" / „2026-12-22 19:00" (ohne Zone) → als Berliner Zeit nehmen
 * (das Modell meint die Uhrzeit, die das Mitglied liest).
 */
function wunschZeit(s) {
  const t = String(s == null ? '' : s).trim();
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!m) return null;
  if (m[6]) { const ms = Date.parse(t.replace(' ', 'T')); return isNaN(ms) ? null : berlin(ms); }
  const y = +m[1], mo = +m[2], d = +m[3];
  const wd = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return { ymd: m[1] + '-' + m[2] + '-' + m[3], hm: p2(+m[4]) + ':' + m[5], wt: WT[wd] };
}

function tagText(b) { return b ? (b.wt + ' ' + b.ymd.slice(8, 10) + '.' + b.ymd.slice(5, 7) + '. ' + b.hm) : ''; }

// Slot aus /api/member/appointment-slots ({start,end,instructorIds}) → mit Berliner Ortszeit
function slotInfo(s) {
  const st = s && (s.start || s.startDateTime);
  const ms = Date.parse(st);
  if (!st || isNaN(ms)) return null;
  const b = berlin(ms);
  return b ? { start: st, end: (s.end || s.endDateTime || null), instructorIds: Array.isArray(s.instructorIds) ? s.instructorIds : [], b: b, ms: ms } : null;
}

// Tage von heute (Berlin) bis zum Wunschtag + 1, begrenzt auf 1…42
function tageBis(ymd, jetztMs) {
  const h = berlin(jetztMs == null ? Date.now() : jetztMs);
  if (!h || !ymd) return 14;
  const a = Date.UTC(+h.ymd.slice(0, 4), +h.ymd.slice(5, 7) - 1, +h.ymd.slice(8, 10));
  const z = Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10));
  return Math.max(1, Math.min(42, Math.round((z - a) / 86400000) + 2));
}

// Echte Ausweichzeiten: zuerst gleicher Tag (nächste zur Wunschzeit), dann folgende Tage; max n, nach Zeit sortiert
function ausweich(slots, w, n) {
  const min = function (hm) { return +hm.slice(0, 2) * 60 + +hm.slice(3, 5); };
  const wMin = w ? min(w.hm) : 0;
  const nach = w ? slots.filter(function (s) { return s.b.ymd >= w.ymd; }) : slots.slice();
  const list = (nach.length ? nach : slots.slice());
  list.sort(function (a, b) {
    const ga = w && a.b.ymd === w.ymd ? 0 : 1, gb = w && b.b.ymd === w.ymd ? 0 : 1;
    if (ga !== gb) return ga - gb;
    if (ga === 0) { const da = Math.abs(min(a.b.hm) - wMin), db = Math.abs(min(b.b.hm) - wMin); if (da !== db) return da - db; }
    return a.ms - b.ms;
  });
  return list.slice(0, n || 5).sort(function (a, b) { return a.ms - b.ms; });
}

function log(grund, extra) { try { console.log('[buchung-sicher] ' + JSON.stringify(Object.assign({ grund: grund }, extra || {}))); } catch (e) {} }

/**
 * Bucht abgesichert. api(method, path, body) → JSON (wie waAgent.callApi, wirft nie).
 * opts: { jetzt?: ms, notiz?: async (text) => void }
 * → { ok, grund, message, tag?, startDateTime?, endDateTime?, freieZeiten?, terminarten?, fest? }
 */
async function buchen(api, input, opts) {
  input = input || {}; opts = opts || {};
  try {
    // 1) Terminart
    const tr = await api('GET', '/api/member/bookable');
    const types = (tr && Array.isArray(tr.types) ? tr.types : []).map(function (t) { return { id: t.id, title: t.title, duration: t.duration || null }; });
    let typ = null;
    if (types.length) {
      typ = types.find(function (t) { return String(t.id) === String(input.bookableAppointmentId || '').trim(); }) || null;
      if (!typ) {
        const m = require('./bookable').matchType(types, [input.title, input.bookableAppointmentId].filter(Boolean).join(' '));
        if (m && m.type) typ = m.type;
        else {
          log('terminart_unklar');
          return { ok: false, grund: 'terminart_unklar', message: 'Die Terminart ist nicht eindeutig. Frag das Mitglied, welche dieser Terminarten es möchte, und buche dann erneut.', terminarten: (m && m.kandidaten && m.kandidaten.length ? m.kandidaten : types).slice(0, 10).map(function (t) { return { id: t.id, title: t.title }; }) };
        }
      }
    } else if (/^\d+$/.test(String(input.bookableAppointmentId || ''))) {
      typ = { id: String(input.bookableAppointmentId), title: input.title || '' };   // Liste gerade nicht lesbar → Id so nehmen, der Slot-Abgleich prüft sie
    } else {
      log('technik', { wo: 'terminarten' });
      return { ok: false, grund: 'technik', message: 'Terminarten gerade nicht lesbar.' };
    }

    // 2) Wunschzeit + echter Slot
    const w = wunschZeit(input.startDateTime);
    if (!w) {
      log('zeit_unklar');
      return { ok: false, grund: 'zeit_unklar', message: 'Startzeit nicht lesbar. Hole die freien Slots mit find_appointment_slots und buche mit deren startDateTime.' };
    }
    const sr = await api('GET', '/api/member/appointment-slots?id=' + encodeURIComponent(typ.id) + '&days=' + tageBis(w.ymd, opts.jetzt));
    if (!sr || sr.ok === false || !Array.isArray(sr.slots)) {   // A-0571: Kalenderfehler ist nicht „nicht frei“
      log('technik', { wo: 'slots' });
      return { ok: false, grund: 'technik', message: 'Kalender gerade nicht lesbar.' };
    }
    const slots = sr.slots.map(slotInfo).filter(Boolean);
    const treffer = slots.find(function (s) { return s.b.ymd === w.ymd && s.b.hm === w.hm; });
    if (!treffer && sr.lueckenhaft && Array.isArray(sr.tage) && sr.tage.indexOf(w.ymd) < 0) {   // A-0571: der Wunschtag selbst war nicht lesbar
      log('technik', { wo: 'tag' });
      return { ok: false, grund: 'technik', message: 'Kalender für diesen Tag gerade nicht lesbar.' };
    }
    if (!treffer) {
      const frei = ausweich(slots, w, 5);
      log('nicht_frei', { frei: frei.length });
      return { ok: false, grund: 'nicht_frei', tag: tagText(w), message: tagText(w) + ' ist laut Kalender nicht frei. Biete NUR diese echten freien Zeiten an (genau so geschrieben).', freieZeiten: frei.map(function (s) { return { tag: tagText(s.b), startDateTime: s.start, endDateTime: s.end }; }), bookableAppointmentId: String(typ.id) };
    }

    // 3) Buchen mit den echten Slot-Werten
    const br = await api('POST', '/api/member/appointment-book', { bookableAppointmentId: typ.id, startDateTime: treffer.start, endDateTime: treffer.end, instructorIds: treffer.instructorIds.length ? treffer.instructorIds : undefined, title: input.title || typ.title });
    const tag = tagText(treffer.b);
    if (br && br.ok) {
      log('gebucht');
      return { ok: true, grund: 'gebucht', tag: tag, startDateTime: treffer.start, endDateTime: treffer.end, terminart: typ.title || '', message: (br.message || 'Dein Termin ist gebucht! ✓') };
    }

    // 4) Slot frei, Buchung trotzdem abgelehnt → nie „nicht verfügbar"; Team informieren
    log('technik', { wo: 'buchung', ml: (br && br.mlStatus) || 0 });
    if (typeof opts.notiz === 'function') {
      try { await opts.notiz('⚠️ Termin-Buchung per WhatsApp fehlgeschlagen (A-0552): ' + (typ.title || 'Termin') + ' ' + tag + ' Uhr war laut Kalender frei, Magicline lehnte die Buchung ab (HTTP ' + ((br && br.mlStatus) || '?') + '). Bitte manuell eintragen und kurz bestätigen.'); } catch (e) {}
    }
    return {
      ok: false, grund: 'technik', tag: tag,
      message: 'Slot ist frei, die Buchung hat technisch nicht geklappt. Das Team ist informiert.',
      fest: { text: 'Der Termin am ' + tag + ' Uhr ist frei – die Buchung hat bei mir gerade technisch nicht geklappt. Ich habe dem Team Bescheid gegeben: Es trägt dich ein und meldet sich kurz bei dir. 🙏' },
    };
  } catch (e) {
    log('technik', { wo: 'fehler' });
    return { ok: false, grund: 'technik', message: 'Buchung gerade nicht möglich.' };
  }
}

// Prompt-Satz (nur mit Schalter)
const REGEL = 'BUCHUNGS-REGEL (A-0552): Bestätigt das Mitglied einen Termin („ja", Uhrzeit, Knopf), rufe book_appointment mit Terminart und Wunschzeit auf (startDateTime in Berliner Ortszeit, z. B. 2026-12-22T19:00) – das System sucht den echten Slot und Trainer selbst. '
  + 'Schreib „nicht frei" oder „nicht verfügbar" NUR, wenn book_appointment grund „nicht_frei" meldet; bei grund „technik" nie.';

module.exports = { on, buchen, wunschZeit, berlin, tagText, ausweich, tageBis, REGEL };
