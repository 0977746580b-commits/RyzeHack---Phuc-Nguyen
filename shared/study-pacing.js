// Maximum duration of a single client sleep segment so timers stay responsive/interruptible.
export const MAX_PACE_MS = 65000;
// Maximum total automatic wait across sleep segments before failing closed with a retry-later error.
export const MAX_AUTO_WAIT_MS = 300_000;
export const MAX_PACE_WINDOW_MS = 86_400_000;
export const DEFAULT_SAFETY_MARGIN = 1.15;
export const CONSERVATIVE_MISSING_HEADER_PACE_MS = 2500;
export const CONSERVATIVE_MALFORMED_HEADER_PACE_MS = 10000;
export const CONSERVATIVE_429_FALLBACK_PACE_MS = 15000;
const BASE_REQUEST_OVERHEAD_TOKENS = 64;

/**
 * Per-operation prompt + JSON schema overhead baselines (in estimated tokens) used when the
 * client computes request token demand without bundling server Zod/JSON-schema generators.
 */
export const OPERATION_OVERHEAD_ESTIMATES = {
  analyze: 1450,
  analyze_core: 820,
  analyze_practice: 1080,
  questions: 1080,
  feedback: 580,
  lookup: 550,
  vocabulary: 500,
};

/**
 * Adaptive chunking defaults sized for Groq free-tier TPM (8,000) and gpt-oss-120b output caps.
 * Keeping each chunk within both source-input and expected-translation-output budgets keeps
 * analyze_core (with reasoning + metadata) inside max_output_tokens and all 3 stages below 8,000 TPM.
 */
export const DEFAULT_CHUNK_LIMITS = {
  maxChars: 5500,
  maxItems: 30,
  maxSourceInputTokens: 1650,
  maxTranslationOutputTokens: 1050,
  perItemInputOverheadTokens: 16,
  perItemOutputOverheadTokens: 12,
};

export function parseDurationMs(value) {
  if (typeof value !== 'string' || !/^(?:\d{1,8}(?:\.\d{1,6})?(?:ms|[dhms])){1,5}$/.test(value)) return null;
  const units = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  let total = 0;
  for (const match of value.matchAll(/(\d+(?:\.\d+)?)(ms|[dhms])/g)) {
    total += Number(match[1]) * units[match[2]];
  }
  if (!Number.isFinite(total) || total < 0) return null;
  const ceiled = Math.ceil(total);
  return Number.isSafeInteger(ceiled) ? Math.min(MAX_PACE_WINDOW_MS, ceiled) : MAX_PACE_WINDOW_MS;
}

export function parseRetryAfterMs(value, now = Date.now()) {
  if (value === null || value === undefined || value === '') return { present: false, valid: true, ms: 0 };
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return { present: true, valid: false, ms: null };
    if (value > 86_400) return { present: true, valid: true, ms: MAX_PACE_WINDOW_MS };
    return { present: true, valid: true, ms: Math.ceil(value * 1000) };
  }
  if (typeof value !== 'string') return { present: true, valid: false, ms: null };
  const trimmed = value.trim();
  if (!trimmed) return { present: false, valid: true, ms: 0 };
  if (/^\d{1,8}$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return { present: true, valid: false, ms: null };
    return { present: true, valid: true, ms: Math.min(MAX_PACE_WINDOW_MS, Math.ceil(seconds * 1000)) };
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isFinite(timestamp) && new Date(timestamp).toUTCString() === trimmed) {
    return { present: true, valid: true, ms: Math.min(MAX_PACE_WINDOW_MS, Math.max(0, Math.ceil(timestamp - now))) };
  }
  return { present: true, valid: false, ms: null };
}

function parseHeaderCount(headers, name) {
  const raw = headers?.get?.(name);
  if (raw === null || raw === undefined || raw === '') return { present: false, valid: true, value: null };
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 && raw <= 999_999_999_999_999
      ? { present: true, valid: true, value: raw }
      : { present: true, valid: false, value: null };
  }
  if (typeof raw !== 'string') return { present: true, valid: false, value: null };
  const trimmed = raw.trim();
  if (!trimmed) return { present: false, valid: true, value: null };
  if (!/^\d{1,15}$/.test(trimmed)) return { present: true, valid: false, value: null };
  return { present: true, valid: true, value: Number(trimmed) };
}

