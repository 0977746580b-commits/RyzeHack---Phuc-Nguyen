import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LAB_KEY,
  LAB_STAGES,
  activeLabRun,
  beginLabRun,
  blankLabState,
  clearCourseLab,
  clearLabRun,
  ensureCourseLab,
  loadLabState,
  normalizeView,
  resetLabState,
  saveLabState,
  setLabStage,
  stageForMode,
} from '../src/lab-state.js';
import { gapReason, hasMissingStages, learningExcerptSection, materialReadyNotice, materialStatusLabel, masteryMap, missingStageList, readinessView, transferConfig, transferSummary } from '../src/path-view.js';
import { demoCourses } from '../src/demo.js';
import { conceptMap } from '../src/mastery.js';

function mockStorage(t) {
  const values = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: k => values.get(k) ?? null,
      setItem: (k, v) => values.set(k, String(v)),
      removeItem: k => values.delete(k),
    },
  });
  t.after(() => (descriptor ? Object.defineProperty(globalThis, 'localStorage', descriptor) : delete globalThis.localStorage));
  return values;
}

test('Learn uses exact excerpt provenance when page labels collide, and preserves legacy fallback', () => {
  const first = { id: 'first', ref: 'Notes · Page 1', paragraphs: [{ original: 'Library example' }] };
  const second = { id: 'second', ref: first.ref, paragraphs: [{ original: 'Lab example' }] };
  const course = { sections: [first, second] };
  const row = { sourceRefs: [first.ref] };
  assert.equal(learningExcerptSection(course, { ...row, sourceExcerpt: { sectionId: 'second' } }), second);
  assert.equal(learningExcerptSection(course, { ...row, sourceExcerpt: { sectionId: 'missing' } }), undefined);
  assert.equal(learningExcerptSection(course, row), first);
});

test('partial material status explains unavailable assessment stages without implying mastery', () => {
  const material = {
    processed: true,
    analysisStatus: 'partial',
    glossaryEmpty: false,
    missingStages: { diagnostic: true, practice: false, diagnosticChunks: 1, practiceChunks: 0 },
  };
  assert.equal(hasMissingStages(material), true);
  assert.deepEqual(missingStageList(material), ['diagnostic']);
  assert.match(materialStatusLabel({ sample: false }, material), /diagnostic unavailable/);
  assert.match(materialReadyNotice(material), /Diagnostic assessment is unavailable/);
  assert.doesNotMatch(materialReadyNotice(material), /mastery|score|complete/i);
  assert.equal(hasMissingStages({ processed: true, analysisStatus: 'complete' }), false);
});

test('view normalization and mode-to-stage mapping route cleanly into the three-stage Learning Lab', () => {
  assert.deepEqual(LAB_STAGES, ['diagnose', 'learn', 'transfer']);
  assert.equal(normalizeView('diagnostic'), 'lab');
  assert.equal(normalizeView('practice'), 'lab');
  assert.equal(normalizeView('lab'), 'lab');
  assert.equal(normalizeView('path'), 'progress');
  assert.equal(normalizeView('reader'), 'reader');
  assert.equal(normalizeView('unknown-route'), 'overview');

  assert.equal(stageForMode('diagnostic'), 'diagnose');
  assert.equal(stageForMode('transfer'), 'transfer');
  for (const mode of ['review', 'terminology', 'reading', 'instructions', 'independent']) {
    assert.equal(stageForMode(mode), 'learn');
  }
});

test('stage switching and course switching preserve in-progress runs and customizations', () => {
  const lab = blankLabState();
  const diagRun = { id: 'r1', courseId: 'c1', mode: 'diagnostic', conceptId: 'k1', items: [{ id: 'q1' }, { id: 'q2' }], index: 1, results: [{ questionId: 'q1', correct: true }], choice: 0, draft: '', done: false };
  const learnRun = { id: 'r2', courseId: 'c1', mode: 'terminology', conceptId: 'k1', items: [{ id: 'q3' }], index: 0, results: [], choice: null, draft: '', done: false };
  const c2Run = { id: 'r3', courseId: 'c2', mode: 'transfer', conceptId: 'k2', items: [{ id: 'q4' }], index: 0, results: [], choice: 2, draft: 'draft', done: false };

  beginLabRun(lab, 'c1', diagRun);
  assert.equal(ensureCourseLab(lab, 'c1').stage, 'diagnose');

  beginLabRun(lab, 'c1', learnRun);
  assert.equal(ensureCourseLab(lab, 'c1').stage, 'learn');
  assert.equal(activeLabRun(lab, 'c1', 'diagnose')?.id, 'r1');
  assert.equal(activeLabRun(lab, 'c1', 'learn')?.id, 'r2');

  setLabStage(lab, 'c1', 'transfer');
  ensureCourseLab(lab, 'c1').transferMode = 'reading';
  ensureCourseLab(lab, 'c1').transferWritten = true;

  beginLabRun(lab, 'c2', c2Run);
  assert.equal(activeLabRun(lab, 'c1', 'diagnose')?.index, 1);
  assert.equal(activeLabRun(lab, 'c1', 'learn')?.id, 'r2');
  assert.equal(activeLabRun(lab, 'c2', 'transfer')?.draft, 'draft');
  assert.equal(ensureCourseLab(lab, 'c1').transferMode, 'reading');
  assert.equal(ensureCourseLab(lab, 'c1').transferWritten, true);

  clearLabRun(lab, 'c1', 'learn');
  assert.equal(activeLabRun(lab, 'c1', 'learn'), null);
  assert.equal(activeLabRun(lab, 'c1', 'diagnose')?.id, 'r1');

  clearCourseLab(lab, 'c2');
  assert.equal(activeLabRun(lab, 'c2', 'transfer'), null);
});

