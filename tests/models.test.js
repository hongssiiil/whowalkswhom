import assert from 'node:assert/strict';
import { chooseModels, discoverModels, probeModel, serviceReason } from '../lib/gemini-models.js';
import { requestGemini } from '../lib/gemini.js';
const entry = (name, methods = ['generateContent']) => ({ name: `models/${name}`, supportedGenerationMethods: methods });
const entries = [entry('gemini-3.8-flash'), entry('gemini-2.5-flash'), entry('gemini-3.5-flash-lite'), entry('gemini-3.5-flash-lite'), entry('gemini-3.8-flash-image'), entry('gemini-3.5-flash-lite-preview'), entry('gemini-3.6-flash', ['embedContent'])];
assert.deepEqual(chooseModels(entries).available, ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite']);
assert.equal(chooseModels(entries).primary, 'gemini-3.5-flash-lite');
assert.equal(chooseModels(entries).fallback, 'gemini-2.5-flash');
assert.equal(chooseModels(entries, 'gemini-custom').primary, 'gemini-custom');
assert.equal(chooseModels(entries, 'gemini-custom').fallback, undefined);
assert.equal(chooseModels([entry('gemini-2.5-flash')]).primary, 'gemini-2.5-flash');
let calls = 0;
const catalog = await discoverModels('test-key', { fetchImpl: async (url, init) => {
  calls++; assert.equal(init.headers['x-goog-api-key'], 'test-key'); assert(!url.includes('test-key'));
  return { ok: true, status: 200, json: async () => calls === 1 ? { models: [entries[0]], nextPageToken: 'next page' } : { models: [entries[1]] } };
} });
assert.equal(calls, 2); assert.equal(catalog.models.length, 2);
assert.equal((await discoverModels('test-key', { fetchImpl: async () => ({ ok: false, status: 403 }) })).status, 403);
assert.equal((await discoverModels('test-key', { fetchImpl: async () => { throw new TypeError('fetch failed'); } })).error, 'AI_TRANSPORT_ERROR');
const probe = await probeModel('test-key', 'gemini-2.5-flash', { fetchImpl: async (url, init) => {
  const body = JSON.parse(init.body); assert.equal(body.contents[0].parts[0].text, 'Reply with OK.');
  assert.equal(body.generationConfig.responseJsonSchema, undefined); assert.equal(body.generationConfig.maxOutputTokens, 32);
  return { ok: false, status: 503, json: async () => ({ error: { message: 'This model is experiencing high demand.' } }) };
} });
assert.deepEqual(probe, { status: 503, reason: 'CAPACITY' });
assert.equal(serviceReason({ error: { message: 'schema has too many states' } }), 'SCHEMA');
assert.equal(serviceReason({ error: { message: 'unknown private input' } }), 'UNSPECIFIED');
const requests = [];
await requestGemini('https://example.test/models/primary:generateContent', { body: 'primary config' }, {
  fallbackUrl: 'https://example.test/models/fallback:generateContent', fallbackInit: { body: 'fallback config' },
  wait: async () => {}, fetchImpl: async (url, init) => { requests.push({ url, body: init.body }); return { status: 503, json: async () => ({}) }; }
});
assert.deepEqual(requests.map(req => req.body), ['primary config', 'primary config', 'fallback config']);
console.log('PASS: live model selection, pagination, credential routing, minimal probe and model-specific fallback config');
