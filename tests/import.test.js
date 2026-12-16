import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ANALYSIS_CACHE_ENTRIES,
  allocateDiagnosticConcepts,
  analyzeMaterial,
  applyMaterialAnalysis,
  feedbackPayload,
  freshGeneratedQuestions,
  questionContext,
  rawSections,
  sourceChunks,
  study,
  usableQuestionBatch,
} from '../src/live.js';
import { checkedLookup, lookupContext } from '../src/glossary.js';
import { conceptEvidence, itemKey, readiness } from '../src/mastery.js';
import { learningExcerptSection } from '../src/path-view.js';
import { blank, validateBackup } from '../src/store.js';
import {
  CONSERVATIVE_429_FALLBACK_PACE_MS,
  CONSERVATIVE_MALFORMED_HEADER_PACE_MS,
  MAX_AUTO_WAIT_MS,
  MAX_PACE_MS,
  MAX_PACE_WINDOW_MS,
  parseClientPaceHeader,
  parseClientPaceMs,
  parseRateStateHeader,
} from '../shared/study-pacing.js';

const DIAG_STAGES = ['preferred-concept', 'preferred-concept', 'target-terminology', 'target-comprehension', 'target-application'];
const PRACTICE_MODES = [
  ['terminology', 'target-terminology'],
  ['reading', 'target-comprehension'],
  ['instructions', 'target-comprehension'],
  ['independent', 'target-application'],
  ['review', null],
];

function coreBatch(source, conceptCount = 1) {
  const concepts = [];
  const terms = [];
  for (let i = 0; i < conceptCount; i++) {
    const entry = source[i % source.length];
    const cid = i === 0 ? 'c' : `c${i + 1}`;
    const tid = i === 0 ? 't' : `t${i + 1}`;
    const ch = entry.original[0] || '甲';
    terms.push({ id: tid, original: ch, translation: `Term ${i + 1}`, definition: `Meaning ${i + 1}`, example: ch, ref: entry.ref });
    concepts.push({
      id: cid,
      title: `Concept ${i + 1}`,
      preferredTitle: `Concept ${i + 1}`,
      targetTitle: `概念 ${i + 1}`,
      definition: `Definition ${i + 1}`,
      sourceRefs: [entry.ref],
      termIds: [tid],
      prerequisiteIds: [],
    });
  }
  return {
    translations: source.map((_, idx) => ({ title: `Notes ${idx + 1}`, translation: 'Translated text', uncertainty: '' })),
    objectives: ['Read the source'],
    concepts,
    terms,
  };
}

function diagnosticBatch(source, concepts = [{ id: 'c', sourceRefs: [source[0].ref], targetCount: 5 }], suffix = '1') {
  const refFor = concept => (concept.sourceRefs && concept.sourceRefs[0]) || source[0].ref;
  const termFor = (concept, idx) => (concept.termIds && concept.termIds[0]) || (idx === 0 && concept.id === 'c' ? 't' : `t${concepts.indexOf(concept) + 1}`);
  const assigned = [];
  for (const c of concepts) {
    const count = c.targetCount ?? 1;
    for (let k = 0; k < count; k++) assigned.push(c);
  }
  while (assigned.length < 5) assigned.push(concepts[assigned.length % concepts.length]);
  return {
    questions: DIAG_STAGES.map((evidenceType, i) => {
      const concept = assigned[i];
      const ref = refFor(concept);
      const tid = concept.id === 'c' ? 't' : termFor(concept, i);
      const isPref = evidenceType === 'preferred-concept';
      return {
        mode: 'diagnostic',
        evidenceType,
        transferMode: null,
        rubric: null,
        termIds: [tid],
        assessedTermIds: isPref ? [] : [tid],
        conceptId: concept.id,
        ref,
        difficulty: 'Introductory',
        prompt: isPref ? `diagnostic-${suffix}-${i}: Which option fits?` : `diagnostic-${suffix}-${i}: どれですか？`,
        translatedPrompt: isPref ? `diagnostic-${suffix}-${i}: Which option fits?` : `diagnostic-${suffix}-${i}: Which is it?`,
        passage: '',
        translatedPassage: '',
        options: isPref ? ['A', 'B', 'C'] : ['甲', '乙', '丙'],
        translatedOptions: ['A', 'B', 'C'],
        correctIndex: 0,
        explanation: 'A is correct.',
      };
    }),
  };
}

function practiceBatch(source, suffix = '1', conceptId = 'c', termId = 't') {
  const { ref, original } = source[0];
  return {
    questions: PRACTICE_MODES.map(([mode, evidenceType]) => ({
      mode,
      evidenceType,
      transferMode: null,
      rubric: null,
      termIds: [termId],
      assessedTermIds: [termId],
      conceptId,
      ref,
      difficulty: 'Introductory',
      prompt: `${mode}-${suffix}: どれですか？`,
      translatedPrompt: `${mode}-${suffix}: Which is it?`,
      passage: mode === 'reading' ? original.slice(0, 80) : '',
      translatedPassage: mode === 'reading' ? 'Translated passage.' : '',
      options: ['甲', '乙', '丙'],
      translatedOptions: ['A', 'B', 'C'],
      correctIndex: 0,
      explanation: 'A is correct.',
    })),
  };
}

test('material workflow restores 10 questions/chunk, keeps originals, and reuses validated stages after a recoverable server failure', async t => {
  const paragraphs = ['甲'.repeat(700), '乙'.repeat(700)];
  const material = { id: 'm', title: 'Notes', pages: [{ ref: 'Page 2', text: paragraphs.join('\n\n') }] };
  assert.deepEqual(rawSections(material).flatMap(s => s.paragraphs.map(p => p.original)), paragraphs);
  const c = { subject: 'Literature', preferred: 'English', target: 'Japanese', terms: [] };
  const trace = [];
  const stages = [];
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: () => assert.fail('sessionStorage must not be read for AI requests') } });
  t.after(() => (descriptor ? Object.defineProperty(globalThis, 'sessionStorage', descriptor) : delete globalThis.sessionStorage));
  let diagCalls = 0;
  t.mock.method(globalThis, 'fetch', async (_, req) => {
    const input = JSON.parse(req.body);
    trace.push(`${input.operation}:${input.mode || ''}:${input.source[0].original[0]}`);
    assert.equal(input.consent, true);
    assert.equal(Object.hasOwn(input, 'accessCode'), false);
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
    if (input.mode === 'diagnostic') {
      diagCalls++;
      if (diagCalls === 2) return Response.json({ error: 'Temporary failure' }, { status: 502 });
      return Response.json(diagnosticBatch(input.source, input.concepts, input.source[0].original[0]));
    }
    assert.equal(input.operation, 'analyze_practice');
    assert.ok(input.avoid.length >= 1);
    return Response.json(practiceBatch(input.source, input.source[0].original[0]));
  });
  await assert.rejects(analyzeMaterial(c, material, (i, n, stage) => stages.push(`${i}/${n}:${stage}`)), /Temporary failure/);
  assert.equal(c.terms.length, 0);
  const result = await analyzeMaterial(c, material, (i, n, stage) => stages.push(`${i}/${n}:${stage}`));
  assert.deepEqual(trace, [
    'analyze_core::甲', 'questions:diagnostic:甲', 'analyze_practice::甲',
    'analyze_core::乙', 'questions:diagnostic:乙',
    'questions:diagnostic:乙', 'analyze_practice::乙',
  ]);
  assert.ok(stages.includes('1/2:core'));
  assert.ok(stages.includes('1/2:diagnostic'));
  assert.ok(stages.includes('1/2:practice'));
  assert.equal(result.questions.length, 20);
  const chunk1Practice = result.questions.filter(q => q.sourceExcerpt.sectionId === result.sections[0].id && q.mode !== 'diagnostic');
  assert.deepEqual(
    chunk1Practice.map(q => [q.mode, q.evidenceType ?? null]),
    PRACTICE_MODES,
  );
  assert.ok(chunk1Practice.find(q => q.mode === 'reading').passage.length > 0);
  assert.deepEqual(result.sections.map(s => s.paragraphs[0].original), paragraphs);
  const secondDiag = result.questions.find(q => q.sourceExcerpt.sectionId === result.sections[1].id);
  const secondDiagTerm = result.questions.find(q => q.sourceExcerpt.sectionId === result.sections[1].id && q.evidenceType === 'target-terminology');
  assert.equal(secondDiag.termIds[0], result.terms[1].id);
  assert.equal(secondDiagTerm.assessedTermIds[0], result.terms[1].id);
  assert.equal(secondDiag.conceptId, result.concepts[1].id);
  assert.equal(result.sections[0].ref, 'Notes · Page 2');
  assert.equal(result.sections[1].ref, result.sections[0].ref);
  const duplicate = rawSections({ id: 'another-import', title: material.title, pages: [{ ref: 'Page 2', text: 'Another import' }] })[0];
  const course = { id: 'live', name: 'Literature', description: '', objective: 'Study literature', confidence: '', sample: false, ...c, ...result, materials: [material], sections: [duplicate, ...result.sections] };
  const { courses: [roundtrip] } = validateBackup(JSON.parse(JSON.stringify({ ...blank(), courses: [course], active: course.id })));
  for (const scope of [roundtrip.concepts[1], roundtrip.questions.find(q => q.sourceExcerpt.sectionId === result.sections[1].id)]) {
    const context = questionContext(roundtrip, { sourceExcerpt: scope.sourceExcerpt, refs: ['Notes · Page 2'] });
    assert.equal(context.sourceExcerpt.sectionId, result.sections[1].id);
    assert.deepEqual(context.source, sourceChunks(material)[1]);
  }
  assert.deepEqual(questionContext({ sections: [duplicate] }, secondDiag).source, []);
});

test('a stale or damaged analysis cache is not used and invalid HTTP 200 analysis is not cached', async t => {
  const c = { subject: 'Literature', preferred: 'English', target: 'Japanese', terms: [] };
  const material = { id: 'm', title: 'Notes', pages: [{ ref: 'Page 1', text: '甲' }] };
  const [source] = sourceChunks(material);
  material.analysisCache = [{ key: JSON.stringify(['dual-mastery-2', material.title, c.subject, c.preferred, c.target, source]), result: { ...coreBatch(source), ...practiceBatch(source) } }];
  let calls = 0;
  let badDiagOnce = false;
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    calls++;
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
    if (input.mode === 'diagnostic') {
      if (badDiagOnce) {
        badDiagOnce = false;
        const broken = diagnosticBatch(input.source);
        broken.questions[0].conceptId = 'unknown';
        return Response.json(broken);
      }
      return Response.json(diagnosticBatch(input.source));
    }
    return Response.json(practiceBatch(input.source));
  });
  await analyzeMaterial(c, material, () => {});
  assert.equal(calls, 3);
  const diagEntry = material.analysisCache.find(x => x.key.includes('"diagnostic"'));
  assert.ok(diagEntry);
  diagEntry.result.questions[0].conceptId = 'unknown';
  badDiagOnce = true;
  await assert.rejects(analyzeMaterial(c, material, () => {}), /did not return usable learning aids/);
  assert.equal(material.analysisCache.filter(x => x.key === diagEntry.key).length, 1);
  assert.equal(material.analysisCache.find(x => x.key === diagEntry.key).result.questions[0].conceptId, 'unknown');
  const repaired = await analyzeMaterial(c, material, () => {});
  assert.equal(repaired.questions.length, 10);
  assert.equal(material.analysisCache.filter(x => x.key === diagEntry.key).length, 1);
  await analyzeMaterial(c, material, () => {});
  assert.equal(calls, 5);
});

