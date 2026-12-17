'use strict';

/**
 * Fit-Inn-PDF-Vorlage (A-0395) – EIN Layout für alle Bestätigungen, wiederverwendbar (auch Lena-Zentrale A-0396).
 * -----------------------------------------------------------------------------
 * Aufbau (wie bisher im Mitgliederbereich, nur im Fit-Inn-Design nach Markenrichtlinie 1.1):
 *   Kopfband Petrol mit weißem Vektor-Logo + Ausstellungsdatum/Mitglied-Nr. · dünne Akzentlinie Orange (sparsam)
 *   Titelblock: Eyebrow (Türkis), Titel, Name · Datenfeld/Kennzahlen · Bestätigungssatz · Hinweis
 *   Studio-Block + Siegel, Hinweis „maschinell erstellt, ohne Unterschrift gültig“ (keine Unterschrift-/Datumszeile)
 *   Fuß auf jeder Seite: Studio-Adresse/Kontakt + „Seite x von y“.
 * Farben: Petrol #0A4958, Türkis #107E97, Akzent #FFB54F, Tinte #14252D, Fläche #F4FAFB, Linie #DCEAEE.
 * Schrift: Helvetica (Ersatzschrift der Richtlinie). Reine Funktionen: Daten rein -> PDF-Buffer, kein Netz, deterministisch.
 *
 * API (alle -> Buffer):
 *   attendance({ member:{firstName,lastName,customerNumber}, from:'YYYY-MM-DD', to, dates:['YYYY-MM-DD'…], viaStudioDays?:bool, issued:'YYYY-MM-DD' })
 *   membership({ member, contract:{startDate:'TT.MM.JJJJ', endDate?, active?, rateName?}, issued, fee? })
 *     fee = lib/beitrag.summary(...) -> Kasten „Beitrag“ (Vertragsbeitrag, gezahlt/hochgerechnet je Jahr)
 *   contractCover({ member, contract:{rateName?, startDate?}, issued })   // Deckblatt zur Vertragskopie (1 Seite)
 * Weitere Dokumente: Doc/frame()/panel()/signature() exportiert, damit die Zentrale eigene Seiten im selben Look baut.
 */

const { Doc } = require('./pdfDoc');

const C = { petrol: '#0A4958', tuerkis: '#107E97', akzent: '#FFB54F', ink: '#14252D', body: '#2E3E46', muted: '#475467', soft: '#F4FAFB', line: '#DCEAEE', hell: '#9FCBD5', label: '#667085' };
const M = 16, W = 210, CW = W - 2 * M;
const BOTTOM = 270;                                  // ab hier Seitenumbruch (Fuß ab 283)
const STUDIO = { name: 'Fit-Inn Trier', street: 'Auf Hirtenberg 8', city: '54296 Trier', mail: 'info@fit-inn-trier.de', web: 'fit-inn-trier.de', tel: '0651 308524' };
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

function deDate(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? (m[3] + '.' + m[2] + '.' + m[1]) : String(iso || ''); }
function fullName(m) { return (((m && m.firstName) || '') + ' ' + ((m && m.lastName) || '')).trim() || 'Mitglied'; }

// Weiterführende Seiten: schlanker Kopf (Logo petrol + Titel rechts) + Linie
function slimHeader(title, name) {
  return (d) => {
    d.logo(M, 11, 34, C.petrol);
    d.text(title + (name ? ' · ' + name : ''), W - M, 15.6, { size: 8.5, color: C.muted, align: 'right' });
    d.line(M, 21, W - M, 21, { color: C.line, lw: 0.3 });
    d.y = 32;
  };
}

function footer(d, no, n) {
  d.line(M, 284, W - M, 284, { color: C.line, lw: 0.3 });
  d.text(STUDIO.name + ' · ' + STUDIO.street + ' · ' + STUDIO.city, M, 289, { size: 8, color: C.muted });
  d.text('Tel. ' + STUDIO.tel + ' · ' + STUDIO.mail + ' · ' + STUDIO.web, M, 293, { size: 8, color: C.label });
  d.text('Seite ' + no + ' von ' + n, W - M, 289, { size: 8, color: C.label, align: 'right' });
}

