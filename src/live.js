import { chunkPages } from './engine.js';
import { id } from './store.js';

export async function study(c, payload) {
  const accessCode = globalThis.sessionStorage?.getItem('acadelingo-live-code') || undefined;
  const response=await fetch('/api/study',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({subject:c.subject,preferred:c.preferred,target:c.target,consent:true,accessCode,...payload})});
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result) throw new Error(result?.error||'The study server did not return a result. Check your connection.');
  return result;
}
export function sourceChunks(material) {
  return chunkPages(material.pages.flatMap(p=>p.text.split(/\n\s*\n/u).filter(t=>t.trim()).map(original=>({ref:`${material.title} · ${p.ref}`,text:original}))));
}
export function rawSections(material) {
  return sourceChunks(material).map((part,i)=>({id:id(),materialId:material.id,title:`${material.title} (${i+1})`,ref:part[0].ref,paragraphs:part.map(p=>({...p,translation:''}))}));
}
export async function analyzeMaterial(c,material,onProgress) {
  const groups=sourceChunks(material);
  const result={sections:[],concepts:[],terms:[],questions:[],objectives:[]};
  for(const [i,source] of groups.entries()) {
    onProgress(i+1,groups.length);
    // Reuse previously validated content locally for this source and language context.
    const cacheInput=JSON.stringify(['dual-mastery-2',material.title,c.subject,c.preferred,c.target,source]);
    const cached=material.analysisCache?.find(x=>x.key===cacheInput)?.result;
    const data=cached??await study(c,{operation:'analyze',source});
    material.analysisCache??=[];
    if(!cached){material.analysisCache.push({key:cacheInput,result:data}); material.analysisCache=material.analysisCache.slice(-6);}
    const termMap=new Map(), conceptMap=new Map();
    for(const term of data.terms){
      const existing=[...c.terms,...result.terms].find(t=>t.original===term.original&&t.translation===term.translation&&t.ref===term.ref);
      const termId=existing?.id??id();termMap.set(term.id,termId);
      if(!existing) result.terms.push({...term,id:termId,materialId:material.id});
    }
    for(const concept of data.concepts)conceptMap.set(concept.id,id());
    for(const concept of data.concepts)result.concepts.push({...concept,id:conceptMap.get(concept.id),materialId:material.id,termIds:(concept.termIds||[]).map(t=>termMap.get(t)),prerequisiteIds:(concept.prerequisiteIds||[]).map(x=>conceptMap.get(x))});
    result.sections.push({id:id(),materialId:material.id,title:data.translations[0].title,ref:source[0].ref,paragraphs:source.map((p,j)=>({...p,translation:data.translations[j].translation,uncertainty:data.translations[j].uncertainty}))});
    result.objectives.push(...data.objectives);
    result.questions.push(...data.questions.map(q=>({...normalizeQuestion(q),id:id(),materialId:material.id,conceptId:conceptMap.get(q.conceptId),termIds:q.termIds.map(t=>termMap.get(t)),assessedTermIds:(q.assessedTermIds||[]).map(t=>termMap.get(t)).filter(Boolean)})));
  }
  return result;
}
export function questionSource(c,ref) {
  const pages=c.sections.flatMap(s=>s.paragraphs.map(p=>({ref:p.ref||s.ref,text:p.original})));
  return chunkPages(ref?pages.filter(p=>p.ref===ref):pages)[0]||[];
}

export function normalizeQuestion(q){
  const {evidenceType,transferMode,rubric,...rest}=q;
  return {...rest,...(evidenceType?{evidenceType}:{}),...(transferMode?{transferMode}:{}),...(rubric?{rubric}:{})};
}
