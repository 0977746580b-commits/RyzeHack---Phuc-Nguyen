import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProbeVariants, parseLookupProbeArgs, runLookupProbe, validateProbeInput } from '../scripts/lookup-probe.js';
import { studyFormat, studyInstructions } from '../server/study-contract.js';

const sampleContext = 'Trong cơ học cổ điển, va chạm đàn hồi bảo toàn cả động lượng và động năng của hệ hai vật.';
const sampleInput = {
  subject: 'Physics',
  preferred: 'English',
  target: 'Vietnamese',
  term: 'va chạm',
  context: sampleContext,
  termOffset: sampleContext.indexOf('va chạm'),
  sourceTitle: 'Cơ học cổ điển',
  sourceRef: 'Cơ học cổ điển · Page 1',
};

test('lookup-probe refuses missing or mismatched excerpt/termOffset rather than synthesizing an input', async () => {
  assert.throws(() => validateProbeInput(null), /required/i);
  assert.throws(() => validateProbeInput({ term: 'va chạm', termOffset: 0 }), /context/i);
  assert.throws(() => validateProbeInput({ term: 'va chạm', context: sampleContext }), /termOffset/i);
  assert.throws(
    () => validateProbeInput({ term: 'va chạm', context: sampleContext, termOffset: 0 }),
    /reqSchema|termOffset/i,
  );
  await assert.rejects(
    () => runLookupProbe({ term: 'va chạm' }, { apiKey: 'test-key', dryRun: true }),
    /context/i,
  );
});

