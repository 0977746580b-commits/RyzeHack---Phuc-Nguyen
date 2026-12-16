import test from 'node:test';
import assert from 'node:assert/strict';
import {createStudyHandler,estimateStudyRequestTokens,paceDelayMs} from '../server/study.js';
import {
  CONSERVATIVE_429_FALLBACK_PACE_MS,
  CONSERVATIVE_MALFORMED_HEADER_PACE_MS,
  CONSERVATIVE_MISSING_HEADER_PACE_MS,
  MAX_AUTO_WAIT_MS,
  MAX_PACE_WINDOW_MS,
  assessPace,
  assessTokenBudget,
  encodeRateStateHeader,
  estimateStudyRequestTokenBreakdown,
  paceDelayFromState,
  parseDurationMs,
  parseRateStateHeader,
} from '../shared/study-pacing.js';
import {formats,studyFormat,validateStudyOutput,studyInstructions} from '../server/study-contract.js';
import {classifyHttp} from '../scripts/benchmark/groq-client.js';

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

test('Groq forwards the optimized analysis schema with low reasoning and rejects failures without OpenAI fallback',async()=>{
  let defaultBody;
  await createStudyHandler({...env,AI_BASE_URL:'  '},fake(valid,'completed',body=>{defaultBody=body;}))(post(input));
  const {store,text,max_output_tokens,...common}=defaultBody;
  const {strict,...format}=text.format;
  assert.equal(store,false);assert.equal(strict,true);assert.equal(max_output_tokens,16000);
  const config={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const accepted=await createStudyHandler(config,fake(valid,'completed',(body,url)=>{
    assert.equal(url,'https://api.groq.com/openai/v1/responses');
    assert.equal(body.max_output_tokens,4200);
    assert.deepEqual(body.reasoning,{effort:'low'});
    assert.deepEqual(body,{...common,model:'openai/gpt-oss-120b',max_output_tokens:4200,reasoning:{effort:'low'},text:{format}});
    assert.equal(Object.hasOwn(format.schema.properties.questions.items.properties,'rubric'),false);
    assert.equal(Object.hasOwn(format.schema.properties.questions.items.properties,'transferMode'),false);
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
  assert.match(instructions,/Never use mode transfer or evidenceType independent-transfer, and omit transferMode and rubric\./);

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

test('rate-limit classification distinguishes 413 rate_limit_exceeded and 429 from 413 request_too_large without blind retries',async()=>{
  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  for(const [status,code,type,expectedStatus,expectedCode] of [
    [413,'rate_limit_exceeded','tokens',429,'provider_rate_limit'],
    [413,'rate_limit_reached','rate_limit_error',429,'provider_rate_limit'],
    [413,'request_too_large','invalid_request_error',502,'provider_http'],
    [413,'context_length_exceeded','invalid_request_error',502,'provider_http'],
    [429,'rate_limit_exceeded','rate_limit_error',429,'provider_rate_limit'],
  ]){
    let calls=0;
    const res=await createStudyHandler(groqConfig,async()=>{
      calls++;
      return Response.json({error:{code,type,message:'Provider detail'}},{status});
    })(post(input));
    assert.equal(res.status,expectedStatus);
    assert.equal((await res.json()).code,expectedCode);
    assert.equal(calls,1);
  }
});

test('operation and mode schemas use only strict-safe JSON Schema keywords and enforce Analyze MCQ quality',async()=>{
  const forbiddenKeywords=new Set(['minLength','maxLength','minItems','maxItems','const']);
  const checkKeywords=(node,path='root')=>{
    if(!node||typeof node!=='object')return;
    for(const [k,v] of Object.entries(node)){
      assert.equal(forbiddenKeywords.has(k),false,`Unexpected schema keyword ${k} at ${path}`);
      checkKeywords(v,`${path}.${k}`);
    }
  };
  for(const fmt of Object.values(formats))checkKeywords(fmt.schema,fmt.name);
  for(const sample of [
    {operation:'analyze_core'},
    {operation:'questions',mode:'diagnostic'},
    {operation:'questions',mode:'reading'},
    {operation:'questions',mode:'review'},
    {operation:'questions',mode:'transfer',transferMode:'reading',writing:false},
    {operation:'questions',mode:'transfer',transferMode:'application',writing:true},
  ]){
    const fmt=studyFormat(sample);
    assert.equal(fmt.strict,true);
    checkKeywords(fmt.schema,fmt.name);
  }

  const readingFmt=studyFormat({operation:'questions',mode:'reading'});
  assert.deepEqual(readingFmt.schema.properties.questions.items.properties.mode.enum,['reading']);
  assert.deepEqual(readingFmt.schema.properties.questions.items.properties.evidenceType.enum,['target-comprehension']);
  assert.equal(Object.hasOwn(readingFmt.schema.properties.questions.items.properties,'rubric'),false);

  const transferChoiceFmt=studyFormat({operation:'questions',mode:'transfer',transferMode:'application',writing:false});
  assert.equal(Object.hasOwn(transferChoiceFmt.schema.properties.questions.items.properties,'rubric'),false);
  assert.equal(transferChoiceFmt.schema.properties.questions.items.properties.correctIndex.minimum,0);

  const transferWrittenFmt=studyFormat({operation:'questions',mode:'transfer',transferMode:'application',writing:true});
  assert.equal(Object.hasOwn(transferWrittenFmt.schema.properties.questions.items.properties,'rubric'),true);
  assert.equal(transferWrittenFmt.schema.properties.questions.items.properties.correctIndex.minimum,-1);

  const wireAnalyze=structuredClone(valid);
  for(const q of wireAnalyze.questions){delete q.transferMode;delete q.rubric;}
  const backfilled=validateStudyOutput(JSON.stringify(wireAnalyze),input);
  assert.equal(backfilled.ok,true);
  assert.ok(backfilled.data.questions.every(q=>q.transferMode===null&&q.rubric===null));

  const badOptions=structuredClone(valid);
  badOptions.questions[0].options=['時間','選択肢の価値'];
  badOptions.questions[0].translatedOptions=['Time','Value'];
  assert.deepEqual(validateStudyOutput(JSON.stringify(badOptions),input),{ok:false,kind:'validation',code:'invalid_choice_options',path:'questions.0.options'});

  const emptyOption=structuredClone(valid);
  emptyOption.questions[0].options[1]='   ';
  assert.deepEqual(validateStudyOutput(JSON.stringify(emptyOption),input),{ok:false,kind:'validation',code:'invalid_choice_options',path:'questions.0.options'});

  const missingPrompt=structuredClone(valid);
  missingPrompt.questions[9].prompt='   ';
  assert.deepEqual(validateStudyOutput(JSON.stringify(missingPrompt),input),{ok:false,kind:'validation',code:'missing_question_text',path:'questions.9'});

  const coreOnly={translations:valid.translations,objectives:valid.objectives,concepts:valid.concepts,terms:valid.terms};
  const cleanCore=validateStudyOutput(JSON.stringify(coreOnly),{...input,operation:'analyze_core'});
  assert.equal(cleanCore.ok,true);
  assert.equal(cleanCore.completeness,'complete');
  const badCore=structuredClone(coreOnly);badCore.terms[0].original='存在しない用語';
  const degradedCore=validateStudyOutput(JSON.stringify(badCore),{...input,operation:'analyze_core'});
  assert.equal(degradedCore.ok,true);
  assert.equal(degradedCore.completeness,'partial');
  assert.deepEqual(degradedCore.degradation,{status:'partial',keptTerms:0,discardedTerms:1,reasons:['ungrounded_term']});
  assert.deepEqual(degradedCore.data.terms,[]);
  assert.deepEqual(degradedCore.data.concepts[0].termIds,[]);
  assert.equal(degradedCore.data.translations[0].translation,coreOnly.translations[0].translation);
  assert.deepEqual(degradedCore.data.objectives,coreOnly.objectives);
});

test('Groq applies low reasoning effort and realistic per-operation caps and forwards safe pacing hints on low remaining tokens',async()=>{
  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const coreOnly={translations:valid.translations,objectives:valid.objectives,concepts:valid.concepts,terms:valid.terms};
  let sentBody;
  const res=await createStudyHandler(groqConfig,async(_url,opts)=>{
    sentBody=JSON.parse(opts.body);
    return Response.json({
      status:'completed',
      output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(coreOnly)}]}],
    },{
      status:200,
      headers:{'x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'2000','x-ratelimit-reset-tokens':'12s'},
    });
  })(post({...input,operation:'analyze_core'}));
  assert.equal(res.status,200);
  assert.equal(sentBody.max_output_tokens,2600);
  assert.deepEqual(sentBody.reasoning,{effort:'low'});
  assert.ok(Number(res.headers.get('x-study-pace-ms'))>0);

  const diagScope={...input,operation:'questions',mode:'diagnostic',concepts:[{id:'c',title:'Opportunity cost'}],terms:[{id:'t',original:'機会費用'}],avoid:[]};
  const diagReply={questions:valid.questions.filter(q=>q.mode==='diagnostic').map(({transferMode:_tm,rubric:_r,...rest})=>rest)};
  let qBody;
  const qRes=await createStudyHandler(groqConfig,async(_url,opts)=>{
    qBody=JSON.parse(opts.body);
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(diagReply)}]}]});
  })(post(diagScope));
  assert.equal(qRes.status,200);
  assert.equal(qBody.max_output_tokens,3000);
  assert.deepEqual(qBody.reasoning,{effort:'low'});
  assert.equal(Number(qRes.headers.get('x-study-pace-ms')),CONSERVATIVE_MISSING_HEADER_PACE_MS);
});