// Kopfband + Titelblock. -> y unter dem Titelblock
function frame(d, o) {
  d.rect(0, 0, W, 36, { fill: C.petrol });
  d.rect(0, 36, W, 1.2, { fill: C.akzent });
  d.logo(M, 11.2, 54, '#FFFFFF');
  d.text('Ausgestellt am ' + deDate(o.issued), W - M, 15.5, { size: 9, color: '#FFFFFF', align: 'right' });
  if (o.memberNo) d.text('Mitglied-Nr. ' + o.memberNo, W - M, 21, { size: 8.5, color: C.hell, align: 'right' });
  d.text(String(o.eyebrow).toUpperCase(), M, 51, { size: 8.5, bold: true, color: C.tuerkis, cs: 0.6 });
  d.text(o.title, M, 60.5, { size: 22, bold: true, color: C.ink });
  d.text(o.subtitle || '', M, 68, { size: 13, color: C.muted });
  if (o.pill) {
    const pw = d.w(o.pill.text, 9.5, true) + 11, px = W - M - pw;
    d.rect(px, 46, pw, 8.5, { fill: o.pill.bg, r: 4.25 });
    d.text(o.pill.text, px + pw / 2, 51.6, { size: 9.5, bold: true, color: o.pill.fg, align: 'center' });
  }
  return 80;
}

// Datenfeld (2 Spalten, Label oben / Wert darunter) -> neue y
function panel(d, y, fields) {
  const cols = 2, padX = 8, padY = 7, cellH = 13.5, rows = Math.ceil(fields.length / cols);
  const h = padY * 2 + rows * cellH - 3;
  d.rect(M, y, CW, h, { fill: C.soft, stroke: C.line, lw: 0.3, r: 3 });
  d.rect(M, y + 4, 1.1, h - 8, { fill: C.tuerkis });
  const colW = (CW - padX * 2) / cols;
  fields.forEach((f, i) => {
    const cx = M + padX + (i % cols) * colW, cy = y + padY + Math.floor(i / cols) * cellH;
    d.text(String(f[0]).toUpperCase(), cx, cy + 2.2, { size: 7.4, bold: true, color: C.label, cs: 0.3 });
    d.text(String(f[1] == null || f[1] === '' ? '—' : f[1]), cx, cy + 8.4, { size: 11.5, bold: true, color: C.ink });
  });
  return y + h;
}

// Studio-Block + Siegel (ohne Unterschrift-/Datumszeile, A-0395). -> neue y
function signature(d, y, issued, bottom) {
  if (y + 44 > (bottom || BOTTOM)) { d.addPage(); y = d.y; }
  const sy = y + 14;
  d.text(STUDIO.name, M, sy, { size: 11, bold: true, color: C.ink });
  d.text(STUDIO.street + ' · ' + STUDIO.city, M, sy + 5.5, { size: 9, color: C.muted });
  d.text(STUDIO.mail + ' · ' + STUDIO.web, M, sy + 10.5, { size: 9, color: C.muted });
  const cx = W - M - 14, cy = sy + 3, R = 14;                    // dezentes Siegel wie bisher, jetzt mit Bildmarke
  d.circle(cx, cy, R, { stroke: C.tuerkis, lw: 0.7 });
  d.circle(cx, cy, R - 2, { stroke: C.tuerkis, lw: 0.25 });
  d.logo(cx - 5, cy - 8.2, 10, C.petrol, 'mark');
  d.text('FIT-INN TRIER', cx, cy + 7.6, { size: 5.2, bold: true, color: C.tuerkis, align: 'center', cs: 0.3 });
  return sy + 16;
}

function machineNote(d, y) {
  // Ausstellungsdatum steht sachlich im Kopfband („Ausgestellt am“), hier nur der Hinweis – gut lesbar.
  return d.para('Dieses Dokument wurde maschinell erstellt und ist ohne Unterschrift gültig.', M, y, { size: 10.5, bold: true, color: C.body, width: CW, lh: 5.2 });
}

// Kasten „Beitrag“ (A-0395): Zeilen Label/Zusatz links, Betrag rechts; Hinweise klein darunter. -> neue y
function feeBox(d, y, fee) {
  const padX = 8, padY = 5.5, rowH = 10.5, noteLh = 3.9;
  const notes = (fee.notes || []).join(' ');
  const noteLines = notes ? d.wrap(notes, 7.8, false, CW - padX * 2).length * noteLh : 0;
  const h = padY * 2 + 5 + fee.rows.length * rowH + (notes ? noteLines + 1 : 0) - 2.5;
  y = ensure(d, y, h);
  d.rect(M, y, CW, h, { fill: '#FFFFFF', stroke: C.line, lw: 0.4, r: 3 });
  d.rect(M, y + 4, 1.1, h - 8, { fill: C.akzent });
  d.text('BEITRAG', M + padX, y + padY + 2.2, { size: 7.4, bold: true, color: C.label, cs: 0.3 });
  let ry = y + padY + 5;
  fee.rows.forEach((r, i) => {
    if (i) d.line(M + padX, ry - 1.2, W - M - padX, ry - 1.2, { color: C.line, lw: 0.25 });
    d.text(r.label, M + padX, ry + 3.6, { size: 10, bold: true, color: C.ink });
    if (r.sub) d.text(r.sub, M + padX, ry + 7.6, { size: 7.8, color: C.muted });
    d.text(r.value, W - M - padX, ry + 4.6, { size: 12, bold: true, color: C.petrol, align: 'right' });
    ry += rowH;
  });
  if (notes) d.para(notes, M + padX, ry + 1.8, { size: 7.8, color: C.muted, width: CW - padX * 2, lh: noteLh });
  return y + h;
}

