import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptiveTerm,conceptEvidence,diagnosticItems,freshQuestions,gradeWritten,itemKey,readiness,transferReport,TYPES} from '../src/mastery.js';
import {recordAttempt,supportFor} from '../src/engine.js';
import {blank,load,save} from '../src/store.js';

const {preferred,terminology,comprehension,application,transfer}=TYPES;
const c={id:'arts',name:'Art history notes',subject:'Art History',preferred:'Arabic',target:'French',description:'',objective:'Read original source',confidence:'',sample:false,materials:[],sections:[],concepts:[{id:'contrast',title:'التباين',preferredTitle:'التباين',targetTitle:'Le contraste',definition:'التباين بين لونين',sourceRefs:['Notes · Page 1'],termIds:['t']}],terms:[{id:'t',original:'contraste',translation:'التباين',definition:'الفرق بين الدرجات',example:'Le contraste guide le regard.',ref:'Notes · Page 1'}],questions:[]};
const concept=c.concepts[0];
let n=0;
const a=(skill,correct,session,extra={})=>({courseId:c.id,conceptId:concept.id,questionId:`q${++n}`,itemKey:`key${n}`,termIds:['t'],mode:'diagnostic',question:'Example',skill,assessmentType:skill,language:skill===preferred?c.preferred:c.target,first:true,assistance:0,correct,at:n,session,difficulty:'Introductory',...extra});
const success=skill=>[a(skill,true,'s1'),a(skill,true,'s1'),a(skill,true,'s2')];
const failure=skill=>[a(skill,false,'s1'),a(skill,false,'s2')];
const assess=attempts=>conceptEvidence(c,concept,attempts);

test('A–D: deterministic routing uses both independent tracks and does not mistake recognition for application',()=>{
  const language=assess([...success(preferred),...failure(terminology)]);
  assert.equal(language.gap,'Language Gap');assert.equal(language.route.name,'Language Bridge');
  const knowledge=assess([...failure(preferred),...success(terminology)]);
  assert.equal(knowledge.gap,'Knowledge Gap');assert.equal(knowledge.route.name,'Concept Repair');
  assert.equal(knowledge.language.status,'Developing');
  const dual=assess([...failure(preferred),...failure(comprehension)]);
  assert.equal(dual.gap,'Dual Gap');assert.equal(dual.route.name,'Dual Foundation');
  const both=assess([...success(preferred),a(terminology,true,'s1'),a(comprehension,true,'s1'),a(application,true,'s2')]);
  assert.equal(both.gap,'Independent');assert.equal(both.route.name,'Independent Challenge');
  assert.equal(readiness([both,dual]).application,1);
});

test('E, I: assisted, legacy, uncertain, duplicate, wrong-language and single-session attempts cannot establish mastery',()=>{
  const attempts=success(preferred);
  const rows=[...attempts,a(terminology,true,'s5',{assistance:1,assessmentType:TYPES.assisted}),a(application,true,'s5',{assistance:2}),a(application,null,'s6'),a(application,true,'s6',{first:false}),a(application,true,'s7',{language:'Arabic'}),a(application,true,'s7',{skill:undefined})];
  const row=assess(rows);assert.equal(row.language.total,0);assert.equal(row.assisted,2);assert.equal(row.gap,'Insufficient Evidence');
  const original=a(application,true,'s1');
  assert.equal(assess([original,a(application,true,'s2',{itemKey:original.itemKey})]).language.total,1);
  assert.equal(assess([a(application,true,'s1'),a(application,true,'s1'),a(application,true,'s1')]).language.status,'Developing');
  assert.equal(conceptEvidence(c,concept,attempts,{correct:4}).knowledge.status,'Developing');
});

test('F–H: application transfer grows evidence, fades scoped help, and difficulty or requests restore access',()=>{
  const course=structuredClone(c), term=course.terms[0], knowledge=success(preferred);
  assert.equal(adaptiveTerm(term,[assess(knowledge)]),1);
  const first=a(terminology,true,'s3'), second=a(comprehension,true,'s3'), final=a(transfer,true,'s4',{transferMode:'application'});
  recordAttempt(course,first);recordAttempt(course,second);
  assert.equal(adaptiveTerm(term,[assess([...knowledge,first,second])]),3);
  const history=[...knowledge,first,second,final];recordAttempt(course,final);
  const row=assess(history);assert.equal(row.language.status,'Demonstrated');assert.equal(row.transferHistory.length,1);assert.equal(adaptiveTerm(term,[row]),4);
  term.record.lastRequest=final.at+1;assert.equal(adaptiveTerm(term,[row]),3);
  const miss=a(application,false,'s5');recordAttempt(course,miss);assert.equal(adaptiveTerm(term,[assess([...history,miss])]),2);
  const other=a(transfer,true,'s7',{transferMode:'reading'});
  assert.equal(assess([first,second,other]).language.status,'Developing');
});

