import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { reqSchema } from '../../server/study-contract.js';
import { BENCHMARK_CASES, buildBenchmarkTasks } from './dataset.js';
import { ALLOWED_MODELS, buildRequest } from './groq-client.js';

export const DEFAULT_POLICY = Object.freeze({
  requestsPerMinute: 8,
  requestsPerDay: 80,
  tokensPerMinute: 8000,
  tokensPerDay: 160000,
  outputTokensPerMinute: 8000,
  reservedPromptTokens: 2100,
});
const QWEN_HISTORICAL_OUTPUT_CAP = 1000;
export const digest = text => createHash('sha256').update(text).digest('hex');
const digestObject = value => digest(JSON.stringify(value));
const sourceFiles = ['dataset.js', 'schemas.js', 'groq-client.js', 'evaluator.js', 'plan.js', 'storage.js', 'run.js', 'report.js', '../../server/study-contract.js', '../../package-lock.json'];
const fingerprint = () => Object.fromEntries(sourceFiles.map(file => [file, digest(fs.readFileSync(new URL(file, import.meta.url)))]));

export function normalizePolicy(provided) {
  if (!provided || typeof provided !== 'object' || Array.isArray(provided)) throw new Error('Supply a Free-plan limits profile.');
  const keys = Object.keys(DEFAULT_POLICY);
  if (Object.keys(provided).length !== keys.length || keys.some(k => !Number.isSafeInteger(provided[k]) || provided[k] < 1 || provided[k] > DEFAULT_POLICY[k])) {
    throw new Error('Free-plan limits must be positive integers and no larger than the example policy.');
  }
  if (provided.reservedPromptTokens !== DEFAULT_POLICY.reservedPromptTokens) throw new Error('The measured protocol requires a 2100-token prompt reserve.');
  return Object.fromEntries(keys.map(k => [k, provided[k]]));
}

export function buildPlan({ cohort = 'full', models, maxCases = BENCHMARK_CASES.length, repeats = true, orderSeed = 0, policy = DEFAULT_POLICY } = {}) {
  if (!['full', 'feedback'].includes(cohort)) throw new Error('Cohort must be full or feedback.');
  models ??= cohort === 'full' ? ALLOWED_MODELS.slice(0, 2) : [...ALLOWED_MODELS];
  if (!models.length || new Set(models).size !== models.length || models.some(m => !ALLOWED_MODELS.includes(m))) throw new Error('Select unique allowlisted model IDs.');
  if (!Number.isSafeInteger(maxCases) || maxCases < 1 || maxCases > BENCHMARK_CASES.length || !Number.isSafeInteger(orderSeed) || orderSeed < 0 || typeof repeats !== 'boolean') {
    throw new Error('Invalid fixture count, repeat setting, or order seed.');
  }
  policy = normalizePolicy(policy);
  const cases = BENCHMARK_CASES.slice(0, maxCases);
  const tasks = buildBenchmarkTasks(cases, repeats).filter(t => cohort === 'full' || t.operation === 'feedback');
  for (const task of tasks) {
    if (!reqSchema.safeParse(task.input).success || 'accessCode' in task.input) throw new Error(`Unsafe or invalid synthetic fixture: ${task.taskId}`);
  }
  const requests = tasks.flatMap((task, i) => models.map((_, j) => {
    const model = models[(j + i + (orderSeed % models.length)) % models.length];
    const body = buildRequest(task, model);
    const wireBody = JSON.stringify(body);
    const reserve = { requests: 1, tokens: policy.reservedPromptTokens + task.maxCompletionTokens, output: task.maxCompletionTokens };
    const outputLimit = model === ALLOWED_MODELS[2]
      ? Math.min(policy.outputTokensPerMinute, QWEN_HISTORICAL_OUTPUT_CAP)
      : policy.outputTokensPerMinute;
    const blockers = [];
    if (reserve.output > outputLimit) blockers.push('output_cap');
    if (reserve.tokens > Math.min(policy.tokensPerMinute, policy.tokensPerDay)) blockers.push('token_reserve');
    return { id: `${task.taskId}/${model}`, taskId: task.taskId, model, body, bodyHash: digest(wireBody), reserve, outputLimit, blockers };
  }));
  const manifest = {
    version: 1,
    cohort,
    runtime: process.version,
    platform: process.platform,
    sourceHashes: fingerprint(),
    models,
    caseIds: cases.map(c => c.id),
    options: { maxCases, repeats, orderSeed },
    policy,
    provider: { origin: 'https://api.groq.com', tier: 'on_demand', inferencePath: '/openai/v1/chat/completions', timeoutMs: 110000 },
    tasks,
    requests,
    comparable: requests.every(r => !r.blockers.length),
  };
  return { ...manifest, manifestHash: digestObject(manifest) };
}

export function assertManifest(manifest) {
  const { manifestHash, ...content } = manifest;
  if (manifestHash !== digestObject(content)) throw new Error('Manifest checksum mismatch.');
}

export function checkResume(manifest) {
  assertManifest(manifest);
  const next = buildPlan({ cohort: manifest.cohort, models: manifest.models, policy: manifest.policy, ...manifest.options });
  if (next.manifestHash !== manifest.manifestHash) throw new Error('Runtime, protocol or benchmark files changed. Restore the original protocol or use a new run ID.');
}

export function describePlan(manifest) {
  const { models, requests, cohort, manifestHash, caseIds, comparable, policy, options } = manifest;
  return { cohort, models, caseIds, options, manifestHash, comparable, policy, totalRequests: requests.length,
    jobs: requests.map(r => ({ model: r.model, taskId: r.taskId, cap: r.body.max_completion_tokens, reasoningEffort: r.body.reasoning_effort, blockers: r.blockers })),
    totalReserved: requests.reduce((acc, r) => ({ tokens: acc.tokens + r.reserve.tokens, output: acc.output + r.reserve.output }), { tokens: 0, output: 0 }),
  };
}
