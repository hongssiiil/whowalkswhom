import { setTimeout as delay } from 'node:timers/promises';

const retryStatuses = new Set([500, 502, 503, 504]);
const retryNetworkCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);
const errorCodes = error => [error?.code, error?.cause?.code, ...(error?.cause?.errors || []).map(item => item?.code)];

export function transportErrorCode(error) {
  const codes = errorCodes(error);
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'UPSTREAM_TIMEOUT';
  if (codes.some(code => ['ENOTFOUND', 'EAI_AGAIN'].includes(code))) return 'AI_DNS_ERROR';
  if (codes.some(code => ['CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID'].includes(code))) return 'AI_TLS_ERROR';
  if (codes.some(code => retryNetworkCodes.has(code))) return 'AI_CONNECTION_ERROR';
  return 'AI_TRANSPORT_ERROR';
}

// A single deadline covers all attempts, response bodies and backoff delays.
export async function requestGemini(url, init, { fetchImpl = globalThis.fetch, wait = delay, budgetMs = 55000, fallbackUrl, fallbackInit } = {}) {
  const signal = AbortSignal.timeout(budgetMs);
  const deadline = Date.now() + budgetMs;
  let targetUrl = url;
  let targetInit = init;
  const history = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    let retryMs = 500 * 2 ** attempt + Math.floor(Math.random() * 150);
    try {
      const response = await fetchImpl(targetUrl, { ...targetInit, signal });
      let payload;
      try { payload = await response.json(); }
      catch (error) {
        if (signal.aborted) throw signal.reason;
        if (error instanceof SyntaxError) payload = {};
        else throw error;
      }
      history.push({ model: new URL(targetUrl).pathname.split('/').at(-1).split(':')[0], status: response.status });
      const retryAfter = response.headers?.get('retry-after');
      if (retryAfter) {
        const seconds = Number(retryAfter);
        const requestedDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
        if (Number.isFinite(requestedDelay)) retryMs = Math.max(retryMs, requestedDelay);
      }
      if (!retryStatuses.has(response.status) || attempt === 2 || Date.now() + retryMs + 1000 >= deadline) {
        return { response, payload, attempts: attempt + 1, history };
      }
      // Only service unavailability triggers the alternate model, on the final attempt.
      if (response.status === 503 && attempt === 1 && fallbackUrl) { targetUrl = fallbackUrl; targetInit = fallbackInit || init; }
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (attempt === 2 || !errorCodes(error).some(code => retryNetworkCodes.has(code)) || Date.now() + retryMs + 1000 >= deadline) throw error;
    }
    await wait(retryMs, undefined, { signal });
  }
}
