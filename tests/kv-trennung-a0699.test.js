'use strict';
// A-0699: Tests dürfen den echten gemeinsamen Speicher nie erreichen (am 23./24.12.2026 landeten acht Test-Leads im echten Versand).
// Schlägt fehl, wenn im Testlauf ein echter Speicher-Zugang gesetzt ist oder ein Lead-/Nachrichten-Test die Sperre nicht lädt.
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };

const { hasStore } = require('../lib/store');
ok('1. in diesem Testlauf ist kein Speicher-Zugang gesetzt', hasStore === false, 'KV-Zugang in der Umgebung: Tests würden in den echten Speicher schreiben');

const FALSCH = { KV_REST_API_URL: 'http://127.0.0.1:9', KV_REST_API_TOKEN: 'x', UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:9', UPSTASH_REDIS_REST_TOKEN: 'x', STORAGE_REST_API_URL: 'http://127.0.0.1:9', STORAGE_REST_API_TOKEN: 'x' };
const kind = (args) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, FALSCH) }).stdout.trim();
const FRAGE = "console.log(require('./lib/store').hasStore)";
ok('2. Gegenprobe: ohne Sperre wäre der Speicher erreichbar', kind(['-e', FRAGE]) === 'true');
ok('3. mit Sperre ist er es nicht, auch wenn der Zugang in der Umgebung steht', kind(['--require', './tests/_ohne-kv.js', '-e', FRAGE]) === 'false');

ok('4. der Test-Starter lädt die Sperre vor jedem Test', /'--require', path\.join\(dir, '_ohne-kv\.js'\)/.test(fs.readFileSync(path.join(ROOT, 'scripts/run-tests.js'), 'utf8')));
const ohne = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js') && f !== path.basename(__filename)).filter((f) => {
  const s = fs.readFileSync(path.join(__dirname, f), 'utf8');
  return /lib\/(ptNachfass|leadflow|hunter|journeys\/)|pt-report-intern/.test(s) && !/require\('\.\/_ohne-kv'\)/.test(s);
});
ok('5. jeder Lead-/Nachrichten-Test lädt die Sperre auch beim Einzelstart', ohne.length === 0, ohne.join(', '));
process.exit(pass ? 0 : 1);