test('B.1/B.3/B.5: analyze_practice schema, multi-concept diagnostic allocation, and transfer rubric/refusal checks',async()=>{
  const practiceFmt=studyFormat({operation:'analyze_practice'});
  assert.equal(practiceFmt.strict,true);
  assert.deepEqual(practiceFmt.schema.properties.questions.items.properties.mode.enum,['terminology','reading','instructions','independent','review']);
  const practiceScope={...input,operation:'analyze_practice',concepts:[{id:'c',title:'Opportunity cost',sourceRefs:['Page 1']}],terms:[{id:'t',original:'機会費用'}],avoid:[]};
  const practiceOnly={questions:structuredClone(valid.questions.filter(q=>q.mode!=='diagnostic').map(({transferMode:_tm,rubric:_r,...rest})=>rest))};
  assert.equal(validateStudyOutput(JSON.stringify(practiceOnly),practiceScope).ok,true);
  const missingMode=structuredClone(practiceOnly);
  missingMode.questions=missingMode.questions.filter(q=>q.mode!=='instructions');
  assert.equal(validateStudyOutput(JSON.stringify(missingMode),practiceScope).code,'analysis_practice_coverage');
  const badEvidence=structuredClone(practiceOnly);
  badEvidence.questions.find(q=>q.mode==='instructions').evidenceType='target-application';
  assert.equal(validateStudyOutput(JSON.stringify(badEvidence),practiceScope).code,'invalid_evidence_type');

  const multiScope={
    ...input,
    operation:'questions',
    mode:'diagnostic',
    source:[
      {ref:'Page 1',original:'機会費用とは、選ばなかった最善の選択肢の価値だ。'},
      {ref:'Page 2',original:'埋没費用は将来の判断に含めるべきではない。'},
    ],
    concepts:[
      {id:'c1',title:'Opportunity cost',sourceRefs:['Page 1'],targetCount:3},
      {id:'c2',title:'Sunk cost',sourceRefs:['Page 2'],targetCount:2},
    ],
    terms:[{id:'t1',original:'機会費用'},{id:'t2',original:'埋没費用'}],
    avoid:[],
  };
  const multiDiag={
    questions:[
      {...valid.questions[1],conceptId:'c1',ref:'Page 1',termIds:['t1'],assessedTermIds:[]},
      {...valid.questions[2],conceptId:'c1',ref:'Page 1',termIds:['t1'],assessedTermIds:[]},
      {...valid.questions[3],conceptId:'c1',ref:'Page 1',termIds:['t1'],assessedTermIds:['t1']},
      {...valid.questions[4],conceptId:'c2',ref:'Page 2',termIds:['t2'],assessedTermIds:['t2'],prompt:'埋没費用は将来にどう影響しますか？',translatedPrompt:'How does sunk cost affect future choices?'},
      {...valid.questions[5],conceptId:'c2',ref:'Page 2',termIds:['t2'],assessedTermIds:['t2'],prompt:'既に使った費用をどう扱いますか？',translatedPrompt:'How should already-spent costs be treated?'},
    ],
  };
  assert.equal(validateStudyOutput(JSON.stringify(multiDiag),multiScope).ok,true);
  const crossRef=structuredClone(multiDiag);
  crossRef.questions[3].ref='Page 1';
  assert.equal(validateStudyOutput(JSON.stringify(crossRef),multiScope).code,'question_ref_outside_concept');

  const transferChoiceScope={...input,operation:'questions',mode:'transfer',transferMode:'application',writing:false,concepts:[{id:'c',title:'Opportunity cost'}],terms:[{id:'t',original:'機会費用'}],avoid:[]};
  const choiceBase={...valid.questions[0],mode:'transfer',transferMode:'application',evidenceType:'independent-transfer',passage:'短い場面の例です。',translatedPassage:'A brief example scenario.'};
  delete choiceBase.rubric;
  const choiceOut={questions:[0,1,2].map(i=>({...choiceBase,prompt:`応用 ${i} は？`,translatedPrompt:`Application ${i}?`}))};
  assert.equal(validateStudyOutput(JSON.stringify(choiceOut),transferChoiceScope).ok,true);

  const writtenScope={...transferChoiceScope,writing:true};
  const writtenMissingRubric={questions:[...choiceOut.questions,{...choiceBase,prompt:'理由を説明してください。',translatedPrompt:'Explain why.',options:[],translatedOptions:[],correctIndex:-1}]};
  assert.equal(validateStudyOutput(JSON.stringify(writtenMissingRubric),writtenScope).ok,false);

  const refusalRes=await createStudyHandler({...env,AI_BASE_URL:'https://api.groq.com/openai/v1'},fake('','refusal'))(post(input));
  assert.equal(refusalRes.status,422);
  assert.equal((await refusalRes.json()).code,'provider_refusal');
});