function ensure(d, y, h) { if (y + h > BOTTOM) { d.addPage(); return d.y; } return y; }

// ── Teilnahmebestätigung ─────────────────────────────────────────────────────
function attendance(o) {
  const name = fullName(o.member), dates = (o.dates || []).slice().sort(), n = dates.length;
  const d = new Doc({ onNewPage: slimHeader('Teilnahmebestätigung', name) });
  let y = frame(d, { eyebrow: 'Nachweis der Trainingsteilnahme', title: 'Teilnahmebestätigung', subtitle: name, issued: o.issued, memberNo: o.member && o.member.customerNumber });

  // Kennzahlen: Trainingstage (groß) + Zeitraum
  d.rect(M, y, 52, 24, { fill: C.petrol, r: 3 });
  d.text(String(n), M + 26, y + 13.5, { size: 28, bold: true, color: '#FFFFFF', align: 'center' });
  d.text(n === 1 ? 'TRAININGSTAG' : 'TRAININGSTAGE', M + 26, y + 20, { size: 7.6, bold: true, color: C.hell, align: 'center', cs: 0.5 });
  d.rect(M + 56, y, CW - 56, 24, { fill: C.soft, stroke: C.line, lw: 0.3, r: 3 });
  d.text('ZEITRAUM', M + 56 + 8, y + 8.4, { size: 7.4, bold: true, color: C.label, cs: 0.3 });
  d.text(deDate(o.from) + ' – ' + deDate(o.to), M + 56 + 8, y + 16.6, { size: 15, bold: true, color: C.ink });
  y += 24 + 9;

  const intro = 'Hiermit bestätigt das Fit-Inn Trier, dass ' + name + ' im Zeitraum vom ' + deDate(o.from) + ' bis ' + deDate(o.to) + ' an ' + n + ' ' + (n === 1 ? 'Tag' : 'Tagen') + ' am Fitnesstraining im Fit-Inn Trier teilgenommen hat.';
  y = d.para(intro, M, y, { size: 11, color: C.body, width: CW, lh: 5.8 }) + 4;
  const note = 'Diese Bescheinigung wurde auf Wunsch des Mitglieds ausgestellt und bestätigt die Teilnahme am Fitnesstraining im Fit-Inn Trier auf Grundlage der erfassten Check-ins' + (o.viaStudioDays ? ' und der im Studio erfassten Trainingstage' : '') + '. Je Kalendertag wird ein Training gezählt.';
  y = d.para(note, M, y, { size: 9.5, color: C.muted, width: CW, lh: 4.9 }) + 8;

  // Trainingstage, nach Monaten gruppiert (6 Spalten)
  y = ensure(d, y, 22);
  d.text('Trainingstage (' + n + ')', M, y, { size: 12, bold: true, color: C.ink });
  y += 6;
  const byMonth = [];
  dates.forEach((iso) => { const k = iso.slice(0, 7); let g = byMonth[byMonth.length - 1]; if (!g || g.k !== k) { g = { k: k, list: [] }; byMonth.push(g); } g.list.push(iso); });
  const colW = CW / 6;
  byMonth.forEach((g) => {
    const rows = Math.ceil(g.list.length / 6);
    y = ensure(d, y, 9 + Math.min(rows, 2) * 5.2);
    const mi = Number(g.k.slice(5, 7)) - 1;
    d.text((MONTHS[mi] + ' ' + g.k.slice(0, 4)).toUpperCase(), M, y + 3, { size: 7.8, bold: true, color: C.tuerkis, cs: 0.4 });
    d.text(g.list.length + (g.list.length === 1 ? ' Tag' : ' Tage'), W - M, y + 3, { size: 7.8, color: C.label, align: 'right' });
    d.line(M, y + 4.8, W - M, y + 4.8, { color: C.line, lw: 0.25 });
    y += 9.8;
    for (let r = 0; r < rows; r++) {
      y = ensure(d, y, 6);
      g.list.slice(r * 6, r * 6 + 6).forEach((iso, i) => d.text(deDate(iso), M + i * colW, y, { size: 9.4, color: C.body }));
      y += 5.2;
    }
    y += 3.2;
  });

  y = ensure(d, y + 2, 78);
  y = signature(d, y, o.issued);
  machineNote(d, y + 5, o.issued);
  return d.finish(footer);
}

