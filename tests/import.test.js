import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeMaterial,feedbackPayload,freshGeneratedQuestions,questionContext,rawSections,sourceChunks} from '../src/live.js';
import {itemKey} from '../src/mastery.js';
import {blank,validateBackup} from '../src/store.js';

function batch(source){
  const {ref,original}=source[0];
  return {
    translations:source.map(()=>({title:'Notes',translation:'Translated text',uncertainty:''})),objectives:['Read the source'],
    concepts:[{id:'c',title:'Concept',preferredTitle:'Concept',targetTitle:'概念',definition:'Definition',sourceRefs:[ref],termIds:['t'],prerequisiteIds:[]}],
    terms:[{id:'t',original:original[0],translation:'Term',definition:'Meaning',example:original[0],ref}],
    questions:[{mode:'terminology',evidenceType:'target-terminology',transferMode:null,rubric:null,termIds:['t'],assessedTermIds:['t'],conceptId:'c',ref,difficulty:'Introductory',prompt:'どれですか？',translatedPrompt:'Which is it?',passage:'',translatedPassage:'',options:['甲','乙','丙'],translatedOptions:['A','B','C'],correctIndex:0,explanation:'A is correct.'}]
  };
}

test('material workflow keeps originals and reuses a validated batch after a recoverable server failure',async t=>{
  const paragraphs=['甲'.repeat(5000),'乙'.repeat(5000)];
  const material={id:'m',title:'Notes',pages:[{ref:'Page 2',text:paragraphs.join('\n\n')}]};
  assert.deepEqual(rawSections(material).flatMap(s=>s.paragraphs.map(p=>p.original)),paragraphs);
  const c={subject:'Literature',preferred:'English',target:'Japanese',terms:[]};
  const read=[];
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=>assert.fail('sessionStorage must not be read for AI requests')}});
  t.after(()=>descriptor?Object.defineProperty(globalThis,'sessionStorage',descriptor):delete globalThis.sessionStorage);
  t.mock.method(globalThis,'fetch',async (_,req)=>{
    const input=JSON.parse(req.body);
    read.push(input.source[0].original[0]);
    assert.equal(input.consent,true);
    assert.equal(Object.hasOwn(input,'accessCode'),false);
    if(read.length===2)return Response.json({error:'Temporary failure'},{status:502});
    return Response.json(batch(input.source));
  });
  await assert.rejects(analyzeMaterial(c,material,()=>{}),/Temporary failure/);
  const result=await analyzeMaterial(c,material,()=>{});
  assert.deepEqual(read,['甲','乙','乙']);
  assert.deepEqual(result.sections.map(s=>s.paragraphs[0].original),paragraphs);
  assert.equal(result.questions[1].termIds[0],result.terms[1].id);
  assert.equal(result.questions[1].assessedTermIds[0],result.terms[1].id);
  assert.equal(result.questions[1].conceptId,result.concepts[1].id);
  assert.equal(result.sections[0].ref,'Notes · Page 2');
  assert.equal(result.sections[1].ref,result.sections[0].ref);
  const duplicate=rawSections({id:'another-import',title:material.title,pages:[{ref:'Page 2',text:'Another import'}]})[0];
  const course={id:'live',name:'Literature',description:'',objective:'Study literature',confidence:'',sample:false,...c,...result,materials:[material],sections:[duplicate,...result.sections]};
  const {courses:[roundtrip]}=validateBackup(JSON.parse(JSON.stringify({...blank(),courses:[course],active:course.id})));
  for(const scope of [roundtrip.concepts[1],roundtrip.questions[1]]){
    const context=questionContext(roundtrip,{sourceExcerpt:scope.sourceExcerpt,refs:['Notes · Page 2']});
    assert.equal(context.sourceExcerpt.sectionId,result.sections[1].id);
    assert.deepEqual(context.source,sourceChunks(material)[1]);
  }
  assert.deepEqual(questionContext({sections:[duplicate]},roundtrip.questions[1]).source,[]);
});

test('a stale or damaged analysis cache is not used and invalid HTTP 200 analysis is not cached',async t=>{
  const c={subject:'Literature',preferred:'English',target:'Japanese',terms:[]};
  const material={id:'m',title:'Notes',pages:[{ref:'Page 1',text:'甲'}]};
  const [source]=sourceChunks(material);
  material.analysisCache=[{key:JSON.stringify(['dual-mastery-2',material.title,c.subject,c.preferred,c.target,source]),result:batch(source)}];
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{
    calls++;
    return Response.json(calls===2?{translations:[]}:batch(source));
  });
  await analyzeMaterial(c,material,()=>{});
  assert.equal(calls,1);
  const current=material.analysisCache.at(-1);
  current.result.questions[0].conceptId='unknown';
  await assert.rejects(analyzeMaterial(c,material,()=>{}),/did not return usable learning aids/);
  assert.equal(material.analysisCache.at(-1),current);
  await analyzeMaterial(c,material,()=>{});
  assert.equal(material.analysisCache.filter(x=>x.key===current.key).length,1);
  await analyzeMaterial(c,material,()=>{});
  assert.equal(calls,3);
});