test('browser refresh preserves active Learning Lab stage, run progress, and ignores stale courses', t => {
  const storage = mockStorage(t);
  const lab = blankLabState();
  lab.view = 'lab';
  beginLabRun(lab, 'course-a', {
    id: 'run-diag',
    courseId: 'course-a',
    mode: 'diagnostic',
    conceptId: 'concept-1',
    items: [{ id: 'q1' }, { id: 'q2' }],
    index: 1,
    results: [{ questionId: 'q1', correct: true }],
    choice: 1,
    draft: 'saved response',
    done: false,
  });
  setLabStage(lab, 'course-a', 'diagnose');
  ensureCourseLab(lab, 'course-a').transferMode = 'instructions';
  ensureCourseLab(lab, 'course-a').transferWritten = true;
  beginLabRun(lab, 'deleted-course', {
    id: 'run-old',
    courseId: 'deleted-course',
    mode: 'review',
    conceptId: 'x',
    items: [{ id: 'q9' }],
    index: 0,
    results: [],
    done: false,
  });

  saveLabState(lab);
  assert.ok(storage.has(LAB_KEY));

  const restored = loadLabState(['course-a']);
  assert.equal(restored.view, 'lab');
  assert.equal(restored.courses['deleted-course'], undefined);
  assert.equal(ensureCourseLab(restored, 'course-a').stage, 'diagnose');
  assert.equal(ensureCourseLab(restored, 'course-a').transferMode, 'instructions');
  assert.equal(ensureCourseLab(restored, 'course-a').transferWritten, true);
  const restoredRun = activeLabRun(restored, 'course-a', 'diagnose');
  assert.equal(restoredRun?.index, 1);
  assert.equal(restoredRun?.results.length, 1);
  assert.equal(restoredRun?.draft, 'saved response');

  const cleared = resetLabState();
  assert.deepEqual(cleared, blankLabState());
  assert.equal(storage.has(LAB_KEY), false);
});

test('Transfer config, Transfer summary, and Progress views render focused Learning Lab vs Progress markup', () => {
  const course = demoCourses()[0];
  const rows = conceptMap(course, []);
  const row = rows[0];

  const configHtml = transferConfig(course, row, 'application', false, rows, false);
  assert.match(configHtml, /Stage 3 · Transfer/);
  assert.match(configHtml, /Concept application/);
  assert.match(configHtml, /<details class="customize-box">\s*<summary>Customize assessment<\/summary>/);
  assert.match(configHtml, /Include short writing if available/);
  assert.match(configHtml, /Start transfer test/);

  const summary = transferSummary(course, row, [
    { correct: true, assistance: 0, first: true, transferMode: 'application' },
    { correct: true, assistance: 1, first: true, transferMode: 'application' },
  ], []);
  assert.match(summary.summaryHtml, /Independent correct/);
  assert.match(summary.summaryHtml, /Assisted responses/);
  assert.match(summary.summaryHtml, /Language track across rounds/);
  assert.match(summary.summaryHtml, /Concept track across rounds/);
  assert.match(summary.summaryHtml, /Recommended next action/);
  assert.match(summary.evidenceHtml, /transfer-evidence/);

  const mapHtml = masteryMap(course, rows, { gap: '', knowledge: '', language: '' });
  assert.match(mapHtml, /Dual Mastery Map/);
  const readyHtml = readinessView(rows, [], course.name);
  assert.match(readyHtml, /Academic Readiness/);
  assert.match(readyHtml, /<details class="details-inline"><summary>Course accuracy/);
  assert.ok(gapReason(row).length > 0);
});

test('Transfer distinguishes an uncertain or missed round from cumulative mastery',()=>{
  const course=demoCourses()[0];
  const row=conceptMap(course,[])[0];
  const demonstrated={...row,gap:'Independent',language:{status:'Demonstrated',correct:6,total:6},knowledge:{status:'Demonstrated',correct:4,total:4}};
  const uncertain=transferSummary(course,demonstrated,[{correct:null,first:true,assistance:0,transferMode:'application'}],[]);
  assert.match(uncertain.summaryHtml,/no gradable, independent first responses/);
  assert.doesNotMatch(uncertain.summaryHtml,/transfer are demonstrated/);
  const missed=transferSummary(course,demonstrated,[{correct:false,first:true,assistance:0,transferMode:'application'}],[]);
  assert.match(missed.summaryHtml,/Review the missed transfer items/);
  assert.match(gapReason({...row,gap:'Knowledge Gap',literacy:{status:'Developing'}}),/Practice applying the concept in your preferred language/);
});
