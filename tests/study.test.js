import test from 'node:test';
import assert from 'node:assert/strict';
import {createStudyHandler} from '../server/study.js';
import {validateStudyOutput,studyInstructions} from '../server/study-contract.js';

const input={operation:'analyze',subject:'Economics',preferred:'English',target:'Japanese',consent:true,source:[{ref:'Page 1',original:'機会費用とは、選ばなかった最善の選択肢の価値だ。'}]};
const valid={translations:[{title:'Opportunity cost',translation:'Opportunity cost is the value of the next-best option not chosen.',uncertainty:''}],objectives:['Identify opportunity cost.'],concepts:[{id:'c',title:'Opportunity cost',preferredTitle:'Opportunity cost',targetTitle:'機会費用',definition:'Value of the next-best alternative.',sourceRefs:['Page 1'],termIds:['t'],prerequisiteIds:[]}],terms:[{id:'t',original:'機会費用',translation:'Opportunity cost',definition:'Value of the next-best alternative.',example:'この時間の機会費用を考える。',ref:'Page 1'}],questions:[{mode:'independent',conceptId:'c',termIds:['t'],assessedTermIds:['t'],ref:'Page 1',difficulty:'Introductory',prompt:'何が失われますか？',translatedPrompt:'What is lost?',passage:'',translatedPassage:'',options:['時間','選択肢の価値','お金'],translatedOptions:['Time','Value of the alternative','Money'],correctIndex:1,explanation:'The next-best alternative is the cost.',evidenceType:'target-application',transferMode:null,rubric:null}]};
const stages=['preferred-concept','preferred-concept','target-terminology','target-comprehension','target-application'];
valid.questions.push(...stages.map((evidenceType,i)=>{
  const q={...valid.questions[0],mode:'diagnostic',evidenceType,assessedTermIds:i<2?[]:['t'],prompt:i<2?`Which alternative is lost in case ${i}?`:`事例 ${i} では？`};
  if(i<2){q.translatedPrompt=q.prompt;q.options=q.translatedOptions;}
  return q;
}));
function addPractice(material,base,localized){
  for(const [mode,evidenceType] of Object.entries({terminology:'target-terminology',reading:'target-comprehension',instructions:'target-comprehension',independent:'target-application',review:null})){
    if(material.questions.some(q=>q.mode===mode))continue;
    const [prompt,translatedPrompt]=localized[mode];
    const [passage,translatedPassage]=mode==='reading'?localized.passage:['',''];
    material.questions.push({...base,mode,evidenceType,prompt,translatedPrompt,passage,translatedPassage});
  }
}
addPractice(valid,valid.questions[0],{
  terminology:['最善の代替案の価値は何と呼ばれますか？','What is the value of the next best alternative called?'],
  reading:['午後をどう使うか、どちらの価値を比べますか？','Which value do you compare when deciding how to spend the afternoon?'],
  instructions:['次善の選択肢を一つ選んでください。','Select the single next-best option.'],
  review:['同時に選べない選択肢を比べるとき何が大切ですか？','What matters when alternatives cannot both be chosen?'],
  passage:['勉強か散歩のどちらか一方だけに時間を使えます。','You have time to either study or take a walk, not both.']
});
function post(value,headers={}){return new Request('http://localhost/api/study',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(value)});}
const env={AI_API_KEY:'test-key'};
function fake(output,result='completed',capture=()=>{}){return async (url,request)=>{
  capture(JSON.parse(request.body),url,request);
  const content=result==='refusal'?[{type:'refusal',refusal:'Cannot process'}]:[{type:'output_text',text:typeof output==='string'?output:JSON.stringify(output)}];
  return Response.json({status:result==='max_output_tokens'?'incomplete':'completed',incomplete_details:result==='max_output_tokens'?{reason:result}:null,output:[{type:'message',content}]});
};}