test('feedback sends a bounded scenario for grading and preserves legacy unscored feedback',()=>{
  const ref='Notes · Page 1';
  const section=(id,materialId,original)=>({id,materialId,ref,paragraphs:[{ref,original,translation:'Not transmitted'}]});
  const course={sections:[section('earlier','old','甲'),section('later','current','乙')]};
  const question={ref,sourceExcerpt:{sectionId:'later'},prompt:'Compare the results.',passage:' A new scenario. ',rubric:{expected:'Expected response',criteria:['State why']}};
  assert.deepEqual(feedbackPayload(course,question,'Answer','Japanese'),{
    operation:'feedback',source:[{ref,original:'乙'}],prompt:question.prompt,passage:'A new scenario.',expected:'Expected response',criteria:['State why'],answer:'Answer',responseLanguage:'Japanese'
  });
  const legacy={ref,prompt:'Which is better?',passage:' ',options:['First','Second'],correctIndex:1};
  assert.deepEqual(feedbackPayload(course,legacy,'My reasoning'),{
    operation:'feedback',source:[{ref,original:'甲'}],prompt:legacy.prompt,expected:'Second',answer:'My reasoning'
  });
  assert.equal(feedbackPayload(course,{...legacy,passage:` ${'x'.repeat(2199)}\u{1D11E} later `},'Answer').passage,'x'.repeat(2199));
});

test('freshness rejects the whole diagnostic or transfer bank after any collision',()=>{
  const stored={id:'prior',prompt:'Alpha  Ｂ',passage:'New case'};
  const duplicate={id:'other',prompt:'alpha b',passage:' New case '};
  const newItem={prompt:'Explain result C',passage:'Another case'};
  for(const mode of ['diagnostic','transfer']){
    assert.throws(()=>freshGeneratedQuestions([duplicate,newItem],[stored],[],mode),/repeated existing questions/);
    assert.throws(()=>freshGeneratedQuestions([duplicate,newItem],[],[{itemKey:itemKey(stored)}],mode),/repeated existing questions/);
    assert.throws(()=>freshGeneratedQuestions([newItem,structuredClone(newItem)],[],[],mode),/repeated existing questions/);
    assert.deepEqual(freshGeneratedQuestions([duplicate,newItem],[],[],mode),[duplicate,newItem]);
  }
  assert.deepEqual(freshGeneratedQuestions([duplicate,newItem],[stored],[],'review'),[newItem]);
});

test('study requests use AbortController timeouts, never send accessCode, and surface clear timeout/network/server errors',async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  delete globalThis.sessionStorage;
  t.after(()=>descriptor?Object.defineProperty(globalThis,'sessionStorage',descriptor):delete globalThis.sessionStorage);
  const {study}=await import('../src/live.js');

  const timeouts=[];
  const origSetTimeout=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{timeouts.push(ms);return origSetTimeout(fn,ms,...args);});

  t.mock.method(globalThis,'fetch',async (_,req)=>{
    const input=JSON.parse(req.body);
    assert.equal(Object.hasOwn(input,'accessCode'),false);
    assert.ok(req.signal instanceof AbortSignal);
    return Response.json({assessment:'correct',explanation:'Good.'});
  });
  const res=await study({subject:'Econ',preferred:'English',target:'Japanese'},{operation:'feedback'});
  assert.equal(res.assessment,'correct');
  assert.equal(timeouts.at(-1),110000);

  t.mock.method(globalThis,'fetch',async (_,req)=>{
    assert.ok(req.signal instanceof AbortSignal);
    throw new DOMException('Aborted','AbortError');
  });
  await assert.rejects(
    study({subject:'Econ',preferred:'English',target:'Japanese'},{operation:'lookup'}),
    /timed out/i
  );
  assert.equal(timeouts.at(-1),40000);

  t.mock.method(globalThis,'fetch',async()=>{throw new TypeError('Failed to fetch');});
  await assert.rejects(
    study({subject:'Econ',preferred:'English',target:'Japanese'},{operation:'vocabulary'}),
    /Could not reach the study server/
  );
  assert.equal(timeouts.at(-1),40000);

  t.mock.method(globalThis,'fetch',async()=>Response.json({error:'Live AI is not configured on this server yet.'},{status:503}));
  await assert.rejects(
    study({subject:'Econ',preferred:'English',target:'Japanese'},{operation:'analyze'}),
    /not configured on this server/
  );
  assert.equal(timeouts.at(-1),110000);
});
