import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { localStudyPlugin } from '../vite.config.js';

const key='gsk_SECRET_KEY_SENTINEL';
const source='SENSITIVE_SOURCE_TEXT_SENTINEL';
const requestId='req_01arz3ndektsv4rrffq69g5fav';
const prefix='[study:groq] ';
const env={AI_API_KEY:key,AI_BASE_URL:'https://api.groq.com/openai/v1',AI_STUDY_MODEL:'openai/gpt-oss-120b'};
const makeRequest=()=>Object.assign(Readable.from([Buffer.from(JSON.stringify({
  operation:'lookup',subject:'Economics',preferred:'English',target:'French',consent:true,
  term:'liquidité',context:`liquidité ${source}`,termOffset:0,sourceTitle:source,
  segmentId:'mock:0',sourceRef:'Mock excerpt',
}))]),{url:'/api/study',method:'POST',headers:{'content-type':'application/json'}});

async function run({flag='1',mode='development',preview=false,base=env.AI_BASE_URL,makeUpstream,warn}={}){
  const logs=[],requests=[];
  let middleware;
  const config={...env,AI_BASE_URL:base};
  if(flag!==null)config.AI_GROQ_DEV_DIAGNOSTICS=flag;
  const plugin=localStudyPlugin(config,mode,async (url,opts)=>{
    requests.push({url,method:opts.method,headers:opts.headers,redirect:opts.redirect,body:opts.body});
    return makeUpstream();
  });
  const server={middlewares:{use(fn){middleware=fn;}},config:{logger:{warn:warn??(message=>logs.push(message))}}};
  if(preview)plugin.configurePreviewServer(server);
  else plugin.configureServer(server);
  const result={};
  const res={writeHead(status,headers){Object.assign(result,{status,headers});return this;},end(body){result.body=body;}};
  await middleware(makeRequest(),res,()=>assert.fail('Study route fell through'));
  return {logs,result,requests};
}

const rate={
  'x-ratelimit-limit-requests':100,'x-ratelimit-remaining-requests':0,'x-ratelimit-reset-requests':'2s',
  'x-ratelimit-limit-tokens':8000,'x-ratelimit-remaining-tokens':12,'x-ratelimit-reset-tokens':'1m2.5s',
  'retry-after':2,
};
const errorResponse=(status,code,type)=>()=>Response.json({
  error:{code,type,message:`Do not log ${key} or ${source}`,failed_generation:source},
  requestId:source,prompt:source,
},{status,headers:{...rate,'x-request-id':requestId,'authorization':`Bearer ${key}`,'x-private-context':source}});

for(const [status,code,type,localStatus,localCode] of [
  [400,'json_validate_failed','invalid_request_error',502,'provider_http'],
  [401,'invalid_api_key','authentication_error',503,'provider_access'],
  [402,'insufficient_quota','insufficient_quota',502,'provider_http'],
  [413,'request_too_large','invalid_request_error',502,'provider_http'],
  [422,'context_length_exceeded','invalid_request_error',502,'provider_http'],
  [429,'rate_limit_exceeded','rate_limit_error',429,'provider_rate_limit'],
  [429,'insufficient_quota','insufficient_quota',503,'provider_quota'],
  [500,'internal_server_error','server_error',502,'provider_http'],
  [503,'service_unavailable','server_error',502,'provider_http'],
])test(`Vite Groq diagnostic for HTTP ${status} (${code}) preserves the request and client response`,async()=>{
  const makeUpstream=errorResponse(status,code,type);
  const enabled=await run({makeUpstream});
  const disabled=await run({flag:'0',makeUpstream});
  assert.deepEqual(enabled.requests,disabled.requests);
  assert.equal(enabled.requests.length,1);
  assert.deepEqual(enabled.result,disabled.result);
  assert.equal(enabled.result.status,localStatus);
  assert.equal(JSON.parse(enabled.result.body).code,localCode);
  assert.deepEqual(disabled.logs,[]);
  assert.equal(enabled.logs.length,1);
  const [line]=enabled.logs;
  assert.ok(line.startsWith(prefix));
  assert.deepEqual(JSON.parse(line.slice(prefix.length)),{upstreamStatus:status,errorCode:code,errorType:type,requestId,rateLimit:rate});
  for(const secret of [key,source,'authorization','failed_generation','prompt']){
    assert.ok(!line.includes(secret),'Diagnostic contains disallowed data');
    assert.ok(!enabled.result.body.includes(secret),'Client response contains disallowed data');
  }
  assert.equal(enabled.result.headers['cache-control'],'no-store');
  assert.equal(enabled.result.headers['content-type'],'application/json');
  assert.ok(Number(enabled.result.headers['x-study-pace-ms'])>0);
  assert.equal(enabled.result.headers['x-study-rate-state'],'rt=12;lt=8000;rst=62500;rr=0;lr=100;rsr=2000');
});

