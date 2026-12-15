import { createStudyHandler } from '../server/study.js';
import { studyFailureWarning } from '../server/study-diagnostics.js';

const study = createStudyHandler(process.env, (...args) => globalThis.fetch(...args), {
  onStudyFailure: diagnostic => console.warn(studyFailureWarning(diagnostic)),
});

export default { fetch: study };