function parseHeaderDuration(headers, name) {
  const raw = headers?.get?.(name);
  if (raw === null || raw === undefined || raw === '') return { present: false, valid: true, ms: null };
  if (typeof raw !== 'string') return { present: true, valid: false, ms: null };
  const trimmed = raw.trim();
  if (!trimmed) return { present: false, valid: true, ms: null };
  const ms = parseDurationMs(trimmed);
  return ms === null ? { present: true, valid: false, ms: null } : { present: true, valid: true, ms };
}

export function clampSafetyMargin(value, fallback = DEFAULT_SAFETY_MARGIN) {
  const numeric = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof numeric !== 'number' || !Number.isFinite(numeric) || numeric < 1 || numeric > 2.5) return fallback;
  return numeric;
}

/**
 * Character-based token heuristic approximating o200k / gpt-oss BPE tokenization without bundling
 * a tokenizer dictionary in browser/edge environments.
 *
 * Limitations:
 * - ASCII runs are estimated at ~3 chars/token (conservative vs ~4 chars/token English prose to
 *   cover JSON syntax, punctuation, and dense identifiers).
 * - Non-ASCII code points are conservatively weighted at 2 tokens/char so CJK, Korean, Arabic, and
 *   rare multi-byte scripts are not under-counted; real BPE on common Simplified Chinese often
 *   averages ~0.7–1.2 tokens/char, so safety margins remain conservative.
 */
export function estimateTextTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let ascii = 0;
  let nonAscii = 0;
  for (const ch of text) {
    if (ch.codePointAt(0) <= 0x7f) ascii++;
    else nonAscii++;
  }
  return Math.ceil(ascii / 3) + nonAscii * 2;
}

function isExtendedLatin(cp) {
  return (cp >= 0x0080 && cp <= 0x024f) || (cp >= 0x1e00 && cp <= 0x1eff);
}

function isDenseScript(cp) {
  return (
    (cp >= 0x3000 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    (cp >= 0x20000 && cp <= 0x2fa1f) ||
    (cp >= 0x0e00 && cp <= 0x0e7f) ||
    (cp >= 0x0e80 && cp <= 0x0eff) ||
    (cp >= 0x1000 && cp <= 0x109f) ||
    (cp >= 0x1780 && cp <= 0x17ff)
  );
}

/**
 * Estimates per-chunk input token weight and expected English/preferred-language translation
 * output tokens for adaptive chunking. Dense ideographic/syllabic scripts (e.g., Chinese,
 * Japanese, Korean) carry higher semantic density per character and expand significantly when
 * translated into academic prose.
 */
export function estimateChunkMetrics(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return { chars: 0, inputTokens: 0, translationOutputTokens: 0 };
  }
  let ascii = 0;
  let extendedLatin = 0;
  let dense = 0;
  let otherNonAscii = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp <= 0x7f) ascii++;
    else if (isExtendedLatin(cp)) extendedLatin++;
    else if (isDenseScript(cp)) dense++;
    else otherNonAscii++;
  }
  const nonAscii = extendedLatin + dense + otherNonAscii;
  const inputTokens = Math.ceil(ascii / 3) + nonAscii * 2;
  const translationOutputTokens = Math.ceil(
    ascii * 0.28 + extendedLatin * 0.36 + dense * 1.15 + otherNonAscii * 0.85,
  );
  return { chars: text.length, inputTokens, translationOutputTokens };
}

export function estimateOperationOverheadTokens(operation) {
  if (typeof operation === 'string' && Object.hasOwn(OPERATION_OVERHEAD_ESTIMATES, operation)) {
    return OPERATION_OVERHEAD_ESTIMATES[operation];
  }
  return OPERATION_OVERHEAD_ESTIMATES.questions;
}

/**
 * Separates uncertain input-side estimation (scaled by safetyMargin) from the hard output token
 * reservation (capped by max_output_tokens on the provider request, never inflated above it).
 */