test('B.2: request-aware TPM/RPM pacing handles token sizing, non-Latin scaling, missing/malformed headers, and errors',async()=>{
  const emptyReq={...input,source:[{ref:'Page 1',original:''}]};
  const asciiReq={...input,source:[{ref:'Page 1',original:'A'.repeat(1200)}]};
  const cjkReq={...input,source:[{ref:'Page 1',original:'機'.repeat(1200)}]};
  const emptyTokens=estimateStudyRequestTokens({inputPayload:emptyReq,maxOutputTokens:2400,safetyMargin:1.15});
  const asciiTokens=estimateStudyRequestTokens({inputPayload:asciiReq,maxOutputTokens:2400,safetyMargin:1.15});
  const cjkTokens=estimateStudyRequestTokens({inputPayload:cjkReq,maxOutputTokens:2400,safetyMargin:1.15});
  const higherMargin=estimateStudyRequestTokens({inputPayload:cjkReq,maxOutputTokens:2400,safetyMargin:1.4});
  assert.ok((cjkTokens-emptyTokens)>(asciiTokens-emptyTokens)*4);
  assert.ok(higherMargin>cjkTokens);

  assert.equal(paceDelayMs(new Headers({
    'x-ratelimit-limit-tokens':'8000',
    'x-ratelimit-remaining-tokens':'7500',
    'x-ratelimit-reset-tokens':'2s',
    'x-ratelimit-limit-requests':'30',
    'x-ratelimit-remaining-requests':'20',
    'x-ratelimit-reset-requests':'2s',
  }),{requiredTokens:3000}),0);

  assert.ok(paceDelayMs(new Headers({
    'x-ratelimit-limit-tokens':'8000',
    'x-ratelimit-remaining-tokens':'2200',
    'x-ratelimit-reset-tokens':'10s',
    'x-ratelimit-limit-requests':'30',
    'x-ratelimit-remaining-requests':'20',
    'x-ratelimit-reset-requests':'2s',
  }),{requiredTokens:4500})>0);

  assert.ok(paceDelayMs(new Headers({
    'x-ratelimit-limit-tokens':'8000',
    'x-ratelimit-remaining-tokens':'7500',
    'x-ratelimit-reset-tokens':'2s',
    'x-ratelimit-limit-requests':'30',
    'x-ratelimit-remaining-requests':'0',
    'x-ratelimit-reset-requests':'4.5s',
  }),{requiredTokens:1000})>=4750);

  assert.equal(paceDelayMs(new Headers({
    'x-ratelimit-remaining-tokens':'7500',
    'x-ratelimit-remaining-requests':'20',
    'retry-after':'9',
  }),{requiredTokens:1000}),9000);

  assert.equal(paceDelayMs(new Headers(),{requiredTokens:2000}),CONSERVATIVE_MISSING_HEADER_PACE_MS);
  assert.equal(paceDelayMs(new Headers(),{requiredTokens:2000,isRateLimitStatus:true}),CONSERVATIVE_429_FALLBACK_PACE_MS);
  assert.equal(paceDelayMs(new Headers({'x-ratelimit-remaining-tokens':'bad','x-ratelimit-reset-tokens':'soon'}),{requiredTokens:2000}),CONSERVATIVE_MALFORMED_HEADER_PACE_MS);

  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const failedRes=await createStudyHandler(groqConfig,async()=>Response.json(
    {error:{code:'rate_limit_exceeded',type:'tokens',message:'Rate limit'}},
    {status:429,headers:{'x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'100','x-ratelimit-reset-tokens':'15s','retry-after':'14'}},
  ))(post({...input,operation:'analyze_core'}));
  assert.equal(failedRes.status,429);
  assert.ok(Number(failedRes.headers.get('x-study-pace-ms'))>=14000);
  assert.match(failedRes.headers.get('x-study-rate-state')||'',/rt=100/);

  assert.equal(parseDurationMs('90s'),90000);
  assert.equal(parseDurationMs('2m'),120000);
  assert.equal(parseDurationMs('-5s'),null);

  assert.equal(paceDelayMs(new Headers({
    'x-ratelimit-remaining-tokens':'0',
    'x-ratelimit-limit-tokens':'8000',
    'x-ratelimit-reset-tokens':'90s',
    'retry-after':'90',
  }),{requiredTokens:4500}),90000);

  assert.equal(paceDelayMs(new Headers({
    'x-ratelimit-remaining-requests':'0',
    'x-ratelimit-reset-requests':'2m',
  }),{requiredTokens:1000}),120250);

  assert.equal(paceDelayMs(new Headers({
    'retry-after':'600',
  }),{requiredTokens:1000}),600000);
  assert.ok(600000>MAX_AUTO_WAIT_MS);
  assert.equal(paceDelayMs(new Headers({'retry-after':'99999999'}),{requiredTokens:1000}),MAX_PACE_WINDOW_MS);
  assert.equal(paceDelayMs(new Headers({'retry-after':'-10'}),{requiredTokens:1000}),CONSERVATIVE_MALFORMED_HEADER_PACE_MS);

  const encoded90=encodeRateStateHeader(new Headers({
    'x-ratelimit-remaining-tokens':'0',
    'x-ratelimit-limit-tokens':'8000',
    'x-ratelimit-reset-tokens':'90s',
    'x-ratelimit-remaining-requests':'0',
    'x-ratelimit-limit-requests':'30',
    'x-ratelimit-reset-requests':'2m',
  }));
  const parsed90=parseRateStateHeader(encoded90);
  assert.equal(parsed90.rst,90000);
  assert.equal(parsed90.rsr,120000);
  assert.equal(paceDelayFromState(parsed90,{requiredTokens:4500}),120250);

  const long429=await createStudyHandler(groqConfig,async()=>Response.json(
    {error:{code:'rate_limit_exceeded',type:'tokens',message:'Rate limit'}},
    {status:429,headers:{'x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'0','x-ratelimit-reset-tokens':'90s','retry-after':'90'}},
  ))(post({...input,operation:'analyze_core'}));
  assert.equal(long429.status,429);
  assert.equal(long429.headers.get('x-study-pace-ms'),'90000');
  assert.match(long429.headers.get('x-study-rate-state')||'',/rst=90000/);
});

test('Regression F: tightened prompt budgets stay compact within 8k TPM while preserving schema and semantic validation',async()=>{
  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const sentCaps={};
  const sampleChunk=[{ref:'Page 1',original:'宏观经济政策需要财政与货币协同调节总需求，避免高赤字与过度紧缩并存。'.repeat(11)}];
  const coreReq={operation:'analyze_core',subject:'Economics',preferred:'English',target:'Chinese',consent:true,source:sampleChunk};
  const diagReq={operation:'questions',mode:'diagnostic',subject:'Economics',preferred:'English',target:'Chinese',consent:true,concepts:[{id:'c1',title:'Policy Mix'}],terms:[{id:'t1',original:'宏观经济政策'}],avoid:[],source:sampleChunk};
  const pracReq={operation:'analyze_practice',subject:'Economics',preferred:'English',target:'Chinese',consent:true,concepts:diagReq.concepts,terms:diagReq.terms,avoid:[],source:sampleChunk};

  const spyHandler=createStudyHandler(groqConfig,async(_url,opts)=>{
    const body=JSON.parse(opts.body);
    sentCaps[JSON.parse(body.input).operation]=body.max_output_tokens;
    return Response.json({status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output:[]});
  });
  await spyHandler(post(coreReq));
  await spyHandler(post(diagReq));
  await spyHandler(post(pracReq));
  assert.equal(sentCaps.analyze_core,2600);
  assert.equal(sentCaps.questions,3000);
  assert.equal(sentCaps.analyze_practice,3000);

  const coreInstr=studyInstructions(coreReq);
  const diagInstr=studyInstructions(diagReq);
  const pracInstr=studyInstructions(pracReq);

  const coreEst=estimateStudyRequestTokenBreakdown({inputPayload:{...coreReq,instructions:coreInstr},maxOutputTokens:sentCaps.analyze_core});
  const diagEst=estimateStudyRequestTokenBreakdown({inputPayload:{...diagReq,instructions:diagInstr},maxOutputTokens:sentCaps.questions});
  const pracEst=estimateStudyRequestTokenBreakdown({inputPayload:{...pracReq,instructions:pracInstr},maxOutputTokens:sentCaps.analyze_practice});
  assert.ok(coreEst.totalTokens<7500,`core demand ${coreEst.totalTokens} should fit 8k TPM`);
  assert.ok(diagEst.totalTokens<7500,`diagnostic demand ${diagEst.totalTokens} should fit 8k TPM`);
  assert.ok(pracEst.totalTokens<7500,`practice demand ${pracEst.totalTokens} should fit 8k TPM`);
  assert.ok(coreInstr.includes('concise'));

  const badDiag={questions:valid.questions.filter(q=>q.mode==='diagnostic').slice(0,4)};
  assert.equal(validateStudyOutput(JSON.stringify(badDiag),{...input,operation:'questions',mode:'diagnostic',concepts:[{id:'c',title:'Opportunity cost'}],terms:[{id:'t',original:'機会費用'}]}).ok,false);
  const leakyDiag={questions:valid.questions.filter(q=>q.mode==='diagnostic').map((q,i)=>i===0?{...q,evidenceType:'independent-transfer'}:q)};
  assert.equal(validateStudyOutput(JSON.stringify(leakyDiag),{...input,operation:'questions',mode:'diagnostic',concepts:[{id:'c',title:'Opportunity cost'}],terms:[{id:'t',original:'機会費用'}]}).ok,false);
});

test('Regression G (server): temporary remaining < demand <= limit sets pace headers instead of token_limit_exceeded',async()=>{
  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const coreValid={translations:valid.translations,objectives:valid.objectives,concepts:valid.concepts,terms:valid.terms};
  const okRes=await createStudyHandler(groqConfig,async()=>Response.json(
    {status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(coreValid)}]}]},
    {status:200,headers:{'x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'1000','x-ratelimit-reset-tokens':'12s','x-ratelimit-limit-requests':'30','x-ratelimit-remaining-requests':'20','x-ratelimit-reset-requests':'2s'}},
  ))(post({...input,operation:'analyze_core'}));
  assert.equal(okRes.status,200);
  assert.equal(okRes.headers.get('x-study-pace-status'),null);
  assert.ok(Number(okRes.headers.get('x-study-pace-ms'))>0);
});

test('Regression H (server): impossible single-request demand (demand > limit) fails closed with token_limit_exceeded without retries or pace waits',async()=>{
  const breakdown=estimateStudyRequestTokenBreakdown({inputPayload:{...input,operation:'analyze_core'},maxOutputTokens:2600,safetyMargin:1.25});
  assert.equal(breakdown.outputTokens,2600);
  assert.equal(breakdown.totalTokens,breakdown.inputTokens+2600);

  const impossibleBudget=assessTokenBudget({requiredTokens:5000,limitTokens:4000,remainingTokens:4000});
  assert.equal(impossibleBudget.status,'exceeds_limit');
  assert.equal(impossibleBudget.impossible,true);
  const impossiblePace=assessPace(new Headers({'x-ratelimit-limit-tokens':'4000','x-ratelimit-remaining-tokens':'0','x-ratelimit-reset-tokens':'50s'}),{requiredTokens:5000,isRateLimitStatus:true});
  assert.equal(impossiblePace.budget.status,'exceeds_limit');
  assert.equal(impossiblePace.impossible,true);
  assert.equal(impossiblePace.delayMs,0);

  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const logs=[];
  let calls=0;
  const handler=createStudyHandler(groqConfig,async()=>{
    calls++;
    return Response.json(
      {error:{code:'rate_limit_exceeded',type:'tokens',message:'Request too large for TPM'}},
      {status:413,headers:{'x-ratelimit-limit-tokens':'2500','x-ratelimit-remaining-tokens':'2500','x-ratelimit-reset-tokens':'45s','x-groq-request-id':'req_01arz3ndektsv4rrffq69g5fav'}},
    );
  },{onStudyFailure:d=>logs.push(d)});
  const res413=await handler(post({...input,operation:'analyze_core'}));
  assert.equal(calls,1);
  assert.equal(res413.status,422);
  assert.equal((await res413.json()).code,'token_limit_exceeded');
  assert.equal(res413.headers.get('x-study-pace-status'),'exceeds_limit');
  assert.equal(res413.headers.get('x-study-pace-ms'),null);
  assert.equal(logs.length,1);
  assert.equal(logs[0].failureStage,'token_limit_exceeded');
  assert.equal(logs[0].tokenBudget.limitTokens,2500);
  assert.ok(logs[0].tokenBudget.requiredTokens>2500);

  // Follow-up request on same config/model is blocked pre-send using observedTokenLimits without calling upstream.
  const preSendLogs=[];
  let preCalls=0;
  const cachedHandler=createStudyHandler(groqConfig,async()=>{
    preCalls++;
    return Response.json(
      {status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({equivalent:'opportunity cost',meaning:'Value of the next-best alternative.',explanation:'This is an economics concept.',sense:'academic',relatedTerms:[]})}]}]},
      {status:200,headers:{'x-ratelimit-limit-tokens':'2500','x-ratelimit-remaining-tokens':'2500','x-ratelimit-reset-tokens':'10s'}},
    );
  },{onStudyFailure:d=>preSendLogs.push(d)});
  // Seed observed limit on a small-output lookup, then send analyze_core requiring > 2500 tokens.
  const seedRes=await cachedHandler(post({operation:'lookup',subject:'Economics',preferred:'English',target:'Japanese',consent:true,term:'機会費用',context:'機会費用とは何か。',termOffset:0,sourceTitle:'Notes',segmentId:'s1',sourceRef:'Page 1'}));
  assert.equal(seedRes.status,200);
  const blockedRes=await cachedHandler(post({...input,operation:'analyze_core'}));
  assert.equal(preCalls,1);
  assert.equal(blockedRes.status,422);
  assert.equal((await blockedRes.json()).code,'token_limit_exceeded');
  assert.equal(blockedRes.headers.get('x-study-pace-status'),'exceeds_limit');
  assert.equal(preSendLogs.length,1);
  assert.equal(preSendLogs[0].failureStage,'token_limit_exceeded');
});

