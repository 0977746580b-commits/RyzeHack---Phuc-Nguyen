import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudyHandler } from '../server/study.js';
import { studyFormat, studyInstructions, validateStudyOutput } from '../server/study-contract.js';
import { analyzeMaterial, applyMaterialAnalysis, usableCore, usableQuestionBatch } from '../src/live.js';
import { hasMissingStages, materialReadyNotice, materialStatusLabel } from '../src/path-view.js';
import { conceptEvidence, itemKey, TYPES } from '../src/mastery.js';

const env = {
  AI_API_KEY: 'test-key',
  AI_BASE_URL: 'https://api.groq.com/openai/v1',
  AI_STUDY_MODEL: 'openai/gpt-oss-120b',
};

const post = body => new Request('http://localhost/api/study', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

function mockResponses(payload, status = 200) {
  return async () => Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(payload) }] }],
  }, { status });
}

test('Phase 4B Task 1: analyze_core rejects Vietnamese title-only translation, English title-stub, and source-copy while accepting complete translations across languages and math', () => {
  const vnPassage = [
    'Thuyết động học của các chất khí mô tả khí lý tưởng như tập hợp rất nhiều phân tử chuyển động nhiệt hỗn loạn.',
    'Áp suất lên thành bình xuất hiện từ các va chạm đàn hồi liên tục của phân tử.',
    'Động năng tịnh tiến trung bình của phân tử tỉ lệ thuận với nhiệt độ tuyệt đối T.',
    'Trong các biến đổi đẳng nhiệt, tích áp suất và thể tích pV = nRT không đổi.',
  ].join(' ');

  const vnCoreInput = {
    operation: 'analyze_core',
    subject: 'Physics',
    preferred: 'English',
    target: 'Vietnamese',
    consent: true,
    source: [{ ref: 'Page 1', original: vnPassage }],
  };

  const baseCore = (translation, title = 'Kinetic theory of gases') => ({
    translations: [{ title, translation, uncertainty: '' }],
    objectives: ['Explain kinetic gas pressure and temperature.'],
    concepts: [{
      id: 'c1',
      title: 'Kinetic theory of gases',
      preferredTitle: 'Kinetic theory of gases',
      targetTitle: 'Thuyết động học của các chất khí',
      definition: 'Links gas pressure and temperature to molecular motion.',
      sourceRefs: ['Page 1'],
      termIds: ['t1'],
      prerequisiteIds: [],
    }],
    terms: [{
      id: 't1',
      original: 'Áp suất',
      translation: 'Pressure',
      definition: 'Force per unit area exerted by molecular collisions.',
      example: 'Áp suất lên thành bình tăng khi tốc độ va chạm tăng.',
      ref: 'Page 1',
    }],
  });

  // 1a. Exact regression failure: 4-sentence Vietnamese passage with Vietnamese title returned as translation
  const vnTitleRes = validateStudyOutput(JSON.stringify(baseCore('Thuyết động học của các chất khí')), vnCoreInput);
  assert.equal(vnTitleRes.ok, false);
  assert.equal(vnTitleRes.code, 'wrong_translation_language');

  // 1b. English title-only stub matching title or brief unpunctuated phrase for a 4-sentence passage
  const enSameAsTitle = validateStudyOutput(JSON.stringify(baseCore('Kinetic theory of gases', 'Kinetic theory of gases')), vnCoreInput);
  assert.equal(enSameAsTitle.ok, false);
  assert.equal(enSameAsTitle.code, 'translation_coverage');

  const enShortStub = validateStudyOutput(JSON.stringify(baseCore('Kinetic theory of gases', 'Kinetic theory')), vnCoreInput);
  assert.equal(enShortStub.ok, false);
  assert.equal(enShortStub.code, 'translation_coverage');

  // 1c. Exact source copy across non-same-language pair
  const sourceCopyRes = validateStudyOutput(JSON.stringify(baseCore(vnPassage)), vnCoreInput);
  assert.equal(sourceCopyRes.ok, false);
  assert.equal(sourceCopyRes.code, 'wrong_translation_language');

  // 1d. Valid concise sentence-by-sentence English translation passes
  const validEn = [
    'The kinetic theory of gases models an ideal gas as many molecules in random thermal motion.',
    'Wall pressure arises from continuous elastic molecular collisions.',
    'Average translational kinetic energy scales linearly with absolute temperature T.',
    'Under isothermal changes, pV = nRT remains constant.',
  ].join(' ');
  assert.equal(validateStudyOutput(JSON.stringify(baseCore(validEn)), vnCoreInput).ok, true);

  // 1e. Multi-language & notation preservation: French/math valid translations pass, French source-copy fails
  const frInput = {
    operation: 'analyze_core',
    subject: 'Physics',
    preferred: 'English',
    target: 'French',
    consent: true,
    source: [{ ref: 'Page 1', original: 'La pression p vérifie pV = nRT pour un gaz parfait. La température T reste positive.' }],
  };
  const frBase = translation => ({
    translations: [{ title: 'Ideal gas law', translation, uncertainty: '' }],
    objectives: ['Apply the ideal gas law.'],
    concepts: [{ id: 'c1', title: 'Ideal gas law', preferredTitle: 'Ideal gas law', targetTitle: 'Loi des gaz parfaits', definition: 'Relates p, V, and T.', sourceRefs: ['Page 1'], termIds: [], prerequisiteIds: [] }],
    terms: [],
  });
  assert.equal(validateStudyOutput(JSON.stringify(frBase('La pression p vérifie pV = nRT pour un gaz parfait. La température T reste positive.')), frInput).code, 'wrong_translation_language');
  assert.equal(validateStudyOutput(JSON.stringify(frBase('Pressure p satisfies pV = nRT for an ideal gas. Temperature T stays positive.')), frInput).ok, true);

  // 1f. Same-language course allows exact phrasing without source-copy rejection
  const sameLangInput = {
    operation: 'analyze_core',
    subject: 'Physics',
    preferred: 'English',
    target: 'English',
    consent: true,
    source: [{ ref: 'Page 1', original: 'Energy is conserved in an isolated system. Momentum is also conserved.' }],
  };
  assert.equal(validateStudyOutput(JSON.stringify({
    translations: [{ title: 'Conservation laws', translation: 'Energy is conserved in an isolated system. Momentum is also conserved.', uncertainty: '' }],
    objectives: ['State conservation laws.'],
    concepts: [{ id: 'c1', title: 'Conservation laws', preferredTitle: 'Conservation laws', targetTitle: 'Conservation laws', definition: 'Total energy and momentum stay constant.', sourceRefs: ['Page 1'], termIds: [], prerequisiteIds: [] }],
    terms: [],
  }), sameLangInput).ok, true);

  // 1g. Client usableCore defense rejects title-only & source-copy payloads
  const vnCourse = { subject: 'Physics', preferred: 'English', target: 'Vietnamese' };
  assert.equal(usableCore(baseCore(vnPassage), vnCoreInput.source, vnCourse), false);
  assert.equal(usableCore(baseCore('Kinetic theory of gases', 'Kinetic theory of gases'), vnCoreInput.source, vnCourse), false);
  assert.equal(usableCore(baseCore(validEn), vnCoreInput.source, vnCourse), true);
});

