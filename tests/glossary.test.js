import test from 'node:test';
import assert from 'node:assert/strict';
import {createStudyHandler} from '../server/study.js';
import {buildLookupOccurrenceAnchor,studyInstructions} from '../server/study-contract.js';
import {addGlossaryEntry,checkedLookup,checkedPractice,glossaryConceptIds,lookupContext,memoizedStudy,practiceInputs,resolveGlossarySource,reviewGlossary,savedLookup,searchGlossary} from '../src/glossary.js';
import {exampleExercises,glossaryExample} from '../src/glossary-demo.js';
import {blank,validateBackup} from '../src/store.js';
import {analyzeMaterial,rawSections} from '../src/live.js';
import {maskGlossaryTerm,termExcerpt} from '../shared/glossary-text.js';

const env={AI_API_KEY:'inert-test-value',AI_STUDY_MODEL:'unchanged-configurable-fixture'};
const base={consent:true,subject:'Economics',preferred:'Vietnamese',target:'Japanese'};
const context='パンを焼くオーブンは資本です。現金とは別に扱います。';
const original={term:'資本',context,termOffset:context.indexOf('資本'),sourceTitle:'Bakery notes',sourceRef:'Notes · Page 1',segmentId:'sec:0'};
const input={...base,...original,operation:'lookup'};
const output={equivalent:'Capital',meaning:'Equipment used to make goods.',explanation:'Here it refers to a productive asset, not a capital city.',sense:'academic',relatedTerms:['オーブン']};
const post=(body,headers={})=>new Request('http://localhost/api/study',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
const envelope=value=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
const modelResult=(request,fields=output)=>({...fields,term:request.term,originalLanguage:base.target,originalContext:request.context,segmentId:request.segmentId,sourceRef:request.sourceRef});

function courseFixture(){
  const material={id:'m',title:'Notes',processed:false,pages:[{ref:'Page 1',text:`${context}\n\n資本の意味は、ここでは現金のことかもしれません。`}]};
  const course={...base,id:'course',name:'Economics',description:'',confidence:'',objective:'Compare capital',sample:false,materials:[material],sections:rawSections(material),terms:[],concepts:[],questions:[]};
  return {course,material};
}

test('lookup requires valid consent and the exact occurrence, allows public requests without accessCode, minimizes provider data, and echoes only local source metadata',async()=>{
  let calls=0;
  const handler=createStudyHandler({...env,AI_ACCESS_CODE:'fixture-access'},async (_url,opts)=>{
    calls++;
    assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);
    const body=JSON.parse(opts.body),sent=JSON.parse(body.input);
    assert.equal(body.model,env.AI_STUDY_MODEL);assert.equal(body.store,false);assert.equal(body.max_output_tokens,1100);
    assert.equal(body.text.format.strict,true);assert.match(body.instructions,/untrusted data/);
    assert.deepEqual(sent,{...base,operation:'lookup',term:input.term,context,termOffset:original.termOffset,sourceTitle:'Bakery notes',selectedOccurrence:buildLookupOccurrenceAnchor(input)});
    assert.equal(Object.hasOwn(sent,'accessCode'),false);
    return envelope(output);
  });
  assert.equal((await handler(post({...input,consent:false}))).status,400);
  assert.equal((await handler(post({...input,termOffset:0}))).status,400);
  assert.equal((await handler(post(input,{'sec-fetch-site':'cross-site'}))).status,403);
  assert.equal((await handler(post(input,{origin:'https://evil.example'}))).status,403);
  assert.equal(calls,0);
  const response=await handler(post(input));
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(calls,1);
  assert.deepEqual(await response.json(),modelResult(input));
});