export function estimateStudyRequestTokenBreakdown({
  instructions = '',
  inputPayload = {},
  formatSchema = null,
  maxOutputTokens = 0,
  safetyMargin = DEFAULT_SAFETY_MARGIN,
  includeOperationOverhead = false,
} = {}) {
  const serializedInput = typeof inputPayload === 'string' ? inputPayload : JSON.stringify(inputPayload ?? {});
  const serializedSchema = formatSchema
    ? (typeof formatSchema === 'string' ? formatSchema : JSON.stringify(formatSchema))
    : '';
  const operation = typeof inputPayload === 'object' && inputPayload !== null ? inputPayload.operation : undefined;
  const overheadTokens =
    includeOperationOverhead && !instructions && !formatSchema
      ? estimateOperationOverheadTokens(operation)
      : 0;
  const rawInputTokens =
    estimateTextTokens(instructions) +
    estimateTextTokens(serializedInput) +
    estimateTextTokens(serializedSchema) +
    overheadTokens +
    BASE_REQUEST_OVERHEAD_TOKENS;
  const inputTokens = Math.ceil(rawInputTokens * clampSafetyMargin(safetyMargin));
  const outputTokens = Number.isFinite(maxOutputTokens) && maxOutputTokens > 0 ? Math.ceil(maxOutputTokens) : 0;
  return {
    rawInputTokens,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
  };
}

export function estimateStudyRequestTokens(options = {}) {
  return estimateStudyRequestTokenBreakdown(options).totalTokens;
}

/**
 * Distinguishes temporary insufficient remaining tokens (remaining < demand <= limit) from
 * impossible single-request demand (demand > limit), where waiting for a reset cannot help.
 */
export function assessTokenBudget({
  requiredTokens = 1,
  limitTokens = null,
  remainingTokens = null,
  safetyMargin = 1,
} = {}) {
  const effectiveDemand = Math.ceil(Math.max(1, requiredTokens) * clampSafetyMargin(safetyMargin, 1));
  const limit = Number.isInteger(limitTokens) && limitTokens > 0 ? limitTokens : null;
  const remaining = Number.isInteger(remainingTokens) && remainingTokens >= 0 ? remainingTokens : null;
  if (limit !== null && effectiveDemand > limit) {
    return { status: 'exceeds_limit', impossible: true, effectiveDemand, limitTokens: limit, remainingTokens: remaining };
  }
  if (remaining !== null && remaining < effectiveDemand) {
    return { status: 'wait', impossible: false, effectiveDemand, limitTokens: limit, remainingTokens: remaining };
  }
  if (remaining !== null) {
    return { status: 'ok', impossible: false, effectiveDemand, limitTokens: limit, remainingTokens: remaining };
  }
  return { status: 'unknown', impossible: false, effectiveDemand, limitTokens: limit, remainingTokens: remaining };
}

