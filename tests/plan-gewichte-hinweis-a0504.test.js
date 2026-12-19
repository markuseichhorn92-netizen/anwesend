'use strict';
// A-0504 (Markus 19.12.2026): Jede Plan-Bestätigung von Lena sagt, dass die hinterlegten Gewichte nur Schätzwerte sind und beim
// ersten Mal selbst geprüft werden sollen – einmal pro Nachricht, nie doppelt, nicht bei Fehlern/Rückfragen.
process.env.MAGICLINE_MODE = 'mock';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const H = require('../lib/planHinweis');
const TP = require('../lib/waTrainingsplan');
const PW = require('../lib/planWorker');
const SCHUTZ = require('../lib/waPlanSchutz');
const n = (t) => (String(t).match(/nur Schätzwerte/g) || []).length;
let ok = 0; const t = (name, fn) => { fn(); ok++; };

t('Hinweis: kurz, deutsch, Umlaute, Kernaussagen', () => {
  assert(H.HINWEIS.length < 320);
  assert(/Schätzwerte/.test(H.HINWEIS) && /beim ersten Training/.test(H.HINWEIS) && /leichter/.test(H.HINWEIS) && /Trainer/.test(H.HINWEIS));
  assert(!/[Ãâ]/.test(H.HINWEIS), 'kein kaputter Zeichensatz');
  assert(!/Diagnose|Therapie|garantier/i.test(H.HINWEIS), 'kein medizinischer Rat / Garantie-Versprechen');
});
t('anhaengen: einmal, idempotent, leer bleibt leer', () => {
  const a = H.anhaengen('Dein Plan ist da.');
  assert.strictEqual(n(a), 1); assert(a.endsWith(H.HINWEIS));
  assert.strictEqual(H.anhaengen(a), a);
  assert.strictEqual(H.anhaengen(H.anhaengen(a)), a);
  assert.strictEqual(H.anhaengen(''), ''); assert.strictEqual(H.anhaengen(null), '');
});
t('Zuweisung ok → Hinweis genau einmal; Fehler/Warteschlange → keiner', () => {
  const r = TP.assignReply({ ok: true }, 'p1', 'Fit-Inn · Muskelaufbau · Anfänger · 45 Min');
  assert.strictEqual(n(r), 1); assert(/ist jetzt in deiner Technogym-App/.test(r));
  assert.strictEqual(n(TP.assignReply({ ok: true, ersetzt: { name: 'Alt', abgelaufen: true } }, 'p1', 'X')), 1);
  for (const e of ['needs_weight', 'has_plan', 'bridge_timeout', 'queued', 'pending_verify', 'queued_open', 'not_verified', 'unbekannt']) {
    assert.strictEqual(n(TP.assignReply({ ok: false, error: e }, 'p1', 'X')), 0, 'Fehlerfall ' + e + ' ohne Hinweis');
  }
});
t('Worker-Erfolg (nach Warteschlange) → Hinweis genau einmal; Aufgeben/Trainer → keiner', () => {
  const a = { name: 'Fit-Inn · Test', versuche: 1, pruefungen: 1 };
  assert.strictEqual(n(PW.TXT.erfolg(a)), 1); assert(/wirklich in deiner Technogym-App/.test(PW.TXT.erfolg(a)));
  assert.strictEqual(n(PW.TXT.aufgegeben(a)), 0); assert.strictEqual(n(PW.TXT.trainer(a, 'needs_weight')), 0);
});
t('Plan-Schutz: Hinweis löst keine Fertig-Behauptung aus', () => {
  assert.strictEqual(SCHUTZ.claims(H.HINWEIS).length || 0, 0);
});
t('Quelltext: jede „Plan ist jetzt in der App“-Bestätigung läuft über den Anhänger', () => {
  for (const f of ['lib/waTrainingsplan.js', 'lib/planWorker.js']) {
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    lines.forEach((l, i) => {
      if (/Dein Plan „' \+ \w+ \+ '[“"]\s+ist jetzt (wirklich )?in deiner Technogym-App/.test(l)) assert(/planHinweis/.test(l), f + ':' + (i + 1) + ' ohne Hinweis');
    });
  }
});
t('Wissen + Prompt kennen die Regel; Datei in der Zentrale-Liste des Pakets', () => {
  const w = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib/data/lena-wissen.json'), 'utf8'));
  const e = w.find((x) => x.id === 'plan-gewichte'); assert(e && /Schätzwerte/.test(e.text));
  assert(/schreib ihn nicht noch einmal/.test(fs.readFileSync(path.join(ROOT, 'lib/waAgent.js'), 'utf8')));
});
console.log('plan-gewichte-hinweis-a0504: ' + ok + ' Tests ok');