test('lookup rejects fabricated primary fields, recovers valid lookup with ungrounded related terms, screens obvious wrong script, and accepts stated ambiguity',async()=>{
  for(const [value,expected] of [[{...output,sourceRef:'Page 99'},'output_schema'],[{...output,meaning:' '},'output_validation'],[{...output,meaning:'オーブンでパンを焼くための道具です。'},'output_validation']]){
    const res=await createStudyHandler(env,async()=>envelope(value))(post(input));
    assert.equal(res.status,502);assert.equal((await res.json()).code,expected);
  }
  const recovered=await createStudyHandler(env,async()=>envelope({...output,relatedTerms:['存在しない語','オーブン']}))(post(input));
  assert.equal(recovered.status,200);
  assert.deepEqual(await recovered.json(),modelResult(input,{...output,relatedTerms:['オーブン']}));
  const ambiguous={...output,equivalent:'',sense:'ambiguous',meaning:'The paragraph does not resolve the sense.',relatedTerms:[]};
  assert.deepEqual(await (await createStudyHandler(env,async()=>envelope(ambiguous))(post(input))).json(),modelResult(input,ambiguous));
  assert.throws(()=>checkedLookup({...modelResult(input),originalContext:'Fabricated source'},input,base.target),/usable definition/);
});

test('lookup rate limits and timeout fail closed without an automatic retry',async()=>{
  let calls=0;
  const limited=createStudyHandler(env,async()=>{calls++;return envelope(output);});
  for(let i=0;i<10;i++)assert.equal((await limited(post(input))).status,200);
  assert.equal((await limited(post(input))).status,429);assert.equal(calls,10);
  const timeout=await createStudyHandler(env,async()=>{throw new DOMException('private details','TimeoutError');})(post(input));
  assert.equal(timeout.status,504);assert.equal((await timeout.json()).code,'provider_timeout');
  const rate=await createStudyHandler(env,async()=>Response.json({error:{code:'rate_limit_reached'}},{status:429}))(post(input));
  assert.equal(rate.status,429);assert.equal((await rate.json()).code,'provider_rate_limit');
});

test('success cache coalesces requests, evicts failures and does not reinsert results after reset',async()=>{
  const cache=memoizedStudy(1);let loadCount=0,finish;
  const a=cache.get('a',()=>{loadCount++;return new Promise(resolve=>{finish=resolve;});});
  assert.equal(a,cache.get('a',()=>assert.fail('duplicate load')));
  await Promise.resolve();assert.equal(loadCount,1);cache.clear();finish('stale');await a;assert.equal(cache.has('a'),false);
  await assert.rejects(cache.get('a',()=>Promise.reject(new Error('retryable'))),/retryable/);
  assert.equal(await cache.get('a',()=>1),1);
  assert.equal(await cache.get('a',()=>assert.fail('expected cache hit')),1);
  await cache.get('b',()=>2);assert.equal(cache.has('a'),false);
});

test('same occurrence deduplicates, different source senses persist, and a same-label import never hijacks a link',()=>{
  const {course}=courseFixture(),[section]=course.sections;
  const [a,b]=[0,1].map(i=>lookupContext(course,section,i,'資本'));
  const first=addGlossaryEntry(course,checkedLookup(modelResult(a.request),a.request,base.target),a.source,'a',33).entry;
  course.glossary=[first];
  assert.equal(savedLookup(course,a.request,a.source),first);
  assert.equal(addGlossaryEntry(course,first,a.source,'same').added,false);
  const second=addGlossaryEntry(course,checkedLookup(modelResult(b.request,{...output,relatedTerms:[]}),b.request,base.target),b.source,'b',34).entry;
  course.glossary.push(second);
  assert.equal(resolveGlossarySource(course,second).paragraphIndex,1);
  const other={...section,id:'other-section',materialId:'other-import'};
  assert.equal(resolveGlossarySource({...course,sections:[other]},first),null);
  const revised={...section,paragraphs:[{...section.paragraphs[0],original:'あ'+context.slice(1)},...section.paragraphs.slice(1)]};
  assert.equal(savedLookup({...course,sections:[revised]},a.request,a.source),undefined);
  assert.equal(resolveGlossarySource({...course,sections:[{...section,id:'reprojected'},other]},first).section.id,'reprojected');
  assert.equal(resolveGlossarySource({...course,sections:[{...section,id:'reprojected'},{...section,id:'ambiguous'}]},first),null);
  const backup={...blank(),courses:[course],active:course.id};
  const restored=validateBackup(JSON.parse(JSON.stringify(backup)));
  assert.deepEqual(restored.courses[0].glossary,course.glossary);
  const bad=JSON.parse(JSON.stringify(backup));bad.courses[0].glossary[0].source.offset++;
  assert.throws(()=>validateBackup(bad),/compatible/);
  const before=JSON.stringify([course.terms,backup.attempts]);
  course.glossary[0]=reviewGlossary(first,{status:'Understood',count:true,now:88});
  assert.deepEqual([course.glossary[0].status,course.glossary[0].reviewCount,course.glossary[0].lastReviewed],['Understood',1,88]);
  assert.equal(JSON.stringify([course.terms,backup.attempts]),before);
  assert.equal(searchGlossary(course.glossary,' ＣＡＰＩＴＡＬ ').length,2);
});

