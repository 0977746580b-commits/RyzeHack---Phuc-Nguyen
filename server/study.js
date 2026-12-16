import { reqSchema, studyFormat, studyInstructions, validateStudyOutput } from './study-contract.js';
import { lookupProviderInput, withLookupSource } from './glossary-contract.js';
import { safeProviderErrorCode, safeValidationCode } from './study-diagnostics.js';
import {
  assessPace,
  assessTokenBudget,
  clampSafetyMargin,
  encodeRateStateHeader,
  estimateStudyRequestTokenBreakdown,
  estimateStudyRequestTokens,
  paceDelayMs,
  parseDurationMs,
} from '../shared/study-pacing.js';

export { estimateStudyRequestTokens, paceDelayMs, parseDurationMs };

const outputCaps={analyze:16000,analyze_core:6000,analyze_practice:8000,questions:8000,feedback:1800,lookup:1100,vocabulary:650};
// Groq free tier enforces an 8,000 TPM ceiling on gpt-oss-120b; keep output caps and reasoning effort within it.
const groqOutputCaps={analyze:4200,analyze_core:2600,analyze_practice:3000,questions:3000,feedback:1200,lookup:1100,vocabulary:650};
const gptOssModelPattern=/^openai\/gpt-oss-/i;
const groqReasoningOps=new Set(['analyze','analyze_core','analyze_practice','questions','lookup']);
const openAIBase='https://api.openai.com/v1';
const groqBase='https://api.groq.com/openai/v1';
const defaultOpenAIModel='gpt-4.1-mini';
const defaultGroqModel='openai/gpt-oss-120b';

function studyProvider(env){
  // Accept only the two known HTTPS endpoints. Never forward a bearer key to an arbitrary host, and never fall back between providers.
  const base=(env.AI_BASE_URL?.trim()||openAIBase).replace(/\/$/u,'');
  if(base!==openAIBase&&base!==groqBase)return {error:'AI_BASE_URL is unsupported. Configure a supported Responses API base URL on the server.'};
  const groq=base===groqBase,model=env.AI_STUDY_MODEL?.trim()||(groq?defaultGroqModel:defaultOpenAIModel);
  return {url:`${base}/responses`,groq,model};
}
const stopped=cause=>cause?.name==='TimeoutError'||cause?.name==='AbortError';
const isPayloadOrContextLimitError=providerError=>providerError?.code==='context_length_exceeded'||providerError?.code==='request_too_large';
const modelOrAccessErrorCodes=new Set(['invalid_api_key','invalid_model','model_not_found','model_decommissioned','model_permission_denied']);
const modelOrAccessErrorTypes=new Set(['authentication_error','permission_error']);
function providerHttpErrorMessage(status,providerError){
  const code=providerError?.code,type=providerError?.type;
  if(code==='json_validate_failed')return 'The AI provider returned invalidly structured output for this request. Try again.';
  if(isPayloadOrContextLimitError(providerError)||status===413)return 'This request exceeds the AI provider size limit. Try again with a shorter excerpt.';
  if(code==='insufficient_quota'||type==='insufficient_quota')return 'Live AI API quota is unavailable. Check API billing or try a sample course.';
  if(modelOrAccessErrorCodes.has(code)||modelOrAccessErrorTypes.has(type))return 'Live AI credentials or model access are unavailable. Check the server configuration or try a sample course.';
  if(status>=500||code==='server_error'||code==='internal_server_error'||code==='service_unavailable'||type==='server_error'||type==='internal_server_error')return 'The AI provider encountered a temporary error. Try again in a moment.';
  return 'The AI provider could not complete this request. Try again.';
}
const isRateLimitError=(status,providerError)=>!isPayloadOrContextLimitError(providerError)&&(
  status===429&&providerError?.code!=='insufficient_quota'
  ||status===413&&(
    providerError?.code==='rate_limit_exceeded'
    ||providerError?.code==='rate_limit_reached'
    ||providerError?.type==='rate_limit_error'
    ||providerError?.type==='tokens'
    ||providerError?.type==='requests'
  )
);