test('B.2: client pace validation, sequential pacing, and retry pace retention across failed stages', async t => {
  assert.equal(parseClientPaceMs('-500'), 0);
  assert.equal(parseClientPaceMs('NaN'), 0);
  assert.equal(parseClientPaceMs('Infinity'), 0);
  assert.equal(parseClientPaceMs('not-a-number'), 0);
  assert.equal(parseClientPaceMs(null), 0);
  assert.equal(parseClientPaceMs('90000'), 90000);
  assert.equal(parseClientPaceMs('120000'), 120000);
  assert.equal(parseClientPaceMs('999999999999'), MAX_PACE_WINDOW_MS);
  assert.ok(parseClientPaceMs('999999999999') > MAX_AUTO_WAIT_MS);
  assert.equal(parseClientPaceMs('4200'), 4200);

  const c = { subject: 'Literature', preferred: 'English', target: 'Japanese', terms: [], processed: false };
  const material = { id: 'm', title: 'Notes', pages: [{ ref: 'Page 1', text: '甲' }], processed: false };
  const waits = [];
  const stages = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let clock = 1000;
  let diagAttempts = 0;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      const input = JSON.parse(req.body);
      if (input.operation === 'analyze_core') {
        return Response.json(coreBatch(input.source), { status: 200, headers: { 'x-study-pace-ms': '4200' } });
      }
      if (input.mode === 'diagnostic') {
        diagAttempts++;
        if (diagAttempts === 1) {
          return Response.json(
            { error: 'Rate limited', code: 'provider_rate_limit' },
            { status: 429, headers: { 'x-study-pace-ms': '8500' } },
          );
        }
        return Response.json(diagnosticBatch(input.source));
      }
      return Response.json(practiceBatch(input.source));
    } finally {
      inFlight--;
    }
  });

  await assert.rejects(
    analyzeMaterial(c, material, (i, n, stage) => stages.push(`${i}/${n}:${stage}`), {
      wait: async ms => { waits.push(ms); clock += ms; },
      now: () => clock,
    }),
    /Rate limited/,
  );
  assert.deepEqual(waits, [4200]);

  const result = await analyzeMaterial(c, material, (i, n, stage) => stages.push(`${i}/${n}:${stage}`), {
    wait: async ms => { waits.push(ms); clock += ms; },
    now: () => clock,
  });
  assert.deepEqual(waits, [4200, 8500]);
  assert.equal(maxInFlight, 1);
  assert.equal(result.questions.length, 10);

  // 429 without header falls back conservatively instead of hammering immediately
  const m2 = { id: 'm2', title: 'Notes2', pages: [{ ref: 'Page 1', text: '乙' }], processed: false };
  const waits2 = [];
  let clock2 = 5000;
  let firstCall = true;
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (firstCall) {
      firstCall = false;
      return Response.json({ error: 'Busy' }, { status: 429 });
    }
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source));
    return Response.json(practiceBatch(input.source));
  });
  await assert.rejects(analyzeMaterial(c, m2, () => {}, { wait: async ms => { waits2.push(ms); clock2 += ms; }, now: () => clock2 }), /Busy/);
  await analyzeMaterial(c, m2, () => {}, { wait: async ms => { waits2.push(ms); clock2 += ms; }, now: () => clock2 });
  assert.equal(waits2[0], CONSERVATIVE_429_FALLBACK_PACE_MS);
});

test('B.3: allocateDiagnosticConcepts distributes across grounded concepts and rejects missing/invalid sourceRefs', async t => {
  const source = [
    { ref: 'P1', original: '甲は基礎概念であり重要な前提となる要素です。' },
    { ref: 'P2', original: '乙は応用概念であり構造を補強します。' },
    { ref: 'P3', original: '丙は比較対象の例です。' },
  ];

  // Five+ eligible concepts -> top 5 get 1 slot each, invalid/missing refs excluded
  const sixCore = {
    concepts: [
      { id: 'c_bad_empty', title: 'Empty', sourceRefs: [], termIds: [] },
      { id: 'c_bad_ref', title: 'Invalid', sourceRefs: ['MissingRef'], termIds: [] },
      { id: 'c1', title: 'C1', sourceRefs: ['P1'], termIds: ['t1'] },
      { id: 'c2', title: 'C2', sourceRefs: ['P2'], termIds: ['t2'] },
      { id: 'c3', title: 'C3', sourceRefs: ['P3'], termIds: ['t3'] },
      { id: 'c4', title: 'C4', sourceRefs: ['P1'], termIds: [] },
      { id: 'c5', title: 'C5', sourceRefs: ['P2'], termIds: [] },
      { id: 'c6', title: 'C6', sourceRefs: ['P3'], termIds: [] },
    ],
    terms: [
      { id: 't1', original: '甲', ref: 'P1' },
      { id: 't2', original: '乙', ref: 'P2' },
      { id: 't3', original: '丙', ref: 'P3' },
    ],
  };
  const fiveAlloc = allocateDiagnosticConcepts(sixCore, source);
  assert.equal(fiveAlloc.diagConcepts.length, 5);
  assert.deepEqual(fiveAlloc.diagConcepts.map(c => c.targetCount), [1, 1, 1, 1, 1]);
  assert.equal(fiveAlloc.diagConcepts.some(c => c.id.startsWith('c_bad')), false);

  // Two eligible concepts -> 3 + 2 split summing to 5
  const twoCore = {
    concepts: [
      { id: 'c1', title: 'C1', sourceRefs: ['P1'], termIds: ['t1'] },
      { id: 'c2', title: 'C2', sourceRefs: ['P2'], termIds: ['t2'] },
    ],
    terms: [
      { id: 't1', original: '甲', ref: 'P1' },
      { id: 't2', original: '乙', ref: 'P2' },
    ],
  };
  const twoAlloc = allocateDiagnosticConcepts(twoCore, source);
  assert.deepEqual(twoAlloc.diagConcepts.map(c => [c.id, c.targetCount]), [['c1', 3], ['c2', 2]]);

  // Zero grounded concepts -> throws cleanly
  assert.throws(
    () => allocateDiagnosticConcepts({ concepts: [{ id: 'c_bad', title: 'Bad', sourceRefs: ['Unknown'], termIds: [] }], terms: [] }, source),
    /source-grounded concepts/,
  );

  // Full analyzeMaterial sends multi-concept diagnostic scope
  const material = { id: 'm_multi', title: 'Multi', pages: [{ ref: 'P1', text: `${source[0].original}\n\n${source[1].original}` }] };
  const c = { subject: 'Logic', preferred: 'English', target: 'Japanese', terms: [] };
  let sentDiagConcepts;
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source, 2));
    if (input.mode === 'diagnostic') {
      sentDiagConcepts = input.concepts;
      return Response.json(diagnosticBatch(input.source, input.concepts));
    }
    return Response.json(practiceBatch(input.source));
  });
  const res = await analyzeMaterial(c, material, () => {});
  assert.deepEqual(sentDiagConcepts.map(x => x.targetCount), [3, 2]);
  assert.equal(new Set(res.questions.filter(q => q.mode === 'diagnostic').map(q => q.conceptId)).size, 2);
});

test('B.4: large materials (>8 chunks) retain all active stage cache entries without eviction and reject invalid cached batches', async t => {
  const chunks = Array.from({ length: 10 }, (_, idx) => `${String.fromCodePoint(0x7532 + idx).repeat(700)}`);
  const material = { id: 'm_big', title: 'BigNotes', pages: [{ ref: 'Page 1', text: chunks.join('\n\n') }] };
  assert.equal(sourceChunks(material).length, 10);
  const c = { subject: 'Literature', preferred: 'English', target: 'Japanese', terms: [] };

  let failFinalPractice = true;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    calls.push(`${input.operation}:${input.mode || ''}:${input.source[0].original[0]}`);
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source, input.concepts, input.source[0].original[0]));
    if (failFinalPractice && input.source[0].original[0] === chunks[9][0]) {
      failFinalPractice = false;
      return Response.json({ error: 'Final chunk transient error' }, { status: 502 });
    }
    return Response.json(practiceBatch(input.source, input.source[0].original[0]));
  });

  await assert.rejects(analyzeMaterial(c, material, () => {}), /Final chunk transient error/);
  assert.ok(material.analysisCache.length > MAX_ANALYSIS_CACHE_ENTRIES);
  assert.equal(material.analysisCache.length, 29);

  calls.length = 0;
  const completed = await analyzeMaterial(c, material, () => {});
  assert.deepEqual(calls, [`analyze_practice::${chunks[9][0]}`]);
  assert.equal(completed.questions.length, 100);

  // Strict usableQuestionBatch checks
  const singleSource = [{ ref: 'Page 1', original: '甲は資本です。' }];
  const core = coreBatch(singleSource);
  const wrongModePractice = practiceBatch(singleSource);
  wrongModePractice.questions = wrongModePractice.questions.filter(q => q.mode !== 'instructions');
  assert.equal(usableQuestionBatch(wrongModePractice, core, singleSource, { mode: 'practice' }), false);

  const dupDiag = diagnosticBatch(singleSource);
  dupDiag.questions[1].prompt = dupDiag.questions[0].prompt;
  dupDiag.questions[1].translatedPrompt = dupDiag.questions[0].translatedPrompt;
  assert.equal(usableQuestionBatch(dupDiag, core, singleSource, { mode: 'diagnostic' }), false);

  const wrongRefDiag = diagnosticBatch(singleSource);
  const twoSource = [...singleSource, { ref: 'Page 2', original: '乙も要素です。' }];
  wrongRefDiag.questions[0].ref = 'Page 2';
  assert.equal(usableQuestionBatch(wrongRefDiag, core, twoSource, { mode: 'diagnostic' }), false);
});