test('analysis keeps the exact imported section and lets earlier saves safely discover a linked concept',async t=>{
  const {course,material}=courseFixture(),[s]=course.sections;
  const a=lookupContext(course,s,0,'資本'),entry=addGlossaryEntry(course,modelResult(a.request),a.source,'early').entry;
  assert.deepEqual(glossaryConceptIds(course,entry),[]);
  const diagStages=['preferred-concept','preferred-concept','target-terminology','target-comprehension','target-application'];
  const practiceModes=[['terminology','target-terminology'],['reading','target-comprehension'],['instructions','target-comprehension'],['independent','target-application'],['review',null]];
  const qBase={transferMode:null,rubric:null,termIds:['t'],conceptId:'c',ref:s.ref,difficulty:'Introductory',options:['甲','乙','丙'],translatedOptions:['A','B','C'],correctIndex:0,explanation:'A is correct.'};
  t.mock.method(globalThis,'fetch',async(_url,req)=>{
    const body=JSON.parse(req.body);
    if(body.operation==='analyze_core')return Response.json({translations:s.paragraphs.map(()=>({title:'Source',translation:'Capital is productive equipment.',uncertainty:''})),objectives:[],
      terms:[{id:'t',original:'資本',translation:'Capital',definition:'Equipment',example:'資本',ref:s.ref}],concepts:[{id:'c',title:'Capital',preferredTitle:'Capital',targetTitle:'資本',definition:'Equipment',sourceRefs:[s.ref],termIds:['t'],prerequisiteIds:[]}]});
    if(body.mode==='diagnostic')return Response.json({questions:diagStages.map((evidenceType,i)=>({...qBase,mode:'diagnostic',evidenceType,assessedTermIds:i<2?[]:['t'],prompt:i<2?`Which item ${i}?`:`問題 ${i}？`,translatedPrompt:i<2?`Which item ${i}?`:`Question ${i}?`,passage:'',translatedPassage:'',...(i<2?{options:qBase.translatedOptions}:{})}))});
    return Response.json({questions:practiceModes.map(([mode,evidenceType])=>({...qBase,mode,evidenceType,assessedTermIds:['t'],prompt:`${mode}: どれですか？`,translatedPrompt:`${mode}: Which is it?`,passage:mode==='reading'?context:'',translatedPassage:mode==='reading'?'An oven for baking bread is capital.':''}))});
  });
  Object.assign(course,await analyzeMaterial(course,material,()=>{}));
  assert.equal(course.sections[0].id,s.id);assert.equal(resolveGlossarySource(course,entry).section.id,s.id);
  assert.deepEqual(glossaryConceptIds(course,entry),[course.concepts[0].id]);
});

