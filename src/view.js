import {MIN_EVIDENCE,metrics,termRecord} from './engine.js';
let icons={};
try{icons=import.meta.glob('./icons/*.svg',{eager:true,query:'?raw',import:'default'});}catch{icons={};}
export const icon = name => icons[`./icons/${name}.svg`]?.replace('<svg','<svg aria-hidden="true" focusable="false"')||'';
export const e = value => String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export const pct = num => num===null?'—':`${Math.round(num*100)}%`;
export const metricPct = (ratio, n, short=false) => n>=MIN_EVIDENCE?pct(ratio):n>0?(short?'Insufficient':'Insufficient evidence'):'—';
export const date = at => at ? new Date(at).toLocaleDateString('en',{month:'short',day:'numeric'}) : '—';
const languages = {'English':'en','Vietnamese':'vi','Japanese':'ja','French':'fr','Spanish':'es','German':'de','Korean':'ko','Arabic':'ar','Hebrew':'he','Hindi':'hi','Persian':'fa','Urdu':'ur','Italian':'it','Portuguese':'pt','Russian':'ru','Ukrainian':'uk','Turkish':'tr','Indonesian':'id','Chinese':'zh','Simplified Chinese':'zh-Hans','Traditional Chinese':'zh-Hant','Mandarin Chinese':'zh','Thai':'th','Dutch':'nl','Polish':'pl','Greek':'el','Swahili':'sw','Bengali':'bn','Malay':'ms','Tamil':'ta','Tagalog':'fil','Romanian':'ro','Finnish':'fi','Amharic':'am','Swedish':'sv','Czech':'cs','Norwegian':'no','Danish':'da','Catalan':'ca'};
export const langOptions = Object.keys(languages).sort().map(l=>`<option value="${e(l)}">`).join('');
export function language(value) {
  const v=value.trim();
  if (languages[v]) return languages[v];
  const match=Object.keys(languages).find(k=>k.toLowerCase()===v.toLowerCase());
  if(match) return languages[match];
  const code=v.match(/(?:^|\()([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)(?:$|\))/)?.[1];
  if(code) try {return Intl.getCanonicalLocales(code)[0];} catch {return '';}
  return '';
}
export const lang = value => `dir="auto"${language(value)?` lang="${e(language(value))}"`:''}`;
export const status = t => {const s=termRecord(t).status;return `<span class="tag ${s==='Independent'?'good':s==='Needs support'?'warn':''}">${e(s)}</span>`;};
export const empty = (glyph,title,desc,cta='') => `<div class="empty"><span class="tile-icon">${icon(glyph)}</span><h3>${e(title)}</h3><p>${e(desc)}</p>${cta}</div>`;
export const act = (action,label,style='secondary',glyph='',attrs='') => `<button type="button" class="btn ${style}" data-do="${action}" ${attrs}>${glyph?icon(glyph):''}${e(label)}</button>`;
export const pair = c => `<span class="pair">${e(c.preferred)} <span aria-label="to">→</span> ${e(c.target)}</span>`;
export const courseOption = (c,v) => `<option value="${e(c.id)}" ${c.id===v?'selected':''}>${e(c.name)}</option>`;
export const label = (title,sub='',action='') => `<div class="section-head"><div><h2>${e(title)}</h2>${sub?`<p>${e(sub)}</p>`:''}</div>${action}</div>`;
export const groupSessions = attempts => [...Map.groupBy(attempts,a=>a.session).values()].sort((a,b)=>a[0].at-b[0].at);
export function trend(attempts) {
  const points=groupSessions(attempts).slice(-8).map(group=>({at:group[0].at,...metrics(group)}));
  if(!points.length) return empty('chart-no-axes-combined','Your progress starts here','Complete a diagnostic or practice round to plot your first result.');
  const x=i=> points.length===1?326:55+i*542/(points.length-1), y=v=>134-v*103;
  const styles=[['independent','Unassisted target accuracy','solid','independentN'],['reliance','Translation reliance','dashed','relianceN']];
  const paths=styles.map(([key,label,style,nKey])=>{
    let d='';let previous=false;
    points.forEach((p,i)=>{if(p[key]===null||!p.sufficient[key]){previous=false;return;}d+=`${previous?'L':'M'}${x(i)} ${y(p[key])} `;previous=true;});
    return `<g class="series ${style}"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" ${style==='dashed'?'stroke-dasharray="5 4"':''}/>${points.map((p,i)=>p[key]===null||!p.sufficient[key]?'':`<g><title>Session ${i+1} · ${label}: ${pct(p[key])} (${p[nKey]} eligible)</title><circle cx="${x(i)}" cy="${y(p[key])}" r="11" fill="transparent"/><circle cx="${x(i)}" cy="${y(p[key])}" r="4" fill="${style==='dashed'?'#FBF1DE':'currentColor'}" stroke="${style==='dashed'?'currentColor':'#FBF1DE'}" stroke-width="2"/></g>`).join('')}</g>`;
  }).join('');
  const hasLow=points.some(p=>(p.independentN>0&&!p.sufficient.independent)||(p.relianceN>0&&!p.sufficient.reliance));
  return `<div class="chart-key">${styles.map(([,l,s])=>`<span><i class="series ${s}"></i>${l}</span>`).join('')}</div><svg class="trend" viewBox="0 0 645 167" role="img" aria-label="Target-language learning trends by session. Numerical values and sample sizes are in the data table below.">${[0,.25,.5,.75,1].map(v=>`<path d="M55 ${y(v)}H597" stroke="var(--line)"/><text x="3" y="${y(v)+4}">${pct(v)}</text>`).join('')}${paths}${points.map((p,i)=>`<text x="${x(i)}" y="158" text-anchor="middle">${i+1}</text>`).join('')}</svg>${hasLow?'<p class="muted">Session lines appear once a session has at least 2 eligible target-language attempts; earlier sessions are listed in the table below.</p>':''}<details class="chart-table"><summary>View data table</summary><div class="table-wrap"><table><thead><tr><th>Session</th><th>Date</th><th>Unassisted target accuracy</th><th>Translation reliance</th><th>Concept accuracy (preferred)</th><th>Repeats</th></tr></thead><tbody>${points.map((p,i)=>`<tr><th scope="row">${i+1}</th><td>${date(p.at)}</td><td>${metricPct(p.independent,p.independentN,true)} (n=${p.independentN})</td><td>${metricPct(p.reliance,p.relianceN,true)} (n=${p.relianceN})</td><td>${metricPct(p.conceptAccuracy,p.conceptN,true)} (n=${p.conceptN})</td><td>${p.repeatedN}</td></tr>`).join('')}</tbody></table></div></details>`;
}
