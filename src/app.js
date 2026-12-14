import './styles.css';
import {blank,load,save,id,validateBackup} from './store.js';
import {LEVELS,MODES,STATUSES,termRecord,supportFor,recordAttempt,metrics,diagnostic,isDue} from './engine.js';
import {act,courseOption,date,e,empty,groupSessions,icon,label,lang,langOptions,language,metricPct,pair,status,trend} from './view.js';
import {extractMaterial} from './material.js';
import {study,analyzeMaterial,rawSections,questionSource,normalizeQuestion} from './live.js';
import {demoCourses} from './demo.js';
import {upgradeDemo} from './demo-transition.js';
import {adaptiveTerm,conceptMap,diagnosticItems,evidenceSnapshot,freshQuestions,gradeWritten,itemKey,prioritized,TYPES,TRANSFER_MODES,THRESHOLDS,validThresholds} from './mastery.js';
import {masteryMap,pathCard,readinessView,transferPicker,transferSummary} from './path-view.js';

const app=document.querySelector('#app'), dialog=document.querySelector('#dialog'), notice=document.querySelector('#notice');
const nav={overview:['Overview','layout-grid'],courses:['My Courses','library-big'],diagnostic:['Diagnostic Lab','flask-conical'],path:['Learning Path','activity'],dictionary:['Academic Dictionary','book-open'],practice:['Practice Lab','book-marked'],progress:['Progress','chart-no-axes-combined'],settings:['Settings','settings']};
const templates=demoCourses();
let state=load(), view='overview', section=0, level=0, selectedTerm=null, revealed=new Set(), mode='terminology', run=null, navOpen=false, dict={query:'',course:'',subject:'',language:'',status:'',due:false}, progressCourse='', countedSections=new Set();
let notifyTimer, pathId='', guided=false, guidedDemo=false, demoOpenedBridge=false, demoOpenedFading=false, transferMode='application', transferWritten=false;
const mapFilters={gap:'',knowledge:'',language:''};
state.courses=state.courses.map(upgradeDemo);
const active=()=>state.courses.find(c=>c.id===state.active);
const byCourse=c=>state.attempts.filter(a=>a.courseId===c?.id);
const rowsFor=c=>c?conceptMap(c,byCourse(c),state.profile.mastery):[];
const chosenRow=(rows,key=pathId)=>rows.find(r=>r.id===key)||prioritized(rows)[0];
const pathScope=row=>`data-id="${e(row.id)}"`;
const currentQ=()=>run?.items[run.index];
const panelOpen=()=>matchMedia('(min-width: 791px)').matches?'open':'';
const available=()=>state.courses.length?`<label class="compact">Course<select data-change="active">${state.courses.map(c=>courseOption(c,state.active)).join('')}</select></label>`:'';
const noCourse=()=>empty('library-big','Create a course to begin','Use your own material, try a sample, or launch the guided walkthrough.',act('guided-demo','Try the Guided Demo','primary','arrow-right')+act('new-course','New course','secondary','plus')+act('demo','Explore samples'));
function notify(message) {notice.textContent=message;notice.classList.add('visible');clearTimeout(notifyTimer);notifyTimer=setTimeout(()=>notice.classList.remove('visible'),5500);}
function persist() {try{save(state);return true;}catch(err){notify(err.message);return false;}}
function heading(title,desc='',controls='') {return `<header class="page-head"><div><h1 tabindex="-1">${e(title)}</h1>${desc?`<p>${e(desc)}</p>`:''}</div>${controls}</header>`;}
function focusHeading(){document.querySelector('h1')?.focus({preventScroll:true});}
function go(next){view=next;navOpen=false;render();window.scrollTo(0,0);focusHeading();}
function choose(courseId){if(state.active!==courseId){state.active=courseId;pathId='';guided=false;guidedDemo=false;demoOpenedBridge=false;demoOpenedFading=false;section=0;level=0;selectedTerm=null;revealed=new Set();run=null;persist();}}
function openReader(courseId){choose(courseId);if(active()) countSection();go('reader');}
function countSection(){
  const c=active(),s=c?.sections[section];if(!s||countedSections.has(s.id))return;
  countedSections.add(s.id);
  for(const t of c.terms) if(s.paragraphs.some(p=>p.original.includes(t.original))) {t.record=termRecord(t);t.record.encounters++;}
  persist();
}
function render(){
  const content={overview,courses,reader,diagnostic:assessment,path:learningPath,dictionary,practice:assessment,progress,settings}[view]||overview;
  app.innerHTML=`<div class="shell"><aside id="primary-nav" class="sidebar ${navOpen?'open':''}"><a class="wordmark" href="#overview" data-go="overview"><span class="brand-icon">${icon('languages')}</span><span>AcadeLingo<small>Study workspace</small></span></a><nav aria-label="Study workspace">${Object.entries(nav).map(([k,[name,glyph]])=>`<a href="#${k}" data-go="${k}" ${view===k||view==='reader'&&k==='courses'?'aria-current="page"':''}>${icon(glyph)}${name}</a>`).join('')}</nav><div class="sidebar-foot"><span class="tile-icon">${icon('globe')}</span><div><strong>Learn beyond language barriers</strong><small>Progress saved on this device</small></div></div></aside><div class="workspace"><header class="topbar"><div class="crumb"><button class="icon-btn menu-btn" type="button" data-do="menu" aria-expanded="${navOpen}" aria-controls="primary-nav" aria-label="Toggle navigation">${icon('menu')}</button><span>Workspace</span><span aria-hidden="true">${icon('chevron-right')}</span><strong>${view==='reader'?'Course reader':nav[view]?.[0]}</strong></div><button type="button" data-do="demo" class="top-demo">${icon('globe')}<span>Sample courses</span></button></header><main id="main" tabindex="-1" class="main ${view==='reader'?'wide':''}">${content()}</main></div></div>`;
}
function cards(coursesList){return `<div class="course-grid">${coursesList.map(c=>`<article class="course-card"><div class="card-top"><span class="tile-icon">${icon(c.subject.toLowerCase().includes('econom')?'activity':'book-open')}</span>${c.sample?'<span class="tag">Sample</span>':''}</div><p class="card-meta" dir="auto">${e(c.subject)}</p><h3 dir="auto">${e(c.name)}</h3><p dir="auto">${e(c.description||c.objective||'Your learning material and academic vocabulary.')}</p><div class="card-foot">${pair(c)}${act('read','Open course','text','arrow-up-right',`data-id="${e(c.id)}"`)}</div></article>`).join('')}</div>`;}
function statTiles(attempts,terms){
  const m=metrics(attempts);
  const need=n=>n===1?' · need 2+':'';
  const stats=[
    ['Target independent accuracy',metricPct(m.independent,m.independentN,true),`${m.independentCorrect}/${m.independentN} target unassisted first (n=${m.independentN})${need(m.independentN)}`,'activity'],
    ['Preferred concept accuracy',metricPct(m.conceptAccuracy,m.conceptN,true),`${m.conceptCorrect}/${m.conceptN} preferred-language first (n=${m.conceptN})${need(m.conceptN)}`,'flask-conical'],
    ['Target translation reliance',metricPct(m.reliance,m.relianceN,true),`${m.assistedFirstN}/${m.relianceN} eligible target first (n=${m.relianceN})${need(m.relianceN)}`,'languages'],
    ['Independent transfer',metricPct(m.transferAccuracy,m.transferN,true),`${m.transferCorrect}/${m.transferN} unassisted (n=${m.transferN}) · ${m.repeatedN} repeats`,'arrow-up-right'],
    ['Terms mastered',terms.filter(t=>termRecord(t).status==='Independent').length,`of ${terms.length} saved terms`,'book-open'],
    ['Review due',terms.filter(t=>isDue(t)).length,'Terms scheduled for today or earlier','clock-3']
  ];
  return `<div class="stats">${stats.map(([name,value,sub,g])=>`<article class="stat"><div>${icon(g)}<h3>${name}</h3></div><strong>${value}</strong><p>${sub}</p></article>`).join('')}</div>`;
}
function recent(attempts){const sessions=groupSessions(attempts).slice(-5).reverse();return sessions.length?`<ul class="session-list">${sessions.map(s=>`<li><div><strong>${e(s[0].mode==='diagnostic'?'Diagnostic Lab':MODES[s[0].mode]||'Practice')}</strong><small>${e(state.courses.find(c=>c.id===s[0].courseId)?.name||'Course')} · ${date(s[0].at)}</small></div><span>${s.filter(a=>a.correct).length}/${s.length} correct</span></li>`).join('')}</ul>`:'<p class="muted">No completed sessions yet.</p>';}
function guidedDemoPanel(c,row,rows){
  if(!guidedDemo||!c||!row)return '';
  const history=byCourse(c), fadedCount=c.terms.filter(t=>adaptiveTerm(t,rows)===4).length;
  const hasDiagnostic=row.history.some(a=>a.mode==='diagnostic');
  const hasGap=row.gap!=='Insufficient Evidence'||(row.knowledge.total>=2&&row.language.total>=2&&row.knowledge.sessions>=2&&row.language.sessions>=2);
  const hasPractice=history.some(a=>a.conceptId===row.id&&!['diagnostic','transfer'].includes(a.mode))||demoOpenedBridge;
  const hasFading=fadedCount>0||demoOpenedFading;
  const hasTransfer=row.transferHistory.length>0;
  const stage=!hasGap?1:!hasPractice?2:!hasFading?3:!hasTransfer?4:5;
  const stages=[
    ['1. Dual Mastery assessment','Checks conceptual understanding in your preferred language separately from target-language ability.',hasDiagnostic?`${row.knowledge.total} concept · ${row.language.total} target answers`:'Ready (0 answers recorded)'],
    ['2. Provisional Language Gap','Identifies whether difficulty comes from the concept, the language, or both once n≥2 distinct answers exist across rounds.',row.gap!=='Insufficient Evidence'?`Current classification: ${row.gap}`:hasGap?`Developing (${row.knowledge.status} / ${row.language.status})`:'Waiting for ≥2 answers per track'],
    ['3. Personalized Language Bridge','Focuses reading and terminology practice on the barrier identified, keeping the core concept clear.',demoOpenedBridge||hasPractice?'Bridge activity opened':'Next after diagnosis'],
    ['4. Progressive Language Fading','Fades inline term translations step-by-step only after unassisted target-language evidence.',`${fadedCount} of ${c.terms.length} terms faded`],
    ['5. Independent Transfer Test','Tests whether you can apply the concept to fresh target-language scenarios without translation help.',hasTransfer?`${row.transferHistory.length} transfer responses recorded`:'Unlocked after diagnostic evidence'],
  ];
  const nextAction=stage===1
    ?act('diagnose-concept','Start Stage 1: Dual Assessment','primary','flask-conical',pathScope(row))
    :stage===2
      ?act('continue-path',row.gap==='Knowledge Gap'?'Open Stage 3: Concept Review':'Open Stage 3: Language Bridge','primary','arrow-right',pathScope(row))
      :stage===3
        ?act('demo-adaptive','Try Stage 4: Adaptive Reader','primary','book-open',pathScope(row))
        :stage===4
          ?act('transfer-start','Run Stage 5: Independent Transfer','primary','arrow-right',pathScope(row))
          :act('progress','Review Progress Metrics','primary','chart-no-axes-combined');
  return `<section class="surface block demo-guide" aria-label="Guided Demo walkthrough">
    <div class="section-head"><div><p class="card-meta">Guided Demo · ${e(c.name)} · Live workspace (no prefilled progress)</p><h2>Experience the 5-stage learning loop</h2><p>Your recorded progress starts at zero and updates only from your real answers below.</p></div>${act('demo-close','Hide guide','text','x')}</div>
    <ol class="demo-steps">${stages.map(([title,desc,stateText],i)=>`<li class="demo-step ${i+1===stage?'current':''} ${i+1<stage?'done':''}"><strong>${e(title)}</strong><p>${e(desc)}</p><small>${e(stateText)}</small></li>`).join('')}</ol>
    <div class="actions">${nextAction}${stage>1&&stage<5?act('diagnose-concept','Run diagnostic round','secondary','flask-conical',pathScope(row)):''}${act('path','View Dual Mastery Map','secondary','activity')}</div>
    <details class="illustrative-box"><summary>Illustrative walkthrough (prepared example — separate from your recorded progress)</summary><p><strong>Example scenario only (nothing here is added to your metrics or mastery):</strong> Suppose a learner studying <em>Choice &amp; Opportunity Cost</em> answers preferred-language concept questions accurately (2/2 across 2 rounds) while needing terminology help or missing target-language items (0/2 unassisted).</p><ol><li><strong>Dual Mastery assessment:</strong> Preferred-language concept mastery rises to <em>Demonstrated</em>, while target-language mastery stays <em>Needs support</em>.</li><li><strong>Provisional Language Gap:</strong> Because the concept is clear in the preferred language but blocked in the target language, the system provisionally flags a <strong>Language Gap</strong>.</li><li><strong>Personalized Language Bridge:</strong> The reader highlights only the target-language terms linked to that concept, alongside short practice items.</li><li><strong>Progressive Language Fading:</strong> After distinct unassisted target-language answers across sessions, inline glosses for that specific term fade automatically while unrelated terms keep their help.</li><li><strong>Independent Transfer Test:</strong> Fresh target-language scenarios verify whether the learner can apply the concept without inline translations.</li></ol></details>
  </section>`;
}
function overview(){
  const c=active();const terms=state.courses.flatMap(x=>x.terms);const due=c?.terms.find(t=>isDue(t));
  return `${heading(state.profile.name?`Welcome, ${state.profile.name}`:'Your learning overview','Read across languages. Build the confidence to read on your own.',act('new-course','New course','primary','plus'))}
  <section class="feature"><div><p class="feature-kicker">Your study desk</p><h2>${c?'Pick up where you left off.':'Learn beyond language barriers.'}</h2><p>${c?`Continue ${e(c.name)} or walk through the five-stage Guided Demo to see Dual Mastery assessment, Language Bridge, fading, and transfer in action.`:'Separate conceptual understanding from target-language barriers. Start the 2-minute Guided Demo or create your own course.'}</p><div class="actions">${c?act('read','Continue learning','white','arrow-right',`data-id="${e(c.id)}"`):act('guided-demo','Try the Guided Demo','white','arrow-right')} ${c?act('guided-demo','Try the Guided Demo','ghost','flask-conical'):act('demo','Browse samples','ghost')} ${!c?act('new-course','Create a course','ghost'):''}</div></div><div class="feature-notes" aria-label="Core learning loop"><span><b>01</b> Dual Mastery assessment</span><span><b>02</b> Provisional Language Gap</span><span><b>03</b> Bridge, fading &amp; transfer</span></div></section>
  ${c&&guidedDemo?guidedDemoPanel(c,chosenRow(rowsFor(c)),rowsFor(c)):''}
  <section class="block">${label('Learning snapshot','Only activity completed in this browser is counted.',act('progress','View progress','text','arrow-up-right'))}${statTiles(state.attempts,terms)}</section>
  <div class="split block"><section class="surface">${label('Learning trends')}${trend(state.attempts)}</section><section class="surface">${label('Recommended next')}<div class="next-note"><span class="tile-icon">${icon(due?'clock-3':'flask-conical')}</span><h3>${due?'Review a due term':c?'Check your starting point':'Try the Guided Demo'}</h3><p>${due?`Practice ${e(due.original)} without seeing the translation first.`:c?'Try the Diagnostic Lab to see where support might help.':'Walk through Dual Mastery assessment, Language Bridge, fading, and transfer in under two minutes.'}</p>${due?act('review-term','Review term','secondary','arrow-right',`data-id="${e(due.id)}" data-course="${e(c.id)}"`):c?act('diagnostic','Open Diagnostic Lab','secondary','arrow-right'):act('guided-demo','Try the Guided Demo','secondary','arrow-right')}</div></section></div>
  <section class="block">${label('Active courses','Each course has its own source language and learning history.',act('courses','See all courses','text','arrow-up-right'))}${state.courses.length?cards(state.courses.slice(0,4)):'<p class="muted">No courses yet. Create one or try the Guided Demo.</p>'}</section><section class="block surface">${label('Recent sessions')}${recent(state.attempts)}</section>`;
}
function courses(){return `${heading('My Courses','Keep each subject, language pair, and source in its own workspace.',act('new-course','New course','primary','plus'))}${state.courses.length?cards(state.courses):noCourse()}<section class="block">${label('Sample library','Original reading material. Works without a live AI connection.')}${cards(templates)}</section>`;}
function renderParagraph(p,c,display,termLevels){
  if(display===1||display===4) return e(p.original);
  const list=c.terms.filter(t=>t.original && (display===3||(display===0?termLevels.get(t.id):supportFor(t))<4) && p.original.includes(t.original)).sort((a,b)=>b.original.length-a.original.length);
  if(!list.length)return e(p.original);
  const lookup=new Map(list.map(t=>[t.original,t]));
  const pat=new RegExp([...lookup.keys()].map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'gu');
  let html='',offset=0;const seen=new Set();
  for(const hit of p.original.matchAll(pat)){
    const t=lookup.get(hit[0]);const k=t.id;
    const auto=display===2||display===0&&termLevels.get(t.id)<=2;
    const show=auto&&!seen.has(k)||revealed.has(k)&&!seen.has(k);
    html+=e(p.original.slice(offset,hit.index))+`<button type="button" class="inline-term ${show?'glossed':''}" data-do="reader-term" data-id="${e(k)}" aria-label="${e(`${t.original}${show?`: ${t.translation}`:' — show term help'}`)}">${e(t.original)}</button>${show?` <bdi class="inline-gloss" ${lang(c.preferred)}>${e(t.translation)}</bdi>`:''}`;
    seen.add(k);offset=hit.index+hit[0].length;
  }
  return html+e(p.original.slice(offset));
}
function reader(){
  const c=active();if(!c)return `${heading('Course reader')}${noCourse()}`;
  const rows=rowsFor(c),row=chosenRow(rows),termLevels=new Map(c.terms.map(t=>[t.id,adaptiveTerm(t,rows)]));
  const s=c.sections[section];const relevant=c.terms.filter(t=>s?.paragraphs.some(p=>p.original.includes(t.original)));const term=c.terms.find(t=>t.id===selectedTerm);
  return `${heading(c.name,`${c.subject} · ${c.preferred} → ${c.target}${c.sample?' · Sample course':''}`,`<div class="actions">${c.sample?'':act('import-material','Add material','secondary','upload')}${act(c.sample?'remove-sample':'edit-course',c.sample?'Remove sample':'Edit course','secondary',c.sample?'x':'settings')}</div>`)}
  ${guidedDemoPanel(c,row,rows)}
  ${row?pathCard(c,row):''}
  ${guided&&row?`<section class="surface block guided-note"><h2>${row.route.name} activity</h2>${row.gap==='Language Gap'?'<p>Review the terms in a sentence, then try applying the concept without a glossary.</p>':`<p ${lang(c.preferred)}>${e(row.definition)}</p>`}${row.gap==='Language Gap'?`<ul class="bridge-terms">${c.terms.filter(t=>row.termIds.includes(t.id)).map(t=>`<li><strong ${lang(c.target)}>${e(t.original)}</strong> <bdi ${lang(c.preferred)}>${e(t.translation)}</bdi>${t.example?`<p ${lang(c.target)}>${e(t.example)}</p>`:''}</li>`).join('')}</ul>`:''}${act('path-check',row.gap==='Language Gap'?'Practice target-language terms':'Check concept understanding','secondary','book-marked',pathScope(row))}${act('transfer-setup','Choose a fresh transfer task','primary','arrow-right',pathScope(row))}</section>`:''}
  ${!s?empty('file-text','Add your first reading','Upload a text-based PDF or text file, or paste source notes.',act('import-material','Add material','primary','upload')):`<div class="reader-layout"><aside class="reader-nav surface"><details ${panelOpen()}><summary>Contents</summary><ol>${c.sections.map((x,i)=>`<li><button data-do="section" data-index="${i}" ${section===i?'aria-current="location"':''} dir="auto">${e(x.title)}</button></li>`).join('')}</ol></details><div class="reader-actions">${act('diagnostic','Run diagnostic','text','flask-conical')}${act('practice','Open practice','text','book-marked')}</div></aside>
  <article class="reading surface"><div class="reading-control"><span class="tag" dir="auto">${e(s.ref)}</span><label>Language support<select data-change="level">${LEVELS.map((l,i)=>`<option value="${i}" ${level===i?'selected':''}>${l}</option>`).join('')}</select></label></div><h2 dir="auto">${e(s.title)}</h2><p class="muted reading-mode">${['Support fades per term as you answer new questions independently. Switch to On demand or Full bilingual any time to request translation.','Read each original paragraph alongside its translation.','Show translations for key terms that are not independent yet.','Open a term only when you need a translation.','Original text only. Switch support modes any time.'][level]}</p>
  ${s.paragraphs.map(p=>`<div class="paragraph ${level===1?'bilingual':''}"><div>${p.ref&&p.ref!==s.ref?`<small class="muted" dir="auto">${e(p.ref)}</small>`:''}<p class="source-text" ${lang(c.target)}>${renderParagraph(p,c,level,termLevels)}</p></div>${level===1?`<div class="translated"><p ${lang(c.preferred)}>${e(p.translation||'Translation is not available for this material yet.')}</p>${p.uncertainty?`<small>Translation note: ${e(p.uncertainty)}</small>`:''}</div>`:''}</div>`).join('')}
  <div class="reading-end">${section>0?act('section','Previous section','secondary','',`data-index="${section-1}"`):''}${section<c.sections.length-1?act('section','Next section','secondary','arrow-right',`data-index="${section+1}"`):act('practice','Practice this course','primary','arrow-right')}</div></article>
  <aside class="reader-side surface"><details ${panelOpen()}><summary>Terminology</summary>${term?`<div class="term-focus"><h3 ${lang(c.target)}>${e(term.original)}</h3><p ${lang(c.preferred)}>${e(term.translation)} · ${e(term.definition)}</p>${status(term)}</div>`:''}${level===4?'<p class="muted">Switch support modes to see terminology.</p>':relevant.length?`<ul class="glossary-list">${relevant.filter(t=>level!==0||termLevels.get(t.id)<4).map(t=>`<li><button data-do="reader-term" data-id="${e(t.id)}" ${lang(c.target)}>${e(t.original)}</button>${status(t)}</li>`).join('')||'<li>All supported terms in this section are independent.</li>'}</ul>`:'<p class="muted">No saved terms in this section.</p>'}</details><p class="muted">${c.terms.filter(t=>termLevels.get(t.id)===4).length} of ${c.terms.length} terms independent</p></aside></div>`}
  ${readinessView(rows,byCourse(c))}${masteryMap(c,rows,mapFilters)}${transferPicker(c,row,transferMode,transferWritten,rows)}
  ${c.materials.length?`<details class="surface block material-list"><summary>Source material ${c.materials.length===1?'(1 item)':`(${c.materials.length} items)`}</summary>${c.materials.map(m=>`<div class="material-row"><div><strong dir="auto">${e(m.title)}</strong><small>${m.pages.length} text ${m.pages.length===1?'entry':'entries'} · ${c.sample?'Original sample':m.processed?'AI learning aids generated':'Original only'}</small></div>${!c.sample&&!m.processed?act('analyze','Generate learning aids','secondary','languages',`data-id="${e(m.id)}"`):''}</div>`).join('')}${c.objectives?.length?`<h3>Learning objectives</h3><ul>${c.objectives.map(o=>`<li ${lang(c.preferred)}>${e(o)}</li>`).join('')}</ul>`:''}</details>`:''}`;
}
function bankFor(c,wanted,termId){
  let pool=c.questions.filter(q=>q.mode===wanted);
  const practice=q=>!['diagnostic','transfer'].includes(q.mode);
  if(termId){
    const direct=c.questions.filter(q=>(q.assessedTermIds??q.termIds).includes(termId)&&practice(q));
    pool=direct.length?direct:c.questions.filter(q=>q.termIds.includes(termId)&&practice(q));
  }
  if(wanted==='review'&&!termId){const due=new Set(c.terms.filter(t=>isDue(t)||termRecord(t).status==='Needs support').map(t=>t.id));const targeted=c.questions.filter(q=>practice(q)&&(q.assessedTermIds??q.termIds).some(id=>due.has(id)));if(targeted.length)pool=targeted;}
  if(wanted==='diagnostic'){
    const counts=Map.groupBy(pool,q=>q.conceptId);
    pool=[...counts.values()].sort((a,b)=>b.length-a.length)[0]||[];
  }
  const seen=new Set(byCourse(c).map(a=>a.questionId));
  return [...pool].sort((a,b)=>Number(seen.has(a.id))-Number(seen.has(b.id))).slice(0,wanted==='diagnostic'?4:3);
}
function start(wanted,termId){
  const c=active(); if(!c) return;
  const items=bankFor(c,wanted,termId);
  if(!items.length){notify('No matching questions yet. Generate questions from your source or try a sample course.');return;}
  begin(c,wanted,items);
}
function begin(c,wanted,items,row){
  run={id:id(),courseId:c.id,mode:wanted,conceptId:row?.id,items,index:0,results:[],assistance:0,choice:null,done:false,feedback:'',draft:''};
  go(['diagnostic','transfer'].includes(wanted)?'diagnostic':'practice');focusQuestion();
}
function startDiagnostic(c,row){
  pathId=row.id;
  const items=diagnosticItems(c,byCourse(c),row.id);
  if(items.length){begin(c,'diagnostic',items,row);return;}
  if(c.sample){notify('No fresh diagnosis items remain for this sample concept. Choose another concept or try a transfer task.');return;}
  generateDialog(c,'diagnostic',row.id);
}
function startTransfer(c,row){
  pathId=row.id;
  if(!row.history.some(a=>a.skill===TYPES.preferred)||!row.history.some(a=>[TYPES.terminology,TYPES.comprehension,TYPES.application].includes(a.skill))){
    notify('Start with a preferred- and target-language assessment before taking the transfer test.');startDiagnostic(c,row);return;
  }
  const pool=freshQuestions(c,byCourse(c),row.id,q=>q.mode==='transfer'&&q.transferMode===transferMode);
  const items=pool.filter(q=>!q.rubric).slice(0,3);
  if(transferWritten&&pool.some(q=>q.rubric))items.splice(Math.min(2,items.length),1,pool.find(q=>q.rubric));
  if(items.length){begin(c,'transfer',items,row);return;}
  if(c.sample){notify('No fresh questions remain for this task. Try a different transfer task.');return;}
  generateDialog(c,'transfer',row.id,transferMode);
}
function generateDialog(c,wanted,concept='',task=''){
  aiDialog('Generate a fresh round','generate',c,`data-mode="${e(wanted)}" data-concept="${e(concept)}" data-task="${e(task)}"`,'Generate fresh questions grounded in an excerpt from this course.','Generate questions');
}
function focusQuestion(){document.querySelector('#question-heading')?.focus({preventScroll:true});}
function learningPath(){
  const c=active();if(!c)return heading('Learning Path')+noCourse();
  const rows=rowsFor(c),row=chosenRow(rows);
  return heading('Learning Path','Choose what to study next based on your concept and language evidence.',available())+guidedDemoPanel(c,row,rows)+pathCard(c,row)+transferPicker(c,row,transferMode,transferWritten,rows)+masteryMap(c,rows,mapFilters)+readinessView(rows,byCourse(c));
}
function assessment(){
  const c=active(),diag=view==='diagnostic';
  const transfer=run?.mode==='transfer',defer=diag||transfer;
  const title=diag?'Diagnostic Lab':'Practice Lab';
  let html=heading(title,diag?'Explore where language support might help. This is guidance, not a validated assessment.':'Try new questions before looking at the translation.',available());
  if(!c)return html+noCourse();
  const rows=rowsFor(c),row=chosenRow(rows,run?.conceptId||pathId);
  if(guidedDemo&&(!run||run.done))html+=guidedDemoPanel(c,row,rows);
  if(!run||run.courseId!==c.id||(['diagnostic','transfer'].includes(run.mode))!==diag){
    if(diag&&row)return html+pathCard(c,row)+transferPicker(c,row,transferMode,transferWritten,rows)+masteryMap(c,rows,mapFilters)+readinessView(rows,byCourse(c));
    const wanted=diag?'diagnostic':mode;const pool=bankFor(c,wanted);
    html+=diag?'':`<div class="mode-grid" aria-label="Practice modes">${Object.entries(MODES).map(([k,v])=>`<button data-do="mode" data-mode="${k}" aria-pressed="${k===mode}">${e(v)}</button>`).join('')}</div>`;
    return html+`<section class="surface lab-intro"><span class="tile-icon">${icon(diag?'flask-conical':'book-marked')}</span><h2>${e(diag?'Check your starting point':MODES[wanted])}</h2><p>${diag?'Try comparable questions. Reveal key terms first and the whole translation only if you need it.':'Answer in the target language first. If you request help, the attempt still counts as practice, not independent evidence.'}</p><p class="muted">${pool.length?`${pool.length} questions in this round. ${c.sample?'Original sample questions.':'Questions grounded in your source.'}`:'No questions are ready for this mode.'}</p><div class="actions">${pool.length?act('start','Start round','primary','arrow-right',`data-mode="${wanted}"`):''}${!c.sample&&c.sections.length&&c.concepts.length&&c.terms.length?act('generate','Generate new questions','secondary','languages',`data-mode="${wanted}"`):''}${!pool.length?act('read','Open course','secondary','book-open',`data-id="${e(c.id)}"`):''}</div></section>`+(!diag?transferPicker(c,row,transferMode,transferWritten,rows):'');
  }
  if(run.done){
    if((run.mode==='diagnostic'&&row)||transfer){
      return html+`<section class="surface lab-intro"><h2 id="question-heading" tabindex="-1">${transfer?'Cross-Language Transfer Report':'Diagnostic evidence'}</h2>${transfer?transferSummary(c,row,run.results,byCourse(c)):`<p><strong>${row.gap}</strong> is provisional. The map separates preferred-language concept evidence from target-language performance.</p>`}<ol class="result-list">${run.results.map((a,i)=>`<li><strong>${a.correct===null?'Uncertain':a.correct?'Correct':'Incorrect'} · ${e(a.language)} · ${['No help used','Terminology help','Full translation'][a.assistance]}${a.first?'':' · Repeat'}</strong><p ${lang(a.language)}>${e(a.question)}</p><p ${lang(c.preferred)}>${e(a.explanation||run.items[i]?.explanation)}</p></li>`).join('')}</ol><div class="actions">${act('end-run','Back to Diagnostic Lab','secondary')}${row?act('continue-path','Continue learning','primary','arrow-right',pathScope(row)):''}</div></section>`+pathCard(c,row)+masteryMap(c,rows,mapFilters)+readinessView(rows,byCourse(c));
    }
    const summary=diagnostic(run.results);const m=metrics(run.results);
    return html+`<section class="surface lab-intro"><span class="tile-icon">${icon('check')}</span><h2 id="question-heading" tabindex="-1">${diag?summary[0]:'Round complete'}</h2><p>${diag?summary[1]:`${run.results.filter(a=>a.correct).length} of ${run.results.length} correct. Target independent accuracy: ${metricPct(m.independent,m.independentN)} (n=${m.independentN}). Target translation reliance: ${metricPct(m.reliance,m.relianceN)} (n=${m.relianceN}).`}</p>${diag?`<p class="muted">Based on ${run.results.length} comparable items; guessing and prior knowledge can affect the result.</p>`:''}<ol class="result-list">${run.results.map((a,i)=>`<li><strong>${a.correct===null?'Uncertain':a.correct?'Correct':'Incorrect'} · ${['Independent','Terminology help','Full translation'][a.assistance]}${a.first?'':' · Repeat'}</strong><p ${lang(c.target)}>${e(a.question)}</p><p ${lang(c.preferred)}>${e(run.items[i].explanation)}</p></li>`).join('')}</ol><div class="actions">${act('end-run','Choose another round','secondary')}${act('read','Return to reading','primary','book-open',`data-id="${e(c.id)}"`)}</div></section>`;
  }
  const q=currentQ(), answered=run.results.length>run.index;
  const preferred=q.evidenceType===TYPES.preferred,promptLanguage=preferred?c.preferred:c.target;
  const draft=e(run.draft||'');
  const terms=q.termIds.map(key=>c.terms.find(t=>t.id===key)).filter(Boolean);
  return html+`<section class="surface question-card"><div class="question-meta"><span>Question ${run.index+1} of ${run.items.length}</span><span class="tag">${['Independent','Terminology help used','Full translation used'][run.assistance]}</span></div><progress aria-label="Questions completed" max="${run.items.length}" value="${run.results.length}"></progress>${q.passage?`<blockquote ${lang(q.manual?c.preferred:promptLanguage)}>${e(q.passage)}</blockquote>`:''}<h2 id="question-heading" tabindex="-1" ${lang(q.manual?'English':promptLanguage)}>${e(q.prompt)}</h2><p class="muted" dir="auto">${e(q.ref)} · ${e(q.difficulty)}</p>${diag?`<p class="muted">${preferred?'Concept check':transfer?TRANSFER_MODES[q.transferMode]:'Target-language check'} in <bdi>${e(promptLanguage)}</bdi></p>`:''}
  ${run.assistance>=1?`<div class="assist-note" role="status"><strong>Key terms</strong>${terms.length?`<ul>${terms.map(t=>`<li><bdi ${lang(c.target)}>${e(t.original)}</bdi>: <bdi ${lang(c.preferred)}>${e(t.translation)}</bdi></li>`).join('')}</ul>`:'<p>No glossary terms for this item. You can still reveal the question translation.</p>'}</div>`:''}
  ${run.assistance===2?`<div class="assist-note" ${lang(c.preferred)}>${q.translatedPassage?`<p>${e(q.translatedPassage)}</p>`:''}<p>${e(q.translatedPrompt)}</p></div>`:''}
  <form data-form="answer"><fieldset ${answered?'disabled':''}><legend class="sr-only">Choose one answer</legend><div class="answers">${q.rubric?`<label>Short answer<textarea name="typed" maxlength="1200" rows="3" required ${lang(promptLanguage)}>${draft}</textarea></label><p class="muted">If an answer can’t be evaluated reliably, it is marked uncertain and doesn’t affect mastery.</p>${!c.sample?`<label class="check"><input type="checkbox" name="consent"> Use AI rubric feedback if a local match isn’t found. This sends this answer, prompt and source excerpt to the configured provider.</label>`:''}`:q.manual?`<label>Original term<input name="typed" dir="auto" maxlength="250" value="${draft}" required ${lang(c.target)}></label>`:q.options.map((o,i)=>`<label class="answer ${answered&&run.choice===i?'chosen':''}"><input type="radio" name="choice" value="${i}" ${run.choice===i?'checked':''} required><span><span ${lang(promptLanguage)}>${e(o)}</span>${run.assistance===2?`<small ${lang(c.preferred)}>${e(q.translatedOptions[i])}</small>`:''}</span></label>`).join('')}</div></fieldset>
  ${answered?`<div id="answer-result" tabindex="-1" role="status" class="assist-note"><strong>${defer?'Response saved':run.results.at(-1).correct?'Correct':'Not quite'}</strong><p ${defer?'':lang(c.preferred)}>${defer?'You’ll see the evidence and explanations at the end of the round.':e(q.explanation)}</p></div>`:''}
  <div class="actions">${answered?act('next-question',run.index+1<run.items.length?'Next question':'See results','primary','arrow-right'):`<button type="submit" class="btn primary">Submit answer</button>${!preferred&&run.assistance<2?act('assist',run.assistance===0?'Show key terms':'Translate question','secondary','languages'):''}`}${act('end-run','Leave round','text')}</div></form>
  ${answered&&!defer&&!c.sample&&!q.manual&&!q.rubric?`<details class="written"><summary>Check a written explanation with AI</summary><p>Optional feedback only. This does not change your score.</p><form data-form="feedback"><label>In your own words<textarea name="answer" maxlength="1200" required></textarea></label>${consentLine()}<button class="btn secondary">Check explanation</button><p role="status" data-feedback ${lang(c.preferred)}>${e(run.feedback)}</p></form></details>`:''}</section>`;
}
function dictionary(){
  const all=state.courses.flatMap(c=>c.terms.map(t=>({c,t})));const q=dict.query.toLocaleLowerCase().trim();
  const entries=all.filter(({c,t})=>(!dict.course||c.id===dict.course)&&(!dict.subject||c.subject===dict.subject)&&(!dict.language||c.target===dict.language)&&(!dict.status||termRecord(t).status===dict.status)&&(!dict.due||isDue(t))&&(!q||[t.original,t.translation,t.definition].some(s=>s.toLocaleLowerCase().includes(q))));
  const filter=(k,name,values)=>`<label>${name}<select data-dict="${k}"><option value="">All</option>${[...new Set(values)].sort().map(v=>`<option ${dict[k]===v?'selected':''} value="${e(v)}">${e(v)}</option>`).join('')}</select></label>`;
  return `${heading('Academic Dictionary','Keep the meaning tied to the subject and the original source.',state.courses.length?act('new-term','Add term','primary','plus'):'')}${state.courses.length?`<div class="surface filters"><label class="query">Search terms<input type="text" data-dict="query" value="${e(dict.query)}" placeholder="Search a term or definition"></label><label>Course<select data-dict="course"><option value="">All</option>${state.courses.map(c=>courseOption(c,dict.course)).join('')}</select></label>${filter('subject','Subject',state.courses.map(c=>c.subject))}${filter('language','Target language',state.courses.map(c=>c.target))}${filter('status','Mastery',STATUSES)}<label class="check"><input type="checkbox" data-dict="due" ${dict.due?'checked':''}> Due only</label></div><div class="dictionary-grid">${entries.map(({c,t})=>{const r=termRecord(t);return `<article class="surface term-card"><div class="card-top"><span class="card-meta" dir="auto">${e(c.name)}</span>${status(t)}</div><h2 ${lang(c.target)}>${e(t.original)}</h2><p class="term-translation" ${lang(c.preferred)}>${e(t.translation)}</p><p ${lang(c.preferred)}>${e(t.definition)}</p>${t.example?`<blockquote ${lang(c.target)}>${e(t.example)}</blockquote>`:''}<p class="muted" dir="auto">Source: ${e(t.ref||'Manually added')}</p><details><summary>Review history</summary><p>${r.independent} independent correct · ${r.assisted} assisted correct · ${r.incorrect} incorrect</p><p>Last: ${date(r.lastReview)} · Next: ${date(r.nextReview)} · ${r.requests} reading help requests · ${r.encounters} reading encounters</p></details><div class="actions">${act('review-term','Review','secondary','book-marked',`data-id="${e(t.id)}" data-course="${e(c.id)}"`)}${act('speak','Pronounce','text','headphones',`data-id="${e(t.id)}" data-course="${e(c.id)}"`)}${act('edit-term','Edit','text','',`data-id="${e(t.id)}" data-course="${e(c.id)}"`)}</div></article>`;}).join('')}</div>${entries.length?'':empty('search','No matching terms','Clear your filters or add a term from your course material.')}`:noCourse()}`;
}
function progress(){
  const c=state.courses.find(c=>c.id===progressCourse),attempts=c?byCourse(c):state.attempts,terms=c?c.terms:state.courses.flatMap(c=>c.terms),m=metrics(attempts);
  const changes=attempts.slice().reverse().flatMap(a=>(a.changes||[]).map(change=>({...change,at:a.at}))).slice(0,8);
  return `${heading('Progress','See whether you can do more target-language work with less translation.',state.courses.length?`<label class="compact">Course<select data-change="progress"><option value="">All courses</option>${state.courses.map(c=>courseOption(c,progressCourse)).join('')}</select></label>`:'')}${statTiles(attempts,terms)}<div class="split block"><section class="surface">${label('Learning trends','Target-language percentages are calculated per session (n≥2 required).')}${trend(attempts)}</section><section class="surface">${label('Support used (eligible target first attempts)',`${m.relianceN} eligible target first attempts · ${m.total} total responses`)}${m.relianceN?m.distribution.map((n,i)=>`<div class="bar-row"><span>${['Unassisted','Terminology help','Full translation'][i]}</span><span>${n}/${m.relianceN}</span><meter min="0" max="${m.relianceN}" value="${n}" aria-label="${['Unassisted','Terminology help','Full translation'][i]} eligible target first attempts"></meter></div>`).join(''):'<p class="muted">Complete a target-language round to see translation reliance.</p>'}${m.total?`<p class="muted">Preferred concept checks: ${m.conceptN} · Repeated practice: ${m.repeatedN} · Independent transfer: ${m.transferN}${m.uncertainN?` · Uncertain writing: ${m.uncertainN}`:''}</p>`:''}<div class="rule-note"><strong>Recommended next step</strong><p>${terms.some(t=>isDue(t)||termRecord(t).status==='Needs support')?'Review terms marked due or needing support before starting new material.':m.total?'Try a fresh independent item in a new round.':'Try a diagnostic to collect your first evidence.'}</p>${act(m.total?'practice':'diagnostic',m.total?'Open Practice Lab':'Open Diagnostic Lab','text','arrow-right')}</div></section></div><section class="block surface">${label('Course breakdown')}${state.courses.length?`<div class="table-wrap"><table><thead><tr><th>Course</th><th>Target independent accuracy</th><th>Preferred concept accuracy</th><th>Target translation reliance</th><th>Independent terms</th><th>Terms reviewed</th></tr></thead><tbody>${(c?[c]:state.courses).map(x=>{const z=metrics(byCourse(x));return `<tr><th scope="row" dir="auto">${e(x.name)}</th><td>${metricPct(z.independent,z.independentN,true)} (n=${z.independentN})</td><td>${metricPct(z.conceptAccuracy,z.conceptN,true)} (n=${z.conceptN})</td><td>${metricPct(z.reliance,z.relianceN,true)} (n=${z.relianceN})</td><td>${x.terms.filter(t=>supportFor(t)===4).length}/${x.terms.length}</td><td>${x.terms.filter(t=>termRecord(t).lastReview).length}</td></tr>`;}).join('')}</tbody></table></div>`:'<p class="muted">No courses to compare yet.</p>'}</section><section class="block surface">${label('Recent mastery changes')}${changes.length?`<ul class="session-list">${changes.map(r=>`<li><div><strong dir="auto">${e(r.term)}</strong><small>${e(r.from)} → ${e(r.to)}</small></div><span>${date(r.at)}</span></li>`).join('')}</ul>`:'<p class="muted">No mastery changes recorded yet.</p>'}</section><section class="block surface">${label('Recent sessions')}${recent(attempts)}</section>`;
}
function settings(){const mastery={...THRESHOLDS,...state.profile.mastery};return `${heading('Settings','Your learning data stays in this browser unless you export it or approve an AI request.')}<div class="settings-grid"><section class="surface">${label('Learner preferences')}<form data-form="preferences" class="form-stack"><label>Preferred name <small>(optional)</small><input name="name" value="${e(state.profile.name)}" maxlength="60"></label><div class="form-row">${state.profile.intervals.map((v,i)=>`<label>${['Early review','Developing','Independent'][i]} (days)<input type="number" name="interval${i}" min="1" max="365" value="${v}" required></label>`).join('')}</div><details class="mastery-settings"><summary>Mastery evidence thresholds</summary><p class="muted">These settings apply to your recorded evidence. Mastery still requires distinct questions across rounds.</p><div class="form-row">${Object.entries({minimum:'Minimum answers',correct:'Correct streak',misses:'Recent misses',sessions:'Distinct rounds'}).map(([k,label])=>`<label>${label}<input type="number" name="mastery-${k}" min="2" max="20" value="${mastery[k]}" required></label>`).join('')}</div></details><button class="btn primary">Save preferences</button><p class="form-error" role="alert"></p></form></section><section class="surface">${label('Live AI access','Only needed if your deployment requires a shared access code. This is not an API key.')}<form data-form="access" class="form-stack"><label>Access code<input name="code" type="password" maxlength="200" autocomplete="off" value="${e(sessionStorage.getItem('acadelingo-live-code')||'')}"></label><button class="btn secondary">Save for this tab</button></form></section><section class="surface">${label('Local learning data')}<p class="muted">Export a backup before changing browsers or clearing site data. An export can contain imported course text.</p><div class="actions">${act('export','Export JSON','secondary','download')}${act('backup','Import backup','secondary','upload')}${act('reset','Reset all data','danger')}</div></section></div>`;}
function openDialog(title,body){
  dialog.innerHTML=`<div class="dialog-head"><h2 id="dialog-title">${e(title)}</h2><button type="button" class="icon-btn" data-do="close" aria-label="Close dialog">${icon('x')}</button></div>${body}`;
  if(!dialog.open)dialog.showModal();
}
function consentLine(){return '<label class="check consent"><input type="checkbox" name="consent" required> <span>I agree to send the relevant source text, language settings, and any answer I submit here to the configured AI provider.</span></label>';}
function courseForm(c){
  const locked=Boolean(c?.materials.length);
  const input=(n,label,value,max=100)=>`<label>${label}<input name="${n}" value="${e(value)}" maxlength="${max}" required></label>`;
  const l=(n,label)=>`<label>${label}<input name="${n}" list="languages" value="${e(c?.[n])}" maxlength="100" required ${locked?'readonly':''} placeholder="Choose or type a language"></label>`;
  openDialog(c?'Edit course':'Create a course',`<form class="form-stack" data-form="course" data-id="${e(c?.id)}"><p>Set your strongest academic language and the language of your source material. No account needed.</p>${!c&&!state.courses.length?'<label>Preferred name <small>(optional)</small><input name="learner" maxlength="60" autocomplete="given-name"></label>':''}${input('name','Course name',c?.name,120)}${input('subject','Subject or discipline',c?.subject,120)}<div class="form-row">${l('preferred','Preferred academic language')}${l('target','Target academic language')}</div><datalist id="languages">${langOptions}</datalist>${locked?'<p class="muted">The language pair is fixed after importing material. Create another course to use a different pair.</p>':''}<label>Target-language confidence <small>(optional)</small><select name="confidence"><option value="">Not specified</option>${['Just starting','Some confidence','Comfortable reading'].map(v=>`<option ${c?.confidence===v?'selected':''}>${v}</option>`).join('')}</select></label><label>Learning objective<input name="objective" maxlength="300" value="${e(c?.objective)}" placeholder="e.g. Read introductory economics notes" required></label><label>Description <small>(optional)</small><textarea name="description" maxlength="600">${e(c?.description)}</textarea></label><div class="actions"><button class="btn primary">${c?'Save changes':'Create course'}</button>${c?act('delete-course','Delete course','danger','',`data-id="${e(c.id)}"`):''}</div><p class="form-error" role="alert"></p></form>`);
}
function importForm(){
  const c=active();if(!c)return;
  if(c.sample){notify('Create your own course to import material. Sample courses use original bundled readings.');return;}
  openDialog('Add academic material',`<form class="form-stack" data-form="material" data-course="${e(c.id)}"><p>Import a text-based PDF or .txt file, or paste notes in <bdi>${e(c.target)}</bdi>. Up to 18,000 characters. Scanned PDFs need text extracted first.</p><label>Source title<input name="title" maxlength="160" placeholder="e.g. Chapter 2 reading" required></label><label>PDF or text file<input name="file" type="file" accept=".pdf,.txt,application/pdf,text/plain"></label><label>Or paste source text<textarea name="notes" rows="6" maxlength="18000" ${lang(c.target)}></textarea></label><label class="check"><input type="checkbox" name="generate"> Generate translations, terms, and questions after saving</label><div data-import-consent hidden>${consentLine().replace(' required','')}</div><button class="btn primary">Save material</button><p class="form-error" role="alert"></p><p data-working role="status" class="muted"></p></form>`);
}
function aiDialog(title,kind,c,attrs,body,button){openDialog(title,`<form class="form-stack" data-form="${kind}" data-course="${e(c.id)}" ${attrs}><p>${e(body)}</p>${consentLine()}<button class="btn primary">${button}</button><p class="form-error" role="alert"></p><p data-working role="status" class="muted"></p></form>`);}
function termForm(c,t){
  openDialog(t?'Edit term':'Add a term',`<form class="form-stack" data-form="term" data-id="${e(t?.id)}"><label>Course<select name="course" ${t?'disabled':''}>${state.courses.map(x=>courseOption(x,c?.id||state.active)).join('')}</select></label>${[['original','Original term',250,true],['translation','Translation',450,true],['definition','Subject-specific definition',1200,true],['example','Example sentence',1000,false],['ref','Source reference',250,false]].map(([k,l,max,req])=>`<label>${l}<input dir="auto" name="${k}" maxlength="${max}" value="${e(t?.[k])}" ${req?'required':''}></label>`).join('')}<button class="btn primary">Save term</button><p class="form-error" role="alert"></p></form>`);
  if(t)dialog.querySelector('form').dataset.course=c.id;
}
function openSamples(){openDialog('Explore sample courses',`<p class="muted">Start from zero and build real learning evidence. These original courses run without live AI.</p><div class="actions" style="margin-bottom:12px">${act('guided-demo','Try the Guided Demo (Economics sample)','primary','arrow-right')}</div>${cards(templates)}`);}
function confirm(title,text,action,button,dataId='') {openDialog(title,`<p>${e(text)}</p><div class="actions">${act(action,button,'danger','',`data-id="${e(dataId)}"`)}${act('close','Cancel')}</div>`);}
function showError(form,err){const out=form.querySelector('.form-error')||form.querySelector('[data-feedback]');if(out)out.textContent=err.message||'Something went wrong.';else notify(err.message);}
function busy(form,task){
  const controls=[...form.elements].filter(el=>!el.disabled);const close=dialog.open&&dialog.contains(form)?dialog.querySelector('[data-do="close"]'):null;
  controls.forEach(el=>el.disabled=true);if(close)close.disabled=true;form.setAttribute('aria-busy','true');
  return Promise.resolve().then(task).catch(err=>showError(form,err)).finally(()=>{controls.forEach(el=>el.disabled=false);if(close)close.disabled=false;form.removeAttribute('aria-busy');});
}
const working=(form,message)=>{const el=form.querySelector('[data-working]');if(el)el.textContent=message;};
async function generateMaterial(c,m,form){
  if(m.processed)throw new Error('This material already has generated learning aids.');
  try {
    const result=await analyzeMaterial(c,m,(i,n)=>working(form,`Generating learning aids: part ${i} of ${n}…`));
    c.sections=c.sections.filter(s=>s.materialId!==m.id).concat(result.sections);
    for(const key of ['concepts','terms','questions'])c[key].push(...result[key]);
    c.objectives=[...new Set([...(c.objectives||[]),...result.objectives])];m.processed=true;delete m.analysisCache;
  } finally {if(state.courses.includes(c))persist();}
}
function field(data,key){return String(data.get(key)??'').trim();}
function saveAnswer(choice,typed='',evaluated=null) {
  const c=active(),q=currentQ();if(!c||!q||run.results.length>run.index)return;
  const normal=v=>v.trim().normalize('NFC').toLocaleLowerCase();
  const key=itemKey(q),skill=q.evidenceType;
  const first=!byCourse(c).some(x=>x.questionId===q.id||x.itemKey===key||(!x.itemKey&&c.questions.some(p=>p.id===x.questionId&&itemKey(p)===key)));
  const correct=q.rubric?(evaluated?.assessment==='correct'?true:evaluated?.assessment==='incorrect'?false:gradeWritten(typed,q.rubric)):q.manual?normal(typed)===normal(q.expected):choice===q.correctIndex;
  const assessedTermIds=skill===TYPES.preferred?[]:Array.isArray(q.assessedTermIds)?q.assessedTermIds:(q.termIds.length===1?q.termIds:[]);
  const a={courseId:c.id,questionId:q.id,conceptId:q.conceptId,termIds:q.termIds,assessedTermIds,session:run.id,mode:run.mode,question:q.prompt,assistance:run.assistance,first,correct,at:Date.now(),itemKey:key,language:skill===TYPES.preferred?c.preferred:c.target,difficulty:q.difficulty,responseFormat:q.rubric?'writing':'choice',...(q.manual?{manual:true}:{}),explanation:correct===null?['This response could not be evaluated confidently. It did not change mastery.',evaluated?.explanation].filter(Boolean).join(' '):evaluated?.explanation||q.explanation};
  if(skill){a.skill=skill;a.assessmentType=a.assistance?TYPES.assisted:skill;}
  if(q.transferMode)a.transferMode=q.transferMode;
  if(skill)a.before=evidenceSnapshot(rowsFor(c).find(r=>r.id===q.conceptId));
  a.changes=skill===TYPES.preferred?[]:recordAttempt(c,a,state.profile.intervals);
  state.attempts.push(a);if(skill)a.after=evidenceSnapshot(rowsFor(c).find(r=>r.id===q.conceptId));
  run.results.push(a);run.choice=choice;run.draft=typed;persist();render();document.querySelector('#answer-result')?.focus();
}
async function submit(ev){
  const form=ev.target.closest('[data-form]');if(!form)return;
  ev.preventDefault();if(form.getAttribute('aria-busy')==='true')return;
  const data=new FormData(form),kind=form.dataset.form,c=state.courses.find(c=>c.id===form.dataset.course)||active();
  if(kind==='answer') {
    const n=data.get('choice'),written=field(data,'typed'),q=currentQ(),round=run;
    if(!q||(n===null&&!written))return;
    if(q.rubric&&written&&!c.sample&&data.has('consent')&&gradeWritten(written,q.rubric)===null)return busy(form,async()=>{
      let result;try{result=await study(c,{operation:'feedback',source:questionSource(c,q.ref),prompt:q.prompt,expected:q.rubric.expected,criteria:q.rubric.criteria,answer:written,responseLanguage:c.target});}catch{notify('Rubric feedback is unavailable. The response will be saved as uncertain.');}
      if(round===run&&q===currentQ())saveAnswer(null,written,result);
    });
    saveAnswer(n===null?null:Number(n),written);return;
  }
  if(kind==='course'){
    const values=Object.fromEntries(['name','subject','preferred','target','description','objective','confidence'].map(k=>[k,field(data,k)]));
    if(['name','subject','preferred','target','objective'].some(k=>!values[k])) return showError(form,new Error('Complete the course name, subject, languages, and objective.'));
    const existing=state.courses.find(x=>x.id===form.dataset.id);
    if(existing)Object.assign(existing,values);
    else {const newId=id();state.courses.push({id:newId,...values,sample:false,materials:[],sections:[],concepts:[],terms:[],questions:[]});if(data.has('learner'))state.profile.name=field(data,'learner');choose(newId);}
    persist();dialog.close();go('reader');notify(existing?'Course updated.':'Course created. Add your first reading.');return;
  }
  if(kind==='preferences'){const intervals=[0,1,2].map(i=>Number(data.get(`interval${i}`)));if(intervals.some((x,i)=>i&&x<intervals[i-1]))return notify('Review intervals must increase or stay the same.');const mastery=Object.fromEntries(Object.keys(THRESHOLDS).map(key=>[key,Number(data.get(`mastery-${key}`))]));if(!validThresholds(mastery))return showError(form,new Error('The correct streak and misses must meet the minimum answer count. Distinct rounds cannot exceed either threshold.'));state.profile={name:field(data,'name'),intervals,mastery};persist();notify('Preferences saved.');return;}
  if(kind==='access'){const val=field(data,'code');if(val)sessionStorage.setItem('acadelingo-live-code',val);else sessionStorage.removeItem('acadelingo-live-code');notify('Access code updated for this tab.');return;}
  if(kind==='term'){
    const course=state.courses.find(c=>c.id===(form.dataset.course||data.get('course')));if(!course)return;
    const values=Object.fromEntries(['original','translation','definition','example','ref'].map(k=>[k,field(data,k)]));
    if(!values.original||!values.translation||!values.definition)return showError(form,new Error('Add the term, translation and a subject-specific definition.'));
    const term=course.terms.find(t=>t.id===form.dataset.id);
    if(term)Object.assign(term,values);else course.terms.push({id:id(),...values});
    persist();dialog.close();go('dictionary');notify('Term saved.');return;
  }
  if(kind==='backup')return busy(form,async()=>{
    const file=data.get('file');if(!file?.size||file.size>5*1024*1024)throw new Error('Choose a JSON backup no larger than 5 MB.');
    let imported;try{imported=JSON.parse(await file.text());}catch{throw new Error('Choose a valid JSON backup.');}
    const next=validateBackup(imported);next.courses=next.courses.map(upgradeDemo);for(const course of next.courses)for(const m of course.materials)delete m.analysisCache;save(next);state=next;run=null;level=0;section=0;revealed=new Set();countedSections=new Set();selectedTerm=null;dialog.close();go('overview');notify('Learning backup restored.');
  });
  if(!c)return;
  if(kind==='material')return busy(form,async()=>{
    if(!field(data,'title'))throw new Error('Enter a source title.');
    if(data.has('generate')&&!data.has('consent'))throw new Error('Approve transmission or uncheck generation to keep the source local.');
    working(form,'Extracting source text…');
    const pages=await extractMaterial(data.get('file'),field(data,'notes'));
    const m={id:id(),title:field(data,'title'),pages,processed:false};c.materials.push(m);c.sections.push(...rawSections(m));persist();
    if(data.has('generate'))try{await generateMaterial(c,m,form);}catch(err){dialog.close();openReader(c.id);notify(`Source saved. ${err.message}`);return;}
    dialog.close();openReader(c.id);notify(data.has('generate')?'Learning aids generated.':'Source saved locally.');
  });
  if(kind==='analyze')return busy(form,async()=>{const m=c.materials.find(m=>m.id===form.dataset.id);if(!data.has('consent')||!m)return;await generateMaterial(c,m,form);section=0;dialog.close();openReader(c.id);notify('Translations, terms and questions are ready.');});
  if(kind==='generate')return busy(form,async()=>{
    if(!data.has('consent'))return;
    working(form,'Generating new questions…');
    const requested=form.dataset.mode, row=rowsFor(c).find(r=>r.id===form.dataset.concept);
    const prior=bankFor(c,requested)[0];
    const source=questionSource(c,row?.sourceRefs[0]||prior?.ref);if(!source.length)throw new Error('Import source material first.');
    const refs=new Set(source.map(s=>s.ref));const related=c.questions.filter(q=>refs.has(q.ref));
    const ids=new Set(related.map(q=>q.conceptId));
    const concepts=(row?[row]:c.concepts.filter(v=>ids.has(v.id)).sort((a,b)=>Number(b.id===prior?.conceptId)-Number(a.id===prior?.conceptId))).slice(0,15).map(({id,title})=>({id,title:title.slice(0,250)}));
    const terms=c.terms.filter(t=>refs.has(t.ref)).slice(0,20).map(({id,original})=>({id,original}));
    if(!concepts.length)throw new Error('Generate learning aids for this source first.');
    const relevant=row?c.questions.filter(q=>q.conceptId===row.id):related;
    const avoid=[...relevant.filter(q=>q.mode!=='transfer').slice(-6),...relevant.filter(q=>q.mode==='transfer').slice(-6)].map(q=>[q.passage,q.prompt].filter(Boolean).join(' — ').slice(0,450));
    const result=await study(c,{operation:'questions',source,terms,concepts,mode:requested,avoid,...(requested==='transfer'?{transferMode:form.dataset.task,writing:transferWritten}:{})});
    const seen=new Set(c.questions.map(itemKey));
    const fresh=result.questions.filter(q=>{const key=itemKey(q);if(seen.has(key))return false;seen.add(key);return true;});
    if(!fresh.length)throw new Error('The AI repeated existing questions. Try generating again.');
    c.questions.push(...fresh.map(q=>({...normalizeQuestion(q),id:id()})));persist();dialog.close();
    if(row)requested==='transfer'?startTransfer(c,row):startDiagnostic(c,row);else render();
    notify(`${fresh.length} new questions added.`);
  });
  if(kind==='feedback')return busy(form,async()=>{
    const q=currentQ();if(!q||q.manual||!data.has('consent'))return;
    const out=form.querySelector('[data-feedback]');out.textContent='Checking your explanation…';
    const result=await study(c,{operation:'feedback',source:questionSource(c,q.ref),prompt:q.prompt,expected:q.options[q.correctIndex],answer:field(data,'answer')});
    run.feedback=`${result.assessment}: ${result.explanation}`;out.textContent=run.feedback;
  });
}
function click(ev){
  const el=ev.target.closest('[data-do],[data-go]');if(!el)return;
  if(el.dataset.go){ev.preventDefault();run=null;go(el.dataset.go);return;}
  const action=el.dataset.do,key=el.dataset.id,c=active();
  const picked=state.courses.find(x=>x.id===el.dataset.course);
  if(action==='menu'){navOpen=!navOpen;render();document.querySelector(navOpen?'.sidebar nav a':'.menu-btn')?.focus();return;}
  if(action==='close'){dialog.close();return;}
  if(action==='demo'){openSamples();return;}
  if(action==='demo-close'){guidedDemo=false;render();return;}
  if(action==='guided-demo'){
    const sample=demoCourses()[0];
    if(!state.courses.some(x=>x.id===sample.id)){state.courses.push(sample);}
    state.active=sample.id;pathId=sample.concepts[0]?.id||'';guidedDemo=true;demoOpenedBridge=false;demoOpenedFading=false;run=null;
    if(dialog.open)dialog.close();persist();go('diagnostic');notify(state.attempts.some(a=>a.courseId===sample.id)?'Guided Demo ready. Continuing from your recorded evidence.':'Guided Demo ready. Start at Stage 1 with real questions.');return;
  }
  if(action==='demo-adaptive'&&c){
    demoOpenedFading=true;level=0;selectedTerm=null;revealed=new Set();openReader(c.id);notify('Adaptive support active: terms fade after unassisted target-language mastery.');return;
  }
  if(action==='new-course'){courseForm();return;}
  if(action==='edit-course'&&c){courseForm(c);return;}
  if(action==='remove-sample'&&c?.sample){confirm('Remove this sample?',`This removes saved attempts for ${c.name} in this browser. You can reopen a fresh copy from Sample courses.`,'delete-confirm','Remove sample',c.id);return;}
  if(action==='delete-course'&&c){confirm('Delete this course?',`This removes ${c.name}, its source material and its saved attempts from this browser.`,'delete-confirm','Delete course',key);return;}
  if(action==='delete-confirm'){
    state.courses=state.courses.filter(x=>x.id!==key);state.attempts=state.attempts.filter(a=>a.courseId!==key);if(state.active===key)choose(state.courses[0]?.id||null);if(progressCourse===key)progressCourse='';if(dict.course===key)dict.course='';persist();dialog.close();go('courses');notify('Course deleted.');return;
  }
  if(action==='read'){
    if(!state.courses.some(c=>c.id===key)){const sample=demoCourses().find(x=>x.id===key);if(!sample)return;state.courses.push(sample);persist();}
    if(dialog.open)dialog.close();openReader(key);return;
  }
  if(action==='import-material'){importForm();return;}
  if(action==='analyze'&&c){aiDialog('Generate learning aids','analyze',c,`data-id="${e(key)}"`,'Source text is sent in small sections. Original text remains saved separately.','Generate learning aids');return;}
  if(action==='generate'&&c){generateDialog(c,el.dataset.mode);return;}
  const routeActions=['continue-path','diagnose-concept','transfer-setup','transfer-start','path-check','review-transfer'];
  if(c&&routeActions.includes(action)){
    const row=rowsFor(c).find(r=>r.id===key);if(!row)return;
    pathId=row.id;
    if(action==='diagnose-concept'){startDiagnostic(c,row);return;}
    if(action==='transfer-start'){startTransfer(c,row);return;}
    if(action==='transfer-setup'||(action==='continue-path'&&row.gap==='Independent')){run=null;go('diagnostic');document.querySelector('[data-change="transfer-mode"]')?.focus();return;}
    if(action==='review-transfer'){
      const last=row.transferHistory.at(-1);if(!last)return;
      const results=row.transferHistory.filter(a=>a.session===last.session);
      run={mode:'transfer',courseId:c.id,conceptId:row.id,results,items:[],done:true};go('diagnostic');focusQuestion();return;
    }
    if(action==='path-check'){
      const targetPractice=row.gap==='Language Gap';
      const items=freshQuestions(c,byCourse(c),row.id,q=>targetPractice?['terminology','reading','review','independent','instructions'].includes(q.mode):q.evidenceType===TYPES.preferred).slice(0,3);
      if(items.length){begin(c,targetPractice?'review':'diagnostic',items,row);return;}
      startDiagnostic(c,row);return;
    }
    if(row.gap==='Insufficient Evidence'){startDiagnostic(c,row);return;}
    guided=true;demoOpenedBridge=true;level=row.gap==='Language Gap'?2:1;
    const idx=c.sections.findIndex(s=>row.sourceRefs.includes(s.ref)||s.paragraphs.some(p=>row.sourceRefs.includes(p.ref)));
    if(idx>=0)section=idx;
    selectedTerm=null;revealed=new Set();openReader(c.id);return;
  }
  if(action==='section'){section=Number(el.dataset.index);selectedTerm=null;revealed=new Set();countSection();render();document.querySelector('.reading h2')?.setAttribute('tabindex','-1');document.querySelector('.reading h2')?.focus();return;}
  if(action==='reader-term'&&c){
    const t=c.terms.find(t=>t.id===key);if(!t||level===4)return;
    const automatic=level===1||level===2&&supportFor(t)<4||level===0&&adaptiveTerm(t,rowsFor(c))<=2;
    if(!automatic&&!revealed.has(key)){t.record=termRecord(t);t.record.requests++;t.record.lastRequest=Date.now();persist();}
    selectedTerm=key;revealed.add(key);render();
    const focus=[...document.querySelectorAll('[data-do="reader-term"]')].find(x=>x.dataset.id===key&&x.classList.contains('inline-term'));
    focus?.focus({preventScroll:true});notify(`${t.original}: ${t.translation}`);return;
  }
  if(action==='mode'){mode=el.dataset.mode;render();document.querySelector('[aria-pressed="true"]')?.focus();return;}
  if(action==='start'){start(el.dataset.mode);return;}
  if(action==='end-run'){run=null;render();focusHeading();return;}
  if(action==='next-question'&&run){if(run.index+1>=run.items.length)run.done=true;else{run.index++;run.assistance=0;run.choice=null;run.feedback='';run.draft='';}render();focusQuestion();return;}
  if(action==='assist'&&run){run.draft=document.querySelector('[name=typed]')?.value||'';const choice=document.querySelector('[name=choice]:checked');if(choice)run.choice=Number(choice.value);run.assistance=Math.min(2,run.assistance+1);render();const aid=document.querySelector('.question-card .assist-note:last-of-type')||document.querySelector('.question-card .assist-note');aid?.setAttribute('tabindex','-1');aid?.focus({preventScroll:true});return;}
  if(action==='new-term'){termForm(c);return;}
  if(action==='edit-term'&&picked){const t=picked.terms.find(t=>t.id===key);if(t)termForm(picked,t);return;}
  if(action==='review-term'&&picked){
    choose(picked.id);mode='review';const t=picked.terms.find(t=>t.id===key);if(!t)return;
    if(bankFor(picked,'review',key).length){start('review',key);return;}
    const q={id:`manual-${t.id}`,mode:'review',termIds:[t.id],assessedTermIds:[t.id],conceptId:'manual',ref:t.ref||'Manually added',difficulty:'Introductory',manual:true,prompt:'Recall the original term for this definition.',expected:t.original,translatedPrompt:'Recall the original term for this definition.',passage:t.definition,translatedPassage:t.definition,explanation:`Original term: ${t.original} · ${t.translation}`};
    run={id:id(),courseId:picked.id,mode:'review',items:[q],index:0,results:[],assistance:0,choice:null,done:false,feedback:''};go('practice');focusQuestion();return;
  }
  if(action==='speak'&&picked){const t=picked.terms.find(t=>t.id===key);const code=language(picked.target).toLowerCase();const voice=code&&window.speechSynthesis?.getVoices().find(x=>x.lang.toLowerCase()===code)||code&&code.split('-').length===1&&window.speechSynthesis?.getVoices().find(x=>x.lang.toLowerCase().startsWith(`${code}-`));if(!t||!voice){notify(`Pronunciation is unavailable: no installed ${picked.target} voice was found.`);return;}const msg=new SpeechSynthesisUtterance(t.original);msg.voice=voice;msg.lang=voice.lang;window.speechSynthesis.cancel();window.speechSynthesis.speak(msg);return;}
  if(action==='export'){const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='acadelingo-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);notify('Backup exported.');return;}
  if(action==='backup'){openDialog('Import learning data','<form data-form="backup" class="form-stack"><p>Importing a compatible backup replaces the learning data in this browser. Export a copy first if you want to keep it.</p><label>Backup file<input type="file" accept=".json,application/json" name="file" required></label><label class="check"><input type="checkbox" required> Replace existing local data</label><button class="btn primary">Import and replace</button><p class="form-error" role="alert"></p></form>');return;}
  if(action==='reset'){confirm('Reset all local data?','This permanently clears the workspace in this browser. Export a backup first if you want to keep it.','reset-confirm','Reset local data');return;}
  if(action==='reset-confirm'){state=blank();section=0;level=0;guided=false;guidedDemo=false;demoOpenedBridge=false;demoOpenedFading=false;run=null;revealed=new Set();selectedTerm=null;countedSections=new Set();dict={query:'',course:'',subject:'',language:'',status:'',due:false};progressCourse='';sessionStorage.removeItem('acadelingo-live-code');persist();dialog.close();go('overview');notify('Local data reset.');return;}
  if(nav[action]){run=null;go(action);}
}
function change(ev){
  const el=ev.target;
  if(el.dataset.mastery){mapFilters[el.dataset.mastery]=el.value;render();document.querySelector(`[data-mastery="${el.dataset.mastery}"]`)?.focus();return;}
  if(el.dataset.change==='transfer-concept'){pathId=el.value;render();document.querySelector('[data-change=transfer-concept]')?.focus();return;}
  if(el.dataset.change==='transfer-mode'){transferMode=el.value;return;}
  if(el.dataset.change==='transfer-written'){transferWritten=el.checked;return;}
  if(el.name==='generate'){
    const box=el.form.querySelector('[data-import-consent]');box.hidden=!el.checked;box.querySelector('input').required=el.checked;return;
  }
  if(el.name==='choice'&&run){run.choice=Number(el.value);return;}
  if(el.dataset.change==='active'){choose(el.value);render();document.querySelector('[data-change="active"]')?.focus();return;}
  if(el.dataset.change==='level'){level=Number(el.value);selectedTerm=null;revealed=new Set();render();document.querySelector('[data-change="level"]')?.focus();return;}
  if(el.dataset.change==='progress'){progressCourse=el.value;render();document.querySelector('[data-change="progress"]')?.focus();return;}
  if(el.dataset.dict){dict[el.dataset.dict]=el.type==='checkbox'?el.checked:el.value;render();document.querySelector(`[data-dict="${el.dataset.dict}"]`)?.focus();}
}
app.addEventListener('click',click);dialog.addEventListener('click',click);
app.addEventListener('submit',submit);dialog.addEventListener('submit',submit);
app.addEventListener('change',change);dialog.addEventListener('change',change);
app.addEventListener('input',ev=>{
  if(ev.target.dataset.dict!=='query')return;
  const caret=ev.target.selectionStart;dict.query=ev.target.value;render();const next=app.querySelector('[data-dict="query"]');next?.focus();if(caret!==null)next?.setSelectionRange(caret,caret);
});
dialog.addEventListener('cancel',ev=>{if(dialog.querySelector('[aria-busy="true"]'))ev.preventDefault();});
app.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&navOpen){navOpen=false;render();document.querySelector('.menu-btn')?.focus();}});
if(state.courses.length&&!active())state.active=state.courses[0].id;
render();
