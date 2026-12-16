export const LAB_KEY = 'acadelingo-lab-v1';
export const LAB_STAGES = Object.freeze(['diagnose', 'learn', 'transfer']);

export function stageForMode(mode) {
  if (mode === 'diagnostic') return 'diagnose';
  if (mode === 'transfer') return 'transfer';
  return 'learn';
}

export function normalizeView(view) {
  if (view === 'diagnostic' || view === 'practice' || view === 'lab') return 'lab';
  if (view === 'path') return 'progress';
  if (['overview', 'courses', 'reader', 'dictionary', 'progress', 'settings'].includes(view)) return view;
  return 'overview';
}

export function blankCourseLab() {
  return {
    stage: 'diagnose',
    conceptId: '',
    practiceMode: 'auto',
    transferMode: 'application',
    transferWritten: false,
    runs: { diagnose: null, learn: null, transfer: null },
  };
}

export function blankLabState() {
  return { view: 'overview', courses: {} };
}

export function ensureCourseLab(lab, courseId) {
  if (!courseId) return blankCourseLab();
  if (!lab.courses[courseId]) lab.courses[courseId] = blankCourseLab();
  const entry = lab.courses[courseId];
  if (!LAB_STAGES.includes(entry.stage)) entry.stage = 'diagnose';
  if (!entry.runs || typeof entry.runs !== 'object') entry.runs = { diagnose: null, learn: null, transfer: null };
  for (const s of LAB_STAGES) {
    if (!Object.hasOwn(entry.runs, s)) entry.runs[s] = null;
  }
  return entry;
}

export function setLabStage(lab, courseId, stage) {
  const nextStage = LAB_STAGES.includes(stage) ? stage : 'diagnose';
  const entry = ensureCourseLab(lab, courseId);
  entry.stage = nextStage;
  return entry;
}

export function beginLabRun(lab, courseId, run) {
  const stage = stageForMode(run.mode);
  const entry = ensureCourseLab(lab, courseId);
  entry.stage = stage;
  if (run.conceptId) entry.conceptId = run.conceptId;
  entry.runs[stage] = run;
  return { stage, entry };
}

export function activeLabRun(lab, courseId, stage = null) {
  if (!courseId) return null;
  const entry = ensureCourseLab(lab, courseId);
  const targetStage = stage && LAB_STAGES.includes(stage) ? stage : entry.stage;
  const run = entry.runs[targetStage];
  if (!run || run.courseId !== courseId) return null;
  return run;
}

export function clearLabRun(lab, courseId, stage = null) {
  if (!courseId) return;
  const entry = ensureCourseLab(lab, courseId);
  const targetStage = stage && LAB_STAGES.includes(stage) ? stage : entry.stage;
  entry.runs[targetStage] = null;
}

export function clearDoneLabRun(lab, courseId, stage = null) {
  const run = activeLabRun(lab, courseId, stage);
  if (!run?.done) return false;
  clearLabRun(lab, courseId, stage);
  return true;
}

export function clearCourseLab(lab, courseId) {
  if (courseId && lab.courses) delete lab.courses[courseId];
}

function validRun(run, courseId) {
  return Boolean(
    run &&
    typeof run === 'object' &&
    run.courseId === courseId &&
    typeof run.mode === 'string' &&
    Array.isArray(run.items) &&
    Array.isArray(run.results) &&
    Number.isInteger(run.index) &&
    run.index >= 0 &&
    typeof run.done === 'boolean'
  );
}

export function loadLabState(validCourseIds = []) {
  const fallback = blankLabState();
  try {
    const raw = globalThis.localStorage?.getItem(LAB_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    const idSet = new Set(validCourseIds);
    const next = { view: normalizeView(parsed.view), courses: {} };
    if (parsed.courses && typeof parsed.courses === 'object') {
      for (const [courseId, value] of Object.entries(parsed.courses)) {
        if (idSet.size && !idSet.has(courseId)) continue;
        if (!value || typeof value !== 'object') continue;
        const entry = blankCourseLab();
        entry.stage = LAB_STAGES.includes(value.stage) ? value.stage : 'diagnose';
        if (typeof value.conceptId === 'string') entry.conceptId = value.conceptId;
        if (typeof value.practiceMode === 'string') entry.practiceMode = value.practiceMode;
        if (['application', 'reading', 'instructions'].includes(value.transferMode)) entry.transferMode = value.transferMode;
        entry.transferWritten = Boolean(value.transferWritten);
        if (value.runs && typeof value.runs === 'object') {
          for (const stage of LAB_STAGES) {
            if (validRun(value.runs[stage], courseId)) entry.runs[stage] = value.runs[stage];
          }
        }
        next.courses[courseId] = entry;
      }
    }
    return next;
  } catch {
    return fallback;
  }
}

export function saveLabState(lab) {
  try {
    globalThis.localStorage?.setItem(LAB_KEY, JSON.stringify(lab));
  } catch {
    // Ignore storage quota errors for ephemeral lab session cache; main learning data uses save().
  }
}

export function resetLabState() {
  try {
    globalThis.localStorage?.removeItem(LAB_KEY);
  } catch {
    // Ignore storage access errors.
  }
  return blankLabState();
}
