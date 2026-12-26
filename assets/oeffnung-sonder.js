/* A-0749 Sonderöffnungszeiten – reine Rechenlogik für die Karte „Öffnungszeiten“ (Browser + Node-Test). */
(function (root) {
  'use strict';
  var TAGE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  function hm(s) { var p = String(s).split(':'); return parseInt(p[0], 10) * 60 + parseInt(p[1] || '0', 10); }
  function fmt(m) { var h = Math.floor(m / 60), mm = m % 60; return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm; }
  // Datum/Uhrzeit in Berlin (Gerätezeitzone egal): { datum:'2026-12-26', min:598, tag:6 (So=0) }
  function berlin(d) {
    var f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    var o = {}; f.formatToParts(d || new Date()).forEach(function (p) { o[p.type] = p.value; });
    var datum = o.year + '-' + o.month + '-' + o.day;
    return { datum: datum, min: parseInt(o.hour, 10) * 60 + parseInt(o.minute, 10), tag: new Date(datum + 'T12:00:00Z').getUTCDay() };
  }
  function tagVon(datum) { return new Date(datum + 'T12:00:00Z').getUTCDay(); }
  function kurz(datum) { return datum.slice(8, 10) + '.' + datum.slice(5, 7) + '.'; }
  // Kommende Sondertage ab heute (höchstens `max`, höchstens `tage` Tage voraus); heute zuerst
  function kommende(sonder, jetzt, max, tage) {
    var heute = jetzt.datum, grenze = new Date(heute + 'T12:00:00Z').getTime() + (tage || 21) * 86400000;
    return (Array.isArray(sonder) ? sonder : []).filter(function (s) { return s && s.date >= heute && new Date(s.date + 'T12:00:00Z').getTime() <= grenze; }).slice(0, max || 6);
  }
  function zeitText(s) { return s.closed ? 'Geschlossen' : s.slots.map(function (x) { return fmt(hm(x.open)) + ' – ' + fmt(hm(x.close)); }).join(' · '); }
  function zeile(s, jetzt) {
    var heute = s.date === jetzt.datum;
    return { datum: s.date, heute: heute, label: (heute ? 'Heute ' : '') + TAGE[tagVon(s.date)] + ' ' + kurz(s.date) + (s.name ? ' · ' + s.name : ''), zeit: zeitText(s) };
  }
  // Status heute: null = kein Sondertag (normale Zeiten gelten), sonst true/false
  function offenHeute(sonder, jetzt) {
    var s = (Array.isArray(sonder) ? sonder : []).filter(function (x) { return x && x.date === jetzt.datum; })[0];
    if (!s) return null;
    if (s.closed) return false;
    return s.slots.some(function (x) { return jetzt.min >= hm(x.open) && jetzt.min < hm(x.close); });
  }
  var api = { berlin: berlin, kommende: kommende, zeile: zeile, offenHeute: offenHeute, zeitText: zeitText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.OeffnungSonder = api;
})(typeof window !== 'undefined' ? window : this);
