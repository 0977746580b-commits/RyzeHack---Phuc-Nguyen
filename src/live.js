import { chunkPages, MODES } from './engine.js';
import { itemKey, STAGES } from './mastery.js';
import { id } from './store.js';
import { PARAGRAPH_BREAK } from '../shared/glossary-text.js';
import {
  CONSERVATIVE_429_FALLBACK_PACE_MS,
  CONSERVATIVE_MALFORMED_HEADER_PACE_MS,
  DEFAULT_SAFETY_MARGIN,
  MAX_AUTO_WAIT_MS,
  MAX_PACE_MS,
  assessPaceFromState,
  estimateStudyRequestTokenBreakdown,
  parseClientPaceHeader,
  parseRateStateHeader,
} from '../shared/study-pacing.js';

async function requestStudy(c, payload) {
  const timeoutMs=['lookup','vocabulary'].includes(payload?.operation)?40000:110000;
  const controller=typeof AbortController==='function'?new AbortController():null;
  const timer=controller?setTimeout(()=>controller.abort(),timeoutMs):null;
  try{
    const response=await fetch('/api/study',{method:'POST',headers:{'Content-Type':'application/json'},...(controller?{signal:controller.signal}:{}),body:JSON.stringify({subject:c.subject,preferred:c.preferred,target:c.target,consent:true,...payload})});
    const result=await response.json().catch(err=>{if(err?.name==='AbortError')throw err;return null;});
    const rawPace=response.headers?.get?.('x-study-pace-ms');
    const rawRateState=response.headers?.get?.('x-study-rate-state');
    const paceStatus=response.headers?.get?.('x-study-pace-status')?.trim()||'';
    const paceInfo=parseClientPaceHeader(rawPace);
    const rateState=parseRateStateHeader(rawRateState);
    const hasMalformedRateState=typeof rawRateState==='string'&&rawRateState.trim().length>0&&!rateState;
    let paceMs=paceInfo.valid?paceInfo.ms:CONSERVATIVE_MALFORMED_HEADER_PACE_MS;
    if(hasMalformedRateState)paceMs=Math.max(paceMs,CONSERVATIVE_MALFORMED_HEADER_PACE_MS);
    if(!response.ok||!result){
      const impossibleDemand=result?.code==='token_limit_exceeded'||paceStatus==='exceeds_limit';
      if(impossibleDemand)paceMs=0;
      else if(response.status===429&&paceMs<=0)paceMs=CONSERVATIVE_429_FALLBACK_PACE_MS;
      const providerErrorCode=response.headers?.get?.('x-study-provider-error')?.trim()||'';
      const fallbackError=response.status>=500
        ?'The AI service could not complete this request right now. Try again.'
        :'The study server did not return a result. Check your connection.';
      const err=new Error(result?.error||fallbackError);
      if(result?.code)err.code=result.code;
      else if(paceStatus==='exceeds_limit')err.code='token_limit_exceeded';
      const validationCode=response.headers?.get?.('x-study-validation-code')?.trim()||'';
      if(validationCode)err.validationCode=validationCode;
      if(providerErrorCode)err.providerErrorCode=providerErrorCode;
      err.paceMs=paceMs;
      err.paceStatus=paceStatus||undefined;
      err.rateState=rateState;
      err.status=response.status;
      throw err;
    }
    return {data:result,paceMs,paceStatus,rateState};
  }catch(err){
    if(err?.name==='AbortError')throw new Error('The AI request timed out. Try again.');
    if(err instanceof TypeError)throw new Error('Could not reach the study server. Check your connection and try again.');
    throw err;
  }finally{if(timer!==null)clearTimeout(timer);}
}
export async function study(c, payload) {
  return (await requestStudy(c, payload)).data;
}
export function sourceChunks(material) {
  return chunkPages(material.pages.flatMap(p=>p.text.split(PARAGRAPH_BREAK).filter(t=>t.trim()).map(original=>({ref:`${material.title} · ${p.ref}`,text:original}))));
}
export function rawSections(material) {
  return sourceChunks(material).map((part,i)=>({id:id(),materialId:material.id,title:`${material.title} (${i+1})`,ref:part[0].ref,paragraphs:part.map(p=>({...p,translation:''}))}));
}
// Independent from course/backup versions. Bump when the server's analysis contract changes.
export const ANALYSIS_CACHE_VERSION='analysis-v5';
export const MAX_ANALYSIS_CACHE_ENTRIES=24;
const DIAGNOSTIC_COUNTS={'preferred-concept':2,'target-terminology':1,'target-comprehension':1,'target-application':1};
const PRACTICE_EVIDENCE={terminology:'target-terminology',reading:'target-comprehension',instructions:'target-comprehension',independent:'target-application',review:null};
const REQUIRED_PRACTICE_MODES=['terminology','reading','instructions','independent'];
const GROQ_OP_OUTPUT_CAPS={analyze_core:2600,analyze_practice:3000,questions:3000};
const strings=(value,...keys)=>value&&keys.every(key=>typeof value[key]==='string');
const filled=(value,...keys)=>value&&keys.every(key=>typeof value[key]==='string'&&value[key].trim().length>0);
const list=(value,check)=>Array.isArray(value)&&value.every(check);
const normChoice=v=>v.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const distinctValues=values=>new Set(values).size===values.length;
const countSentences=v=>{
  const s=v.normalize('NFKC').trim();
  if(!s)return 0;
  const parts=s.split(/[.!?。！？]+(?:\s+|$)/u).map(p=>p.trim()).filter(p=>/\p{L}/u.test(p));
  return parts.length||(/\p{L}/u.test(s)?1:0);
};
const proseWords=v=>(v.normalize('NFKC').match(/\p{L}[\p{L}\p{M}]*/gu)??[]).length;

