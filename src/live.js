import { chunkPages, MODES } from './engine.js';
import { itemKey, STAGES } from './mastery.js';
import { id } from './store.js';
import { PARAGRAPH_BREAK } from '../shared/glossary-text.js';

export async function study(c, payload) {
  const timeoutMs=['lookup','vocabulary'].includes(payload?.operation)?40000:110000;
  const controller=typeof AbortController==='function'?new AbortController():null;
  const timer=controller?setTimeout(()=>controller.abort(),timeoutMs):null;
  try{
    const response=await fetch('/api/study',{method:'POST',headers:{'Content-Type':'application/json'},...(controller?{signal:controller.signal}:{}),body:JSON.stringify({subject:c.subject,preferred:c.preferred,target:c.target,consent:true,...payload})});
    const result=await response.json().catch(err=>{if(err?.name==='AbortError')throw err;return null;});
    if(!response.ok||!result) throw new Error(result?.error||'The study server did not return a result. Check your connection.');
    return result;
  }catch(err){
    if(err?.name==='AbortError')throw new Error('The AI request timed out. Try again.');
    if(err instanceof TypeError)throw new Error('Could not reach the study server. Check your connection and try again.');
    throw err;
  }finally{if(timer!==null)clearTimeout(timer);}
}
export function sourceChunks(material) {
  return chunkPages(material.pages.flatMap(p=>p.text.split(PARAGRAPH_BREAK).filter(t=>t.trim()).map(original=>({ref:`${material.title} · ${p.ref}`,text:original}))));
}
export function rawSections(material) {
  return sourceChunks(material).map((part,i)=>({id:id(),materialId:material.id,title:`${material.title} (${i+1})`,ref:part[0].ref,paragraphs:part.map(p=>({...p,translation:''}))}));
}
// Independent from course/backup versions. Bump when the server's analysis contract changes.
const ANALYSIS_CACHE_VERSION='analysis-v3';
const strings=(value,...keys)=>value&&keys.every(key=>typeof value[key]==='string');
const list=(value,check)=>Array.isArray(value)&&value.every(check);

// The server checks the full contract. Locally check the shape and links needed to safely
// apply a persisted batch without importing the server's schemas into the browser.
function usableAnalysis(data,source){
  if(!data||!list(data.translations,t=>strings(t,'title','translation','uncertainty'))||data.translations.length!==source.length||
    !list(data.objectives,value=>typeof value==='string')||!list(data.terms,t=>strings(t,'id','original','translation','definition','example','ref'))||
    !list(data.concepts,c=>strings(c,'id','title','preferredTitle','targetTitle','definition')))return false;
  const terms=new Set(data.terms.map(t=>t.id)),concepts=new Set(data.concepts.map(c=>c.id)),refs=new Set(source.map(p=>p.ref));
  return terms.size===data.terms.length&&concepts.size===data.concepts.length&&concepts.size>0&&
    data.terms.every(t=>t.original&&source.some(p=>p.ref===t.ref&&p.original.includes(t.original)))&&
    data.concepts.every(c=>list(c.sourceRefs,ref=>refs.has(ref))&&list(c.termIds,t=>terms.has(t))&&list(c.prerequisiteIds,id=>concepts.has(id)))&&
    list(data.questions,q=>strings(q,'mode','prompt','translatedPrompt','passage','translatedPassage','difficulty','explanation')&&refs.has(q.ref)&&concepts.has(q.conceptId)&&
      (q.mode==='diagnostic'||Object.hasOwn(MODES,q.mode))&&q.rubric===null&&q.transferMode===null&&(q.evidenceType===null||STAGES.includes(q.evidenceType))&&
      list(q.termIds,t=>terms.has(t))&&list(q.assessedTermIds,t=>q.termIds.includes(t))&&list(q.options,o=>typeof o==='string')&&q.options.length>=3&&q.options.length<=4&&
      list(q.translatedOptions,o=>typeof o==='string')&&q.translatedOptions.length===q.options.length&&Number.isInteger(q.correctIndex)&&q.correctIndex>=0&&q.correctIndex<q.options.length)&&data.questions.length>0;
}

export async function analyzeMaterial(c,material,onProgress) {
  const groups=sourceChunks(material);
  const originalSections=c.sections?.filter(s=>s.materialId===material.id)??[];
  const result={sections:[],concepts:[],terms:[],questions:[],objectives:[]};
  for(const [i,source] of groups.entries()) {
    onProgress(i+1,groups.length);
    const cacheInput=JSON.stringify([ANALYSIS_CACHE_VERSION,material.title,c.subject,c.preferred,c.target,source]);
    const cache=Array.isArray(material.analysisCache)?material.analysisCache:[];
    const hit=cache.find(x=>x?.key===cacheInput)?.result;
    const cached=usableAnalysis(hit,source);
    const data=cached?hit:await study(c,{operation:'analyze',source});
    if(!cached&&!usableAnalysis(data,source))throw new Error('The study server did not return usable learning aids for this excerpt. Try again.');
    const prior=originalSections[i];
    const same=prior?.paragraphs.length===source.length&&source.every((p,j)=>prior.paragraphs[j].ref===p.ref&&prior.paragraphs[j].original===p.original);
    const sourceExcerpt={sectionId:same?prior.id:id()};
    const termMap=new Map(), conceptMap=new Map();
    for(const term of data.terms){
      const existing=[...c.terms,...result.terms].find(t=>t.original===term.original&&t.translation===term.translation&&t.ref===term.ref);
      const termId=existing?.id??id();termMap.set(term.id,termId);
      if(!existing) result.terms.push({...term,id:termId,materialId:material.id});
    }
    for(const concept of data.concepts)conceptMap.set(concept.id,id());
    for(const concept of data.concepts)result.concepts.push({...concept,id:conceptMap.get(concept.id),materialId:material.id,sourceExcerpt,termIds:concept.termIds.map(t=>termMap.get(t)),prerequisiteIds:concept.prerequisiteIds.map(x=>conceptMap.get(x))});
    result.sections.push({id:sourceExcerpt.sectionId,materialId:material.id,title:data.translations[0].title,ref:source[0].ref,paragraphs:source.map((p,j)=>({...p,translation:data.translations[j].translation,uncertainty:data.translations[j].uncertainty}))});
    result.objectives.push(...data.objectives);
    result.questions.push(...data.questions.map(q=>({...normalizeQuestion(q),id:id(),materialId:material.id,sourceExcerpt,conceptId:conceptMap.get(q.conceptId),termIds:q.termIds.map(t=>termMap.get(t)),assessedTermIds:q.assessedTermIds.map(t=>termMap.get(t))})));
    if(!cached)material.analysisCache=[...cache.filter(x=>x?.key&&x.key!==cacheInput),{key:cacheInput,result:data}].slice(-6);
  }
  return result;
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
