import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createStudyHandler } from '../../server/study.js';
import { ALLOWED_MODELS, buildRequest, callGroqTask, classifyHttp, parseDurationMs, parseRetryAfterMs } from './groq-client.js';
import { buildBenchmarkTasks } from './dataset.js';
import { evaluateTask } from './evaluator.js';
import { buildPlan, DEFAULT_POLICY, digest } from './plan.js';
import { renderReport, replayLegacy, summarize, validateReview } from './report.js';
import { replayCaptured, runLive } from './run.js';
import { acquireLock, admit, readJson, readRun } from './storage.js';

const suite = buildBenchmarkTasks();
const feedback = suite.find(t => t.operation === 'feedback');
const validText = JSON.stringify({ assessment: 'incorrect', explanation: 'Subtract the variable cost from the selling price before dividing.' });
const chosen = ALLOWED_MODELS[0];
const mockKey = 'offline-fake-key-do-not-log';
const body = (model, content, finish_reason = 'stop') => ({ model, service_tier: 'on_demand', choices: [{ finish_reason, message: { content } }] });

function temp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acade-benchmark-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function fixture({ generation = model => Response.json(body(model, validText)) } = {}) {
  let at = 1_800_000_000_000;
  const sent = [];
  return {
    sent,
    now: () => at,
    wait: async ms => { at += ms; },
    advance: ms => { at += ms; },
    async fetchImpl(url, options) {
      assert.match(url, /^https:\/\/api\.groq\.com\/openai\/v1\/(models|chat\/completions)$/);
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.authorization, `Bearer ${mockKey}`);
      if (url.endsWith('/models')) {
        sent.push('catalog');
        return Response.json({ data: ALLOWED_MODELS.map(id => ({ id, active: true, max_completion_tokens: 16000, context_window: 32000 })) });
      }
      const req = JSON.parse(options.body);
      sent.push(req.model);
      assert.equal(req.service_tier, 'on_demand');
      return generation(req.model, sent.length);
    },
  };
}

const offlineResponse = candidate => Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: candidate }] }] });
const request = input => new Request('http://localhost/api/study', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });

test('every fixture matches the production handler prompt, user input and JSON schema via injected transports', async () => {
  for (const task of suite) {
    let captured;
    const res = await createStudyHandler({ AI_API_KEY: mockKey }, async (_url, init) => {
      captured = JSON.parse(init.body);
      return offlineResponse('{}');
    })(request(task.input));
    assert.equal(res.status, 502);
    const req = buildRequest(task, chosen);
    assert.equal(req.messages[0].content, captured.instructions, task.taskId);
    assert.equal(req.messages[1].content, captured.input, task.taskId);
    const { type, ...shape } = captured.text.format;
    assert.deepEqual(req.response_format, { type, json_schema: shape });
    if (task.repeatOf) assert.deepEqual(req, buildRequest(suite.find(original => original.taskId === task.repeatOf), chosen));
  }
});

test('production validation parity and distinct local outcomes', async () => {
  for (const [candidate, expected] of [[validText, 'app_valid'], ['{', 'local_json'], ['{}', 'local_schema'], ['{"assessment":"correct","explanation":""}', 'local_validation']]) {
    const app = await createStudyHandler({ AI_API_KEY: mockKey }, async () => offlineResponse(candidate))(request(feedback.input));
    const result = evaluateTask(feedback, { kind: 'completed', text: candidate });
    assert.equal(result.kind, expected);
    assert.equal(result.appValid, app.ok);
  }
  const wrongVerdict = evaluateTask(feedback, { kind: 'completed', text: validText.replace('incorrect', 'correct') });
  assert.equal(wrongVerdict.appValid, true);
  assert.equal(wrongVerdict.fulfillment.expectedVerdict, false);
});

test('common cohorts: exact per-task request budgets, explicit reasoning asymmetry and stable manifest', () => {
  const full = buildPlan();
  assert.equal(full.requests.length, 34);
  assert.equal(full.manifestHash, buildPlan().manifestHash);
  assert.notEqual(full.manifestHash, buildPlan({ orderSeed: 1 }).manifestHash);
  const all = buildPlan({ models: [...ALLOWED_MODELS] });
  assert.equal(all.comparable, false);
  assert.equal(all.requests.filter(r => r.model === ALLOWED_MODELS[2] && r.blockers.includes('output_cap')).length, 13);
  const small = buildPlan({ cohort: 'feedback' });
  assert.equal(small.comparable, true);
  assert.equal(small.requests.length, 12);
  assert.ok(small.requests.every(r => r.body.max_completion_tokens === 1000));
  assert.ok(small.requests.some(r => r.body.reasoning_effort === 'none'));
  for (const r of small.requests) assert.equal(r.bodyHash, digest(JSON.stringify(r.body)));
  assert.throws(() => buildPlan({ policy: { ...DEFAULT_POLICY, requestsPerMinute: 99 } }), /Free-plan limits/);
});

