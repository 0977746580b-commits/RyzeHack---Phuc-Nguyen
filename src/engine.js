import { DEFAULT_CHUNK_LIMITS, estimateChunkMetrics } from '../shared/study-pacing.js';

export const DAY = 86400000;
export const DEFAULT_INTERVALS = [1, 3, 7];
export const LEVELS = ['Adaptive', 'Full bilingual', 'Terminology', 'On demand', 'Independent'];
export const MODES = {terminology:'Terminology', reading:'Academic reading', instructions:'Academic instructions', independent:'Independent challenge', review:'Targeted review'};
export const STATUSES = ['Not assessed','Learning','Needs support','Developing independence','Independent'];
export function termRecord(term) {
  return {encounters:0, requests:0, independent:0, assisted:0, incorrect:0, streak:[], lastReview:null, nextReview:null, status:STATUSES[0], ...term.record};
}
export function supportFor(term) {
  return [1, 2, 2, 3, 4][STATUSES.indexOf(termRecord(term).status)] ?? 2;
}
export const MIN_EVIDENCE = 2;
export function assessedTermIdsFor(attempt) {
  if (attempt.skill === 'preferred-concept') return [];
  if (Array.isArray(attempt.assessedTermIds)) return attempt.assessedTermIds;
  return Array.isArray(attempt.termIds) && attempt.termIds.length === 1 ? attempt.termIds : [];
}
export function recordAttempt(course, attempt, intervals = DEFAULT_INTERVALS) {
  const changes = [];
  if (typeof attempt.correct !== 'boolean') return changes;
  const targetIds = assessedTermIdsFor(attempt);
  if (!targetIds.length) return changes;
  for (const term of course.terms.filter(t => targetIds.includes(t.id))) {
    const r = termRecord(term);
    const from = r.status;
    r.lastReview = attempt.at;
    if (!attempt.correct) {
      r.incorrect++;
      r.streak = [];
      r.status = 'Needs support';
    } else if (attempt.assistance > 0) {
      r.assisted++;
      if (r.status === 'Not assessed') r.status = 'Learning';
    } else if (attempt.first) {
      r.independent++;
      if (!r.streak.some(v => v.questionId === attempt.questionId)) r.streak = [...r.streak, {questionId:attempt.questionId, session:attempt.session}].slice(-20);
      const sessions = new Set(r.streak.map(v => v.session)).size;
      r.status = r.streak.length >= 3 && sessions >= 2 ? 'Independent' : r.streak.length >= 2 ? 'Developing independence' : 'Learning';
    }
    r.nextReview = attempt.at + DAY * intervals[r.status === 'Independent' ? 2 : r.status === 'Developing independence' ? 1 : 0];
    term.record = r;
    if (from !== r.status) changes.push({termId:term.id,term:term.original,from,to:r.status});
  }
  return changes;
}
export function metrics(attempts) {
  const isPreferred = a => a.skill === 'preferred-concept';
  const isTarget = a => !isPreferred(a);
  const isGraded = a => typeof a.correct === 'boolean';
  const preferredFirst = attempts.filter(a => isPreferred(a) && a.first && a.assistance === 0 && isGraded(a));
  const targetFirst = attempts.filter(a => isTarget(a) && a.first && a.assistance === 0 && isGraded(a));
  const eligibleTarget = attempts.filter(a => isTarget(a) && a.first);
  const transferFirst = targetFirst.filter(a => a.skill === 'independent-transfer');
  const distribution = [0,1,2].map(level => eligibleTarget.filter(a => a.assistance === level).length);
  const assistedFirstN = distribution[1] + distribution[2];
  const conceptCorrect = preferredFirst.filter(a => a.correct).length;
  const independentCorrect = targetFirst.filter(a => a.correct).length;
  const transferCorrect = transferFirst.filter(a => a.correct).length;
  return {
    independent: targetFirst.length ? independentCorrect / targetFirst.length : null,
    independentN: targetFirst.length,
    independentCorrect,
    conceptAccuracy: preferredFirst.length ? conceptCorrect / preferredFirst.length : null,
    conceptN: preferredFirst.length,
    conceptCorrect,
    reliance: eligibleTarget.length ? assistedFirstN / eligibleTarget.length : null,
    relianceN: eligibleTarget.length,
    assistedFirstN,
    assistedTotalN: attempts.filter(a => isTarget(a) && a.assistance > 0).length,
    repeatedN: attempts.filter(a => !a.first).length,
    transferAccuracy: transferFirst.length ? transferCorrect / transferFirst.length : null,
    transferN: transferFirst.length,
    transferCorrect,
    uncertainN: attempts.filter(a => a.correct === null).length,
    total: attempts.length,
    distribution,
    sufficient: {
      independent: targetFirst.length >= MIN_EVIDENCE,
      concept: preferredFirst.length >= MIN_EVIDENCE,
      reliance: eligibleTarget.length >= MIN_EVIDENCE,
      transfer: transferFirst.length >= MIN_EVIDENCE,
    },
  };
}
export function diagnostic(attempts) {
  const distinct = [...new Map(attempts.filter(a => a.first !== false).map(a => [a.questionId,a])).values()];
  const independent = distinct.filter(a => a.assistance === 0 && a.correct).length;
  const terms = distinct.filter(a => a.assistance === 1 && a.correct).length;
  const full = distinct.filter(a => a.assistance === 2 && a.correct).length;
  const fullMiss = distinct.filter(a => a.assistance === 2 && !a.correct).length;
  const unassistedMiss = distinct.some(a => !a.correct && !a.assistance);
  if (independent >= 2) return ['Independent responses', 'Try a new independent challenge to check whether you can apply the concept elsewhere.'];
  if (fullMiss >= 2) return ['Possible subject knowledge gap', 'Start with the underlying concept in your preferred language, then try a new example.'];
  if (terms && unassistedMiss) return ['Possible terminology gap', 'Review the terms you revealed, then try another item without hints.'];
  if (full && unassistedMiss) return ['Possible language comprehension gap', 'Practice interpreting academic instructions and sentence structure.'];
  return ['Insufficient evidence', 'Try another question about the same concept. Use support if you need it.'];
}
export function isDue(t, now = Date.now()) {
  const r = termRecord(t);
  return r.nextReview !== null && r.nextReview <= now;
}
function isHighSurrogate(ch) {
  return typeof ch === 'string' && /[\uD800-\uDBFF]/.test(ch);
}

