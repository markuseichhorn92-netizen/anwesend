'use strict';
/**
 * A-0575 Aufbau der Ergebnisseite: macht aus den Werten (lib/ptErgebnisse.js seitenDaten) und den Texten (lib/ptErklaerungen.js) das HTML.
 *
 * `bauen` und `alterAus` laufen im BROWSER des Kunden: lib/ptErgebnisSeite.js setzt ihren Quelltext per toString() in die Seite.
 * Deshalb: ES5, keine Zugriffe auf Dinge außerhalb der Funktion, kein DOM. So lassen sie sich hier in Node direkt testen.
 *
 * Einschätzung (A-0577): Gesamtbild, Note, Satz und Skala kommen fertig vom Server (daten.einschaetzung, Regeln in lib/ptEinschaetzung.js).
 * Hier wird nichts bewertet, nur angezeigt. Fehlt die Einschätzung, sieht die Seite aus wie in A-0575.
 *
 * Bilder ohne Note:
 *  - Kraft: Balken = Verhältnis zum eigenen höchsten Wert.
 *  - Körperfett, Muskeln, Wasser: Balken = Anteil am eigenen Gewicht, sobald keine Skala da ist.
 *  - BMI ohne Einschätzung: WHO-Skala einfarbig mit Zeiger. Unter 18 oder ohne Alter keine Skala.
 */

/** Alter in vollen Jahren aus JJJJ-MM-TT oder TT.MM.JJJJ; unklar → null. */
function alterAus(geburt, heute) {
  var s = String(geburt || ''), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s), j, mo, t;
  if (m) { j = +m[1]; mo = +m[2]; t = +m[3]; }
  else { m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s); if (!m) return null; j = +m[3]; mo = +m[2]; t = +m[1]; }
  var h = heute || new Date(), a = h.getFullYear() - j;
  if (h.getMonth() + 1 < mo || (h.getMonth() + 1 === mo && h.getDate() < t)) a--;
  return a >= 0 && a < 130 ? a : null;
}

