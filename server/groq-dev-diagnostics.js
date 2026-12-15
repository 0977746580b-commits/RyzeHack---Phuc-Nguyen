// Vite-only: never print arbitrary provider strings or dump a header collection.
const errorCodes=new Set([
  'invalid_request','invalid_api_key','invalid_model','model_not_found','model_decommissioned',
  'model_permission_denied','context_length_exceeded','request_too_large','json_validate_failed',
  'rate_limit_exceeded','rate_limit_reached','insufficient_quota','internal_server_error',
  'server_error','service_unavailable',
]);
const errorTypes=new Set([
  'invalid_request_error','authentication_error','permission_error','rate_limit_error',
  'insufficient_quota','server_error','internal_server_error','api_error',
]);
const countHeaders=[
  'x-ratelimit-limit-requests','x-ratelimit-remaining-requests',
  'x-ratelimit-limit-tokens','x-ratelimit-remaining-tokens',
];
const resetHeaders=['x-ratelimit-reset-requests','x-ratelimit-reset-tokens'];
const requestIdPattern=/^req_[0-7][0-9A-HJKMNP-TV-Z]{25}$/i;
const durationPattern=/^(?:\d{1,8}(?:\.\d{1,6})?(?:ms|[dhms])){1,5}$/;
const httpDatePattern=/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const count=value=>/^\d{1,15}$/.test(value??'')?Number(value):undefined;

export function groqDevWarning(status,headers,code,type){
  const details={upstreamStatus:status};
  if(errorCodes.has(code))details.errorCode=code;
  if(errorTypes.has(type))details.errorType=type;
  const requestId=['x-request-id','x-groq-request-id'].map(name=>headers?.get(name))
    .find(value=>value&&requestIdPattern.test(value));
  if(requestId)details.requestId=requestId;
  const rateLimit={};
  for(const name of countHeaders){
    const value=count(headers?.get(name));
    if(value!==undefined)rateLimit[name]=value;
  }
  for(const name of resetHeaders){
    const value=headers?.get(name);
    if(value&&durationPattern.test(value))rateLimit[name]=value;
  }
  const retryAfter=headers?.get('retry-after');
  const seconds=count(retryAfter);
  if(seconds!==undefined)rateLimit['retry-after']=seconds;
  else if(retryAfter&&httpDatePattern.test(retryAfter)&&new Date(retryAfter).toUTCString()===retryAfter)
    rateLimit['retry-after']=retryAfter;
  if(Object.keys(rateLimit).length)details.rateLimit=rateLimit;
  return `[study:groq] ${JSON.stringify(details)}`;
}
