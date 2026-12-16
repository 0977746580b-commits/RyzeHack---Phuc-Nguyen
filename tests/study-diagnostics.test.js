import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudyHandler } from '../server/study.js';
import { sanitizeStudyFailure, studyFailureWarning } from '../server/study-diagnostics.js';
import apiStudy from '../api/study.js';

const KEY = 'gsk_PROD_DIAG_KEY_SENTINEL';
const SOURCE = 'PROD_DIAG_SOURCE_SENTINEL';
const PROMPT_TEXT = 'PROD_DIAG_PROMPT_SENTINEL';
const GENERATED_LEAK = 'PROD_DIAG_GENERATED_SENTINEL';
const CLIENT_IP = '203.0.113.42';
const VALID_REQUEST_ID = 'req_01arz3ndektsv4rrffq69g5fav';
const OPENAI_REQUEST_ID = 'req_0123456789abcdef0123456789abcdef';
const PREFIX = '[study:diagnostic] ';

const analyzeRequest = {
  operation: 'analyze',
  subject: 'Economics',
  preferred: 'English',
  target: 'Japanese',
  consent: true,
  source: [{ ref: 'Page 1', original: `機会費用とは、選ばなかった最善の選択肢の価値だ。 ${SOURCE}` }],
};

const validAnalyze = {
  translations: [{ title: 'Opportunity cost', translation: 'Opportunity cost is the value of the next-best option not chosen.', uncertainty: '' }],
  objectives: ['Identify opportunity cost.'],
  concepts: [{ id: 'c', title: 'Opportunity cost', preferredTitle: 'Opportunity cost', targetTitle: '機会費用', definition: 'Value of the next-best alternative.', sourceRefs: ['Page 1'], termIds: ['t'], prerequisiteIds: [] }],
  terms: [{ id: 't', original: '機会費用', translation: 'Opportunity cost', definition: 'Value of the next-best alternative.', example: 'この時間の機会費用を考える。', ref: 'Page 1' }],
  questions: [
    { mode: 'independent', conceptId: 'c', termIds: ['t'], assessedTermIds: ['t'], ref: 'Page 1', difficulty: 'Introductory', prompt: '何が失われますか？', translatedPrompt: 'What is lost?', passage: '', translatedPassage: '', options: ['時間', '選択肢の価値', 'お金'], translatedOptions: ['Time', 'Value of the alternative', 'Money'], correctIndex: 1, explanation: 'The next-best alternative is the cost.', evidenceType: 'target-application', transferMode: null, rubric: null },
    ...['preferred-concept', 'preferred-concept', 'target-terminology', 'target-comprehension', 'target-application'].map((evidenceType, i) => {
      const q = {
        mode: 'diagnostic', conceptId: 'c', termIds: ['t'], assessedTermIds: i < 2 ? [] : ['t'], ref: 'Page 1', difficulty: 'Introductory',
        prompt: i < 2 ? `Which alternative is lost in case ${i}?` : `事例 ${i} では？`,
        translatedPrompt: i < 2 ? `Which alternative is lost in case ${i}?` : `What happens in case ${i}?`,
        passage: '', translatedPassage: '',
        options: i < 2 ? ['Time', 'Value of the alternative', 'Money'] : ['時間', '選択肢の価値', 'お金'],
        translatedOptions: ['Time', 'Value of the alternative', 'Money'],
        correctIndex: 1, explanation: 'The next-best alternative is the cost.', evidenceType, transferMode: null, rubric: null,
      };
      return q;
    }),
  ],
};
for (const [mode, evidenceType] of Object.entries({ terminology: 'target-terminology', reading: 'target-comprehension', instructions: 'target-comprehension', review: null })) {
  const reading = mode === 'reading';
  validAnalyze.questions.push({
    ...validAnalyze.questions[0],
    mode,
    evidenceType,
    prompt: `${mode}: 最善の選択肢はどれですか？`,
    translatedPrompt: `${mode}: Which is the best alternative?`,
    passage: reading ? '勉強か散歩のどちらか一方だけ選べます。' : '',
    translatedPassage: reading ? 'You can choose either study or a walk.' : '',
  });
}