export function assessPace(
  headers,
  {
    requiredTokens = 4500,
    safetyMargin = 1,
    now = Date.now(),
    isRateLimitStatus = false,
    minRemainingRequests = 2,
    fallbackLimitTokens = null,
  } = {},
) {
  const remainingTokens = parseHeaderCount(headers, 'x-ratelimit-remaining-tokens');
  const limitTokens = parseHeaderCount(headers, 'x-ratelimit-limit-tokens');
  const resetTokens = parseHeaderDuration(headers, 'x-ratelimit-reset-tokens');

  const remainingRequests = parseHeaderCount(headers, 'x-ratelimit-remaining-requests');
  const limitRequests = parseHeaderCount(headers, 'x-ratelimit-limit-requests');
  const resetRequests = parseHeaderDuration(headers, 'x-ratelimit-reset-requests');

  const retryAfter = parseRetryAfterMs(headers?.get?.('retry-after'), now);

  const anyMalformed =
    !remainingTokens.valid ||
    !limitTokens.valid ||
    !resetTokens.valid ||
    !remainingRequests.valid ||
    !limitRequests.valid ||
    !resetRequests.valid ||
    !retryAfter.valid;

  const hasTokenInfo = remainingTokens.present && remainingTokens.valid;
  const hasRequestInfo = remainingRequests.present && remainingRequests.valid;
  const hasRetryAfter = retryAfter.present && retryAfter.valid;

  const resolvedLimitTokens = limitTokens.present && limitTokens.valid
    ? limitTokens.value
    : (Number.isInteger(fallbackLimitTokens) && fallbackLimitTokens > 0 ? fallbackLimitTokens : null);
  const budget = assessTokenBudget({
    requiredTokens,
    limitTokens: resolvedLimitTokens,
    remainingTokens: hasTokenInfo ? remainingTokens.value : null,
    safetyMargin,
  });

  if (budget.impossible) {
    return { delayMs: 0, impossible: true, budget };
  }

  if (!hasTokenInfo && !hasRequestInfo && !hasRetryAfter) {
    const fallbackMs = isRateLimitStatus
      ? CONSERVATIVE_429_FALLBACK_PACE_MS
      : (anyMalformed ? CONSERVATIVE_MALFORMED_HEADER_PACE_MS : CONSERVATIVE_MISSING_HEADER_PACE_MS);
    return { delayMs: fallbackMs, impossible: false, budget };
  }

  let delay = 0;

  if (anyMalformed) {
    delay = Math.max(delay, CONSERVATIVE_MALFORMED_HEADER_PACE_MS);
  }

  if (hasRetryAfter && retryAfter.ms > 0) {
    delay = Math.max(delay, retryAfter.ms);
  }

  if (hasTokenInfo && remainingTokens.value < budget.effectiveDemand) {
    if (resetTokens.present && resetTokens.valid && resetTokens.ms > 0) {
      const limit = resolvedLimitTokens ?? 0;
      const ratio = limit > remainingTokens.value
        ? Math.min(1, (budget.effectiveDemand - remainingTokens.value) / (limit - remainingTokens.value))
        : 1;
      delay = Math.max(delay, Math.max(500, Math.ceil(resetTokens.ms * ratio) + 250));
    } else {
      delay = Math.max(delay, CONSERVATIVE_MALFORMED_HEADER_PACE_MS);
    }
  }

  const reqFloor = Math.max(1, minRemainingRequests);
  if (hasRequestInfo && remainingRequests.value < reqFloor) {
    if (remainingRequests.value === 0) {
      if (resetRequests.present && resetRequests.valid && resetRequests.ms > 0) {
        delay = Math.max(delay, resetRequests.ms + 250);
      } else {
        delay = Math.max(delay, CONSERVATIVE_MALFORMED_HEADER_PACE_MS);
      }
    } else if (resetRequests.present && resetRequests.valid && resetRequests.ms > 0) {
      const limitReq = limitRequests.present && limitRequests.valid && limitRequests.value > 0 ? limitRequests.value : 8;
      const ratio = Math.max(0.25, Math.min(1, (reqFloor - remainingRequests.value) / Math.max(1, limitReq)));
      delay = Math.max(delay, Math.max(500, Math.ceil(resetRequests.ms * ratio) + 250));
    } else {
      delay = Math.max(delay, CONSERVATIVE_MISSING_HEADER_PACE_MS);
    }
  }

  if (isRateLimitStatus && delay === 0) {
    delay = CONSERVATIVE_429_FALLBACK_PACE_MS;
  }

  return {
    delayMs: Math.min(MAX_PACE_WINDOW_MS, Math.max(0, delay)),
    impossible: false,
    budget,
  };
}

export function paceDelayMs(headers, options = {}) {
  return assessPace(headers, options).delayMs;
}

export function parseClientPaceHeader(rawHeader) {
  if (rawHeader === null || rawHeader === undefined) return { present: false, valid: true, ms: 0 };
  if (typeof rawHeader === 'number') {
    if (!Number.isFinite(rawHeader) || rawHeader < 0) return { present: true, valid: false, ms: 0 };
    if (rawHeader === 0) return { present: true, valid: true, ms: 0 };
    return { present: true, valid: true, ms: Math.min(MAX_PACE_WINDOW_MS, Math.ceil(rawHeader)) };
  }
  if (typeof rawHeader !== 'string') return { present: true, valid: false, ms: 0 };
  const trimmed = rawHeader.trim();
  if (!trimmed) return { present: false, valid: true, ms: 0 };
  if (!/^\d{1,15}(?:\.\d{1,3})?$/.test(trimmed)) return { present: true, valid: false, ms: 0 };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return { present: true, valid: false, ms: 0 };
  if (parsed === 0) return { present: true, valid: true, ms: 0 };
  return { present: true, valid: true, ms: Math.min(MAX_PACE_WINDOW_MS, Math.ceil(parsed)) };
}

