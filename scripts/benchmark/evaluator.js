import { validateStudyOutput } from '../../server/study-contract.js';

export const RUBRIC_WEIGHTS = Object.freeze({
  sourceFidelity: 0.25,
  academicAccuracy: 0.25,
  targetLanguageQuality: 0.2,
  questionQuality: 0.2,
  teachingUsefulness: 0.1,
});

const norm = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

// Workload fulfillment is deliberately separate from production validation and
// offline expert review. Literal novelty is a proxy, not semantic equivalence.
export function evaluateTask(task, call) {
  if (call.kind !== 'completed') return { ...call, appValid: false, fulfillment: null };
  const result = validateStudyOutput(call.text ?? '', task.input);
  if (!result.ok) {
    return { ...call, kind: `local_${result.kind}`, code: result.code, path: result.path, appValid: false, fulfillment: null };
  }
  const data = result.data;
  const fulfillment = {};
  const { operation, mode, avoid, writing } = task.input;
  if (operation === 'feedback') {
    fulfillment.expectedVerdict = task.reference.feedbackCase.expectedAssessments.includes(data.assessment) &&
      !task.reference.feedbackCase.disallowedAssessments.includes(data.assessment);
  } else if (operation === 'analyze') {
    fulfillment.requestedCount = data.questions.length >= 10 && data.questions.length <= 12;
    fulfillment.standardModes = ['terminology', 'reading', 'instructions', 'independent', 'review'].every(m => data.questions.some(q => q.mode === m));
  } else if (mode === 'transfer') {
    fulfillment.requestedCount = data.questions.filter(q => !q.rubric).length === 3 &&
      data.questions.filter(q => q.rubric).length === (writing ? 1 : 0);
  } else if (mode === 'diagnostic') {
    fulfillment.requestedCount = data.questions.length === 5;
  } else {
    fulfillment.requestedCount = data.questions.length === 4;
  }
  if (avoid?.length) {
    fulfillment.literalNovelty = data.questions.every(q => avoid.every(a => !norm(`${q.passage} ${q.prompt}`).includes(norm(a))));
  }
  const signature = operation === 'feedback' ? data.assessment : mode === 'diagnostic'
    ? data.questions.map(q => `${q.evidenceType}:${q.difficulty}`).sort().join('|') : null;
  return { ...call, kind: 'app_valid', appValid: true, fulfillment, signature };
}
