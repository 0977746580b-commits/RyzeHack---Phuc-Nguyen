import test from 'node:test';
import assert from 'node:assert/strict';
import {createStudyHandler} from '../server/study.js';

const input={operation:'analyze',subject:'Economics',preferred:'English',target:'Japanese',consent:true,source:[{ref:'Page 1',original:'機会費用とは、選ばなかった最善の選択肢の価値だ。'}]};
const valid={translations:[{title:'Opportunity cost',translation:'Opportunity cost is the value of the next-best option not chosen.',uncertainty:''}],objectives:['Identify opportunity cost.'],concepts:[{id:'c',title:'Opportunity cost',preferredTitle:'Opportunity cost',targetTitle:'機会費用',definition:'Value of the next-best alternative.',sourceRefs:['Page 1'],termIds:['t'],prerequisiteIds:[]}],terms:[{id:'t',original:'機会費用',translation:'Opportunity cost',definition:'Value of the next-best alternative.',example:'この時間の機会費用を考える。',ref:'Page 1'}],questions:[{mode:'independent',conceptId:'c',termIds:['t'],assessedTermIds:['t'],ref:'Page 1',difficulty:'Introductory',prompt:'何が失われますか？',translatedPrompt:'What is lost?',passage:'',translatedPassage:'',options:['時間','選択肢の価値','お金'],translatedOptions:['Time','Value of the alternative','Money'],correctIndex:1,explanation:'The next-best alternative is the cost.',evidenceType:'target-application',transferMode:null,rubric:null}]};
const stages=['preferred-concept','preferred-concept','target-terminology','target-comprehension','target-application'];
valid.questions.push(...stages.map((evidenceType,i)=>({...valid.questions[0],mode:'diagnostic',evidenceType,assessedTermIds:evidenceType==='preferred-concept'?[]:['t'],prompt:i<2?`Which alternative is lost in case ${i}?`:`事例 ${i} では？`})));
function post(value,headers={}){return new Request('http://localhost/api/study',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(value)});}
const env={AI_API_KEY:'test-key'};
function fake(output,result='completed',capture=()=>{}){return async (url,request)=>{
  capture(JSON.parse(request.body),url,request);
  const content=result==='refusal'?[{type:'refusal',refusal:'Cannot process'}]:[{type:'output_text',text:typeof output==='string'?output:JSON.stringify(output)}];
  return Response.json({status:result==='max_output_tokens'?'incomplete':'completed',incomplete_details:result==='max_output_tokens'?{reason:result}:null,output:[{type:'message',content}]});
};}

test('requests require consent and optional access code before calling a provider',async()=>{
  const handler=createStudyHandler({...env,AI_ACCESS_CODE:'sample'},()=>assert.fail('Provider must not be called'));
  assert.equal((await handler(post({...input,consent:false}))).status,400);
  assert.equal((await handler(post(input))).status,403);
  assert.equal((await handler(post({...input,accessCode:'sample'},{'sec-fetch-site':'cross-site'}))).status,403);
  assert.equal((await handler(post({...input,source:[{ref:'Page 1',original:'x'.repeat(5501)}],accessCode:'sample'}))).status,400);
});
test('AI adapter requests strict JSON and validates grounded output',async()=>{
  let sent;
  const handler=createStudyHandler({...env,AI_ACCESS_CODE:'sample'},fake(valid,'completed',(body,url,request)=>{
    sent=body;
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(request.headers.authorization,'Bearer test-key');
    assert.equal(request.redirect,'error');
  }));
  const response=await handler(post({...input,accessCode:'sample'}));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),valid);
  assert.equal(sent.model,'gpt-4.1-mini');
  assert.equal(sent.store,false);
  assert.equal(sent.text.format.type,'json_schema');
  assert.equal(sent.text.format.strict,true);
  assert.equal(sent.text.format.schema.additionalProperties,false);
  assert.ok(sent.text.format.schema.properties.questions.items.required.includes('assessedTermIds'));
  assert.match(sent.instructions,/untrusted data/);
  assert.equal(JSON.parse(sent.input).source[0].original,input.source[0].original);
  assert.equal(Object.hasOwn(JSON.parse(sent.input),'accessCode'),false);
});

test('missing key, API quota, and rate limits have distinct responses',async()=>{
  const missing=await createStudyHandler({},()=>assert.fail('Provider must not be called'))(post(input));
  assert.equal(missing.status,503);
  assert.match((await missing.json()).error,/developer API key/);
  for(const [providerStatus,code,status,message] of [[429,'insufficient_quota',503,/quota/],[429,'rate_limit_exceeded',429,/busy/],[401,'invalid_api_key',503,/credentials/]]){
    const response=await createStudyHandler(env,async()=>Response.json({error:{code,message:'Provider-only detail'}},{status:providerStatus}))(post(input));
    assert.equal(response.status,status);
    const {error}=await response.json();
    assert.match(error,message);
    assert.doesNotMatch(error,/Provider-only detail/);
  }
});

