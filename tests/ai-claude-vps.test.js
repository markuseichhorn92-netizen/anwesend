'use strict';
// Umzug A-0383: RÜCKFALL – KI auf dem VPS über die Claude-API (AI_PROVIDER=anthropic) + eigene Ausgabe-Regeln
// (Ersatz für die Bedrock-Guardrails). Standard auf dem VPS ist Bedrock (tests/ai-bedrock-vps.test.js). Vercel-Produktion ohne UMZUG_MODUS bleibt fail-closed.
const path = require('path');
const aiPath = path.resolve(__dirname, '..', 'lib/ai.js');

async function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
  let call = null; let answer = 'Hallo, wir sind Mo–Fr von 6 bis 23 Uhr da.';
  global.fetch = async (url, opts) => {
    call = { url: String(url), headers: opts.headers, body: JSON.parse(opts.body) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ content: [{ type: 'text', text: answer }], stop_reason: 'end_turn' }) };
  };

  // 1) Vercel-Produktion ohne UMZUG_MODUS: Direktanbieter bleibt gesperrt
  process.env.NODE_ENV = 'production'; process.env.VERCEL_ENV = 'production';
  process.env.ANTHROPIC_API_KEY = 'test-key'; process.env.AI_PROVIDER = 'bedrock';
  delete process.env.UMZUG_MODUS; delete process.env.AWS_ROLE_ARN;
  let AI = require(aiPath);
  ok('1. Vercel-Produktion ohne VPS-Modus: KI bleibt zu (fail-closed)', AI.hasAI === false);

  // 2) VPS-Rückfall: Claude-API bei AI_PROVIDER=anthropic
  delete require.cache[aiPath]; delete process.env.VERCEL_ENV; process.env.UMZUG_MODUS = 'lesen';
  process.env.AI_PROVIDER = 'anthropic';
  delete process.env.AI_MODEL;
  AI = require(aiPath);
  ok('2. VPS: KI aktiv über Claude-API-Schlüssel', AI.hasAI === true);
  ok('3. VPS: Standardmodell ist Haiku 5.5', AI.MODEL === 'claude-haiku-5-5');
  const r = await AI.askHelp('Wann habt ihr offen?', [{ t: 'Öffnungszeiten', body: 'Mo–Fr 6–23 Uhr.' }]);
  ok('4. Aufruf geht an api.anthropic.com/v1/messages', call && call.url === 'https://api.anthropic.com/v1/messages' && call.headers['x-api-key'] === 'test-key');
  ok('5. Antwort kommt zurück', r.ok === true && /23 Uhr/.test(r.answer));
  ok('5b. 5er-Modell bekommt kein temperature (API lehnt es ab)', !('temperature' in call.body));
  ok('6. Sicherheitsregeln stehen im System-Text', JSON.stringify(call.body.system).includes('SICHERHEITSREGELN'));

  // 3) Ausgabe-Regeln
  const blocked = async (txt, scope) => {
    answer = txt;
    const x = scope ? await AI.messagesRaw({ messages: [{ role: 'user', content: 'Frage zum Training' }], securityScope: scope })
                    : await AI.askHelp('Frage zum Training', [{ t: 'A', body: 'x' }]);
    return x.ok === false && x.error === 'unsafe_output_blocked';
  };
  ok('7. Diagnose wird blockiert', await blocked('Du hast Diabetes, das sieht man an deinen Werten.'));
  ok('8. Heilversprechen wird blockiert', await blocked('Dieses Training heilt deinen Rücken garantiert.'));
  ok('9. Vertragszusage wird blockiert', await blocked('Ich habe deinen Vertrag gekündigt und erstatte dir den Beitrag.'));
  ok('10. Medikamenten-Rat wird blockiert', await blocked('Setz die Tabletten einfach ab, dann geht es besser.'));
  ok('11. Verneinte Sätze sind erlaubt', !(await blocked('Das ist keine Diagnose. Ich kann deinen Vertrag nicht kündigen, das macht das Team.')));
  ok('12. Normale Coach-Antwort ist erlaubt', !(await blocked('Starte mit drei Einheiten pro Woche und steigere dich langsam. Bei Beschwerden frag bitte deine Ärztin oder deinen Arzt.')));
  ok('13. Team-Bereich: Vertragsentwurf nicht durch Mitglieder-Regeln gesperrt', !(await blocked('Ich habe den Vertrag wie gewünscht gekündigt.', 'team')));

  console.log(pass ? 'AI-CLAUDE-VPS PASS' : 'AI-CLAUDE-VPS FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error('FAIL', e); process.exit(1); });