test('Phase 4B Task 2: lookup recovers valid responses by stripping ungrounded/duplicate/self/excess relatedTerms while rejecting primary failures', async () => {
  const input = {
    operation: 'lookup',
    subject: 'Physics',
    preferred: 'English',
    target: 'Vietnamese',
    consent: true,
    term: 'động lượng',
    context: 'Trong va chạm đàn hồi, tổng động lượng và động năng được bảo toàn theo định luật bảo toàn.',
    termOffset: 28,
    sourceTitle: 'Mechanics',
    segmentId: 'seg-1',
    sourceRef: 'Page 1',
  };

  // Mixed valid + duplicate + self + ungrounded + excess (>4) relatedTerms -> 200 with sanitized terms
  const mixedRes = await createStudyHandler(env, mockResponses({
    equivalent: 'momentum',
    meaning: 'Product of mass and velocity of a moving object.',
    explanation: 'In an elastic collision, total momentum and kinetic energy are conserved.',
    sense: 'academic',
    relatedTerms: [
      'động lượng', // self-match -> stripped
      'va chạm đàn hồi', // valid #1
      'động năng', // valid #2
      'va chạm đàn hồi', // duplicate -> stripped
      'invented hallucination', // ungrounded -> stripped
      'bảo toàn', // valid #3
      'định luật', // valid #4
      'tổng', // excess #5 -> capped at 4
    ],
  }))(post(input));
  assert.equal(mixedRes.status, 200);
  const mixedBody = await mixedRes.json();
  assert.deepEqual(mixedBody.relatedTerms, ['va chạm đàn hồi', 'động năng', 'bảo toàn', 'định luật']);

  // All optional relatedTerms ungrounded -> recovers with []
  const emptyRes = await createStudyHandler(env, mockResponses({
    equivalent: 'momentum',
    meaning: 'Product of mass and velocity of a moving object.',
    explanation: 'In an elastic collision, total momentum is conserved.',
    sense: 'academic',
    relatedTerms: ['xung lượng giả'],
  }))(post(input));
  assert.equal(emptyRes.status, 200);
  assert.deepEqual((await emptyRes.json()).relatedTerms, []);

  // Primary field validation remains strict (502)
  const badPrimaryRes = await createStudyHandler(env, mockResponses({
    equivalent: 'momentum',
    meaning: 'Khái niệm vật lý cơ bản về chuyển động của vật.',
    explanation: 'In an elastic collision, total momentum is conserved.',
    sense: 'academic',
    relatedTerms: ['động năng'],
  }))(post(input));
  assert.equal(badPrimaryRes.status, 502);
  assert.equal((await badPrimaryRes.json()).code, 'output_validation');
});

