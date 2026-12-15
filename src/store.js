import {DEFAULT_INTERVALS,recordAttempt,termRecord} from './engine.js';
import {upgradeDemo} from './demo-transition.js';
import {GAPS,TYPES,TRANSFER_MODES,validThresholds} from './mastery.js';
import {validGlossary} from './glossary.js';
const KEY = 'acadelingo-v2';
const LEGACY_KEY = 'lingua-gap-v2';
export const blank = () => ({version:2,profile:{name:'',intervals:[...DEFAULT_INTERVALS]},courses:[],attempts:[],active:null});
export const id = () => crypto.randomUUID();
const str = v => typeof v === 'string';
const rec = v => v && typeof v === 'object' && !Array.isArray(v);
const list = (v, f) => Array.isArray(v) && v.every(f);
const fields = (...keys) => v => rec(v) && keys.every(k=>str(v[k]));
const optional = (value, fn) => value === undefined || fn(value);
const page = fields('ref','text');
const paragraph = v => fields('original','translation')(v) && optional(v.ref,str) && optional(v.uncertainty,str);
const review = r => r === undefined || (rec(r) && ['encounters','requests','independent','assisted','incorrect'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0) && ['lastReview','nextReview'].every(k=>r[k]===null||Number.isFinite(r[k])) && ['Not assessed','Learning','Needs support','Developing independence','Independent'].includes(r.status) && list(r.streak,fields('questionId','session')) && optional(r.lastRequest,Number.isFinite));
const skill = v => Object.values(TYPES).includes(v);
const transferMode = v => Object.hasOwn(TRANSFER_MODES,v);
const rubric = v => fields('expected')(v)&&list(v.criteria,str)&&v.criteria.length>0&&optional(v.accepted,a=>list(a,str));
const concept = c => fields('id','title','definition')(c)&&['preferredTitle','targetTitle'].every(k=>optional(c[k],str))&&['sourceRefs','termIds','prerequisiteIds'].every(k=>optional(c[k],a=>list(a,str)));
const snapshot = v => v===null || (fields('knowledge','language','gap')(v)&&GAPS.includes(v.gap));
const question = q => fields('id','mode','conceptId','ref','difficulty','prompt','translatedPrompt','passage','translatedPassage','explanation')(q) && list(q.termIds,str) && optional(q.assessedTermIds,a=>list(a,str)) && list(q.options,str) && list(q.translatedOptions,str) && q.translatedOptions.length===q.options.length && Number.isInteger(q.correctIndex) && (q.rubric?(q.options.length===0&&q.correctIndex===-1):(q.options.length>=2&&q.correctIndex>=0&&q.correctIndex<q.options.length)) && optional(q.evidenceType,skill) && optional(q.transferMode,transferMode) && optional(q.rubric,rubric);
function repairMissingSectionExcerpts(course) {
  if (!Array.isArray(course?.sections) || !course.sections.length) return course;
  const sectionIds = new Set(course.sections.map(s => s.id));
  const byMaterial = new Map();
  for (const s of course.sections) {
    if (!s.materialId) continue;
    if (!byMaterial.has(s.materialId)) byMaterial.set(s.materialId, []);
    byMaterial.get(s.materialId).push(s);
  }
  const remap = (item, refs) => {
    if (!item?.sourceExcerpt?.sectionId || sectionIds.has(item.sourceExcerpt.sectionId) || !item.materialId) return;
    const candidates = byMaterial.get(item.materialId);
    if (!candidates?.length) return;
    const match = [item.sourceExcerpt.ref, ...refs].filter(Boolean).map(r => candidates.find(s => s.ref === r || s.paragraphs?.some(p => p.ref === r))).find(Boolean) ?? candidates[0];
    const keepRef = item.sourceExcerpt.ref && (match.ref === item.sourceExcerpt.ref || match.paragraphs?.some(p => p.ref === item.sourceExcerpt.ref));
    item.sourceExcerpt = keepRef ? { sectionId: match.id, ref: item.sourceExcerpt.ref } : { sectionId: match.id };
  };
  for (const concept of course.concepts ?? []) remap(concept, concept.sourceRefs ?? []);
  for (const q of course.questions ?? []) remap(q, [q.ref]);
  return course;
}
export function migrateData(data) {
  data.courses = data.courses.map(c => repairMissingSectionExcerpts(upgradeDemo(c)));
  const byCourse = new Map();
  for (const a of data.attempts) {
    if (!byCourse.has(a.courseId)) byCourse.set(a.courseId, []);
    byCourse.get(a.courseId).push(a);
  }
  for (const course of data.courses) {
    const listAttempts = byCourse.get(course.id) || [];
    if (!listAttempts.some(a => !Array.isArray(a.assessedTermIds))) continue;
    for (const a of listAttempts) {
      if (Array.isArray(a.assessedTermIds)) continue;
      if (a.skill === TYPES.preferred) { a.assessedTermIds = []; continue; }
      const q = course.questions.find(x => x.id === a.questionId);
      if (q && Array.isArray(q.assessedTermIds)) a.assessedTermIds = [...q.assessedTermIds];
      else if (a.termIds.length === 1) a.assessedTermIds = [...a.termIds];
      else a.assessedTermIds = [];
    }
    for (const t of course.terms) {
      const prev = termRecord(t);
      t.record = {encounters:prev.encounters, requests:prev.requests, ...(prev.lastRequest!==undefined?{lastRequest:prev.lastRequest}:{}), independent:0, assisted:0, incorrect:0, streak:[], lastReview:null, nextReview:null, status:'Not assessed'};
    }
    const sorted = listAttempts.slice().sort((a,b) => a.at - b.at);
    for (const a of sorted) a.changes = recordAttempt(course, a, data.profile.intervals);
  }
  return data;
}
export function validateBackup(data) {
  const valid = rec(data) && data.version===2 && rec(data.profile) && str(data.profile.name) && list(data.profile.intervals,n=>Number.isInteger(n)&&n>=1&&n<=365) && data.profile.intervals.length===3 && optional(data.profile.mastery,validThresholds) && (str(data.active)||data.active===null) && list(data.courses,c=>fields('id','name','subject','preferred','target','description','objective','confidence')(c) && typeof c.sample==='boolean' && optional(c.objectives,v=>list(v,str)) && optional(c.glossary,validGlossary) && list(c.materials,m=>fields('id','title')(m)&&list(m.pages,page)) && list(c.sections,s=>fields('id','title','ref')(s)&&list(s.paragraphs,paragraph)) && list(c.concepts,concept) && list(c.terms,t=>fields('id','original','translation','definition','example','ref')(t)&&review(t.record)) && list(c.questions,question)) && list(data.attempts,a=>fields('courseId','questionId','conceptId','session','mode','question')(a)&&list(a.termIds,str)&&optional(a.assessedTermIds,v=>list(v,str))&&[0,1,2].includes(a.assistance)&&(typeof a.correct==='boolean'||a.correct===null)&&optional(a.skill,skill)&&optional(a.assessmentType,skill)&&optional(a.transferMode,transferMode)&&['language','itemKey','explanation','difficulty'].every(k=>optional(a[k],str))&&optional(a.responseFormat,v=>v==='choice'||v==='writing')&&optional(a.before,snapshot)&&optional(a.after,snapshot)&&optional(a.manual,v=>typeof v==='boolean')&&typeof a.first==='boolean'&&Number.isFinite(a.at)&&optional(a.changes,v=>list(v,fields('termId','term','from','to'))));
  if (!valid) throw new Error('Choose a compatible AcadeLingo v2 backup.');
  return migrateData(data);
}
export function load() {
  try { const raw=localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY);return raw?validateBackup(JSON.parse(raw)):blank(); }
  catch { return blank(); }
}
export function save(data) {
  try { localStorage.setItem(KEY,JSON.stringify(data)); }
  catch { throw new Error('Browser storage is unavailable or full. Export your learning data before closing this tab.'); }
}
