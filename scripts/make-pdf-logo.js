'use strict';
// Erzeugt lib/pdfLogo.js aus dem Vektor-Logo der Markenrichtlinie (A-0395).
// Aufruf: node scripts/make-pdf-logo.js <fitinn-logo-petrol.svg> [bildmarke.svg]
// Das Logo ist ein einziger Pfad (potrace: M, m, c, l, z – relativ/absolut). Wir bauen daraus PDF-Pfadoperatoren
// in einer Einheitsbox (Breite 1, Höhe = Seitenverhältnis, y nach oben) – Farbe und Größe setzt der Zeichner.
const fs = require('fs');

function ops(svgFile) {
  const svg = fs.readFileSync(svgFile, 'utf8');
  const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const W = Number(vb[1]), H = Number(vb[2]);
  const tr = /scale\(([\d.]+)\) translate\(([\d.-]+),([\d.-]+)\) scale\(([\d.]+),(-?[\d.]+)\)/.exec(svg);
  const s1 = Number(tr[1]), tx = Number(tr[2]), ty = Number(tr[3]), sx = Number(tr[4]), sy = Number(tr[5]);
  const X = (x) => s1 * (tx + sx * x), Y = (y) => s1 * (ty + sy * y);        // SVG-Koordinaten (y nach unten)
  const d = /<path d="([^"]+)"/.exec(svg)[1];
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+/g);
  let i = 0, cx = 0, cy = 0, sxp = 0, syp = 0, cmd = '', out = [];
  const num = () => Number(toks[i++]);
  const P = (x, y) => (X(x) / W).toFixed(5) + ' ' + ((H - Y(y)) / W).toFixed(5);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    if (cmd === 'M' || cmd === 'm') {
      const x = num(), y = num();
      if (cmd === 'M') { cx = x; cy = y; } else { cx += x; cy += y; }
      sxp = cx; syp = cy; out.push(P(cx, cy) + ' m'); cmd = cmd === 'M' ? 'L' : 'l';
    } else if (cmd === 'l' || cmd === 'L') {
      const x = num(), y = num();
      if (cmd === 'L') { cx = x; cy = y; } else { cx += x; cy += y; }
      out.push(P(cx, cy) + ' l');
    } else if (cmd === 'c' || cmd === 'C') {
      const a = [num(), num(), num(), num(), num(), num()];
      const r = cmd === 'c';
      const x1 = r ? cx + a[0] : a[0], y1 = r ? cy + a[1] : a[1], x2 = r ? cx + a[2] : a[2], y2 = r ? cy + a[3] : a[3], x3 = r ? cx + a[4] : a[4], y3 = r ? cy + a[5] : a[5];
      out.push(P(x1, y1) + ' ' + P(x2, y2) + ' ' + P(x3, y3) + ' c'); cx = x3; cy = y3;
    } else if (cmd === 'z' || cmd === 'Z') { out.push('h'); cx = sxp; cy = syp; }
    else throw new Error('Pfadbefehl nicht unterstützt: ' + cmd);
  }
  return { ratio: Number((W / H).toFixed(4)), path: out.join('\n') };
}

const logo = ops(process.argv[2]);
const mark = process.argv[3] ? ops(process.argv[3]) : null;
let js = "'use strict';\n// ERZEUGT von scripts/make-pdf-logo.js aus dem Vektor-Logo (outbox/markenrichtlinie/vektor) – nicht von Hand ändern.\n" +
  '// Einheitsbox: Breite 1, Höhe 1/ratio; Füllregel even-odd (f*).\n';
js += 'const logo = ' + JSON.stringify(logo) + ';\n';
js += 'const mark = ' + JSON.stringify(mark) + ';\nmodule.exports = { logo, mark };\n';
fs.writeFileSync(__dirname + '/../lib/pdfLogo.js', js);
console.log('lib/pdfLogo.js', Buffer.byteLength(js), 'Byte, Verhältnis', logo.ratio);