function makePost(payload = analyzeRequest) {
  return new Request('https://acadelingo.example/api/study', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': CLIENT_IP,
      'x-real-ip': CLIENT_IP,
    },
    body: JSON.stringify(payload),
  });
}

const groqEnv = {
  AI_API_KEY: KEY,
  AI_BASE_URL: 'https://api.groq.com/openai/v1',
  AI_STUDY_MODEL: 'openai/gpt-oss-120b',
};

function okUpstream(output, headers = { 'x-request-id': VALID_REQUEST_ID }) {
  const text = typeof output === 'string' ? output : JSON.stringify(output);
  return async () => Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
  }, { status: 200, headers });
}

function assertNoSecrets(serialized) {
  for (const secret of [KEY, SOURCE, PROMPT_TEXT, GENERATED_LEAK, CLIENT_IP, 'Bearer', 'authorization']) {
    assert.ok(!serialized.includes(secret), `Sensitive value "${secret}" leaked into diagnostic/response`);
  }
}

test('semantic validation failure logs exact validationCode and validationPath without leaking content', async () => {
  const logs = [];
  const mutated = structuredClone(validAnalyze);
  mutated.terms[0].original = `hallucinated ${GENERATED_LEAK}`;

  const handler = createStudyHandler(groqEnv, okUpstream(mutated), {
    onStudyFailure: diagnostic => logs.push(studyFailureWarning(diagnostic)),
  });
  const res = await handler(makePost());
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.code, 'output_validation');
  assert.equal(logs.length, 1);
  assert.ok(logs[0].startsWith(PREFIX));
  assert.deepEqual(JSON.parse(logs[0].slice(PREFIX.length)), {
    operation: 'analyze',
    failureStage: 'output_validation',
    outputKind: 'validation',
    validationCode: 'ungrounded_term',
    validationPath: 'terms.0.original',
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    providerHttpStatus: 200,
    providerRequestId: VALID_REQUEST_ID,
  });
  assertNoSecrets(logs[0]);
  assertNoSecrets(JSON.stringify(body));
});

test('schema validation failure logs exact schema validationCode and validationPath', async () => {
  const logs = [];
  const badSchema = structuredClone(validAnalyze);
  badSchema.terms[0].original = 12345;

  const handler = createStudyHandler(groqEnv, okUpstream(badSchema), {
    onStudyFailure: diagnostic => logs.push(studyFailureWarning(diagnostic)),
  });
  const res = await handler(makePost());
  assert.equal(res.status, 502);
  assert.equal((await res.json()).code, 'output_schema');
  assert.equal(logs.length, 1);
  assert.deepEqual(JSON.parse(logs[0].slice(PREFIX.length)), {
    operation: 'analyze',
    failureStage: 'output_schema',
    outputKind: 'schema',
    validationCode: 'invalid_type',
    validationPath: 'terms.0.original',
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    providerHttpStatus: 200,
    providerRequestId: VALID_REQUEST_ID,
  });
  assertNoSecrets(logs[0]);
});

test('invalid JSON output logs output_json failureStage safely without generated text', async () => {
  const logs = [];
  const handler = createStudyHandler(groqEnv, okUpstream(`{broken ${GENERATED_LEAK}`), {
    onStudyFailure: diagnostic => logs.push(studyFailureWarning(diagnostic)),
  });
  const res = await handler(makePost());
  assert.equal(res.status, 502);
  assert.equal((await res.json()).code, 'output_json');
  assert.equal(logs.length, 1);
  assert.deepEqual(JSON.parse(logs[0].slice(PREFIX.length)), {
    operation: 'analyze',
    failureStage: 'output_json',
    outputKind: 'json',
    validationCode: 'invalid_json',
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    providerHttpStatus: 200,
    providerRequestId: VALID_REQUEST_ID,
  });
  assertNoSecrets(logs[0]);
});

