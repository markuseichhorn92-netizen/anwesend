'use strict';
// A-0759 Dunkelmodus der zentralen E-Mail-Vorlage: Meta-Tags, jede Farb-Klasse hat eine Dunkel-Regel (auch Outlook), Kontrast ≥ 4,5:1.
const path = require('path');
const { renderEmail } = require(path.resolve(__dirname, '../lib/emailTemplate.js'));
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const full = renderEmail({ name: 'T', eyebrow: 'E', headline: 'H', intro: ['a', 'b'], panel: [{ label: 'l', value: 'v' }], divider: 'd', code: { label: 'c', value: '1' },
  sections: [{ title: 'S', paragraphs: ['p'], items: ['i', { label: 'x', text: 'y' }], steps: ['s'], code: { label: 'c', value: '2' }, note: 'n', link: { label: 'L', href: 'https://x.de' } }],
  button: { label: 'B', href: 'https://x.de', solid: true }, secondary: { label: 'M', href: 'https://x.de' }, promo: true, note: 'n' }).html;
const html2 = renderEmail({ headline: 'H', button: { label: 'B', href: 'https://x.de', full: true } }).html;

ok('Meta color-scheme + supported-color-schemes', /name="color-scheme" content="light dark"/.test(full) && /name="supported-color-schemes" content="light dark"/.test(full));
const css = full.match(/<style>([\s\S]*?)<\/style>/)[1];
const dark = css.slice(css.indexOf('@media (prefers-color-scheme:dark)'));
ok('Dunkel-Block vorhanden', dark.length > 100);
const klassen = new Set(); (full + html2).replace(/class="([^"]+)"/g, (m, c) => c.split(/\s+/).forEach((k) => klassen.add(k)));
// Layout-/Mobil-Klassen brauchen keine Farbe; alle anderen email-* mit Farbe oder Fläche müssen im Dunkel-Block stehen
const ohneFarbe = ['email-outer', 'email-pad', 'email-pad-t'];
for (const k of klassen) {
  if (!k.startsWith('email-') || ohneFarbe.includes(k)) continue;
  ok('Dunkel-Regel für .' + k, dark.includes('.' + k + ',') || dark.includes('.' + k + '{') || dark.includes('.' + k + ' '));
  ok('Outlook-Regel für .' + k, css.includes('[data-ogsc] .' + k) || css.includes('[data-ogsb] .' + k) || k === 'email-btn');
}
// Kontrast (Werte aus der Vorlage)
const pairs = [['#e9f0f0', '#16211f'], ['#c7d2d2', '#16211f'], ['#a3b2b2', '#16211f'], ['#98a8a8', '#16211f'], ['#5cc0d0', '#16211f'], ['#5cc0d0', '#1e2b29'], ['#a3b2b2', '#1e2b29'], ['#e9f0f0', '#1e2b29'], ['#ffffff', '#17798c'], ['#98a8a8', '#0b1416']];
pairs.forEach(([f, b]) => { ok('Kontrast ' + f + ' auf ' + b + ' ≥ 4.5 (' + ratio(f, b).toFixed(2) + ')', ratio(f, b) >= 4.5 && css.toLowerCase().includes(f.toLowerCase().replace('#', '') ) ); });
ok('Kopf bleibt Marken-Petrol (kein Dunkel-Override am Kopf)', !/email-head/.test(dark) && full.includes('background:#0a4958; padding:26px 40px'));
ok('Hell unverändert: Karte inline #fff, Text inline Hellfarben', full.includes('background:#fff; border-radius:16px') && full.includes('color:#42454b'));
console.log(fail ? fail + ' FEHLER' : 'alle ok'); process.exit(fail ? 1 : 0);