// The server checks the full contract. Locally check the shape and links needed to safely
// apply a persisted stage without importing the server's schemas into the browser.
export function usableCore(data,source,course=null){
  if(!data||!list(data.translations,t=>filled(t,'title','translation')&&strings(t,'uncertainty')&&t.title.length<=200&&t.translation.length<=15000&&t.uncertainty.length<=500)||data.translations.length!==source.length||
    !list(data.objectives,value=>typeof value==='string')||!list(data.terms,t=>strings(t,'id','original','translation','definition','example','ref'))||
    !list(data.concepts,c=>strings(c,'id','title','preferredTitle','targetTitle','definition')))return false;
  if(course&&normChoice(course.preferred)!==normChoice(course.target)){
    for(const [i,t] of data.translations.entries()){
      const orig=source[i]?.original??'';
      if(proseWords(orig)>=3&&normChoice(t.translation)===normChoice(orig))return false;
      if(countSentences(orig)>=2&&normChoice(t.translation)===normChoice(t.title))return false;
    }
  }
  const terms=new Set(data.terms.map(t=>t.id)),concepts=new Set(data.concepts.map(c=>c.id)),refs=new Set(source.map(p=>p.ref));
  return terms.size===data.terms.length&&concepts.size===data.concepts.length&&concepts.size>0&&
    data.terms.every(t=>t.original&&source.some(p=>p.ref===t.ref&&p.original.includes(t.original)))&&
    data.concepts.every(c=>list(c.sourceRefs,ref=>refs.has(ref))&&c.sourceRefs.length>0&&list(c.termIds,t=>terms.has(t))&&list(c.prerequisiteIds,id=>concepts.has(id)));
}

export function usableQuestionBatch(data,core,source,expected={}){
  if(!data||!list(data.questions,()=>true)||!data.questions.length)return false;
  const terms=new Set(core.terms.map(t=>t.id)),concepts=new Set(core.concepts.map(c=>c.id)),refs=new Set(source.map(p=>p.ref));
  const conceptRefs=new Map(core.concepts.map(c=>[c.id,new Set(c.sourceRefs)]));
  const seenKeys=new Set();
  const validItems=data.questions.every(q=>{
    if(!strings(q,'mode','passage','translatedPassage','difficulty')||!filled(q,'prompt','translatedPrompt','explanation'))return false;
    if(!refs.has(q.ref)||!concepts.has(q.conceptId)||!conceptRefs.get(q.conceptId)?.has(q.ref))return false;
    if(expected.allowedConceptIds&&!expected.allowedConceptIds.has(q.conceptId))return false;
    if(q.mode!=='diagnostic'&&!Object.hasOwn(MODES,q.mode))return false;
    if(q.mode==='transfer'||q.transferMode!=null||q.rubric!=null)return false;
    if(!(q.evidenceType===null||q.evidenceType===undefined||STAGES.includes(q.evidenceType)))return false;
    if(q.termIds.length>20||!list(q.termIds,t=>terms.has(t))||!distinctValues(q.termIds))return false;
    if(q.assessedTermIds.length>2||!list(q.assessedTermIds,t=>q.termIds.includes(t))||!distinctValues(q.assessedTermIds))return false;
    if(!list(q.options,o=>typeof o==='string'&&o.trim().length>0)||q.options.length<3||q.options.length>4||!distinctValues(q.options.map(normChoice)))return false;
    if(!list(q.translatedOptions,o=>typeof o==='string'&&o.trim().length>0)||q.translatedOptions.length!==q.options.length||!distinctValues(q.translatedOptions.map(normChoice)))return false;
    if(!Number.isInteger(q.correctIndex)||q.correctIndex<0||q.correctIndex>=q.options.length)return false;
    if((q.passage&&!q.passage.trim())||(q.translatedPassage&&!q.translatedPassage.trim())||Boolean(q.passage)!==Boolean(q.translatedPassage))return false;
    if(q.mode==='reading'&&!q.passage.trim())return false;
    const key=itemKey(q);
    if(seenKeys.has(key))return false;
    seenKeys.add(key);
    return true;
  });
  if(!validItems)return false;
  const qs=data.questions;
  if(expected.mode==='diagnostic'){
    if(qs.length!==5||qs.some(q=>q.mode!=='diagnostic'))return false;
    if(Object.entries(DIAGNOSTIC_COUNTS).some(([type,count])=>qs.filter(q=>q.evidenceType===type).length!==count))return false;
    const application=qs.find(q=>q.evidenceType==='target-application');
    if(qs.some(q=>q.evidenceType==='preferred-concept'&&q.difficulty!==application.difficulty))return false;
    if(qs.some(q=>q.evidenceType==='preferred-concept'&&(q.assessedTermIds.length>0||q.prompt!==q.translatedPrompt||q.passage!==q.translatedPassage||q.options.some((v,i)=>v!==q.translatedOptions[i]))))return false;
    if(terms.size>0&&qs.some(q=>q.evidenceType==='target-terminology'&&q.assessedTermIds.length===0))return false;
    return true;
  }
  if(expected.mode==='practice'){
    const isPartial=data.completeness==='partial'||data.degradation?.status==='partial';
    const hasCoreModes=REQUIRED_PRACTICE_MODES.every(mode=>qs.filter(q=>q.mode===mode&&(q.evidenceType??null)===PRACTICE_EVIDENCE[mode]).length===1);
    const reviewCount=qs.filter(q=>q.mode==='review'&&(q.evidenceType??null)===null).length;
    const onlyAllowedModes=qs.every(q=>Object.hasOwn(PRACTICE_EVIDENCE,q.mode)&&(q.evidenceType??null)===PRACTICE_EVIDENCE[q.mode]);
    const validFull=qs.length===5&&reviewCount===1;
    const validPartial=isPartial&&qs.length>=4&&qs.length<=5&&reviewCount<=1&&onlyAllowedModes;
    return hasCoreModes&&(validFull||validPartial)&&
      (terms.size===0||qs.find(q=>q.mode==='terminology').assessedTermIds.length>0);
  }
  if(expected.mode){
    return qs.every(q=>q.mode===expected.mode);
  }
  return true;
}