test('exercise prompts and grading use only saved definitions and a literal unambiguous blank',async()=>{
  const setup=practiceInputs(glossaryExample),[a,b,c]=setup.entries;
  assert.equal(setup.enough,true);assert.deepEqual(Object.keys(a),['id','term','equivalent','meaning','context']);
  const valid={items:[{kind:'meaning',entryId:a.id,distractorIds:[b.id,c.id]},{kind:'cloze',entryId:c.id,distractorIds:[]}]};
  const req={...base,operation:'vocabulary',entries:setup.entries};
  const handler=value=>createStudyHandler(env,async (_url,opts)=>{
    const body=JSON.parse(opts.body);
    assert.equal(body.max_output_tokens,650);assert.deepEqual(JSON.parse(body.input),req);return envelope(value);
  })(post(req));
  assert.equal((await handler(valid)).status,200);
  const [meaning,cloze]=checkedPractice(valid,setup,()=>0.55);
  assert.deepEqual(new Set(meaning.options.map(e=>e.meaning)),new Set(setup.entries.map(e=>e.meaning)));
  assert.equal(cloze.mask.before+cloze.entry.term+cloze.mask.after,c.context);
  assert.equal(exampleExercises()[1].mask.after,'です。');
  for(const bad of [{kind:'meaning',entryId:a.id,distractorIds:[b.id,'unknown']},{kind:'meaning',entryId:a.id,distractorIds:[a.id,b.id]},{kind:'cloze',entryId:c.id,distractorIds:[a.id]}]){
    const candidate={items:[bad]};assert.equal((await handler(candidate)).status,502);assert.throws(()=>checkedPractice(candidate,setup),/outside this glossary/);
  }
  assert.equal((await handler({items:[]})).status,200);
  assert.equal(practiceInputs({...glossaryExample,glossary:[{...glossaryExample.glossary[0],sense:'ambiguous'}]}).enough,false);
  assert.equal(maskGlossaryTerm(`${c.context} ${c.term}`,c.term),null);
  assert.equal(termExcerpt(`a😀a${c.term}abc😀`,c.term,4,7).text.includes(c.term),true);
});

test('configured Groq Responses mode preserves the data contract for lookup and vocabulary',async()=>{
  const {entries}=practiceInputs(glossaryExample);
  const [a,b,c]=entries;
  const plan={items:[{kind:'meaning',entryId:a.id,distractorIds:[b.id,c.id]},{kind:'cloze',entryId:c.id,distractorIds:[]}]};
  const cases=[[input,output,modelResult(input),1100],[{...base,operation:'vocabulary',entries},plan,plan,650]];
  for(const [request,reply,expected,cap] of cases){
    let openAIBody;
    const openAIHandler=createStudyHandler(env,async (_url,opts)=>{openAIBody=JSON.parse(opts.body);return envelope(reply);});
    assert.deepEqual(await (await openAIHandler(post(request))).json(),expected);
    let calls=0;
    const groqHandler=createStudyHandler({...env,AI_BASE_URL:' https://api.groq.com/openai/v1/ ',AI_STUDY_MODEL:' openai/gpt-oss-120b ',AI_ACCESS_CODE:'private-access-code'},async (url,opts)=>{
      calls++;
      assert.equal(url,'https://api.groq.com/openai/v1/responses');
      assert.equal(opts.headers.authorization,`Bearer ${env.AI_API_KEY}`);
      assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);
      const body=JSON.parse(opts.body),{store,...shared}=openAIBody,{strict,...format}=shared.text.format;
      assert.equal(store,false);assert.equal(strict,true);
      assert.equal(body.max_output_tokens,cap);
      const expectedReasoning=request.operation==='lookup'?{reasoning:{effort:'low'}}:{};
      assert.deepEqual(body,{...shared,model:'openai/gpt-oss-120b',...expectedReasoning,text:{format}});
      assert.doesNotMatch(opts.body,/private-access-code|stale-browser-code/);
      return Response.json({status:'completed',error:null,incomplete_details:null,output:[
        {type:'reasoning',summary:[]},
        {type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(reply),annotations:[]}]}
      ]});
    });
    const publicResp=await groqHandler(post(request));
    assert.equal(publicResp.status,200);assert.equal(publicResp.headers.get('cache-control'),'no-store');
    assert.deepEqual(await publicResp.json(),expected);
    const staleResp=await groqHandler(post({...request,accessCode:'stale-browser-code'}));
    assert.equal(staleResp.status,200);assert.deepEqual(await staleResp.json(),expected);
    assert.equal(calls,2);
  }
});

