import { studyInstructions } from '../../server/study-contract.js';
import { groqFormat } from './schemas.js';

export const ALLOWED_MODELS = Object.freeze([
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
]);
const BASE = 'https://api.groq.com/openai/v1';
const TIER = 'on_demand';
const BODY_LIMIT = 1024 * 1024;

export function buildRequest(task, model) {
  if (!ALLOWED_MODELS.includes(model)) throw new Error('Model is not on the benchmark allowlist.');
  return {
    model,
    service_tier: TIER,
    reasoning_effort: model === ALLOWED_MODELS[2] ? 'none' : 'low',
    messages: [
      { role: 'system', content: studyInstructions(task.input) },
      { role: 'user', content: JSON.stringify(task.input) },
    ],
    temperature: task.temperature,
    max_completion_tokens: task.maxCompletionTokens,
    response_format: groqFormat(task.operation, task.input),
  };
}

async function boundedJson(res) {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > BODY_LIMIT) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

const token = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const numericHeader = value => /^\d+$/.test(value ?? '') ? token(Number(value)) : null;
export function parseDurationMs(value) {
  if (!/^(?:\d+(?:\.\d+)?(?:ms|s|m|h))+$/.test(value ?? '')) return null;
  const factors = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
  return token(Math.ceil([...value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)].reduce((n, [, v, unit]) => n + Number(v) * factors[unit], 0)));
}

export function parseRetryAfterMs(value, now = Date.now()) {
  if (!value) return null;
  if (/^\d+$/.test(value)) return token(Number(value) * 1000);
  // Retry-After permits an HTTP-date, not arbitrary strings parsed as dates.
  if (!/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) return null;
  return token(Math.max(0, Date.parse(value) - now));
}

function rateHeaders(headers, now) {
  return {
    limitRequests: numericHeader(headers.get('x-ratelimit-limit-requests')),
    remainingRequests: numericHeader(headers.get('x-ratelimit-remaining-requests')),
    resetRequestsMs: parseDurationMs(headers.get('x-ratelimit-reset-requests')),
    limitTokens: numericHeader(headers.get('x-ratelimit-limit-tokens')),
    remainingTokens: numericHeader(headers.get('x-ratelimit-remaining-tokens')),
    resetTokensMs: parseDurationMs(headers.get('x-ratelimit-reset-tokens')),
    retryAfterMs: parseRetryAfterMs(headers.get('retry-after'), now),
  };
}

export function classifyHttp(status, error = {}) {
  const code = typeof error?.code === 'string' ? error.code : '';
  const message = typeof error?.message === 'string' ? error.message : '';
  const otp = /output tokens per minute|\botpm\b/i.test(message);
  const outputLimit = otp ? token(Number(message.match(/\bLimit\s+(\d+)\b/i)?.[1])) : null;
  if (status === 429) {
    if (code === 'insufficient_quota' || /billing|balance|credits|plan upgrade/i.test(message)) return { kind: 'quota_or_billing' };
    if (/per day|\b(?:rpd|tpd)\b/i.test(message)) return { kind: 'daily_quota' };
    if (otp) return { kind: 'rate_output', outputLimit };
    if (/tokens per minute|\b(?:itpm|tpm)\b/i.test(message)) return { kind: 'rate_tokens' };
    if (/requests per minute|\brpm\b/i.test(message)) return { kind: 'rate_requests' };
    return { kind: 'rate_unknown' };
  }
  if (status === 400 && code === 'json_validate_failed') {
    // Do not save raw error bodies, failed_generation, or identifiers.
    return { kind: 'provider_json_validation', code };
  }
  if (status === 401 || status === 403) return { kind: 'auth_or_access' };
  if (status === 402) return { kind: 'quota_or_billing' };
  if (status === 404) return { kind: 'model_or_endpoint' };
  if (status === 413) {
    const isRateLimit = code === 'rate_limit_exceeded' || code === 'rate_limit_reached' || error?.type === 'rate_limit_error' || error?.type === 'tokens' || error?.type === 'requests';
    if (isRateLimit) {
      if (/per day|\b(?:rpd|tpd)\b/i.test(message)) return { kind: 'daily_quota' };
      if (otp) return { kind: 'rate_output', outputLimit };
      if (error?.type === 'requests' || /requests per minute|\brpm\b/i.test(message)) return { kind: 'rate_requests' };
      if (error?.type === 'tokens' || /tokens per minute|\b(?:itpm|tpm)\b/i.test(message)) return { kind: 'rate_tokens' };
      return { kind: 'rate_tokens' };
    }
    return { kind: 'request_too_large' };
  }
  if (code === 'context_length_exceeded') return { kind: 'request_too_large' };
  if (status >= 500) return { kind: 'provider_5xx' };
  return { kind: status >= 400 ? 'request_rejected' : 'unexpected_http' };
}