export function allocateDiagnosticConcepts(core,source){
  const sourceByRef=new Map(source.map(s=>[s.ref,s]));
  const eligible=[];
  for(const [index,concept] of (core?.concepts??[]).entries()){
    const validRefs=[...new Set((concept.sourceRefs??[]).filter(ref=>{
      const entry=sourceByRef.get(ref);
      return entry&&typeof entry.original==='string'&&entry.original.trim().length>0;
    }))];
    if(!validRefs.length)continue;
    const validRefSet=new Set(validRefs);
    const groundedTermIds=new Set((concept.termIds??[]).filter(tid=>{
      const term=core.terms.find(t=>t.id===tid);
      return term&&validRefSet.has(term.ref);
    }));
    const refTermCount=core.terms.filter(t=>validRefSet.has(t.ref)).length;
    const evidenceChars=validRefs.reduce((sum,ref)=>sum+sourceByRef.get(ref).original.replace(/\s+/gu,'').length,0);
    eligible.push({concept,index,validRefs,groundedTermCount:groundedTermIds.size,refTermCount,evidenceChars});
  }
  if(!eligible.length){
    throw new Error('The study server did not return source-grounded concepts for this excerpt. Try again.');
  }
  eligible.sort((a,b)=>
    (b.groundedTermCount-a.groundedTermCount)||
    (b.refTermCount-a.refTermCount)||
    (b.evidenceChars-a.evidenceChars)||
    (b.validRefs.length-a.validRefs.length)||
    (a.index-b.index)
  );
  const selectedPool=eligible.slice(0,5);
  const counts=new Map(selectedPool.map(item=>[item.concept.id,0]));
  for(let slot=0;slot<5;slot++){
    const target=selectedPool[slot%selectedPool.length];
    counts.set(target.concept.id,counts.get(target.concept.id)+1);
  }
  const diagRefs=new Set(selectedPool.flatMap(item=>item.validRefs));
  const diagSource=source.filter(s=>diagRefs.has(s.ref));
  const diagTerms=core.terms.filter(t=>diagRefs.has(t.ref)).slice(0,20).map(({id:tid,original})=>({id:tid,original}));
  const diagConcepts=selectedPool.map(item=>({
    id:item.concept.id,
    title:item.concept.title.slice(0,250),
    sourceRefs:item.validRefs,
    targetCount:counts.get(item.concept.id),
  }));
  return {eligible,diagSource,diagTerms,diagConcepts,allocations:counts};
}

const cacheEntries=material=>Array.isArray(material.analysisCache)?material.analysisCache:[];
const writeCache=(material,key,result,minEntries=MAX_ANALYSIS_CACHE_ENTRIES,protectedKeys=null)=>{
  const maxEntries=Math.min(300,Math.max(MAX_ANALYSIS_CACHE_ENTRIES,minEntries));
  const updated=[...cacheEntries(material).filter(x=>x?.key&&x.key!==key),{key,result}];
  if(updated.length<=maxEntries){material.analysisCache=updated;return;}
  if(protectedKeys?.size){
    const keep=updated.filter(x=>protectedKeys.has(x.key));
    const older=updated.filter(x=>!protectedKeys.has(x.key));
    const remainingBudget=Math.max(0,maxEntries-keep.length);
    material.analysisCache=[...older.slice(-remainingBudget),...keep].slice(-maxEntries);
    return;
  }
  material.analysisCache=updated.slice(-maxEntries);
};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const materialPacing=new WeakMap();
const VALIDATION_ERROR_CODES=new Set(['output_validation','output_schema','output_json']);
const isStageValidationError=err=>Boolean(err&&(VALIDATION_ERROR_CODES.has(err.code)||err.validationCode));

function formatRetryLaterMessage(remainingMs,{inProgress=false,autoWaitLimitMs=MAX_AUTO_WAIT_MS}={}) {
  const secs=Math.max(1,Math.ceil(remainingMs/1000));
  const waitText=secs>=120?`${Math.ceil(secs/60)} minutes`:`${secs} seconds`;
  if(inProgress){
    return `A rate-limit wait is already in progress. Try again in about ${waitText}.`;
  }
  const limitSecs=Math.max(1,Math.ceil(autoWaitLimitMs/1000));
  return `The AI provider requires waiting about ${waitText} before the rate-limit window resets (exceeds the ${limitSecs}s automatic wait limit). Try again after ${waitText}.`;
}

