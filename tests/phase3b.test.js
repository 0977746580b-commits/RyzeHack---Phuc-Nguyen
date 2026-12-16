import test from 'node:test';
import assert from 'node:assert/strict';
import { demoCourses } from '../src/demo.js';
import { upgradeDemo } from '../src/demo-transition.js';
import { validateBackup, migrateData } from '../src/store.js';
import { diagnosticItems, conceptMap, conceptEvidence, gradeWritten, itemKey, TYPES } from '../src/mastery.js';
import { recordAttempt, termRecord, supportFor } from '../src/engine.js';
import { selectLearnPractice, availablePracticeModes, AUTO_PRACTICE_MODE } from '../src/learn-selection.js';
import { blankLabState, beginLabRun, activeLabRun, clearDoneLabRun } from '../src/lab-state.js';
import { analyzeMaterial, applyMaterialAnalysis } from '../src/live.js';

function attemptFor(course, q, session, { correct = true, assistance = 0, first = true, responseFormat } = {}) {
  const assessedTermIds = q.evidenceType === TYPES.preferred ? [] : (q.assessedTermIds ?? q.termIds);
  return {
    courseId: course.id,
    conceptId: q.conceptId,
    questionId: q.id,
    itemKey: itemKey(q),
    mode: q.mode,
    skill: q.evidenceType,
    assessmentType: q.evidenceType,
    transferMode: q.transferMode ?? null,
    language: q.evidenceType === TYPES.preferred ? course.preferred : course.target,
    difficulty: q.difficulty,
    question: q.prompt,
    termIds: q.termIds,
    assessedTermIds,
    assistance,
    first,
    correct,
    at: Date.now(),
    session,
    ...(responseFormat ? { responseFormat } : {}),
  };
}

test('TASK 1: Learn selection stays scoped to selected concept and preserves explicit mode choices', () => {
  const econ = demoCourses()[0];
  const [choice, nextStep] = econ.concepts;
  const rows = conceptMap(econ, []);
  const choiceRow = rows.find(r => r.id === choice.id);
  const nextStepRow = rows.find(r => r.id === nextStep.id);

  // Explicit 'review' on Concept 1 (which has 0 review questions) must not leak to Concept 2 or other modes
  const explicitReview = selectLearnPractice(econ, [], choiceRow, 'review');
  assert.equal(explicitReview.items.length, 0);
  assert.equal(explicitReview.isAuto, false);
  assert.equal(explicitReview.effectiveMode, 'review');
  assert.deepEqual(
    explicitReview.alternatives.map(a => a.mode),
    ['terminology', 'reading', 'instructions', 'independent'],
  );

  // Explicit 'terminology' returns only Concept 1 terminology items, then reports exhaustion without mode/concept leakage
  const termRound = selectLearnPractice(econ, [], choiceRow, 'terminology');
  assert.equal(termRound.items.length, 1);
  assert.equal(termRound.items[0].conceptId, choice.id);
  assert.equal(termRound.items[0].mode, 'terminology');

  const afterTermAttempt = [attemptFor(econ, termRound.items[0], 's1')];
  const exhaustedTerm = selectLearnPractice(econ, afterTermAttempt, choiceRow, 'terminology');
  assert.equal(exhaustedTerm.items.length, 0);
  assert.deepEqual(
    exhaustedTerm.alternatives.map(a => a.mode),
    ['reading', 'instructions', 'independent'],
  );

  // Auto mode recommends within Concept 1 only and returns [] once all Concept 1 practice items are exhausted,
  // even while Concept 2 still has untouched practice items.
  const allChoicePractice = econ.questions.filter(q => q.conceptId === choice.id && !['diagnostic', 'transfer'].includes(q.mode));
  const choiceExhaustedAttempts = allChoicePractice.map((q, i) => attemptFor(econ, q, `c1-${i}`));
  const autoExhausted = selectLearnPractice(econ, choiceExhaustedAttempts, choiceRow, AUTO_PRACTICE_MODE);
  assert.equal(autoExhausted.items.length, 0);
  assert.equal(autoExhausted.alternatives.length, 0);

  // Concept 2 remains untouched and scoped to Concept 2
  const nextStepAuto = selectLearnPractice(econ, choiceExhaustedAttempts, nextStepRow, AUTO_PRACTICE_MODE);
  assert.ok(nextStepAuto.items.length > 0);
  assert.ok(nextStepAuto.items.every(q => q.conceptId === nextStep.id));
  assert.equal(availablePracticeModes(econ, choiceExhaustedAttempts, nextStep.id).length, 5);
});

