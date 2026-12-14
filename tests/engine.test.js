import test from 'node:test';
import assert from 'node:assert/strict';
import {assessedTermIdsFor,chunkPages,diagnostic,metrics,recordAttempt,supportFor,termRecord,isDue,DAY} from '../src/engine.js';
import {demoCourses} from '../src/demo.js';
import {blank,migrateData,validateBackup} from '../src/store.js';

const attempt=(questionId,session,assistance=0,correct=true,first=true)=>({questionId,session,assistance,correct,first,termIds:['t'],at:1000});
const course=()=>({terms:[{id:'t',original:'機会費用'}]});

test('mastery requires distinct unassisted first attempts across sessions',()=>{
  const c=course(),t=c.terms[0];
  t.record={...termRecord(t),encounters:20,requests:5};
  assert.equal(supportFor(t),1);
  recordAttempt(c,attempt('a','s1',1));
  assert.equal(t.record.independent,0);
  recordAttempt(c,attempt('a','s2',0,true,false));
  assert.equal(t.record.independent,0);
  recordAttempt(c,attempt('b','s1'));
  recordAttempt(c,attempt('c','s1'));
  recordAttempt(c,attempt('d','s1'));
  assert.equal(supportFor(t),3);
  recordAttempt(c,attempt('e','s2'));
  assert.equal(supportFor(t),4);
  assert.equal(t.record.nextReview,1000+7*DAY);
  assert.equal(isDue(t,1000+7*DAY),true);
  recordAttempt(c,attempt('f','s2',0,false));
  assert.equal(supportFor(t),2);
  assert.deepEqual(t.record.streak,[]);
});
test('one term fades without changing another',()=>{
  const c=course();c.terms.push({id:'other',original:'別'});
  for(const [q,s] of [['a','s1'],['b','s1'],['c','s2']]) recordAttempt(c,attempt(q,s));
  assert.deepEqual(c.terms.map(supportFor),[4,1]);
});
test('metric denominators separate preferred concept, target independent, reliance, transfer, repeats, and sample sufficiency',()=>{
  const empty=metrics([]);
  assert.equal(empty.independent,null);
  assert.equal(empty.conceptAccuracy,null);
  assert.equal(empty.reliance,null);
  assert.equal(empty.transferAccuracy,null);
  assert.deepEqual(empty.distribution,[0,0,0]);
  assert.deepEqual(empty.sufficient,{independent:false,concept:false,reliance:false,transfer:false});

  const m=metrics([
    {...attempt('p1','s1',0,true,true),skill:'preferred-concept'},
    {...attempt('p2','s1',0,false,true),skill:'preferred-concept'},
    {...attempt('t1','s1',0,true,true),skill:'target-terminology'},
    {...attempt('t2','s1',0,false,true),skill:'target-application'},
    {...attempt('t3','s1',2,true,true),skill:'target-comprehension'},
    {...attempt('t3','s2',0,true,false),skill:'target-comprehension'},
    {...attempt('tr1','s2',0,true,true),skill:'independent-transfer'},
    {...attempt('wr1','s2',0,null,true),skill:'independent-transfer'},
  ]);
  assert.equal(m.conceptAccuracy,0.5);
  assert.equal(m.conceptN,2);
  assert.equal(m.independent,2/3);
  assert.equal(m.independentN,3);
  assert.equal(m.reliance,1/5);
  assert.equal(m.relianceN,5);
  assert.deepEqual(m.distribution,[4,0,1]);
  assert.equal(m.repeatedN,1);
  assert.equal(m.transferN,1);
  assert.equal(m.transferAccuracy,1);
  assert.equal(m.uncertainN,1);
  assert.equal(m.total,8);
  assert.deepEqual(m.sufficient,{independent:true,concept:true,reliance:true,transfer:false});
});