// ── Mitgliedschaftsbestätigung ───────────────────────────────────────────────
function membership(o) {
  const name = fullName(o.member), c = o.contract || {}, m = o.member || {};
  const ended = c.active === false && !!c.endDate, since = c.startDate || '—';
  const d = new Doc({ onNewPage: slimHeader('Mitgliedschaftsbestätigung', name) });
  const pill = ended ? { text: 'Beendet', bg: '#EEF1F2', fg: '#5A636A' } : { text: 'Aktiv', bg: '#E7F6EC', fg: '#176B37' };
  let y = frame(d, { eyebrow: 'Nachweis der Mitgliedschaft', title: 'Mitgliedschaftsbestätigung', subtitle: name, issued: o.issued, memberNo: m.customerNumber, pill: pill });

  const intro = ended
    ? ('Hiermit bestätigt das Fit-Inn Trier, dass ' + name + ' vom ' + since + ' bis zum ' + c.endDate + ' Mitglied im Fit-Inn Trier war.')
    : ('Hiermit bestätigt das Fit-Inn Trier, dass ' + name + ' seit dem ' + since + ' Mitglied im Fit-Inn Trier ist. Die Mitgliedschaft besteht zum Ausstellungsdatum (' + deDate(o.issued) + ') fort.');
  y = d.para(intro, M, y, { size: 11, color: C.body, width: CW, lh: 5.8 }) + 7;
  const fields = [['Name', m.lastName], ['Vorname', m.firstName], ['Mitgliedsnummer', m.customerNumber], ['Mitglied seit', since], ['Status', ended ? 'beendet' : 'aktiv']];
  if (ended) fields.push(['Mitglied bis', c.endDate]);
  const feeRows = o.fee && o.fee.rows && o.fee.rows.length ? o.fee.rows : null;
  if (c.rateName && !(feeRows && feeRows.some((r) => /^Tarif /.test(r.sub || '')))) fields.push(['Tarif', c.rateName]);   // Tarif steht sonst im Beitrags-Kasten
  y = panel(d, y, fields) + 7;
  if (feeRows) y = feeBox(d, y, o.fee) + 7;
  else y += 2;
  y = d.para('Diese Bescheinigung wurde auf Wunsch des Mitglieds ausgestellt und dient als Nachweis der Mitgliedschaft (z. B. für Arbeitgeber, Krankenkasse oder Behörden).', M, y, { size: 9.5, color: C.muted, width: CW, lh: 4.9 }) + (o.fee ? 0 : 12);

  y = Math.max(y, o.fee ? 0 : 196);
  y = signature(d, y, o.issued, o.fee ? 279 : BOTTOM);   // mit Beitrags-Kasten: Siegel darf bis knapp über den Fuß
  machineNote(d, y + 5, o.issued);
  return d.finish(footer);
}

// ── Deckblatt zur Vertragskopie (1 Seite) ────────────────────────────────────
function contractCover(o) {
  const name = fullName(o.member), c = o.contract || {}, m = o.member || {};
  const d = new Doc({ onNewPage: slimHeader('Vertragskopie', name) });
  let y = frame(d, { eyebrow: 'Kopie des Mitgliedsvertrags', title: 'Vertragskopie', subtitle: name, issued: o.issued, memberNo: m.customerNumber });
  y = d.para('Auf den folgenden Seiten findest du die Kopie deines unterschriebenen Mitgliedsvertrags mit dem Fit-Inn Trier.', M, y, { size: 11, color: C.body, width: CW, lh: 5.8 }) + 7;
  const fields = [['Name', m.lastName], ['Vorname', m.firstName], ['Mitgliedsnummer', m.customerNumber]];
  if (c.rateName) fields.push(['Tarif', c.rateName]);
  if (c.startDate) fields.push(['Vertragsbeginn', c.startDate]);
  y = panel(d, y, fields) + 12;
  y = Math.max(y, 196);
  y = signature(d, y, o.issued);
  machineNote(d, y + 5, o.issued);
  return d.finish(footer);
}

module.exports = { attendance, membership, contractCover, Doc, frame, panel, feeBox, signature, machineNote, footer, slimHeader, C, STUDIO, deDate, fullName };