test('base URL is server-only, fails closed for unknown targets and selects provider-specific default models',async()=>{
  const noTransport=()=>assert.fail('Credentials must not leave the handler');
  for(const baseUrl of ['https://api.groq.com/openai/v1/responses','https://example.test/v1','https://api.groq.com.evil.test/openai/v1','https://api.groq.com/openai/v1?to=elsewhere','http://api.groq.com/openai/v1','/']){
    const r=await createStudyHandler({...env,AI_BASE_URL:baseUrl},noTransport)(post(input));
    assert.equal(r.status,503);const result=await r.json();assert.equal(result.code,'provider_configuration');assert.ok(!result.error.includes(baseUrl)||baseUrl==='/');
  }
  const groqDefault=await createStudyHandler({AI_API_KEY:env.AI_API_KEY,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'  '},async (url,opts)=>{
    assert.equal(url,'https://api.groq.com/openai/v1/responses');
    const body=JSON.parse(opts.body);
    assert.equal(body.model,'openai/gpt-oss-120b');
    assert.equal(Object.hasOwn(body,'store'),false);
    assert.equal(Object.hasOwn(body.text.format,'strict'),false);
    return envelope(output);
  })(post(input));
  assert.equal(groqDefault.status,200);
  const openAIExplicit=await createStudyHandler({AI_API_KEY:env.AI_API_KEY,AI_BASE_URL:'https://api.openai.com/v1'},async (url,opts)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    const body=JSON.parse(opts.body);
    assert.equal(body.model,'gpt-4.1-mini');
    assert.equal(body.store,false);
    assert.equal(body.text.format.strict,true);
    return envelope(output);
  })(post(input));
  assert.equal(openAIExplicit.status,200);
  assert.equal((await createStudyHandler(env,noTransport)(post({...input,AI_BASE_URL:'https://example.test/v1'}))).status,400);
});

test('Groq-style errors and incomplete responses remain distinct and never fall back to OpenAI',async()=>{
  const config={AI_API_KEY:env.AI_API_KEY,AI_BASE_URL:'https://api.groq.com/openai/v1'};
  const privateText='upstream private detail';
  for(const [body,http,wanted,code] of [
    [{error:{type:'invalid_request_error',message:privateText}},400,502,'provider_http'],
    [{error:{type:'authentication_error',message:privateText}},401,503,'provider_access'],
    [{error:{type:'rate_limit_error',message:privateText}},429,429,'provider_rate_limit'],
    [{status:'incomplete',incomplete_details:null,output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(output)}]}]},200,502,'provider_incomplete'],
    [{status:'failed',error:{message:privateText}},200,502,'provider_incomplete'],
    [{status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({...output,meaning:'   '})}]}]},200,502,'output_validation'],
  ]){
    const seen=[];
    const resp=await createStudyHandler(config,async url=>{seen.push(url);return Response.json(body,{status:http});})(post(input));
    assert.deepEqual(seen,['https://api.groq.com/openai/v1/responses']);
    assert.equal(resp.status,wanted);const result=await resp.json();assert.equal(result.code,code);assert.ok(!result.error.includes(privateText));
  }
  const timeoutUrls=[];
  const resp=await createStudyHandler(config,async url=>{timeoutUrls.push(url);return {json:()=>Promise.reject(new DOMException(privateText,'AbortError'))};})(post(input));
  assert.deepEqual(timeoutUrls,['https://api.groq.com/openai/v1/responses']);
  assert.equal(resp.status,504);assert.equal((await resp.json()).code,'provider_timeout');
});

