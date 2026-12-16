import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { localStudyPlugin } from '../vite.config.js';
import { checkedLookup } from '../src/glossary.js';
import { clearlyNonEnglishProse } from '../server/english-prose.js';

const key='gsk_LOOKUP_KEY_SENTINEL', source='LOOKUP_SOURCE_SENTINEL', answer='LOOKUP_ANSWER_SENTINEL';
const term='liquidité', context=`La liquidité dépend du fonds de roulement, des créances, du compte bancaire et de la trésorerie. ${source}`;
const scope={operation:'lookup',subject:'Corporate finance',preferred:'English',target:'French',consent:true,
  term,context,termOffset:context.indexOf(term),segmentId:'fixture:0',sourceTitle:source,sourceRef:'Notes'};
const valid={equivalent:'liquidity',meaning:'Ability to meet short-term obligations.',
  explanation:'The passage uses fonds de roulement and trésorerie to distinguish working capital from cash.',sense:'academic',relatedTerms:['fonds de roulement','trésorerie']};

async function run({flag='1',httpFlag='0',mode='development',preview=false,request=scope,output=valid,rawOutput,warn,upstreamHttp=200}={}){
  const logs=[],response={};
  let route,calls=0;
  const env={AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b',AI_API_KEY:key,AI_GROQ_DEV_DIAGNOSTICS:httpFlag};
  if(flag!==null)env.AI_LOOKUP_DEV_DIAGNOSTICS=flag;
  const plugin=localStudyPlugin(env,mode,async()=>{
    calls++;
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:rawOutput??JSON.stringify(output)}]}]},{status:upstreamHttp});
  });
  const server={middlewares:{use(fn){route=fn;}},config:{logger:{warn:warn??(line=>logs.push(line))}}};
  if(preview)plugin.configurePreviewServer(server);else plugin.configureServer(server);
  const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(request))]),{url:'/api/study',method:'POST',headers:{'content-type':'application/json'}});
  await route(req,{writeHead(status,headers){Object.assign(response,{status,headers});return this;},end(body){response.body=body;}},()=>assert.fail('Lookup fell through'));
  return {calls,logs,response};
}

function assertLog(logs,ruleId,field,category){
  assert.deepEqual(logs,[`[study:lookup] ${JSON.stringify({ruleId,field,category})}`]);
  for(const value of [key,source,answer,term])assert.ok(!logs[0].includes(value),'Diagnostic exposed request or output data');
}

const failures=[
  ['lookup_text_too_long','equivalent','text',{equivalent:'x'.repeat(181)}],
  ['lookup_text_too_long','meaning','text',{meaning:'x'.repeat(651)}],
  ['lookup_text_too_long','explanation','text',{explanation:'x'.repeat(1001)}],
  ['lookup_text_required','equivalent','text',{equivalent:''}],
  ['lookup_text_required','equivalent','text',{equivalent:' ',sense:'ambiguous'}],
  ['lookup_text_required','meaning','text',{meaning:' '}],
  ['lookup_text_required','explanation','text',{explanation:''}],
  ['lookup_latin_minimum','equivalent','language',{equivalent:'Q'}],
  ['lookup_wrong_script','explanation','language',{explanation:'細胞には遺伝情報があります。'},{...scope,target:'Japanese'}],
  ['lookup_non_english_prose','explanation','language',{explanation:'La liquidité est la capacité de payer les dettes à court terme.'}],
];
for(const [ruleId,field,category,patch,request=scope] of failures){
  test(`mock lookup isolates ${ruleId} on ${field} without changing the client error`,async()=>{
    const output={...valid,meaning:`The note explains an obligation. ${answer}`, ...patch};
    const {logs,response,calls}=await run({output,request});
    assert.equal(calls,1);
    assertLog(logs,ruleId,field,category);
    assert.equal(response.status,502);
    assert.deepEqual(JSON.parse(response.body),{
      error:'The AI returned incomplete, out-of-scope, or ungrounded study material. Try again with a shorter excerpt.',code:'output_validation',
    });
  });
}

