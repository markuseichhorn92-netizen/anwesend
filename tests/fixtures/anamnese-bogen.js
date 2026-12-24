/* A-0540 Anamnesebogen /b/<id>: Ziele, Erfahrung, Gesundheit (nur mit Einwilligung), Alltag, Zusammenfassung, Ändern, Löschen.
   Keine Daten im Browser-Speicher, nichts in der Adresse. Speichern übernimmt die Zentrale (verschlüsselt, lib/anamnese.js). */
(function () {
  var m = /\/b\/([a-zA-Z0-9]{12})\/?$/.exec(location.pathname);
  var BASIS = location.pathname.replace(/\/b\/[a-zA-Z0-9]{12}\/?$/, '');
  var $ = function (id) { return document.getElementById(id); };
  // Wortlaut = Nachweistext anamnese_link in der Zentrale (lib/privacy.js) – ein Test vergleicht beides. ENTWURF zur Datenschutz-Prüfung.
  var EINW_TEXT = 'Ich bin einverstanden, dass Fit-Inn Trier meine Gesundheitsangaben aus diesem Bogen speichert, damit meine Trainerin oder mein Trainer das Training sicher auf mich abstimmen kann. Die Angaben sehen nur Trainer von Fit-Inn. Sie werden verschlüsselt gespeichert und nicht weitergegeben. Beschwerden (z. B. Knie, Rücken) werden zusätzlich in meinem Trainingsprofil bei Technogym MyWellness vermerkt. Die Angabe ist freiwillig – ohne sie kann ich trotzdem trainieren. Ich kann die Einwilligung jederzeit widerrufen (Link „Angaben löschen“, an der Theke oder per Nachricht an Lena); dann werden die Angaben gelöscht. Das ist keine ärztliche Untersuchung und keine Diagnose.';
  var DS = [
    'Verantwortlich: Fit-Inn Trier, Auf Hirtenberg 8, 54296 Trier, info@fit-inn-trier.de.',
    'Wofür: Dein Trainer bereitet deinen Termin vor und stimmt das Training sicher auf dich ab. Keine Werbung, keine Weitergabe, keine Diagnose, keine ärztliche Beratung.',
    'Rechtsgrundlage: Ziele, Erfahrung und Alltag – Vorbereitung deines Termins (Art. 6 Abs. 1 lit. b DSGVO). Gesundheitsangaben – nur mit deiner ausdrücklichen Einwilligung (Art. 9 Abs. 2 lit. a DSGVO). Freiwillig; ohne Angaben kannst du genauso trainieren.',
    'Wer sieht es: nur das Trainer-Team von Fit-Inn Trier (Anmeldung nötig, jeder Zugriff wird protokolliert). In deinem Trainingsprofil bei Technogym MyWellness stehen zusätzlich deine Beschwerden mit Körperstelle, ein Farbpunkt und ein Link für deinen Trainer (der Link öffnet nur mit Trainer-Anmeldung). Herz-Kreislauf, Medikamente und Schwangerschaft gehen nicht an MyWellness.',
    'Wo und wie: verschlüsselt gespeichert (eigener Server, Speicher-Dienst als Auftragsverarbeiter).',
    'Wie lange: ohne Mitgliedschaft 3 Monate nach dem Termin, dann automatisch gelöscht. Als Mitglied, solange du Mitglied bist, spätestens 3 Monate nach Vertragsende. Mit „Angaben löschen“ sofort.',
    'Deine Rechte: Auskunft, Berichtigung, Löschung, Widerruf (jederzeit, mit Wirkung für die Zukunft) und Beschwerde bei der Aufsichtsbehörde (Landesbeauftragter für den Datenschutz Rheinland-Pfalz).',
    'Dieser persönliche Link gehört nur dir und gilt bis kurz nach deinem Termin. Bitte gib ihn nicht weiter.'
  ];
  var ZIELE = [['Fitter / ausdauernder', 'fitter'], ['Kraft / Muskeln', 'kraft'], ['Abnehmen', 'abnehmen'], ['Rücken / Haltung', 'ruecken'], ['Beweglichkeit', 'beweglich'], ['Gesund bleiben / älter werden', 'gesund'], ['Stress abbauen', 'stress'], ['Nach Verletzung / Reha wieder rein', 'reha']];
  var HAEUFIG = [['1×', '1'], ['2×', '2'], ['3×', '3'], ['öfter', 'mehr']];
  var ERF = [['Neu dabei', 'neu'], ['Früher mal trainiert', 'frueher'], ['Trainiere regelmäßig', 'regel']];
  var BESCH = [['Rücken', 'ruecken', 0], ['Nacken', 'nacken', 0], ['Schulter', 'schulter', 1], ['Knie', 'knie', 1], ['Hüfte', 'huefte', 1], ['Andere Stelle', 'andere', 0]];
  var JANEIN = [['Nein', 'nein'], ['Ja', 'ja'], ['Möchte ich nicht sagen', '']];
  var SCHW = [['Nein / trifft nicht zu', 'nein'], ['Ja', 'ja'], ['Keine Angabe', 'keine_angabe']];
  var SEITEN = [['Links', 'l'], ['Rechts', 'r'], ['Beide', 'b']];
  var ARBEIT = [['Sitzend', 'sitzend'], ['Stehend', 'stehend'], ['Körperlich', 'koerperlich']];
  var SCHLAF = [['Gut', 'gut'], ['Geht so', 'geht'], ['Schlecht', 'schlecht']];
  var STRESS = [['Wenig', 'wenig'], ['Mittel', 'mittel'], ['Viel', 'viel']];
  var ERN = [['Ja, gern', 'ja'], ['Nein, danke', 'nein']];
  var JN_FRAGEN = ['op12', 'gelenkersatz', 'herz', 'belastung', 'chronisch', 'medis', 'arztAbgeraten'];
  var zustand = { vorname: '', termin: '', art: '' };

  function zufall(n) { var z = 'abcdefghijklmnopqrstuvwxyz0123456789', a = new Uint8Array(n), t = ''; (window.crypto || window.msCrypto).getRandomValues(a); for (var i = 0; i < n; i++) t += z[a[i] % 36]; return t; }
  var SITZUNG = zufall(24);
  function el(t, a, kids) { var e = document.createElement(t); for (var k in (a || {})) { if (k === 'text') e.textContent = a[k]; else e.setAttribute(k, a[k]); } (kids || []).forEach(function (c) { e.appendChild(c); }); return e; }
  function zeige(id) { ['lade', 'meldung', 'formular'].forEach(function (x) { $(x).hidden = (x !== id); }); try { $('haupt').focus({ preventScroll: true }); window.scrollTo(0, 0); } catch (e) {} }
  function meldung(titel, absaetze, knoepfe) {
    var k = $('meldung'); k.innerHTML = '';
    k.appendChild(el('h1', { text: titel }));
    (absaetze || []).forEach(function (t) { if (!t) return; var c = typeof t === 'object' ? t : { text: t }; k.appendChild(el('p', { text: c.text, 'class': c.rot ? 'rot' : (c.text.indexOf('\n') >= 0 ? 'zus' : '') })); });
    var st = el('div', { 'class': 'stapel' }); (knoepfe || []).forEach(function (b) { var x = el('button', { type: 'button', 'class': b.zweit ? 'knopf zweit' : 'knopf', text: b.text }); x.onclick = b.tun; st.appendChild(x); }); k.appendChild(st);
    zeige('meldung');
  }
  var TEL = 'Ruf uns gern an: 0651 308524.';

  function pillen(host, liste, art, name) {
    liste.forEach(function (o, i) {
      var id = name + '_' + i, inp = el('input', { type: art, id: id, name: name, value: o[1] });
      host.appendChild(el('div', { 'class': 'pille' }, [inp, el('label', { 'for': id, text: o[0] })]));
    });
  }
  function werte(name) { var out = []; var l = document.getElementsByName(name); for (var i = 0; i < l.length; i++) if (l[i].checked) out.push(l[i].value); return out; }
  function wert(name) { return werte(name)[0] || ''; }
  function toggle(name, box) { $(box).hidden = wert(name) !== 'ja'; }

  function aufbauen() {
    pillen($('ziele'), ZIELE, 'checkbox', 'ziel'); pillen($('haeufigkeit'), HAEUFIG, 'radio', 'haeufig');
    pillen($('erfahrung'), ERF, 'radio', 'erf');
    pillen($('beschwerden'), [['Keine Beschwerden', 'keine']].concat(BESCH.map(function (b) { return [b[0], b[1]]; })), 'checkbox', 'besch');
    JN_FRAGEN.forEach(function (f) { pillen($(f), JANEIN, 'radio', f); });
    pillen($('schwanger'), SCHW, 'radio', 'schw');
    pillen($('arbeit'), ARBEIT, 'radio', 'arbeit'); pillen($('schlaf'), SCHLAF, 'radio', 'schlaf'); pillen($('stress'), STRESS, 'radio', 'stress'); pillen($('ernaehrung'), ERN, 'radio', 'ern');
    $('einwText').textContent = EINW_TEXT;
    var ds = $('dsText'); DS.forEach(function (t) { ds.appendChild(el('p', { text: t })); });
    function seiten() {
      var host = $('seiten'), vorher = {}; BESCH.forEach(function (b) { if (b[2]) vorher[b[1]] = wert('seite_' + b[1]); }); host.innerHTML = '';
      BESCH.forEach(function (b) {
        if (!b[2]) return; var c = document.querySelector('input[name=besch][value=' + b[1] + ']'); if (!c || !c.checked) return;
        var box = el('div', { 'class': 'seite' }, [el('p', { text: 'Welche Seite: ' + b[0] + '?', id: 'sl_' + b[1] })]);
        var ph = el('div', { 'class': 'pillen', role: 'radiogroup', 'aria-labelledby': 'sl_' + b[1] }); pillen(ph, SEITEN, 'radio', 'seite_' + b[1]);
        var r = ph.querySelectorAll('input'); for (var j = 0; j < r.length; j++) r[j].checked = (r[j].value === vorher[b[1]]);
        box.appendChild(ph); host.appendChild(box);
      });
    }
    $('beschwerden').addEventListener('change', function (e) {
      var keine = document.querySelector('input[name=besch][value=keine]');
      if (e.target === keine && keine.checked) { var l = document.getElementsByName('besch'); for (var i = 0; i < l.length; i++) if (l[i] !== keine) l[i].checked = false; }
      else if (e.target !== keine && e.target.checked) keine.checked = false;
      seiten();
    });
    $('op12').addEventListener('change', function () { toggle('op12', 'opTextBox'); });
    $('chronisch').addEventListener('change', function () { toggle('chronisch', 'chronTextBox'); });
    $('medis').addEventListener('change', function () { toggle('medis', 'medisTextBox'); });
    $('einwilligung').addEventListener('change', function () { $('gesundFragen').hidden = !$('einwilligung').checked; });
  }

  function daten() {
    var einw = $('einwilligung').checked;
    var d = { ziele: werte('ziel'), zielFrei: $('zielFrei').value, haeufigkeit: wert('haeufig'), erfahrung: wert('erf'), sportAktuell: $('sportAktuell').value, einwilligung: einw ? 'ja' : 'nein',
      alltag: { arbeit: wert('arbeit'), schlaf: wert('schlaf'), stress: wert('stress'), ernaehrungTipps: wert('ern') } };
    if (einw) {
      var bs = werte('besch'), keine = bs.indexOf('keine') >= 0;
      d.gesundheit = { keine: keine, beschwerden: keine ? [] : bs.map(function (k) { var o = { k: k }, s = wert('seite_' + k); if (s) o.seite = s; return o; }),
        beschreibung: $('beschreibung').value, opText: $('opText').value, chronischText: $('chronischText').value, medisText: $('medisText').value, schwanger: wert('schw') };
      JN_FRAGEN.forEach(function (f) { d.gesundheit[f] = wert(f); });
    }
    return d;
  }
  function post(aktion, extra) {
    var body = { sitzung: SITZUNG, id: m[1], aktion: aktion }; for (var k in (extra || {})) body[k] = extra[k];
    return fetch(BASIS + '/api/bogen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); }).catch(function () { return { ok: false, grund: 'nicht_erreichbar' }; });
  }
  function fehlerText(g) {
    if (g === 'abgelaufen') return 'Dieser Link ist abgelaufen – dein Termin ist schon vorbei.';
    if (g === 'zu_oft') return 'Das waren gerade zu viele Versuche. Bitte probier es in einer Stunde noch einmal.';
    if (g === 'nicht_erreichbar') return 'Gerade keine Verbindung. Bitte versuch es gleich noch einmal.';
    if (g === 'leer') return 'Du hast noch nichts ausgewählt. Tippe etwas an – oder wähle unten „Lieber nicht“.';
    return 'Das hat gerade nicht geklappt. Bitte versuch es gleich noch einmal – oder sag deinem Trainer einfach vor Ort Bescheid.';
  }
  function grundSeite(g) {
    if (g === 'abgelaufen') return meldung('Dieser Link ist abgelaufen', ['Dein Termin ist schon vorbei, deshalb nehmen wir hier keine Angaben mehr an. Dein Trainer bespricht alles gern vor Ort mit dir.', TEL]);
    if (g === 'aus') return meldung('Gerade nicht verfügbar', ['Diese Seite ist im Moment noch nicht freigeschaltet. Das ist nicht schlimm: Dein Trainer bespricht alles vor Ort mit dir.', TEL]);
    if (g === 'nicht_erreichbar' || g === 'fehler' || g === 'zu_oft') return meldung('Gerade klappt es nicht', [fehlerText(g), TEL], [{ text: 'Nochmal versuchen', tun: function () { location.reload(); } }]);
    return meldung('Diesen Link kennen wir nicht', ['Bitte öffne den Link direkt aus deiner Termin-Bestätigung. Wenn du Hilfe brauchst:', TEL]);
  }
  function danke(r) {
    var abs = ['Danke dir! 💪 Dein Trainer ist jetzt gut vorbereitet.', r.text || ''];
    if (r.hinweis) abs.push({ text: r.hinweis, rot: true });
    abs.push(r.keineDiagnose || 'Das ist keine ärztliche Untersuchung und keine Diagnose.');
    meldung('Danke – bis bald!', abs, [{ text: 'Meine Angaben ändern', zweit: true, tun: neu }, { text: 'Angaben löschen', zweit: true, tun: loeschen }]);
  }
  function neu() { $('formular').reset(); $('gesundFragen').hidden = true; $('seiten').innerHTML = ''; ['opTextBox', 'chronTextBox', 'medisTextBox'].forEach(function (b) { $(b).hidden = true; }); formular(); }
  function loeschen() {
    meldung('Angaben löschen?', ['Wir löschen deinen Fragebogen, die Einträge in deinem Trainingsprofil und den Hinweis für deinen Trainer. Dein Termin bleibt bestehen.'],
      [{ text: 'Ja, alles löschen', tun: function () { post('loeschen').then(function (r) { if (r.ok) meldung('Erledigt', ['Deine Angaben sind gelöscht. Dein Trainer bespricht alles vor Ort mit dir.']); else grundSeite(r.grund); }); } },
       { text: 'Doch nicht', zweit: true, tun: function () { zeigen(); } }]);
  }
  function zeigen() {
    post('zeigen').then(function (r) {
      if (!r.ok) return grundSeite(r.grund);
      if (!r.hat) return formular();
      meldung('Deine Angaben', [r.text || '', 'Neu ausfüllen ersetzt deine bisherigen Angaben.'], [{ text: 'Neu ausfüllen', tun: neu }, { text: 'Angaben löschen', zweit: true, tun: loeschen }]);
    });
  }
  function formular() {
    $('intro').textContent = 'Hallo' + (zustand.vorname ? ' ' + zustand.vorname : '') + ', damit dein Trainer' + (zustand.termin ? ' am ' + zustand.termin : '') + ' gut vorbereitet ist.';
    $('fehler').hidden = true; zeige('formular'); fortschritt();
  }
  function terminText(ms) {
    try { return new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }).format(new Date(ms)) + ' Uhr'; } catch (e) { return ''; }
  }
  function absenden(e) {
    e.preventDefault();
    var b = $('senden'), f = $('fehler'); f.hidden = true; b.disabled = true; b.textContent = 'Wird gesendet …';
    post('speichern', { daten: daten() }).then(function (r) {
      b.disabled = false; b.textContent = 'Fragebogen abschicken';
      if (r.ok) return danke(r);
      if (r.grund === 'abgelaufen' || r.grund === 'unbekannt' || r.grund === 'aus') return grundSeite(r.grund);
      f.textContent = fehlerText(r.grund); f.hidden = false; try { f.scrollIntoView({ block: 'center' }); } catch (x) {}
    });
  }

  // A-0659 mobil: Fortschritt oben (Schritt X von 4), Tastatur verdeckt keine Felder
  var ABSCHNITTE = ['Deine Ziele', 'Trainingserfahrung', 'Gesundheit (freiwillig)', 'Dein Alltag'];
  function fortschritt() {
    var fs = [1, 2, 3, 4].map(function (i) { return $('abschnitt' + i); }), grenze = window.innerHeight * 0.4, ix = 0;
    fs.forEach(function (f, i) { if (f.getBoundingClientRect().top <= grenze) ix = i; });
    var links = document.querySelectorAll('#schritte li');
    for (var i = 0; i < links.length; i++) { links[i].className = i < ix ? 'fertig' : (i === ix ? 'aktiv' : ''); if (i === ix) links[i].setAttribute('aria-current', 'step'); else links[i].removeAttribute('aria-current'); }
    $('balken').style.width = ((ix + 1) * 25) + '%'; $('schrittText').textContent = 'Schritt ' + (ix + 1) + ' von 4 · ' + ABSCHNITTE[ix];
  }
  var wartet = false;
  function planen() { if (wartet) return; wartet = true; (window.requestAnimationFrame || setTimeout)(function () { wartet = false; fortschritt(); }); }
  window.addEventListener('scroll', planen, { passive: true }); window.addEventListener('resize', planen);
  document.addEventListener('focusin', function (e) {
    var t = e.target; if (!t || !/^(INPUT|TEXTAREA)$/.test(t.tagName) || t.type === 'checkbox' || t.type === 'radio') return;
    setTimeout(function () { try { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (x) {} }, 320);
  });
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('#schritte a') : null; if (!a) return; e.preventDefault();
    var z = $(a.getAttribute('href').slice(1)); if (z) { try { z.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (x) { z.scrollIntoView(); } }
  });

  if (!m) { aufbauen(); grundSeite('unbekannt'); return; }
  aufbauen();
  $('formular').addEventListener('submit', absenden);
  $('lieberNicht').onclick = function () { meldung('Alles klar!', ['Kein Problem – dein Trainer bespricht alles vor Ort mit dir. Wenn du es dir anders überlegst, ist dieser Link bis kurz nach deinem Termin gültig.']); };
  post('laden').then(function (r) {
    if (!r.ok) return grundSeite(r.grund);
    zustand.vorname = r.vorname || ''; zustand.termin = r.termin ? terminText(r.termin) : ''; zustand.art = r.art || '';
    if (r.hat) { $('formular').hidden = true; return meldung('Du hast den Fragebogen schon ausgefüllt', ['Du kannst deine Angaben ansehen, neu ausfüllen oder löschen.'], [{ text: 'Meine Angaben ansehen', tun: zeigen }, { text: 'Neu ausfüllen', zweit: true, tun: neu }, { text: 'Angaben löschen', zweit: true, tun: loeschen }]); }
    formular();
  });
})();
