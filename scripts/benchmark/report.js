import { RUBRIC_WEIGHTS } from './evaluator.js';

const cell = text => String(text ?? '—').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
const table = (columns, rows) => [columns, columns.map(() => '---'), ...rows].map(row => `| ${row.map(cell).join(' | ')} |`).join('\n');
const counter = list => list.reduce((counts, key) => { counts[key] = (counts[key] ?? 0) + 1; return counts; }, Object.create(null));
const pct = (n, d) => d ? `${n}/${d} (${(n * 100 / d).toFixed(1)}%)` : '—';
const average = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const metric = value => value == null ? '—' : value.toFixed(1);
const iso = value => Number.isFinite(value) ? new Date(value).toISOString() : '—';
const id = (model, task) => `${task.taskId}/${model}`;

export function summarize(manifest, state, review = new Map()) {
  const seen = new Map(state.entries.map(entry => [entry.id, entry]));
  const primaries = manifest.tasks.filter(task => !task.repeatOf);
  const taskIds = new Set(primaries.map(task => task.taskId));
  const repeats = manifest.tasks.filter(task => task.repeatOf);
  const matchedReviewed = primaries.filter(task => manifest.models.every(m => review.has(id(m, task))));
  const results = Object.fromEntries(manifest.models.map(model => {
    const rows = state.entries.filter(entry => entry.model === model && entry.result.kind !== 'in_flight');
    const primary = rows.filter(entry => taskIds.has(entry.taskId));
    const attempted = primary.filter(entry => entry.result.kind !== 'interrupted_unknown');
    const valid = primary.filter(entry => entry.result.appValid);
    const fulfilled = valid.filter(r => Object.values(r.result.fulfillment ?? {}).every(v => v === true));
    const feedback = valid.filter(entry => entry.result.fulfillment?.expectedVerdict !== undefined);
    const reviewed = valid.filter(entry => review.has(entry.id));
    const latencies = valid.map(e => e.result.latencyMs).filter(Number.isFinite).sort((a, b) => a - b);
    const withUsage = rows.filter(e => Number.isFinite(e.result.usage?.totalTokens));
    const sum = field => {
      const values = rows.map(e => e.result.usage?.[field]).filter(Number.isFinite);
      return values.length ? values.reduce((a, b) => a + b, 0) : null;
    };
    const pairs = repeats.map(task => [seen.get(id(model, { taskId: task.repeatOf }))?.result, seen.get(id(model, task))?.result]);
    const repeatStats = {};
    for (const op of new Set(repeats.map(r => r.operation))) {
      const eligible = pairs.filter((_, i) => repeats[i].operation === op);
      const comparable = eligible.filter(pair => pair.every(result => result?.appValid));
      repeatStats[op] = {
        planned: eligible.length,
        observed: eligible.filter(pair => pair.every(result => result && !['in_flight', 'interrupted_unknown'].includes(result.kind))).length,
        valid: comparable.length,
        agreement: comparable.filter(([a, b]) => a.signature !== null && a.signature === b.signature).length,
      };
    }
    return [model, {
      planned: primaries.length, attempted: attempted.length, uncertain: primary.length - attempted.length, appValid: valid.length,
      fulfilled: fulfilled.length, http200: attempted.filter(e => e.result.httpStatus === 200).length,
      feedbackCorrect: feedback.filter(e => e.result.fulfillment.expectedVerdict).length,
      feedbackValid: feedback.length, statuses: counter(attempted.map(e => e.result.kind)),
      reviewed: reviewed.length,
      quality: average(reviewed.map(e => review.get(e.id).weightedTotal)),
      pairedQuality: average(matchedReviewed.map(task => review.get(id(model, task)).weightedTotal)),
      meanLatency: average(latencies), p95Latency: latencies.length ? latencies[Math.ceil(latencies.length * 0.95) - 1] : null,
      usageCount: withUsage.length, observedCount: rows.filter(e => e.result.kind !== 'interrupted_unknown').length,
      inputTokens: sum('promptTokens'), completionTokens: sum('completionTokens'), reasoningTokens: sum('reasoningTokens'),
      repeatStats,
    }];
  }));
  const matchedObserved = primaries.filter(task => manifest.models.every(model => {
    const kind = seen.get(id(model, task))?.result.kind;
    return kind && !['in_flight', 'interrupted_unknown'].includes(kind);
  }));
  const pairedReliability = Object.fromEntries(manifest.models.map(model => [model, matchedObserved.filter(task => seen.get(id(model, task)).result.appValid).length]));
  return { seen, results, matchedReviewed: matchedReviewed.length, matchedObserved: matchedObserved.length, pairedReliability };
}