export async function analyzeMaterial(c,material,onProgress=()=>{},{wait=pause,now=Date.now,safetyMargin=DEFAULT_SAFETY_MARGIN,maxAutoWaitMs=MAX_AUTO_WAIT_MS}={}) {
  const groups=sourceChunks(material);
  const originalSections=c.sections?.filter(s=>s.materialId===material.id)??[];
  const result={sections:[],concepts:[],terms:[],questions:[],objectives:[]};
  const seenKeys=new Set();
  let partialChunks=0;
  let droppedTerms=0;
  let emptyGlossaryChunks=0;
  let missingDiagnosticChunks=0;
  let missingPracticeChunks=0;
  let incompletePracticeChunks=0;
  let droppedPracticeQuestions=0;
  const droppedReasons=new Set();
  const stageValidationReasons=new Set();
  const practiceDegradedReasons=new Set();
  const incompletePracticeModes=new Set();
  const minCacheLimit=Math.max(MAX_ANALYSIS_CACHE_ENTRIES,groups.length*3);
  const activeCacheKeys=new Set();
  const estimatePayloadTokens=nextPayload=>estimateStudyRequestTokenBreakdown({
    inputPayload:nextPayload,
    maxOutputTokens:GROQ_OP_OUTPUT_CAPS[nextPayload?.operation]??3000,
    safetyMargin,
    includeOperationOverhead:true,
  });
  const assessDeadline=(pacing,nextPayload,currentNow)=>{
    let deadline=pacing.until||0;
    if(pacing.rateState){
      const breakdown=estimatePayloadTokens(nextPayload);
      const assessment=assessPaceFromState(pacing.rateState,{requiredTokens:breakdown.totalTokens});
      if(assessment.impossible){
        return {impossible:true,budget:assessment.budget,deadline:0};
      }
      if(assessment.delayMs>0){
        deadline=Math.max(deadline,(pacing.capturedAt??currentNow)+assessment.delayMs);
      }
    }
    return {impossible:false,budget:null,deadline};
  };
  const waitIfPaced=async(index,nextPayload)=>{
    const pacing=materialPacing.get(material);
    if(!pacing)return;
    const initialNow=now();
    const {impossible,budget,deadline}=assessDeadline(pacing,nextPayload,initialNow);
    if(impossible){
      materialPacing.delete(material);
      const err=new Error(
        `This excerpt requires about ${budget.effectiveDemand} tokens for a single ${nextPayload?.operation||'study'} request, exceeding the provider limit (${budget.limitTokens} tokens). Split it into smaller sections and try again.`,
      );
      err.code='token_limit_exceeded';
      err.tokenBudget=budget;
      throw err;
    }
    let remaining=deadline-initialNow;
    if(remaining<=0){
      materialPacing.delete(material);
      return;
    }
    if(pacing.waiting){
      const err=new Error(formatRetryLaterMessage(remaining,{inProgress:true,autoWaitLimitMs:maxAutoWaitMs}));
      err.code='pace_wait_active';
      err.paceMs=remaining;
      err.deadlineAt=deadline;
      throw err;
    }
    if(pacing.policyBlocked||remaining>maxAutoWaitMs){
      materialPacing.set(material,{
        ...pacing,
        until:deadline,
        waiting:false,
        policyBlocked:true,
      });
      const err=new Error(formatRetryLaterMessage(remaining,{autoWaitLimitMs:maxAutoWaitMs}));
      err.code='pace_wait_exceeded';
      err.paceMs=remaining;
      err.deadlineAt=deadline;
      throw err;
    }
    const activePacing={
      ...pacing,
      until:deadline,
      waiting:true,
      policyBlocked:false,
    };
    materialPacing.set(material,activePacing);
    let stalledSegments=0;
    try{
      while(true){
        const currentNow=now();
        remaining=deadline-currentNow;
        if(remaining<=0)break;
        const segment=Math.min(MAX_PACE_MS,remaining);
        onProgress(index,groups.length,'pace');
        await wait(segment);
        const afterNow=now();
        if(afterNow<=currentNow){
          stalledSegments++;
          if(stalledSegments>=3){
            const err=new Error(formatRetryLaterMessage(remaining,{autoWaitLimitMs:maxAutoWaitMs}));
            err.code='pace_wait_stalled';
            err.paceMs=remaining;
            err.deadlineAt=deadline;
            throw err;
          }
        }else{
          stalledSegments=0;
        }
      }
      materialPacing.delete(material);
    }finally{
      const current=materialPacing.get(material);
      if(current===activePacing){
        current.waiting=false;
      }
    }
  };
  const runRequest=async(index,payload)=>{
    await waitIfPaced(index,payload);
    try{
      const res=await requestStudy(c,payload);
      const t=now();
      if(res.paceMs>0||res.rateState){
        materialPacing.set(material,{
          until:res.paceMs>0?t+res.paceMs:0,
          rateState:res.rateState,
          capturedAt:t,
          waiting:false,
          policyBlocked:res.paceMs>maxAutoWaitMs,
        });
      }else{
        materialPacing.delete(material);
      }
      return res;
    }catch(err){
      if(err?.code==='token_limit_exceeded'){
        materialPacing.delete(material);
        throw err;
      }
      const t=now();
      const prev=materialPacing.get(material)||{until:0,rateState:null,capturedAt:t,waiting:false,policyBlocked:false};
      const errUntil=err?.paceMs>0?t+err.paceMs:0;
      const nextUntil=Math.max(prev.until||0,errUntil);
      const nextState=err?.rateState||prev.rateState;
      const nextCapturedAt=err?.rateState?t:(prev.capturedAt??t);
      const nextPolicyBlocked=Boolean(prev.policyBlocked||(nextUntil-t>maxAutoWaitMs));
      if(nextUntil>t||nextState||nextPolicyBlocked){
        materialPacing.set(material,{
          until:nextUntil,
          rateState:nextState,
          capturedAt:nextCapturedAt,
          waiting:false,
          policyBlocked:nextPolicyBlocked,
        });
      }
      throw err;
    }
  };
  for(const [i,source] of groups.entries()) {
    const coreKey=JSON.stringify([ANALYSIS_CACHE_VERSION,'core',material.title,c.subject,c.preferred,c.target,source]);
    activeCacheKeys.add(coreKey);
    const cachedCore=cacheEntries(material).find(x=>x?.key===coreKey)?.result;
    const coreHit=usableCore(cachedCore,source,c);
    let core=cachedCore;
    if(!coreHit){
      onProgress(i+1,groups.length,'core');
      const res=await runRequest(i+1,{operation:'analyze_core',source});
      core=res.data;
      if(!usableCore(core,source,c))throw new Error('The study server did not return usable learning aids for this excerpt. Try again.');
      writeCache(material,coreKey,core,minCacheLimit,activeCacheKeys);
    }
    if(core.completeness==='partial'||core.degradation?.status==='partial'||(core.degradation?.discardedTerms??0)>0){
      partialChunks++;
      droppedTerms+=Number(core.degradation?.discardedTerms||0);
      for(const r of core.degradation?.reasons??[])droppedReasons.add(r);
    }
    if(!core.terms.length)emptyGlossaryChunks++;

    const coreFingerprint=[core.concepts.map(x=>[x.id,x.sourceRefs,x.termIds]),core.terms.map(x=>[x.id,x.original,x.ref])];
    const {eligible,diagSource,diagTerms,diagConcepts}=allocateDiagnosticConcepts(core,source);
    const diagConceptIds=new Set(diagConcepts.map(x=>x.id));

    const diagKey=JSON.stringify([ANALYSIS_CACHE_VERSION,'questions','diagnostic',material.title,c.subject,c.preferred,c.target,diagSource,coreFingerprint]);
    activeCacheKeys.add(diagKey);
    const cachedDiag=cacheEntries(material).find(x=>x?.key===diagKey)?.result;
    const diagHit=usableQuestionBatch(cachedDiag,core,source,{mode:'diagnostic',allowedConceptIds:diagConceptIds});
    let diagData=diagHit?cachedDiag:null;
    if(!diagHit){
      onProgress(i+1,groups.length,'diagnostic');
      try{
        const res=await runRequest(i+1,{operation:'questions',source:diagSource,terms:diagTerms,concepts:diagConcepts,mode:'diagnostic',avoid:[]});
        diagData=res.data;
        if(!usableQuestionBatch(diagData,core,source,{mode:'diagnostic',allowedConceptIds:diagConceptIds}))throw new Error('The study server did not return usable learning aids (diagnostic questions) for this excerpt. Try again.');
        writeCache(material,diagKey,diagData,minCacheLimit,activeCacheKeys);
      }catch(err){
        if(!isStageValidationError(err))throw err;
        diagData=null;
        missingDiagnosticChunks++;
        stageValidationReasons.add(err.validationCode||err.code||'output_validation');
      }
    }

    const practiceRefs=new Set(eligible.flatMap(item=>item.validRefs));
    const practiceSource=source.filter(s=>practiceRefs.has(s.ref));
    const practiceTerms=core.terms.filter(t=>practiceRefs.has(t.ref)).slice(0,20).map(({id:tid,original})=>({id:tid,original}));
    const practiceConcepts=eligible.slice(0,15).map(item=>({id:item.concept.id,title:item.concept.title.slice(0,250),sourceRefs:item.validRefs}));
    const avoid=(diagData?.questions??[]).map(q=>[q.passage,q.prompt].filter(Boolean).join(' — ').slice(0,450)).filter(Boolean).slice(-12);
    const practiceKey=JSON.stringify([ANALYSIS_CACHE_VERSION,'analyze_practice',material.title,c.subject,c.preferred,c.target,practiceSource,coreFingerprint]);
    activeCacheKeys.add(practiceKey);
    const cachedPractice=cacheEntries(material).find(x=>x?.key===practiceKey)?.result;
    const practiceHit=usableQuestionBatch(cachedPractice,core,source,{mode:'practice'})&&cachedPractice.completeness!=='partial'&&cachedPractice.degradation?.status!=='partial';
    let practiceData=practiceHit?cachedPractice:null;
    if(!practiceHit){
      onProgress(i+1,groups.length,'practice');
      try{
        const res=await runRequest(i+1,{operation:'analyze_practice',source:practiceSource,terms:practiceTerms,concepts:practiceConcepts,avoid});
        practiceData=res.data;
        if(!usableQuestionBatch(practiceData,core,source,{mode:'practice'}))throw new Error('The study server did not return usable learning aids (practice questions) for this excerpt. Try again.');
        const isPartialPractice=practiceData.completeness==='partial'||practiceData.degradation?.status==='partial';
        if(isPartialPractice){
          incompletePracticeChunks++;
          droppedPracticeQuestions+=Number(practiceData.degradation?.discardedQuestions||0);
          for(const r of practiceData.degradation?.reasons??[])practiceDegradedReasons.add(r);
          for(const m of practiceData.degradation?.missingModes??[])incompletePracticeModes.add(m);
        }else{
          writeCache(material,practiceKey,practiceData,minCacheLimit,activeCacheKeys);
        }
      }catch(err){
        if(!isStageValidationError(err))throw err;
        practiceData=null;
        missingPracticeChunks++;
        stageValidationReasons.add(err.validationCode||err.code||'output_validation');
      }
    }

    const prior=originalSections[i];
    const same=prior?.paragraphs.length===source.length&&source.every((p,j)=>prior.paragraphs[j].ref===p.ref&&prior.paragraphs[j].original===p.original);
    const sourceExcerpt={sectionId:same?prior.id:id()};
    const termMap=new Map(), conceptMap=new Map();
    for(const term of core.terms){
      const existing=[...c.terms,...result.terms].find(t=>t.original===term.original&&t.translation===term.translation&&t.ref===term.ref);
      const termId=existing?.id??id();termMap.set(term.id,termId);
      if(!existing) result.terms.push({...term,id:termId,materialId:material.id});
    }
    for(const concept of core.concepts)conceptMap.set(concept.id,id());
    for(const concept of core.concepts)result.concepts.push({...concept,id:conceptMap.get(concept.id),materialId:material.id,sourceExcerpt,termIds:concept.termIds.map(t=>termMap.get(t)),prerequisiteIds:concept.prerequisiteIds.map(x=>conceptMap.get(x))});
    result.sections.push({id:sourceExcerpt.sectionId,materialId:material.id,title:core.translations[0].title,ref:source[0].ref,paragraphs:source.map((p,j)=>({...p,translation:core.translations[j].translation,uncertainty:core.translations[j].uncertainty}))});
    result.objectives.push(...core.objectives);
    for(const q of [...(diagData?.questions??[]),...(practiceData?.questions??[])]){
      const key=itemKey(q);
      if(seenKeys.has(key))continue;
      seenKeys.add(key);
      result.questions.push({...normalizeQuestion(q),id:id(),materialId:material.id,sourceExcerpt,conceptId:conceptMap.get(q.conceptId),termIds:q.termIds.map(t=>termMap.get(t)),assessedTermIds:q.assessedTermIds.map(t=>termMap.get(t))});
    }
  }
  const tail=materialPacing.get(material);
  if(tail&&(tail.until||0)<=now()&&!tail.policyBlocked)materialPacing.delete(material);
  const hasMissingStages=missingDiagnosticChunks>0||missingPracticeChunks>0;
  const hasIncompletePractice=incompletePracticeChunks>0;
  result.completeness=partialChunks>0||hasMissingStages||hasIncompletePractice?'partial':'complete';
  if(partialChunks>0||emptyGlossaryChunks>0||hasMissingStages||hasIncompletePractice){
    result.analysisMeta={
      completeness:result.completeness,
      droppedTerms,
      keptTerms:result.terms.length,
      reasons:[...droppedReasons],
      emptyGlossaryChunks,
      totalChunks:groups.length,
      ...(hasMissingStages?{
        missingStages:{
          diagnostic:missingDiagnosticChunks,
          practice:missingPracticeChunks,
          reasons:[...stageValidationReasons],
        },
      }:{}),
      ...(hasIncompletePractice?{
        incompletePractice:{
          chunks:incompletePracticeChunks,
          droppedQuestions:droppedPracticeQuestions,
          missingModes:[...incompletePracticeModes],
          reasons:[...practiceDegradedReasons],
        },
      }:{}),
    };
  }
  return result;
}

