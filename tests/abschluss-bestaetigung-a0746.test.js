'use strict';
require('./_ohne-kv');
// A-0746: Vertrags-PDF per Einmal-Token + Anmeldelink nach dem Abschluss. Ohne Netz, alles Attrappen.
const path = require('path'), { Readable } = require('stream');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('  ✗ ' + n + (x === undefined ? '' : ' – ' + JSON.stringify(x))); } };
const mem = require('./_memredis').create();
const attrappe = (f, exp) => { const p = require.resolve(path.join(ROOT, f)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };
attrappe('lib/store.js', mem.store);
const SAVED = []; let VERTRAEGE = []; let LIMIT = true;
const M = { rateLimit: async () => LIMIT, mlinkSave: async (t, o, ttl) => { SAVED.push({ t, o, ttl }); }, findAllByEmailDob: async () => [],
  ml: async () => ({ status: 200, json: VERTRAEGE }) };
attrappe('lib/members.js', M);
const D = require('../lib/abschluss/danach'), dok = require('../api/contract/dokument');
const pdfFetch = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('%PDF-1.4 ' + 'x'.repeat(200)), headers: { get: () => 'application/pdf' } });
const ruf = (o) => new Promise((resolve) => {
  const req = Readable.from(o.body ? [JSON.stringify(o.body)] : []); req.method = o.method || 'POST'; req.headers = {};
  const kopf = {}; dok(req, { setHeader: (k, v) => { kopf[k.toLowerCase()] = v; }, set statusCode(v) { this.s = v; }, get statusCode() { return this.s; }, end(t) { resolve({ s: this.s, kopf, t }); } });
});
(async () => {
  const jetzt = Date.now(), frisch = (extra) => Object.assign({ reversed: false, createdDate: new Date(jetzt).toISOString(), signedDocumentUrl: 'https://x.invalid/v.pdf' }, extra);
  // ausstellen
  let w = await D.ausstellen({ email: 'a@b.de', dateOfBirth: '1990-01-01' }, { customerId: 42 }, 'M-1', { base: 'https://m.example' });
  ok('Token + Anmeldelink', /^[A-Za-z0-9_-]{32}$/.test(w.dl) && /^https:\/\/m\.example\/\?mlt=[0-9a-f]{48}&go=appt$/.test(w.termin), w);
  ok('Anmeldelink für diese Kunden-ID, 2 h', SAVED[0].o.id === '42' && SAVED[0].ttl === 7200);
  const gespeichert = JSON.stringify(Object.values(mem.data || {})) + JSON.stringify([...(mem.dump ? mem.dump() : [])]);
  ok('Token nur als Hash gespeichert, keine Personendaten', !gespeichert.includes(w.dl) && !/a@b\.de|1990/.test(gespeichert));
  w = await D.ausstellen({ email: 'a@b.de', dateOfBirth: '1990-01-01' }, {}, 'M-1', {});
  ok('ohne Kunden-ID und ohne eindeutigen Treffer: nichts (nie raten)', !w.dl && !w.termin, w);
  M.findAllByEmailDob = async () => [{ id: 7, customerNumber: 'M-9' }, { id: 8, customerNumber: 'M-1' }];
  w = await D.ausstellen({ email: 'a@b.de', dateOfBirth: '1990-01-01' }, {}, 'M-1', { base: 'https://m.example' });
  ok('über Mitgliedsnummer eindeutig', !!w.dl && SAVED[SAVED.length - 1].o.id === '8', w);
  // Endpunkt
  let r = await ruf({ method: 'GET' }); ok('GET nein', r.s === 405);
  r = await ruf({ body: { token: 'kurz' } }); ok('ungültiges Token 400', r.s === 400);
  r = await ruf({ body: { token: 'A'.repeat(40) } }); ok('unbekannt 410', r.s === 410);
  const t = (await D.ausstellen({}, { customerId: 5 }, 'M-5', { base: 'https://m.example' })).dl;
  const echt = global.fetch; VERTRAEGE = [frisch({ signedDocumentUrl: undefined })];
  r = await ruf({ body: { token: t } }); ok('noch kein Dokument: Hinweis, Token bleibt', r.s === 200 && JSON.parse(r.t).grund === 'noch_nicht' && !!(await D.nachschlagen(t)));
  VERTRAEGE = [frisch({ createdDate: '2020-01-01T00:00:00Z' })];
  r = await ruf({ body: { token: t } }); ok('älterer Vertrag des Kontos wird nie ausgeliefert', JSON.parse(r.t).grund === 'noch_nicht');
  VERTRAEGE = [frisch({ reversed: true })];
  r = await ruf({ body: { token: t } }); ok('stornierter Vertrag nicht', JSON.parse(r.t).grund === 'noch_nicht');
  VERTRAEGE = [frisch()]; global.fetch = pdfFetch;
  LIMIT = false; r = await ruf({ body: { token: t } }); ok('Drossel 429', r.s === 429); LIMIT = true;
  const zwei = await Promise.all([ruf({ body: { token: t } }), ruf({ body: { token: t } })]);
  ok('genau einmal, auch gleichzeitig', zwei.filter((x) => x.s === 200).length === 1 && zwei.filter((x) => x.s === 410).length === 1, zwei.map((x) => x.s));
  const g = zwei.find((x) => x.s === 200); ok('PDF-Kopfzeilen', g.kopf['content-type'] === 'application/pdf' && /attachment; filename="Vertrag-M-5\.pdf"/.test(g.kopf['content-disposition']) && /no-store/.test(g.kopf['cache-control']));
  r = await ruf({ body: { token: t } }); ok('danach abgelaufen', r.s === 410);
  global.fetch = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('<html>' + 'x'.repeat(200)), headers: { get: () => 'text/html' } });
  const t2 = (await D.ausstellen({}, { customerId: 6 }, 'M-6', { base: 'x' })).dl; r = await ruf({ body: { token: t2 } });
  ok('kein PDF vom Dokumentenspeicher: nichts ausgeliefert', JSON.parse(r.t).grund === 'noch_nicht'); global.fetch = echt;
  // Doppelschutz-Stand trägt „weiter“ mit
  const Sperre = require('../lib/abschluss/sperre'); const id = '00000000-0000-4000-8000-000000000001';
  await Sperre.merken(id, 'fertig', 'M-1', null, { dl: 'tok', termin: 'https://m/?mlt=1' });
  const st = await Sperre.stand(id); ok('Stand liefert Token nach Verbindungsabbruch', st.stand === 'fertig' && st.weiter && st.weiter.dl === 'tok', st);
  console.log('abschluss-bestaetigung-a0746: ' + pass + ' ok, ' + fail + ' fehlgeschlagen'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
