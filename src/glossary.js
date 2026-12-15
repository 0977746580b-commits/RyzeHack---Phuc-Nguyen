import {findLookupMatch,glossaryKey,maskGlossaryTerm,termExcerpt} from '../shared/glossary-text.js';

export const GLOSSARY_LIMIT=80;
export const REVIEW_STATUS=['Need practice','Understood'];
const text=(s,max,empty=false)=>typeof s==='string'&&s.length<=max&&(empty||Boolean(s.trim()));
const within=(n,max)=>Number.isInteger(n)&&n>=0&&n<=max;
const nonnegative=n=>Number.isFinite(n)&&n>=0;

function domToOriginalOffsets(original){
  const map=[0];
  for(let i=0;i<original.length;i++){
    if(original[i]==='\r'&&original[i+1]==='\n')i++;
    map.push(i+1);
  }
  return map;
}

export function readerSelection(selection,layer,original){
  if(!selection||selection.isCollapsed||selection.rangeCount!==1||!layer)return null;
  const range=selection.getRangeAt(0);
  const inDecoration=node=>(node.nodeType===1?node:node.parentElement)?.closest('[data-lookup-decoration]');
  if(!layer.contains(range.startContainer)||!layer.contains(range.endContainer)||inDecoration(range.startContainer)||inDecoration(range.endContainer))return null;
  const copyText=r=>{
    const contents=r.cloneContents();
    for(const el of contents.querySelectorAll('[data-lookup-decoration]'))el.remove();
    return contents.textContent;
  };
  const prefix=layer.ownerDocument.createRange();
  prefix.selectNodeContents(layer);
  const domText=copyText(prefix),crlf=domText!==original;
  if(crlf&&domText!==original.replace(/\r\n?/gu,'\n'))return null;
  prefix.setEnd(range.startContainer,range.startOffset);
  const raw=copyText(range),domStart=copyText(prefix).length,domEnd=domStart+raw.length;
  const lead=raw.length-raw.trimStart().length,trail=raw.length-raw.trimEnd().length;
  if(domStart+lead>=domEnd-trail)return null;
  const map=crlf?domToOriginalOffsets(original):null;
  const offset=map?map[domStart+lead]:domStart+lead,end=map?map[domEnd-trail]:domEnd-trail;
  const term=original.slice(offset,end);
  const match=text(term,120)?findLookupMatch(original,term,offset):null;
  return match&&match.offset===offset&&match.term===term?{term,offset}:null;
}

export function lookupContext(course,section,paragraphIndex,query,selectedOffset){
  const paragraph=section?.paragraphs[paragraphIndex],requested=typeof query==='string'?query.trim():'';
  if(!paragraph||!text(requested,120))return null;
  const original=paragraph.original;
  const match=findLookupMatch(original,requested,selectedOffset);
  if(!match||!text(match.term,120))return null;
  const {term,offset}=match,excerpt=termExcerpt(original,term,offset);
  if(!excerpt)return null;
  const materialId=section.materialId??null,sourceRef=paragraph.ref||section.ref;
  const sourceTitle=(course.materials.find(x=>x.id===materialId)?.title||section.title||'Course reading').slice(0,160);
  const segmentId=`${section.id}:${paragraphIndex}`;
  return {source:{sectionId:section.id,materialId,paragraphIndex,offset,excerptStart:offset-excerpt.offset,ref:sourceRef.trim().slice(0,250).trimEnd(),title:sourceTitle,segmentId},
    request:{operation:'lookup',term,context:excerpt.text,termOffset:excerpt.offset,segmentId,sourceTitle,sourceRef:sourceRef.trim().slice(0,250).trimEnd()}};
}