const normConceptTitle=v=>(v??'').normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();

function pickReplacementSection(sections,refs=[]){
  for(const ref of refs){
    if(!ref)continue;
    const match=sections.find(s=>s.ref===ref||s.paragraphs?.some(p=>p.ref===ref));
    if(match)return match;
  }
  return sections[0]??null;
}

function remapSourceExcerpt(sourceExcerpt,sections,refs=[]){
  const target=pickReplacementSection(sections,[sourceExcerpt?.ref,...refs]);
  if(!target)return sourceExcerpt;
  const keepRef=sourceExcerpt?.ref&&(target.ref===sourceExcerpt.ref||target.paragraphs?.some(p=>p.ref===sourceExcerpt.ref));
  return keepRef?{sectionId:target.id,ref:sourceExcerpt.ref}:{sectionId:target.id};
}

export function applyMaterialAnalysis(course,material,result){
  if(!Array.isArray(course.sections))course.sections=[];
  if(!Array.isArray(course.concepts))course.concepts=[];
  if(!Array.isArray(course.terms))course.terms=[];
  if(!Array.isArray(course.questions))course.questions=[];
  const previousSections=course.sections.filter(s=>s.materialId===material.id);
  const newSectionIds=new Set(result.sections.map(s=>s.id));
  const removedSectionIds=new Set(previousSections.map(s=>s.id).filter(sid=>!newSectionIds.has(sid)));

  const first=course.sections.findIndex(s=>s.materialId===material.id);
  const before=course.sections.slice(0,first<0?course.sections.length:first);
  const after=first<0?[]:course.sections.slice(first).filter(s=>s.materialId!==material.id);
  course.sections=[...before,...result.sections,...after];

  const termIdMap=new Map();
  for(const term of result.terms??[]){
    const existing=course.terms.find(
      t=>t.id===term.id||(t.original===term.original&&t.translation===term.translation&&t.ref===term.ref),
    );
    if(existing){
      termIdMap.set(term.id,existing.id);
      if(!existing.materialId)existing.materialId=material.id;
    }else{
      termIdMap.set(term.id,term.id);
      course.terms.push({...term,materialId:term.materialId??material.id});
    }
  }
  const mapTermId=tid=>termIdMap.get(tid)??tid;

  const belongsToMaterial=item=>item?.materialId===material.id||Boolean(item?.sourceExcerpt?.sectionId&&removedSectionIds.has(item.sourceExcerpt.sectionId));
  const conceptIdMap=new Map();
  const matchedConceptIds=new Set();
  const pendingConcepts=[];
  for(const concept of result.concepts??[]){
    const titles=new Set([normConceptTitle(concept.preferredTitle),normConceptTitle(concept.title),normConceptTitle(concept.targetTitle)].filter(Boolean));
    const existing=course.concepts.find(c=>{
      if(matchedConceptIds.has(c.id))return false;
      if(c.id===concept.id)return true;
      if(!belongsToMaterial(c))return false;
      const existingTitles=[normConceptTitle(c.preferredTitle),normConceptTitle(c.title),normConceptTitle(c.targetTitle)].filter(Boolean);
      return existingTitles.some(t=>titles.has(t));
    });
    const remappedTermIds=(concept.termIds??[]).map(mapTermId);
    if(existing){
      matchedConceptIds.add(existing.id);
      conceptIdMap.set(concept.id,existing.id);
      existing.materialId=material.id;
      existing.title=concept.title;
      existing.preferredTitle=concept.preferredTitle;
      existing.targetTitle=concept.targetTitle;
      existing.definition=concept.definition;
      if(concept.sourceExcerpt)existing.sourceExcerpt={...concept.sourceExcerpt};
      existing.sourceRefs=[...new Set([...(existing.sourceRefs??[]),...(concept.sourceRefs??[])])];
      existing.termIds=[...new Set([...(existing.termIds??[]),...remappedTermIds])];
      pendingConcepts.push({target:existing,rawPrerequisites:concept.prerequisiteIds??[]});
    }else{
      conceptIdMap.set(concept.id,concept.id);
      const created={
        ...concept,
        materialId:concept.materialId??material.id,
        termIds:[...new Set(remappedTermIds)],
      };
      course.concepts.push(created);
      pendingConcepts.push({target:created,rawPrerequisites:concept.prerequisiteIds??[]});
    }
  }
  const mapConceptId=cid=>conceptIdMap.get(cid)??cid;
  for(const {target,rawPrerequisites} of pendingConcepts){
    const mappedPrereqs=rawPrerequisites.map(mapConceptId).filter(pid=>pid&&pid!==target.id);
    target.prerequisiteIds=[...new Set([...(target.prerequisiteIds??[]).map(mapConceptId).filter(pid=>pid&&pid!==target.id),...mappedPrereqs])];
  }

  for(const concept of course.concepts){
    if(concept.sourceExcerpt?.sectionId&&removedSectionIds.has(concept.sourceExcerpt.sectionId)){
      concept.sourceExcerpt=remapSourceExcerpt(concept.sourceExcerpt,result.sections,concept.sourceRefs??[]);
      if(!concept.materialId)concept.materialId=material.id;
    }
  }

  const existingKeys=new Map();
  for(const q of course.questions){
    if(q.sourceExcerpt?.sectionId&&removedSectionIds.has(q.sourceExcerpt.sectionId)){
      q.sourceExcerpt=remapSourceExcerpt(q.sourceExcerpt,result.sections,[q.ref]);
      if(!q.materialId)q.materialId=material.id;
    }
    if(q.conceptId&&conceptIdMap.has(q.conceptId))q.conceptId=mapConceptId(q.conceptId);
    if(belongsToMaterial(q)||newSectionIds.has(q.sourceExcerpt?.sectionId)){
      const key=itemKey(q);
      if(!existingKeys.has(key))existingKeys.set(key,q);
    }
  }
  for(const q of result.questions??[]){
    const mappedQ={
      ...q,
      materialId:q.materialId??material.id,
      conceptId:mapConceptId(q.conceptId),
      termIds:(q.termIds??[]).map(mapTermId),
      assessedTermIds:(q.assessedTermIds??[]).map(mapTermId),
    };
    const key=itemKey(mappedQ);
    const existing=existingKeys.get(key);
    if(existing){
      existing.materialId=mappedQ.materialId;
      if(mappedQ.sourceExcerpt)existing.sourceExcerpt={...mappedQ.sourceExcerpt};
      existing.conceptId=mappedQ.conceptId;
      existing.termIds=[...new Set([...(existing.termIds??[]),...mappedQ.termIds])];
      existing.assessedTermIds=[...new Set([...(existing.assessedTermIds??[]),...mappedQ.assessedTermIds])];
    }else{
      existingKeys.set(key,mappedQ);
      course.questions.push(mappedQ);
    }
  }

  course.objectives=[...new Set([...(course.objectives||[]),...(result.objectives||[])])];
  const droppedTerms=result?.analysisMeta?.droppedTerms??0;
  const missing=result?.analysisMeta?.missingStages;
  const incompletePractice=result?.analysisMeta?.incompletePractice;
  const hasMissingStages=Boolean((missing?.diagnostic??0)>0||(missing?.practice??0)>0);
  const hasIncompletePractice=Boolean((incompletePractice?.chunks??0)>0);
  const isPartial=result?.completeness==='partial'||droppedTerms>0||hasMissingStages||hasIncompletePractice;
  material.analysisStatus=isPartial?'partial':'complete';
  if(droppedTerms>0){
    material.analysisNote={
      droppedTerms,
      keptTerms:result.analysisMeta?.keptTerms??(result.terms?.length??0),
      reasons:[...(result.analysisMeta?.reasons??[])],
    };
  }else{
    delete material.analysisNote;
  }
  if(hasMissingStages){
    material.missingStages={
      diagnostic:(missing.diagnostic??0)>0,
      practice:(missing.practice??0)>0,
      diagnosticChunks:missing.diagnostic??0,
      practiceChunks:missing.practice??0,
      totalChunks:result.analysisMeta?.totalChunks??(result.sections?.length||1),
      ...(missing.reasons?.length?{reasons:[...missing.reasons]}:{}),
    };
  }else{
    delete material.missingStages;
  }
  if(hasIncompletePractice){
    material.incompletePractice={
      chunks:incompletePractice.chunks,
      droppedQuestions:incompletePractice.droppedQuestions??0,
      missingModes:[...(incompletePractice.missingModes??[])],
      reasons:[...(incompletePractice.reasons??[])],
    };
  }else{
    delete material.incompletePractice;
  }
  const hasTerms=(result.terms?.length??0)>0||course.terms.some(t=>t.materialId===material.id);
  material.glossaryEmpty=!hasTerms;
  material.processed=true;
  if(!hasMissingStages&&!hasIncompletePractice)delete material.analysisCache;
  return course;
}