test('requests require consent and same-origin, tolerate optional stale accessCode, and never require an access code',async()=>{
  const handler=createStudyHandler({...env,AI_ACCESS_CODE:'sample'},()=>assert.fail('Provider must not be called'));
  assert.equal((await handler(post({...input,consent:false}))).status,400);
  assert.equal((await handler(post(input,{'sec-fetch-site':'cross-site'}))).status,403);
  assert.equal((await handler(post(input,{origin:'https://evil.example'}))).status,403);
  assert.equal((await handler(post({...input,source:[{ref:'Page 1',original:'x'.repeat(5501)}]}))).status,400);

  let calls=0;
  const publicHandler=createStudyHandler({...env,AI_ACCESS_CODE:'sample'},fake(valid,'completed',(body)=>{
    calls++;
    assert.equal(Object.hasOwn(JSON.parse(body.input),'accessCode'),false);
  }));
  const publicRes=await publicHandler(post(input));
  assert.equal(publicRes.status,200);
  assert.equal(calls,1);
});
test('AI adapter requests strict JSON, tolerates stale accessCode without forwarding it, and validates grounded output',async()=>{
  let sent;
  const handler=createStudyHandler({...env,AI_ACCESS_CODE:'sample'},fake(valid,'completed',(body,url,request)=>{
    sent=body;
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(request.headers.authorization,'Bearer test-key');
    assert.equal(request.redirect,'error');
  }));
  const response=await handler(post({...input,accessCode:'stale-client-code'}));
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
  assert.doesNotMatch(JSON.stringify(sent),/stale-client-code/);
});

