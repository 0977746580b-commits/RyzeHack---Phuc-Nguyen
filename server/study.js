import { formats, reqSchema, studyInstructions, validateStudyOutput } from './study-contract.js';
import { withLookupSource } from './glossary-contract.js';

const outputCaps={analyze:16000,questions:8000,feedback:1800,lookup:1100,vocabulary:650};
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

function error(status,message,code) { return new Response(JSON.stringify({error:message,...(code?{code}:{})}),{status,headers:{'content-type':'application/json','cache-control':'no-store'}}); }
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
      const {segmentId:_segment,sourceRef:_ref,...lookupInput}=input;
      const providerInput=input.operation==='lookup'?lookupInput:input;
      const format=formats[input.operation];
      const {strict:_strict,...groqFormat}=format;
      // Groq's beta guide omits strict and lists store as unsupported. Keep the same schema and local validation.
      const response=await send(providerConfig.url,{
        method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${apiKey}`},
        signal:AbortSignal.timeout(['lookup','vocabulary'].includes(input.operation)?30000:95000),redirect:'error',
        body:JSON.stringify({model:providerConfig.model,...(providerConfig.groq?{}:{store:false}),
          max_output_tokens:outputCaps[input.operation],
          text:{format:providerConfig.groq?groqFormat:format},instructions:studyInstructions(input),input:JSON.stringify(providerInput)})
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
      if(!response.ok){
        reportStudyFailure({
          operation:input.operation,
          failureStage:'provider_http',
          provider:providerConfig.groq?'groq':'openai',
          model:providerConfig.model,
          providerHttpStatus:response.status,
          headers:response.headers,
          errorCode:provider?.error?.code,
          errorType:provider?.error?.type,
        });
      }
      if(response.status===429 && provider?.error?.code==='insufficient_quota') return error(503,'Live AI API quota is unavailable. Check API billing or try a sample course.','provider_quota');
      if(response.status===429) return error(429,'The AI provider is busy. Wait a moment and retry.','provider_rate_limit');
      if([401,403,404].includes(response.status)) return error(503,'Live AI credentials or model access are unavailable. Check the server configuration or try a sample course.','provider_access');
      if(!response.ok) return error(502,'Live AI could not complete this request. Check the server configuration or try again.','provider_http');
      const parts=Array.isArray(provider?.output)?provider.output.flatMap(item=>item?.type==='message'&&Array.isArray(item.content)?item.content:[]):[];
      if(parts.some(b=>b?.type==='refusal')||provider?.incomplete_details?.reason==='content_filter') return error(422,'The AI provider could not process this material. Try a different excerpt.','provider_refusal');
      if(provider?.status==='incomplete'&&provider.incomplete_details?.reason==='max_output_tokens') return error(422,'The material produced too much output. Try a shorter excerpt.','provider_output_limit');
      if(provider?.status!=='completed') return error(502,'The AI did not complete this study request. Try again.','provider_incomplete');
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
        });
        if(onLookupRejection&&input.operation==='lookup'){
          const diagnostic=output.diagnostic??(output.kind==='schema'
            ?{ruleId:'lookup_output_schema',field:safeField(lookupOutputFields,output.path.split('.')[0],'response'),category:'output_schema'}
            :{ruleId:'lookup_output_json',field:'response',category:'output_json'});
          reportLookupRejection(diagnostic);
        }
        if(output.kind==='json')return error(502,'The AI returned unreadable study material. Try again.','output_json');
        if(output.kind==='schema')return error(502,'The AI returned material in an unexpected format. Try again.','output_schema');
        return error(502,'The AI returned incomplete, out-of-scope, or ungrounded study material. Try again with a shorter excerpt.','output_validation');
      }
      const result=input.operation==='lookup'?withLookupSource(output.data,input):output.data;
      return new Response(JSON.stringify(result),{headers:{'content-type':'application/json','cache-control':'no-store'}});
    } catch (cause) {
      if(stopped(cause))return error(504,'The AI request timed out. Try again.','provider_timeout');
      return error(502,'The AI provider did not respond. Try again.','provider_transport');
    }
  };
}
export const study = createStudyHandler();
