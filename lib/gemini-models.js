import { transportErrorCode } from './gemini.js';

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const preferred = [DEFAULT_MODEL, 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.6-flash'];
export const modelUrl = model => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

export function chooseModels(models, configured) {
  const available = [...new Set(models.filter(model => model?.supportedGenerationMethods?.includes('generateContent'))
    .map(model => model.name?.replace(/^models\//, ''))
    .filter(name => typeof name === 'string' && /^gemini-[a-z0-9.-]*flash(?:-lite)?(?:-\d+)?$/.test(name)))];
  const ranked = [...preferred.filter(name => available.includes(name)), ...available.filter(name => !preferred.includes(name))];
  const primary = configured || ranked[0] || DEFAULT_MODEL;
  return { primary, fallback: configured ? undefined : ranked.find(name => name !== primary), available };
}

export async function discoverModels(apiKey, { fetchImpl = globalThis.fetch, budgetMs = 5000 } = {}) {
  const models = [];
  const signal = AbortSignal.timeout(budgetMs);
  let next;
  try {
    for (let page = 0; page < 3; page++) {
      const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000${next ? `&pageToken=${encodeURIComponent(next)}` : ''}`, {
        headers: { 'x-goog-api-key': apiKey }, signal
      });
      if (!response.ok) return { models, status: response.status };
      const payload = await response.json();
      if (!Array.isArray(payload.models)) return { models, status: response.status, error: 'INVALID_MODEL_LIST' };
      models.push(...payload.models);
      next = payload.nextPageToken;
      if (!next) return { models, status: response.status };
    }
    return { models, status: 200, truncated: true };
  } catch (error) { return { models, status: null, error: transportErrorCode(error) }; }
}

export function serviceReason(payload) {
  const message = typeof payload?.error?.message === 'string' ? payload.error.message : '';
  if (/high demand|overload|capacity|try again later/i.test(message)) return 'CAPACITY';
  if (/schema|grammar|too complex|too many states/i.test(message)) return 'SCHEMA';
  if (/region|location|country/i.test(message)) return 'REGION';
  if (/disabled|not enabled|suspended|billing/i.test(message)) return 'PROJECT';
  if (/model.*not (?:found|available)|unsupported model/i.test(message)) return 'MODEL';
  return 'UNSPECIFIED';
}

// Probe only after repeated service failures, without sending any user content.
export async function probeModel(apiKey, model, { fetchImpl = globalThis.fetch, budgetMs = 6000 } = {}) {
  try {
    const response = await fetchImpl(modelUrl(model), {
      method: 'POST', headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }], generationConfig: { maxOutputTokens: 32 } }),
      signal: AbortSignal.timeout(Math.max(1, budgetMs))
    });
    const payload = await response.json().catch(() => ({}));
    return { status: response.status, reason: response.ok ? 'NONE' : serviceReason(payload) };
  } catch (error) { return { status: null, error: transportErrorCode(error) }; }
}