export function parseClientPaceMs(rawHeader) {
  const parsed = parseClientPaceHeader(rawHeader);
  return parsed.valid ? parsed.ms : 0;
}

export function encodeRateStateHeader(headers) {
  const parts = [];
  const rt = parseHeaderCount(headers, 'x-ratelimit-remaining-tokens');
  const lt = parseHeaderCount(headers, 'x-ratelimit-limit-tokens');
  const rst = parseHeaderDuration(headers, 'x-ratelimit-reset-tokens');
  const rr = parseHeaderCount(headers, 'x-ratelimit-remaining-requests');
  const lr = parseHeaderCount(headers, 'x-ratelimit-limit-requests');
  const rsr = parseHeaderDuration(headers, 'x-ratelimit-reset-requests');
  if (rt.present && rt.valid) parts.push(`rt=${rt.value}`);
  if (lt.present && lt.valid) parts.push(`lt=${lt.value}`);
  if (rst.present && rst.valid && rst.ms !== null) parts.push(`rst=${rst.ms}`);
  if (rr.present && rr.valid) parts.push(`rr=${rr.value}`);
  if (lr.present && lr.valid) parts.push(`lr=${lr.value}`);
  if (rsr.present && rsr.valid && rsr.ms !== null) parts.push(`rsr=${rsr.ms}`);
  return parts.length ? parts.join(';') : '';
}

export function parseRateStateHeader(rawHeader) {
  if (typeof rawHeader !== 'string' || !rawHeader.trim()) return null;
  const state = {};
  for (const part of rawHeader.split(';')) {
    const match = /^(rt|lt|rst|rr|lr|rsr)=(\d{1,15})$/.exec(part.trim());
    if (!match || Object.hasOwn(state, match[1])) return null;
    const value = Number(match[2]);
    if (!Number.isSafeInteger(value) || value < 0) return null;
    state[match[1]] = value;
  }
  return Object.keys(state).length ? state : null;
}

export function assessPaceFromState(
  state,
  { requiredTokens = 4500, minRemainingRequests = 2, fallbackLimitTokens = null } = {},
) {
  const limitFallback = Number.isInteger(fallbackLimitTokens) && fallbackLimitTokens > 0 ? fallbackLimitTokens : null;
  if (!state || typeof state !== 'object') {
    const budget = assessTokenBudget({ requiredTokens, limitTokens: limitFallback });
    return { delayMs: 0, impossible: budget.impossible, budget };
  }
  const fakeHeaders = new Map();
  if (Number.isInteger(state.rt)) fakeHeaders.set('x-ratelimit-remaining-tokens', String(state.rt));
  if (Number.isInteger(state.lt)) fakeHeaders.set('x-ratelimit-limit-tokens', String(state.lt));
  if (Number.isInteger(state.rst)) fakeHeaders.set('x-ratelimit-reset-tokens', `${Math.min(MAX_PACE_WINDOW_MS, Math.max(0, state.rst))}ms`);
  if (Number.isInteger(state.rr)) fakeHeaders.set('x-ratelimit-remaining-requests', String(state.rr));
  if (Number.isInteger(state.lr)) fakeHeaders.set('x-ratelimit-limit-requests', String(state.lr));
  if (Number.isInteger(state.rsr)) fakeHeaders.set('x-ratelimit-reset-requests', `${Math.min(MAX_PACE_WINDOW_MS, Math.max(0, state.rsr))}ms`);
  if (fakeHeaders.size === 0) {
    const budget = assessTokenBudget({ requiredTokens, limitTokens: limitFallback });
    return { delayMs: 0, impossible: budget.impossible, budget };
  }
  return assessPace(fakeHeaders, {
    requiredTokens,
    safetyMargin: 1,
    minRemainingRequests,
    fallbackLimitTokens: limitFallback,
  });
}

export function paceDelayFromState(state, options = {}) {
  return assessPaceFromState(state, options).delayMs;
}