test('freshness rejects reordered IDs and transfer reports compare only matching application items',()=>{
  const q={id:'a',conceptId:concept.id,mode:'diagnostic',evidenceType:preferred,passage:'نص',prompt:'A  prompt'};
  const qs=[q,{...q,id:'b',prompt:'A prompt'},{...q,id:'c',prompt:'Another prompt'}];
  const course={...c,questions:qs};
  assert.deepEqual(diagnosticItems(course,[],concept.id).map(x=>x.id),['a','c']);
  assert.deepEqual(freshQuestions(course,[a(preferred,true,'s1',{itemKey:itemKey(q)})],concept.id,()=>true).map(x=>x.id),['c']);
  const initial=a(application,false,'s1');
  const baseline=[initial,a(application,true,'s1',{difficulty:'Advanced'}),a(terminology,true,'s1'),a(application,true,'s1',{assistance:1})];
  const later=[a(transfer,true,'s2',{transferMode:'application'}),a(transfer,true,'s2',{transferMode:'application',assistance:2}),a(transfer,null,'s2',{transferMode:'application'})];
  const report=transferReport(later,baseline);
  assert.equal(report.independentCorrect,1);assert.equal(report.assistedCorrect,1);assert.equal(report.uncertain,1);
  assert.deepEqual(report.baseline,[initial]);assert.deepEqual(report.later,[later[0]]);
});

test('J, K: real evidence persists with Unicode language pairs; unmatched writing stays uncertain',t=>{
  const data=blank(), course=structuredClone(c);
  data.courses.push(course);data.active=course.id;data.attempts=[...success(preferred),...failure(application)];
  const values=new Map();const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}});
  t.after(()=>descriptor?Object.defineProperty(globalThis,'localStorage',descriptor):delete globalThis.localStorage);
  save(data);const reload=load();assert.equal(reload.courses[0].preferred,'Arabic');assert.equal(reload.courses[0].target,'French');assert.equal(reload.courses[0].concepts[0].preferredTitle,'التباين');
  assert.equal(assess(reload.attempts).gap,'Language Gap');
  assert.equal(gradeWritten('  CONTRASTE  ',{expected:'contraste',criteria:['Use target term']}),true);
  assert.equal(gradeWritten('التباين',{expected:'contraste',criteria:['Use target term']}),null);
});

test('a cluster of misses in the latest round does not erase evidence from the previous round',()=>{
  const history=[...success(preferred),a(terminology,false,'s1'),a(application,false,'s1'),a(terminology,false,'s2'),a(comprehension,false,'s2'),a(application,false,'s2')];
  assert.equal(assess(history).gap,'Language Gap');
  const improving=[...history,a(comprehension,true,'practice'),a(application,true,'practice')];
  assert.equal(assess(improving).language.status,'Developing');
  const updated=[...improving,a(transfer,true,'transfer',{transferMode:'application'})];
  assert.equal(assess(updated).gap,'Independent');
});

test('the Economics sample bank supports the complete Language Bridge walkthrough',async()=>{
  const {demoCourses}=await import('../src/demo.js');
  const course=demoCourses()[0], topic=course.concepts[0], history=[];
  const score=(q,correct,session,assistance=0)=>{
    const assessedTermIds=q.evidenceType===preferred?[]:q.assessedTermIds;
    const attempt=a(q.evidenceType,correct,session,{courseId:course.id,conceptId:topic.id,questionId:q.id,itemKey:itemKey(q),language:q.evidenceType===preferred?course.preferred:course.target,termIds:q.termIds,assessedTermIds,transferMode:q.transferMode,mode:q.mode,assistance});
    if(q.evidenceType!==preferred)recordAttempt(course,attempt);
    history.push(attempt);
  };
  const state=()=>conceptEvidence(course,topic,history);
  const vocab=course.terms.find(t=>t.id==='econ-term-opportunity');
  const contextual=course.terms.find(t=>t.id==='econ-term-sunk');
  for(let round=1;round<=2;round++){
    const items=diagnosticItems(course,history,topic.id);assert.equal(items.length,5);
    for(const q of items){const assisted=round===1&&q.evidenceType===comprehension;score(q,q.evidenceType===preferred||assisted,`diag${round}`,assisted?2:0);}
    assert.equal(state().gap,round===1?'Insufficient Evidence':'Language Gap');
  }
  assert.equal(state().route.name,'Language Bridge');assert.equal(adaptiveTerm(vocab,[state()]),2);
  for(const q of freshQuestions(course,history,topic.id,q=>['terminology','reading','review','independent','instructions'].includes(q.mode)).slice(0,3))score(q,true,'bridge');
  assert.equal(supportFor(contextual),1);
  const items=freshQuestions(course,history,topic.id,q=>q.transferMode==='application'&&!q.rubric);assert.equal(items.length,3);
  for(const q of items)score(q,true,'transfer');
  assert.equal(state().gap,'Independent');assert.equal(adaptiveTerm(vocab,[state()]),4);
  assert.equal(adaptiveTerm(contextual,[state()]),1);
  const [reading]=freshQuestions(course,history,topic.id,q=>q.transferMode==='reading');score(reading,false,'later');
  assert.equal(adaptiveTerm(vocab,[state()]),2);
});

test('contextual term mentions do not fade or restore adaptive support for unassessed terms',()=>{
  const course=structuredClone(c);
  course.terms.push({id:'ctx',original:'valeur',translation:'القيمة',definition:'قيمة',example:'',ref:'Notes · Page 1'});
  const target=course.terms[0], ctx=course.terms[1];
  const r1=a(terminology,true,'s1',{termIds:['t','ctx'],assessedTermIds:['t']});
  const r2=a(comprehension,true,'s1',{termIds:['t','ctx'],assessedTermIds:['t']});
  const r3=a(application,true,'s2',{termIds:['t','ctx'],assessedTermIds:['t']});
  for(const item of [r1,r2,r3])recordAttempt(course,item);
  const row=conceptEvidence(course,concept,[r1,r2,r3]);
  assert.equal(adaptiveTerm(target,[row]),4);
  assert.equal(adaptiveTerm(ctx,[row]),1);
});