test('lookup-probe constructs Variants A, B, and C with exact original lookup schema and instructions', () => {
  const validated = validateProbeInput(sampleInput);
  const variants = buildProbeVariants(validated, {
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-120b',
  });
  assert.equal(variants.length, 3);

  const expectedFormat = studyFormat({ operation: 'lookup' });
  const { strict: _omitted, ...expectedNonStrict } = expectedFormat;
  const expectedInstructions = studyInstructions({ operation: 'lookup', subject: 'Physics' });

  const [varA, varB, varC] = variants;
  assert.equal(varA.variant, 'A');
  assert.equal(varA.url, 'https://api.groq.com/openai/v1/responses');
  assert.equal(varA.body.model, 'openai/gpt-oss-120b');
  assert.equal(varA.body.max_output_tokens, 1100);
  assert.equal(Object.hasOwn(varA.body, 'reasoning'), false);
  assert.deepEqual(varA.body.text.format, expectedNonStrict);
  assert.equal(Object.hasOwn(varA.body.text.format, 'strict'), false);
  assert.equal(varA.body.instructions, expectedInstructions);
  const parsedProviderInput = JSON.parse(varA.body.input);
  assert.equal(parsedProviderInput.context, sampleContext);
  assert.equal(parsedProviderInput.termOffset, sampleInput.termOffset);
  assert.deepEqual(parsedProviderInput.selectedOccurrence, {
    occurrenceIndex: 1,
    totalOccurrences: 1,
    before: 'Trong cơ học cổ điển, ',
    term: 'va chạm',
    after: ' đàn hồi bảo toàn cả động lượng và động năng của hệ hai vật.',
  });
  assert.equal(Object.hasOwn(parsedProviderInput, 'segmentId'), false);
  assert.equal(Object.hasOwn(parsedProviderInput, 'sourceRef'), false);

  assert.equal(varB.variant, 'B');
  assert.equal(varB.url, 'https://api.groq.com/openai/v1/responses');
  assert.deepEqual(varB.body.reasoning, { effort: 'low' });
  assert.equal(varB.body.max_output_tokens, 1100);
  assert.deepEqual(varB.body.text.format, expectedNonStrict);
  assert.equal(varB.body.instructions, expectedInstructions);
  assert.equal(varB.body.input, varA.body.input);

  assert.equal(varC.variant, 'C');
  assert.equal(varC.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(varC.body.reasoning_effort, 'low');
  assert.equal(varC.body.max_completion_tokens, 1100);
  assert.deepEqual(varC.body.response_format, {
    type: 'json_schema',
    json_schema: {
      name: expectedFormat.name,
      strict: true,
      schema: expectedFormat.schema,
    },
  });
  assert.deepEqual(varC.body.messages, [
    { role: 'system', content: expectedInstructions },
    { role: 'user', content: varA.body.input },
  ]);
});

test('lookup-probe records sanitized status, token usage, latency, schema validation, and grounding without leaking secrets or raw text', async () => {
  const secretKey = 'gsk_secret_probe_value_must_never_leak';
  const failedGen = '{"equivalent":"collision","meaning":"secret leakage text"}';
  const badLanguagePayload = {
    equivalent: 'collision',
    meaning: 'Interaction between two colliding bodies.',
    explanation: 'Trong cơ học cổ điển, động lượng được bảo toàn trong va chạm.',
    sense: 'academic',
    relatedTerms: ['động lượng'],
  };
  const validWithBadRelatedPayload = {
    equivalent: 'collision',
    meaning: 'Interaction between two colliding bodies.',
    explanation: 'Both total momentum and kinetic energy are conserved in an elastic collision.',
    sense: 'academic',
    relatedTerms: ['động lượng', 'invented term not in excerpt', 'động năng'],
  };

  let tick = 1000;
  const now = () => {
    tick += 25;
    return tick;
  };
  const rateHeaders = {
    'x-groq-request-id': 'req_01arz3ndektsv4rrffq69g5fav',
    'x-ratelimit-limit-tokens': '8000',
    'x-ratelimit-remaining-tokens': '6900',
    'x-ratelimit-reset-tokens': '5s',
  };

  let callIndex = 0;
  const report = await runLookupProbe(sampleInput, {
    apiKey: secretKey,
    now,
    fetchImpl: async url => {
      callIndex++;
      if (callIndex === 1) {
        assert.match(url, /\/responses$/);
        return Response.json({
          error: {
            code: 'json_validate_failed',
            type: 'invalid_request_error',
            message: `Provider rejected private excerpt ${sampleContext}`,
            failed_generation: failedGen,
          },
          usage: { input_tokens: 410, output_tokens: 1100, output_tokens_details: { reasoning_tokens: 950 }, total_tokens: 1510 },
        }, { status: 400, headers: rateHeaders });
      }
      if (callIndex === 2) {
        assert.match(url, /\/responses$/);
        return Response.json({
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(badLanguagePayload) }] }],
          usage: { input_tokens: 410, output_tokens: 210, output_tokens_details: { reasoning_tokens: 80 }, total_tokens: 620 },
        }, { status: 200, headers: rateHeaders });
      }
      assert.match(url, /\/chat\/completions$/);
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(validWithBadRelatedPayload) } }],
        usage: { prompt_tokens: 415, completion_tokens: 180, completion_tokens_details: { reasoning_tokens: 60 }, total_tokens: 595 },
      }, { status: 200, headers: rateHeaders });
    },
  });

  assert.equal(report.dryRun, false);
  assert.equal(report.results.length, 3);

  const [resA, resB, resC] = report.results;
  assert.equal(resA.httpStatus, 400);
  assert.equal(resA.providerErrorCode, 'json_validate_failed');
  assert.equal(resA.diagnostic.failureStage, 'provider_http');
  assert.deepEqual(resA.diagnostic.usage, { inputTokens: 410, outputTokens: 1100, reasoningTokens: 950, totalTokens: 1510 });
  assert.equal(resA.schemaValidation.ok, false);
  assert.equal(resA.academicGrounding.ok, false);

  assert.equal(resB.httpStatus, 200);
  assert.equal(resB.diagnostic.failureStage, 'output_validation');
  assert.equal(resB.diagnostic.validationCode, 'lookup_language');
  assert.equal(resB.schemaValidation.ok, false);
  assert.equal(resB.schemaValidation.code, 'lookup_language');
  assert.equal(resB.academicGrounding.passedSchema, true);
  assert.equal(resB.academicGrounding.passedGrounding, false);
  assert.equal(resB.academicGrounding.ruleId, 'lookup_non_english_prose');
  assert.equal(resB.academicGrounding.category, 'language');

  assert.equal(resC.httpStatus, 200);
  assert.equal(resC.diagnostic.providerStatus, 'completed');
  assert.deepEqual(resC.diagnostic.usage, { inputTokens: 415, outputTokens: 180, reasoningTokens: 60, totalTokens: 595 });
  assert.equal(resC.schemaValidation.ok, true);
  assert.equal(resC.academicGrounding.ok, true);
  assert.equal(resC.academicGrounding.passedSchema, true);
  assert.equal(resC.academicGrounding.passedGrounding, true);
  assert.equal(resC.academicGrounding.relatedCount, 2);

  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, new RegExp(secretKey));
  assert.doesNotMatch(serialized, /failed_generation|secret leakage text/);
  assert.doesNotMatch(serialized, /Trong cơ học cổ điển/);
  assert.doesNotMatch(serialized, /va chạm/);
  assert.doesNotMatch(serialized, /Cơ học cổ điển/);
  assert.doesNotMatch(serialized, /invented term not in excerpt/);
  assert.doesNotMatch(serialized, /động lượng/);

  const parsedArgs = parseLookupProbeArgs(['--input', 'probe.json', '--dry-run', '--out', 'report.json']);
  assert.equal(parsedArgs.inputFile, 'probe.json');
  assert.equal(parsedArgs.dryRun, true);
  assert.equal(parsedArgs.outFile, 'report.json');
});
