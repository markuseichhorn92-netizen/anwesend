'use strict';

/**
 * Kleiner PDF-Zeichner (A-0395): Flächen, Linien, Text mit Farbe/Laufweite, Vektor-Logo – ohne Abhängigkeit.
 * Koordinaten in Millimetern, Ursprung OBEN links (y wächst nach unten), wie im bisherigen Browser-Layout (jsPDF).
 * Schrift: Helvetica/Helvetica-Bold (Ersatzschrift der Markenrichtlinie für Outfit, kein Einbetten nötig),
 * mit echten Helvetica-Breiten, damit rechtsbündig/zentriert/Umbruch stimmen. Serialisierung: lib/pdfLite.assemble.
 */

const Lite = require('./pdfLite');
const LOGO = require('./pdfLogo');

const MM = 72 / 25.4;
const PAGE_W_MM = 210, PAGE_H_MM = 297;

// Helvetica-Breiten (1/1000 em) ab Zeichen 32 … 126
const WR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const WB = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975,
  722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333,
  556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const BASE = { ä: 'a', ö: 'o', ü: 'u', Ä: 'A', Ö: 'O', Ü: 'U', é: 'e', è: 'e', à: 'a', á: 'a', ç: 'c', ñ: 'n' };

function glyph(ch, bold) {
  const t = bold ? WB : WR, c = ch.charCodeAt(0);
  if (c >= 32 && c <= 126) return t[c - 32];
  if (BASE[ch]) return t[BASE[ch].charCodeAt(0) - 32];
  if (ch === 'ß') return bold ? 611 : 611;
  if (ch === '€') return 556;
  if (ch === '·' || ch === '•') return 278;
  if (ch === '–') return 556;
  if (ch === '—') return 1000;
  if (ch === '„' || ch === '“' || ch === '”' || ch === '‚' || ch === '‘' || ch === '’') return bold ? 500 : 333;
  return bold ? 611 : 556;
}
function textW(s, size, bold, cs) {          // -> mm
  let w = 0, n = 0;
  for (const ch of String(s == null ? '' : s)) { w += glyph(ch, bold); n++; }
  return (w * size / 1000 + (cs || 0) * n) / MM;
}

function rgb(hex) {
  const h = String(hex).replace('#', '');
  return [0, 2, 4].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');
}
const n2 = (v) => (Math.round(v * 100) / 100).toString();

class Doc {
  constructor(opts) {
    this.pages = [];
    this.ops = null;
    this.onNewPage = (opts && opts.onNewPage) || null;
    this.y = 0;
    this.addPage();
  }
  addPage() {
    this.ops = [];
    this.pages.push(this.ops);
    this.y = 0;
    if (this.onNewPage && this.pages.length > 1) this.onNewPage(this);
    return this;
  }
  get pageNo() { return this.pages.length; }
  _x(x) { return (x * MM).toFixed(2); }
  _y(y) { return ((PAGE_H_MM - y) * MM).toFixed(2); }

