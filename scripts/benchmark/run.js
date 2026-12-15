import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { callGroqTask, verifyGroqModels } from './groq-client.js';
import { evaluateTask } from './evaluator.js';
import { buildPlan, checkResume, describePlan, digest } from './plan.js';
import { acquireLock, admit, createRun, readJson, readRun, runDirectory } from './storage.js';
import { renderReport, replayLegacy } from './report.js';

export const RUNS = fileURLToPath(new URL('runs/', import.meta.url));
const DAY = 86_400_000;
const MINUTE = 60_000;
const waitLimit = 61_000;
const catalogJob = { reserve: { requests: 1, tokens: 0, output: 0 } };
const failClosed = new Set(['auth_or_access', 'quota_or_billing', 'model_or_endpoint', 'model_mismatch', 'tier_unconfirmed', 'unsafe_response', 'unexpected_http', 'malformed_response', 'request_rejected', 'request_too_large']);
const replayableKinds = new Set(['app_valid', 'local_json', 'local_schema', 'local_validation']);

export function replayCaptured(manifest, state) {
  const byTask = new Map(manifest.tasks.map(task => [task.taskId, task]));
  return state.entries.map(({ id, taskId, result, outputHash }) => {
    if (!replayableKinds.has(result.kind)) return { id, original: result.kind, replayed: null };
    if (typeof result.text === 'string' ? digest(result.text) !== outputHash : outputHash !== undefined) {
      throw new Error('Captured response checksum mismatch.');
    }
    const replayed = evaluateTask(byTask.get(taskId), { kind: 'completed', text: result.text });
    return { id, original: result.kind, replayed: replayed.kind, code: replayed.code, path: replayed.path };
  });
}

function stopAfter(result, job, at) {
  if (failClosed.has(result.kind)) return { kind: result.kind, at, permanent: true };
  if (result.kind === 'rate_output' && job && result.outputLimit !== null && result.outputLimit < job.reserve.output) {
    return { kind: 'output_cap_below_request', at, permanent: true };
  }
  if (result.kind.startsWith('rate_') || result.kind === 'daily_quota') {
    const retryAfter = result.rate?.retryAfterMs;
    const dailyOrUnspecified = result.kind === 'daily_quota' || (result.kind === 'rate_unknown' && retryAfter == null);
    const delay = Math.max(retryAfter ?? 0, dailyOrUnspecified ? DAY : MINUTE);
    return { kind: result.kind, at, until: at + delay + 1000 };
  }
  if (['timeout', 'transport', 'provider_5xx'].includes(result.kind)) return { kind: result.kind, at, until: at + MINUTE };
  if (job && result.usage && (result.usage.promptTokens > job.reserve.tokens - job.reserve.output ||
        result.usage.completionTokens > job.reserve.output || result.usage.totalTokens > job.reserve.tokens)) {
    return { kind: 'reservation_exceeded', at, permanent: true };
  }
  return null;
}