function sectionPages(section,ref){
  const pages=section.paragraphs.map(p=>({ref:p.ref||section.ref,text:p.original}));
  return ref?pages.filter(p=>p.ref===ref):pages;
}
const firstChunk=pages=>chunkPages(pages)[0]||[];

export function questionContext(c,{sourceExcerpt,refs=[]}={}) {
  if(sourceExcerpt){
    const section=c.sections.find(s=>s.id===sourceExcerpt.sectionId);
    return {source:section?firstChunk(sectionPages(section,sourceExcerpt.ref)):[],sourceExcerpt};
  }
  // Older courses did not save the chunk ID. Resolve their display refs in course order,
  // keeping the excerpt in one section so new questions can refer to it exactly.
  for(const ref of refs.length?refs:[undefined])for(const section of c.sections){
    const source=firstChunk(sectionPages(section,ref));
    if(source.length)return {source,sourceExcerpt:{sectionId:section.id,...(ref?{ref}:{})}};
  }
  return {source:[]};
}
export function questionSource(c,ref){
  const {sourceExcerpt}=questionContext(c,{refs:ref?[ref]:[]});
  if(!sourceExcerpt)return [];
  const first=c.sections.find(s=>s.id===sourceExcerpt.sectionId);
  // Preserve the legacy first chunk for the same material, not similarly named imports.
  const sections=first.materialId?c.sections.filter(s=>s.materialId===first.materialId):[first];
  return firstChunk(sections.flatMap(s=>sectionPages(s,ref)));
}