test('analyzeMaterial deduplicates overlapping batch questions across diagnostic and practice', async t => {
  const c = { subject: 'Literature', preferred: 'English', target: 'Japanese', terms: [{ id: 'existing', original: '既出', translation: 'Existing', definition: 'D', example: 'E', ref: 'R' }], processed: false };
  const material = { id: 'm', title: 'Notes', pages: [{ ref: 'Page 1', text: '甲' }], processed: false };
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source, input.concepts, 'shared'));
    const practice = practiceBatch(input.source, 'shared');
    practice.questions[4].prompt = 'diagnostic-shared-2: どれですか？';
    practice.questions[4].translatedPrompt = 'diagnostic-shared-2: Which is it?';
    return Response.json(practice);
  });
  const result = await analyzeMaterial(c, material, () => {});
  assert.equal(result.questions.length, 9);
  assert.equal(c.processed, false);
  assert.equal(material.processed, false);
});

test('feedback sends a bounded scenario for grading and preserves legacy unscored feedback', () => {
  const ref = 'Notes · Page 1';
  const section = (id, materialId, original) => ({ id, materialId, ref, paragraphs: [{ ref, original, translation: 'Not transmitted' }] });
  const course = { sections: [section('earlier', 'old', '甲'), section('later', 'current', '乙')] };
  const question = { ref, sourceExcerpt: { sectionId: 'later' }, prompt: 'Compare the results.', passage: ' A new scenario. ', rubric: { expected: 'Expected response', criteria: ['State why'] } };
  assert.deepEqual(feedbackPayload(course, question, 'Answer', 'Japanese'), {
    operation: 'feedback', source: [{ ref, original: '乙' }], prompt: question.prompt, passage: 'A new scenario.', expected: 'Expected response', criteria: ['State why'], answer: 'Answer', responseLanguage: 'Japanese',
  });
  const legacy = { ref, prompt: 'Which is better?', passage: ' ', options: ['First', 'Second'], correctIndex: 1 };
  assert.deepEqual(feedbackPayload(course, legacy, 'My reasoning'), {
    operation: 'feedback', source: [{ ref, original: '甲' }], prompt: legacy.prompt, expected: 'Second', answer: 'My reasoning',
  });
  assert.equal(feedbackPayload(course, { ...legacy, passage: ` ${'x'.repeat(2199)}\u{1D11E} later ` }, 'Answer').passage, 'x'.repeat(2199));
});

test('freshness rejects the whole diagnostic or transfer bank after any collision', () => {
  const stored = { id: 'prior', prompt: 'Alpha  Ｂ', passage: 'New case' };
  const duplicate = { id: 'other', prompt: 'alpha b', passage: ' New case ' };
  const newItem = { prompt: 'Explain result C', passage: 'Another case' };
  for (const mode of ['diagnostic', 'transfer']) {
    assert.throws(() => freshGeneratedQuestions([duplicate, newItem], [stored], [], mode), /repeated existing questions/);
    assert.throws(() => freshGeneratedQuestions([duplicate, newItem], [], [{ itemKey: itemKey(stored) }], mode), /repeated existing questions/);
    assert.throws(() => freshGeneratedQuestions([newItem, structuredClone(newItem)], [], [], mode), /repeated existing questions/);
    assert.deepEqual(freshGeneratedQuestions([duplicate, newItem], [], [], mode), [duplicate, newItem]);
  }
  assert.deepEqual(freshGeneratedQuestions([duplicate, newItem], [stored], [], 'review'), [newItem]);
});

test('study requests use AbortController timeouts, never send accessCode, and surface clear timeout/network/server errors', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  delete globalThis.sessionStorage;
  t.after(() => (descriptor ? Object.defineProperty(globalThis, 'sessionStorage', descriptor) : delete globalThis.sessionStorage));
  const { study } = await import('../src/live.js');

  const timeouts = [];
  const origSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => { timeouts.push(ms); return origSetTimeout(fn, ms, ...args); });

  t.mock.method(globalThis, 'fetch', async (_, req) => {
    const input = JSON.parse(req.body);
    assert.equal(Object.hasOwn(input, 'accessCode'), false);
    assert.ok(req.signal instanceof AbortSignal);
    return Response.json({ assessment: 'correct', explanation: 'Good.' });
  });
  const res = await study({ subject: 'Econ', preferred: 'English', target: 'Japanese' }, { operation: 'feedback' });
  assert.equal(res.assessment, 'correct');
  assert.equal(timeouts.at(-1), 110000);

  t.mock.method(globalThis, 'fetch', async (_, req) => {
    assert.ok(req.signal instanceof AbortSignal);
    throw new DOMException('Aborted', 'AbortError');
  });
  await assert.rejects(
    study({ subject: 'Econ', preferred: 'English', target: 'Japanese' }, { operation: 'lookup' }),
    /timed out/i,
  );
  assert.equal(timeouts.at(-1), 40000);

  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(
    study({ subject: 'Econ', preferred: 'English', target: 'Japanese' }, { operation: 'vocabulary' }),
    /Could not reach the study server/,
  );
  assert.equal(timeouts.at(-1), 40000);

  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Live AI is not configured on this server yet.' }, { status: 503 }));
  await assert.rejects(
    study({ subject: 'Econ', preferred: 'English', target: 'Japanese' }, { operation: 'analyze' }),
    /not configured on this server/,
  );
  assert.equal(timeouts.at(-1), 110000);
});

test('Long reset pacing Test 1: 90-second reset waits in bounded 65s + 25s segments before next request', async t => {
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const material = { id: 'm_90s', title: 'Pacing90', pages: [{ ref: 'Page 1', text: '甲' }] };
  const waits = [];
  const callTimes = [];
  let clock = 10_000;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    callTimes.push({ op: input.operation, mode: input.mode || '', at: clock });
    if (input.operation === 'analyze_core') {
      return Response.json(coreBatch(input.source), { status: 200, headers: { 'x-study-pace-ms': '90000' } });
    }
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source));
    return Response.json(practiceBatch(input.source));
  });

  const res = await analyzeMaterial(c, material, () => {}, {
    wait: async ms => { waits.push(ms); clock += ms; },
    now: () => clock,
  });

  assert.deepEqual(waits, [65000, 25000]);
  assert.ok(waits.every(ms => ms <= MAX_PACE_MS));
  assert.equal(waits.reduce((sum, ms) => sum + ms, 0), 90000);
  assert.equal(callTimes[0].at, 10_000);
  assert.equal(callTimes[1].at, 100_000);
  assert.equal(res.questions.length, 10);
});

test('Long reset pacing Test 2: 120-second reset via rate state sleeps in bounded segments before full deadline', async t => {
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const material = { id: 'm_120s', title: 'Pacing120', pages: [{ ref: 'Page 1', text: '乙' }] };
  const waits = [];
  const callTimes = [];
  let clock = 50_000;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    callTimes.push({ op: input.operation, mode: input.mode || '', at: clock });
    if (input.operation === 'analyze_core') {
      return Response.json(coreBatch(input.source), {
        status: 200,
        headers: { 'x-study-rate-state': 'rt=0;lt=8000;rst=120000;rr=0;lr=30;rsr=119750' },
      });
    }
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source));
    return Response.json(practiceBatch(input.source));
  });

  await analyzeMaterial(c, material, () => {}, {
    wait: async ms => { waits.push(ms); clock += ms; },
    now: () => clock,
  });

  assert.ok(waits.length >= 2);
  assert.ok(waits.every(ms => ms > 0 && ms <= MAX_PACE_MS));
  assert.ok(waits.reduce((sum, ms) => sum + ms, 0) >= 120000);
  assert.ok(callTimes[1].at - callTimes[0].at >= 120000);
});

test('Long reset pacing Test 3: interrupted wait and repeated clicks preserve remaining deadline without premature send', async t => {
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const material = { id: 'm_int', title: 'PacingInterrupted', pages: [{ ref: 'Page 1', text: '丙' }] };
  const waits = [];
  const callTimes = [];
  let clock = 1_000;
  let segmentCalls = 0;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    callTimes.push({ op: input.operation, mode: input.mode || '', at: clock });
    if (input.operation === 'analyze_core') {
      return Response.json(coreBatch(input.source), { status: 200, headers: { 'x-study-pace-ms': '90000' } });
    }
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source));
    return Response.json(practiceBatch(input.source));
  });

  // Interrupt after the first 65s segment completes.
  await assert.rejects(
    analyzeMaterial(c, material, () => {}, {
      wait: async ms => {
        segmentCalls++;
        if (segmentCalls === 2) throw new Error('Wait interrupted');
        waits.push(ms);
        clock += ms;
      },
      now: () => clock,
    }),
    /Wait interrupted/,
  );
  assert.deepEqual(waits, [65000]);
  assert.equal(callTimes.length, 1);

  // Overlapping click while another attempt is actively waiting fails closed without bypassing.
  let releasePending;
  const pendingGate = new Promise(resolve => { releasePending = resolve; });
  const activeRun = analyzeMaterial(c, material, () => {}, {
    wait: async ms => {
      await pendingGate;
      waits.push(ms);
      clock += ms;
    },
    now: () => clock,
  });
  await Promise.resolve();
  await assert.rejects(
    analyzeMaterial(c, material, () => {}, {
      wait: async ms => { waits.push(ms); clock += ms; },
      now: () => clock,
    }),
    /already in progress/,
  );
  assert.equal(callTimes.length, 1);
  releasePending();
  const res = await activeRun;

  assert.deepEqual(waits, [65000, 25000]);
  assert.equal(callTimes[1].at, 91_000);
  assert.equal(res.questions.length, 10);
});

test('Long reset pacing Test 4: reset exceeding automatic-wait policy fails closed until deadline expires', async t => {
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const material = { id: 'm_long', title: 'PacingTooLong', pages: [{ ref: 'Page 1', text: '丁' }] };
  const waits = [];
  const calls = [];
  let clock = 20_000;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    calls.push(`${input.operation}:${input.mode || ''}:${clock}`);
    if (input.operation === 'analyze_core') {
      return Response.json(coreBatch(input.source), { status: 200, headers: { 'x-study-pace-ms': '600000' } });
    }
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source));
    return Response.json(practiceBatch(input.source));
  });

  // First attempt fails closed before sleeping when diagnostic would wait 600s (> MAX_AUTO_WAIT_MS).
  let firstErr;
  try {
    await analyzeMaterial(c, material, () => {}, { wait: async ms => { waits.push(ms); clock += ms; }, now: () => clock });
  } catch (err) {
    firstErr = err;
  }
  assert.equal(firstErr?.code, 'pace_wait_exceeded');
  assert.equal(firstErr?.deadlineAt, 620_000);
  assert.match(firstErr?.message || '', /automatic wait limit/i);
  assert.deepEqual(waits, []);
  assert.equal(calls.length, 1);

  // Manual retry 400s later (200s remaining, <= MAX_AUTO_WAIT_MS) still fails closed before deadline expires.
  clock = 420_000;
  await assert.rejects(
    analyzeMaterial(c, material, () => {}, { wait: async ms => { waits.push(ms); clock += ms; }, now: () => clock }),
    err => err.code === 'pace_wait_exceeded' && err.deadlineAt === 620_000 && /Try again after/.test(err.message),
  );
  assert.deepEqual(waits, []);
  assert.equal(calls.length, 1);

  // Manual retry after the 600s deadline expires succeeds cleanly.
  clock = 620_000;
  const res = await analyzeMaterial(c, material, () => {}, { wait: async ms => { waits.push(ms); clock += ms; }, now: () => clock });
  assert.deepEqual(waits, []);
  assert.equal(calls.length, 3);
  assert.equal(res.questions.length, 10);
});