function estimateRequestTokenPlan(input,providerInput,instructions,format,maxOutputTokens,groq,safetyMargin){
  const current=estimateStudyRequestTokenBreakdown({instructions,inputPayload:providerInput,formatSchema:format,maxOutputTokens,safetyMargin});
  if(input.operation==='analyze_core'){
    const diagSample={...input,operation:'questions',mode:'diagnostic',concepts:[{id:'c1',title:'Concept'}],terms:[],avoid:[]};
    const {strict:_s,...diagFmt}=studyFormat(diagSample);
    const next=estimateStudyRequestTokenBreakdown({
      instructions:studyInstructions(diagSample),
      inputPayload:diagSample,
      formatSchema:groq?diagFmt:studyFormat(diagSample),
      maxOutputTokens:groq?groqOutputCaps.questions:outputCaps.questions,
      safetyMargin,
    });
    return {current,next,requiredTokens:Math.max(current.totalTokens,next.totalTokens)};
  }
  if(input.operation==='questions'&&input.mode==='diagnostic'){
    const practiceSample={...input,operation:'analyze_practice',concepts:input.concepts,terms:input.terms,avoid:[]};
    const {strict:_s,...practiceFmt}=studyFormat(practiceSample);
    const next=estimateStudyRequestTokenBreakdown({
      instructions:studyInstructions(practiceSample),
      inputPayload:practiceSample,
      formatSchema:groq?practiceFmt:studyFormat(practiceSample),
      maxOutputTokens:groq?groqOutputCaps.analyze_practice:outputCaps.analyze_practice,
      safetyMargin,
    });
    return {current,next,requiredTokens:Math.max(current.totalTokens,next.totalTokens)};
  }
  return {current,next:current,requiredTokens:current.totalTokens};
}

