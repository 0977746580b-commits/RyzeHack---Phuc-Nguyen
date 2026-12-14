import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeMaterial,rawSections} from '../src/live.js';

test('material workflow keeps originals and reuses a validated batch after a recoverable server failure',async t=>{
  const paragraphs=['甲'.repeat(5000),'乙'.repeat(5000)];
  const material={id:'m',title:'Notes',pages:[{ref:'Page 2',text:paragraphs.join('\n\n')}]};
  assert.deepEqual(rawSections(material).flatMap(s=>s.paragraphs.map(p=>p.original)),paragraphs);
  const c={subject:'Literature',preferred:'English',target:'Japanese',terms:[]};
  const read=[];
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:k=>k==='acadelingo-live-code'?'secret-code':null}});
  t.after(()=>descriptor?Object.defineProperty(globalThis,'sessionStorage',descriptor):delete globalThis.sessionStorage);
  t.mock.method(globalThis,'fetch',async (_,req)=>{
    const input=JSON.parse(req.body);
    read.push(input.source[0].original[0]);
    assert.equal(input.consent,true);
    assert.equal(input.accessCode,'secret-code');
    if(read.length===2)return Response.json({error:'Temporary failure'},{status:502});
    const ref=input.source[0].ref;
    return Response.json({translations:[{title:'Notes',translation:'Translated text',uncertainty:''}],objectives:['Read the source'],concepts:[{id:'c',title:'Concept'}],terms:[{id:'t',original:input.source[0].original[0],translation:'Term',ref}],questions:[{id:'q',termIds:['t'],assessedTermIds:['t'],conceptId:'c',ref}]});
  });
  await assert.rejects(analyzeMaterial(c,material,()=>{}),/Temporary failure/);
  const result=await analyzeMaterial(c,material,()=>{});
  assert.deepEqual(read,['甲','乙','乙']);
  assert.deepEqual(result.sections.map(s=>s.paragraphs[0].original),paragraphs);
  assert.equal(result.questions[1].termIds[0],result.terms[1].id);
  assert.equal(result.questions[1].assessedTermIds[0],result.terms[1].id);
  assert.equal(result.questions[1].conceptId,result.concepts[1].id);
  assert.equal(result.sections[0].ref,'Notes · Page 2');
});

test('study requests succeed when global sessionStorage is absent',async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  delete globalThis.sessionStorage;
  t.after(()=>descriptor?Object.defineProperty(globalThis,'sessionStorage',descriptor):delete globalThis.sessionStorage);
  const {study}=await import('../src/live.js');
  t.mock.method(globalThis,'fetch',async (_,req)=>{
    const input=JSON.parse(req.body);
    assert.equal(input.accessCode,undefined);
    return Response.json({assessment:'correct',explanation:'Good.'});
  });
  const res=await study({subject:'Econ',preferred:'English',target:'Japanese'},{operation:'feedback'});
  assert.equal(res.assessment,'correct');
});