test('Long reset pacing Test 5: malformed resets never produce immediate or negative delays and stay distinct from missing headers', async t => {
  assert.deepEqual(parseClientPaceHeader(null), { present: false, valid: true, ms: 0 });
  assert.deepEqual(parseClientPaceHeader('-500'), { present: true, valid: false, ms: 0 });
  assert.deepEqual(parseClientPaceHeader('bad'), { present: true, valid: false, ms: 0 });
  assert.equal(parseRateStateHeader('rt=bad'), null);
  assert.equal(parseRateStateHeader('rt=10;rt=20'), null);

  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const material = { id: 'm_bad', title: 'PacingBad', pages: [{ ref: 'Page 1', text: '戊' }] };
  const waits = [];
  let clock = 1_000;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') {
      return Response.json(coreBatch(input.source), {
        status: 200,
        headers: { 'x-study-pace-ms': '-900', 'x-study-rate-state': 'rt=invalid' },
      });
    }
    if (input.mode === 'diagnostic') {
      return Response.json(diagnosticBatch(input.source), {
        status: 200,
        headers: { 'x-study-pace-ms': 'not-a-number' },
      });
    }
    return Response.json(practiceBatch(input.source));
  });

  await analyzeMaterial(c, material, () => {}, {
    wait: async ms => { waits.push(ms); clock += ms; },
    now: () => clock,
  });

  assert.deepEqual(waits, [CONSERVATIVE_MALFORMED_HEADER_PACE_MS, CONSERVATIVE_MALFORMED_HEADER_PACE_MS]);
  assert.ok(waits.every(ms => ms > 0));
});

test('Long reset pacing Test 6: normal 15s, 30s, and 60s resets complete in one bounded segment', async t => {
  for (const paceMs of [15_000, 30_000, 60_000]) {
    const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
    const material = { id: `m_${paceMs}`, title: `Pacing_${paceMs}`, pages: [{ ref: 'Page 1', text: '己' }] };
    const waits = [];
    const callTimes = [];
    let clock = 10_000;

    t.mock.method(globalThis, 'fetch', async (_url, req) => {
      const input = JSON.parse(req.body);
      callTimes.push({ op: input.operation, at: clock });
      if (input.operation === 'analyze_core') {
        return Response.json(coreBatch(input.source), { status: 200, headers: { 'x-study-pace-ms': String(paceMs) } });
      }
      if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source));
      return Response.json(practiceBatch(input.source));
    });

    await analyzeMaterial(c, material, () => {}, {
      wait: async ms => { waits.push(ms); clock += ms; },
      now: () => clock,
    });
    assert.deepEqual(waits, [paceMs]);
    assert.equal(callTimes[1].at - callTimes[0].at, paceMs);
  }
});

test('Long reset pacing Test 7 & Test 8: sequential pipeline blocks analyze_practice for full 90s and preserves completed stage cache on interruption/policy block', async t => {
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const material = { id: 'm_seq', title: 'SeqCache', pages: [{ ref: 'Page 1', text: '庚' }] };
  const waits = [];
  const calls = [];
  let clock = 1_000;
  let diagCalls = 0;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    calls.push({ op: input.operation, mode: input.mode || '', at: clock });
    if (input.operation === 'analyze_core') {
      return Response.json(coreBatch(input.source), { status: 200 });
    }
    if (input.mode === 'diagnostic') {
      diagCalls++;
      if (diagCalls === 1) {
        return Response.json(
          { error: 'Rate limited', code: 'provider_rate_limit' },
          { status: 429, headers: { 'x-study-pace-ms': '90000' } },
        );
      }
      return Response.json(diagnosticBatch(input.source), {
        status: 200,
        headers: { 'x-study-pace-ms': '90000' },
      });
    }
    return Response.json(practiceBatch(input.source));
  });

  // Diagnostic fails with 90s rate limit; analyze_core stays cached and 90s pacing is stored.
  await assert.rejects(
    analyzeMaterial(c, material, () => {}, { wait: async ms => { waits.push(ms); clock += ms; }, now: () => clock }),
    /Rate limited/,
  );
  assert.equal(material.analysisCache.length, 1);

  // Retry waits full 90s (65s + 25s) using cached core, succeeds diagnostic (which returns another 90s reset),
  // then fails closed under a tighter 45s test policy or proceeds after full 90s.
  // First verify interruption before analyze_practice keeps both core + diagnostic cached:
  let waitCount = 0;
  await assert.rejects(
    analyzeMaterial(c, material, () => {}, {
      wait: async ms => {
        waitCount++;
        if (waitCount === 3) throw new Error('Paused before practice');
        waits.push(ms);
        clock += ms;
      },
      now: () => clock,
    }),
    /Paused before practice/,
  );
  assert.equal(material.analysisCache.length, 2);
  const diagAt = calls.find(x => x.op === 'questions' && x.mode === 'diagnostic' && x.at >= 91_000).at;
  assert.equal(diagAt, 91_000);

  // Manual resumption finishes remaining 90s wait without re-calling analyze_core or diagnostic!
  const beforeResumeCalls = calls.length;
  const completed = await analyzeMaterial(c, material, () => {}, {
    wait: async ms => { waits.push(ms); clock += ms; },
    now: () => clock,
  });
  const resumedCalls = calls.slice(beforeResumeCalls);
  assert.equal(resumedCalls.length, 1);
  assert.equal(resumedCalls[0].op, 'analyze_practice');
  assert.ok(resumedCalls[0].at - diagAt >= 90_000);
  assert.equal(completed.questions.length, 10);
});

test('Regression E: multi-chunk Chinese analyzeMaterial runs sequential stages, caches/resumes on failure, and produces 5 diagnostic + 5 practice modes per chunk', async t => {
  const p1 = '宏观经济政策需要财政与货币协同调节总需求，避免高赤字与过度紧缩并存。'.repeat(11);
  const p2 = '当市场利率上升时，政府发债融资可能产生挤出效应并抑制私人资本开支。'.repeat(11);
  const p3 = '汇率传导与跨境资本流动在开放经济体中放大外部金融周期的输入性波动。'.repeat(11);
  const p4 = '数字技术进步提升全要素生产率的同时，也对劳动技能再培训提出更高要求。'.repeat(11);
  const material = { id: 'm_zh4', title: 'MacroNotes', pages: [{ ref: 'Page 1', text: [p1, p2, p3, p4].join('\n\n') }] };
  const chunks = sourceChunks(material);
  assert.equal(chunks.length, 2);
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const trace = [];
  let failChunk2Practice = true;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    const chunkIdx = input.source[0].original.startsWith('宏观') ? 1 : 2;
    trace.push(`c${chunkIdx}:${input.operation}:${input.mode || ''}`);
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source, input.concepts, `c${chunkIdx}`));
    if (failChunk2Practice && chunkIdx === 2) {
      failChunk2Practice = false;
      return Response.json({ error: 'Transient 502' }, { status: 502 });
    }
    return Response.json(practiceBatch(input.source, `c${chunkIdx}`));
  });

  await assert.rejects(analyzeMaterial(c, material, () => {}), /Transient 502/);
  const beforeResume = trace.length;
  const completed = await analyzeMaterial(c, material, () => {});
  assert.deepEqual(trace.slice(0, beforeResume), [
    'c1:analyze_core:', 'c1:questions:diagnostic', 'c1:analyze_practice:',
    'c2:analyze_core:', 'c2:questions:diagnostic', 'c2:analyze_practice:',
  ]);
  assert.deepEqual(trace.slice(beforeResume), ['c2:analyze_practice:']);
  assert.equal(completed.sections.length, 2);
  assert.deepEqual(completed.sections.flatMap(s => s.paragraphs.map(p => p.original)), [p1, p2, p3, p4]);
  assert.equal(completed.questions.filter(q => q.mode === 'diagnostic').length, 10);
  const practiceQuestions = completed.questions.filter(q => q.mode !== 'diagnostic');
  assert.equal(practiceQuestions.length, 10);
  assert.deepEqual(
    [...new Set(practiceQuestions.map(q => q.mode))].sort(),
    ['independent', 'instructions', 'reading', 'review', 'terminology'],
  );
});

test('Regression G (client): temporary insufficient remaining tokens (remaining < demand <= limit) paces instead of failing', async t => {
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const material = { id: 'm_temp_wait', title: 'TempWait', pages: [{ ref: 'Page 1', text: '比较优势理论说明专业化分工提高总体福利。' }] };
  const waits = [];
  let clock = 5_000;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') {
      return Response.json(coreBatch(input.source), {
        status: 200,
        headers: { 'x-study-rate-state': 'rt=1200;lt=8000;rst=12000;rr=25;lr=100;rsr=2000' },
      });
    }
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source));
    return Response.json(practiceBatch(input.source));
  });

  const res = await analyzeMaterial(c, material, () => {}, {
    wait: async ms => { waits.push(ms); clock += ms; },
    now: () => clock,
  });
  assert.equal(waits.length, 1);
  assert.ok(waits[0] > 0 && waits[0] <= 12250);
  assert.equal(res.questions.length, 10);
});

test('Regression H (client): impossible single-request demand (demand > limit) fails closed immediately without sleeping or retrying', async t => {
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const m1 = { id: 'm_imp_server', title: 'ImpServer', pages: [{ ref: 'Page 1', text: '甲'.repeat(400) }] };
  const waits1 = [];
  let calls1 = 0;

  t.mock.method(globalThis, 'fetch', async () => {
    calls1++;
    return Response.json(
      { error: 'Too many tokens for a single request.', code: 'token_limit_exceeded' },
      { status: 422, headers: { 'x-study-pace-status': 'exceeds_limit', 'x-study-rate-state': 'rt=8000;lt=8000;rst=60000' } },
    );
  });

  await assert.rejects(
    analyzeMaterial(c, m1, () => {}, { wait: async ms => waits1.push(ms), now: () => 10_000 }),
    err => err.code === 'token_limit_exceeded',
  );
  assert.deepEqual(waits1, []);
  assert.equal(calls1, 1);

  const m2 = { id: 'm_imp_client', title: 'ImpClient', pages: [{ ref: 'Page 1', text: '乙'.repeat(200) }] };
  const waits2 = [];
  let calls2 = 0;
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    calls2++;
    const input = JSON.parse(req.body);
    assert.equal(input.operation, 'analyze_core');
    return Response.json(coreBatch(input.source), {
      status: 200,
      headers: { 'x-study-rate-state': 'rt=500;lt=2500;rst=45000;rr=10;lr=30;rsr=2000' },
    });
  });

  await assert.rejects(
    analyzeMaterial(c, m2, () => {}, { wait: async ms => waits2.push(ms), now: () => 20_000 }),
    err => err.code === 'token_limit_exceeded',
  );
  assert.deepEqual(waits2, []);
  assert.equal(calls2, 1);
});