  rect(x, y, w, h, o) {
    o = o || {};
    const r = o.r || 0;
    if (o.fill) this.ops.push(rgb(o.fill) + ' rg');
    if (o.stroke) this.ops.push(rgb(o.stroke) + ' RG ' + n2((o.lw || 0.3) * MM) + ' w');
    const op = o.fill && o.stroke ? 'B' : (o.fill ? 'f' : 'S');
    if (!r) { this.ops.push(this._x(x) + ' ' + this._y(y + h) + ' ' + (w * MM).toFixed(2) + ' ' + (h * MM).toFixed(2) + ' re ' + op); return this; }
    const k = 0.5523 * r, X = (v) => this._x(v), Y = (v) => this._y(v);
    const p = [X(x + r) + ' ' + Y(y) + ' m', X(x + w - r) + ' ' + Y(y) + ' l',
      X(x + w - r + k) + ' ' + Y(y) + ' ' + X(x + w) + ' ' + Y(y + r - k) + ' ' + X(x + w) + ' ' + Y(y + r) + ' c', X(x + w) + ' ' + Y(y + h - r) + ' l',
      X(x + w) + ' ' + Y(y + h - r + k) + ' ' + X(x + w - r + k) + ' ' + Y(y + h) + ' ' + X(x + w - r) + ' ' + Y(y + h) + ' c', X(x + r) + ' ' + Y(y + h) + ' l',
      X(x + r - k) + ' ' + Y(y + h) + ' ' + X(x) + ' ' + Y(y + h - r + k) + ' ' + X(x) + ' ' + Y(y + h - r) + ' c', X(x) + ' ' + Y(y + r) + ' l',
      X(x) + ' ' + Y(y + r - k) + ' ' + X(x + r - k) + ' ' + Y(y) + ' ' + X(x + r) + ' ' + Y(y) + ' c h ' + op];
    this.ops.push(p.join(' '));
    return this;
  }
  circle(cx, cy, r, o) {
    o = o || {};
    const k = 0.5523 * r, X = (v) => this._x(v), Y = (v) => this._y(v);
    if (o.fill) this.ops.push(rgb(o.fill) + ' rg');
    if (o.stroke) this.ops.push(rgb(o.stroke) + ' RG ' + n2((o.lw || 0.3) * MM) + ' w');
    this.ops.push([X(cx + r) + ' ' + Y(cy) + ' m',
      X(cx + r) + ' ' + Y(cy - k) + ' ' + X(cx + k) + ' ' + Y(cy - r) + ' ' + X(cx) + ' ' + Y(cy - r) + ' c',
      X(cx - k) + ' ' + Y(cy - r) + ' ' + X(cx - r) + ' ' + Y(cy - k) + ' ' + X(cx - r) + ' ' + Y(cy) + ' c',
      X(cx - r) + ' ' + Y(cy + k) + ' ' + X(cx - k) + ' ' + Y(cy + r) + ' ' + X(cx) + ' ' + Y(cy + r) + ' c',
      X(cx + k) + ' ' + Y(cy + r) + ' ' + X(cx + r) + ' ' + Y(cy + k) + ' ' + X(cx + r) + ' ' + Y(cy) + ' c h ' + (o.fill && o.stroke ? 'B' : (o.fill ? 'f' : 'S'))].join(' '));
    return this;
  }
  line(x1, y1, x2, y2, o) {
    o = o || {};
    this.ops.push(rgb(o.color || '#DCEAEE') + ' RG ' + n2((o.lw || 0.3) * MM) + ' w' + (o.dash ? ' [' + n2(o.dash * MM) + '] 0 d' : '') + ' ' +
      this._x(x1) + ' ' + this._y(y1) + ' m ' + this._x(x2) + ' ' + this._y(y2) + ' l S' + (o.dash ? ' [] 0 d' : ''));
    return this;
  }
  // text(s, x, y, { size, bold, color, align:'left'|'right'|'center', cs }) – y = Grundlinie
  text(s, x, y, o) {
    o = o || {};
    const size = o.size || 10.5, cs = o.cs || 0;
    let xx = x;
    if (o.align === 'right') xx = x - textW(s, size, o.bold, cs);
    else if (o.align === 'center') xx = x - textW(s, size, o.bold, cs) / 2;
    this.ops.push(rgb(o.color || '#14252D') + ' rg BT /' + (o.bold ? 'F2' : 'F1') + ' ' + n2(size) + ' Tf ' + n2(cs) + ' Tc ' +
      this._x(xx) + ' ' + this._y(y) + ' Td (' + Lite.enc(s) + ') Tj ET');
    return this;
  }
  w(s, size, bold, cs) { return textW(s, size, bold, cs); }
  // Zeilenumbruch auf Breite (mm) -> Zeilen
  wrap(s, size, bold, maxW) {
    const out = [];
    String(s == null ? '' : s).split(/\r?\n/).forEach((para) => {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) { out.push(''); return; }
      let line = '';
      words.forEach((wd) => { const t = line ? line + ' ' + wd : wd; if (textW(t, size, bold) <= maxW || !line) line = t; else { out.push(line); line = wd; } });
      if (line) out.push(line);
    });
    return out;
  }
  // Absatz: -> neue y (Unterkante)
  para(s, x, y, o) {
    o = o || {};
    const size = o.size || 10.5, lh = o.lh || size * 0.53;
    this.wrap(s, size, o.bold, o.width || 178).forEach((l, i) => this.text(l, x, y + i * lh, o));
    return y + this.wrap(s, size, o.bold, o.width || 178).length * lh;
  }
  // Logo (Vektor, einfarbig). which: 'logo' | 'mark'; wMM = Breite
  logo(x, y, wMM, color, which) {
    const L = which === 'mark' && LOGO.mark ? LOGO.mark : LOGO.logo, h = wMM / L.ratio, s = wMM * MM;
    this.ops.push('q ' + rgb(color) + ' rg ' + s.toFixed(3) + ' 0 0 ' + s.toFixed(3) + ' ' + this._x(x) + ' ' + this._y(y + h) + ' cm\n' + L.path + '\nf*\nQ');
    return h;
  }
  // footer(doc, pageNo, pageCount) wird je Seite aufgerufen, dann serialisieren
  finish(footer) {
    const n = this.pages.length;
    const contents = this.pages.map((ops, i) => {
      if (footer) { const keep = this.ops; this.ops = ops; footer(this, i + 1, n); this.ops = keep; }
      return ops.join('\n');
    });
    return Lite.assemble(contents);
  }
}

module.exports = { Doc, textW, PAGE_W_MM, PAGE_H_MM, MM };