test('unsafe metadata in allowlisted slots is omitted; raw provider fields never escape',async()=>{
  const makeUpstream=()=>Response.json({error:{code:key,type:source,message:`${key} ${source}`}}, {status:400,headers:{
    'x-request-id':key,'x-groq-request-id':`req_${source}`,'retry-after':source,
    'x-ratelimit-limit-requests':'1, 2','x-ratelimit-remaining-requests':source,
    'x-ratelimit-limit-tokens':key,'x-ratelimit-remaining-tokens':'-1',
    'x-ratelimit-reset-requests':'3000ms extra','x-ratelimit-reset-tokens':key,
  }});
  const {logs}=await run({makeUpstream});
  assert.deepEqual(logs,[`${prefix}{"upstreamStatus":400}`]);
});

test('non-JSON failures can log safe headers and a canonical Retry-After date',async()=>{
  const retryAfter='Wed, 21 Oct 2015 07:28:00 GMT';
  const makeUpstream=()=>new Response(`${key} ${source}`,{status:502,headers:{
    'x-groq-request-id':requestId,'retry-after':retryAfter,
  }});
  const {logs,result}=await run({makeUpstream});
  assert.deepEqual(logs,[prefix+JSON.stringify({upstreamStatus:502,requestId,rateLimit:{'retry-after':retryAfter}})]);
  assert.equal(JSON.parse(result.body).code,'provider_http');
});

test('only explicit Vite development opt-in logs Groq HTTP errors',async()=>{
  const makeUpstream=errorResponse(400,'json_validate_failed','invalid_request_error');
  for(const settings of [{flag:null},{flag:'0'},{flag:'true'},{preview:true},{mode:'production'},{mode:'staging'},{base:'https://api.openai.com/v1'}]){
    const {logs,result}=await run({...settings,makeUpstream});
    assert.deepEqual(logs,[]);
    assert.equal(JSON.parse(result.body).code,'provider_http');
  }
  const success=await run({makeUpstream:()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
    equivalent:'liquidity',meaning:'Ability to pay.',explanation:'This is an interpretation.',sense:'academic',relatedTerms:[],
  })}]}]})});
  assert.equal(success.result.status,200);
  assert.deepEqual(success.logs,[]);
});

test('a diagnostic logger failure cannot change what the client gets',async()=>{
  const makeUpstream=errorResponse(401,'invalid_api_key','authentication_error');
  let attempts=0;
  const {result}=await run({makeUpstream,warn(){attempts++;throw new Error('logger unavailable');}});
  const disabled=await run({flag:'',makeUpstream});
  assert.equal(attempts,1);
  assert.deepEqual(result,disabled.result);
});

