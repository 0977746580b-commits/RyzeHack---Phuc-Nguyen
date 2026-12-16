// Production-safe failure diagnostics: strict allowlists only; never log secrets, headers, prompts, source text, or generated output.
const operations=new Set(['analyze','analyze_core','analyze_practice','questions','feedback','lookup','vocabulary']);
const failureStages=new Set([
  'provider_http','provider_rate_limit','provider_refusal','provider_output_limit','provider_incomplete',
  'token_limit_exceeded','output_json','output_schema','output_validation',
]);
const outputKinds=new Set(['json','schema','validation']);
const providers=new Set(['groq','openai']);
const providerStatuses=new Set(['completed','incomplete','failed','cancelled','in_progress','queued']);
const incompleteReasons=new Set(['max_output_tokens','content_filter']);
const errorCodes=new Set([
  'invalid_request','invalid_api_key','invalid_model','model_not_found','model_decommissioned',
  'model_permission_denied','context_length_exceeded','request_too_large','json_validate_failed',
  'rate_limit_exceeded','rate_limit_reached','insufficient_quota','internal_server_error',
  'server_error','service_unavailable',
]);
const errorTypes=new Set([
  'invalid_request_error','authentication_error','permission_error','rate_limit_error',
  'tokens','requests','insufficient_quota','server_error','internal_server_error','api_error',
]);
const validationCodes=new Set([
  'diagnostic_coverage','diagnostic_difficulty','question_count','repeated_question',
  'unknown_source_ref','unknown_concept_id','invalid_term_ids','invalid_assessed_terms',
  'missing_question_text','invalid_passage','invalid_transfer_metadata','invalid_evidence_type',
  'transfer_difficulty','invalid_written_rubric','wrong_rubric_language','invalid_choice_options',
  'preferred_fields_not_mirrored','wrong_question_language','wrong_preferred_language',
  'missing_feedback','wrong_feedback_language','wrong_answer_language','out_of_scope_question',
  'transfer_coverage','practice_coverage','analysis_practice_coverage','translation_coverage',
  'wrong_translation_language','invalid_glossary_size','invalid_term','ungrounded_term',
  'wrong_term_language','invalid_concept_count','invalid_concept','ungrounded_concept',
  'wrong_concept_language','question_ref_outside_concept','cyclic_prerequisites',
  'invalid_objectives','wrong_objective_language',
  'lookup_text','lookup_language','lookup_ungrounded_related',
  'vocabulary_count','vocabulary_unknown_entry','vocabulary_ungrounded_cloze','vocabulary_distractors',
]);
const schemaCodePattern=/^[a-z][a-z0-9_]{0,63}$/;
const validationPathPattern=/^[a-z][a-zA-Z0-9]{0,31}(?:\.(?:\d{1,4}|[a-z][a-zA-Z0-9]{0,31})){0,7}$/;
const modelPattern=/^[A-Za-z0-9._:/-]{1,80}$/;
const secretLikeModelPattern=/^(?:sk-|gsk_|bearer\b)/i;
const requestIdPattern=/^req_(?:[0-7][0-9A-HJKMNP-TV-Z]{25}|[0-9a-f]{32})$/i;
const durationPattern=/^(?:\d{1,8}(?:\.\d{1,6})?(?:ms|[dhms])){1,5}$/;
const httpDatePattern=/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const rateCountFields=[
  ['x-ratelimit-limit-requests','limitRequests'],
  ['x-ratelimit-remaining-requests','remainingRequests'],
  ['x-ratelimit-limit-tokens','limitTokens'],
  ['x-ratelimit-remaining-tokens','remainingTokens'],
];
const rateResetFields=[
  ['x-ratelimit-reset-requests','resetRequests'],
  ['x-ratelimit-reset-tokens','resetTokens'],
];

const count=value=>typeof value==='number'
  ?(Number.isInteger(value)&&value>=0&&value<=999_999_999_999_999?value:undefined)
  :(/^\d{1,15}$/.test(value??'')?Number(value):undefined);
const tokenCount=value=>Number.isInteger(value)&&value>=0&&value<=10_000_000?value:undefined;

export function safeValidationCode(outputKind,code){
  if(typeof code!=='string')return undefined;
  if(outputKind==='json')return code==='invalid_json'?code:undefined;
  if(outputKind==='schema')return schemaCodePattern.test(code)?code:undefined;
  if(outputKind==='validation')return validationCodes.has(code)?code:undefined;
  return undefined;
}
export function safeProviderErrorCode(code){
  return typeof code==='string'&&errorCodes.has(code)?code:undefined;
}