test('Regression I: independent RPM check paces on remainingRequests=0 even when remainingTokens>=demand and never retries',async()=>{
  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  let calls=0;
  const res=await createStudyHandler(groqConfig,async()=>{
    calls++;
    return Response.json(
      {error:{code:'rate_limit_exceeded',type:'requests',message:'RPM limit'}},
      {status:429,headers:{'x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'7500','x-ratelimit-reset-tokens':'1s','x-ratelimit-limit-requests':'30','x-ratelimit-remaining-requests':'0','x-ratelimit-reset-requests':'8s'}},
    );
  })(post({...input,operation:'analyze_core'}));
  assert.equal(calls,1);
  assert.equal(res.status,429);
  assert.equal((await res.json()).code,'provider_rate_limit');
  assert.ok(Number(res.headers.get('x-study-pace-ms'))>=8000);
  assert.equal(res.headers.get('x-study-pace-status'),null);
});

test('Regression K: HTTP 413 classification parity between production and benchmark without misclassifying context or payload errors',async()=>{
  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const parityCases=[
    {status:413,error:{type:'tokens',message:'TPM limit reached'},expectedProdStatus:429,expectedProdCode:'provider_rate_limit',expectedStage:'provider_rate_limit',expectedBench:'rate_tokens'},
    {status:413,error:{type:'requests',message:'RPM limit reached'},expectedProdStatus:429,expectedProdCode:'provider_rate_limit',expectedStage:'provider_rate_limit',expectedBench:'rate_requests'},
    {status:413,error:{code:'rate_limit_exceeded',type:'rate_limit_error',message:'Rate limit exceeded'},expectedProdStatus:429,expectedProdCode:'provider_rate_limit',expectedStage:'provider_rate_limit',expectedBench:'rate_tokens'},
    {status:413,error:{code:'context_length_exceeded',type:'invalid_request_error',message:'Context length exceeded'},expectedProdStatus:502,expectedProdCode:'provider_http',expectedStage:'provider_http',expectedBench:'request_too_large'},
    {status:413,error:{code:'request_too_large',type:'invalid_request_error',message:'Payload too large'},expectedProdStatus:502,expectedProdCode:'provider_http',expectedStage:'provider_http',expectedBench:'request_too_large'},
    {status:413,error:{type:'invalid_request_error',message:'Request body exceeds HTTP limit'},expectedProdStatus:502,expectedProdCode:'provider_http',expectedStage:'provider_http',expectedBench:'request_too_large'},
    {status:429,error:{code:'insufficient_quota',type:'insufficient_quota',message:'Quota exceeded'},expectedProdStatus:503,expectedProdCode:'provider_quota',expectedStage:'provider_http',expectedBench:'quota_or_billing'},
  ];

  for(const tc of parityCases){
    const logs=[];
    // Even with a tight x-ratelimit-limit-tokens header, context_length_exceeded / request_too_large must NEVER become token_limit_exceeded.
    const headers=tc.status===413&&['context_length_exceeded','request_too_large'].includes(tc.error.code)
      ?{'x-ratelimit-limit-tokens':'1000','x-ratelimit-remaining-tokens':'0','x-ratelimit-reset-tokens':'5s'}
      :{'x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'7500','x-ratelimit-reset-tokens':'2s'};
    const res=await createStudyHandler(groqConfig,async()=>Response.json({error:tc.error},{status:tc.status,headers}),{onStudyFailure:d=>logs.push(d)})(post({...input,operation:'analyze_core'}));
    const body=await res.json();
    assert.equal(res.status,tc.expectedProdStatus,JSON.stringify(tc.error));
    assert.equal(body.code,tc.expectedProdCode,JSON.stringify(tc.error));
    assert.equal(logs[0]?.failureStage,tc.expectedStage,JSON.stringify(tc.error));
    assert.equal(classifyHttp(tc.status,tc.error).kind,tc.expectedBench,JSON.stringify(tc.error));
  }
});

test('Regression L (server): analyze_practice worst-case CJK avoid payloads fail closed before send and pace normally when within limit',async()=>{
  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const cjkPara1='在现代微观经济学分析框架中，完全竞争市场在满足信息完全、产权明晰以及无交易摩擦等严格假设时，能够依托价格机制自发实现帕累托最优配置。然而，现实经济运行往往偏离上述理想条件，由此引发市场失灵与资源配置效率损失。外部性是造成市场均衡偏离社会最优水平的首要因素之一，例如化工厂排放废水却未承担下游渔业减产损失。'.repeat(2);
  const cjkPara2='纯公共品同时具备非排他性与非竞争性两项核心属性：无法以合理成本阻止未付费者进行消费，且增加额外消费者所带来的边际成本为零。由于理性个体倾向于隐瞒真实支付意愿并采取搭便车行为，完全依赖私人企业供给往往导致供给不足与公地悲剧。'.repeat(2);
  const source=[
    {ref:'Economics · Page 1',original:cjkPara1},
    {ref:'Economics · Page 2',original:cjkPara2},
  ];
  const concepts=[
    {id:'c1',title:'Market failure and externalities',sourceRefs:['Economics · Page 1']},
    {id:'c2',title:'Public goods and free riding',sourceRefs:['Economics · Page 2']},
    {id:'c3',title:'Tragedy of the commons',sourceRefs:['Economics · Page 2']},
  ];
  const terms=[
    {id:'t1',original:'外部性'},
    {id:'t2',original:'帕累托最优'},
    {id:'t3',original:'公共品'},
    {id:'t4',original:'搭便车'},
    {id:'t5',original:'公地悲剧'},
    {id:'t6',original:'非排他性'},
  ];
  const longCjkAvoid=i=>`第${i}题背景：在分析现代宏观与微观经济制度安排时，若市场主体未把全部社会成本与收益纳入私人决策边界，资源配置便会出现显著效率偏离。${'外部性公共品信息不对称逆向选择道德风险帕累托最优'.repeat(18)}`.slice(0,450);
  const {strict:_s,...practiceFmt}=studyFormat({operation:'analyze_practice'});
  const instr=studyInstructions({operation:'analyze_practice',subject:'Economics',preferred:'English',target:'Chinese',consent:true,source,terms,concepts,avoid:[]});

  const payloadRealistic={
    operation:'analyze_practice',
    subject:'Economics',
    preferred:'English',
    target:'Chinese',
    consent:true,
    source,
    terms,
    concepts,
    avoid:[
      '外部性如何导致私人边际成本偏离社会边际成本？',
      '为什么纯公共品具有非排他性与非竞争性？',
      '搭便车行为如何影响私人供给激励？',
    ],
  };
  const payload5=Object.assign({},payloadRealistic,{avoid:Array.from({length:5},(_,i)=>longCjkAvoid(i+1))});
  const payload12=Object.assign({},payloadRealistic,{avoid:Array.from({length:12},(_,i)=>longCjkAvoid(i+1))});

  const estRealistic=estimateStudyRequestTokenBreakdown({instructions:instr,inputPayload:payloadRealistic,formatSchema:practiceFmt,maxOutputTokens:3000,safetyMargin:1.15});
  const est5=estimateStudyRequestTokenBreakdown({instructions:instr,inputPayload:payload5,formatSchema:practiceFmt,maxOutputTokens:3000,safetyMargin:1.15});
  const est12=estimateStudyRequestTokenBreakdown({instructions:instr,inputPayload:payload12,formatSchema:practiceFmt,maxOutputTokens:3000,safetyMargin:1.15});
  assert.ok(estRealistic.totalTokens<=8000,`realistic CJK payload (${estRealistic.totalTokens}) should fit 8k TPM`);
  assert.ok(est5.totalTokens>8000,`5x450 CJK avoid (${est5.totalTokens}) should exceed 8k TPM`);
  assert.ok(est12.totalTokens>est5.totalTokens && est12.totalTokens>8000);

  let upstreamCalls=0;
  let capturedRealistic=null;
  const practiceQuestions=[
    {mode:'terminology',conceptId:'c1',termIds:['t1'],assessedTermIds:['t1'],ref:'Economics · Page 1',difficulty:'Introductory',prompt:'哪一项最准确地描述了“外部性”？',translatedPrompt:'Which option best describes an “externality”?',passage:'',translatedPassage:'',options:['未计入市场价格的第三方影响','企业内部会计成本','政府统一税收总额'],translatedOptions:['A third-party impact omitted from market prices','Internal corporate accounting costs','Total uniform government taxes'],correctIndex:0,explanation:'An externality is a third-party impact omitted from market prices.',evidenceType:'target-terminology',transferMode:null,rubric:null},
    {mode:'reading',conceptId:'c2',termIds:['t3'],assessedTermIds:['t3'],ref:'Economics · Page 2',difficulty:'Introductory',prompt:'根据短文，私人企业为何难以充分供给纯公共品？',translatedPrompt:'According to the passage, why do private firms underprovide pure public goods?',passage:'灯塔为所有航船提供导航信号，却很难阻止未付费船只使用该信号。',translatedPassage:'A lighthouse guides all passing ships, yet it is hard to exclude non-paying vessels.',options:['无法有效排除未付费使用者','船舶航行不需要导航信号','边际维护成本随每艘船成倍上升'],translatedOptions:['Non-paying users cannot be effectively excluded','Ships do not need navigation signals','Marginal maintenance costs multiply with every ship'],correctIndex:0,explanation:'Non-excludability makes it hard for private firms to recover costs.',evidenceType:'target-comprehension',transferMode:null,rubric:null},
    {mode:'instructions',conceptId:'c1',termIds:['t2'],assessedTermIds:['t2'],ref:'Economics · Page 1',difficulty:'Introductory',prompt:'请先写出负外部性的私人成本与社会成本差异，再判断自发产量偏高还是偏低。',translatedPrompt:'State the gap between private and social cost for a negative externality, then judge whether market output is too high or too low.',passage:'',translatedPassage:'',options:['指出社会边际成本更高，且自发产量高于社会最优','只写出污染名称而不比较产量','认为私人边际成本高于社会边际成本'],translatedOptions:['Note that social marginal cost is higher and market output exceeds the social optimum','Name pollution without comparing output','Claim private marginal cost exceeds social marginal cost'],correctIndex:0,explanation:'The answer must compare private vs social cost and identify overproduction.',evidenceType:'target-comprehension',transferMode:null,rubric:null},
    {mode:'independent',conceptId:'c2',termIds:['t4'],assessedTermIds:['t4'],ref:'Economics · Page 2',difficulty:'Intermediate',prompt:'若社区依靠自愿捐款修建防洪堤，居民最可能采取哪种行为？',translatedPrompt:'If a community funds a flood levee purely by voluntary donations, what behavior is most likely?',passage:'',translatedPassage:'',options:['隐瞒自身受益程度以等待他人出资','主动按社会总收益全额出资','要求把防洪堤改为排他性收费道路'],translatedOptions:['Understate personal benefit while waiting for others to pay','Voluntarily pay the entire social benefit','Convert the levee into an excludable toll road'],correctIndex:0,explanation:'Non-excludable public levees invite free riding.',evidenceType:'target-application',transferMode:null,rubric:null},
    {mode:'review',conceptId:'c3',termIds:['t5'],assessedTermIds:['t5'],ref:'Economics · Page 2',difficulty:'Introductory',prompt:'公海渔业容易陷入过度捕捞的核心原因是什么？',translatedPrompt:'What is the core cause of overfishing in open-sea fisheries?',passage:'',translatedPassage:'',options:['兼具非排他性与消费竞争性','完全不具备消费竞争性','私人产权已经明确界定且交易成本为零'],translatedOptions:['It combines non-excludability with rivalry in consumption','It has zero rivalry in consumption','Property rights are clearly defined with zero transaction costs'],correctIndex:0,explanation:'Common-pool resources are non-excludable yet rival in consumption.',evidenceType:null,transferMode:null,rubric:null},
  ];
  const logs=[];
  const handler=createStudyHandler(groqConfig,async(_url,init)=>{
    upstreamCalls++;
    capturedRealistic=JSON.parse(JSON.parse(init.body).input);
    return Response.json(
      {status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({questions:practiceQuestions})}]}]},
      {status:200,headers:{'x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'1500','x-ratelimit-reset-tokens':'9s','x-ratelimit-limit-requests':'30','x-ratelimit-remaining-requests':'25','x-ratelimit-reset-requests':'2s'}},
    );
  },{onStudyFailure:d=>logs.push(d)});

  // 1. Realistic multi-concept CJK payload fits <= 8,000, sends unmodified source & concepts, and emits normal pace headers.
  const okRes=await handler(post(payloadRealistic));
  assert.equal(okRes.status,200);
  assert.equal(upstreamCalls,1);
  assert.deepEqual(capturedRealistic.source,source);
  assert.deepEqual(capturedRealistic.concepts,concepts);
  assert.deepEqual(capturedRealistic.terms,terms);
  assert.equal(okRes.headers.get('x-study-pace-status'),null);
  assert.ok(Number(okRes.headers.get('x-study-pace-ms'))>0);

  // 2. Worst-case 5x450 and 12x450 CJK avoid payloads fail closed BEFORE sending any upstream Groq request.
  for(const impossiblePayload of [payload5,payload12]){
    const blockedRes=await handler(post(impossiblePayload));
    assert.equal(blockedRes.status,422);
    assert.equal((await blockedRes.json()).code,'token_limit_exceeded');
    assert.equal(blockedRes.headers.get('x-study-pace-status'),'exceeds_limit');
  }
  assert.equal(upstreamCalls,1,'impossible CJK avoid payloads must not trigger upstream API calls');
  assert.equal(logs.length,2);
  assert.ok(logs.every(l=>l.failureStage==='token_limit_exceeded'));
});

test('validation normalizes harmless Vietnamese NFD/line-wrap/casing/bookkeeping diffs while still rejecting ungrounded output',()=>{
  const nfdLineWrap='Tăng trưởng\nkinh tế bền vững đòi hỏi cân bằng.';
  const vnReq={
    operation:'analyze_core',
    subject:'Economics',
    preferred:'English',
    target:'Vietnamese',
    consent:true,
    source:[
      {ref:'Notes · Page 1',original:nfdLineWrap},
      {ref:'Notes · Page 2',original:'Lạm phát kéo dài làm giảm sức mua.'},
    ],
  };
  const vnCore={
    translations:[
      {title:'Sustainable growth',translation:'Sustainable economic growth requires balance.',uncertainty:''},
      {title:'Inflation impact',translation:'Prolonged inflation reduces purchasing power.',uncertainty:''},
    ],
    objectives:['Explain sustainable growth and inflation.'],
    concepts:[{
      id:'c1',
      title:'Sustainable Growth',
      preferredTitle:'sustainable growth',
      targetTitle:'Tăng trưởng kinh tế bền vững',
      definition:'Balanced long-term economic expansion.',
      sourceRefs:['Notes · Page 1','Notes · Page 1'],
      termIds:['t1','t2','t1'],
      prerequisiteIds:[],
    }],
    terms:[
      {id:'t1',original:'tăng trưởng kinh tế bền vững',translation:'sustainable economic growth',definition:'Balanced expansion.',example:'Tăng trưởng kinh tế bền vững rất quan trọng.',ref:'Notes · Page 1'},
      {id:'t2',original:'lạm phát',translation:'inflation',definition:'Sustained rise in prices.',example:'Lạm phát làm giảm sức mua.',ref:'Notes · Page 1'},
    ],
  };
  const coreCheck=validateStudyOutput(JSON.stringify(vnCore),vnReq);
  assert.equal(coreCheck.ok,true);
  assert.equal(coreCheck.data.terms[0].original,'Tăng trưởng\nkinh tế bền vững');
  assert.equal(coreCheck.data.terms[1].ref,'Notes · Page 2');
  assert.equal(coreCheck.data.terms[1].original,'Lạm phát');
  assert.equal(coreCheck.data.concepts[0].title,'sustainable growth');
  assert.deepEqual(coreCheck.data.concepts[0].sourceRefs,['Notes · Page 1']);
  assert.deepEqual(coreCheck.data.concepts[0].termIds,['t1','t2']);

  const badRef=structuredClone(vnCore);badRef.terms[0].ref='Page 99';
  const degradedRef=validateStudyOutput(JSON.stringify(badRef),vnReq);
  assert.equal(degradedRef.ok,true);
  assert.equal(degradedRef.completeness,'partial');
  assert.deepEqual(degradedRef.degradation,{status:'partial',keptTerms:1,discardedTerms:1,reasons:['ungrounded_term']});
  assert.deepEqual(degradedRef.data.terms.map(t=>t.id),['t2']);
  assert.deepEqual(degradedRef.data.concepts[0].termIds,['t2']);
  const badConcept=structuredClone(vnCore);badConcept.concepts[0].title='Completely different';
  assert.equal(validateStudyOutput(JSON.stringify(badConcept),vnReq).code,'invalid_concept');

  const diagScope={...input,operation:'questions',mode:'diagnostic',concepts:[{id:'c',title:'Opportunity cost'}],terms:[{id:'t',original:'機会費用'}],avoid:[]};
  const diagNormalized={
    questions:structuredClone(valid.questions.filter(q=>q.mode==='diagnostic')).map((q,idx)=>{
      if(idx===0){
        return {...q,assessedTermIds:['t'],passage:'   ',translatedPassage:'',translatedPrompt:`  ${q.prompt.toLowerCase()} `,translatedOptions:q.options.map(o=>` ${o} `)};
      }
      if(idx===2){
        return {...q,termIds:[],assessedTermIds:['t']};
      }
      return q;
    }),
  };
  const diagCheck=validateStudyOutput(JSON.stringify(diagNormalized),diagScope);
  assert.equal(diagCheck.ok,true);
  assert.deepEqual(diagCheck.data.questions[0].assessedTermIds,[]);
  assert.equal(diagCheck.data.questions[0].passage,'');
  assert.equal(diagCheck.data.questions[0].translatedPrompt,diagCheck.data.questions[0].prompt);
  assert.deepEqual(diagCheck.data.questions[2].termIds,['t']);
});

test('analyze_core enforces 1-to-1 paragraph alignment, preserves uncertainty, rejects blank titles/omissions/splits, and blocks ambiguous term re-homing',()=>{
  const threeParaReq={
    operation:'analyze_core',
    subject:'Economics',
    preferred:'English',
    target:'Vietnamese',
    consent:true,
    source:[
      {ref:'Notes · p. 1',original:'Tăng trưởng kinh tế bền vững đòi hỏi cân bằng giữa sản xuất và môi trường.'},
      {ref:'Notes · p. 2',original:'Chính sách tài khóa và lạm phát ảnh hưởng đến đầu tư hạ tầng dài hạn.'},
      {ref:'Notes · p. 3',original:'Lạm phát kéo dài làm giảm sức mua thực tế của hộ gia đình.'},
    ],
  };
  const baseCore={
    objectives:['Explain sustainable growth, fiscal policy, and inflation.'],
    concepts:[{
      id:'c1',
      title:'Macroeconomic Balance',
      preferredTitle:'Macroeconomic Balance',
      targetTitle:'Cân bằng kinh tế vĩ mô',
      definition:'Coordinating growth, fiscal support, and price stability.',
      sourceRefs:['Notes · p. 1','Notes · p. 2','Notes · p. 3'],
      termIds:['t1'],
      prerequisiteIds:[],
    }],
    terms:[
      {id:'t1',original:'Tăng trưởng kinh tế bền vững',translation:'sustainable economic growth',definition:'Balanced long-term growth.',example:'Tăng trưởng kinh tế bền vững là mục tiêu dài hạn.',ref:'Notes · p. 1'},
    ],
  };

  // 1. Aligned entries preserve per-paragraph uncertainty and clip oversized titles/uncertainties without splitting NFD/surrogates
  const longTitle='Sustainable economic growth and macroeconomic coordination across fiscal policy, infrastructure investment, and household purchasing power stability in developing open economies over multiple decades of reform.';
  const nfdBoundaryTitle=`${'a'.repeat(198)}ậbc`;
  const longUncertainty=`Uncertain phrasing across fiscal channel ${'x'.repeat(480)} end.`;
  assert.ok(longTitle.length>200);
  assert.ok(nfdBoundaryTitle.length>200);
  assert.ok(longUncertainty.length>500);
  const alignedCheck=validateStudyOutput(JSON.stringify({
    ...baseCore,
    translations:[
      {title:longTitle,translation:'Sustainable growth balances production and environment.',uncertainty:'Keep distinction between output and ecology.'},
      {title:nfdBoundaryTitle,translation:'Fiscal policy and inflation shape long-term infrastructure.',uncertainty:longUncertainty},
      {title:'Household purchasing power',translation:'Prolonged inflation reduces real household purchasing power.',uncertainty:'Check real vs nominal framing.'},
    ],
  }),threeParaReq);
  assert.equal(alignedCheck.ok,true);
  assert.equal(alignedCheck.data.translations.length,3);
  assert.ok(alignedCheck.data.translations[0].title.length>0&&alignedCheck.data.translations[0].title.length<=200);
  assert.equal(alignedCheck.data.translations[1].title,'a'.repeat(198));
  assert.ok(alignedCheck.data.translations[1].title.length<=200);
  assert.equal(alignedCheck.data.translations[0].uncertainty,'Keep distinction between output and ecology.');
  assert.ok(alignedCheck.data.translations[1].uncertainty.length>0&&alignedCheck.data.translations[1].uncertainty.length<=500);
  assert.equal(alignedCheck.data.translations[2].uncertainty,'Check real vs nominal framing.');

  // 2. Blank titles are never filled with unrelated fallback titles
  for(const blankTitle of ['','   ']){
    const res=validateStudyOutput(JSON.stringify({
      ...baseCore,
      translations:[
        {title:'Sustainable growth',translation:'First paragraph.',uncertainty:''},
        {title:blankTitle,translation:'Second paragraph.',uncertainty:''},
        {title:'Household impact',translation:'Third paragraph.',uncertainty:''},
      ],
    }),threeParaReq);
    assert.equal(res.code,'translation_coverage');
  }

  // 3. Merged/omitted translations (< source.length) are never split or padded into complete translations
  const mergedParagraphs=validateStudyOutput(JSON.stringify({
    ...baseCore,
    translations:[{
      title:'Macroeconomic overview',
      translation:'Sustainable growth balances production and environment.\n\nFiscal policy supports long-term infrastructure.\n\nProlonged inflation reduces real household purchasing power.',
      uncertainty:'Check exact term nuance.',
    }],
  }),threeParaReq);
  assert.equal(mergedParagraphs.code,'translation_coverage');

  const partialOmitted=validateStudyOutput(JSON.stringify({
    ...baseCore,
    translations:[{
      title:'Only paragraph 1',
      translation:'Sustainable growth requires balancing output and ecology. It protects resources. It stabilizes growth.',
      uncertainty:'',
    }],
  }),threeParaReq);
  assert.equal(partialOmitted.code,'translation_coverage');

  const noSpacesOmitted=validateStudyOutput(JSON.stringify({
    ...baseCore,
    translations:[{title:'Compact',translation:'ContinuousTranslationWithoutSpaces',uncertainty:''}],
  }),threeParaReq);
  assert.equal(noSpacesOmitted.code,'translation_coverage');

  // 4. Ambiguous over-split translations (> source.length), even with blank padding, are rejected
  const overSplit=validateStudyOutput(JSON.stringify({
    ...baseCore,
    translations:[
      {title:'Part 1',translation:'Sustainable growth balances production.',uncertainty:''},
      {title:'Part 2',translation:'It also protects the environment.',uncertainty:''},
      {title:'Part 3',translation:'Fiscal policy supports infrastructure.',uncertainty:''},
      {title:'Part 4',translation:'Prolonged inflation reduces purchasing power.',uncertainty:''},
    ],
  }),threeParaReq);
  assert.equal(overSplit.code,'translation_coverage');

  const overSplitWithBlank=validateStudyOutput(JSON.stringify({
    ...baseCore,
    translations:[
      {title:'Part 1',translation:'First.',uncertainty:''},
      {title:'Extra',translation:'   ',uncertainty:''},
      {title:'Part 2',translation:'Second.',uncertainty:''},
      {title:'Part 3',translation:'Third.',uncertainty:''},
    ],
  }),threeParaReq);
  assert.equal(overSplitWithBlank.code,'translation_coverage');

  // 5. Missing/empty translations fail translation_coverage
  assert.equal(validateStudyOutput(JSON.stringify({...baseCore,translations:[]}),threeParaReq).code,'translation_coverage');
  assert.equal(validateStudyOutput(JSON.stringify({
    ...baseCore,
    translations:[
      {title:'A',translation:'First paragraph.',uncertainty:''},
      {title:'B',translation:'   ',uncertainty:''},
      {title:'C',translation:'Third paragraph.',uncertainty:''},
    ],
  }),threeParaReq).code,'translation_coverage');

  // 6. Repeated term across paragraphs must NOT silently re-home to the first matching paragraph;
  // analyze_core discards the ambiguous term safely while preserving translations, concepts, and objectives
  const repeatedTermCore={
    ...baseCore,
    translations:[
      {title:'Growth',translation:'Sustainable growth balances production and environment.',uncertainty:''},
      {title:'Fiscal',translation:'Fiscal policy and inflation affect long-term infrastructure.',uncertainty:''},
      {title:'Inflation',translation:'Prolonged inflation reduces real household purchasing power.',uncertainty:''},
    ],
    terms:[
      {id:'t1',original:'lạm phát',translation:'inflation',definition:'Sustained price increase.',example:'Lạm phát làm giảm sức mua.',ref:'Notes · p. 1'},
    ],
  };
  const repeatedCheck=validateStudyOutput(JSON.stringify(repeatedTermCore),threeParaReq);
  assert.equal(repeatedCheck.ok,true);
  assert.equal(repeatedCheck.completeness,'partial');
  assert.deepEqual(repeatedCheck.data.terms,[]);
  assert.deepEqual(repeatedCheck.data.concepts[0].termIds,[]);
  assert.deepEqual(repeatedCheck.degradation,{status:'partial',keptTerms:0,discardedTerms:1,reasons:['ungrounded_term']});
});

test('Groq lookup json_validate_failed on Vietnamese physics term avoids server-config blame and preserves request config audit',async()=>{
  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const context='Trong cơ học, va chạm đàn hồi bảo toàn cả động lượng và động năng của hệ hai vật.';
  const lookupReq={
    operation:'lookup',subject:'Physics',preferred:'English',target:'Vietnamese',consent:true,
    term:'va chạm',context,termOffset:context.indexOf('va chạm'),segmentId:'phys-1:0',
    sourceTitle:'Cơ học cổ điển',sourceRef:'Cơ học cổ điển · Page 1',
  };
  let sentBody=null;
  const logs=[];
  const res=await createStudyHandler(groqConfig,async (url,opts)=>{
    assert.equal(url,'https://api.groq.com/openai/v1/responses');
    sentBody=JSON.parse(opts.body);
    return Response.json({
      error:{
        code:'json_validate_failed',
        type:'invalid_request_error',
        message:'Generated JSON does not match the expected schema',
        failed_generation:'{"equivalent":"collision","meaning":"va chạm...',
      },
    },{
      status:400,
      headers:{'x-groq-request-id':'req_01arz3ndektsv4rrffq69g5fav','x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'7200','x-ratelimit-reset-tokens':'6s'},
    });
  },{onStudyFailure:d=>logs.push(d)})(post(lookupReq));

  assert.equal(sentBody.model,'openai/gpt-oss-120b');
  assert.equal(sentBody.max_output_tokens,1100);
  assert.deepEqual(sentBody.reasoning,{effort:'low'});
  assert.equal(Object.hasOwn(sentBody.text.format,'strict'),false);
  assert.equal(sentBody.text.format.schema.additionalProperties,false);
  assert.deepEqual(sentBody.text.format.schema.required,['equivalent','meaning','explanation','sense','relatedTerms']);
  assert.equal(res.status,502);
  assert.equal(res.headers.get('x-study-provider-error'),'json_validate_failed');
  const body=await res.json();
  assert.equal(body.code,'provider_http');
  assert.match(body.error,/invalidly structured output/i);
  assert.doesNotMatch(body.error,/server configuration/i);
  assert.doesNotMatch(JSON.stringify(body),/failed_generation|Generated JSON does not match/);
  assert.equal(logs.length,1);
  assert.equal(logs[0].failureStage,'provider_http');
  assert.equal(logs[0].errorCode,'json_validate_failed');
  assert.equal(logs[0].operation,'lookup');

  // Verify Groq request config matrix across all 7 operations
  const expectedOps=[
    [{...input,operation:'analyze'},4200,true],
    [{...input,operation:'analyze_core'},2600,true],
    [{...input,operation:'analyze_practice',concepts:[{id:'c1',title:'Opportunity cost',sourceRefs:['Page 1']}],terms:[{id:'t1',original:'機会費用'}],avoid:[]},3000,true],
    [{...input,operation:'questions',mode:'diagnostic',concepts:[{id:'c1',title:'Opportunity cost',sourceRefs:['Page 1']}],terms:[{id:'t1',original:'機会費用'}],avoid:[]},3000,true],
    [{...input,operation:'feedback',prompt:'Explain.',expected:'Expected.',answer:'Answer.'},1200,false],
    [lookupReq,1100,true],
    [{operation:'vocabulary',subject:'Physics',preferred:'English',target:'Vietnamese',consent:true,entries:[{id:'e1',term:'va chạm',equivalent:'collision',meaning:'Interaction between colliding bodies.',context}]},650,false],
  ];
  for(const [opReq,expectedCap,expectsLowReasoning] of expectedOps){
    let captured;
    await createStudyHandler(groqConfig,async (_url,opts)=>{
      captured=JSON.parse(opts.body);
      return Response.json({error:{code:'json_validate_failed',type:'invalid_request_error',message:'bad'}},{status:400});
    })(post(opReq));
    assert.equal(captured.max_output_tokens,expectedCap,opReq.operation);
    assert.equal(Object.hasOwn(captured.text.format,'strict'),false,opReq.operation);
    assert.equal(captured.text.format.schema.additionalProperties,false,opReq.operation);
    if(expectsLowReasoning)assert.deepEqual(captured.reasoning,{effort:'low'},opReq.operation);
    else assert.equal(Object.hasOwn(captured,'reasoning'),false,opReq.operation);
  }
  for(const nonGptOssConfig of [env,{...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'llama-3.3-70b-versatile'}]){
    let captured;
    await createStudyHandler(nonGptOssConfig,async (_url,opts)=>{
      captured=JSON.parse(opts.body);
      return Response.json({error:{code:'json_validate_failed',type:'invalid_request_error',message:'bad'}},{status:400});
    })(post(lookupReq));
    assert.equal(captured.max_output_tokens,1100);
    assert.equal(Object.hasOwn(captured,'reasoning'),false);
  }
});

test('cross-operation regression guard: question-generation routing and shared token state never alter lookup or vocabulary requests',async()=>{
  const groqConfig={...env,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  const context='Trong cơ học, va chạm đàn hồi bảo toàn cả động lượng và động năng của hệ hai vật.';
  const lookupReq={
    operation:'lookup',subject:'Physics',preferred:'English',target:'Vietnamese',consent:true,
    term:'va chạm',context,termOffset:context.indexOf('va chạm'),segmentId:'phys-1:0',
    sourceTitle:'Cơ học cổ điển',sourceRef:'Cơ học cổ điển · Page 1',
  };
  const vocabReq={
    operation:'vocabulary',subject:'Physics',preferred:'English',target:'Vietnamese',consent:true,
    entries:[
      {id:'e1',term:'va chạm',equivalent:'elastic collision',meaning:'Interaction conserving kinetic energy.',context},
      {id:'e2',term:'động lượng',equivalent:'momentum',meaning:'Product of mass and velocity.',context},
      {id:'e3',term:'động năng',equivalent:'kinetic energy',meaning:'Energy of motion.',context},
    ],
  };

  // 1. Format and instruction isolation across operations
  const beforeLookupFmt=structuredClone(studyFormat({operation:'lookup'}));
  const beforeVocabFmt=structuredClone(studyFormat({operation:'vocabulary'}));
  const beforeFeedbackFmt=structuredClone(studyFormat({operation:'feedback'}));
  for(const mode of ['diagnostic','terminology','reading','instructions','independent','review']){
    studyFormat({operation:'questions',mode});
  }
  for(const transferMode of ['application','reading','instructions']){
    for(const writing of [false,true]){
      studyFormat({operation:'questions',mode:'transfer',transferMode,writing});
    }
  }
  studyFormat({operation:'analyze_core'});
  studyFormat({operation:'analyze_practice'});
  assert.deepEqual(studyFormat({operation:'lookup'}),beforeLookupFmt);
  assert.deepEqual(studyFormat({operation:'vocabulary'}),beforeVocabFmt);
  assert.deepEqual(studyFormat({operation:'feedback'}),beforeFeedbackFmt);
  assert.deepEqual(studyFormat({operation:'lookup'}),formats.lookup);
  assert.deepEqual(studyFormat({operation:'vocabulary'}),formats.vocabulary);

  const physicsLookupInstr=studyInstructions(lookupReq);
  const econLookupInstr=studyInstructions({...lookupReq,subject:'Economics'});
  const vocabInstr=studyInstructions(vocabReq);
  assert.doesNotMatch(physicsLookupInstr,/analyze_core|transferMode|preferred-concept|diagnostic items/i);
  assert.doesNotMatch(econLookupInstr,/analyze_core|transferMode|preferred-concept|diagnostic items/i);
  assert.doesNotMatch(vocabInstr,/analyze_core|transferMode|preferred-concept|diagnostic items/i);

  // 2. Shared handler instance: running analyze_core -> diagnostic -> analyze_practice must not alter or block lookup/vocabulary
  const lookupReply={
    equivalent:'collision',
    meaning:'An interaction between two bodies in which they exchange momentum and energy.',
    explanation:'In elastic collisions, both total momentum and kinetic energy of the two-body system remain conserved.',
    sense:'academic',
    relatedTerms:['động lượng','động năng'],
  };
  const vocabReply={items:[{kind:'cloze',entryId:'e1',distractorIds:[]}]};
  const coreOnly={translations:valid.translations,objectives:valid.objectives,concepts:valid.concepts,terms:valid.terms};
  const diagReply={questions:valid.questions.filter(q=>q.mode==='diagnostic').map(({transferMode:_tm,rubric:_r,...rest})=>rest)};
  const practiceOnly={questions:valid.questions.filter(q=>q.mode!=='diagnostic').map(({transferMode:_tm,rubric:_r,...rest})=>rest)};

  let baselineLookupBody;
  const standaloneHandler=createStudyHandler(groqConfig,async (_url,opts)=>{
    baselineLookupBody=JSON.parse(opts.body);
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(lookupReply)}]}]});
  });
  const standaloneRes=await standaloneHandler(post(lookupReq));
  assert.equal(standaloneRes.status,200);

  const sequenceBodies=[];
  const sharedHandler=createStudyHandler(groqConfig,async (_url,opts)=>{
    const body=JSON.parse(opts.body);
    sequenceBodies.push(body);
    const parsedInput=JSON.parse(body.input);
    const rateHeaders={'x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'5000','x-ratelimit-reset-tokens':'10s','x-ratelimit-limit-requests':'100','x-ratelimit-remaining-requests':'95','x-ratelimit-reset-requests':'1s'};
    if(parsedInput.operation==='analyze_core')return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(coreOnly)}]}]},{headers:rateHeaders});
    if(parsedInput.operation==='questions')return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(diagReply)}]}]},{headers:rateHeaders});
    if(parsedInput.operation==='analyze_practice')return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(practiceOnly)}]}]},{headers:rateHeaders});
    if(parsedInput.operation==='lookup')return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(lookupReply)}]}]},{headers:rateHeaders});
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(vocabReply)}]}]},{headers:rateHeaders});
  });

  assert.equal((await sharedHandler(post({...input,operation:'analyze_core'}))).status,200);
  assert.equal((await sharedHandler(post({...input,operation:'questions',mode:'diagnostic',concepts:[{id:'c',title:'Opportunity cost',sourceRefs:['Page 1']}],terms:[{id:'t',original:'機会費用'}],avoid:[]}))).status,200);
  assert.equal((await sharedHandler(post({...input,operation:'analyze_practice',concepts:[{id:'c',title:'Opportunity cost',sourceRefs:['Page 1']}],terms:[{id:'t',original:'機会費用'}],avoid:[]}))).status,200);

  const afterLookupRes=await sharedHandler(post(lookupReq));
  assert.equal(afterLookupRes.status,200);
  const afterLookupJson=await afterLookupRes.json();
  assert.equal(afterLookupJson.term,'va chạm');
  assert.equal(afterLookupJson.segmentId,'phys-1:0');
  assert.equal(afterLookupJson.sourceRef,'Cơ học cổ điển · Page 1');
  assert.deepEqual(sequenceBodies[3],baselineLookupBody);

  const afterVocabRes=await sharedHandler(post(vocabReq));
  assert.equal(afterVocabRes.status,200);
  assert.equal(sequenceBodies[4].max_output_tokens,650);
  assert.equal(sequenceBodies[4].text.format.name,'study_vocabulary');
  assert.equal(Object.hasOwn(sequenceBodies[4],'reasoning'),false);
});