test('transport signals, provider-validation category, and private error fields', async () => {
  const send = async response => callGroqTask({ apiKey: mockKey, model: chosen, serializedRequest: '{}', fetchImpl: async () => response });
  const rejected = await send(Response.json({ error: { code: 'json_validate_failed', failed_generation: 'org_alias_private', message: mockKey } }, { status: 400 }));
  assert.equal(rejected.kind, 'provider_json_validation');
  assert.doesNotMatch(JSON.stringify(rejected), /org_alias_private|offline-fake-key/);
  assert.equal((await send(Response.json(body(chosen, '{', 'length')))).kind, 'truncated');
  assert.equal((await send(Response.json(body(chosen, validText, 'content_filter')))).kind, 'refused_or_filtered');
  assert.equal((await send(Response.json(body(ALLOWED_MODELS[1], validText)))).kind, 'model_mismatch');
  assert.equal((await send(Response.json({ ...body(chosen, validText), service_tier: 'priority' }))).kind, 'tier_unconfirmed');
  assert.equal((await send(Response.json(body(chosen, mockKey)))).kind, 'unsafe_response');
  assert.equal((await send(Response.json({ choices: [] }))).kind, 'malformed_response');
  assert.equal((await send(Response.json({}, { status: 503 }))).kind, 'provider_5xx');
  const timeout = await callGroqTask({ apiKey: mockKey, model: chosen, serializedRequest: '{}', fetchImpl: async () => { throw new DOMException(mockKey, 'TimeoutError'); } });
  assert.equal(timeout.kind, 'timeout');
  assert.doesNotMatch(JSON.stringify(timeout), /offline-fake-key/);
  assert.deepEqual(classifyHttp(429, { message: 'blocked on output tokens per minute (OTPM): Limit 1000, Requested 3600' }), { kind: 'rate_output', outputLimit: 1000 });
  assert.equal(classifyHttp(429, { message: 'tokens per day' }).kind, 'daily_quota');
  assert.equal(classifyHttp(429, { code: 'insufficient_quota' }).kind, 'quota_or_billing');
  assert.equal(classifyHttp(413, { code: 'rate_limit_exceeded', type: 'tokens', message: 'tokens per day' }).kind, 'daily_quota');
  assert.deepEqual(classifyHttp(413, { code: 'rate_limit_exceeded', message: 'blocked on output tokens per minute (OTPM): Limit 1000, Requested 3600' }), { kind: 'rate_output', outputLimit: 1000 });
  assert.equal(classifyHttp(413, { code: 'rate_limit_reached', type: 'rate_limit_error', message: 'requests per minute' }).kind, 'rate_requests');
  assert.equal(classifyHttp(413, { code: 'rate_limit_exceeded', type: 'tokens', message: 'TPM limit reached' }).kind, 'rate_tokens');
  assert.equal(classifyHttp(413, { code: 'context_length_exceeded', type: 'invalid_request_error' }).kind, 'request_too_large');
  assert.equal(classifyHttp(413, { code: 'request_too_large', type: 'invalid_request_error' }).kind, 'request_too_large');
  assert.equal(parseDurationMs('1m2.5s'), 62500);
  assert.equal(parseDurationMs('nonsense3m'), null);
  assert.equal(parseRetryAfterMs('2'), 2000);
  assert.equal(parseRetryAfterMs('Mon, 01 Jan 2024 00:00:02 GMT', Date.parse('2024-01-01T00:00:00Z')), 2000);
});

test('cross-run reservations, no refund, and per-model output cap', t => {
  const root = temp(t);
  const { now } = fixture();
  const qwen = ALLOWED_MODELS[2];
  const job = { model: qwen, reserve: { requests: 1, tokens: 3100, output: 1000 }, outputLimit: 1000 };
  const reserve = (at, policy = DEFAULT_POLICY, r = job) => admit(root, policy, r, at);
  assert.deepEqual(reserve(now()), { admitted: true });
  assert.deepEqual(reserve(now()), { admitted: false, nextAt: now() + 60_000 });
  assert.throws(() => reserve(now() - 1), /wall clock/);
  assert.deepEqual(reserve(now() + 60_000), { admitted: true });
  assert.deepEqual(reserve(now() + 120_000, { ...DEFAULT_POLICY, requestsPerDay: 2 }), { admitted: false, nextAt: now() + 86_400_000 });
  const release = acquireLock(root, now);
  assert.throws(() => acquireLock(root, now), /active/);
  release();
});