function sanitizeRateLimit(headers,explicit){
  const rateLimit={};
  for(const [header,key] of rateCountFields){
    const value=count(headers?.get?.(header)??explicit?.[key]);
    if(value!==undefined)rateLimit[key]=value;
  }
  for(const [header,key] of rateResetFields){
    const value=headers?.get?.(header)??explicit?.[key];
    if(typeof value==='string'&&durationPattern.test(value))rateLimit[key]=value;
  }
  const retryAfter=headers?.get?.('retry-after')??explicit?.retryAfter;
  const seconds=count(retryAfter);
  if(seconds!==undefined)rateLimit.retryAfter=seconds;
  else if(typeof retryAfter==='string'&&httpDatePattern.test(retryAfter)&&new Date(retryAfter).toUTCString()===retryAfter){
    rateLimit.retryAfter=retryAfter;
  }
  return Object.keys(rateLimit).length?rateLimit:undefined;
}

function sanitizeUsage(raw){
  if(!raw||typeof raw!=='object')return undefined;
  const usage={};
  const inputTokens=tokenCount(raw.input_tokens??raw.prompt_tokens??raw.inputTokens);
  const outputTokens=tokenCount(raw.output_tokens??raw.completion_tokens??raw.outputTokens);
  const reasoningTokens=tokenCount(
    raw.output_tokens_details?.reasoning_tokens??raw.completion_tokens_details?.reasoning_tokens??raw.reasoningTokens,
  );
  const totalTokens=tokenCount(raw.total_tokens??raw.totalTokens);
  if(inputTokens!==undefined)usage.inputTokens=inputTokens;
  if(outputTokens!==undefined)usage.outputTokens=outputTokens;
  if(reasoningTokens!==undefined)usage.reasoningTokens=reasoningTokens;
  if(totalTokens!==undefined)usage.totalTokens=totalTokens;
  return Object.keys(usage).length?usage:undefined;
}

function sanitizeTokenBudget(raw){
  if(!raw||typeof raw!=='object')return undefined;
  const budget={};
  const requiredTokens=tokenCount(raw.requiredTokens);
  const inputTokens=tokenCount(raw.inputTokens);
  const outputTokens=tokenCount(raw.outputTokens);
  const limitTokens=tokenCount(raw.limitTokens);
  const remainingTokens=tokenCount(raw.remainingTokens);
  if(requiredTokens!==undefined)budget.requiredTokens=requiredTokens;
  if(inputTokens!==undefined)budget.inputTokens=inputTokens;
  if(outputTokens!==undefined)budget.outputTokens=outputTokens;
  if(limitTokens!==undefined)budget.limitTokens=limitTokens;
  if(remainingTokens!==undefined)budget.remainingTokens=remainingTokens;
  return Object.keys(budget).length?budget:undefined;
}

export function sanitizeStudyFailure(diagnostic={}){
  const entry={};
  if(operations.has(diagnostic.operation))entry.operation=diagnostic.operation;
  if(failureStages.has(diagnostic.failureStage))entry.failureStage=diagnostic.failureStage;
  if(outputKinds.has(diagnostic.outputKind)){
    entry.outputKind=diagnostic.outputKind;
    const code=safeValidationCode(diagnostic.outputKind,diagnostic.validationCode);
    if(code)entry.validationCode=code;
    if(typeof diagnostic.validationPath==='string'&&diagnostic.validationPath.length>0&&diagnostic.validationPath.length<=64&&validationPathPattern.test(diagnostic.validationPath)){
      entry.validationPath=diagnostic.validationPath;
    }
  }
  if(providers.has(diagnostic.provider))entry.provider=diagnostic.provider;
  if(typeof diagnostic.model==='string'&&modelPattern.test(diagnostic.model)&&!secretLikeModelPattern.test(diagnostic.model)){
    entry.model=diagnostic.model;
  }
  if(Number.isInteger(diagnostic.providerHttpStatus)&&diagnostic.providerHttpStatus>=100&&diagnostic.providerHttpStatus<=599){
    entry.providerHttpStatus=diagnostic.providerHttpStatus;
  }
  if(providerStatuses.has(diagnostic.providerStatus))entry.providerStatus=diagnostic.providerStatus;
  if(incompleteReasons.has(diagnostic.incompleteReason))entry.incompleteReason=diagnostic.incompleteReason;
  const requestId=['x-request-id','x-groq-request-id'].map(name=>diagnostic.headers?.get?.(name))
    .find(value=>typeof value==='string'&&requestIdPattern.test(value));
  if(requestId)entry.providerRequestId=requestId;
  if(errorCodes.has(diagnostic.errorCode))entry.providerErrorCode=diagnostic.errorCode;
  if(errorTypes.has(diagnostic.errorType))entry.providerErrorType=diagnostic.errorType;
  const rateLimit=sanitizeRateLimit(diagnostic.headers,diagnostic.rateLimit);
  if(rateLimit)entry.rateLimit=rateLimit;
  const usage=sanitizeUsage(diagnostic.usage);
  if(usage)entry.usage=usage;
  const tokenBudget=sanitizeTokenBudget(diagnostic.tokenBudget);
  if(tokenBudget)entry.tokenBudget=tokenBudget;
  return entry;
}

export function studyFailureWarning(diagnostic){
  return `[study:diagnostic] ${JSON.stringify(sanitizeStudyFailure(diagnostic))}`;
}
