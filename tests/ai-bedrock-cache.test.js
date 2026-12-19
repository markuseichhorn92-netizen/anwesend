'use strict';
// A-0486 Sparplan A: Bedrock-Prompt-Cache-Schalter, Verbrauchszähler, Modell-Rückfall.
process.env.AI_PROVIDER = 'bedrock';
process.env.AWS_REGION = 'eu-central-1';
process.env.AWS_ROLE_ARN = 'arn:aws:iam::123456789012:role/test';
process.env.BEDROCK_MODEL_ID = 'eu.anthropic.claude-haiku-4-5-20251001-v1:0';
process.env.WA_BEDROCK_CACHE = process.env.T_CACHE === '0' ? '0' : '1';
process.env.WA_BEDROCK_CACHE_MIN = '6000';

const Module = require('module');
const path = require('path');
const originalLoad = Module._load;
let aufrufe = [];
let verweigere = '';   // Modell-ID, die mit 403 antwortet
class InvokeModelCommand { constructor(input) { this.input = input; this.art = 'invoke'; } }
class ConverseCommand { constructor(input) { this.input = input; this.art = 'converse'; } }
class BedrockRuntimeClient {
  async send(command) {
    aufrufe.push(command);
    if (verweigere && command.input.modelId === verweigere) { const e = new Error('nein'); e.name = 'AccessDeniedException'; e.$metadata = { httpStatusCode: 403 }; throw e; }
    if (command.art === 'converse') return { output: { message: { content: [{ text: 'ok' }] } }, stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 2, cacheReadInputTokens: 500, cacheWriteInputTokens: 0 } };
    return { body: Buffer.from(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 400, cache_creation_input_tokens: 0 } })) };
  }
}
Module._load = function (request, parent, isMain) {
  if (request === '@aws-sdk/client-bedrock-runtime') return { InvokeModelCommand, ConverseCommand, BedrockRuntimeClient };
  if (request === '@vercel/oidc-aws-credentials-provider') return { awsCredentialsProvider: function () { return async function () { return {}; }; } };
  return originalLoad.call(this, request, parent, isMain);
};
const zeilen = [];
const origLog = console.log; console.log = function () { zeilen.push(Array.from(arguments).join(' ')); };
const origErr = console.error; console.error = function () {};

async function run() {
  let pass = true;
  const ok = function (label, c) { if (!c) pass = false; origLog((c ? 'OK  ' : 'FAIL') + ' ' + label); };
  const AI = require(path.resolve(__dirname, '..', 'lib', 'ai.js'));
  const lang = 'x'.repeat(8000);
  const cacheAn = process.env.WA_BEDROCK_CACHE === '1';

  // Converse mit Cache-Markierung der Anwendung (stabil + Tagesteil)
  aufrufe = [];
  await AI.messagesRaw({ system: AI.cacheBlocks(lang, 'Heute ist Samstag'), messages: [{ role: 'user', content: 'Hallo' }], maxTokens: 20 });
  const c = aufrufe[0].input;
  if (cacheAn) {
    ok('1. Converse: cachePoint nach dem stabilen Teil, Tagesteil dahinter', c.system.length === 3 && c.system[1].cachePoint && c.system[2].text.includes('Heute ist Samstag'));
  } else {
    ok('1. Schalter aus: Converse wie bisher (ein Textblock, kein cachePoint)', c.system.length === 1 && !JSON.stringify(c).includes('cachePoint'));
  }
  ok('2. Converse-Payload ohne Anthropic-cache_control', !JSON.stringify(c).includes('cache_control'));

  // Invoke (Werkzeug) mit langem String-System
  aufrufe = [];
  const r = await AI.messagesRaw({ system: lang, messages: [{ role: 'user', content: 'Hallo' }], tools: [{ name: 't', description: 'd', input_schema: { type: 'object', properties: {} } }], tool_choice: { type: 'tool', name: 't' }, maxTokens: 20 });
  const body = JSON.parse(aufrufe[0].input.body.toString('utf8'));
  if (cacheAn) ok('3. Invoke: langes System bekommt cache_control ohne ttl', Array.isArray(body.system) && body.system[0].cache_control && body.system[0].cache_control.type === 'ephemeral' && !body.system[0].cache_control.ttl);
  else ok('3. Schalter aus: Invoke ohne cache_control, System unverändert', typeof body.system === 'string' && !JSON.stringify(body).includes('cache_control'));
  ok('4. Antwort enthält usage (Cache-Lesen)', r.ok && r.usage && r.usage.cache_read_input_tokens === 400);

  // kurzes System bleibt ohne Markierung
  aufrufe = [];
  await AI.messagesRaw({ system: 'kurz', messages: [{ role: 'user', content: 'Hallo' }], tools: [{ name: 't', description: 'd', input_schema: { type: 'object', properties: {} } }], tool_choice: { type: 'tool', name: 't' }, maxTokens: 20 });
  ok('5. Kurzes System wird nie markiert', !aufrufe[0].input.body.toString('utf8').includes('cache_control'));

  // Zähler
  const z = zeilen.filter((l) => l.startsWith('[ai-usage] ')).map((l) => JSON.parse(l.slice(11)));
  ok('6. Zähler: eine Zeile je Aufruf, Zweck aus Werkzeug', z.length === 3 && z[1].z === 'urteil' === false && z[1].z === 't' && z[0].z === 'text' && z[0].cr === 500 && z[1].cr === 400);
  ok('7. Zähler enthält keinen Text', !zeilen.some((l) => l.includes(lang.slice(0, 50))));

  // Modell: Fremd-ID → Standard; Rückfall bei 403
  aufrufe = [];
  await AI.messagesRaw({ model: 'anthropic.claude-irgendwas', messages: [{ role: 'user', content: 'Hallo' }], maxTokens: 20 });
  ok('8. Nicht-EU-Modell-ID wird durch das Standardmodell ersetzt', aufrufe[0].input.modelId === process.env.BEDROCK_MODEL_ID);
  aufrufe = []; verweigere = 'eu.anthropic.claude-haiku-5-5';
  const r2 = await AI.messagesRaw({ model: 'eu.anthropic.claude-haiku-5-5', messages: [{ role: 'user', content: 'Hallo' }], maxTokens: 20 });
  ok('9. Umgestelltes Modell ohne Zugriff → 1× Rückfall aufs Standardmodell', r2.ok && aufrufe.length === 2 && aufrufe[1].input.modelId === process.env.BEDROCK_MODEL_ID);
  aufrufe = []; verweigere = process.env.BEDROCK_MODEL_ID;
  const r3 = await AI.messagesRaw({ messages: [{ role: 'user', content: 'Hallo' }], maxTokens: 20 });
  ok('10. Standardmodell-Fehler wird NICHT wiederholt', !r3.ok && aufrufe.length === 1);
  console.log = origLog; console.error = origErr;
  if (!pass) process.exit(1);
}
run().catch(function (e) { console.log = origLog; console.error = origErr; console.error(e); process.exit(1); });