test('Regression J: reset wait exceeding MAX_AUTO_WAIT_MS when demand <= limit fails closed without sleeping past policy cap', async t => {
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const material = { id: 'm_policy', title: 'PolicyCap', pages: [{ ref: 'Page 1', text: '丙' }] };
  const waits = [];
  let calls = 0;
  let clock = 1_000;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    calls++;
    const input = JSON.parse(req.body);
    assert.equal(input.operation, 'analyze_core');
    return Response.json(coreBatch(input.source), {
      status: 200,
      headers: { 'x-study-rate-state': 'rt=0;lt=8000;rst=550000;rr=20;lr=100;rsr=2000' },
    });
  });

  await assert.rejects(
    analyzeMaterial(c, material, () => {}, {
      wait: async ms => { waits.push(ms); clock += ms; },
      now: () => clock,
      maxAutoWaitMs: MAX_AUTO_WAIT_MS,
    }),
    err => err.code === 'pace_wait_exceeded',
  );
  assert.deepEqual(waits, []);
  assert.equal(calls, 1);
});

const EXACT_CONTROLLED_LIVE_TEST_01_NOTES = [
  '在现代微观经济学分析框架中，完全竞争市场在满足信息完全、产权明晰以及无交易摩擦等严格假设时，能够依托价格机制自发实现帕累托最优配置。然而，现实经济运行往往偏离上述理想条件，由此引发市场失灵与资源配置效率损失。外部性是造成市场均衡偏离社会最优水平的首要因素之一。所谓外部性，是指某一经济主体的生产或消费决策对第三方产生了未通过市场价格信号加以反映和补偿的直接影响。当这种影响表现为强加给社会的额外成本时，即构成负外部性，例如化工企业在制造产品过程中向河流排放废水却未承担下游渔业减产的损失。此时，企业的私人边际成本低于包含环境损害在内的社会边际成本，自发均衡产量往往高于社会最优产量，从而产生净福利无谓损失；反之，基础科学研究、技术创新溢出与传染病预防接种等正外部性活动，由于私人边际收益低于社会边际收益，市场自发供给水平往往显著低于社会合意规模。',
  '针对外部性造成的效率偏离，经济学文献提出了政府规制与市场化谈判两类经典治理路径。第一类是以庇古税为代表的直接价格干预机制：政府向产生负外部性的厂商按单位产出征收等于社会最优产量处边际外部损害的税额，使原本被忽视的外部成本内部化，从而引导企业按社会边际成本重新确定均衡产量；对于正外部性，政府则可通过等额庇古补贴激励社会收益的扩大。在多企业减排场景中，若各厂商的边际减排成本存在显著差异，相比统一行政标准，可交易排污许可证制度能够以更低的总成本实现既定排放上限。第二类路径源于科斯定理，该定理指出，只要初始产权界定清晰且各方的交易成本为零或足够低，无论产权最初归属于受损方还是施害方，当事人都能通过自愿协商达成帕累托有效率的配置结果。然而，在涉及众多分散居民的流域污染或大气治理中，谈判协调与履约监督的交易成本极高，致使纯私人协商难以替代公共政策干预。',
  '除外部性之外，公共品与公共资源领域的供给困境同样揭示了价格机制的内在局限。纯公共品同时具备非排他性与非竞争性两项核心属性：非排他性意味着一旦产品被生产出来，便无法以合理成本阻止未付费者进行消费；非竞争性则指在既定供给规模下，增加一名额外消费者所带来的边际成本为零，典型例证包括国防安全、基础气象预警以及灯塔导航服务。由于无法排斥未付费者获取收益，理性个体在面对公共品分摊时倾向于隐瞒真实支付意愿并采取搭便车行为，企图无偿享用他人出资的成果。如果完全依赖营利性私人企业供给纯公共品，厂商将无法收回固定成本，导致实际供给远低于所有个体边际替代率之和等于边际转换率的萨缪尔森条件。此外，具备非排他性但具有消费竞争性的公共池塘资源，如公海渔业与公共牧场，还容易因过度捕捞和过度放牧而陷入公地悲剧；而具备排他性但一定容量内非竞争性的俱乐部产品，则常采用会员费与拥挤定价实现有效供给。',
  '在信息不对称条件下，市场失灵还以逆向选择与道德风险两种形态广泛存在，并深刻影响金融与保险契约的设计。在合同签署之前的隐藏信息阶段，当卖方比买方掌握更多关于标的资产或自身风险特征的私有信息时，买方只能根据市场平均质量给出统一报价。这种均价定价会压低高质量卖方或低风险投保人的回报，迫使优质主体逐步退出市场，最终仅剩低质量商品或高风险群体留存交易，即构成逆向选择，二手车市场与商业医疗保险中常见的劣质驱逐优质现象正是其体现。而在交易达成之后，若受托方或被保险人的行动难以被委托方低成本地实时监督，受保护一方可能降低防范谨慎度并转向高风险行为，这便引发道德风险，例如足额投保后削减消防投入或高杠杆借款人将资金转入投机项目。为此，委托—代理理论强调通过信号传递、信息甄别以及免赔额、共同保险和绩效挂钩薪酬等激励相容契约，在风险分担与行为约束之间取得次优均衡，从而维持长期市场信用与配置效率。',
].join('\n\n');

test('Regression K (client): analyzeMaterial fails closed before sending analyze_practice when 5x450 CJK avoid exceeds provider token limit', async t => {
  const c = { subject: 'Economics', preferred: 'English', target: 'Chinese', terms: [] };
  const twoParaText = EXACT_CONTROLLED_LIVE_TEST_01_NOTES.split('\n\n').slice(0, 2).join('\n\n');
  const material = { id: 'm_cjk_avoid', title: '市场失灵节选', pages: [{ ref: 'Page 1', text: twoParaText }] };
  const sentOps = [];
  const longCjk = (label, ch) => `${label}：${ch.repeat(440)}`.slice(0, 450);

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    sentOps.push(input.operation === 'questions' ? `questions:${input.mode}` : input.operation);
    if (input.operation === 'analyze_core') {
      return Response.json(coreBatch(input.source, 2), {
        status: 200,
        headers: { 'x-study-rate-state': 'rt=7500;lt=8000;rst=5000;rr=28;lr=30;rsr=2000' },
      });
    }
    if (input.operation === 'questions' && input.mode === 'diagnostic') {
      const diag = diagnosticBatch(input.source, input.concepts);
      diag.questions = diag.questions.map((q, idx) => ({
        ...q,
        prompt: q.evidenceType === 'preferred-concept' ? `${q.prompt} ${idx}` : longCjk(`题${idx}`, '失'),
        passage: q.evidenceType === 'preferred-concept' ? q.passage : longCjk(`段${idx}`, '灵'),
        translatedPrompt: q.evidenceType === 'preferred-concept' ? `${q.prompt} ${idx}` : q.translatedPrompt,
        translatedPassage: q.evidenceType === 'preferred-concept' ? q.passage : `Translated passage ${idx}`,
      }));
      return Response.json(diag, {
        status: 200,
        headers: { 'x-study-rate-state': 'rt=7500;lt=8000;rst=5000;rr=27;lr=30;rsr=2000' },
      });
    }
    throw new Error(`Unexpected operation ${input.operation}`);
  });

  await assert.rejects(
    analyzeMaterial(c, material, () => {}, { wait: async () => {}, now: () => 10_000 }),
    err => err.code === 'token_limit_exceeded' && err.tokenBudget?.limitTokens === 8000 && err.tokenBudget?.effectiveDemand > 8000,
  );
  assert.deepEqual(sentOps, ['analyze_core', 'questions:diagnostic']);
  assert.equal(material.analysisCache.length, 2, 'completed core and diagnostic stages stay cached without truncating source');
});

