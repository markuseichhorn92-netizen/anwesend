'use strict';

/**
 * Schlanker PDF-Schreiber (A-0395) – reiner Text, A4, Helvetica, ohne Abhängigkeit.
 * -----------------------------------------------------------------------------
 * Die Bestätigungen werden im Mitgliederbereich bisher im Browser (jsPDF) gebaut. Für
 * WhatsApp muss der SERVER das PDF liefern, ohne neue Pakete (kein Build, siehe Umzug).
 * Blöcke: { t:'h1'|'h2'|'p'|'kv'|'rule'|'gap', text, key, value }.
 * Umlaute/€/Anführungszeichen laufen über WinAnsi (cp1252); Unbekanntes wird zu „?".
 * -> Buffer (PDF 1.4). Rein, ohne Netz, deterministisch (Datum kommt vom Aufrufer).
 */

const PAGE_W = 595.28, PAGE_H = 841.89, MARGIN = 56;
const CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E,
  0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };

// Näherungsbreiten Helvetica (1/1000 em): Ziffern 556, Leerzeichen 278, Großbuchstaben ~680, sonst ~520.
function charW(ch, bold) {
  const c = ch.charCodeAt(0);
  if (ch === ' ') return 278;
  if (c >= 48 && c <= 57) return 556;
  if ('il.,:;\'|!'.indexOf(ch) >= 0) return 250;
  if ('fjrt()-/'.indexOf(ch) >= 0) return 333;
  if ('mwMW'.indexOf(ch) >= 0) return bold ? 860 : 800;
  if (c >= 65 && c <= 90) return bold ? 720 : 680;
  return bold ? 570 : 520;
}
function width(text, size, bold) { let w = 0; for (const ch of String(text)) w += charW(ch, bold); return w * size / 1000; }

function wrap(text, size, bold, maxW) {
  const out = [];
  String(text == null ? '' : text).split(/\r?\n/).forEach((para) => {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); return; }
    let line = '';
    words.forEach((w) => {
      const t = line ? line + ' ' + w : w;
      if (width(t, size, bold) <= maxW || !line) line = t; else { out.push(line); line = w; }
    });
    if (line) out.push(line);
  });
  return out;
}

// Text -> PDF-String in WinAnsi, geklammert und escaped; Sonderzeichen oktal, Datei bleibt reines ASCII.
function enc(text) {
  let s = '';
  for (const ch of String(text == null ? '' : text)) {
    const c = ch.codePointAt(0);
    let b;
    if (c < 0x20) b = 0x20; else if (c < 0x80) b = c; else if (c >= 0xA0 && c <= 0xFF) b = c; else b = CP1252[c] || 0x3F;
    if (b === 0x28 || b === 0x29 || b === 0x5C) s += '\\' + String.fromCharCode(b);
    else if (b > 0x7E) s += '\\' + ('00' + b.toString(8)).slice(-3);
    else s += String.fromCharCode(b);
  }
  return s;
}

/**
 * build({ blocks, footer })  -> Buffer
 *   footer: Text am Seitenende (z. B. Studio-Adresse + „erstellt am …“)
 */
function build(opts) {
  opts = opts || {};
  const blocks = Array.isArray(opts.blocks) ? opts.blocks : [];
  const maxW = PAGE_W - 2 * MARGIN;
  const pages = [];
  let ops = [], y = PAGE_H - MARGIN;
  const newPage = () => { pages.push(ops.join('\n')); ops = []; y = PAGE_H - MARGIN; };
  const text = (s, x, yy, size, bold) => ops.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + x.toFixed(2) + ' ' + yy.toFixed(2) + ' Td (' + enc(s) + ') Tj ET');
  const need = (h) => { if (y - h < MARGIN + 30) newPage(); };

  blocks.forEach((b) => {
    if (!b) return;
    if (b.t === 'gap') { y -= (b.h || 10); return; }
    if (b.t === 'rule') { need(8); ops.push('0.75 0.75 0.75 RG 0.6 w ' + MARGIN + ' ' + y.toFixed(2) + ' m ' + (PAGE_W - MARGIN).toFixed(2) + ' ' + y.toFixed(2) + ' l S'); y -= 12; return; }
    if (b.t === 'kv') {
      const kw = 150, lines = wrap(b.value, 11, false, maxW - kw);
      need(lines.length * 15 + 2);
      text(b.key, MARGIN, y, 10, true);
      lines.forEach((l, i) => { text(l, MARGIN + kw, y - i * 15, 11, false); });
      y -= Math.max(1, lines.length) * 15 + 2; return;
    }
    const size = b.t === 'h1' ? 20 : (b.t === 'h2' ? 13 : 11), bold = b.t === 'h1' || b.t === 'h2', lh = size + 5;
    wrap(b.text, size, bold, maxW).forEach((l) => { need(lh); text(l, MARGIN, y, size, bold); y -= lh; });
    y -= b.t === 'h1' ? 6 : 2;
  });
  pages.push(ops.join('\n'));

  const footer = opts.footer ? String(opts.footer) : '';
  const n = pages.length;
  return assemble(pages.map((content, i) => content +
    '\nBT /F1 8 Tf ' + MARGIN + ' 34 Td (' + enc(footer) + ') Tj ET' +
    '\nBT /F1 8 Tf ' + (PAGE_W - MARGIN - 50).toFixed(2) + ' 34 Td (' + enc('Seite ' + (i + 1) + ' von ' + n) + ') Tj ET'));
}

// Seiteninhalte (Content-Streams, Helvetica /F1, Helvetica-Bold /F2) -> PDF 1.4 Buffer. Gemeinsam für build() und lib/pdfDoc.
function assemble(contents) {
  const objs = [];            // 1 Katalog, 2 Seitenbaum, 3/4 Schriften, danach je Seite 2 Objekte
  const kids = [];
  const n = contents.length;
  contents.forEach((c, i) => {
    const pageNo = 5 + i * 2, contentNo = 6 + i * 2;
    kids.push(pageNo + ' 0 R');
    objs[pageNo] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + contentNo + ' 0 R >>';
    objs[contentNo] = '<< /Length ' + Buffer.byteLength(c, 'latin1') + ' >>\nstream\n' + c + '\nendstream';
  });
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + n + ' >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  let out = '%PDF-1.4\n';
  const offs = [];
  for (let i = 1; i < objs.length; i++) { offs[i] = Buffer.byteLength(out, 'latin1'); out += i + ' 0 obj\n' + objs[i] + '\nendobj\n'; }
  const xref = Buffer.byteLength(out, 'latin1');
  out += 'xref\n0 ' + objs.length + '\n0000000000 65535 f \n';
  for (let i = 1; i < objs.length; i++) out += ('0000000000' + offs[i]).slice(-10) + ' 00000 n \n';
  out += 'trailer\n<< /Size ' + objs.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(out, 'latin1');
}

module.exports = { build, assemble, wrap, width, enc, PAGE_W, PAGE_H };
