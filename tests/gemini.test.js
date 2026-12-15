import assert from 'node:assert/strict';
import { requestGemini, transportErrorCode } from '../lib/gemini.js';
const ok = { ok: true, status: 200, json: async () => ({ done: true }) };
let count = 0;
const waits = [], signals = [];
const result = await requestGemini('https://example.test', {}, {
  fetchImpl: async (_, init) => {
    signals.push(init.signal); count++;
    return count < 3 ? { status: 503, ok: false, json: async () => ({ error: { status: 'UNAVAILABLE' } }) } : ok;
  }, wait: async ms => waits.push(ms)
});
assert.equal(count, 3); assert.equal(result.payload.done, true); assert.equal(result.attempts, 3);
assert.equal(waits.length, 2); assert(waits[1] > waits[0]); assert(signals.every(signal => signal === signals[0]));
for (const status of [400, 401, 402, 403, 404, 429]) {
  count = 0;
  await requestGemini('https://example.test', {}, { fetchImpl: async () => { count++; return { status, json: async () => ({}) }; }, wait: async () => assert.fail('Permanent error retried') });
  assert.equal(count, 1);
}
count = 0;
const recovered = await requestGemini('https://example.test', {}, {
  fetchImpl: async () => { if (++count === 1) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); return ok; }, wait: async () => {}
});
assert.equal(recovered.response.status, 200); assert.equal(count, 2);
count = 0;
await assert.rejects(requestGemini('https://example.test', {}, {
  fetchImpl: async () => { count++; throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); }, wait: async () => {}
}));
assert.equal(count, 3);
const deadlineSignals = [];
await assert.rejects(requestGemini('https://example.test', {}, {
  budgetMs: 10,
  fetchImpl: async (_, { signal }) => {
    deadlineSignals.push(signal);
    await new Promise(resolve => setTimeout(resolve, 15));
    signal.throwIfAborted();
  }, wait: async () => assert.fail('Expired deadline retried')
}), { name: 'TimeoutError' });
assert.equal(deadlineSignals.length, 1);
const longWait = await requestGemini('https://example.test', {}, {
  fetchImpl: async () => ({ status: 503, headers: { get: () => '120' }, json: async () => ({}) }),
  wait: async () => assert.fail('Retry-After longer than deadline must not be ignored')
});
assert.equal(longWait.attempts, 1);
const invalidJson = await requestGemini('https://example.test', {}, { fetchImpl: async () => ({ status: 200, json: async () => { throw new SyntaxError('bad JSON'); } }) });
assert.deepEqual(invalidJson.payload, {});
for (const [error, expected] of [
  [new TypeError('sensitive', { cause: { code: 'ENOTFOUND' } }), 'AI_DNS_ERROR'],
  [new TypeError('sensitive', { cause: { code: 'ERR_TLS_CERT_ALTNAME_INVALID' } }), 'AI_TLS_ERROR'],
  [new TypeError('sensitive', { cause: { errors: [{ code: 'ECONNRESET' }] } }), 'AI_CONNECTION_ERROR'],
  [new TypeError('sensitive'), 'AI_TRANSPORT_ERROR'],
  [Object.assign(new Error('sensitive'), { name: 'TimeoutError' }), 'UPSTREAM_TIMEOUT']
]) assert.equal(transportErrorCode(error), expected);
console.log('PASS: bounded retries, permanent failures, shared deadline, backoff, Retry-After and transport diagnostics');

const urls = [];
await requestGemini('https://example.test/primary', {}, {
  fallbackUrl: 'https://example.test/alternate',
  fetchImpl: async url => { urls.push(url); return urls.length < 3 ? { status: 503, json: async () => ({}) } : ok; }, wait: async () => {}
});
assert.deepEqual(urls, ['https://example.test/primary', 'https://example.test/primary', 'https://example.test/alternate']);
const unchangedUrls = [];
await requestGemini('https://example.test/primary', {}, {
  fallbackUrl: 'https://example.test/alternate',
  fetchImpl: async url => { unchangedUrls.push(url); return { status: 500, json: async () => ({}) }; }, wait: async () => {}
});
assert(unchangedUrls.every(url => url === 'https://example.test/primary'));
console.log('PASS: alternate model only after repeated HTTP 503');