function clampSurrogateEnd(text, end, minEnd = 1) {
  let safe = Math.min(text.length, Math.max(minEnd, end));
  if (safe < text.length && safe > 0 && isHighSurrogate(text[safe - 1])) {
    if (safe - 1 >= minEnd) safe--;
    else if (safe + 1 <= text.length) safe++;
  }
  return safe;
}

function findPreferredSplitEnd(text, maxFitEnd) {
  const minBoundary = Math.floor(maxFitEnd * 0.45);
  const newline = text.lastIndexOf('\n', maxFitEnd - 1);
  if (newline >= minBoundary) return clampSurrogateEnd(text, newline + 1, 1);

  for (let i = maxFitEnd - 1; i >= minBoundary; i--) {
    const ch = text[i];
    if ('。！？.!?；;'.includes(ch)) {
      let end = i + 1;
      while (end < maxFitEnd && '”’"\')）】」』 '.includes(text[end])) end++;
      return clampSurrogateEnd(text, end, 1);
    }
  }

  for (let i = maxFitEnd - 1; i >= minBoundary; i--) {
    if (text[i] === ' ' || text[i] === '\t') {
      return clampSurrogateEnd(text, i + 1, 1);
    }
  }

  return clampSurrogateEnd(text, maxFitEnd, 1);
}