const lookupClientIssue=(ruleId,field,category='client_shape')=>({ruleId,field,category});
function lookupStringIssue(value,max,field,empty=false){
  if(typeof value!=='string')return lookupClientIssue('lookup_client_field_type',field);
  if(value.length>max)return lookupClientIssue('lookup_client_field_too_long',field);
  if(!empty&&!value.trim())return lookupClientIssue('lookup_client_field_required',field);
}
function lookupShapeIssue(value){
  if(!value)return lookupClientIssue('lookup_client_missing_response','response');
  for(const [field,max] of [['term',120],['originalLanguage',100],['originalContext',2200]]){
    const issue=lookupStringIssue(value[field],max,field);
    if(issue)return issue;
  }
  if(!value.originalContext.includes(value.term))return lookupClientIssue('lookup_client_term_not_in_context','term','client_grounding');
  if(!['general','academic','ambiguous'].includes(value.sense))return lookupClientIssue('lookup_client_invalid_sense','sense');
  for(const [field,max,empty] of [['equivalent',180,value.sense==='ambiguous'],['meaning',650],['explanation',1000]]){
    const issue=lookupStringIssue(value[field],max,field,empty);
    if(issue)return issue;
  }
  if(!Array.isArray(value.relatedTerms))return lookupClientIssue('lookup_client_field_type','relatedTerms');
  if(value.relatedTerms.length>4)return lookupClientIssue('lookup_client_related_count','relatedTerms');
  for(let i=0;i<value.relatedTerms.length;i++){
    if(!(i in value.relatedTerms))continue; // Keep the saved-entry shape check's Array.every semantics.
    const term=value.relatedTerms[i],issue=lookupStringIssue(term,120,'relatedTerms');
    if(issue)return issue;
    if(!value.originalContext.includes(term))return lookupClientIssue('lookup_client_related_not_in_context','relatedTerms','client_grounding');
  }
}
const lookupShape=value=>!lookupShapeIssue(value);
function lookupResponseIssue(result,request,language){
  const shapeIssue=lookupShapeIssue(result);
  if(shapeIssue)return shapeIssue;
  for(const [field,expected] of [['term',request.term],['originalLanguage',language.trim()],['originalContext',request.context],['segmentId',request.segmentId],['sourceRef',request.sourceRef]])
    if(result[field]!==expected)return lookupClientIssue('lookup_client_echo_mismatch',field,'client_grounding');
}
export function checkedLookup(result,request,language){
  const issue=lookupResponseIssue(result,request,language);
  if(issue)throw new Error('The study server did not return a usable definition for this excerpt.',{cause:issue});
  const {term,originalLanguage,originalContext,equivalent,meaning,explanation,sense,relatedTerms}=result;
  return {term,originalLanguage,originalContext,equivalent,meaning,explanation,sense,relatedTerms};
}

export function memoizedStudy(limit=32){
  const pending=new Map(),cached=new Map();
  let generation=0;
  // Only fulfilled and validated values reach the bounded success cache.
  return {has:key=>cached.has(key),clear(){generation++;pending.clear();cached.clear();},get(key,load){
    if(cached.has(key))return Promise.resolve(cached.get(key));
    if(!pending.has(key)){
      const started=generation;
      pending.set(key,Promise.resolve().then(load).then(value=>{
        if(generation===started){
          cached.set(key,value);
          if(cached.size>limit)cached.delete(cached.keys().next().value);
        }
        return value;
      }).finally(()=>{if(generation===started)pending.delete(key);}));
    }
    return pending.get(key);
  }};
}
export const lookupKey=(course,request)=>JSON.stringify([course.id,course.subject,course.target,request]);

export function resolveGlossarySource(course,entry){
  const s=entry.source;
  const same=(section,i)=>{
    const p=section.paragraphs[i];
    return p&&(section.materialId??null)===s.materialId&&(p.ref||section.ref).trim().slice(0,250).trimEnd()===s.ref&&
      p.original.slice(s.excerptStart,s.excerptStart+entry.originalContext.length)===entry.originalContext&&
      p.original.slice(s.offset,s.offset+entry.term.length)===entry.term;
  };
  const exact=course.sections.find(section=>section.id===s.sectionId);
  if(exact&&same(exact,s.paragraphIndex))return {section:exact,paragraphIndex:s.paragraphIndex};
  // Old or reprojected imports can be relinked only if there is one exact match in the same document.
  if(!s.materialId)return null;
  const matches=course.sections.flatMap(section=>section.materialId===s.materialId?section.paragraphs.flatMap((p,i)=>same(section,i)?[{section,paragraphIndex:i}]:[]):[]);
  return matches.length===1?matches[0]:null;
}

function linkedConcepts(course,source,term){
  const terms=new Set(course.terms.filter(t=>glossaryKey(t.original)===glossaryKey(term)&&t.ref===source.ref&&
    (!t.materialId||t.materialId===source.materialId)).map(t=>t.id));
  return course.concepts.filter(c=>c.termIds?.some(t=>terms.has(t))&&
    (c.sourceExcerpt?c.sourceExcerpt.sectionId===source.sectionId:c.sourceRefs?.includes(source.ref)&&
      (c.materialId?c.materialId===source.materialId:course.sections.filter(s=>s.ref===source.ref||s.paragraphs.some(p=>p.ref===source.ref)).length===1))).slice(0,15).map(c=>c.id);
}

export function glossaryConceptIds(course,entry){
  const found=resolveGlossarySource(course,entry);
  return found?linkedConcepts(course,{...entry.source,sectionId:found.section.id},entry.term):[];
}

export function savedLookup(course,result,source){
  return (course.glossary??[]).find(entry=>{
    if(glossaryKey(entry.term)!==glossaryKey(result.term)||entry.source.offset!==source.offset||entry.source.materialId!==source.materialId)return false;
    const found=resolveGlossarySource(course,entry);
    return found?.section.id===source.sectionId&&found.paragraphIndex===source.paragraphIndex;
  });
}
export function addGlossaryEntry(course,result,source,id,now=Date.now()){
  const existing=savedLookup(course,result,source);
  if(existing)return {entry:existing,added:false};
  if((course.glossary?.length??0)>=GLOSSARY_LIMIT)throw new Error(`This course can hold ${GLOSSARY_LIMIT} saved entries. Remove an entry before saving another.`);
  const entry={...result,id,subject:course.subject.trim(),source:{...source},conceptIds:linkedConcepts(course,source,result.term),savedAt:now,status:'Need practice',reviewCount:0,lastReviewed:null};
  if(!validGlossaryEntry(entry)||!resolveGlossarySource(course,entry))throw new Error('The original excerpt is no longer available. Open the reading and look up the term again.');
  return {entry,added:true};
}