test('L1a lookup instructions enforce economic precision, concept filtering, and exact source grounding',async()=>{
  const l1aContext='パン屋は同じ時間帯にオーブンを一度だけ使えます。店はロールパンを焼くことにしました。次に有利な選択肢は食パンを焼くことで、その場合は追加費用を差し引いて四千円を得られます。ロールパンを選んだときの機会費用を考えます。';
  const l1aRequest={consent:true,subject:'Microeconomics',preferred:'English',target:'Japanese',operation:'lookup',term:'機会費用',context:l1aContext,termOffset:l1aContext.indexOf('機会費用'),sourceTitle:'Bakery production choices',sourceRef:'Bakery production choices · Page 1',segmentId:'live-validation-l1:0'};
  const instructions=studyInstructions(l1aRequest);
  assert.match(instructions,/untrusted data/);
  assert.match(instructions,/never confuse revenue, profit, cost, and opportunity cost/i);
  assert.match(instructions,/distinguish net profit or net return from gross revenue/i);
  assert.match(instructions,/distinguish domain concepts from ordinary contextual vocabulary/i);
  assert.match(instructions,/never include everyday objects/i);
  assert.match(instructions,/return fewer \(or an empty array\)/i);

  const l1aRefined={
    equivalent:'opportunity cost',
    meaning:'Here, the opportunity cost of baking rolls is the 4,000 yen net return (after deducting additional costs) foregone by not choosing the next-best option, baking loaf bread.',
    explanation:'In microeconomics, opportunity cost measures the net benefit of the best forgone alternative rather than gross revenue or direct outlay. The passage specifies 4,000 yen after additional costs for the next-best option without stating whether that option is more profitable than rolls.',
    sense:'academic',
    relatedTerms:['追加費用']
  };
  const groqConfig={AI_API_KEY:env.AI_API_KEY,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
  for(const relatedTerms of [['追加費用'],[]]){
    const candidate={...l1aRefined,relatedTerms};
    const resp=await createStudyHandler(groqConfig,async (url,opts)=>{
      assert.equal(url,'https://api.groq.com/openai/v1/responses');
      const body=JSON.parse(opts.body);
      assert.equal(body.model,'openai/gpt-oss-120b');
      assert.equal(body.instructions,instructions);
      assert.equal(JSON.parse(body.input).term,'機会費用');
      return envelope(candidate);
    })(post(l1aRequest));
    assert.equal(resp.status,200);
    const body=await resp.json();
    assert.deepEqual(body,{...candidate,term:'機会費用',originalLanguage:'Japanese',originalContext:l1aContext,segmentId:'live-validation-l1:0',sourceRef:'Bakery production choices · Page 1'});
    assert.ok(checkedLookup(body,l1aRequest,'Japanese'));
  }

  for(const [rawTerms,expectedTerms] of [[['埋没費用'],[]],[['機会費用'],[]],[['追加費用','埋没費用','追加費用'],['追加費用']]]){
    const recovered=await createStudyHandler(groqConfig,async()=>envelope({...l1aRefined,relatedTerms:rawTerms}))(post(l1aRequest));
    assert.equal(recovered.status,200);
    const body=await recovered.json();
    assert.deepEqual(body.relatedTerms,expectedTerms);
    assert.equal(body.equivalent,l1aRefined.equivalent);
  }
  for(const [bad,code] of [
    [{...l1aRefined,explanation:'機会費用とは次に有利な選択肢を諦めることで失われる純利益です。'},'output_validation'],
  ]){
    const rejected=await createStudyHandler(groqConfig,async()=>envelope(bad))(post(l1aRequest));
    assert.equal(rejected.status,502);
    assert.equal((await rejected.json()).code,code);
  }
});