test('valid primary lookup strips ungrounded, duplicate, or excess optional relatedTerms without failing',async()=>{
  const cases=[
    {relatedTerms:['fonds de roulement','trésorerie','créances','compte bancaire','dépend'],expected:['fonds de roulement','trésorerie','créances','compte bancaire']},
    {relatedTerms:['fonds de roulement','FONDS DE ROULEMENT'],expected:['fonds de roulement']},
    {relatedTerms:['x'.repeat(121),'trésorerie'],expected:['trésorerie']},
    {relatedTerms:[' ',' trésorerie',term,`passif courant ${answer} ${key}`,'tresorerie'],expected:[]},
    {relatedTerms:[`passif courant ${answer} ${key}`,'fonds de roulement'],expected:['fonds de roulement']},
  ];
  for(const {relatedTerms,expected} of cases){
    const output={...valid,relatedTerms};
    const {logs,response,calls}=await run({output});
    assert.equal(calls,1);
    assert.equal(response.status,200);
    assert.deepEqual(logs,[]);
    const parsed=checkedLookup(JSON.parse(response.body),scope,scope.target);
    assert.deepEqual(parsed.relatedTerms,expected);
    assert.equal(parsed.equivalent,valid.equivalent);
    assert.equal(parsed.meaning,valid.meaning);
  }
});

test('lookup request reasons cover bad segment, context, term and exact UTF-16 offset before transport',async()=>{
  for(const [patch,rule,field,category] of [
    [{term:''},'lookup_request_schema','term','request_schema'],
    [{term:'trésorerie'},'lookup_request_term_offset','termOffset','grounding'],
    [{termOffset:0},'lookup_request_term_offset','termOffset','grounding'],
    [{termOffset:-1},'lookup_request_schema','termOffset','request_schema'],
    [{context:''},'lookup_request_schema','context','request_schema'],
    [{segmentId:''},'lookup_request_schema','segmentId','request_schema'],
    [{sourceRef:''},'lookup_request_schema','sourceRef','request_schema'],
    [{consent:false},'lookup_request_schema','consent','request_schema'],
    [{[source]:key},'lookup_request_schema','request','request_schema'],
  ]){
    const {calls,logs,response}=await run({request:{...scope,...patch}});
    assert.equal(calls,0);
    assertLog(logs,rule,field,category);
    assert.equal(response.status,400);
    assert.deepEqual(JSON.parse(response.body),{error:'Check the material, course languages, and consent before using AI.'});
  }
});

test('lookup JSON and schema reasons are distinct, and unknown output keys cannot be logged',async()=>{
  for(const [params,rule,field,category,publicCode] of [
    [{rawOutput:`not JSON: ${answer}`},'lookup_output_json','response','output_json','output_json'],
    [{output:{...valid,sense:answer}},'lookup_output_schema','sense','output_schema','output_schema'],
    [{output:{...valid,relatedTerms:[{}]}},'lookup_output_schema','relatedTerms','output_schema','output_schema'],
    [{output:{...valid,[source]:key}},'lookup_output_schema','response','output_schema','output_schema'],
    [{output:{...valid,originalContext:source}},'lookup_output_schema','response','output_schema','output_schema'],
  ]){
    const {logs,response}=await run(params);
    assertLog(logs,rule,field,category);
    assert.equal(response.status,502);
    assert.equal(JSON.parse(response.body).code,publicCode);
  }
});

test('lookup diagnostics are opt-in, development only, independent of HTTP errors, and fail silently',async()=>{
  const output={...valid,meaning:' '};
  const enabled=await run({output});
  for(const params of [{flag:null},{flag:'0'},{flag:'true'},{mode:'production'},{preview:true},{flag:'0',httpFlag:'1'}]){
    const {logs,response}=await run({...params,output});
    assert.deepEqual(logs,[]);
    assert.deepEqual(response,enabled.response);
  }
  const failedLogger=await run({output,warn(){throw new Error('logger unavailable');}});
  assert.deepEqual(failedLogger.response,enabled.response);
  const providerFailure=await run({upstreamHttp:400});
  assert.deepEqual(providerFailure.logs,[]);
  assert.equal(JSON.parse(providerFailure.response.body).code,'provider_http');
});

test('valid short English, French finance vocabulary and quoted French expressions pass',async()=>{
  for(const patch of [
    {explanation:'Cash available for payroll.'},
    {explanation:'Cash coverage determines short-term payment capacity.'},
    {explanation:'The term « liquidité à court terme, sans recours aux ventes » refers to meeting obligations without selling assets.'},
    {explanation:'Cash and trésorerie are discussed together with fonds de roulement and créances.'},
    {explanation:'Short-term cash supports payroll. A prêt-relais covers the timing gap.'},
    {equivalent:'',sense:'ambiguous'},
  ]){
    const {logs,response}=await run({output:{...valid,...patch}});
    assert.equal(response.status,200,patch.explanation);
    assert.deepEqual(logs,[]);
    assert.equal(checkedLookup(JSON.parse(response.body),scope,scope.target).originalContext,context);
  }
});