test('provider HTTP failure logs safe status and allowlisted error metadata without raw error message', async () => {
  const logs = [];
  const handler = createStudyHandler(groqEnv, async () => Response.json({
    error: {
      code: 'json_validate_failed',
      type: 'invalid_request_error',
      message: `Raw message ${KEY} ${SOURCE} ${PROMPT_TEXT} ${GENERATED_LEAK}`,
      failed_generation: GENERATED_LEAK,
    },
  }, {
    status: 400,
    headers: { 'x-groq-request-id': VALID_REQUEST_ID, authorization: `Bearer ${KEY}` },
  }), {
    onStudyFailure: diagnostic => logs.push(studyFailureWarning(diagnostic)),
  });

  const res = await handler(makePost());
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.code, 'provider_http');
  assert.equal(logs.length, 1);
  assert.deepEqual(JSON.parse(logs[0].slice(PREFIX.length)), {
    operation: 'analyze',
    failureStage: 'provider_http',
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    providerHttpStatus: 400,
    providerRequestId: VALID_REQUEST_ID,
    providerErrorCode: 'json_validate_failed',
    providerErrorType: 'invalid_request_error',
  });
  assertNoSecrets(logs[0]);
  assertNoSecrets(JSON.stringify(body));
});

test('invalid or unexpected request IDs, unknown error codes, and secret-like fields are omitted', async () => {
  const logs = [];
  const handler = createStudyHandler(
    { AI_API_KEY: KEY, AI_BASE_URL: 'https://api.openai.com/v1', AI_STUDY_MODEL: 'sk-unexpected-secret-model' },
    async () => Response.json({
      error: { code: `unexpected_${KEY}`, type: `unexpected_${SOURCE}`, message: KEY },
    }, {
      status: 500,
      headers: { 'x-request-id': `req_${SOURCE}`, 'x-groq-request-id': 'not-a-valid-id' },
    }),
    { onStudyFailure: diagnostic => logs.push(studyFailureWarning(diagnostic)) },
  );

  const res = await handler(makePost());
  assert.equal(res.status, 502);
  assert.deepEqual(JSON.parse(logs[0].slice(PREFIX.length)), {
    operation: 'analyze',
    failureStage: 'provider_http',
    provider: 'openai',
    providerHttpStatus: 500,
  });
  assertNoSecrets(logs[0]);

  const openaiIdEntry = sanitizeStudyFailure({
    operation: 'analyze',
    failureStage: 'output_validation',
    outputKind: 'validation',
    validationCode: 'diagnostic_coverage',
    validationPath: 'questions',
    provider: 'openai',
    model: 'gpt-4.1-mini',
    providerHttpStatus: 200,
    headers: new Headers({ 'x-request-id': OPENAI_REQUEST_ID }),
  });
  assert.equal(openaiIdEntry.providerRequestId, OPENAI_REQUEST_ID);

  const injectedPath = sanitizeStudyFailure({
    operation: 'analyze',
    failureStage: 'output_validation',
    outputKind: 'validation',
    validationCode: `evil_${SOURCE}`,
    validationPath: `questions.0.${SOURCE}`,
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    providerHttpStatus: 200,
  });
  assert.equal(injectedPath.validationCode, undefined);
  assert.equal(injectedPath.validationPath, undefined);
});

test('successful requests produce no failure logs', async () => {
  const logs = [];
  const handler = createStudyHandler(groqEnv, okUpstream(validAnalyze), {
    onStudyFailure: diagnostic => logs.push(studyFailureWarning(diagnostic)),
  });
  const res = await handler(makePost());
  assert.equal(res.status, 200);
  assert.deepEqual(logs, []);
});