test('TASK 2 & 3: Both sample courses have complete Concept #2 banks, zero untagged questions, and valid references', () => {
  const courses = demoCourses();
  assert.equal(courses.length, 2);

  // Backup schema validation passes with zero fabricated progress
  const checked = validateBackup({
    version: 2,
    active: courses[0].id,
    courses,
    attempts: [],
    profile: { name: '', intervals: [1, 3, 7] },
  });
  assert.equal(checked.courses.length, 2);

  for (const course of courses) {
    assert.equal(course.concepts.length, 2);
    assert.ok(course.terms.every(t => {
      const r = termRecord(t);
      return r.independent === 0 && r.assisted === 0 && r.incorrect === 0 && r.encounters === 0 && r.requests === 0;
    }), `${course.id} must have zero prefilled term progress`);

    const sectionRefs = new Set(course.sections.map(s => s.ref));
    for (const q of course.questions) {
      assert.ok(Object.values(TYPES).includes(q.evidenceType), `Question ${q.id} must have valid evidenceType`);
      assert.ok(sectionRefs.has(q.ref), `Question ${q.id} ref ${q.ref} must match a course section`);
      assert.ok(Array.isArray(q.assessedTermIds), `Question ${q.id} must have assessedTermIds array`);
    }

    for (const concept of course.concepts) {
      assert.ok(concept.preferredTitle && concept.targetTitle, `Concept ${concept.id} missing bilingual titles`);
      assert.ok(Array.isArray(concept.sourceRefs) && concept.sourceRefs.length >= 1, `Concept ${concept.id} missing sourceRefs`);
      assert.ok(Array.isArray(concept.termIds) && concept.termIds.length >= 1, `Concept ${concept.id} missing termIds`);

      const conceptQuestions = course.questions.filter(q => q.conceptId === concept.id);
      for (const q of conceptQuestions) {
        assert.ok(concept.sourceRefs.includes(q.ref), `Question ${q.id} ref "${q.ref}" missing from concept ${concept.id} sourceRefs`);
      }

      // Two full 5-item diagnostic rounds with exact 2/1/1/1 composition
      const round1 = diagnosticItems(course, [], concept.id);
      assert.equal(round1.length, 5, `${concept.id} round 1 must have 5 diagnostic items`);
      const round1History = round1.map(q => attemptFor(course, q, 'diag-1'));
      const round2 = diagnosticItems(course, round1History, concept.id);
      assert.equal(round2.length, 5, `${concept.id} round 2 must have 5 diagnostic items`);
      assert.equal(new Set([...round1, ...round2].map(itemKey)).size, 10, `${concept.id} must have 10 distinct diagnostic items across 2 rounds`);

      for (const [label, round] of [['round1', round1], ['round2', round2]]) {
        assert.equal(round.filter(q => q.evidenceType === TYPES.preferred).length, 2, `${concept.id} ${label} needs 2 preferred`);
        assert.equal(round.filter(q => q.evidenceType === TYPES.terminology).length, 1, `${concept.id} ${label} needs 1 terminology`);
        assert.equal(round.filter(q => q.evidenceType === TYPES.comprehension).length, 1, `${concept.id} ${label} needs 1 comprehension`);
        assert.equal(round.filter(q => q.evidenceType === TYPES.application).length, 1, `${concept.id} ${label} needs 1 application`);
      }

      // Transfer coverage: application, reading, instructions, written rubric
      const transferQs = conceptQuestions.filter(q => q.mode === 'transfer');
      assert.ok(transferQs.filter(q => q.transferMode === 'application' && !q.rubric).length >= 3, `${concept.id} needs >=3 transfer application MCQs`);
      assert.ok(transferQs.filter(q => q.transferMode === 'reading').length >= 1, `${concept.id} needs >=1 transfer reading`);
      assert.ok(transferQs.filter(q => q.transferMode === 'instructions').length >= 1, `${concept.id} needs >=1 transfer instructions`);
      const written = transferQs.find(q => Boolean(q.rubric));
      assert.ok(written, `${concept.id} needs a written transfer item with rubric`);
      assert.equal(gradeWritten(written.rubric.expected, written.rubric), true, `${concept.id} rubric must accept its expected answer offline`);
    }

    // Concept #2 covers all 5 Learn practice modes
    const c2 = course.concepts[1];
    for (const mode of ['terminology', 'reading', 'instructions', 'independent', 'review']) {
      assert.ok(course.questions.some(q => q.conceptId === c2.id && q.mode === mode), `${c2.id} missing Learn mode ${mode}`);
    }
  }
});