export function renderReport(manifest, state, review, method) {
  const { seen, results, matchedReviewed, matchedObserved, pairedReliability } = summarize(manifest, state, review);
  const rows = Object.entries(results);
  const halt = state.halt ? `${state.halt.kind}${state.halt.until ? ` until ${iso(state.halt.until)}` : ''}` : 'none';
  const counts = [...new Set(rows.flatMap(([, row]) => Object.keys(row.statuses)))].sort();
  return [
    '# AcadeLingo benchmark', '',
    `- Cohort: **${manifest.cohort}**. Manifest: \`${manifest.manifestHash}\`.`,
    `- Started: ${iso(state.startedAt)}. Finished: ${iso(state.finishedAt)}. Halt: ${halt}.`,
    '- Every scheduled model receives the same fixture, schema, temperature, and total completion-token cap per task. Reasoning controls and tokenization are model-specific; usable answer capacity and latency may differ.',
    '- App-valid means the shared production output contract passed, not that the prompt was fully followed. Fulfillment checks requested shape, literal avoid-list novelty or expected verdict as applicable, not fluency or academic accuracy.',
    '- No unavailable, interrupted, or invalid result is scored as zero for content quality. These results are not a production-readiness verdict.', '',
    '## Primary coverage and reliability', '',
    table(['Model', 'Known attempts / planned', 'Interrupted unknown', 'HTTP 200 / known', 'App-valid / planned', 'Fulfilled / planned', 'Expected feedback verdict / app-valid feedback'], rows.map(([m, s]) => [m, pct(s.attempted, s.planned), s.uncertain, pct(s.http200, s.attempted), pct(s.appValid, s.planned), pct(s.fulfilled, s.planned), pct(s.feedbackCorrect, s.feedbackValid)])), '',
    `Matched primary tasks with an observed result for every model: ${matchedObserved}/${rows[0]?.[1].planned ?? 0}.`, '',
    table(['Model', 'App-valid on shared observed tasks', 'Mean / p95 app-valid latency (ms)', 'Input / completion / reasoning tokens (including repeats; reported only)'], rows.map(([m, s]) => [m, pct(pairedReliability[m], matchedObserved), `${metric(s.meanLatency)} / ${metric(s.p95Latency)}`, `${s.inputTokens ?? '—'} / ${s.completionTokens ?? '—'} / ${s.reasoningTokens ?? '—'} (${s.usageCount}/${s.observedCount} with total usage)`])), '',
    '## Primary outcome counts', '',
    table(['Outcome', ...manifest.models], counts.map(status => [status, ...manifest.models.map(model => results[model].statuses[status] ?? 0)])), '',
    '## Repeats (excluded from primary rates)', '',
    table(['Model', 'Operation', 'Both observed / planned', 'Both app-valid / planned', 'Signature agreement / both app-valid'], rows.flatMap(([m, s]) => Object.entries(s.repeatStats).map(([op, ss]) => [m, op, pct(ss.observed, ss.planned), pct(ss.valid, ss.planned), pct(ss.agreement, ss.valid)]))), '',
    'Feedback compares verdict and diagnostic compares the multiset of evidence type × difficulty; neither establishes exact-text reproducibility or content accuracy.', '',
    '## Review on app-valid primary responses only', '',
    ...(method ? [`Reviewer method: ${cell(method)}`, ''] : []),
    table(['Model', 'Reviewed / app-valid', 'Descriptive weighted score', `Weighted score on the same ${matchedReviewed} reviewed tasks`], rows.map(([m, s]) => [m, pct(s.reviewed, s.appValid), metric(s.quality), metric(s.pairedQuality)])), '',
    '## Per-task outcomes', '',
    table(['Task', 'Total completion cap', ...manifest.models], manifest.tasks.map(task => [task.taskId, task.maxCompletionTokens, ...manifest.models.map(model => {
      const r = seen.get(id(model, task))?.result;
      if (!r) return state.halt ? 'not_run_halted' : 'not_run';
      return [r.kind, r.code, Array.isArray(r.path) ? r.path.join('.') : r.path].filter(Boolean).join(' · ');
    })])), '',
    ...(review?.size ? ['## Review notes', '', ...[...review].map(([key, row]) => `- ${cell(key)}: ${cell(row.notes)}`), ''] : []),
  ].join('\n');
}