test('Regression K: Vite dev diagnostics safely log provider_output_limit and token_limit_exceeded without leaking secrets or logging in preview/production',async()=>{
  const runAnalyze=async({groqFlag=null,studyFlag=null,mode='development',preview=false,base=env.AI_BASE_URL,makeUpstream}={})=>{
    const logs=[];
    let middleware;
    const config={...env,AI_BASE_URL:base};
    if(groqFlag!==null)config.AI_GROQ_DEV_DIAGNOSTICS=groqFlag;
    if(studyFlag!==null)config.AI_STUDY_DEV_DIAGNOSTICS=studyFlag;
    const plugin=localStudyPlugin(config,mode,async()=>makeUpstream());
    const server={middlewares:{use(fn){middleware=fn;}},config:{logger:{warn:m=>logs.push(m)}}};
    if(preview)plugin.configurePreviewServer(server);
    else plugin.configureServer(server);
    const req=Object.assign(Readable.from([Buffer.from(JSON.stringify({
      operation:'analyze_core',subject:'Economics',preferred:'English',target:'Chinese',consent:true,
      source:[{ref:'Page 1',original:`宏观经济政策 ${source}`}],
    }))]),{url:'/api/study',method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${key}`}});
    const result={};
    const res={writeHead(status,headers){Object.assign(result,{status,headers});return this;},end(body){result.body=body;}};
    await middleware(req,res,()=>assert.fail('Study route fell through'));
    return {logs,result};
  };

  const outputLimitUpstream=()=>Response.json({
    status:'incomplete',
    incomplete_details:{reason:'max_output_tokens'},
    usage:{input_tokens:800,output_tokens:2600,output_tokens_details:{reasoning_tokens:1800},total_tokens:3400,prompt_text:source},
    output:[{type:'message',content:[{type:'output_text',text:`{"partial":"${source}"`}]}],
  },{status:200,headers:{'x-groq-request-id':requestId}});

  const groqOnly=await runAnalyze({groqFlag:'1',makeUpstream:outputLimitUpstream});
  const disabled=await runAnalyze({makeUpstream:outputLimitUpstream});
  assert.deepEqual(groqOnly.result,disabled.result);
  assert.equal(groqOnly.result.status,422);
  assert.equal(JSON.parse(groqOnly.result.body).code,'provider_output_limit');
  assert.deepEqual(disabled.logs,[]);
  assert.equal(groqOnly.logs.length,1);
  assert.ok(groqOnly.logs[0].startsWith('[study:diagnostic] '));
  const parsedOut=JSON.parse(groqOnly.logs[0].slice('[study:diagnostic] '.length));
  assert.equal(parsedOut.failureStage,'provider_output_limit');
  assert.equal(parsedOut.incompleteReason,'max_output_tokens');
  assert.equal(parsedOut.providerRequestId,requestId);
  assert.equal(parsedOut.usage.outputTokens,2600);
  for(const secret of [key,source,'Bearer','authorization']){
    assert.ok(!groqOnly.logs[0].includes(secret));
    assert.ok(!groqOnly.result.body.includes(secret));
  }

  const tokenLimitUpstream=()=>Response.json({
    error:{code:'rate_limit_exceeded',type:'tokens',message:`Too big ${key} ${source}`},
  },{status:413,headers:{'x-groq-request-id':requestId,'x-ratelimit-limit-tokens':'2000','x-ratelimit-remaining-tokens':'2000'}});

  const studyDev=await runAnalyze({studyFlag:'1',base:'https://api.openai.com/v1',makeUpstream:tokenLimitUpstream});
  assert.equal(studyDev.result.status,422);
  assert.equal(JSON.parse(studyDev.result.body).code,'token_limit_exceeded');
  assert.equal(studyDev.logs.length,1);
  assert.ok(studyDev.logs[0].startsWith('[study:diagnostic] '));
  const parsedTok=JSON.parse(studyDev.logs[0].slice('[study:diagnostic] '.length));
  assert.equal(parsedTok.failureStage,'token_limit_exceeded');
  assert.equal(parsedTok.tokenBudget.limitTokens,2000);
  for(const secret of [key,source,'Bearer','authorization']){
    assert.ok(!studyDev.logs[0].includes(secret));
  }

  for(const settings of [{groqFlag:'1',preview:true},{studyFlag:'1',preview:true},{groqFlag:'1',mode:'production'},{studyFlag:'1',mode:'production'}]){
    const prod=await runAnalyze({...settings,makeUpstream:outputLimitUpstream});
    assert.deepEqual(prod.logs,[]);
  }
});