test('assessedTermIds prevents multi-term inflation and migration safely rebuilds legacy records',()=>{
  const c={terms:[{id:'t1',original:'A'},{id:'t2',original:'B'},{id:'t3',original:'C'}],questions:[
    {id:'q-multi',termIds:['t1','t2'],assessedTermIds:['t1']},
  ]};
  for(const [q,s] of [['q1','s1'],['q2','s1'],['q3','s2']]){
    recordAttempt(c,{questionId:q,session:s,assistance:0,correct:true,first:true,termIds:['t1','t2','t3'],assessedTermIds:['t1'],at:1000});
  }
  assert.deepEqual(c.terms.map(supportFor),[4,1,1]);
  assert.deepEqual(assessedTermIdsFor({skill:'preferred-concept',termIds:['t1'],assessedTermIds:['t1']}),[]);

  const legacy=blank();
  const econ=demoCourses()[0];
  const sunk=econ.terms.find(t=>t.id==='econ-term-sunk');
  const opp=econ.terms.find(t=>t.id==='econ-term-opportunity');
  opp.record={encounters:4,requests:1,lastRequest:900,independent:1,assisted:0,incorrect:0,streak:[{questionId:'econ-q-reading',session:'s1'}],lastReview:1000,nextReview:2000,status:'Learning'};
  sunk.record={encounters:2,requests:0,independent:3,assisted:0,incorrect:0,streak:[{questionId:'econ-q-reading',session:'s1'},{questionId:'econ-q-diag-library',session:'s1'},{questionId:'econ-q-term',session:'s2'}],lastReview:1000,nextReview:2000,status:'Independent'};
  legacy.courses.push(econ);
  legacy.attempts.push(
    {courseId:econ.id,questionId:'econ-q-reading',conceptId:'econ-concept-choice',termIds:['econ-term-opportunity','econ-term-sunk'],session:'s1',mode:'reading',question:'Q',assistance:0,first:true,correct:true,at:1000},
    {courseId:econ.id,questionId:'econ-q-term',conceptId:'econ-concept-choice',termIds:['econ-term-opportunity'],session:'s2',mode:'terminology',question:'Q2',assistance:0,first:true,correct:true,at:2000},
    {courseId:econ.id,questionId:'legacy-multi',conceptId:'econ-concept-choice',termIds:['econ-term-opportunity','econ-term-sunk','econ-term-marginal'],session:'s3',mode:'review',question:'Q3',assistance:0,first:true,correct:true,at:3000},
  );
  const migrated=migrateData(legacy);
  const migratedOpp=migrated.courses[0].terms.find(t=>t.id==='econ-term-opportunity');
  const migratedSunk=migrated.courses[0].terms.find(t=>t.id==='econ-term-sunk');
  const migratedMarginal=migrated.courses[0].terms.find(t=>t.id==='econ-term-marginal');
  assert.equal(migratedOpp.record.encounters,4);
  assert.equal(migratedOpp.record.requests,1);
  assert.equal(migratedOpp.record.status,'Developing independence');
  assert.equal(migratedSunk.record.encounters,2);
  assert.equal(migratedSunk.record.status,'Not assessed');
  assert.equal(migratedMarginal.record.status,'Not assessed');
  assert.deepEqual(migrated.attempts[2].assessedTermIds,[]);
});
test('diagnostic waits for evidence and distinguishes patterns',()=>{
  assert.equal(diagnostic([attempt('a','s',2)])[0],'Insufficient evidence');
  assert.equal(diagnostic([attempt('a','s',0,false),attempt('b','s',1)])[0],'Possible terminology gap');
  assert.equal(diagnostic([attempt('a','s',0,false),attempt('b','s',2)])[0],'Possible language comprehension gap');
  assert.equal(diagnostic([attempt('a','s',2,false),attempt('b','s',2,false)])[0],'Possible subject knowledge gap');
  assert.equal(diagnostic([attempt('a','s'),attempt('b','s')])[0],'Independent responses');
});
test('slicing does not lose characters, Unicode pairs, or source refs',()=>{
  const text='x'.repeat(5499)+'🍲'+'日本語\n'.repeat(3000);
  const result=chunkPages([{ref:'Page 7',text}]);
  assert.ok(result.length>1);
  assert.equal(result.flat().map(p=>p.original).join(''),text);
  assert.ok(result.every(g=>g.reduce((n,p)=>n+p.original.length,0)<=5500));
  assert.ok(result.flat().every(p=>p.ref==='Page 7'&&!/[\uD800-\uDBFF]$/u.test(p.original)));
});
test('both sample courses roundtrip without pre-seeded progress; malformed backups are rejected',()=>{
  const state={...blank(),courses:demoCourses()};
  assert.equal(state.courses.length,2);
  assert.equal(state.attempts.length,0);
  assert.ok(state.courses.every(c=>c.terms.every(t=>supportFor(t)===1)));
  assert.deepEqual(validateBackup(JSON.parse(JSON.stringify(state))),state);
  state.courses[0].questions[0].correctIndex=200;
  assert.throws(()=>validateBackup(state),/compatible/);
});

test('short source paragraphs still respect the server item cap',()=>{
  const pages=Array.from({length:70},(_,i)=>({ref:`Page ${i}`,text:'短い。'}));
  const chunks=chunkPages(pages);
  assert.deepEqual(chunks.map(c=>c.length),[30,30,10]);
});