test('checkpointed batches, crash uncertainty, and completed runs never resend', async t => {
  const root = temp(t);
  const mock = fixture();
  const plan = buildPlan({ cohort: 'feedback', maxCases: 1, models: ALLOWED_MODELS.slice(0, 2) });
  const config = { root, id: 'checkpoint', plan, ackFreePlan: true, apiKey: mockKey, ...mock, batch: 1 };
  await assert.rejects(runLive({ ...config, ackFreePlan: false }), /ack-free-plan/);
  assert.deepEqual(mock.sent, []);
  const round1 = await runLive(config);
  assert.equal(round1.entries.length, 1);
  await assert.rejects(runLive(config), /already exists/);
  const run = readRun(root, config.id);
  // Model an abrupt process death with an admitted/checkpointed row and no envelope.
  run.state.entries[0].result = { kind: 'in_flight' };
  run.save();
  const round2 = await runLive({ ...config, resume: true });
  assert.ok(round2.finishedAt);
  assert.equal(round2.entries[0].result.kind, 'interrupted_unknown');
  assert.equal(round2.entries[1].result.kind, 'app_valid');
  assert.deepEqual(mock.sent, ['catalog', ...ALLOWED_MODELS.slice(0, 2)]);
  await runLive({ ...config, resume: true });
  assert.equal(mock.sent.length, 3);
  assert.match(renderReport(plan, round2), /interrupted_unknown/);
  assert.equal(summarize(plan, round2).matchedObserved, 0);
  const entry = round2.entries[1];
  assert.deepEqual(replayCaptured(plan, round2).map(r => r.replayed), [null, 'app_valid']);
  assert.throws(() => replayCaptured(plan, { entries: [{ ...entry, outputHash: 'wrong' }] }), /checksum/);
  const review = { manifestHash: plan.manifestHash, method: 'offline', rows: [{ id: entry.id, outputHash: entry.outputHash, notes: 'Checked', scores: { sourceFidelity: 80, academicAccuracy: 90, targetLanguageQuality: 100, questionQuality: 80, teachingUsefulness: 90 } }] };
  assert.equal(validateReview(plan, round2, review).size, 1);
  assert.throws(() => validateReview(plan, round2, { ...review, rows: [{ ...review.rows[0], outputHash: 'incorrect' }] }), /hash/);
});

test('429 halts all models, respects Retry-After, never retries the failed row', async t => {
  const root = temp(t);
  const mock = fixture({ generation: (m, n) => n === 2 ? Response.json({ error: { message: 'requests per minute' } }, { status: 429, headers: { 'retry-after': '90' } }) : Response.json(body(m, validText)) });
  const config = { root, id: 'rate', plan: buildPlan({ cohort: 'feedback', maxCases: 1, models: ALLOWED_MODELS.slice(0, 2) }), ackFreePlan: true, apiKey: mockKey, ...mock };
  const first = await runLive(config);
  assert.equal(first.halt.kind, 'rate_requests');
  assert.equal(first.halt.until, mock.now() + 91_000);
  await runLive({ ...config, resume: true });
  assert.equal(mock.sent.length, 2);
  mock.advance(91_000);
  const resumed = await runLive({ ...config, resume: true });
  assert.equal(resumed.entries.length, 2);
  assert.equal(resumed.entries[0].result.kind, 'rate_requests');
  assert.deepEqual(mock.sent, ['catalog', ...ALLOWED_MODELS.slice(0, 2)]);
});

test('blocked cohorts do not probe; reservation overruns halt further sending', async t => {
  const root = temp(t);
  const mock = fixture({ generation: model => Response.json({ ...body(model, validText), usage: { prompt_tokens: 2101, completion_tokens: 30, total_tokens: 2131 } }) });
  const config = { root, id: 'cap', ackFreePlan: true, apiKey: mockKey, ...mock };
  await assert.rejects(runLive({ ...config, plan: buildPlan({ models: [...ALLOWED_MODELS] }) }), /Infeasible cohort/);
  assert.deepEqual(mock.sent, []);
  const state = await runLive({ ...config, plan: buildPlan({ cohort: 'feedback', maxCases: 1 }) });
  assert.equal(state.halt.kind, 'reservation_exceeded');
  assert.equal(state.halt.permanent, true);
  assert.equal(state.entries[0].result.kind, 'app_valid');
  await runLive({ ...config, resume: true });
  assert.deepEqual(mock.sent, ['catalog', chosen]);
});

test('historical replay preserves the provider/local distinction and Qwen coverage', () => {
  const artifact = readJson(new URL('benchmark-results.json', import.meta.url));
  const replay = replayLegacy(artifact);
  assert.equal(Object.values(replay.byModel).reduce((n, item) => n + item.outcomes.provider_json_validation, 0), 12);
  assert.equal(Object.values(replay.byModel).reduce((n, item) => n + (item.outcomes.local_validation ?? 0), 0), 14);
  assert.equal(replay.byModel[ALLOWED_MODELS[2]].skipped, 13);
});