test('analyze_core degrades gracefully across Economics, Physics, Law, Computer Science, History, and irregular PDF text without relaxing grounding',async()=>{
  assert.match(studyInstructions({operation:'analyze_core',subject:'History',preferred:'English',target:'Vietnamese',consent:true,source:[{ref:'p1',original:'abc'}]}),/0–8 key terms/);
  assert.match(studyInstructions(input),/1–8 key terms/);

  const scenarios=[
    {
      name:'Economics mixed valid + ungrounded + duplicate IDs',
      req:{
        operation:'analyze_core',subject:'Economics',preferred:'English',target:'Vietnamese',consent:true,
        source:[{ref:'Econ · p. 1',original:'Chi phí cơ hội tăng khi nguồn lực bị giới hạn bởi ràng buộc ngân sách.'}],
      },
      output:{
        translations:[{title:'Opportunity cost and budget limits',translation:'Opportunity cost rises when resources are constrained by a budget limit.',uncertainty:''}],
        objectives:['Define opportunity cost under a budget constraint.'],
        concepts:[
          {id:'c1',title:'Opportunity Cost',preferredTitle:'Opportunity Cost',targetTitle:'Chi phí cơ hội',definition:'The value of the best forgone alternative.',sourceRefs:['Econ · p. 1'],termIds:['t1','t_bad'],prerequisiteIds:[]},
          {id:'c2',title:'Budget Constraint',preferredTitle:'Budget Constraint',targetTitle:'Ràng buộc ngân sách',definition:'The limit imposed by available resources.',sourceRefs:['Econ · p. 1'],termIds:['t_bad'],prerequisiteIds:['c1']},
        ],
        terms:[
          {id:'t1',original:'Chi phí cơ hội',translation:'opportunity cost',definition:'Value of the next-best alternative.',example:'Chi phí cơ hội tăng dần.',ref:'Econ · p. 1'},
          {id:'t_bad',original:'tổn thất phúc lợi xã hội',translation:'deadweight loss',definition:'Loss of total surplus.',example:'Thuế tạo ra tổn thất phúc lợi.',ref:'Econ · p. 1'},
          {id:'t1',original:'ràng buộc ngân sách',translation:'budget constraint',definition:'Limit on spending.',example:'Ràng buộc ngân sách giới hạn tiêu dùng.',ref:'Econ · p. 1'},
        ],
      },
      expectedStatus:200,
      expectedCompleteness:'partial',
      expectedTerms:['Chi phí cơ hội'],
      expectedConceptTerms:[['t1'],[]],
      expectedDegradation:{status:'partial',keptTerms:1,discardedTerms:2,reasons:['ungrounded_term','invalid_term']},
    },
    {
      name:'Physics mixed valid + wrong-script + ungrounded term',
      req:{
        operation:'analyze_core',subject:'Physics',preferred:'English',target:'Japanese',consent:true,
        source:[{ref:'Phys · p. 2',original:'弾性衝突では運動量と運動エネルギーが保存される。'}],
      },
      output:{
        translations:[{title:'Elastic collisions',translation:'In an elastic collision, momentum and kinetic energy are conserved.',uncertainty:''}],
        objectives:['Explain conservation in elastic collisions.'],
        concepts:[{id:'c1',title:'Elastic Collision',preferredTitle:'Elastic Collision',targetTitle:'弾性衝突',definition:'A collision conserving momentum and kinetic energy.',sourceRefs:['Phys · p. 2'],termIds:['t1','t_lang','t_ghost'],prerequisiteIds:[]}],
        terms:[
          {id:'t1',original:'運動量',translation:'momentum',definition:'Product of mass and velocity.',example:'運動量は保存される。',ref:'Phys · p. 2'},
          {id:'t_lang',original:'運動エネルギー',translation:'運動エネルギーは物体の動きに伴うエネルギーです',definition:'Energy of motion.',example:'Kinetic energy stays constant in an elastic collision.',ref:'Phys · p. 2'},
          {id:'t_ghost',original:'非弾性散乱',translation:'inelastic scattering',definition:'Scattering without energy conservation.',example:'非弾性散乱は異なる。',ref:'Phys · p. 2'},
        ],
      },
      expectedStatus:200,
      expectedCompleteness:'partial',
      expectedTerms:['運動量'],
      expectedConceptTerms:[['t1']],
      expectedDegradation:{status:'partial',keptTerms:1,discardedTerms:2,reasons:['wrong_term_language','ungrounded_term']},
    },
    {
      name:'Law with blank/malformed term and valid grounded term',
      req:{
        operation:'analyze_core',subject:'Law',preferred:'English',target:'French',consent:true,
        source:[{ref:'Law · Art. 1',original:'La responsabilité civile suppose un dommage, un fait générateur et un lien de causalité.'}],
      },
      output:{
        translations:[{title:'Civil liability elements',translation:'Civil liability requires damage, a triggering act, and a causal link.',uncertainty:''}],
        objectives:['Identify the three elements of civil liability.'],
        concepts:[{id:'c1',title:'Civil Liability',preferredTitle:'Civil Liability',targetTitle:'Responsabilité civile',definition:'Obligation to repair harm caused to another.',sourceRefs:['Law · Art. 1'],termIds:['t1','t_empty'],prerequisiteIds:[]}],
        terms:[
          {id:'t1',original:'lien de causalité',translation:'causal link',definition:'Direct causal connection between act and damage.',example:'Le demandeur prouve le lien de causalité.',ref:'Law · Art. 1'},
          {id:'t_empty',original:'dommage',translation:'   ',definition:'Harm suffered.',example:'Le dommage est réparable.',ref:'Law · Art. 1'},
        ],
      },
      expectedStatus:200,
      expectedCompleteness:'partial',
      expectedTerms:['lien de causalité'],
      expectedConceptTerms:[['t1']],
      expectedDegradation:{status:'partial',keptTerms:1,discardedTerms:1,reasons:['invalid_term']},
    },
    {
      name:'Computer Science sparse excerpt with 0 extracted terms',
      req:{
        operation:'analyze_core',subject:'Computer Science',preferred:'English',target:'Spanish',consent:true,
        source:[{ref:'CS · Slide 4',original:'Cuando los datos caben en memoria local, el recorrido secuencial evita esperas innecesarias.'}],
      },
      output:{
        translations:[{title:'Sequential scan in local memory',translation:'When data fits in local memory, a sequential pass avoids unnecessary waits.',uncertainty:''}],
        objectives:['Explain why sequential passes perform well in local memory.'],
        concepts:[{id:'c1',title:'Locality of Sequential Access',preferredTitle:'Locality of Sequential Access',targetTitle:'Recorrido secuencial',definition:'Scanning contiguous in-memory data avoids extra delays.',sourceRefs:['CS · Slide 4'],termIds:[],prerequisiteIds:[]}],
        terms:[],
      },
      expectedStatus:200,
      expectedCompleteness:'complete',
      expectedTerms:[],
      expectedConceptTerms:[[]],
      expectedDegradation:null,
    },
    {
      name:'History narrative with all ungrounded terms dropped safely',
      req:{
        operation:'analyze_core',subject:'History',preferred:'English',target:'German',consent:true,
        source:[{ref:'Hist · p. 12',original:'Im Frühjahr 1848 versammelten sich Abgeordnete aus vielen deutschen Ländern in Frankfurt.'}],
      },
      output:{
        translations:[{title:'Frankfurt gathering of 1848',translation:'In spring 1848, delegates from many German states gathered in Frankfurt.',uncertainty:''}],
        objectives:['Contextualize the spring 1848 gathering in Frankfurt.'],
        concepts:[{id:'c1',title:'1848 Frankfurt Assembly',preferredTitle:'1848 Frankfurt Assembly',targetTitle:'Versammlung in Frankfurt 1848',definition:'Delegates from German states convened in spring 1848.',sourceRefs:['Hist · p. 12'],termIds:['t_para'],prerequisiteIds:[]}],
        terms:[
          {id:'t_para',original:'Paulskirchenverfassung',translation:'Frankfurt Constitution',definition:'Draft constitution.',example:'Die Paulskirchenverfassung wurde beraten.',ref:'Hist · p. 12'},
        ],
      },
      expectedStatus:200,
      expectedCompleteness:'partial',
      expectedTerms:[],
      expectedConceptTerms:[[]],
      expectedDegradation:{status:'partial',keptTerms:0,discardedTerms:1,reasons:['ungrounded_term']},
    },
    {
      name:'Irregular PDF-extracted text with line wraps, soft hyphens/spaces, NFD diacritics, and one fabricated term',
      req:{
        operation:'analyze_core',subject:'Economics',preferred:'English',target:'Vietnamese',consent:true,
        source:[{ref:'PDF · Page 3',original:'Cân   bằng\nthị   trường   đạt   được   khi   lượng\ncung   bằng   lượng   cầu.'}],
      },
      output:{
        translations:[{title:'Market equilibrium',translation:'Market equilibrium is reached when quantity supplied equals quantity demanded.',uncertainty:''}],
        objectives:['State the condition for market equilibrium.'],
        concepts:[{id:'c1',title:'Market Equilibrium',preferredTitle:'Market Equilibrium',targetTitle:'Cân bằng thị trường',definition:'Quantity supplied equals quantity demanded.',sourceRefs:['PDF · Page 3'],termIds:['t_pdf','t_invented'],prerequisiteIds:[]}],
        terms:[
          {id:'t_pdf',original:'cân bằng thị trường',translation:'market equilibrium',definition:'State where supply matches demand.',example:'Cân bằng thị trường ổn định giá.',ref:'PDF · Page 3'},
          {id:'t_invented',original:'giá trần bắt buộc',translation:'binding price ceiling',definition:'Regulated maximum price.',example:'Giá trần gây thiếu hụt.',ref:'PDF · Page 3'},
        ],
      },
      expectedStatus:200,
      expectedCompleteness:'partial',
      expectedTerms:['Cân   bằng\nthị   trường'],
      expectedConceptTerms:[['t_pdf']],
      expectedDegradation:{status:'partial',keptTerms:1,discardedTerms:1,reasons:['ungrounded_term']},
    },
  ];

  for(const s of scenarios){
    const handler=createStudyHandler(env,fake(s.output));
    const res=await handler(post(s.req));
    assert.equal(res.status,s.expectedStatus,s.name);
    assert.equal(res.headers.get('x-study-completeness'),s.expectedCompleteness,s.name);
    const body=await res.json();
    assert.equal(body.completeness,s.expectedCompleteness,s.name);
    assert.deepEqual(body.translations,s.output.translations,s.name);
    assert.deepEqual(body.objectives,s.output.objectives,s.name);
    assert.deepEqual(body.terms.map(t=>t.original),s.expectedTerms,s.name);
    assert.deepEqual(body.concepts.map(c=>c.termIds),s.expectedConceptTerms,s.name);
    if(s.expectedDegradation)assert.deepEqual(body.degradation,s.expectedDegradation,s.name);
    else assert.equal(Object.hasOwn(body,'degradation'),false,s.name);
  }

  // Referential integrity & academic grounding safeguards remain strict:
  // 1) Completely fabricated concept.termIds (never in terms) still fails ungrounded_concept
  const hallucinatedConceptRef={
    operation:'analyze_core',subject:'Physics',preferred:'English',target:'Japanese',consent:true,
    source:[{ref:'p1',original:'運動量は保存される。'}],
  };
  const hallucinatedOutput={
    translations:[{title:'Momentum',translation:'Momentum is conserved.',uncertainty:''}],
    objectives:['State conservation of momentum.'],
    concepts:[{id:'c1',title:'Momentum',preferredTitle:'Momentum',targetTitle:'運動量',definition:'Mass times velocity.',sourceRefs:['p1'],termIds:['t_never_existed'],prerequisiteIds:[]}],
    terms:[{id:'t1',original:'運動量',translation:'momentum',definition:'Mass times velocity.',example:'運動量を計算する。',ref:'p1'}],
  };
  assert.equal(validateStudyOutput(JSON.stringify(hallucinatedOutput),hallucinatedConceptRef).code,'ungrounded_concept');

  // 2) Missing translation coverage still fails even when terms are empty/valid
  const missingTrans=structuredClone(hallucinatedOutput);
  missingTrans.concepts[0].termIds=['t1'];
  missingTrans.translations=[];
  assert.equal(validateStudyOutput(JSON.stringify(missingTrans),hallucinatedConceptRef).code,'translation_coverage');

  // 3) Cyclic concept prerequisites still fail
  const cyclicConcepts={
    translations:[{title:'Momentum',translation:'Momentum is conserved.',uncertainty:''}],
    objectives:['State conservation of momentum.'],
    concepts:[
      {id:'c1',title:'A',preferredTitle:'A',targetTitle:'A',definition:'Def A.',sourceRefs:['p1'],termIds:[],prerequisiteIds:['c2']},
      {id:'c2',title:'B',preferredTitle:'B',targetTitle:'B',definition:'Def B.',sourceRefs:['p1'],termIds:[],prerequisiteIds:['c1']},
    ],
    terms:[],
  };
  assert.equal(validateStudyOutput(JSON.stringify(cyclicConcepts),hallucinatedConceptRef).code,'cyclic_prerequisites');

  // 4) Runaway >12 terms still rejected as invalid_glossary_size rather than silently truncated
  const oversizedTerms={
    translations:[{title:'Momentum',translation:'Momentum is conserved.',uncertainty:''}],
    objectives:['State conservation of momentum.'],
    concepts:[{id:'c1',title:'Momentum',preferredTitle:'Momentum',targetTitle:'運動量',definition:'Mass times velocity.',sourceRefs:['p1'],termIds:[],prerequisiteIds:[]}],
    terms:Array.from({length:13},(_,idx)=>({id:`t${idx}`,original:'運動量',translation:'momentum',definition:'Def.',example:'運動量。',ref:'p1'})),
  };
  assert.equal(validateStudyOutput(JSON.stringify(oversizedTerms),hallucinatedConceptRef).code,'invalid_glossary_size');
});