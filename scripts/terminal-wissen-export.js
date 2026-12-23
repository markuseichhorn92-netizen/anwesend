#!/usr/bin/env node
'use strict';
// A-0514: Terminal-Inhalte → lib/data/terminal-wissen.json (Lenas Wissen). Nur lesen am Terminal-Server, nichts geändert.
// Aufruf: node scripts/terminal-wissen-export.js [Terminal-Ordner=/docker/infoterminal]   (--pruefen = nur prüfen, nichts schreiben)
const fs = require('fs');
const path = require('path');
const TW = require('../lib/terminalWissen');

const dir = process.argv.slice(2).find((a) => !a.startsWith('--')) || '/docker/infoterminal';
const nurPruefen = process.argv.includes('--pruefen');
const lies = (p) => { try { return JSON.parse(fs.readFileSync(path.join(dir, p), 'utf8')); } catch (e) { return null; } };
const quellen = { inhalte: lies('inhalte/inhalte.json'), paket: lies('app/paket/data.json'), ernaehrung: lies('app/ernaehrung/data.json') };
if (!quellen.inhalte) { console.error('FEHLER: ' + dir + '/inhalte/inhalte.json nicht lesbar'); process.exit(2); }
const ex = TW.exportieren(quellen);
const ziel = path.join(__dirname, '..', 'lib', 'data', 'terminal-wissen.json');
const text = JSON.stringify({ _hinweis: 'A-0514: erzeugt von scripts/terminal-wissen-export.js aus den Terminal-Inhalten – nicht von Hand ändern.', stand: ex.stand, docs: ex.docs }, null, 1) + '\n';
console.log('Dokumente: ' + ex.docs.length + ', ' + Math.round(text.length / 1024) + ' KB');
if (nurPruefen) { console.log('nur geprüft'); process.exit(0); }
fs.writeFileSync(ziel, text);
console.log('geschrieben: ' + ziel);
