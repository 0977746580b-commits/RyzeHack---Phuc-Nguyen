import { assessedTermIdsFor, supportFor, termRecord } from './engine.js';

export const THRESHOLDS = Object.freeze({minimum:2, correct:3, misses:2, sessions:2});
export function validThresholds(value){
  return Boolean(value && typeof value==='object' && Object.keys(THRESHOLDS).every(key=>Number.isInteger(value[key])&&value[key]>=2&&value[key]<=20) && value.correct>=value.minimum && value.misses>=value.minimum && value.sessions<=Math.min(value.correct,value.misses));
}
export const TYPES = Object.freeze({preferred:'preferred-concept', terminology:'target-terminology', comprehension:'target-comprehension', application:'target-application', assisted:'assisted-practice', transfer:'independent-transfer'});
export const TRANSFER_MODES = Object.freeze({application:'Concept application',reading:'Academic reading',instructions:'Academic instructions'});
export const GAPS = ['Language Gap','Knowledge Gap','Dual Gap','Independent','Insufficient Evidence'];
export const STAGES = [TYPES.preferred,TYPES.terminology,TYPES.comprehension,TYPES.application];
const targetTypes = [TYPES.terminology,TYPES.comprehension,TYPES.application,TYPES.transfer];
const isApplication = a => a.skill===TYPES.application || (a.skill===TYPES.transfer && a.transferMode==='application');
export const routeDetails = {
  'Language Gap': {name:'Language Bridge',activity:'Review contextual terms, then try target-language application.',objective:'Use the concept in the target academic language without translation.'},
  'Knowledge Gap': {name:'Concept Repair',activity:'Review the concept and a worked example, then try a new concept question.',objective:'Apply the underlying concept, rather than just recognize its terminology.'},
  'Dual Gap': {name:'Dual Foundation',activity:'Establish the concept in your preferred language, then connect it to target-language terms and bilingual reading.',objective:'Explain the concept first and then apply it in the target language.'},
  'Independent': {name:'Independent Challenge',activity:'Apply the concept in a fresh target-language passage or scenario.',objective:'Check that your understanding transfers beyond familiar questions.'},
  'Insufficient Evidence': {name:'Further Assessment',activity:'Answer comparable preferred- and target-language questions.',objective:'Collect enough evidence to choose an appropriate activity.'},
};
const textKey = s => (s??'').normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();
export const itemKey = q => JSON.stringify([textKey(q.passage),textKey(q.prompt)]);
const distinct = attempts => {
  const keys=new Set();
  return attempts.filter(a=>{const key=a.itemKey||a.questionId;if(keys.has(key))return false;keys.add(key);return true;});
};
const sessions = attempts => new Set(attempts.map(a=>a.session)).size;
export const independent = a => a.first && a.assistance===0 && typeof a.correct==='boolean';
const languageMatch = (a,lang) => textKey(a.language)===textKey(lang);
function evidence(attempts, thresholds, requireApplication=false) {
  const rows=distinct(attempts.filter(independent));
  const correct=rows.filter(a=>a.correct);
  const recent=rows.slice(-Math.max(thresholds.correct,thresholds.misses*thresholds.sessions+2));
  const misses=recent.filter(a=>!a.correct);
  let streak=[];for(const row of rows) {if(row.correct) streak.push(row);else streak=[];}
  let status='Not assessed';
  if(rows.length>=thresholds.minimum){
    if(streak.length>=thresholds.correct && sessions(streak)>=thresholds.sessions && (!requireApplication||streak.some(isApplication))) status='Demonstrated';
    else if(streak.length<2 && misses.length>=thresholds.misses && sessions(misses)>=thresholds.sessions) status='Needs support';
    else status='Developing';
  }
  return {status,total:rows.length,correct:correct.length,sessions:sessions(rows),applicationCorrect:correct.filter(isApplication).length};
}
export function conceptEvidence(course, concept, attempts, settings={}) {
  const thresholds={...THRESHOLDS,...settings};
  const history=attempts.filter(a=>a.courseId===course.id&&a.conceptId===concept.id).sort((a,b)=>a.at-b.at);
  const preferred=history.filter(a=>a.skill===TYPES.preferred && languageMatch(a,course.preferred));
  const target=history.filter(a=>targetTypes.includes(a.skill) && languageMatch(a,course.target));
  const knowledge=evidence(preferred,thresholds);
  const language=evidence(target,thresholds,true);
  const literacy=evidence(target.filter(a=>[TYPES.terminology,TYPES.comprehension].includes(a.skill)),thresholds);
  const k=knowledge.status,l=language.status;
  let gap='Insufficient Evidence';
  if(k==='Demonstrated'&&l==='Demonstrated')gap='Independent';
  else if(k==='Demonstrated'&&l==='Needs support')gap='Language Gap';
  else if(k==='Needs support'&&(l==='Demonstrated'||literacy.status==='Demonstrated'))gap='Knowledge Gap';
  else if(k==='Needs support'&&l==='Needs support')gap='Dual Gap';
  return {...concept,courseId:course.id,subject:course.subject,preferredTitle:concept.preferredTitle||concept.title,targetTitle:concept.targetTitle||'',
    sourceRefs:concept.sourceRefs?.length?concept.sourceRefs:[...new Set(course.questions.filter(q=>q.conceptId===concept.id).map(q=>q.ref))],
    termIds:[...new Set([...(concept.termIds||[]),...course.questions.filter(q=>q.conceptId===concept.id).flatMap(q=>q.termIds)])],prerequisiteIds:concept.prerequisiteIds||[],
    knowledge,language,literacy,gap,route:routeDetails[gap],history,lastAssessment:history.at(-1)?.at??null,transferHistory:target.filter(a=>a.skill===TYPES.transfer),
    assisted:target.filter(a=>a.assistance>0).length};
}
export function conceptMap(course,attempts,settings){return course.concepts.map(concept=>conceptEvidence(course,concept,attempts,settings));}
export function prioritized(rows){
  const order=['Dual Gap','Knowledge Gap','Language Gap','Insufficient Evidence','Independent'];
  return rows.slice().sort((a,b)=>order.indexOf(a.gap)-order.indexOf(b.gap));
}
export function adaptiveTerm(term,rows){
  const base=supportFor(term);
  const related=rows.filter(row=>row.termIds.includes(term.id));
  const latest=related.flatMap(row=>row.history).filter(a=>targetTypes.includes(a.skill)&&assessedTermIdsFor(a).includes(term.id)&&a.correct!==null).sort((a,b)=>a.at-b.at).at(-1);
  // Never fade on preferred-language evidence. Term-specific requests or new target-language difficulty can restore inline help.
  if(latest&&(latest.assistance>0||!latest.correct))return Math.min(2,base);
  const record=termRecord(term);
  if(record.lastRequest && (!latest || record.lastRequest>latest.at)) return Math.min(3,base);
  if(base===3&&record.streak.length>=2&&related.some(row=>row.language.status==='Demonstrated')&&latest?.correct)return 4;
  return base;
}
export function freshQuestions(course,attempts,conceptId,predicate){
  const used=attempts.filter(a=>a.courseId===course.id);
  const ids=new Set(used.map(a=>a.questionId)), keys=new Set(used.map(a=>a.itemKey).filter(Boolean));
  for(const question of course.questions) if(ids.has(question.id))keys.add(itemKey(question));
  return course.questions.filter(q=>q.conceptId===conceptId&&predicate(q)&&!ids.has(q.id)&&!keys.has(itemKey(q))&&(keys.add(itemKey(q)),true));
}
export function diagnosticItems(course,attempts,conceptId){
  const fresh=freshQuestions(course,attempts,conceptId,q=>q.mode==='diagnostic'&&STAGES.includes(q.evidenceType));
  return STAGES.flatMap(type=>fresh.filter(q=>q.evidenceType===type).slice(0,type===TYPES.preferred?2:1));
}
export function readiness(rows){
  const count=gap=>rows.filter(r=>r.gap===gap).length;
  return {total:rows.length,assessed:rows.filter(r=>r.knowledge.total||r.language.total||r.assisted).length,application:rows.filter(r=>r.language.applicationCorrect>0&&r.language.status==='Demonstrated').length,independent:count('Independent'),language:count('Language Gap'),knowledge:count('Knowledge Gap'),dual:count('Dual Gap'),insufficient:count('Insufficient Evidence')};
}
export function transferReport(attempts,history){
  const now=attempts.slice().sort((a,b)=>a.at-b.at);
  const sameFormat=(a,t)=>(a.responseFormat||'choice')===(t.responseFormat||'choice');
  const comparableInitial=history.filter(a=>independent(a)&&a.mode==='diagnostic'&&a.skill===TYPES.application&&now.some(t=>independent(t)&&t.transferMode==='application'&&t.courseId===a.courseId&&t.conceptId===a.conceptId&&languageMatch(t,a.language)&&t.difficulty===a.difficulty&&sameFormat(a,t)&&a.at<now[0]?.at));
  const comparableLater=now.filter(t=>independent(t)&&t.transferMode==='application'&&comparableInitial.some(a=>a.courseId===t.courseId&&a.conceptId===t.conceptId&&languageMatch(a,t.language)&&a.difficulty===t.difficulty&&sameFormat(a,t)));
  return {independentCorrect:now.filter(a=>independent(a)&&a.correct).length,assistedCorrect:now.filter(a=>a.assistance>0&&a.correct===true).length,incorrect:now.filter(a=>a.correct===false).length,uncertain:now.filter(a=>a.correct===null).length,assistance:[0,1,2].map(level=>now.filter(a=>a.assistance===level).length),baseline:distinct(comparableInitial),later:distinct(comparableLater)};
}

export function evidenceSnapshot(row){return row?{knowledge:row.knowledge.status,language:row.language.status,gap:row.gap}:null;}
export function gradeWritten(answer,rubric){
  const accepted=[rubric.expected,...(rubric.accepted||[])].map(textKey).filter(Boolean);
  return accepted.includes(textKey(answer))?true:null;
}
