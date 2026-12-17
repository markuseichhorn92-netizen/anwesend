'use strict';

/**
 * Umzug A-0383 · Lese-Modus (Testadresse mitglieder-neu.fit-inn-trier.de).
 * Zwei Sperren, damit der Parallelbetrieb nichts verändert und nichts versendet:
 *  1. Anfrage-Ebene (server.js): außer GET/HEAD/OPTIONS wird nichts angenommen
 *     (Webhooks sind POST → werden gar nicht erst verarbeitet).
 *  2. Ausgang (hier): global fetch lässt nur durch, was nicht schreibt.
 *     - Upstash-REST: Pipeline wird zerlegt; ein einziger Schreibbefehl sperrt ALLES.
 *     - Alle anderen Ziele: nur GET/HEAD. Twilio, Resend, Meta, Magicline-POST … → blockiert.
 * Blockiert wird mit einer synthetischen 403-Antwort (kein Netzwerkverkehr).
 */

const READ_CMDS = new Set([
  'GET', 'MGET', 'EXISTS', 'TTL', 'PTTL', 'TYPE', 'STRLEN', 'KEYS', 'SCAN', 'DBSIZE',
  'HGET', 'HMGET', 'HGETALL', 'HEXISTS', 'HLEN', 'HKEYS', 'HVALS', 'HSCAN',
  'SMEMBERS', 'SISMEMBER', 'SCARD', 'SUNION', 'SINTER', 'SDIFF', 'SSCAN',
  'LRANGE', 'LLEN', 'LINDEX',
  'ZRANGE', 'ZREVRANGE', 'ZRANGEBYSCORE', 'ZREVRANGEBYSCORE', 'ZSCORE', 'ZCARD', 'ZCOUNT', 'ZRANK', 'ZREVRANK', 'ZSCAN',
  'PING', 'ECHO',
]);

function isReadOnlyCommands(cmds) {
  if (!Array.isArray(cmds) || !cmds.length) return false;
  // Einzelnes Kommando als flaches Array ['GET','k'] ODER Pipeline [['GET','k'], …]
  const list = Array.isArray(cmds[0]) ? cmds : [cmds];
  return list.every((c) => Array.isArray(c) && READ_CMDS.has(String(c[0]).toUpperCase()));
}

function upstashHost() {
  const u = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
  try { return new URL(u).host; } catch (e) { return ''; }
}

function blocked(why) {
  return new Response(JSON.stringify({ error: 'lese_modus', why }), { status: 403, headers: { 'content-type': 'application/json' } });
}

const stats = { blockiert: 0, durchgelassen: 0 };

function install(opts) {
  const durch = Boolean(opts && opts.upstashDurchreichen);   // probe: Upstash-Befehle gehen durch, der Nur-Lese-Token lehnt Schreiben serverseitig ab
  const realFetch = globalThis.fetch;
  const kvHost = upstashHost();
  globalThis.fetch = async function guardedFetch(input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    let host = '';
    try { host = new URL(url).host; } catch (e) { /* relative URL → unten blockiert */ }
    if (!host) { stats.blockiert++; return blocked('keine gültige Adresse'); }
    if (kvHost && host === kvHost) {
      if (durch) { stats.durchgelassen++; return realFetch(input, init); }
      let cmds = null;
      try { cmds = JSON.parse(String((init && init.body) || 'null')); } catch (e) { cmds = null; }
      if (method === 'POST' && isReadOnlyCommands(cmds)) { stats.durchgelassen++; return realFetch(input, init); }
      if (method === 'GET') {
        // REST-Pfadform /get/key, /hgetall/key … → nur Lese-Befehle
        const cmd = new URL(url).pathname.split('/')[1] || '';
        if (READ_CMDS.has(cmd.toUpperCase())) { stats.durchgelassen++; return realFetch(input, init); }
      }
      stats.blockiert++;
      return blocked('Upstash-Schreibzugriff gesperrt');
    }
    if (method === 'GET' || method === 'HEAD') { stats.durchgelassen++; return realFetch(input, init); }
    stats.blockiert++;
    return blocked(method + ' ' + host + ' gesperrt');
  };
  return stats;
}

module.exports = { install, isReadOnlyCommands, READ_CMDS, stats };