export async function verifyGroqModels({ apiKey, models, fetchImpl = fetch, timeoutMs = 20_000, now = Date.now }) {
  try {
    const res = await fetchImpl(`${BASE}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
    const body = await boundedJson(res);
    const telemetry = { httpStatus: res.status, rate: rateHeaders(res.headers, now()) };
    if (!res.ok) return { ...telemetry, ...classifyHttp(res.status, body?.error) };
    if (!Array.isArray(body?.data)) return { ...telemetry, kind: 'malformed_response' };
    const verified = models.map(id => {
      const model = body.data.find(item => item?.id === id);
      return { id, available: Boolean(model && model.active !== false), maxCompletionTokens: token(model?.max_completion_tokens), contextWindow: token(model?.context_window) };
    });
    return { ...telemetry, kind: verified.every(model => model.available) ? 'verified' : 'model_or_endpoint', models: verified };
  } catch (err) {
    return { kind: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'timeout' : 'transport' };
  }
}

const knownFinish = new Set(['stop', 'length', 'content_filter', 'tool_calls', 'function_call']);
export async function callGroqTask({ apiKey, serializedRequest, model, timeoutMs = 110_000, fetchImpl = fetch, now = Date.now }) {
  if (!ALLOWED_MODELS.includes(model)) throw new Error('Model is not on the benchmark allowlist.');
  const startedAt = now();
  let res;
  try {
    res = await fetchImpl(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
      body: serializedRequest,
    });
    const data = await boundedJson(res);
    const choice = data?.choices?.[0];
    const finishReason = knownFinish.has(choice?.finish_reason) ? choice.finish_reason : null;
    const result = {
      httpStatus: res.status,
      latencyMs: now() - startedAt,
      rate: rateHeaders(res.headers, now()),
      finishReason,
      serviceTier: data?.service_tier === TIER ? TIER : null,
      usage: data?.usage ? {
        promptTokens: token(data.usage.prompt_tokens),
        completionTokens: token(data.usage.completion_tokens),
        totalTokens: token(data.usage.total_tokens),
        reasoningTokens: token(data.usage.completion_tokens_details?.reasoning_tokens),
      } : null,
    };
    if (!res.ok) return { ...result, ...classifyHttp(res.status, data?.error) };
    if (res.status !== 200) return { ...result, kind: 'unexpected_http' };
    if (!data || typeof data.model !== 'string') return { ...result, kind: 'malformed_response' };
    if (data.model !== model) return { ...result, kind: 'model_mismatch' };
    if (data.service_tier !== TIER) return { ...result, kind: 'tier_unconfirmed' };
    if (!choice) return { ...result, kind: 'malformed_response' };
    const text = choice.message?.content;
    if (typeof text === 'string' && text.includes(apiKey)) return { ...result, kind: 'unsafe_response' };
    if (choice.message?.refusal || finishReason === 'content_filter') return { ...result, kind: 'refused_or_filtered' };
    if (finishReason === 'length') return { ...result, kind: 'truncated', text: typeof text === 'string' ? text : null };
    if (finishReason !== 'stop') return { ...result, kind: 'incomplete_finish' };
    return { ...result, kind: 'completed', text: typeof text === 'string' ? text : null };
  } catch (err) {
    return { kind: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'timeout' : 'transport', httpStatus: res?.status ?? null, latencyMs: now() - startedAt, rate: res ? rateHeaders(res.headers, now()) : null };
  }
}