export function chunkPages(pages, limitOrOptions = {}) {
  const opts = typeof limitOrOptions === 'number'
    ? { maxChars: limitOrOptions }
    : (limitOrOptions && typeof limitOrOptions === 'object' ? limitOrOptions : {});
  const maxChars = Math.max(1, Number(opts.maxChars) || DEFAULT_CHUNK_LIMITS.maxChars);
  const maxItems = Math.max(1, Number(opts.maxItems) || DEFAULT_CHUNK_LIMITS.maxItems);
  const maxSourceInputTokens = Math.max(64, Number(opts.maxSourceInputTokens) || DEFAULT_CHUNK_LIMITS.maxSourceInputTokens);
  const maxTranslationOutputTokens = Math.max(64, Number(opts.maxTranslationOutputTokens) || DEFAULT_CHUNK_LIMITS.maxTranslationOutputTokens);
  const perItemInputOverheadTokens = Number.isFinite(opts.perItemInputOverheadTokens)
    ? Math.max(0, opts.perItemInputOverheadTokens)
    : DEFAULT_CHUNK_LIMITS.perItemInputOverheadTokens;
  const perItemOutputOverheadTokens = Number.isFinite(opts.perItemOutputOverheadTokens)
    ? Math.max(0, opts.perItemOutputOverheadTokens)
    : DEFAULT_CHUNK_LIMITS.perItemOutputOverheadTokens;

  const singleInputBudget = Math.max(32, maxSourceInputTokens - perItemInputOverheadTokens);
  const singleOutputBudget = Math.max(32, maxTranslationOutputTokens - perItemOutputOverheadTokens);

  const chunks = [];
  let batch = [];
  let batchChars = 0;
  let batchInputTokens = 0;
  let batchOutputTokens = 0;

  for (const page of pages) {
    let remaining = typeof page?.text === 'string' ? page.text : '';
    while (remaining.length) {
      const cap = Math.min(remaining.length, maxChars);
      const minStep = clampSurrogateEnd(remaining, 1, 1);
      let end = clampSurrogateEnd(remaining, cap, minStep);
      const fullMetrics = estimateChunkMetrics(remaining.slice(0, end));

      if (
        fullMetrics.inputTokens > singleInputBudget ||
        fullMetrics.translationOutputTokens > singleOutputBudget
      ) {
        let lo = minStep;
        let hi = end;
        let best = minStep;
        while (lo <= hi) {
          const rawMid = Math.floor((lo + hi) / 2);
          const mid = clampSurrogateEnd(remaining, rawMid, minStep);
          const m = estimateChunkMetrics(remaining.slice(0, mid));
          if (m.inputTokens <= singleInputBudget && m.translationOutputTokens <= singleOutputBudget) {
            if (mid > best) best = mid;
            lo = rawMid + 1;
          } else {
            hi = rawMid - 1;
          }
        }
        end = best < remaining.length ? findPreferredSplitEnd(remaining, best) : best;
      } else if (end < remaining.length) {
        end = findPreferredSplitEnd(remaining, end);
      }

      const original = remaining.slice(0, end);
      remaining = remaining.slice(end);
      const pieceMetrics = estimateChunkMetrics(original);
      const itemInputTokens = pieceMetrics.inputTokens + perItemInputOverheadTokens;
      const itemOutputTokens = pieceMetrics.translationOutputTokens + perItemOutputOverheadTokens;

      if (
        batch.length > 0 &&
        (
          batch.length >= maxItems ||
          batchChars + original.length > maxChars ||
          batchInputTokens + itemInputTokens > maxSourceInputTokens ||
          batchOutputTokens + itemOutputTokens > maxTranslationOutputTokens
        )
      ) {
        chunks.push(batch);
        batch = [];
        batchChars = 0;
        batchInputTokens = 0;
        batchOutputTokens = 0;
      }

      batch.push({ ref: page.ref, original });
      batchChars += original.length;
      batchInputTokens += itemInputTokens;
      batchOutputTokens += itemOutputTokens;
    }
  }
  if (batch.length) chunks.push(batch);
  return chunks;
}