test('Regression L (legacy migration + exact 1,531-char Chinese Economics fixture): re-analyzing 4-paragraph old section into 2 adaptive chunks preserves progress, remaps sections, and stays idempotent', async t => {
  assert.equal(EXACT_CONTROLLED_LIVE_TEST_01_NOTES.length, 1531);
  const pages = EXACT_CONTROLLED_LIVE_TEST_01_NOTES.split('\n\n').map((text, idx) => ({ ref: `Page ${idx + 1}`, text }));
  const m1 = {
    id: 'm1',
    title: '市场失灵：外部性、公共品与信息不对称',
    pages,
    processed: false,
    analysisCache: [
      { key: JSON.stringify(['dual-mastery-2', '市场失灵：外部性、公共品与信息不对称', 'Economics', 'English', 'Chinese', pages]), result: { stale: true } },
    ],
  };
  const m2 = {
    id: 'm2',
    title: 'Unrelated Micro Notes',
    pages: [{ ref: 'Page 1', text: 'Consumer surplus measures net buyer benefit.' }],
    processed: true,
  };
  const expectedChunks = sourceChunks(m1);
  assert.equal(expectedChunks.length, 2);
  assert.deepEqual(expectedChunks.map(ch => ch.length), [2, 2]);
  assert.deepEqual(expectedChunks.flat().map(p => p.original), pages.map(p => p.text));

  const legacySection = {
    id: 'sec-old',
    materialId: 'm1',
    title: '市场失灵（旧分段）',
    ref: '市场失灵：外部性、公共品与信息不对称 · Page 1',
    paragraphs: expectedChunks.flat().map(p => ({ ...p, translation: 'Old bilingual draft' })),
  };
  const unrelatedSection = {
    id: 'sec-other',
    materialId: 'm2',
    title: 'Unrelated Micro Notes (1)',
    ref: 'Unrelated Micro Notes · Page 1',
    paragraphs: [{ ref: 'Unrelated Micro Notes · Page 1', original: 'Consumer surplus measures net buyer benefit.', translation: '' }],
  };
  const legacyTerm = {
    id: 'term-old-1',
    materialId: 'm1',
    original: '外',
    translation: 'Term 1',
    definition: 'Meaning 1',
    example: '外',
    ref: expectedChunks[0][0].ref,
    record: {
      encounters: 4,
      requests: 1,
      independent: 2,
      assisted: 0,
      incorrect: 0,
      streak: [{ questionId: 'q-old-1', session: 's1' }, { questionId: 'q-old-1b', session: 's2' }],
      lastReview: 1000,
      nextReview: 2000,
      status: 'Developing independence',
    },
  };
  const unrelatedTerm = {
    id: 'term-other',
    materialId: 'm2',
    original: 'Consumer',
    translation: 'Consumer',
    definition: 'Buyer',
    example: 'Consumer',
    ref: 'Unrelated Micro Notes · Page 1',
  };
  const legacyConcept = {
    id: 'con-old-1',
    materialId: 'm1',
    title: 'Concept 1',
    preferredTitle: 'Concept 1',
    targetTitle: 'Target Concept 1',
    definition: 'Old definition 1',
    sourceExcerpt: { sectionId: 'sec-old' },
    sourceRefs: [expectedChunks[0][0].ref],
    termIds: ['term-old-1'],
    prerequisiteIds: [],
  };
  const unrelatedConcept = {
    id: 'con-other',
    materialId: 'm2',
    title: 'Consumer surplus',
    preferredTitle: 'Consumer surplus',
    targetTitle: 'Consumer surplus',
    definition: 'Net buyer gain',
    sourceExcerpt: { sectionId: 'sec-other' },
    sourceRefs: ['Unrelated Micro Notes · Page 1'],
    termIds: ['term-other'],
    prerequisiteIds: [],
  };
  const legacyQuestionChunk1 = {
    id: 'q-old-1',
    materialId: 'm1',
    mode: 'diagnostic',
    conceptId: 'con-old-1',
    termIds: ['term-old-1'],
    assessedTermIds: ['term-old-1'],
    ref: expectedChunks[0][0].ref,
    difficulty: 'Introductory',
    evidenceType: 'target-terminology',
    prompt: 'Legacy page 1 question?',
    translatedPrompt: 'Legacy page 1 question?',
    passage: '',
    translatedPassage: '',
    options: ['A', 'B', 'C'],
    translatedOptions: ['A', 'B', 'C'],
    correctIndex: 0,
    explanation: 'Legacy explanation 1.',
    sourceExcerpt: { sectionId: 'sec-old' },
  };
  const legacyQuestionChunk2 = {
    id: 'q-old-3',
    materialId: 'm1',
    mode: 'reading',
    conceptId: 'con-old-1',
    termIds: ['term-old-1'],
    assessedTermIds: ['term-old-1'],
    ref: expectedChunks[1][0].ref,
    difficulty: 'Introductory',
    evidenceType: 'target-comprehension',
    prompt: 'Legacy page 3 question?',
    translatedPrompt: 'Legacy page 3 question?',
    passage: 'Legacy page 3 passage.',
    translatedPassage: 'Legacy page 3 passage.',
    options: ['A', 'B', 'C'],
    translatedOptions: ['A', 'B', 'C'],
    correctIndex: 1,
    explanation: 'Legacy explanation 3.',
    sourceExcerpt: { sectionId: 'sec-old' },
  };
  const unrelatedQuestion = {
    id: 'q-other',
    materialId: 'm2',
    mode: 'diagnostic',
    conceptId: 'con-other',
    termIds: ['term-other'],
    assessedTermIds: ['term-other'],
    ref: 'Unrelated Micro Notes · Page 1',
    difficulty: 'Introductory',
    evidenceType: 'target-terminology',
    prompt: 'Unrelated question?',
    translatedPrompt: 'Unrelated question?',
    passage: '',
    translatedPassage: '',
    options: ['A', 'B', 'C'],
    translatedOptions: ['A', 'B', 'C'],
    correctIndex: 0,
    explanation: 'Unrelated explanation.',
    sourceExcerpt: { sectionId: 'sec-other' },
  };

  const course = {
    id: 'course-legacy',
    name: 'Microeconomics',
    subject: 'Economics',
    preferred: 'English',
    target: 'Chinese',
    description: '',
    objective: 'Master market failures',
    confidence: '',
    sample: false,
    objectives: ['Unrelated objective'],
    materials: [m1, m2],
    sections: [legacySection, unrelatedSection],
    concepts: [legacyConcept, unrelatedConcept],
    terms: [legacyTerm, unrelatedTerm],
    questions: [legacyQuestionChunk1, legacyQuestionChunk2, unrelatedQuestion],
  };
  const attempts = [
    {
      courseId: course.id,
      questionId: 'q-old-1',
      conceptId: 'con-old-1',
      termIds: ['term-old-1'],
      assessedTermIds: ['term-old-1'],
      session: 's1',
      mode: 'diagnostic',
      question: legacyQuestionChunk1.prompt,
      assistance: 0,
      first: true,
      correct: true,
      skill: 'target-terminology',
      language: 'Chinese',
      at: 1000,
    },
    {
      courseId: course.id,
      questionId: 'q-other',
      conceptId: 'con-other',
      termIds: ['term-other'],
      assessedTermIds: ['term-other'],
      session: 's1',
      mode: 'diagnostic',
      question: unrelatedQuestion.prompt,
      assistance: 0,
      first: true,
      correct: true,
      skill: 'target-terminology',
      language: 'Chinese',
      at: 1100,
    },
  ];

  let fetchCalls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    fetchCalls++;
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') {
      assert.ok(input.source.length === 2, 'adaptive chunking splits 4 paragraphs into 2 chunks of 2');
      const core = coreBatch(input.source, 1);
      // Match first chunk's first term to legacyTerm so term progress & concept ID continuity are exercised.
      core.terms[0] = { ...core.terms[0], original: '外', translation: 'Term 1', definition: 'Meaning 1', example: '外' };
      return Response.json(core);
    }
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source, input.concepts));
    if (input.mode === 'analyze_practice' || input.operation === 'analyze_practice') return Response.json(practiceBatch(input.source, input.source[0].ref));
    throw new Error(`Unexpected operation ${input.operation}`);
  });

  // First re-analysis splits 1 old section into 2 chunks.
  const firstResult = await analyzeMaterial(course, m1, () => {});
  assert.equal(fetchCalls, 6);
  applyMaterialAnalysis(course, m1, firstResult);

  // 1. No paragraphs lost & old section replaced by 2 chunks, unrelated section preserved.
  const m1Sections = course.sections.filter(s => s.materialId === 'm1');
  assert.equal(m1Sections.length, 2);
  assert.deepEqual(m1Sections.flatMap(s => s.paragraphs.map(p => p.original)), pages.map(p => p.text));
  assert.equal(course.sections.some(s => s.id === 'sec-old'), false);
  assert.ok(course.sections.some(s => s.id === 'sec-other'));

  // 2. No concepts reference nonexistent sections & no orphaned questions exist.
  const sectionIds = new Set(course.sections.map(s => s.id));
  const conceptIds = new Set(course.concepts.map(x => x.id));
  for (const con of course.concepts) {
    assert.ok(sectionIds.has(con.sourceExcerpt?.sectionId), `concept ${con.id} references valid section`);
    assert.ok(learningExcerptSection(course, con), `learningExcerptSection resolves for ${con.id}`);
  }
  for (const q of course.questions) {
    assert.ok(sectionIds.has(q.sourceExcerpt?.sectionId), `question ${q.id} references valid section`);
    assert.ok(conceptIds.has(q.conceptId), `question ${q.id} references valid concept`);
    assert.ok(questionContext(course, q).source.length > 0, `questionContext resolves for ${q.id}`);
  }

  // 3. Page 1 and Page 3 legacy questions remapped to their respective chunks, and user progress + unrelated course data preserved.
  assert.equal(course.questions.find(q => q.id === 'q-old-1').sourceExcerpt.sectionId, m1Sections[0].id);
  assert.equal(course.questions.find(q => q.id === 'q-old-3').sourceExcerpt.sectionId, m1Sections[1].id);
  assert.equal(course.terms.find(t => t.id === 'term-old-1').record.status, 'Developing independence');
  assert.equal(course.questions.find(q => q.id === 'q-other').sourceExcerpt.sectionId, 'sec-other');
  assert.equal(course.concepts.find(x => x.id === 'con-other').sourceExcerpt.sectionId, 'sec-other');
  assert.equal(conceptEvidence(course, course.concepts.find(x => x.id === 'con-old-1'), attempts).language.total, 1);

  // 4. Stale cache cleared on completion.
  assert.equal(m1.processed, true);
  assert.equal(m1.analysisCache, undefined);

  // 5. Repeated analysis is strictly idempotent (zero duplicate sections, concepts, terms, questions, or objectives).
  const snapshotBeforeRepeat = {
    sections: course.sections.length,
    concepts: course.concepts.length,
    terms: course.terms.length,
    questions: course.questions.length,
    objectives: course.objectives.length,
  };
  const repeatResult = await analyzeMaterial(course, m1, () => {});
  applyMaterialAnalysis(course, m1, repeatResult);
  assert.deepEqual(
    {
      sections: course.sections.length,
      concepts: course.concepts.length,
      terms: course.terms.length,
      questions: course.questions.length,
      objectives: course.objectives.length,
    },
    snapshotBeforeRepeat,
  );
  assert.deepEqual(course.sections.filter(s => s.materialId === 'm1').map(s => s.id), m1Sections.map(s => s.id));

  // 6. Backup migration also repairs stale sourceExcerpt.sectionId when matching materialId sections exist.
  const brokenBackup = JSON.parse(JSON.stringify({ ...blank(), courses: [course], attempts, active: course.id }));
  brokenBackup.courses[0].questions.find(q => q.id === 'q-old-3').sourceExcerpt = { sectionId: 'sec-old' };
  brokenBackup.courses[0].concepts.find(x => x.id === 'con-old-1').sourceExcerpt = { sectionId: 'sec-old' };
  const restored = validateBackup(brokenBackup);
  assert.equal(restored.courses[0].questions.find(q => q.id === 'q-old-3').sourceExcerpt.sectionId, m1Sections[1].id);
  assert.equal(restored.courses[0].concepts.find(x => x.id === 'con-old-1').sourceExcerpt.sectionId, m1Sections[0].id);
});