test('logging failures never alter the HTTP response', async () => {
  let attempts = 0;
  const mutated = structuredClone(validAnalyze);
  mutated.questions = mutated.questions.filter(q => q.mode !== 'reading');

  const failingHandler = createStudyHandler(groqEnv, okUpstream(mutated), {
    onStudyFailure() {
      attempts++;
      throw new Error('Vercel logger failed');
    },
  });
  const baselineHandler = createStudyHandler(groqEnv, okUpstream(mutated));

  const failedRes = await failingHandler(makePost());
  const baselineRes = await baselineHandler(makePost());
  assert.equal(attempts, 1);
  assert.equal(failedRes.status, baselineRes.status);
  assert.deepEqual(await failedRes.json(), await baselineRes.json());
  assert.deepEqual(Object.fromEntries(failedRes.headers), Object.fromEntries(baselineRes.headers));
});

test('production api/study.js handler wires diagnostic callback via console.warn', async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const originalEnv = {
    AI_API_KEY: process.env.AI_API_KEY,
    AI_BASE_URL: process.env.AI_BASE_URL,
    AI_STUDY_MODEL: process.env.AI_STUDY_MODEL,
  };
  const warns = [];
  const mutated = structuredClone(validAnalyze);
  mutated.concepts[0].title = 'Mismatch';

  try {
    process.env.AI_API_KEY = KEY;
    process.env.AI_BASE_URL = 'https://api.groq.com/openai/v1';
    process.env.AI_STUDY_MODEL = 'openai/gpt-oss-120b';
    globalThis.fetch = okUpstream(mutated, { 'x-groq-request-id': VALID_REQUEST_ID });
    console.warn = (...args) => warns.push(args.join(' '));

    const res = await apiStudy.fetch(makePost());
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.code, 'output_validation');
    assert.equal(warns.length, 1);
    assert.ok(warns[0].startsWith(PREFIX));
    assert.deepEqual(JSON.parse(warns[0].slice(PREFIX.length)), {
      operation: 'analyze',
      failureStage: 'output_validation',
      outputKind: 'validation',
      validationCode: 'invalid_concept',
      validationPath: 'concepts.0',
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      providerHttpStatus: 200,
      providerRequestId: VALID_REQUEST_ID,
    });
    assertNoSecrets(warns[0]);
    assertNoSecrets(JSON.stringify(body));
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    for (const [k, v] of Object.entries(originalEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('incomplete provider responses log safe providerStatus, incompleteReason, and usage without leaking secrets', async () => {
  for (const [reason, expectedStage] of [
    ['max_output_tokens', 'provider_output_limit'],
    ['content_filter', 'provider_refusal'],
    ['other_reason', 'provider_incomplete'],
  ]) {
    const logs = [];
    const handler = createStudyHandler(groqEnv, async () => Response.json({
      status: 'incomplete',
      incomplete_details: { reason },
      usage: {
        input_tokens: 910,
        output_tokens: 4200,
        output_tokens_details: { reasoning_tokens: 3100 },
        total_tokens: 5110,
        prompt_text: PROMPT_TEXT,
      },
      output: [{ type: 'message', content: [{ type: 'output_text', text: `{"partial":"${GENERATED_LEAK}"` }] }],
    }, {
      status: 200,
      headers: { 'x-groq-request-id': VALID_REQUEST_ID },
    }), {
      onStudyFailure: diagnostic => logs.push(studyFailureWarning(diagnostic)),
    });

    const res = await handler(makePost());
    assert.equal(res.status, expectedStage === 'provider_incomplete' ? 502 : 422);
    const body = await res.json();
    assert.equal(body.code, expectedStage === 'provider_refusal' ? 'provider_refusal' : expectedStage === 'provider_output_limit' ? 'provider_output_limit' : 'provider_incomplete');
    assert.equal(logs.length, 1);
    const parsed = JSON.parse(logs[0].slice(PREFIX.length));
    assert.deepEqual(parsed, {
      operation: 'analyze',
      failureStage: expectedStage,
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      providerHttpStatus: 200,
      providerRequestId: VALID_REQUEST_ID,
      providerStatus: 'incomplete',
      ...(reason !== 'other_reason' ? { incompleteReason: reason } : {}),
      usage: {
        inputTokens: 910,
        outputTokens: 4200,
        reasoningTokens: 3100,
        totalTokens: 5110,
      },
    });
    assertNoSecrets(logs[0]);
    assertNoSecrets(JSON.stringify(body));
  }
});

test('413 rate_limit_exceeded and 429 rate limits log sanitized rateLimit headers without leaking raw values or secrets', async () => {
  for (const status of [413, 429]) {
    const logs = [];
    const handler = createStudyHandler(groqEnv, async () => Response.json({
      error: {
        code: 'rate_limit_exceeded',
        type: 'tokens',
        message: `TPM limit reached for ${KEY} ${SOURCE}`,
      },
    }, {
      status,
      headers: {
        'x-groq-request-id': VALID_REQUEST_ID,
        'x-ratelimit-limit-requests': '30',
        'x-ratelimit-remaining-requests': '29',
        'x-ratelimit-reset-requests': '2s',
        'x-ratelimit-limit-tokens': '8000',
        'x-ratelimit-remaining-tokens': '142',
        'x-ratelimit-reset-tokens': '35.5s',
        'retry-after': '36',
        'x-secret-header': KEY,
      },
    }), {
      onStudyFailure: diagnostic => logs.push(studyFailureWarning(diagnostic)),
    });

    const res = await handler(makePost());
    assert.equal(res.status, 429);
    const body = await res.json();
    assert.equal(body.code, 'provider_rate_limit');
    assert.equal(logs.length, 1);
    assert.deepEqual(JSON.parse(logs[0].slice(PREFIX.length)), {
      operation: 'analyze',
      failureStage: 'provider_rate_limit',
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      providerHttpStatus: status,
      providerRequestId: VALID_REQUEST_ID,
      providerErrorCode: 'rate_limit_exceeded',
      providerErrorType: 'tokens',
      rateLimit: {
        limitRequests: 30,
        remainingRequests: 29,
        resetRequests: '2s',
        limitTokens: 8000,
        remainingTokens: 142,
        resetTokens: '35.5s',
        retryAfter: 36,
      },
    });
    assertNoSecrets(logs[0]);
    assertNoSecrets(JSON.stringify(body));
  }
});

test('429 insufficient_quota and provider refusal content blocks log sanitized diagnostics without secret leaks', async () => {
  const quotaLogs = [];
  const quotaHandler = createStudyHandler(groqEnv, async () => Response.json({
    error: {
      code: 'insufficient_quota',
      type: 'insufficient_quota',
      message: `Billing detail ${KEY} ${SOURCE}`,
    },
  }, {
    status: 429,
    headers: { 'x-groq-request-id': VALID_REQUEST_ID },
  }), {
    onStudyFailure: diagnostic => quotaLogs.push(studyFailureWarning(diagnostic)),
  });
  const quotaRes = await quotaHandler(makePost());
  assert.equal(quotaRes.status, 503);
  assert.equal((await quotaRes.json()).code, 'provider_quota');
  assert.equal(quotaLogs.length, 1);
  assert.deepEqual(JSON.parse(quotaLogs[0].slice(PREFIX.length)), {
    operation: 'analyze',
    failureStage: 'provider_http',
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    providerHttpStatus: 429,
    providerRequestId: VALID_REQUEST_ID,
    providerErrorCode: 'insufficient_quota',
    providerErrorType: 'insufficient_quota',
  });
  assertNoSecrets(quotaLogs[0]);

  const refusalLogs = [];
  const refusalHandler = createStudyHandler(groqEnv, async () => Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'refusal', refusal: `Refused because ${SOURCE} ${PROMPT_TEXT}` }] }],
  }, {
    status: 200,
    headers: { 'x-groq-request-id': VALID_REQUEST_ID },
  }), {
    onStudyFailure: diagnostic => refusalLogs.push(studyFailureWarning(diagnostic)),
  });
  const refusalRes = await refusalHandler(makePost());
  assert.equal(refusalRes.status, 422);
  const refusalBody = await refusalRes.json();
  assert.equal(refusalBody.code, 'provider_refusal');
  assert.equal(refusalLogs.length, 1);
  assert.deepEqual(JSON.parse(refusalLogs[0].slice(PREFIX.length)), {
    operation: 'analyze',
    failureStage: 'provider_refusal',
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    providerHttpStatus: 200,
    providerRequestId: VALID_REQUEST_ID,
    providerStatus: 'completed',
  });
  assertNoSecrets(refusalLogs[0]);
  assertNoSecrets(JSON.stringify(refusalBody));
});