function error(status,message,code,extraHeaders={}) { return new Response(JSON.stringify({error:message,...(code?{code}:{})}),{status,headers:{'content-type':'application/json','cache-control':'no-store',...extraHeaders}}); }
function sameOrigin(request){
  const origin=request.headers.get('origin');
  if(!origin)return true;
  let originUrl;
  try{originUrl=new URL(origin);}catch{return false;}
  const host=request.headers.get('x-forwarded-host')||request.headers.get('host');
  return host?originUrl.host===host:originUrl.origin===new URL(request.url).origin;
}
const lookupRequestFields=new Set(['operation','consent','accessCode','subject','preferred','target','term','context','termOffset','segmentId','sourceTitle','sourceRef']);
const lookupOutputFields=new Set(['equivalent','meaning','explanation','sense','relatedTerms']);
const safeField=(fields,field,fallback)=>fields.has(field)?field:fallback;
export function createStudyHandler(env=process.env, send=globalThis.fetch, {onGroqHttpError,onLookupRejection,onStudyFailure}={}) {
  const reportLookupRejection=diagnostic=>{
    try {onLookupRejection(diagnostic);}
    catch { /* Diagnostics must not affect the client response. */ }
  };
  const reportStudyFailure=diagnostic=>{
    if(!onStudyFailure)return;
    try {onStudyFailure(diagnostic);}
    catch { /* Diagnostics must not affect the client response. */ }
  };
  // Best-effort per-instance limit. A public deployment should also configure platform rate limits and provider spend caps.
  const windows = new Map();
  const observedTokenLimits = new Map();
  return async request => {
    if (request.method!=='POST') return error(405,'Use POST for study requests.');
    if (request.headers.get('sec-fetch-site')==='cross-site' || !sameOrigin(request)) return error(403,'Open AcadeLingo directly before using AI.');
    if (!request.headers.get('content-type')?.startsWith('application/json')) return error(415,'Send JSON study data.');
    if (Number(request.headers.get('content-length'))>65536) return error(413,'This request is too large.');
    let raw;
    try { raw = await request.text(); if(Buffer.byteLength(raw)>65536) return error(413,'This request is too large.'); raw=JSON.parse(raw); }
    catch { return error(400,'Send valid JSON study data.'); }
    const parsed=reqSchema.safeParse(raw);
    if (!parsed.success){
      if(onLookupRejection&&raw?.operation==='lookup'){
        const issue=parsed.error.issues[0];
        // The only custom refinement on a lookup request is exact term-at-offset matching.
        const offsetMismatch=issue?.code==='custom'&&issue.path.length===0;
        reportLookupRejection(offsetMismatch
          ?{ruleId:'lookup_request_term_offset',field:'termOffset',category:'grounding'}
          :{ruleId:'lookup_request_schema',field:safeField(lookupRequestFields,issue?.path[0],'request'),category:'request_schema'});
      }
      return error(400,'Check the material, course languages, and consent before using AI.');
    }
    // Ignore any optional stale accessCode from cached bundles; public requests authorize via consent, origin, and rate limits.
    const {accessCode:_ignoredAccessCode,...input}=parsed.data;
    const apiKey=env.AI_API_KEY?.trim();
    if(!apiKey) return error(503,'Live AI needs a developer API key on the server. A free chat account does not include API access. You can still try a sample course.');
    const providerConfig=studyProvider(env);
    if(providerConfig.error)return error(503,providerConfig.error,'provider_configuration');
    const now=Date.now(), forwarded=request.headers.get('x-vercel-forwarded-for')||request.headers.get('x-forwarded-for')||request.headers.get('x-real-ip')||'local';
    const ip=forwarded.split(',')[0].trim()||'local';
    for(const [key,window] of windows) if(window.until<=now) windows.delete(key);
    const window=windows.get(ip)||{n:0,until:now+60000};
    if(window.n>=10 || windows.size>=500 && !windows.has(ip)) return error(429,'Too many study requests. Wait a minute, then try again.');
    windows.set(ip,window); window.n++;
    try {
      const providerInput=input.operation==='lookup'?lookupProviderInput(input):input;
      const format=studyFormat(input);
      const {strict:_strict,...groqFormat}=format;
      const maxOutputTokens=providerConfig.groq?groqOutputCaps[input.operation]:outputCaps[input.operation];
      const safetyMargin=clampSafetyMargin(env.AI_PACE_SAFETY_MARGIN);
      const instructions=studyInstructions(input);
      const activeFormat=providerConfig.groq?groqFormat:format;
      const tokenPlan=estimateRequestTokenPlan(input,providerInput,instructions,activeFormat,maxOutputTokens,providerConfig.groq,safetyMargin);
      const requiredTokens=tokenPlan.requiredTokens;
      const limitKey=`${providerConfig.url}|${providerConfig.model}`;
      const observedLimit=providerConfig.groq?observedTokenLimits.get(limitKey)??null:null;
      if(observedLimit!==null){
        const preBudget=assessTokenBudget({requiredTokens:tokenPlan.current.totalTokens,limitTokens:observedLimit});
        if(preBudget.impossible){
          reportStudyFailure({
            operation:input.operation,
            failureStage:'token_limit_exceeded',
            provider:'groq',
            model:providerConfig.model,
            tokenBudget:{
              requiredTokens:tokenPlan.current.totalTokens,
              inputTokens:tokenPlan.current.inputTokens,
              outputTokens:tokenPlan.current.outputTokens,
              limitTokens:observedLimit,
            },
          });
          return error(
            422,
            'This excerpt requires too many tokens for a single AI request under the provider token limit. Split it into smaller sections and try again.',
            'token_limit_exceeded',
            {'x-study-pace-status':'exceeds_limit'},
          );
        }
      }
      const reasoning=providerConfig.groq&&gptOssModelPattern.test(providerConfig.model)&&groqReasoningOps.has(input.operation)?{reasoning:{effort:'low'}}:{};
      // Groq's beta guide omits strict and lists store as unsupported. Keep the same schema and local validation.
      const response=await send(providerConfig.url,{
        method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${apiKey}`},
        signal:AbortSignal.timeout(['lookup','vocabulary'].includes(input.operation)?30000:95000),redirect:'error',
        body:JSON.stringify({model:providerConfig.model,...(providerConfig.groq?{}:{store:false}),...reasoning,
          max_output_tokens:maxOutputTokens,
          text:{format:activeFormat},instructions,input:JSON.stringify(providerInput)})
      });
      let provider;
      try {
        provider=await response.json().catch(cause=>{if(stopped(cause))throw cause;return null;});
      } finally {
        if(onGroqHttpError&&providerConfig.groq&&!response.ok){
          // Only the local dev adapter opts in. Never hand it the request, raw body or message.
          try {onGroqHttpError(response.status,response.headers,provider?.error?.code,provider?.error?.type);}
          catch { /* Diagnostics must not affect the client response. */ }
        }
      }
      const quota=response.status===429 && provider?.error?.code==='insufficient_quota';
      const payloadOrContextLimit=!response.ok && isPayloadOrContextLimitError(provider?.error);
      const rateLimited=!quota && isRateLimitError(response.status,provider?.error);
      let currentPace={delayMs:0,impossible:false,budget:{limitTokens:null,remainingTokens:null}};
      let nextPace={delayMs:0,impossible:false,budget:{limitTokens:null,remainingTokens:null}};
      let rateState='';
      if(providerConfig.groq){
        currentPace=assessPace(response.headers,{requiredTokens:tokenPlan.current.totalTokens,safetyMargin:1,isRateLimitStatus:rateLimited});
        nextPace=assessPace(response.headers,{requiredTokens,safetyMargin:1,isRateLimitStatus:rateLimited});
        if(Number.isInteger(currentPace.budget.limitTokens)&&currentPace.budget.limitTokens>0){
          if(observedTokenLimits.size>=32&&!observedTokenLimits.has(limitKey)){
            observedTokenLimits.delete(observedTokenLimits.keys().next().value);
          }
          observedTokenLimits.set(limitKey,currentPace.budget.limitTokens);
        }
        rateState=encodeRateStateHeader(response.headers);
      }else if(!response.ok&&(rateLimited||response.status===413&&!payloadOrContextLimit)&&response.headers.has('x-ratelimit-limit-tokens')){
        currentPace=assessPace(response.headers,{requiredTokens:tokenPlan.current.totalTokens,safetyMargin:1,isRateLimitStatus:rateLimited});
      }
      const impossibleDemand=!response.ok&&!payloadOrContextLimit&&(rateLimited||response.status===413&&provider?.error?.type!=='invalid_request_error')&&currentPace.impossible;
      const paceHeaders=providerConfig.groq?{
        ...(impossibleDemand||nextPace.impossible?{'x-study-pace-status':'exceeds_limit'}:{}),
        ...(!impossibleDemand&&nextPace.delayMs>0?{'x-study-pace-ms':String(nextPace.delayMs)}:{}),
        ...(rateState?{'x-study-rate-state':rateState}:{}),
      }:(impossibleDemand?{'x-study-pace-status':'exceeds_limit'}:{});
      if(impossibleDemand){
        reportStudyFailure({
          operation:input.operation,
          failureStage:'token_limit_exceeded',
          provider:providerConfig.groq?'groq':'openai',
          model:providerConfig.model,
          providerHttpStatus:response.status,
          headers:response.headers,
          errorCode:provider?.error?.code,
          errorType:provider?.error?.type,
          tokenBudget:{
            requiredTokens:tokenPlan.current.totalTokens,
            inputTokens:tokenPlan.current.inputTokens,
            outputTokens:tokenPlan.current.outputTokens,
            limitTokens:currentPace.budget.limitTokens,
            remainingTokens:currentPace.budget.remainingTokens,
          },
        });
        return error(
          422,
          'This excerpt requires too many tokens for a single AI request under the provider token limit. Split it into smaller sections and try again.',
          'token_limit_exceeded',
          paceHeaders,
        );
      }
      if(!response.ok){
        reportStudyFailure({
          operation:input.operation,
          failureStage:rateLimited?'provider_rate_limit':'provider_http',
          provider:providerConfig.groq?'groq':'openai',
          model:providerConfig.model,
          providerHttpStatus:response.status,
          headers:response.headers,
          errorCode:provider?.error?.code,
          errorType:provider?.error?.type,
        });
      }
      const providerErrorCode=safeProviderErrorCode(provider?.error?.code);
      const httpHeaders=providerErrorCode?{...paceHeaders,'x-study-provider-error':providerErrorCode}:paceHeaders;
      if(quota) return error(503,'Live AI API quota is unavailable. Check API billing or try a sample course.','provider_quota',httpHeaders);
      if(rateLimited) return error(429,'The AI provider is busy. Wait a moment and retry.','provider_rate_limit',httpHeaders);
      if([401,403,404].includes(response.status)) return error(503,'Live AI credentials or model access are unavailable. Check the server configuration or try a sample course.','provider_access',httpHeaders);
      if(!response.ok) return error(502,providerHttpErrorMessage(response.status,provider?.error),'provider_http',httpHeaders);
      const parts=Array.isArray(provider?.output)?provider.output.flatMap(item=>item?.type==='message'&&Array.isArray(item.content)?item.content:[]):[];
      if(parts.some(b=>b?.type==='refusal')||provider?.incomplete_details?.reason==='content_filter'){
        reportStudyFailure({
          operation:input.operation,
          failureStage:'provider_refusal',
          provider:providerConfig.groq?'groq':'openai',
          model:providerConfig.model,
          providerHttpStatus:response.status,
          headers:response.headers,
          providerStatus:provider?.status,
          incompleteReason:provider?.incomplete_details?.reason,
          usage:provider?.usage,
        });
        return error(422,'The AI provider could not process this material. Try a different excerpt.','provider_refusal',paceHeaders);
      }
      if(provider?.status==='incomplete'&&provider.incomplete_details?.reason==='max_output_tokens'){
        reportStudyFailure({
          operation:input.operation,
          failureStage:'provider_output_limit',
          provider:providerConfig.groq?'groq':'openai',
          model:providerConfig.model,
          providerHttpStatus:response.status,
          headers:response.headers,
          providerStatus:provider.status,
          incompleteReason:provider.incomplete_details.reason,
          usage:provider?.usage,
        });
        return error(422,'The material produced too much output. Try a shorter excerpt.','provider_output_limit',paceHeaders);
      }
      if(provider?.status!=='completed'){
        reportStudyFailure({
          operation:input.operation,
          failureStage:'provider_incomplete',
          provider:providerConfig.groq?'groq':'openai',
          model:providerConfig.model,
          providerHttpStatus:response.status,
          headers:response.headers,
          providerStatus:provider?.status,
          incompleteReason:provider?.incomplete_details?.reason,
          usage:provider?.usage,
        });
        return error(502,'The AI did not complete this study request. Try again.','provider_incomplete',paceHeaders);
      }
      const content=parts.filter(b=>b?.type==='output_text'&&typeof b.text==='string').map(b=>b.text).join('');
      const output=validateStudyOutput(content,input);
      if(!output.ok){
        reportStudyFailure({
          operation:input.operation,
          failureStage:output.kind==='json'?'output_json':output.kind==='schema'?'output_schema':'output_validation',
          outputKind:output.kind,
          validationCode:output.code,
          validationPath:output.path,
          provider:providerConfig.groq?'groq':'openai',
          model:providerConfig.model,
          providerHttpStatus:response.status,
          headers:response.headers,
          usage:provider?.usage,
        });
        if(onLookupRejection&&input.operation==='lookup'){
          const diagnostic=output.diagnostic??(output.kind==='schema'
            ?{ruleId:'lookup_output_schema',field:safeField(lookupOutputFields,output.path.split('.')[0],'response'),category:'output_schema'}
            :{ruleId:'lookup_output_json',field:'response',category:'output_json'});
          reportLookupRejection(diagnostic);
        }
        const validationCode=safeValidationCode(output.kind,output.code);
        const failHeaders=validationCode?{...paceHeaders,'x-study-validation-code':validationCode}:paceHeaders;
        if(output.kind==='json')return error(502,'The AI returned unreadable study material. Try again.','output_json',failHeaders);
        if(output.kind==='schema')return error(502,'The AI returned material in an unexpected format. Try again.','output_schema',failHeaders);
        return error(502,'The AI returned incomplete, out-of-scope, or ungrounded study material. Try again with a shorter excerpt.','output_validation',failHeaders);
      }
      const result=input.operation==='lookup'?withLookupSource(output.data,input):output.data;
      const headers={
        'content-type':'application/json',
        'cache-control':'no-store',
        ...paceHeaders,
        ...(output.completeness?{'x-study-completeness':output.completeness}:{}),
      };
      return new Response(JSON.stringify(result),{headers});
    } catch (cause) {
      if(stopped(cause))return error(504,'The AI request timed out. Try again.','provider_timeout');
      return error(502,'The AI provider did not respond. Try again.','provider_transport');
    }
  };
}
export const study = createStudyHandler();