test('TASK 2: Concept #2 supports full Diagnose -> Learn -> Transfer -> Independent flow in both sample courses', () => {
  for (const course of demoCourses()) {
    const c2 = course.concepts[1];
    const history = [];
    const submit = (q, correct, session, assistance = 0) => {
      const a = attemptFor(course, q, session, {
        correct,
        assistance,
        responseFormat: q.rubric ? 'written' : 'choice',
      });
      if (q.evidenceType !== TYPES.preferred) recordAttempt(course, a);
      history.push(a);
    };

    // Simulate Language Gap across 2 diagnostic rounds (preferred correct, target-language unassisted misses / assisted)
    for (const roundId of ['diag-1', 'diag-2']) {
      const items = diagnosticItems(course, history, c2.id);
      assert.equal(items.length, 5);
      for (const q of items) {
        const isPref = q.evidenceType === TYPES.preferred;
        const assisted = roundId === 'diag-1' && q.evidenceType === TYPES.comprehension;
        submit(q, isPref || assisted, roundId, assisted ? 2 : 0);
      }
    }
    assert.equal(conceptEvidence(course, c2, history).gap, 'Language Gap');

    // Complete Learn practice modes within Concept #2
    const row = conceptEvidence(course, c2, history);
    const learnSel = selectLearnPractice(course, history, row, AUTO_PRACTICE_MODE);
    assert.ok(learnSel.items.length >= 1);
    for (const q of learnSel.items) submit(q, true, 'learn-1', 0);

    // Complete Transfer (application + written rubric)
    const appTransfer = course.questions.filter(q => q.conceptId === c2.id && q.mode === 'transfer' && q.transferMode === 'application' && !q.rubric).slice(0, 3);
    assert.equal(appTransfer.length, 3);
    for (const q of appTransfer) submit(q, true, 'transfer-1', 0);
    const writtenQ = course.questions.find(q => q.conceptId === c2.id && q.mode === 'transfer' && q.rubric);
    assert.equal(gradeWritten(writtenQ.rubric.expected, writtenQ.rubric), true);
    submit(writtenQ, true, 'transfer-1', 0);

    assert.equal(conceptEvidence(course, c2, history).gap, 'Independent');
    assert.ok(c2.termIds.some(tid => supportFor(course.terms.find(t => t.id === tid)) >= 3));
  }
});

test('TASK 3: Legacy saved sample courses migrate cleanly to Phase 3B without duplicate questions or lost learner history', () => {
  for (const fresh of demoCourses()) {
    // Reconstruct a pre-Phase-3B upgraded sample course (only Concept #1 upgraded, 9 untagged base questions, existing user progress)
    const legacy = structuredClone(fresh);
    legacy.concepts = legacy.concepts.map((c, idx) => idx === 0
      ? { ...c, sourceRefs: [fresh.sections[0].ref] }
      : { id: c.id, title: c.title, definition: c.definition });
    const untaggedIds = new Set([
      'econ-q-diag-lunch', 'econ-q-diag-room', 'econ-q-review', 'econ-q-review-extra',
      'psych-q-diag-perception', 'psych-q-diag-emotion', 'psych-q-reading', 'psych-q-review', 'psych-q-review-spacing',
    ]);
    legacy.questions = legacy.questions
      .filter(q => !q.id.startsWith(`${fresh.concepts[1].id}-v2-`))
      .map(q => {
        if (!untaggedIds.has(q.id)) return q;
        const copy = { ...q };
        delete copy.evidenceType;
        return copy;
      });
    // Seed existing learner history on base questions and Concept #1
    const savedTerm = legacy.terms[0];
    savedTerm.record = { ...termRecord(savedTerm), independent: 2, encounters: 4 };
    const existingAttempts = [
      attemptFor(legacy, legacy.questions[0], 'old-diag-1'),
      attemptFor(legacy, legacy.questions.find(q => untaggedIds.has(q.id)), 'old-practice-1'),
    ];

    const migratedState = migrateData({
      version: 2,
      active: legacy.id,
      courses: [legacy],
      attempts: existingAttempts,
      profile: { name: 'Learner', intervals: [1, 3, 7] },
    });
    const migrated = migratedState.courses[0];

    // No duplicate question IDs
    const ids = migrated.questions.map(q => q.id);
    assert.equal(new Set(ids).size, ids.length, `${legacy.id} migration created duplicate question IDs`);
    assert.equal(migrated.questions.length, fresh.questions.length);

    // Every previously untagged question now has the exact Phase 3B evidenceType
    for (const q of migrated.questions) {
      const refQ = fresh.questions.find(x => x.id === q.id);
      assert.equal(q.evidenceType, refQ.evidenceType, `Migrated ${q.id} evidenceType mismatch`);
    }

    // Existing learner attempts and term record preserved untouched
    assert.equal(migratedState.attempts.length, 2);
    assert.equal(migrated.terms[0].record.independent, 2);
    assert.equal(migrated.terms[0].record.encounters, 4);

    // Idempotent second pass
    const secondPass = upgradeDemo(migrated);
    assert.equal(secondPass, migrated);
  }
});