test('Groq forwards the same nested analysis schema with its candidate model and rejects failures without OpenAI fallback',async()=>{
  let defaultBody;
  await createStudyHandler({...env,AI_BASE_URL:'  '},fake(valid,'completed',body=>{defaultBody=body;}))(post(input));
  const {store,text,...common}=defaultBody;
  const {strict,...format}=text.format;
  assert.equal(store,false);assert.equal(strict,true);
  const config={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const accepted=await createStudyHandler(config,fake(valid,'completed',(body,url)=>{
    assert.equal(url,'https://api.groq.com/openai/v1/responses');
    assert.equal(body.max_output_tokens,16000);
    assert.deepEqual(body,{...common,model:'openai/gpt-oss-120b',text:{format}});
    assert.ok(format.schema.properties.questions.items.properties.rubric.anyOf.some(part=>part.type==='null'));
  }))(post(input));
  assert.equal(accepted.status,200);assert.deepEqual(await accepted.json(),valid);
  const forged=structuredClone(valid);forged.terms[0].ref='Page 99';
  const urls=[];
  const rejected=await createStudyHandler(config,fake(forged,'completed',(_b,url)=>urls.push(url)))(post(input));
  assert.equal(rejected.status,502);assert.equal((await rejected.json()).code,'output_validation');
  assert.deepEqual(urls,['https://api.groq.com/openai/v1/responses']);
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
  const material={translations:[{title:'تحليل لوحة',translation:'يوجه التباين النظر. تبرز المنطقة الفاتحة على خلفية داكنة.',uncertainty:''}],objectives:['تحليل دور التباين'],terms:[{id:'t',original:'contraste',translation:'التباين',definition:'الفرق بين درجات اللون',example:'Le contraste attire le regard.',ref:source[0].ref}],concepts:[{id:'c',title:'التباين',preferredTitle:'التباين',targetTitle:'Le contraste',definition:'اختلاف الدرجات يوجه نظر المشاهد.',sourceRefs:[source[0].ref],termIds:['t'],prerequisiteIds:[]}],questions:stages.map((evidenceType,i)=>({...base,evidenceType,assessedTermIds:evidenceType==='preferred-concept'?[]:['t'],prompt:i<2?`أين يبدو التباين أوضح في اللوحة ${i+1}؟`:`Analyser le contraste dans le cas ${i+1}.`,...(i<2?{translatedPrompt:`أين يبدو التباين أوضح في اللوحة ${i+1}؟`,options:base.translatedOptions,translatedOptions:base.translatedOptions}:{} )}))};
  addPractice(material,base,{
    terminology:['Quel terme décrit le contraste entre deux tons ?','ما المصطلح الذي يصف الفرق بين درجتين؟'],
    reading:['Quel détail explique ce que le regard remarque ?','ما التفصيل الذي يفسر ما تلاحظه العين؟'],
    instructions:['Identifiez la zone claire avant de comparer les tons.','حدد المنطقة الفاتحة قبل مقارنة الدرجات.'],
    independent:['Que changerait un fond plus clair ?','ما أثر استخدام خلفية أفتح؟'],
    review:['Comment vérifier le rôle du contraste dans cette scène ?','كيف تتحقق من دور التباين في هذا المشهد؟'],
    passage:['Une bande claire traverse le mur sombre.','يعبر شريط فاتح الجدار الداكن.']
  });
  const analysis=await createStudyHandler(env,fake(material))(post({...context,operation:'analyze'}));
  assert.equal(analysis.status,200);assert.equal((await analysis.json()).concepts[0].preferredTitle,'التباين');
  const refs={concepts:[{id:'c',title:'التباين'}],terms:[{id:'t',original:'contraste'}],avoid:material.questions.map(q=>q.prompt)};
  for(const transferMode of ['application','reading','instructions']){
    const request={...context,...refs,operation:'questions',mode:'transfer',transferMode,writing:true};
    const fresh={...base,mode:'transfer',transferMode,evidenceType:'independent-transfer',passage:'Le tableau présente une fenêtre blanche dans un mur noir.',translatedPassage:'تظهر نافذة بيضاء في جدار أسود.'};
    const written={...fresh,prompt:'Expliquez comment la fenêtre attire le regard.',options:[],translatedOptions:[],correctIndex:-1,rubric:{expected:'La fenêtre claire contraste avec le mur sombre.',criteria:['Identifie le contraste clair-sombre.'],accepted:[]}};
    const output={questions:[{...fresh,prompt:'Quelle zone attire le regard en premier ?'},{...fresh,prompt:'Quel changement réduirait le contraste ?'},{...fresh,prompt:'Que se passe-t-il si le mur devient gris ?'},written]};
    assert.equal((await createStudyHandler(env,fake(output))(post(request))).status,200);
    const invalid=structuredClone(output);invalid.questions[3].rubric.criteria=[];
    assert.equal((await createStudyHandler(env,fake(invalid))(post(request))).status,502);
    const wrong=structuredClone(output);wrong.questions[0].conceptId='unknown';
    assert.equal((await createStudyHandler(env,fake(wrong))(post(request))).status,502);
  }
  const feedback={operation:'feedback',...context,prompt:'Expliquez le contraste.',expected:'La fenêtre claire contraste avec le mur sombre.',passage:'Une fenêtre blanche se détache sur un mur noir.',answer:'La fenêtre est intéressante.',criteria:['Identifie le contraste clair-sombre.'],responseLanguage:'French'};
  const response=await createStudyHandler(env,fake({assessment:'uncertain',explanation:'لا يكفي الجواب لتقييم العلاقة بين الضوء والظلام.'}))(post(feedback));
  assert.equal(response.status,200);assert.equal((await response.json()).assessment,'uncertain');
});

test('output errors distinguish provider, syntax, schema and application checks without exposing content',async()=>{
  const bad=structuredClone(valid);bad.questions[0].ref='private provider text';
  assert.deepEqual(validateStudyOutput(JSON.stringify(bad),input),{ok:false,kind:'validation',code:'unknown_source_ref',path:'questions.0.ref'});
  for(const [output,code] of [['not JSON','output_json'],[{questions:[]},'output_schema'],[bad,'output_validation']]){
    const res=await createStudyHandler(env,fake(output))(post(input));
    assert.equal(res.status,502);
    const body=await res.json();
    assert.equal(body.code,code);
    assert.doesNotMatch(JSON.stringify(body),/private provider text/);
  }
  const res=await createStudyHandler(env,async()=>Response.json({error:{message:'upstream detail'}},{status:400}))(post(input));
  assert.equal((await res.json()).code,'provider_http');
});

test('analysis checks translation coverage, source links, practice coverage and literal observed terms',()=>{
  const check=mutate=>{const output=structuredClone(valid);mutate(output);return validateStudyOutput(JSON.stringify(output),input).code;};
  assert.equal(check(out=>out.translations=[]),'translation_coverage');
  assert.equal(check(out=>out.terms[0].original='存在しない用語'),'ungrounded_term');
  assert.equal(check(out=>out.questions=out.questions.filter(q=>q.mode!=='reading')),'analysis_practice_coverage');
  assert.equal(check(out=>out.questions.find(q=>q.mode==='reading').assessedTermIds=['t','t']),'invalid_assessed_terms');
  assert.equal(check(out=>{
    out.concepts[0].prerequisiteIds=['c2'];
    out.concepts.push({...out.concepts[0],id:'c2',prerequisiteIds:['c']});
  }),'cyclic_prerequisites');
  const twoRefs={...input,source:[...input.source,{ref:'Page 2',original:'別の参考資料。'}]};
  const otherRef=structuredClone(valid);otherRef.questions[0].ref='Page 2';
  otherRef.translations.push({title:'Reference',translation:'A separate reference.',uncertainty:''});
  assert.equal(validateStudyOutput(JSON.stringify(otherRef),twoRefs).code,'question_ref_outside_concept');
});

test('diagnostic uses five cases with supported IDs, distinct scenarios and matched difficulty',()=>{
  const bank=()=>({questions:structuredClone(valid.questions.filter(q=>q.mode==='diagnostic'))});
  const scope={...input,operation:'questions',mode:'diagnostic',concepts:[{id:'c',title:'Opportunity cost'}],terms:[{id:'t',original:'機会費用'}],avoid:[]};
  const check=(out,request=scope)=>validateStudyOutput(JSON.stringify(out),request);
  const prompts=studyInstructions(scope);
  assert.match(prompts,/exactly five diagnostic items/);
  assert.doesNotMatch(prompts,/three target-language multiple choice items/);
  assert.equal(check(bank()).ok,true);
  const missing=bank();missing.questions.pop();assert.equal(check(missing).code,'diagnostic_coverage');
  const mismatch=bank();mismatch.questions[4].difficulty='Advanced';assert.equal(check(mismatch).code,'diagnostic_difficulty');
  const mirrored=bank();mirrored.questions[0].translatedPrompt='A different English question';assert.equal(check(mirrored).code,'preferred_fields_not_mirrored');
  const swapped=bank();swapped.questions[4].prompt='What would change in this scenario?';assert.equal(check(swapped).code,'wrong_question_language');
  assert.equal(check(bank(),{...scope,avoid:[` ${bank().questions[0].prompt.toUpperCase()} `]}).code,'repeated_question');
});

test('standard modes reject a one-item batch and transfer rejects copied or mis-tagged questions',()=>{
  const base=valid.questions.find(q=>q.mode==='reading');
  const scope={...input,operation:'questions',mode:'reading',concepts:[{id:'c',title:'Opportunity cost'}],terms:[{id:'t',original:'機会費用'}],avoid:[]};
  const four={questions:[0,1,2,3].map(i=>({...base,prompt:`第${i}の事例で何を諦めますか？`}))};
  const check=(out,request=scope)=>validateStudyOutput(JSON.stringify(out),request);
  assert.equal(check(four).ok,true);
  assert.equal(check({questions:[base]}).code,'practice_coverage');
  assert.equal(check({...four,questions:four.questions.map(q=>({...q,evidenceType:null}))}).code,'practice_coverage');
  const transfer={questions:four.questions.slice(0,3).map(q=>({...q,mode:'transfer',transferMode:'reading',evidenceType:'independent-transfer'}))};
  assert.equal(check(transfer,{...scope,mode:'transfer',transferMode:'reading'}).ok,true);
  assert.equal(check(transfer,{...scope,mode:'transfer',transferMode:'application'}).code,'out_of_scope_question');
  assert.equal(check(transfer,{...scope,mode:'transfer',transferMode:'reading',avoid:[`${base.passage} — ${transfer.questions[0].prompt}`]}).code,'repeated_question');
});

test('feedback uses its passage and never labels clearly wrong-script answers correct',async()=>{
  const scope={...input,operation:'feedback',prompt:'この場合の機会費用は何ですか？',passage:'読書か散歩の片方だけ選べます。',expected:'選ばなかった選択肢の価値。',answer:'The value of the forgone alternative.',criteria:['選ばなかった選択肢の価値を明記する。'],responseLanguage:'Japanese'};
  const validFeedback={assessment:'incorrect',explanation:'You gave the right idea in English. Restate it in Japanese and name the forgone alternative.'};
  let forwarded;
  const res=await createStudyHandler(env,fake(validFeedback,'completed',body=>{forwarded=JSON.parse(body.input);}))(post(scope));
  assert.equal(res.status,200);
  assert.equal(forwarded.passage,scope.passage);
  assert.equal(forwarded.responseLanguage,'Japanese');
  assert.equal(validateStudyOutput(JSON.stringify({...validFeedback,assessment:'correct'}),scope).code,'wrong_answer_language');
  assert.equal(validateStudyOutput(JSON.stringify({...validFeedback,explanation:'選択肢の価値を日本語で説明してください。'}),scope).code,'wrong_feedback_language');
  const sameScript={...scope,preferred:'English',target:'French',responseLanguage:'French',answer:'Le coût de la meilleure option rejetée.'};
  assert.equal(validateStudyOutput(JSON.stringify({...validFeedback,assessment:'correct'}),sameScript).ok,true);
  const custom={...scope,preferred:'constructor',target:'Māori',responseLanguage:'Māori'};
  assert.equal(validateStudyOutput(JSON.stringify(validFeedback),custom).ok,true);
  const oversized=await createStudyHandler(env,()=>assert.fail('Provider must not be called'))(post({...scope,passage:'X'.repeat(2201)}));
  assert.equal(oversized.status,400);
});

test('per-instance rate limiting normalizes client IP headers and client sources contain no access-code or secret leakage',async()=>{
  const handler=createStudyHandler(env,fake(valid));
  for(let i=0;i<10;i++){
    const res=await handler(post(input,{'x-forwarded-for':'203.0.113.7, 10.0.0.1'}));
    assert.equal(res.status,200);
  }
  const blocked=await handler(post(input,{'x-forwarded-for':'203.0.113.7'}));
  assert.equal(blocked.status,429);
  const separateIp=await handler(post(input,{'x-forwarded-for':'203.0.113.8'}));
  assert.equal(separateIp.status,200);

  const {readFileSync}=await import('node:fs');
  for(const rel of ['../src/app.js','../src/live.js']){
    const code=readFileSync(new URL(rel,import.meta.url),'utf8');
    assert.doesNotMatch(code,/AI_API_KEY|AI_ACCESS_CODE|acadelingo-live-code|Live AI access/);
  }
});

test('analyze normalizes stray transferMode/rubric on non-transfer choice items while still rejecting transfer misuse',()=>{
  const instructions=studyInstructions(input);
  assert.match(instructions,/Never use mode transfer or evidenceType independent-transfer; set transferMode and rubric to null on every item\./);

  const stray=structuredClone(valid);
  stray.questions[3].transferMode='application';
  stray.questions[3].rubric={expected:'',criteria:[],accepted:[]};
  const normalized=validateStudyOutput(JSON.stringify(stray),input);
  assert.equal(normalized.ok,true);
  assert.equal(normalized.data.questions[3].transferMode,null);
  assert.equal(normalized.data.questions[3].rubric,null);

  const nonTransferScope={...input,operation:'questions',mode:'reading',concepts:[{id:'c',title:'Opportunity cost'}],terms:[{id:'t',original:'機会費用'}],avoid:[]};
  const readingBase=structuredClone(valid.questions.find(q=>q.mode==='reading'));
  const readingWithStray={questions:[0,1,2,3].map(i=>({...readingBase,prompt:`第${i}の読解で何が分かりますか？`,transferMode:'reading',rubric:{expected:'',criteria:[],accepted:[]}}))};
  const normalizedReading=validateStudyOutput(JSON.stringify(readingWithStray),nonTransferScope);
  assert.equal(normalizedReading.ok,true);
  assert.ok(normalizedReading.data.questions.every(q=>q.transferMode===null&&q.rubric===null));

  const badEvidence=structuredClone(valid);
  badEvidence.questions[3].evidenceType='independent-transfer';
  assert.equal(validateStudyOutput(JSON.stringify(badEvidence),input).code,'invalid_transfer_metadata');

  const writtenInAnalyze=structuredClone(valid);
  writtenInAnalyze.questions[3].options=[];
  writtenInAnalyze.questions[3].translatedOptions=[];
  writtenInAnalyze.questions[3].correctIndex=-1;
  writtenInAnalyze.questions[3].rubric={expected:'x',criteria:['y'],accepted:[]};
  assert.equal(validateStudyOutput(JSON.stringify(writtenInAnalyze),input).code,'invalid_transfer_metadata');
});