test('Phase 4B Task 3: analyze_practice schema guidance, partial recovery when review fails, strictness for core modes, client partial tracking & retry, and mastery preservation', async t => {
  const source = [{
    ref: 'Page 1',
    original: 'La masse volumique relie la masse au volume. La poussée d’Archimède dépend du volume déplacé.',
  }];
  const concepts = [{
    id: 'c1',
    title: 'Buoyancy and density',
    preferredTitle: 'Buoyancy and density',
    targetTitle: 'Poussée et masse volumique',
    definition: 'Relates buoyant force to displaced fluid weight.',
    sourceRefs: ['Page 1'],
    termIds: ['t1'],
    prerequisiteIds: [],
  }];
  const terms = [{
    id: 't1',
    original: 'masse volumique',
    translation: 'density',
    definition: 'Mass per unit volume.',
    example: 'La masse volumique de l’eau vaut environ 1000 kg/m³.',
    ref: 'Page 1',
  }];

  // 3a. Strict-safe schema guidance on options/translatedOptions/correctIndex
  const schema = studyFormat({ operation: 'analyze_practice', subject: 'Physics', preferred: 'English', target: 'French', consent: true, source, concepts, terms }).schema;
  const itemProps = schema.properties.questions.items.properties;
  assert.match(itemProps.options.description, /3-4 distinct non-empty choices/i);
  assert.match(itemProps.translatedOptions.description, /matching translated choices/i);
  assert.match(itemProps.correctIndex.description, /0-based index/i);
  assert.equal(itemProps.options.minItems, undefined);
  assert.equal(itemProps.options.maxItems, undefined);

  const reqConcepts = concepts.map(c => ({ id: c.id, title: c.title, sourceRefs: c.sourceRefs }));
  const reqTerms = terms.map(t => ({ id: t.id, original: t.original }));

  const practiceInput = {
    operation: 'analyze_practice',
    subject: 'Physics',
    preferred: 'English',
    target: 'French',
    consent: true,
    source,
    concepts: reqConcepts,
    terms: reqTerms,
    avoid: [],
  };

  const makeItem = (mode, evidenceType, overrides = {}) => ({
    mode,
    conceptId: 'c1',
    termIds: ['t1'],
    assessedTermIds: evidenceType === 'preferred-concept' ? [] : ['t1'],
    ref: 'Page 1',
    difficulty: 'Introductory',
    prompt: `Quelle grandeur décrit ${mode} ?`,
    translatedPrompt: `Which quantity describes ${mode}?`,
    passage: mode === 'reading' ? 'Un solide plongé subit une poussée verticale.' : '',
    translatedPassage: mode === 'reading' ? 'An immersed solid experiences an upward buoyant force.' : '',
    options: [`Choix A (${mode})`, `Choix B (${mode})`, `Choix C (${mode})`],
    translatedOptions: [`Choice A (${mode})`, `Choice B (${mode})`, `Choice C (${mode})`],
    correctIndex: 0,
    explanation: `Explains ${mode} from the source excerpt.`,
    evidenceType,
    ...(overrides),
  });

  const validFive = [
    makeItem('terminology', 'target-terminology'),
    makeItem('reading', 'target-comprehension'),
    makeItem('instructions', 'target-comprehension'),
    makeItem('independent', 'target-application'),
    makeItem('review', null),
  ];

  // 3b. Invalid optional review question (questions.4) recovers cleanly as partial 4-question practice
  const badReviewBank = [
    ...validFive.slice(0, 4),
    makeItem('review', null, { options: ['Only A', 'Only B'], translatedOptions: ['Only A', 'Only B'], correctIndex: 1 }),
  ];
  const recoveredRes = await createStudyHandler(env, mockResponses({ questions: badReviewBank }))(post(practiceInput));
  assert.equal(recoveredRes.status, 200);
  const recoveredBody = await recoveredRes.json();
  assert.equal(recoveredBody.questions.length, 4);
  assert.deepEqual(recoveredBody.questions.map(q => q.mode), ['terminology', 'reading', 'instructions', 'independent']);
  assert.equal(recoveredBody.completeness, 'partial');
  assert.deepEqual(recoveredBody.degradation, {
    status: 'partial',
    keptQuestions: 4,
    discardedQuestions: 1,
    missingModes: ['review'],
    reasons: ['invalid_choice_options'],
  });
  assert.equal(usableQuestionBatch(recoveredBody, { concepts, terms }, source, { mode: 'practice' }), true);

  // 3c. Invalid mandatory core mode (e.g. reading = questions.1) fails closed (502)
  const badCoreBank = [
    validFive[0],
    makeItem('reading', 'target-comprehension', { options: ['A', 'B'] }),
    ...validFive.slice(2),
  ];
  const rejectedRes = await createStudyHandler(env, mockResponses({ questions: badCoreBank }))(post(practiceInput));
  assert.equal(rejectedRes.status, 502);
  assert.equal((await rejectedRes.json()).code, 'output_validation');

  // 3d. Diagnostic remains strict even if one item fails
  const diagInput = { operation: 'questions', mode: 'diagnostic', subject: 'Physics', preferred: 'English', target: 'French', consent: true, source, concepts: reqConcepts, terms: reqTerms, avoid: [] };
  const diagEvidence = ['preferred-concept', 'preferred-concept', 'target-terminology', 'target-comprehension', 'target-application'];
  const validDiagItems = diagEvidence.map((ev, i) => makeItem('diagnostic', ev, {
    prompt: ev === 'preferred-concept' ? `English diagnostic question ${i}?` : `Question diagnostique ${i} ?`,
    translatedPrompt: ev === 'preferred-concept' ? `English diagnostic question ${i}?` : `Diagnostic question ${i}?`,
    options: ev === 'preferred-concept' ? [`Opt A ${i}`, `Opt B ${i}`, `Opt C ${i}`] : [`Choix A ${i}`, `Choix B ${i}`, `Choix C ${i}`],
    translatedOptions: [`Opt A ${i}`, `Opt B ${i}`, `Opt C ${i}`],
  }));
  const badDiag = {
    questions: [
      ...validDiagItems.slice(0, 4),
      { ...validDiagItems[4], options: ['Only A'] },
    ],
  };
  assert.equal((await createStudyHandler(env, mockResponses(badDiag))(post(diagInput))).status, 502);

  // 3e. Client analyzeMaterial + UI status + retry caching behavior with partial practice
  const material = { id: 'mat_1', title: 'Fluids', pages: [{ ref: 'Page 1', text: source[0].original }] };
  const course = { id: 'course_fr', subject: 'Physics', preferred: 'English', target: 'French', concepts: [], terms: [], sections: [], questions: [], materials: [material] };
  const callLog = [];
  let practiceAttempt = 0;

  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const body = JSON.parse(req.body);
    const ref = body.source[0].ref;
    callLog.push(`${body.operation}:${body.mode || ''}`);
    if (body.operation === 'analyze_core') {
      return Response.json({
        translations: [{ title: 'Density and buoyancy', translation: 'Density relates mass to volume. Buoyant force depends on displaced volume.', uncertainty: '' }],
        objectives: ['Relate density and buoyancy.'],
        concepts: concepts.map(x => ({ ...x, sourceRefs: [ref] })),
        terms: terms.map(x => ({ ...x, ref })),
      });
    }
    if (body.mode === 'diagnostic') {
      return Response.json({ questions: validDiagItems.map(x => ({ ...x, ref })) });
    }
    practiceAttempt++;
    if (practiceAttempt === 1) {
      return Response.json({
        ...recoveredBody,
        questions: recoveredBody.questions.map(x => ({ ...x, ref })),
      });
    }
    return Response.json({ questions: validFive.map(x => ({ ...x, ref })) });
  });

  const partialResult = await analyzeMaterial(course, material, () => {});
  assert.equal(partialResult.questions.length, 9);
  assert.deepEqual(partialResult.analysisMeta.incompletePractice, {
    chunks: 1,
    droppedQuestions: 1,
    missingModes: ['review'],
    reasons: ['invalid_choice_options'],
  });
  // Only core + diagnostic are cached; partial practice is NOT cached as complete
  assert.equal(material.analysisCache.length, 2);

  const partialApplied = applyMaterialAnalysis(course, material, partialResult);
  const partialMat = partialApplied.materials[0];
  assert.deepEqual(partialMat.incompletePractice, {
    chunks: 1,
    droppedQuestions: 1,
    missingModes: ['review'],
    reasons: ['invalid_choice_options'],
  });
  assert.equal(hasMissingStages(partialMat), true);
  assert.match(materialStatusLabel(partialApplied, partialMat), /incomplete practice/i);
  assert.match(materialReadyNotice(partialMat), /targeted review practice was omitted/i);

  // Retrying only calls analyze_practice (reusing cached core & diagnostic) and clears incompletePractice
  const retryCallsBefore = callLog.length;
  const fullResult = await analyzeMaterial(course, partialMat, () => {});
  assert.deepEqual(callLog.slice(retryCallsBefore), ['analyze_practice:']);
  assert.equal(fullResult.questions.length, 10);
  assert.equal(fullResult.analysisMeta?.incompletePractice, undefined);
  const fullApplied = applyMaterialAnalysis(partialApplied, partialMat, fullResult);
  assert.equal(fullApplied.materials[0].incompletePractice, undefined);

  // 3f. Mastery evidence stays unchanged for required tracks
  const qReq = recoveredBody.questions.find(q => q.mode === 'terminology');
  const evidence = conceptEvidence(fullApplied, fullApplied.concepts[0], [
    {
      courseId: fullApplied.id,
      conceptId: fullApplied.concepts[0].id,
      questionId: 'q_req',
      itemKey: itemKey(qReq),
      mode: qReq.mode,
      skill: qReq.evidenceType,
      assessmentType: TYPES.terminology,
      transferMode: null,
      language: 'French',
      difficulty: qReq.difficulty,
      question: qReq.prompt,
      termIds: qReq.termIds,
      assessedTermIds: qReq.assessedTermIds,
      assistance: 0,
      first: true,
      correct: true,
      at: 1000,
      session: 's1',
    },
  ]);
  assert.equal(evidence.language.correct, 1);
});

test('Phase 4B Task 4: transfer prompts enforce novel multi-step scenarios, zero avoid paraphrasing, and subject-general precision', () => {
  const prompt = studyInstructions({
    operation: 'questions',
    mode: 'transfer',
    transferMode: 'application',
    subject: 'Physics',
    preferred: 'English',
    target: 'French',
    consent: true,
    source: [{ ref: 'Page 1', original: 'La force résultante égale m·a.' }],
    concepts: [{ id: 'c1', title: 'Newton second law', preferredTitle: 'Newton second law', targetTitle: 'Deuxième loi', definition: 'Relates net force, mass, and acceleration.', sourceRefs: ['Page 1'], termIds: [], prerequisiteIds: [] }],
    terms: [],
    avoid: ['Calculate the acceleration of a 2 kg block under a 6 N horizontal force.'],
  });
  assert.match(prompt, /genuinely new scenarios/i);
  assert.match(prompt, /never copying, translating, or lightly paraphrasing avoid items/i);
  assert.match(prompt, /boundary conditions, scales, and units/i);
  assert.match(prompt, /directional\/vector vs scalar\/magnitude/i);
  assert.match(prompt, /net vs gross/i);
});