export function validateReview(manifest, state, review) {
  if (review.manifestHash !== manifest.manifestHash || typeof review.method !== 'string' || !review.method.trim() || !Array.isArray(review.rows)) throw new Error('Review must match the run manifest and declare a review method.');
  const entries = new Map(state.entries.map(entry => [entry.id, entry]));
  const primaries = new Set(manifest.tasks.filter(task => !task.repeatOf).map(task => task.taskId));
  const checked = new Map();
  for (const { id: key, outputHash, notes, scores } of review.rows) {
    const entry = entries.get(key);
    if (checked.has(key) || !entry?.result.appValid || !primaries.has(entry.taskId) || outputHash !== entry.outputHash ||
      typeof notes !== 'string' || !notes.trim() || !scores || Object.keys(scores).length !== Object.keys(RUBRIC_WEIGHTS).length ||
      Object.keys(RUBRIC_WEIGHTS).some(d => !Number.isFinite(scores[d]) || scores[d] < 0 || scores[d] > 100)) {
      throw new Error('Review row must identify a unique app-valid primary output by ID and hash, with five scores and a rationale.');
    }
    const weightedTotal = Object.entries(RUBRIC_WEIGHTS).reduce((sum, [k, w]) => sum + scores[k] * w, 0);
    checked.set(key, { notes, scores, weightedTotal });
  }
  return checked;
}

export function replayLegacy(legacy) {
  const classify = row => {
    const { callResult: c, validation } = row;
    if (c.httpStatus === 400 && c.error?.code === 'json_validate_failed') return 'provider_json_validation';
    if (c.httpStatus === 429) return 'rate_subtype_unknown';
    if (!c.httpStatus) return 'transport_unknown';
    if (c.httpStatus !== 200) return `HTTP_${c.httpStatus}`;
    if (c.finishReason === 'length') return 'truncated';
    if (c.finishReason !== 'stop') return 'incomplete_finish';
    if (!c.parsedJson) return 'local_json';
    if (!validation.checks.zodSchemaValid) return 'local_schema';
    return validation.passedAllCore ? 'app_valid' : 'local_validation';
  };
  return {
    method: 'Offline projection of retained historical fields; missing raw provider responses were not reconstructed.',
    startedAt: legacy.startedAt, finishedAt: legacy.finishedAt,
    pilot: legacy.smoke ?? null,
    byModel: Object.fromEntries(legacy.models.map(model => {
      const entries = legacy.entries.filter(row => row.model === model);
      return [model, {
        planned: legacy.plannedTasks.length,
        attempted: entries.length,
        skipped: legacy.skips.filter(row => row.model === model).length,
        outcomes: counter(entries.map(classify)),
        primaryOutcomes: counter(entries.filter(row => !row.repeatOf).map(classify)),
      }];
    })),
  };
}