test('study client maps provider_http json_validate_failed and non-JSON 502 responses without blaming server config or connection', async t => {
  const c = { subject: 'Physics', preferred: 'English', target: 'Vietnamese' };
  const payload = {
    operation: 'lookup',
    term: 'va chạm',
    context: 'Trong cơ học, va chạm đàn hồi bảo toàn động lượng.',
    termOffset: 13,
    segmentId: 'phys-1:0',
    sourceTitle: 'Cơ học',
    sourceRef: 'Cơ học · Page 1',
  };

  t.mock.method(globalThis, 'fetch', async () => Response.json(
    {
      error: 'The AI provider returned invalidly structured output for this request. Try again.',
      code: 'provider_http',
    },
    {
      status: 502,
      headers: {
        'x-study-provider-error': 'json_validate_failed',
        'x-study-pace-ms': '2000',
      },
    },
  ));

  await assert.rejects(
    study(c, payload),
    err => {
      assert.equal(err.code, 'provider_http');
      assert.equal(err.providerErrorCode, 'json_validate_failed');
      assert.equal(err.status, 502);
      assert.match(err.message, /invalidly structured output/i);
      assert.doesNotMatch(err.message, /server configuration/i);
      return true;
    },
  );

  t.mock.method(globalThis, 'fetch', async () => new Response('<html>Bad Gateway</html>', { status: 502 }));
  await assert.rejects(
    study(c, payload),
    err => {
      assert.equal(err.status, 502);
      assert.match(err.message, /AI service could not complete this request/i);
      assert.doesNotMatch(err.message, /Check your connection/i);
      return true;
    },
  );
});

test('cross-operation client guard: analyzeMaterial pacing and stage cache never interfere with contextual lookup', async t => {
  const original = 'Trong cơ học, va chạm đàn hồi bảo toàn cả động lượng và động năng của hệ hai vật.';
  const material = { id: 'm-phys', title: 'Cơ học', pages: [{ ref: 'Page 1', text: original }] };
  const course = {
    id: 'c-phys',
    title: 'Physics',
    subject: 'Physics',
    preferred: 'English',
    target: 'Vietnamese',
    materials: [material],
    sections: rawSections(material),
    concepts: [],
    terms: [],
    questions: [],
    objectives: [],
  };
  const sectionRef = course.sections[0].paragraphs[0].ref;
  const termObj = {
    id: 't1',
    original: 'va chạm',
    translation: 'collision',
    definition: 'Interaction exchanging momentum.',
    example: 'Trong cơ học, va chạm đàn hồi bảo toàn động lượng.',
    ref: sectionRef,
  };
  const conceptObj = {
    id: 'c1',
    title: 'Elastic collision',
    preferredTitle: 'Elastic collision',
    targetTitle: 'Va chạm đàn hồi',
    definition: 'Collision conserving momentum and kinetic energy.',
    sourceRefs: [sectionRef],
    termIds: ['t1'],
    prerequisiteIds: [],
  };
  const diagQ = (evidenceType, i) => ({
    mode: 'diagnostic',
    conceptId: 'c1',
    termIds: ['t1'],
    assessedTermIds: evidenceType === 'preferred-concept' ? [] : ['t1'],
    ref: sectionRef,
    difficulty: 'Introductory',
    prompt: evidenceType === 'preferred-concept' ? `Preferred prompt ${i}?` : `Câu hỏi ${i}?`,
    translatedPrompt: evidenceType === 'preferred-concept' ? `Preferred prompt ${i}?` : `Question ${i}?`,
    passage: '',
    translatedPassage: '',
    options: evidenceType === 'preferred-concept' ? ['Option A', 'Option B', 'Option C'] : ['Phương án A', 'Phương án B', 'Phương án C'],
    translatedOptions: ['Option A', 'Option B', 'Option C'],
    correctIndex: 0,
    explanation: 'Option A follows conservation laws.',
    evidenceType,
    transferMode: null,
    rubric: null,
  });
  const practiceQ = (mode, evidenceType) => ({
    ...diagQ(evidenceType ?? 'target-application', mode),
    mode,
    evidenceType,
    assessedTermIds: ['t1'],
    passage: mode === 'reading' ? original : '',
    translatedPassage: mode === 'reading' ? 'In mechanics, elastic collision conserves momentum and kinetic energy.' : '',
  });
  const sentOperations = [];

  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    const req = JSON.parse(opts.body);
    sentOperations.push(req);
    const paceHeaders = {
      'x-study-pace-ms': '1',
      'x-study-rate-state': 'rt=6000;lt=8000;rst=500;rr=8;lr=100;rsr=500',
    };
    if (req.operation === 'analyze_core') {
      return Response.json({
        translations: [{ title: 'Mechanics', translation: 'In mechanics, an elastic collision conserves both momentum and kinetic energy.', uncertainty: '' }],
        objectives: ['Understand elastic collisions.'],
        concepts: [conceptObj],
        terms: [termObj],
      }, { headers: paceHeaders });
    }
    if (req.operation === 'questions' && req.mode === 'diagnostic') {
      return Response.json({ questions: DIAG_STAGES.map((stage, i) => diagQ(stage, i)) }, { headers: paceHeaders });
    }
    if (req.operation === 'analyze_practice') {
      return Response.json({
        questions: [
          practiceQ('terminology', 'target-terminology'),
          practiceQ('reading', 'target-comprehension'),
          practiceQ('instructions', 'target-comprehension'),
          practiceQ('independent', 'target-application'),
          practiceQ('review', null),
        ],
      }, { headers: paceHeaders });
    }
    assert.equal(req.operation, 'lookup');
    assert.equal(Object.hasOwn(req, 'mode'), false);
    assert.equal(Object.hasOwn(req, 'concepts'), false);
    assert.equal(Object.hasOwn(req, 'avoid'), false);
    assert.equal(req.context.slice(req.termOffset, req.termOffset + req.term.length), 'va chạm');
    return Response.json({
      term: 'va chạm',
      originalLanguage: 'Vietnamese',
      originalContext: req.context,
      equivalent: 'collision',
      meaning: 'An interaction between bodies in which momentum is exchanged.',
      explanation: 'In an elastic collision, both total momentum and kinetic energy are conserved.',
      sense: 'academic',
      relatedTerms: ['động lượng', 'động năng'],
      segmentId: req.segmentId,
      sourceRef: req.sourceRef,
    });
  });

  const analyzed = await analyzeMaterial(course, material, () => {});
  applyMaterialAnalysis(course, material, analyzed);

  const lookup = lookupContext(course, course.sections[0], 0, 'va chạm');
  assert.ok(lookup);
  const rawLookup = await study(course, lookup.request);
  const checked = checkedLookup(rawLookup, lookup.request, course.target);
  assert.equal(checked.equivalent, 'collision');
  assert.deepEqual(checked.relatedTerms, ['động lượng', 'động năng']);
  assert.deepEqual(sentOperations.map(r => r.operation), ['analyze_core', 'questions', 'analyze_practice', 'lookup']);
});

test('analyzeMaterial and applyMaterialAnalysis support sparse 0-term and partial degraded analyze_core outputs end-to-end', async (t) => {
  const { validateBackup } = await import('../src/store.js');

  const buildQuestions = (source, concepts, terms, modeTag) => {
    const ref = source[0].ref;
    const conceptId = concepts[0].id;
    const termIds = terms.map(x => x.id);
    const makeItem = (mode, evidenceType, idx) => {
      const preferred = evidenceType === 'preferred-concept';
      const assessedTermIds = preferred ? [] : (termIds.length ? [termIds[0]] : []);
      return {
        mode,
        conceptId,
        termIds,
        assessedTermIds,
        ref,
        difficulty: 'Introductory',
        prompt: preferred ? `Preferred prompt ${modeTag} ${idx}?` : `Pregunta ${modeTag} ${idx}?`,
        translatedPrompt: preferred ? `Preferred prompt ${modeTag} ${idx}?` : `English prompt ${modeTag} ${idx}?`,
        passage: mode === 'reading' ? 'Un pasaje breve de historia.' : '',
        translatedPassage: mode === 'reading' ? 'A brief history passage.' : '',
        options: preferred ? ['Opt A', 'Opt B', 'Opt C'] : ['Opción A', 'Opción B', 'Opción C'],
        translatedOptions: ['Opt A', 'Opt B', 'Opt C'],
        correctIndex: 0,
        explanation: 'Supported by the excerpt.',
        evidenceType,
        transferMode: null,
        rubric: null,
      };
    };
    if (modeTag === 'diag') {
      return {
        questions: [
          makeItem('diagnostic', 'preferred-concept', 1),
          makeItem('diagnostic', 'preferred-concept', 2),
          makeItem('diagnostic', 'target-terminology', 3),
          makeItem('diagnostic', 'target-comprehension', 4),
          makeItem('diagnostic', 'target-application', 5),
        ],
      };
    }
    return {
      questions: [
        makeItem('terminology', 'target-terminology', 1),
        makeItem('reading', 'target-comprehension', 2),
        makeItem('instructions', 'target-comprehension', 3),
        makeItem('independent', 'target-application', 4),
        makeItem('review', null, 5),
      ],
    };
  };

  // 1. Sparse material (0 terms returned) completes cleanly and passes backup validation
  const sparseCourse = { id: 'c_sparse', name: 'History', subject: 'History', preferred: 'English', target: 'Spanish', description: 'History reading', objective: 'Read history sources', confidence: 'Developing', sample: false, materials: [], sections: [], concepts: [], terms: [], questions: [], objectives: [] };
  const sparseMat = { id: 'm_sparse', title: 'Chronicle', pages: [{ ref: 'Chronicle · p. 1', text: 'En la primavera siguiente las delegaciones regresaron sin firmar acuerdos nuevos.' }], processed: false };
  sparseCourse.materials.push(sparseMat);

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') {
      return Response.json({
        completeness: 'complete',
        translations: [{ title: 'Return without agreement', translation: 'The following spring the delegations returned without signing new agreements.', uncertainty: '' }],
        objectives: ['Summarize the outcome of the spring delegations.'],
        concepts: [{ id: 'c1', title: 'Stalled Diplomacy', preferredTitle: 'Stalled Diplomacy', targetTitle: 'Diplomacia estancada', definition: 'Delegations returned without new agreements.', sourceRefs: [input.source[0].ref], termIds: [], prerequisiteIds: [] }],
        terms: [],
      });
    }
    if (input.mode === 'diagnostic') return Response.json(buildQuestions(input.source, input.concepts, input.terms, 'diag'));
    return Response.json(buildQuestions(input.source, input.concepts, input.terms, 'prac'));
  });

  const sparseResult = await analyzeMaterial(sparseCourse, sparseMat);
  assert.equal(sparseResult.completeness, 'complete');
  assert.equal(sparseResult.terms.length, 0);
  assert.equal(sparseResult.concepts.length, 1);
  assert.equal(sparseResult.questions.length, 10);
  applyMaterialAnalysis(sparseCourse, sparseMat, sparseResult);
  assert.equal(sparseMat.processed, true);
  assert.equal(sparseMat.analysisStatus, 'complete');
  assert.equal(sparseMat.glossaryEmpty, true);
  assert.equal(Object.hasOwn(sparseMat, 'analysisNote'), false);

  // 2. Partial analyze_core result preserves partial metadata across retry cache and updates material status
  const partialCourse = { id: 'c_partial', name: 'Law', subject: 'Law', preferred: 'English', target: 'Spanish', description: 'Law reading', objective: 'Read legal texts', confidence: 'Developing', sample: false, materials: [], sections: [], concepts: [], terms: [], questions: [], objectives: [] };
  const partialMat = { id: 'm_partial', title: 'Statute', pages: [{ ref: 'Statute · Art. 1', text: 'La buena fe contractual obliga a las partes durante toda la ejecución.' }], processed: false };
  partialCourse.materials.push(partialMat);

  let failDiagOnce = true;
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') {
      return Response.json({
        completeness: 'partial',
        degradation: { status: 'partial', keptTerms: 1, discardedTerms: 1, reasons: ['ungrounded_term'] },
        translations: [{ title: 'Contractual good faith', translation: 'Contractual good faith binds the parties throughout performance.', uncertainty: '' }],
        objectives: ['Apply contractual good faith across performance.'],
        concepts: [{ id: 'c1', title: 'Good Faith', preferredTitle: 'Good Faith', targetTitle: 'Buena fe contractual', definition: 'Ongoing duty of good faith during performance.', sourceRefs: [input.source[0].ref], termIds: ['t1'], prerequisiteIds: [] }],
        terms: [{ id: 't1', original: 'buena fe contractual', translation: 'contractual good faith', definition: 'Duty of honest performance.', example: 'La buena fe contractual rige el acuerdo.', ref: input.source[0].ref }],
      });
    }
    if (input.mode === 'diagnostic') {
      if (failDiagOnce) {
        failDiagOnce = false;
        return Response.json({ error: 'Temporary failure' }, { status: 502 });
      }
      return Response.json(buildQuestions(input.source, input.concepts, input.terms, 'diag'));
    }
    return Response.json(buildQuestions(input.source, input.concepts, input.terms, 'prac'));
  });

  await assert.rejects(() => analyzeMaterial(partialCourse, partialMat), /Temporary failure/);
  const resumedResult = await analyzeMaterial(partialCourse, partialMat);
  assert.equal(resumedResult.completeness, 'partial');
  assert.deepEqual(resumedResult.analysisMeta, {
    completeness: 'partial',
    droppedTerms: 1,
    keptTerms: 1,
    reasons: ['ungrounded_term'],
    emptyGlossaryChunks: 0,
    totalChunks: 1,
  });
  applyMaterialAnalysis(partialCourse, partialMat, resumedResult);
  assert.equal(partialMat.processed, true);
  assert.equal(partialMat.analysisStatus, 'partial');
  assert.equal(partialMat.glossaryEmpty, false);
  assert.deepEqual(partialMat.analysisNote, { droppedTerms: 1, keptTerms: 1, reasons: ['ungrounded_term'] });

  const backupCheck = validateBackup({
    version: 2,
    active: sparseCourse.id,
    courses: [sparseCourse, partialCourse],
    attempts: [],
    profile: { name: 'Learner', intervals: [1, 3, 7] },
  });
  assert.equal(backupCheck.courses.length, 2);
});

