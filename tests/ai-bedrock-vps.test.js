'use strict';
// Umzug A-0383: KI auf dem VPS über AWS Bedrock mit Standard-Anmeldekette (Zugangsschlüssel aus der
// Umgebung, kein OIDC, keine Rolle) + Guardrails wie live. Claude-API bleibt nur Rückfall.
process.env.UMZUG_MODUS = 'lesen';
process.env.AI_PROVIDER = 'bedrock';
process.env.AWS_REGION = 'eu-central-1';
delete process.env.AWS_ROLE_ARN;
process.env.BEDROCK_MODEL_ID = 'eu.anthropic.claude-haiku-4-5-20251001-v1:0';
process.env.BEDROCK_GUARDRAIL_ID = 'g-member'; process.env.BEDROCK_GUARDRAIL_VERSION = '1';
process.env.BEDROCK_TEAM_GUARDRAIL_ID = 'g-team'; process.env.BEDROCK_TEAM_GUARDRAIL_VERSION = '1';

const Module = require('module');
const path = require('path');
const originalLoad = Module._load;
let converseInput = null; let clientConfig = null; let oidcUsed = false;
class ConverseCommand { constructor(i) { converseInput = i; } }
class InvokeModelCommand { constructor(i) { this.input = i; } }
class BedrockRuntimeClient {
  constructor(c) { clientConfig = c; }
  async send() { return { output: { message: { content: [{ text: 'ok' }] } }, stopReason: 'end_turn' }; }
}
Module._load = function (request, parent, isMain) {
  if (request === '@aws-sdk/client-bedrock-runtime') return { ConverseCommand, InvokeModelCommand, BedrockRuntimeClient };
  if (request === '@vercel/oidc-aws-credentials-provider') { oidcUsed = true; return { awsCredentialsProvider: function () { return async function () { return {}; }; } }; }
  return originalLoad.call(this, request, parent, isMain);
};

async function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
  global.fetch = async () => { throw new Error('Claude-API darf bei Bedrock nicht aufgerufen werden'); };
  const AI = require(path.resolve(__dirname, '..', 'lib/ai.js'));
  ok('1. VPS: Bedrock aktiv ohne Rollen-ARN', AI.hasAI === true);
  const r = await AI.askHelp('Wann habt ihr offen?', [{ t: 'Zeiten', body: 'Immer.' }]);
  ok('2. Antwort kommt über Bedrock', r.ok === true && r.answer === 'ok');
  ok('3. Standardkette: keine eigenen credentials, kein OIDC', clientConfig && clientConfig.region === 'eu-central-1' && !('credentials' in clientConfig) && !oidcUsed);
  ok('4. EU-Profil + Mitglieder-Guardrail', converseInput && converseInput.modelId === process.env.BEDROCK_MODEL_ID && converseInput.guardrailConfig.guardrailIdentifier === 'g-member');
  console.log(pass ? 'AI-BEDROCK-VPS PASS' : 'AI-BEDROCK-VPS FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error('FAIL', e); process.exit(1); });