test('English framing can introduce a quoted expression without counting its foreign grammar against it',async()=>{
  for(const [target,explanation] of [
    ['French','Cash coverage reflects « liquidité à court terme sans recours aux ventes ».'],
    ['French','Cash coverage reflects “liquidité à court terme sans recours aux ventes”.'],
    ['French','Cash coverage reflects "liquidité à court terme sans recours aux ventes".'],
    ['French',"Bank funding capacity reflects 'liquidité à court terme sans recours aux ventes d’actifs'."],
    ['French',"Cash coverage reflects 'liquidité à court terme sans recours aux ventes d'actifs'."],
    ['French','« Liquidité à court terme sans recours aux ventes » means the ability to pay without selling assets.'],
    ['Japanese','This paragraph defines 「限界費用」 as the cost of an additional unit.'],
    ['Simplified Chinese','This paragraph defines 『边际成本』 as the cost of an additional unit.'],
    ['Korean','This paragraph defines “한계 비용” as the cost of an additional unit.'],
    ['French','Market liquidity reflects bid–ask spreads, depth, and execution costs.'],
    ['French','Free energy can decrease while entropy increases in an isolated system.'],
    ['French','Ability to meet current obligations.'],
  ]){
    assert.equal(clearlyNonEnglishProse(explanation),false,explanation);
    const {logs,response}=await run({request:{...scope,target},output:{...valid,explanation}});
    assert.equal(response.status,200,explanation);
    assert.deepEqual(logs,[]);
  }
});

test('quotes alone, a token label, or English words inside a foreign frame do not bypass rejection',async()=>{
  for(const explanation of [
    '« La liquidité est la capacité de payer les dettes à court terme. »',
    '“La liquidité est la capacité de payer les dettes à court terme.”',
    '"La liquidité est la capacité de payer les dettes à court terme."',
    'English: « La liquidité est la capacité de payer les dettes à court terme. »',
    'Cette mesure décrit la capacité de payer les dettes à court terme avec « cash and equivalents ».',
    '„Der Wert der besten nicht gewählten Alternative.“',
    '« Es el valor de la mejor alternativa que no se elige. »',
    '“Giá trị của phương án tốt nhất bị bỏ qua.”',
  ]){
    assert.equal(clearlyNonEnglishProse(explanation),true,explanation);
    const {logs,response}=await run({output:{...valid,explanation}});
    assertLog(logs,'lookup_non_english_prose','explanation','language');
    assert.equal(response.status,502);
  }
});

test('the prose heuristic abstains on short English and uncertain foreign fragments',()=>{
  for(const text of ['Cash available now.','Net working capital','« À court terme »','Der Wert.','API'])
    assert.equal(clearlyNonEnglishProse(text),false,text);
});

test('browser shape and echo rejections retain only a safe cause and the existing error message',()=>{
  const result={...valid,term,originalContext:context,originalLanguage:'French',segmentId:scope.segmentId,sourceRef:scope.sourceRef};
  for(const [data,ruleId,field,category='client_shape'] of [
    [null,'lookup_client_missing_response','response'],
    [{...result,term:null},'lookup_client_field_type','term'],
    [{...result,originalLanguage:source.repeat(10)},'lookup_client_field_too_long','originalLanguage'],
    [{...result,explanation:' '},'lookup_client_field_required','explanation'],
    [{...result,term:answer},'lookup_client_term_not_in_context','term','client_grounding'],
    [{...result,sense:answer},'lookup_client_invalid_sense','sense'],
    [{...result,relatedTerms:answer},'lookup_client_field_type','relatedTerms'],
    [{...result,relatedTerms:Array(5).fill('trésorerie')},'lookup_client_related_count','relatedTerms'],
    [{...result,relatedTerms:[answer]},'lookup_client_related_not_in_context','relatedTerms','client_grounding'],
    ...Object.entries({term:'trésorerie',originalLanguage:'English',originalContext:context+' modifié',segmentId:source,sourceRef:source})
      .map(([field,value])=>[{...result,[field]:value},'lookup_client_echo_mismatch',field,'client_grounding']),
  ]){
    assert.throws(()=>checkedLookup(data,scope,'French'),err=>{
      assert.equal(err.message,'The study server did not return a usable definition for this excerpt.');
      assert.deepEqual(err.cause,{ruleId,field,category});
      return true;
    });
  }
});