export function feedbackPayload(c,q,answer,responseLanguage){
  const source=q.sourceExcerpt?questionContext(c,q).source:questionSource(c,q.ref);
  if(!source.length)throw new Error('The source excerpt for this question is unavailable.');
  const passage=q.passage?.trim().slice(0,2200).replace(/[\uD800-\uDBFF]$/u,'').trimEnd();
  return {operation:'feedback',source,prompt:q.prompt,expected:q.rubric?.expected??q.options[q.correctIndex],answer,
    ...(passage?{passage}:{}),...(q.rubric?{criteria:q.rubric.criteria}:{}),...(responseLanguage?{responseLanguage}:{})};
}

export function freshGeneratedQuestions(questions,previous,attempts,mode){
  if(!Array.isArray(questions)||!questions.length||!questions.every(q=>strings(q,'prompt','passage')))
    throw new Error('The study server did not return usable questions. Try again.');
  const seen=new Set([...previous.map(itemKey),...attempts.map(a=>a.itemKey).filter(Boolean)]);
  const fresh=questions.filter(q=>{const key=itemKey(q);if(seen.has(key))return false;seen.add(key);return true;});
  // Removing an item could break required diagnostic stages or the requested transfer mix.
  if(!fresh.length||(['diagnostic','transfer'].includes(mode)&&fresh.length!==questions.length))
    throw new Error('The AI repeated existing questions. Try generating again.');
  return fresh;
}

export function normalizeQuestion(q){
  const {evidenceType,transferMode,rubric,...rest}=q;
  return {...rest,...(evidenceType?{evidenceType}:{}),...(transferMode?{transferMode}:{}),...(rubric?{rubric}:{})};
}