test('TASK 4: clearDoneLabRun clears completed runs without clearing active runs; retry keeps glossaryEmpty false when material terms exist', async t => {
  // 1. Done vs active runs
  const lab = blankLabState();
  beginLabRun(lab, 'c1', { id: 'r-diag', courseId: 'c1', mode: 'diagnostic', conceptId: 'k1', items: [{ id: 'q1' }], index: 0, results: [], done: true });
  beginLabRun(lab, 'c1', { id: 'r-learn', courseId: 'c1', mode: 'review', conceptId: 'k1', items: [{ id: 'q2' }], index: 0, results: [], done: false });
  assert.equal(clearDoneLabRun(lab, 'c1', 'diagnose'), true);
  assert.equal(activeLabRun(lab, 'c1', 'diagnose'), null);
  assert.equal(clearDoneLabRun(lab, 'c1', 'learn'), false);
  assert.equal(activeLabRun(lab, 'c1', 'learn')?.id, 'r-learn');

  // 2. Retrying missing diagnostic stage when terms were already saved must not mark glossaryEmpty = true
  const course = { id: 'c_retry', name: 'Econ', subject: 'Economics', preferred: 'English', target: 'Japanese', description: 'Notes', objective: 'Read', confidence: '', sample: false, materials: [], terms: [], concepts: [], questions: [], sections: [], objectives: [] };
  const mat = { id: 'm_retry', title: 'Notes', pages: [{ ref: 'Notes · p. 1', text: '機会費用とは次善の選択肢の価値です。' }], processed: false };
  course.materials.push(mat);

  let failDiag = true;
  t.mock.method(globalThis, 'fetch', async (_url, req) => {
    const input = JSON.parse(req.body);
    if (input.operation === 'analyze_core') {
      return Response.json({
        completeness: 'complete',
        translations: [{ title: 'Opportunity cost', translation: 'Opportunity cost is the value of the next-best alternative.', uncertainty: '' }],
        objectives: ['Define opportunity cost.'],
        concepts: [{ id: 'c1', title: 'Opportunity cost', preferredTitle: 'Opportunity cost', targetTitle: '機会費用', definition: 'Value of the next-best alternative.', sourceRefs: [input.source[0].ref], termIds: ['t1'], prerequisiteIds: [] }],
        terms: [{ id: 't1', original: '機会費用', translation: 'Opportunity cost', definition: 'Value forgone.', example: '機会費用とは次善の選択肢の価値です。', ref: input.source[0].ref }],
      });
    }
    if (input.mode === 'diagnostic') {
      if (failDiag) {
        failDiag = false;
        return Response.json({ error: 'Invalid diagnostic batch', code: 'output_validation' }, { status: 502, headers: { 'x-study-validation-code': 'output_validation' } });
      }
      return Response.json({
        questions: [
          ...['preferred-concept', 'preferred-concept'].map((et, i) => ({ mode: 'diagnostic', evidenceType: et, transferMode: null, rubric: null, conceptId: 'c1', termIds: ['t1'], assessedTermIds: [], ref: input.source[0].ref, difficulty: 'Introductory', prompt: `Preferred ${i}?`, translatedPrompt: `Preferred ${i}?`, passage: '', translatedPassage: '', options: ['Option A', 'Option B', 'Option C'], translatedOptions: ['Option A', 'Option B', 'Option C'], correctIndex: 0, explanation: 'Explanation.' })),
          ...['target-terminology', 'target-comprehension', 'target-application'].map((et, i) => ({ mode: 'diagnostic', evidenceType: et, transferMode: null, rubric: null, conceptId: 'c1', termIds: ['t1'], assessedTermIds: ['t1'], ref: input.source[0].ref, difficulty: 'Introductory', prompt: `選択肢 ${i} は？`, translatedPrompt: `Which option ${i}?`, passage: et === 'target-comprehension' ? input.source[0].original : '', translatedPassage: et === 'target-comprehension' ? 'Opportunity cost is the value of the next-best alternative.' : '', options: ['甲', '乙', '丙'], translatedOptions: ['First', 'Second', 'Third'], correctIndex: 0, explanation: 'First is correct.' })),
        ],
      });
    }
    return Response.json({
      questions: [
        { mode: 'terminology', evidenceType: 'target-terminology', transferMode: null, rubric: null, conceptId: 'c1', termIds: ['t1'], assessedTermIds: ['t1'], ref: input.source[0].ref, difficulty: 'Introductory', prompt: '用語はどれ？', translatedPrompt: 'Which term?', passage: '', translatedPassage: '', options: ['機会費用', '希少性', '費用'], translatedOptions: ['Opportunity cost', 'Scarcity', 'Cost'], correctIndex: 0, explanation: 'Opportunity cost.' },
        { mode: 'reading', evidenceType: 'target-comprehension', transferMode: null, rubric: null, conceptId: 'c1', termIds: ['t1'], assessedTermIds: ['t1'], ref: input.source[0].ref, difficulty: 'Introductory', prompt: '本文によると？', translatedPrompt: 'According to the text?', passage: input.source[0].original, translatedPassage: 'Opportunity cost is the value of the next-best alternative.', options: ['次善の選択肢の価値', '費用ゼロ', '過去の費用'], translatedOptions: ['Value of next-best alternative', 'Zero cost', 'Past cost'], correctIndex: 0, explanation: 'Stated in text.' },
        { mode: 'instructions', evidenceType: 'target-comprehension', transferMode: null, rubric: null, conceptId: 'c1', termIds: ['t1'], assessedTermIds: ['t1'], ref: input.source[0].ref, difficulty: 'Introductory', prompt: '「定義と例を述べなさい。」', translatedPrompt: 'State definition and example.', passage: '', translatedPassage: '', options: ['定義と例の両方', '定義だけ', '例だけ'], translatedOptions: ['Both definition and example', 'Definition only', 'Example only'], correctIndex: 0, explanation: 'Both parts.' },
        { mode: 'independent', evidenceType: 'target-application', transferMode: null, rubric: null, conceptId: 'c1', termIds: ['t1'], assessedTermIds: ['t1'], ref: input.source[0].ref, difficulty: 'Intermediate', prompt: '応用問題は？', translatedPrompt: 'Application?', passage: '', translatedPassage: '', options: ['正しい判断', '誤った判断', '無関係'], translatedOptions: ['Sound choice', 'Wrong choice', 'Unrelated'], correctIndex: 0, explanation: 'Sound choice.' },
        { mode: 'review', evidenceType: null, transferMode: null, rubric: null, conceptId: 'c1', termIds: ['t1'], assessedTermIds: ['t1'], ref: input.source[0].ref, difficulty: 'Introductory', prompt: '復習問題は？', translatedPrompt: 'Review?', passage: '', translatedPassage: '', options: ['正解', '不正解', '保留'], translatedOptions: ['Correct', 'Incorrect', 'Hold'], correctIndex: 0, explanation: 'Correct.' },
      ],
    });
  });

  const pass1 = await analyzeMaterial(course, mat);
  applyMaterialAnalysis(course, mat, pass1);
  assert.equal(mat.missingStages.diagnostic, true);
  assert.equal(mat.glossaryEmpty, false);
  assert.equal(course.terms.length, 1);

  const pass2 = await analyzeMaterial(course, mat);
  assert.equal(pass2.terms.length, 0);
  applyMaterialAnalysis(course, mat, pass2);
  assert.equal(mat.missingStages, undefined);
  assert.equal(mat.glossaryEmpty, false);
});
