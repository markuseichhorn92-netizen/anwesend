'use strict';
// A-0699: trennt Tests vom echten gemeinsamen Speicher (KV) und von echten Versand-Zugängen. Kein Test selbst.
// scripts/run-tests.js lädt diese Datei vor jedem Test; Tests rund um Leads/Nachrichten laden sie zusätzlich selbst (Einzelstart per node).
// Tests, die einen Speicher brauchen, nehmen tests/_memredis.js oder setzen danach eigene Attrappen-Werte.
const NAMEN = ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'KV_REST_API_READ_ONLY_TOKEN', 'KV_URL', 'REDIS_URL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN',
  'STORAGE_REST_API_URL', 'STORAGE_REST_API_TOKEN', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'RESEND_API_KEY'];
for (const n of NAMEN) delete process.env[n];
module.exports = { NAMEN };
