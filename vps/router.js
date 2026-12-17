'use strict';

/**
 * Umzug A-0383 · Routing nach den Regeln aus vercel.json.
 * Unterstützt genau die Muster, die dort vorkommen: feste Pfade, :name, (.*) und
 * ((?!api/|…).*). Reihenfolge wie bei Vercel: erst Dateisystem (Seite/Funktion),
 * dann rewrites in Reihenfolge, dann Header, dann 404.
 */

const fs = require('node:fs');
const path = require('node:path');

function compileSource(source) {
  const names = [];
  let re = '';
  for (let i = 0; i < source.length;) {
    const c = source[i];
    if (c === ':') {
      const m = /^:([A-Za-z_][A-Za-z0-9_]*)/.exec(source.slice(i));
      names.push(m[1]);
      re += '([^/]+)';
      i += m[0].length;
    } else if (c === '(') {
      // Gruppe bis zur passenden Klammer übernehmen (Regex-Gruppe wie bei Vercel)
      let depth = 0; let j = i;
      for (; j < source.length; j++) {
        if (source[j] === '\\') { j++; continue; }
        if (source[j] === '(') depth++;
        if (source[j] === ')') { depth--; if (depth === 0) break; }
      }
      names.push(String(names.length));
      re += source.slice(i, j + 1);
      i = j + 1;
    } else {
      re += c.replace(/[.*+?^${}|[\]\\]/g, '\\$&');
      i++;
    }
  }
  return { re: new RegExp('^' + re + '$'), names };
}

function load(rootDir) {
  const cfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));
  const rewrites = (cfg.rewrites || []).map((r) => Object.assign({}, compileSource(r.source), { destination: r.destination }));
  const headers = (cfg.headers || []).map((h) => Object.assign({}, compileSource(h.source), { headers: h.headers }));
  const limits = {};
  Object.keys(cfg.functions || {}).forEach((f) => { limits[f.replace(/\.js$/, '')] = (cfg.functions[f].maxDuration || 10) * 1000; });
  return { rewrites, headers, limits };
}

/** Wendet die erste passende Umschreibung an → { pathname, query } oder null. */
function rewrite(rules, pathname) {
  for (const r of rules.rewrites) {
    const m = r.re.exec(pathname);
    if (!m) continue;
    const params = {};
    r.names.forEach((n, i) => { params[n] = m[i + 1]; });
    const dest = r.destination.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (x, n) => encodeURIComponent(params[n] == null ? '' : params[n]));
    const q = dest.indexOf('?');
    const query = {};
    if (q >= 0) new URLSearchParams(dest.slice(q + 1)).forEach((v, k) => { query[k] = v; });
    return { pathname: q >= 0 ? dest.slice(0, q) : dest, query };
  }
  return null;
}

function headersFor(rules, pathname) {
  const out = [];
  rules.headers.forEach((h) => { if (h.re.test(pathname)) h.headers.forEach((x) => out.push([x.key, x.value])); });
  return out;
}

/** Sicherer Pfad im Wurzelordner (kein ../, keine Punktdateien außer .well-known). */
function safeJoin(rootDir, rel) {
  let dec;
  try { dec = decodeURIComponent(rel); } catch (e) { return null; }
  if (dec.indexOf('\0') >= 0 || dec.split('/').some((s) => s === '..')) return null;
  const full = path.join(rootDir, dec);
  return full.startsWith(rootDir + path.sep) ? full : null;
}

/**
 * Was ausgeliefert werden darf: Seiten im Wurzelordner (*.html) und assets/**.
 * Alles andere (lib, tests, data, .git, package.json …) nie – Vercel schließt es
 * über .vercelignore bzw. Funktionsgrenzen ebenfalls aus.
 */
function staticFile(rootDir, pathname) {
  if (pathname.endsWith('/')) return null;
  const rel = pathname.replace(/^\/+/, '');
  const okHtml = /^[A-Za-z0-9._-]+\.html$/.test(rel);
  const okAsset = /^assets\/[A-Za-z0-9._\/-]+$/.test(rel) && rel.indexOf('..') < 0;
  if (!okHtml && !okAsset) return null;
  const full = safeJoin(rootDir, rel);
  try { return full && fs.statSync(full).isFile() ? full : null; } catch (e) { return null; }
}

/** api/foo/bar → <root>/api/foo/bar.js bzw. …/index.js; nur unter api/. */
function functionFile(rootDir, pathname) {
  if (!/^\/api\//.test(pathname)) return null;
  const rel = pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!/^api(\/[A-Za-z0-9._-]+)+$/.test(rel) || rel.indexOf('..') >= 0) return null;
  for (const cand of [rel + '.js', rel + '/index.js']) {
    const full = safeJoin(rootDir, cand);
    try { if (full && fs.statSync(full).isFile()) return { file: full, key: cand.replace(/\.js$/, '').replace(/\/index$/, '') }; } catch (e) { /* weiter */ }
  }
  return null;
}

module.exports = { load, rewrite, headersFor, staticFile, functionFile, compileSource };