/** T = Texte (fuerSeite) → Funktion (daten, alter) → HTML für <div id="r">. */
function bauen(T) {
  var BMI_VON = 15, BMI_BIS = 40;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function zahl(n) { var x = Number(n); if (!isFinite(x)) return esc(n); return String(Math.round(x * 100) / 100).replace('.', ','); }
  function einheit(u) { return u ? '&nbsp;<small>' + esc(u) + '</small>' : ''; }
  function text(w) { return zahl(w.wert) + (w.einheit ? '&nbsp;' + esc(w.einheit) : ''); }
  function aus(tabelle, name, ersatz) { return Object.prototype.hasOwnProperty.call(tabelle, name) ? tabelle[name] : ersatz; }
  function rund(x) { return Math.max(0, Math.min(100, Math.round(x * 10) / 10)); }

  function balken(prozent, sage, unterschrift) {
    return '<div class="sp" role="img" aria-label="' + sage + '"><i data-b="' + rund(prozent) + '"></i></div><p class="us">' + unterschrift + '</p>';
  }

  function kraftBild(w, liste) {
    if (liste.length < 2) return '';
    var top = liste[0], i;
    for (i = 1; i < liste.length; i++) if (Number(liste[i].wert) > Number(top.wert)) top = liste[i];
    if (!(Number(top.wert) > 0)) return '';
    var us = w === top ? 'Dein höchster Wert' : 'Zum Vergleich: ' + esc(top.name) + ' ' + text(top);
    return balken(Math.max(4, Number(w.wert) / Number(top.wert) * 100), esc(w.name) + ': ' + text(w) + '. ' + us, us);
  }

  // Anteil am Gewicht: Prozentwerte direkt, kg und Liter nur mit einem Gewicht vom selben Tag.
  function anteilBild(w, werte) {
    var p = null, i;
    if (w.einheit === '%') p = Number(w.wert);
    else if (w.einheit === 'kg' || w.einheit === 'l') {
      for (i = 0; i < werte.length; i++) if (werte[i].key === 'gewicht' && werte[i].einheit === 'kg' && werte[i].datum === w.datum && Number(werte[i].wert) > 0) p = Number(w.wert) / Number(werte[i].wert) * 100;
    }
    if (p == null || !isFinite(p) || p <= 0 || p > 100) return '';
    var us = w.einheit === '%' ? zahl(p) + '&nbsp;% deines Gewichts' : 'Rund ' + Math.round(p) + '&nbsp;% deines Gewichts';
    return balken(p, esc(w.name) + ': ' + us, us);
  }

  function bmiBild(w, alter) {
    if (alter == null) return '';
    if (alter < 18) return '<p class="us">' + esc(T.allgemein.bmi.jugend) + '</p>';
    var x = Number(w.wert); if (!isFinite(x) || x <= 0) return '';
    function ort(v) { return rund((v - BMI_VON) / (BMI_BIS - BMI_VON) * 100); }
    var marken = [18.5, 25, 30].map(function (v) { return '<i style="left:' + ort(v) + '%"><em>' + zahl(v) + '</em></i>'; }).join('');
    return '<div class="sk" role="img" aria-label="Dein BMI ' + zahl(x) + ' auf einer Skala mit den Marken 18,5, 25 und 30"><b style="left:' + ort(x) + '%"></b>' + marken + '</div>'
      + '<p class="us">' + esc(T.allgemein.bmi.erwachsene) + '</p>';
  }

  function farbe(n) { return /^(gut|neben|start|ohne)$/.test(n.farbe) ? n.farbe : 'ohne'; }
  function marke(n) { return n ? '<p class="no g-' + farbe(n) + '">' + esc(n.wort) + '</p>' : ''; }

  // Skala mit farbigen Zonen und Zeiger, fertig gerechnet vom Server
  function skala(s, w) {
    var spanne = Number(s.bis) - Number(s.von), start = 0;
    if (!(spanne > 0)) return '';
    function ort(v) { return rund((Number(v) - Number(s.von)) / spanne * 100); }
    var zonen = (s.zonen || []).map(function (z) {
      var ende = ort(z[0]), h = '<i class="z-' + (/^(gut|neben|mehr|offen)$/.test(z[1]) ? z[1] : 'offen') + '" style="left:' + start + '%;width:' + rund(ende - start) + '%"></i>';
      start = ende; return h;
    }).join('');
    var marken = (s.marken || []).map(function (v) { return '<i style="left:' + ort(v) + '%"><em>' + zahl(v) + '</em></i>'; }).join('');
    return '<div class="sk zs" role="img" aria-label="' + esc(w.name) + ': Zeiger bei ' + zahl(s.wert) + ' auf der Skala. ' + esc(s.text) + '"><span class="zo">' + zonen + '</span>'
      + '<b style="left:' + Math.max(2, Math.min(98, ort(s.wert))) + '%"></b>' + marken + '</div><p class="us">' + esc(s.text) + '</p>';
  }

  function gesamt(g) {
    return '<section class="ge" aria-labelledby="ge-t"><h2 id="ge-t">Dein Gesamtbild</h2><p class="gt">' + esc(g.titel) + '</p>'
      + '<p class="gs">' + g.saetze.map(esc).join(' ') + '</p>'
      + '<div class="tu"><h3>Dein nächster Schritt</h3><p>' + esc(g.schritt) + '</p></div>'
      + '<p class="gn">' + esc(g.trainer) + ' Die Einschätzung ist eine Orientierung, keine Diagnose.</p>'
      + (g.hinweise.length ? '<details><summary>So entsteht deine Einschätzung</summary>' + g.hinweise.map(function (s) { return '<p>' + esc(s) + '</p>'; }).join('') + '</details>' : '')
      + '</section>';
  }

  function karte(id, w, t, bild, datum, n) {
    return '<article class="w" id="' + id + '"><div class="wk"><h3>' + esc(w.name) + (t.kurz ? '<span>' + esc(t.kurz) + '</span>' : '') + '</h3><p class="z">' + zahl(w.wert) + einheit(w.einheit) + '</p></div>'
      + (w.datum && datum && w.datum !== datum ? '<p class="us">Gemessen am ' + esc(w.datum) + '</p>' : '')
      + marke(n) + bild
      + (n ? '<h4>Deine Einschätzung</h4><p>' + esc(n.satz) + '</p>' : '')
      + '<h4>Was bedeutet das?</h4><p>' + esc(t.bedeutung) + '</p>'
      + '<div class="tu"><h4>Was kannst du tun?</h4><p>' + esc((n && n.tipp) || t.tipp) + '</p></div></article>';
  }

  function kacheln(titel, vor, liste, noten) {
    if (!liste.length) return '';
    return '<h3 id="' + vor + '-t">' + titel + '</h3><ul class="ka" aria-labelledby="' + vor + '-t">' + liste.map(function (w, i) {
      return '<li><a href="#' + vor + '-' + i + '"><span>' + esc(w.name) + '</span> <b>' + zahl(w.wert) + einheit(w.einheit) + '</b>' + (noten[i] ? '<em class="g-' + farbe(noten[i]) + '">' + esc(noten[i].wort) + '</em>' : '') + '</a></li>';
    }).join('') + '</ul>';
  }

  // Empfehlung passend zu Mitglied oder Interessent, fertig vom Server (lib/ptEmpfehlung.js). Fehlt sie, gilt die neutrale aus T.
  function empfehlung(p) {
    return '<li><b>' + esc(p.titel) + '</b><p>' + esc(p.text) + '</p>'
      + (/^https:\/\//.test(p.url || '') ? '<p class="noprint"><a class="kp" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.knopf) + '</a></p>' : '') + '</li>';
  }

  function schritt(titel, inhalt) { return '<li><b>' + titel + '</b><p>' + inhalt + '</p></li>'; }
  var ZURUECK = '<p class="zu noprint"><a href="#ueb">Zurück zur Übersicht</a></p>';

  return function (d, alter) {
    var kraft = (d.kraft || []).map(function (k) { return { name: k.name, wert: k.wert, einheit: k.einheit || 'kg', datum: k.datum }; });
    var kp = d.koerper || {}, koerper = kp.werte || [];
    var kDatum = kraft.length ? kraft[0].datum : '';
    var e = d.einschaetzung || {}, kn = e.kraft || [], wn = e.koerper || [];
    var h = e.gesamt ? gesamt(e.gesamt) : '';

    if (kraft.length || koerper.length) {
      h += '<nav class="ue" id="ueb" tabindex="-1" aria-labelledby="ueb-t"><h2 id="ueb-t">Auf einen Blick</h2><p class="me">Tippe auf einen Wert, dann kommst du direkt zur Erklärung.</p>'
        + kacheln('Kraft', 'k', kraft, kn) + kacheln('Körper', 'a', koerper, wn) + '</nav>';
    }

    if (kraft.length) {
      h += '<section aria-labelledby="kr"><h2 id="kr">Deine Kraft</h2><p class="me">' + (kDatum ? 'Gemessen am ' + esc(kDatum) + ' an' : 'Gemessen an') + ' den Technogym-Biostrength-Geräten</p>'
        + '<p class="in">' + esc(T.allgemein.kraft.bedeutung) + '</p>'
        + (d.gewichtHinweis ? '<p class="wi">' + esc(d.gewichtHinweis) + '</p>' : '')
        + '<div class="kn">' + kraft.map(function (w, i) { return karte('k-' + i, w, aus(T.kraft, w.name, T.unbekannt.kraft), kraftBild(w, kraft), kDatum, kn[i]); }).join('') + '</div>' + ZURUECK + '</section>';
    }

    if (koerper.length) {
      var anteile = 0;
      h += '<section aria-labelledby="ko"><h2 id="ko">Deine Körperanalyse</h2><p class="me">' + (kp.datum ? 'Gemessen am ' + esc(kp.datum) + ' per' : 'Gemessen per') + ' Bioimpedanz-Messung</p>'
        + '<p class="in">' + esc(T.allgemein.koerper.bedeutung) + '</p>'
        + '<div class="kn">' + koerper.map(function (w, i) {
          var t = aus(T.koerper, w.key, T.unbekannt.koerper);
          var n = wn[i], bild = n && n.skala ? skala(n.skala, w) : (t.bild === 'anteil' ? anteilBild(w, koerper) : (t.bild === 'bmi' && !n ? bmiBild(w, alter) : ''));
          if (t.bild === 'anteil' && bild) anteile++;
          return karte('a-' + i, w, t, bild, kp.datum, n);
        }).join('') + '</div>';
      if (anteile > 1) h += '<p class="in">' + esc(T.allgemein.koerper.anteile) + '</p>';
      h += '<details><summary>' + esc(T.allgemein.naechste.titel) + '</summary><ul>' + T.allgemein.naechste.punkte.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></details>' + ZURUECK + '</section>';
    }

    var em = d.empfehlung && d.empfehlung.punkte ? d.empfehlung : T.empfehlung;
    h += '<section class="ne" aria-labelledby="uj"><h2 id="uj">' + esc(em.titel) + '</h2><p class="me">' + esc(em.einleitung) + '</p><ul>'
      + em.punkte.map(empfehlung).join('')
      + (kraft.length ? schritt('Regelmäßig dranbleiben', esc(T.allgemein.kraft.training)) : '')
      + (koerper.length ? schritt('Wenn du es genauer willst', 'Wie dein Körper Energie nutzt, zeigt die Stoffwechselanalyse. Sprich uns gern darauf an.') : '')
      + '</ul><p>Fragen? Schreib Lena einfach auf WhatsApp. Wir sind für dich da.</p></section>';

    h += '<section class="hi" aria-label="Hinweise">' + (d.hinweis ? '<p>' + esc(d.hinweis) + '</p>' : '')
      + '<p>Alle Werte sind Momentaufnahmen vom Tag deiner Messung. Dieser Link ist nur für dich und 7 Tage gültig – bitte gib ihn nicht weiter.</p>'
      + '<button type="button" id="dr" class="noprint">Als PDF sichern oder drucken</button></section>';
    return h;
  };
}

module.exports = { bauen, alterAus };