function validGlossaryEntry(e){
  if(!lookupShape(e)||(e.subject!==undefined&&!text(e.subject,120))||!text(e.id,160)||!REVIEW_STATUS.includes(e.status)||!nonnegative(e.savedAt)||!Number.isSafeInteger(e.reviewCount)||e.reviewCount<0||
    !(e.lastReviewed===null||nonnegative(e.lastReviewed))||!Array.isArray(e.conceptIds)||e.conceptIds.length>15||!e.conceptIds.every(id=>text(id,160)))return false;
  const s=e.source;
  return s&&text(s.sectionId,150)&&text(s.segmentId,160)&&text(s.title,160)&&text(s.ref,250)&&(s.materialId===null||text(s.materialId,160))&&
    within(s.paragraphIndex,10000)&&within(s.offset,18000)&&within(s.excerptStart,s.offset)&&e.originalContext.slice(s.offset-s.excerptStart,s.offset-s.excerptStart+e.term.length)===e.term;
}
export function validGlossary(entries){
  return Array.isArray(entries)&&entries.length<=GLOSSARY_LIMIT&&entries.every(validGlossaryEntry)&&new Set(entries.map(e=>e.id)).size===entries.length;
}
export function searchGlossary(entries,query){
  const q=glossaryKey(query);
  return entries.filter(e=>!q||[e.term,e.equivalent,e.meaning,e.subject??'',e.source.title].some(s=>glossaryKey(s).includes(q)));
}
export function reviewGlossary(entry,{status=entry.status,count=false,now=Date.now()}={}){
  return {...entry,status:REVIEW_STATUS.includes(status)?status:entry.status,reviewCount:entry.reviewCount+Number(count),lastReviewed:count?now:entry.lastReviewed};
}

export function practiceInputs(course){
  // Only saved, non-ambiguous definitions from this course; do not send learner IDs, dates or progress.
  const candidates=(course.glossary??[]).filter(e=>e.sense!=='ambiguous'&&e.equivalent&&(!e.subject||glossaryKey(e.subject)===glossaryKey(course.subject))&&resolveGlossarySource(course,e))
    .sort((a,b)=>Number(a.status==='Understood')-Number(b.status==='Understood')||(a.lastReviewed??0)-(b.lastReviewed??0));
  const selected=[],terms=new Set();
  for(const e of candidates){
    const key=glossaryKey(e.term);
    if(!terms.has(key)){selected.push(e);terms.add(key);}
    if(selected.length===8)break;
  }
  const byId=new Map(),entries=selected.map((entry,i)=>{
    const id=`g${i+1}`;
    byId.set(id,entry);
    const s=entry.source;
    const context=termExcerpt(entry.originalContext,entry.term,s.offset-s.excerptStart,900).text;
    return {id,term:entry.term,equivalent:entry.equivalent,meaning:entry.meaning,context};
  });
  const enough=entries.some(e=>maskGlossaryTerm(e.context,e.term))||(new Set(entries.map(e=>glossaryKey(e.meaning))).size>=3&&new Set(entries.map(e=>glossaryKey(e.equivalent))).size>=3);
  return {entries,byId,enough};
}

export function checkedPractice(result,{entries,byId},random=Math.random){
  if(!Array.isArray(result?.items)||result.items.length>3)throw new Error('The study server did not return usable exercises.');
  const seen=new Set();
  return result.items.map(q=>{
    const invalid=()=>{throw new Error('The study server returned an exercise outside this glossary.');};
    if(!q||!byId.has(q.entryId)||!['cloze','meaning'].includes(q.kind)||!Array.isArray(q.distractorIds))return invalid();
    const key=`${q.kind}:${q.entryId}`;
    if(seen.has(key))return invalid();
    seen.add(key);
    const entry=byId.get(q.entryId),current=entries.find(x=>x.id===q.entryId);
    if(q.kind==='cloze'){
      const mask=maskGlossaryTerm(current.context,entry.term);
      if(q.distractorIds.length||!mask)return invalid();
      return {kind:q.kind,entry,mask};
    }
    const options=[entry,...q.distractorIds.map(id=>byId.get(id))];
    if(options.length!==3||options.some(e=>!e)||['term','equivalent','meaning'].some(k=>new Set(options.map(e=>glossaryKey(e[k]))).size!==3))return invalid();
    for(let i=options.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[options[i],options[j]]=[options[j],options[i]];}
    return {kind:q.kind,entry,options};
  });
}
