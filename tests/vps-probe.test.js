'use strict';
// A-0383: Probe-Modus des VPS-Adapters – Upstash-Befehle gehen durch (Nur-Lese-Token sperrt serverseitig), alles andere nur lesend.
const assert = require('assert');
process.env.KV_REST_API_URL = 'https://kv.example.test';
const calls = [];
globalThis.fetch = async (u, i) => { calls.push([String(u), (i && i.method) || 'GET']); return new Response('{}', { status: 200 }); };
const guard = require('../vps/guard');
guard.install({ upstashDurchreichen: true });
(async () => {
  let n = 0; const ok = (m) => console.log('OK  ' + (++n) + '. ' + m);
  let r = await fetch('https://kv.example.test/pipeline', { method: 'POST', body: JSON.stringify([['SET', 'k', 'v']]) });
  assert.strictEqual(r.status, 200); ok('probe: Upstash-Befehl wird weitergereicht');
  r = await fetch('https://api.twilio.com/x', { method: 'POST', body: 'a=b' });
  assert.strictEqual(r.status, 403); ok('probe: POST an Twilio gesperrt');
  r = await fetch('https://api.resend.com/emails', { method: 'POST', body: '{}' });
  assert.strictEqual(r.status, 403); ok('probe: POST an Resend gesperrt');
  r = await fetch('https://example.test/data'); assert.strictEqual(r.status, 200); ok('probe: GET erlaubt');
  console.log('vps-probe: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