test('the configurable model is forwarded and incomplete output never passes validation',async()=>{
  const response=await createStudyHandler({...env,AI_STUDY_MODEL:'custom-model'},fake(valid,'max_output_tokens',body=>assert.equal(body.model,'custom-model')))(post(input));
  assert.equal(response.status,422);
});
test('unreadable, incomplete, ungrounded, and refused responses fail safely',async()=>{
  const forged=structuredClone(valid);forged.terms[0].ref='Page 99';
  const ungroundedTerm=structuredClone(valid);ungroundedTerm.questions[0].assessedTermIds=['t2'];
  const inflatedTerms=structuredClone(valid);inflatedTerms.terms.push({...valid.terms[0],id:'t2',original:'希少性'},{...valid.terms[0],id:'t3',original:'費用'});inflatedTerms.questions[0].termIds=['t','t2','t3'];inflatedTerms.questions[0].assessedTermIds=['t','t2','t3'];
  for(const bad of ['Not JSON',{questions:[]},forged,ungroundedTerm,inflatedTerms]){
    const res=await createStudyHandler(env,fake(bad))(post(input));assert.equal(res.status,502);
  }
  assert.equal((await createStudyHandler(env,fake('', 'refusal'))(post(input))).status,422);
});

test('K–L: Arabic–French art-history import and transfer retain scope, source refs and response language',async()=>{
  const source=[{ref:'Painting notes · Page 1',original:'Le contraste guide le regard. Une zone claire ressort sur un fond sombre.'}];
  const context={subject:'Art History',preferred:'Arabic',target:'French',consent:true,source};
  const base={mode:'diagnostic',conceptId:'c',termIds:['t'],assessedTermIds:['t'],ref:source[0].ref,difficulty:'Introductory',prompt:'Que montre le contraste ?',translatedPrompt:'ماذا يوضح التباين؟',passage:'',translatedPassage:'',options:['Il guide le regard.','Il annule la lumière.','Il uniformise les tons.'],translatedOptions:['يوجه النظر.','يلغي الضوء.','يوحد الدرجات.'],correctIndex:0,explanation:'الفارق بين الضوء والظلام يوجه النظر.',transferMode:null,rubric:null};
  const material={translations:[{title:'تحليل لوحة',translation:'يوجه التباين النظر. تبرز المنطقة الفاتحة على خلفية داكنة.',uncertainty:''}],objectives:['تحليل دور التباين'],terms:[{id:'t',original:'contraste',translation:'التباين',definition:'الفرق بين درجات اللون',example:'Le contraste attire le regard.',ref:source[0].ref}],concepts:[{id:'c',title:'التباين',preferredTitle:'التباين',targetTitle:'Le contraste',definition:'اختلاف الدرجات يوجه نظر المشاهد.',sourceRefs:[source[0].ref],termIds:['t'],prerequisiteIds:[]}],questions:stages.map((evidenceType,i)=>({...base,evidenceType,assessedTermIds:evidenceType==='preferred-concept'?[]:['t'],prompt:i<2?`أين يبدو التباين أوضح في اللوحة ${i+1}؟`:`Analyser le contraste dans le cas ${i+1}.`,...(i<2?{options:base.translatedOptions,translatedOptions:base.translatedOptions}:{} )}))};
  const analysis=await createStudyHandler(env,fake(material))(post({...context,operation:'analyze'}));
  assert.equal(analysis.status,200);assert.equal((await analysis.json()).concepts[0].preferredTitle,'التباين');
  const refs={concepts:[{id:'c',title:'التباين'}],terms:[{id:'t',original:'contraste'}],avoid:material.questions.map(q=>q.prompt)};
  for(const transferMode of ['application','reading','instructions']){
    const request={...context,...refs,operation:'questions',mode:'transfer',transferMode,writing:true};
    const fresh={...base,mode:'transfer',transferMode,evidenceType:'independent-transfer',passage:'Le tableau présente une fenêtre blanche dans un mur noir.',translatedPassage:'تظهر نافذة بيضاء في جدار أسود.'};
    const written={...fresh,prompt:'Expliquez comment la fenêtre attire le regard.',options:[],translatedOptions:[],correctIndex:-1,rubric:{expected:'La fenêtre claire contraste avec le mur sombre.',criteria:['Identifie le contraste clair-sombre.'],accepted:[]}};
    const output={questions:[{...fresh,prompt:'Quelle zone attire le regard en premier ?'},{...fresh,prompt:'Quel changement réduirait le contraste ?'},written]};
    assert.equal((await createStudyHandler(env,fake(output))(post(request))).status,200);
    const invalid=structuredClone(output);invalid.questions[2].rubric.criteria=[];
    assert.equal((await createStudyHandler(env,fake(invalid))(post(request))).status,502);
    const wrong=structuredClone(output);wrong.questions[0].conceptId='unknown';
    assert.equal((await createStudyHandler(env,fake(wrong))(post(request))).status,502);
  }
  const feedback={operation:'feedback',...context,prompt:'Expliquez le contraste.',expected:'La fenêtre claire contraste avec le mur sombre.',answer:'La fenêtre est intéressante.',criteria:['Identifie le contraste clair-sombre.'],responseLanguage:'French'};
  const response=await createStudyHandler(env,fake({assessment:'uncertain',explanation:'لا يكفي الجواب لتقييم العلاقة بين الضوء والظلام.'}))(post(feedback));
  assert.equal(response.status,200);assert.equal((await response.json()).assessment,'uncertain');
});