test('stage validation failures preserve validated core and resume only missing assessment stages', async t => {
  const makeCourse = id => ({ id, name: 'History', subject: 'History', preferred: 'English', target: 'Japanese', description: 'History reading', objective: 'Read history sources', confidence: 'Developing', sample: false, terms: [], concepts: [], questions: [], sections: [], objectives: [] });
  const makeMaterial = id => ({ id, title: 'Notes', pages: [{ ref: `${id} · Page 1`, text: '甲についての短い説明です。' }], processed: false });
  const validationFailure = code => Response.json({ error: 'The AI returned incomplete study material.', code }, { status: 502, headers: { 'x-study-validation-code': code } });

  const diagnosticCourse = makeCourse('c_stage_diag');
  const diagnosticMaterial = makeMaterial('m_stage_diag');
  diagnosticCourse.materials = [diagnosticMaterial];
  let diagnosticFailure = true;
  const diagnosticTrace = [];
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    diagnosticTrace.push(input.operation);
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
    if (input.mode === 'diagnostic' && diagnosticFailure) {
      diagnosticFailure = false;
      return validationFailure('diagnostic_difficulty');
    }
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source, input.concepts));
    return Response.json(practiceBatch(input.source));
  });

  const partialDiagnostic = await analyzeMaterial(diagnosticCourse, diagnosticMaterial);
  assert.equal(partialDiagnostic.completeness, 'partial');
  assert.equal(partialDiagnostic.questions.length, 5, 'practice questions remain usable when diagnostic validation fails');
  assert.deepEqual(partialDiagnostic.analysisMeta.missingStages, { diagnostic: 1, practice: 0, reasons: ['diagnostic_difficulty'] });
  applyMaterialAnalysis(diagnosticCourse, diagnosticMaterial, partialDiagnostic);
  assert.equal(diagnosticMaterial.processed, true);
  assert.equal(diagnosticMaterial.missingStages.diagnostic, true);
  assert.equal(diagnosticMaterial.missingStages.practice, false);
  assert.equal(diagnosticCourse.questions.length, 5);

  const resumedDiagnostic = await analyzeMaterial(diagnosticCourse, diagnosticMaterial);
  applyMaterialAnalysis(diagnosticCourse, diagnosticMaterial, resumedDiagnostic);
  assert.equal(resumedDiagnostic.completeness, 'complete');
  assert.equal(diagnosticMaterial.missingStages, undefined);
  assert.equal(diagnosticCourse.questions.length, 10, 'resume adds diagnostic questions without duplicates');
  assert.deepEqual(diagnosticTrace, ['analyze_core', 'questions', 'analyze_practice', 'questions']);

  const practiceCourse = makeCourse('c_stage_practice');
  const practiceMaterial = makeMaterial('m_stage_practice');
  practiceCourse.materials = [practiceMaterial];
  let practiceFailure = true;
  const practiceTrace = [];
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    practiceTrace.push(input.operation);
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
    if (input.mode === 'diagnostic') return Response.json(diagnosticBatch(input.source, input.concepts));
    if (practiceFailure) {
      practiceFailure = false;
      return validationFailure('practice_coverage');
    }
    return Response.json(practiceBatch(input.source));
  });

  const partialPractice = await analyzeMaterial(practiceCourse, practiceMaterial);
  assert.equal(partialPractice.completeness, 'partial');
  assert.equal(partialPractice.questions.length, 5, 'validated diagnostic questions remain usable when practice fails');
  assert.deepEqual(partialPractice.analysisMeta.missingStages, { diagnostic: 0, practice: 1, reasons: ['practice_coverage'] });
  applyMaterialAnalysis(practiceCourse, practiceMaterial, partialPractice);
  assert.equal(practiceMaterial.missingStages.practice, true);
  assert.equal(practiceCourse.questions.length, 5);

  const resumedPractice = await analyzeMaterial(practiceCourse, practiceMaterial);
  applyMaterialAnalysis(practiceCourse, practiceMaterial, resumedPractice);
  assert.equal(resumedPractice.completeness, 'complete');
  assert.equal(practiceMaterial.missingStages, undefined);
  assert.equal(practiceCourse.questions.length, 10, 'resume adds practice questions without duplicating diagnostics');
  assert.deepEqual(practiceTrace, ['analyze_core', 'questions', 'analyze_practice', 'analyze_practice']);

  // Both diagnostic and practice failing validation still preserves validated core and passes backup validation
  const coreOnlyCourse = makeCourse('c_stage_core_only');
  const coreOnlyMaterial = makeMaterial('m_stage_core_only');
  coreOnlyCourse.materials = [coreOnlyMaterial];
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
    return validationFailure('output_validation');
  });
  const coreOnlyResult = await analyzeMaterial(coreOnlyCourse, coreOnlyMaterial);
  applyMaterialAnalysis(coreOnlyCourse, coreOnlyMaterial, coreOnlyResult);
  assert.equal(coreOnlyMaterial.processed, true);
  assert.equal(coreOnlyMaterial.analysisStatus, 'partial');
  assert.equal(coreOnlyMaterial.missingStages.diagnostic, true);
  assert.equal(coreOnlyMaterial.missingStages.practice, true);
  assert.equal(coreOnlyCourse.sections.length, 1);
  assert.equal(coreOnlyCourse.concepts.length, 1);
  assert.equal(coreOnlyCourse.terms.length, 1);
  assert.equal(coreOnlyCourse.questions.length, 0);
  const ev = conceptEvidence(coreOnlyCourse, coreOnlyCourse.concepts[0], []);
  assert.equal(ev.knowledge.status, 'Not assessed');
  assert.equal(ev.language.status, 'Not assessed');
  assert.equal(ev.gap, 'Insufficient Evidence');
  const ready = readiness([ev]);
  assert.equal(ready.assessed, 0);
  assert.equal(ready.insufficient, 1);
  assert.equal(validateBackup({ version: 2, active: coreOnlyCourse.id, courses: [coreOnlyCourse], attempts: [], profile: { name: 'Learner', intervals: [1, 3, 7] } }).courses.length, 1);

  // Existing learner term record survives partial failure and subsequent stage resume
  coreOnlyCourse.terms[0].record = { encounters: 1, requests: 0, independent: 1, assisted: 0, incorrect: 0, streak: [true], lastReview: null, nextReview: null, status: 'Developing' };
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (input.operation === 'questions') return Response.json(diagnosticBatch(input.source, input.concepts));
    if (input.operation === 'analyze_practice') return Response.json(practiceBatch(input.source));
    throw new Error(`Unexpected replay of ${input.operation}`);
  });
  const resumedCoreOnly = await analyzeMaterial(coreOnlyCourse, coreOnlyMaterial);
  applyMaterialAnalysis(coreOnlyCourse, coreOnlyMaterial, resumedCoreOnly);
  assert.equal(coreOnlyCourse.terms.length, 1);
  assert.equal(coreOnlyCourse.terms[0].record.independent, 1);
  assert.equal(coreOnlyCourse.terms[0].record.status, 'Developing');
  assert.equal(coreOnlyCourse.questions.length, 10);

  // Quota, auth, rate-limit, timeout, token-limit, and non-validation 502 errors still reject instead of degrading
  for (const [status, code] of [[503, 'provider_quota'], [503, 'provider_access'], [429, 'provider_rate_limit'], [504, 'provider_timeout'], [422, 'token_limit_exceeded'], [502, 'provider_http']]) {
    const errCourse = makeCourse(`c_err_${code}`);
    const errMat = makeMaterial(`m_err_${code}`);
    t.mock.method(globalThis, 'fetch', async (_url, req) => {
      const input = JSON.parse(req.body);
      if (input.operation === 'analyze_core') return Response.json(coreBatch(input.source));
      return Response.json({ error: `Fail ${code}`, code }, { status, headers: { 'x-study-pace-ms': '0' } });
    });
    await assert.rejects(() => analyzeMaterial(errCourse, errMat), err => err.code === code && err.status === status);
  }
});
