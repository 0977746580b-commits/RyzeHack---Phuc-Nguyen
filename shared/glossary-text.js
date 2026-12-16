export const glossaryKey = value => value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();

export const PARAGRAPH_BREAK=/\u2029|(?:\r\n|\r(?!\n)|\n|\u2028)(?:[^\S\r\n\u2028\u2029]*(?:\r\n|\r(?!\n)|\n|\u2028))+/u;
const TOKEN_PATTERN=/\s+|(?:[ᄀ-ᄒ][ᅡ-ᅵ][ᆨ-ᇂ]?|\P{M})\p{M}*|\p{M}+/gu;
const PUNCTUATION_MAP=new Map([
  ['‘',"'"],['’',"'"],['‛',"'"],['ʼ',"'"],['＇',"'"],
  ['“','"'],['”','"'],['„','"'],['‟','"'],['＂','"'],
  ['‐','-'],['‑','-'],['‒','-'],['–','-'],['—','-'],['―','-'],['－','-'],
  ['（','('],['）',')'],['［','['],['］',']'],['｛','{'],['｝','}'],
  ['：',':'],['；',';'],['，',','],['．','.'],['？','?'],['！','!'],['／','/'],
  ['·','・'],['‧','・'],['･','・'],
]);
const PAIRED_QUOTES=[['"','"'],["'","'"],['“','”'],['‘','’'],['«','»'],['‹','›'],['「','」'],['『','』']];
const PAIRED_BRACKETS=[['(',')'],['（','）'],['[',']'],['［','］'],['{','}'],['｛','｝'],['【','】'],['《','》'],['〈','〉']];
const UNSAFE_INNER_BRACKET=/[\p{S}+*/=<>^~|&%$@\\:;,.!?()\[\]{}（）［］｛｝\-‐‑‒–—―－]/u;
const TECH_GLUE=/^[+#_*\\=<>^~|&%$@−×÷±≤≥≠≈]/u;

function isHangulLV(cluster){
  if(cluster.length!==1)return false;
  const code=cluster.charCodeAt(0);
  return code>=0xAC00&&code<=0xD7A3&&(code-0xAC00)%28===0;
}

function isTrailingJamoCluster(cluster){
  const code=cluster.charCodeAt(0);
  return code>=0x11A8&&code<=0x11C2;
}

function splitClusters(source){
  const tokens=[];
  for(const match of source.matchAll(TOKEN_PATTERN)){
    const raw=match[0],start=match.index,end=start+raw.length;
    const prev=tokens.at(-1);
    if(prev&&isHangulLV(prev.raw)&&isTrailingJamoCluster(raw)){
      prev.raw+=raw;
      prev.end=end;
    }else tokens.push({raw,start,end});
  }
  return tokens;
}

function normalizeToken(token){
  if(/^\s/u.test(token))return PARAGRAPH_BREAK.test(token)?'\n\n':' ';
  let normalized='';
  for(const ch of token.normalize('NFC'))normalized+=PUNCTUATION_MAP.get(ch)??ch;
  return normalized.toLowerCase().normalize('NFC').replace(/ς/gu,'σ');
}

function normalizeWithOffsets(source){
  let text='';
  const starts=[],ends=[];
  for(const {raw,start,end} of splitClusters(source)){
    const unit=normalizeToken(raw);
    for(let i=0;i<unit.length;i++){starts.push(start);ends.push(end);}
    text+=unit;
  }
  return {text,starts,ends};
}

export function normalizeLookupText(value){
  return normalizeWithOffsets(String(value??'').trim()).text;
}

function unwrapPair(value,pairs){
  for(const [open,close] of pairs){
    if(value.length>open.length+close.length&&value.startsWith(open)&&value.endsWith(close)){
      return value.slice(open.length,-close.length).trim();
    }
  }
  return null;
}

function trimEdgePunctuation(value){
  let trimmed=value.trim().replace(/[,，、]+$/u,'').trim();
  const unquoted=unwrapPair(trimmed,PAIRED_QUOTES);
  if(unquoted!==null)trimmed=unquoted.replace(/[,，、]+$/u,'').trim();
  const unbracketed=unwrapPair(trimmed,PAIRED_BRACKETS);
  if(unbracketed!==null&&!UNSAFE_INNER_BRACKET.test(unbracketed))trimmed=unbracketed;
  return trimmed;
}

function isTokenBoundary(norm,pos){
  return pos===0||pos===norm.text.length||norm.starts[pos]!==norm.starts[pos-1];
}

function findNormIndexAtOffset(norm,origOffset){
  let lo=0,hi=norm.starts.length-1,found=-1;
  while(lo<=hi){
    const mid=(lo+hi)>>1;
    if(norm.starts[mid]>=origOffset){if(norm.starts[mid]===origOffset)found=mid;hi=mid-1;}
    else lo=mid+1;
  }
  return found;
}

function hasTechnicalCollision(norm,pos,end,normQuery){
  const prev=pos>0?norm.text[pos-1]:'',next=end<norm.text.length?norm.text[end]:'';
  const first=normQuery[0],last=normQuery[normQuery.length-1];
  if(TECH_GLUE.test(prev)||TECH_GLUE.test(next))return true;
  if(TECH_GLUE.test(first)&&/[\p{L}\p{N}]/u.test(prev))return true;
  if(TECH_GLUE.test(last)&&/[\p{L}\p{N}]/u.test(next))return true;
  if(prev==='.')return true;
  if(next==='.'){
    const afterDot=end+1<norm.text.length?norm.text[end+1]:'';
    if(/[\p{L}\p{N}.]/u.test(afterDot)||normQuery.includes('.'))return true;
  }
  if(last==='.'&&/[\p{L}\p{N}]/u.test(next))return true;
  if(norm.text.startsWith('::',end)||(pos>=2&&norm.text.startsWith('::',pos-2)))return true;
  return false;
}

function matchAtNormIndex(original,norm,pos,normQuery){
  const end=pos+normQuery.length;
  if(pos<0||end>norm.text.length||!isTokenBoundary(norm,pos)||!isTokenBoundary(norm,end)||!norm.text.startsWith(normQuery,pos))return null;
  if(hasTechnicalCollision(norm,pos,end,normQuery))return null;
  const offset=norm.starts[pos],origEnd=norm.ends[end-1];
  return {offset,term:original.slice(offset,origEnd)};
}

function findFirstNormMatch(original,norm,normQuery){
  let pos=0;
  while((pos=norm.text.indexOf(normQuery,pos))>=0){
    const hit=matchAtNormIndex(original,norm,pos,normQuery);
    if(hit)return hit;
    pos+=1;
  }
  return null;
}

function collectNormMatches(original,norm,normQuery,selectedOffset){
  const matches=[],seenOffsets=new Set();
  if(!normQuery||normQuery.includes('\n\n'))return matches;
  let pos=0;
  while((pos=norm.text.indexOf(normQuery,pos))>=0){
    const end=pos+normQuery.length;
    if(isTokenBoundary(norm,pos)&&isTokenBoundary(norm,end)){
      const offset=norm.starts[pos],origEnd=norm.ends[end-1];
      const isSelected=selectedOffset!==undefined&&offset===selectedOffset;
      if((isSelected||!hasTechnicalCollision(norm,pos,end,normQuery))&&!seenOffsets.has(offset)){
        seenOffsets.add(offset);
        matches.push({offset,term:original.slice(offset,origEnd)});
      }
    }
    pos+=1;
  }
  return matches;
}

export function findLookupOccurrences(original,query,selectedOffset){
  const requested=typeof query==='string'?query.trim():'';
  if(!requested||typeof original!=='string'||!original)return [];
  const norm=normalizeWithOffsets(original);
  const fullQuery=normalizeLookupText(requested);
  let matches=collectNormMatches(original,norm,fullQuery,selectedOffset);
  if(!matches.length){
    const stripped=trimEdgePunctuation(requested);
    if(stripped&&stripped!==requested&&/[\p{L}\p{N}]/u.test(stripped)){
      matches=collectNormMatches(original,norm,normalizeLookupText(stripped),selectedOffset);
    }
  }
  if(Number.isInteger(selectedOffset)&&selectedOffset>=0&&selectedOffset<original.length&&!matches.some(m=>m.offset===selectedOffset)){
    const slice=original.slice(selectedOffset,selectedOffset+requested.length);
    if(slice===requested){
      matches=[...matches,{offset:selectedOffset,term:slice}].sort((a,b)=>a.offset-b.offset);
    }
  }
  return matches;
}

export function findLookupMatch(original,query,selectedOffset){
  const requested=typeof query==='string'?query.trim():'';
  if(!requested||typeof original!=='string'||!original)return null;
  const hasExplicitOffset=selectedOffset!==undefined&&selectedOffset!==null;
  if(hasExplicitOffset&&(!Number.isInteger(selectedOffset)||selectedOffset<0||selectedOffset>=original.length))return null;
  const norm=normalizeWithOffsets(original);
  const fullQuery=normalizeLookupText(requested);
  if(!fullQuery||fullQuery.includes('\n\n'))return null;
  if(hasExplicitOffset){
    const offsetPos=findNormIndexAtOffset(norm,selectedOffset);
    if(offsetPos<0)return null;
    const selectedHit=matchAtNormIndex(original,norm,offsetPos,fullQuery);
    if(selectedHit)return selectedHit;
    const stripped=trimEdgePunctuation(requested);
    if(!stripped||stripped===requested||!/[\p{L}\p{N}]/u.test(stripped))return null;
    const strippedQuery=normalizeLookupText(stripped);
    if(!strippedQuery||strippedQuery.includes('\n\n'))return null;
    return matchAtNormIndex(original,norm,offsetPos,strippedQuery);
  }
  const fullHit=findFirstNormMatch(original,norm,fullQuery);
  if(fullHit)return fullHit;
  const stripped=trimEdgePunctuation(requested);
  if(!stripped||stripped===requested||!/[\p{L}\p{N}]/u.test(stripped))return null;
  const strippedQuery=normalizeLookupText(stripped);
  if(!strippedQuery||strippedQuery.includes('\n\n'))return null;
  return findFirstNormMatch(original,norm,strippedQuery);
}

// Keep exact original text and never split a Unicode pair at the excerpt boundary.
export function termExcerpt(text,term,offset=text.indexOf(term),max=2200){
  if(!term||offset<0||text.slice(offset,offset+term.length)!==term||term.length>max)return null;
  let start=Math.max(0,Math.min(offset-Math.floor((max-term.length)/2),text.length-max));
  let end=Math.min(text.length,start+max);
  if(/[\uDC00-\uDFFF]/u.test(text[start]??''))start++;
  if(/[\uD800-\uDBFF]/u.test(text[end-1]??''))end--;
  return {text:text.slice(start,end),offset:offset-start};
}

export function maskGlossaryTerm(context,term){
  // Reject repeated occurrences, including case variants, so the answer is not still visible.
  const normalized=glossaryKey(context),needle=glossaryKey(term),first=normalized.indexOf(needle);
  if(!needle||first<0||normalized.indexOf(needle,first+1)>=0)return null;
  const index=context.indexOf(term);
  if(index<0)return null;
  const remainder=context.slice(0,index)+context.slice(index+term.length);
  if([...remainder.matchAll(/\p{L}/gu)].length<12)return null;
  return {before:context.slice(0,index),after:context.slice(index+term.length)};
}
