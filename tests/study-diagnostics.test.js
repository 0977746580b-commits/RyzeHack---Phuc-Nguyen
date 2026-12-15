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