test('502 validation and schema failures expose only allowlisted x-study-validation-code header without leaking content', async () => {
  const mutated = structuredClone(validAnalyze);
  mutated.terms[0].original = `hallucinated ${GENERATED_LEAK}`;
  const validationRes = await createStudyHandler(groqEnv, okUpstream(mutated))(makePost());
  assert.equal(validationRes.status, 502);
  assert.equal(validationRes.headers.get('x-study-validation-code'), 'ungrounded_term');
  assertNoSecrets(JSON.stringify(Object.fromEntries(validationRes.headers)));

  const badSchema = structuredClone(validAnalyze);
  badSchema.terms[0].original = 12345;
  const schemaRes = await createStudyHandler(groqEnv, okUpstream(badSchema))(makePost());
  assert.equal(schemaRes.status, 502);
  assert.equal(schemaRes.headers.get('x-study-validation-code'), 'invalid_type');

  const jsonRes = await createStudyHandler(groqEnv, okUpstream(`{broken ${GENERATED_LEAK}`))(makePost());
  assert.equal(jsonRes.status, 502);
  assert.equal(jsonRes.headers.get('x-study-validation-code'), 'invalid_json');
});

test('502 provider_http failures expose allowlisted x-study-provider-error without blaming server configuration for provider errors', async () => {
  const cases = [
    [400, { code: 'json_validate_failed', type: 'invalid_request_error', message: GENERATED_LEAK, failed_generation: GENERATED_LEAK }, 'json_validate_failed', /invalidly structured output/i, /server configuration/i],
    [413, { code: 'request_too_large', type: 'invalid_request_error', message: GENERATED_LEAK }, 'request_too_large', /size limit/i, /server configuration/i],
    [422, { code: 'context_length_exceeded', type: 'invalid_request_error', message: GENERATED_LEAK }, 'context_length_exceeded', /size limit/i, /server configuration/i],
    [402, { code: 'insufficient_quota', type: 'insufficient_quota', message: GENERATED_LEAK }, 'insufficient_quota', /quota|billing/i, /server configuration/i],
    [503, { code: 'service_unavailable', type: 'server_error', message: GENERATED_LEAK }, 'service_unavailable', /temporary error/i, /server configuration/i],
    [400, { code: 'model_not_found', type: 'invalid_request_error', message: GENERATED_LEAK }, 'model_not_found', /server configuration/i, null],
    [400, { code: `secret_${KEY}`, type: `secret_${SOURCE}`, message: GENERATED_LEAK }, null, /could not complete/i, /server configuration/i],
  ];
  for (const [status, error, expectedHeader, expectedMsg, forbiddenMsg] of cases) {
    const res = await createStudyHandler(groqEnv, async () => Response.json({ error }, { status }))(makePost());
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('x-study-provider-error'), expectedHeader);
    const body = await res.json();
    assert.equal(body.code, 'provider_http');
    assert.match(body.error, expectedMsg);
    if (forbiddenMsg) assert.doesNotMatch(body.error, forbiddenMsg);
    assertNoSecrets(JSON.stringify(body));
    assertNoSecrets(JSON.stringify(Object.fromEntries(res.headers)));
  }
});