export async function runLive({ root = RUNS, id, plan, resume = false, ackFreePlan, apiKey, batch = 5, fetchImpl, now = Date.now, wait = sleep }) {
  if (!ackFreePlan || typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('Live runs require --ack-free-plan and an explicit GROQ_API_KEY from a verified Free project.');
  if (!Number.isSafeInteger(batch) || batch < 1 || batch > 51) throw new Error('Batch must be 1–51 generation requests.');
  runDirectory(root, id);
  if (!resume && !plan?.comparable) throw new Error('Infeasible cohort. Run a common workload with matching per-task budgets.');
  const release = acquireLock(root, now);
  try {
    const { manifest, state, save } = resume ? readRun(root, id) : createRun(root, id, plan, now);
    checkResume(manifest);
    if (state.finishedAt !== null || state.halt?.permanent || state.halt?.until > now()) return state;
    state.halt = null;
    for (const entry of state.entries) {
      // The previous process may have sent this request before dying. Never resend it automatically.
      if (entry.result.kind === 'in_flight') entry.result = { kind: 'interrupted_unknown' };
    }
    save();
    async function reserve(job, reportedUntil = 0) {
      for (;;) {
        const at = now();
        const result = reportedUntil > at ? { admitted: false, nextAt: reportedUntil } : admit(root, manifest.policy, job, at);
        if (result.admitted) return true;
        const delay = result.nextAt - at;
        if (delay <= waitLimit) await wait(delay + 50);
        else {
          state.halt = { kind: 'quota_wait', at, until: result.nextAt };
          save();
          return false;
        }
      }
    }
    if (state.verification?.kind !== 'verified') {
      if (!await reserve(catalogJob)) return state;
      state.verification = { ...await verifyGroqModels({ apiKey, models: manifest.models, fetchImpl, now }), at: now() };
      state.halt = stopAfter(state.verification, null, now());
      const unavailableBudget = state.verification.models?.some(model => manifest.requests.some(r => r.model === model.id &&
        ((model.maxCompletionTokens !== null && r.reserve.output > model.maxCompletionTokens) ||
         (model.contextWindow !== null && r.reserve.tokens > model.contextWindow))));
      if (unavailableBudget) state.halt = { kind: 'catalog_cap_below_request', at: now(), permanent: true };
      save();
      if (state.verification.kind !== 'verified' || state.halt) return state;
    }
    const completed = new Set(state.entries.map(e => e.id));
    const tasks = new Map(manifest.tasks.map(task => [task.taskId, task]));
    let launched = 0;
    for (const job of manifest.requests) {
      if (completed.has(job.id)) continue;
      if (launched >= batch) break;
      const previous = state.entries.findLast(entry => entry.model === job.model && entry.result.rate);
      let reportedUntil = 0;
      if (previous) {
        const { rate } = previous.result;
        const at = previous.finishedAt;
        const inputReserve = job.reserve.tokens - job.reserve.output;
        if (rate.remainingRequests === 0 || rate.retryAfterMs > 0) reportedUntil = at + Math.max(rate.retryAfterMs ?? 0, rate.remainingRequests === 0 ? rate.resetRequestsMs || DAY : 0) + 1000;
        // The provider's generic token headers may track input rather than total tokens.
        // Treat them as an extra signal, not a substitute for conservative local reservations.
        if (rate.remainingTokens !== null && rate.remainingTokens < inputReserve) reportedUntil = Math.max(reportedUntil, at + (rate.resetTokensMs || MINUTE) + 1000);
      }
      if (!await reserve(job, reportedUntil)) return state;
      const serializedRequest = JSON.stringify(job.body);
      if (digest(serializedRequest) !== job.bodyHash) throw new Error('Request body checksum mismatch.');
      const entry = { id: job.id, model: job.model, taskId: job.taskId, bodyHash: job.bodyHash, startedAt: now(), result: { kind: 'in_flight' } };
      state.entries.push(entry);
      save();
      const call = await callGroqTask({ apiKey, serializedRequest, model: job.model, timeoutMs: manifest.provider.timeoutMs, fetchImpl, now });
      entry.result = evaluateTask(tasks.get(job.taskId), call);
      entry.finishedAt = now();
      if (typeof entry.result.text === 'string') entry.outputHash = digest(entry.result.text);
      state.halt = stopAfter(call, job, now());
      launched++;
      save();
      if (state.halt) break;
    }
    if (!state.halt && state.entries.length === manifest.requests.length) {
      state.finishedAt = now();
      save();
    }
    return state;
  } finally { release(); }
}

function options(args, allowed) {
  const result = {};
  for (const option of args) {
    const match = /^--([\w-]+)(?:=(.*))?$/.exec(option);
    if (!match || !Object.hasOwn(allowed, match[1]) || Object.hasOwn(result, match[1])) throw new Error('Invalid or duplicate option. See README.md.');
    const [, name, value] = match;
    if ((allowed[name] === 'flag') !== (value === undefined) || value === '') throw new Error(`Invalid option value: ${name}`);
    result[name] = allowed[name] === 'flag' ? true : allowed[name] === 'number' ? (/^\d+$/.test(value) ? Number(value) : NaN) : value;
  }
  return result;
}

const planFlags = { cohort: 'value', models: 'value', cases: 'number', 'skip-repeats': 'flag', seed: 'number', policy: 'value' };
const liveFlags = { 'ack-free-plan': 'flag', batch: 'number' };
function planFrom(opts) {
  return buildPlan({ cohort: opts.cohort, models: opts.models?.split(','), maxCases: opts.cases, repeats: !opts['skip-repeats'],
    orderSeed: opts.seed, policy: opts.policy ? readJson(path.resolve(opts.policy)) : undefined });
}

async function main(argv) {
  const [command = 'plan', ...args] = argv;
  if (command === 'plan' || command === '--dry-run') {
    console.log(JSON.stringify(describePlan(planFrom(options(args, planFlags))), null, 2));
    return;
  }
  if (command === 'replay-legacy') {
    options(args, {});
    console.log(JSON.stringify(replayLegacy(readJson(fileURLToPath(new URL('benchmark-results.json', import.meta.url)))), null, 2));
    return;
  }
  const [id, ...flags] = args;
  if (command === 'report' || command === 'replay') {
    options(flags, {});
    const { manifest, state } = readRun(RUNS, id);
    if (command === 'report') console.log(renderReport(manifest, state));
    else console.log(JSON.stringify({ manifestHash: manifest.manifestHash, validation: 'current shared production contract', entries: replayCaptured(manifest, state) }, null, 2));
    return;
  }
  if (command !== 'start' && command !== 'resume') throw new Error('Expected plan, start, resume, report, replay, or replay-legacy.');
  const resume = command === 'resume';
  const opts = options(flags, resume ? liveFlags : { ...planFlags, ...liveFlags });
  if (!opts['ack-free-plan'] || (!resume && !opts.policy)) throw new Error('Live commands require --ack-free-plan, and start requires an explicit --policy=JSON file.');
  const state = await runLive({ id, plan: resume ? undefined : planFrom(opts), resume, ackFreePlan: opts['ack-free-plan'],
    apiKey: process.env.GROQ_API_KEY?.trim(), batch: opts.batch });
  console.log(JSON.stringify({ run: id, attempted: state.entries.length, finished: state.finishedAt !== null, halt: state.halt }, null, 2));
  if (state.halt) process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`Benchmark: ${error.message}`);
    process.exitCode = 1;
  });
}
