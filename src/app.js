import './fonts/fonts.css';
import './styles.css';
import {blank,load,save,id,validateBackup} from './store.js';
import {LEVELS,MODES,STATUSES,termRecord,supportFor,recordAttempt,metrics,diagnostic,isDue} from './engine.js';
import {act,courseOption,date,e,empty,groupSessions,icon,label,lang,langOptions,language,metricPct,pair,status,trend} from './view.js';
import {extractMaterial} from './material.js';
import {study,analyzeMaterial,applyMaterialAnalysis,rawSections,questionContext,feedbackPayload,freshGeneratedQuestions,normalizeQuestion} from './live.js';
import {demoCourses} from './demo.js';
import {upgradeDemo} from './demo-transition.js';
import {adaptiveTerm,conceptMap,diagnosticItems,evidenceSnapshot,freshQuestions,gradeWritten,itemKey,prioritized,TYPES,TRANSFER_MODES,THRESHOLDS,validThresholds} from './mastery.js';
import {gapReason,hasMissingStages,learningExcerptSection,masteryMap,materialReadyNotice,materialStatusLabel,missingStageMaterial,readinessView,transferConfig,transferSummary} from './path-view.js';
import {LAB_STAGES,activeLabRun,beginLabRun,clearCourseLab,clearDoneLabRun,clearLabRun,ensureCourseLab,loadLabState,normalizeView,resetLabState,saveLabState,setLabStage} from './lab-state.js';
import {AUTO_PRACTICE_MODE,isValidPracticeMode,practiceModeLabel,selectLearnPractice} from './learn-selection.js';
import {addGlossaryEntry,checkedLookup,checkedPractice,glossaryConceptIds,lookupContext,lookupKey,memoizedStudy,practiceInputs,readerSelection,resolveGlossarySource,reviewGlossary,savedLookup} from './glossary.js';
import {glossaryEntries,glossaryPanel,lookupForm,lookupResult} from './glossary-view.js';
import {exampleExercises,glossaryExample} from './glossary-demo.js';
import {glossaryKey,normalizeLookupText} from '../shared/glossary-text.js';

const app=document.querySelector('#app'), dialog=document.querySelector('#dialog'), notice=document.querySelector('#notice');
const nav={overview:['Overview','layout-grid'],courses:['My Courses','library-big'],lab:['Learning Lab','flask-conical'],dictionary:['Academic Dictionary','book-open'],progress:['Progress','chart-no-axes-combined'],settings:['Settings','settings']};
const templates=demoCourses();
let state=load();
state.courses=state.courses.map(upgradeDemo);
let lab=loadLabState(state.courses.map(c=>c.id));
let view='overview', section=0, level=0, selectedTerm=null, revealed=new Set(), navOpen=false, dict={query:'',course:'',subject:'',language:'',status:'',due:false}, progressCourse='', countedSections=new Set();
let notifyTimer, notifyKind='info', guidedDemo=false, demoOpenedBridge=false, demoOpenedFading=false, demoInspectStep=null;
const mapFilters={gap:'',knowledge:'',language:''};
const failedMaterialIds=new Set();
const glossaryUI={courseId:'',query:'',demo:false,run:null};
const definitions=memoizedStudy(),exercisePlans=memoizedStudy(12);
let readerCandidate=null,lookupPointer=null,lookupScope=null,lookupDraft=null,lookupReturn=null;

const active=()=>state.courses.find(c=>c.id===state.active);
const byCourse=c=>state.attempts.filter(a=>a.courseId===c?.id);
const rowsFor=c=>c?conceptMap(c,byCourse(c),state.profile.mastery):[];
const courseLab=(c=active())=>ensureCourseLab(lab,c?.id);
const chosenRow=(rows,key=courseLab().conceptId)=>rows.find(r=>r.id===key)||prioritized(rows)[0];
const pathScope=row=>`data-id="${e(row.id)}"`;
const currentRun=(stage=courseLab().stage)=>activeLabRun(lab,active()?.id,stage);
const currentQ=()=>currentRun()?.items[currentRun().index];
const panelOpen=()=>matchMedia('(min-width: 791px)').matches?'open':'';
const available=()=>state.courses.length?`<label class="compact">Course<select data-change="active">${state.courses.map(c=>courseOption(c,state.active)).join('')}</select></label>`:'';
const noCourse=()=>empty('library-big','Create a course to begin','Use your own material, try a sample, or launch the guided walkthrough.',`<div class="actions">${act('guided-demo','Try the Guided Demo','primary','arrow-right')+act('new-course','New course','secondary','plus')+act('demo','Explore samples')}</div>`);
const hasDiagnosticBaseline=row=>Boolean(row&&row.history.some(a=>a.skill===TYPES.preferred)&&row.history.some(a=>[TYPES.terminology,TYPES.comprehension,TYPES.application].includes(a.skill)));

function initRouting(){
  const raw=(location.hash||'').replace(/^#/,'');
  const [hashView,hashStage]=raw.split('/');
  if(hashView){
    view=normalizeView(hashView);
    if(view==='lab'&&LAB_STAGES.includes(hashStage)&&active()){setLabStage(lab,active().id,hashStage);}
    else if(hashView==='diagnostic'&&active()){setLabStage(lab,active().id,'diagnose');}
    else if(hashView==='practice'&&active()){setLabStage(lab,active().id,'learn');}
  } else {
    view=normalizeView(lab.view);
  }
}
function syncHash(){
  const cl=active()?courseLab():null;
  const target=view==='lab'&&cl?`#lab/${cl.stage}`:`#${view}`;
  if(location.hash!==target){
    try{history.replaceState(null,'',target);}catch{location.hash=target;}
  }
}
function dismissNotice(){clearTimeout(notifyTimer);notifyTimer=null;notifyKind='info';notice.classList.remove('visible');delete notice.dataset.kind;notice.setAttribute('role','status');notice.innerHTML='';}
function notify(message,kind='info'){
  if(!message){dismissNotice();return;}
  const nextKind=kind==='error'||kind==='warning'?kind:'info';
  notifyKind=nextKind;
  clearTimeout(notifyTimer);notifyTimer=null;
  notice.dataset.kind=nextKind;
  notice.setAttribute('role',nextKind==='error'?'alert':'status');
  notice.innerHTML=`<div class="notice-inner"><span>${e(message)}</span><button type="button" class="notice-close" aria-label="Dismiss notice">${icon('x')}</button></div>`;
  notice.classList.add('visible');
  if(nextKind==='info')notifyTimer=setTimeout(dismissNotice,4000);
}
function persist(){
  saveLabState(lab);
  try{save(state);return true;}catch(err){notify(err.message,'error');return false;}
}
function heading(title,desc='',controls='',cls=''){return `<header class="page-head${cls?` ${cls}`:''}"><div><h1 tabindex="-1">${e(title)}</h1>${desc?`<p>${e(desc)}</p>`:''}</div>${controls}</header>`;}
function focusHeading(){document.querySelector('h1')?.focus({preventScroll:true});}
function clearSelectionDraft(){readerCandidate=null;updateLookupBar();}
function updateLookupBar(){
  const btn=document.querySelector('.lookup-toolbar [data-do="lookup-open"]');
  if(!btn)return;
  const label=readerCandidate?`Look up “${[...readerCandidate.term].slice(0,22).join('')}${[...readerCandidate.term].length>22?'…':''}”`:'Look up term';
  if(btn.dataset.label!==label){btn.dataset.label=label;const labelNode=btn.lastChild;if(labelNode?.nodeType===Node.TEXT_NODE)labelNode.textContent=label;}
  for(const action of document.querySelectorAll('[data-lookup-index]'))action.hidden=Number(action.dataset.lookupIndex)!==readerCandidate?.index;
  const hint=document.querySelector('[data-lookup-hint]');
  if(hint)hint.textContent=readerCandidate?`Selected in paragraph ${readerCandidate.index+1}. Use Look up to see its meaning in this reading.`:'Select a word or phrase in the reading, or open Look up term to enter one.';
}
function openLookupDialog(c,s,invoker){
  const targetCourse=c,targetSection=s;
  if(!targetCourse||!targetSection?.paragraphs.length)return;
  lookupReturn=invoker??document.querySelector('[data-do="lookup-open"]');
  const candidate=readerCandidate;
  lookupScope={course:targetCourse,section:targetSection,candidate};
  lookupDraft=null;
  openDialog('Contextual academic lookup',`<div data-lookup-body>${lookupForm(targetSection,readerCandidate,targetCourse.target)}</div>`);
  const input=dialog.querySelector('[name="term"]');
  input?.focus();if(input?.value)input.select();
}
function glossaryCourse(){
  return state.courses.find(x=>x.id===glossaryUI.courseId)||active()||state.courses[0]||null;
}
function updateGlossaryView(){
  const host=document.querySelector('[data-glossary-results]');
  if(!host)return;
  host.innerHTML=glossaryEntries(glossaryUI.demo?glossaryExample:glossaryCourse(),glossaryUI.query,glossaryUI.demo);
}
function startGlossaryPractice(type,items,courseId){
  glossaryUI.run={type,courseId:courseId??'',items,index:0,revealed:false,answer:null,correct:0};
  render();
  document.querySelector('#practice-heading')?.focus({preventScroll:true});
}
function snapshotReaderSelection(){
  if(view!=='reader'||dialog.open)return null;
  const selection=window.getSelection(),node=selection?.anchorNode;
  const layer=(node?.nodeType===1?node:node?.parentElement)?.closest('[data-reader-source]');
  if(!layer||!app.contains(layer))return null;
  const index=Number(layer.dataset.readerSource),paragraph=active()?.sections[section]?.paragraphs[index];
  const found=paragraph&&readerSelection(selection,layer,paragraph.original);
  return found?{...found,index}:null;
}
function replaceGlossary(c,entries,onError=m=>notify(m,'error')){
  const previous=c.glossary;
  c.glossary=entries;
  try{save(state);return true;}catch(err){if(previous===undefined)delete c.glossary;else c.glossary=previous;onError(err.message);return false;}
}
function resetGlossaryUI(){
  Object.assign(glossaryUI,{courseId:'',query:'',demo:false,run:null});
  definitions.clear();exercisePlans.clear();
}
function submitLookup(form,data){
  const scope=lookupScope;
  if(!scope||view!=='reader'||active()!==scope.course||scope.course.sections[section]!==scope.section)return;
  const {course:c,section:s,candidate}=scope;
  const index=Number(data.get('paragraph')),term=field(data,'term');
  const offset=candidate?.index===index&&normalizeLookupText(candidate.term)===normalizeLookupText(term)?candidate.offset:undefined;
  const lookup=lookupContext(c,s,index,term,offset);
  if(!lookup)return showError(form,new Error('This term is not in the selected original paragraph. Check the spelling or choose another excerpt.'));
  const {request,source}=lookup,key=lookupKey(c,request),saved=savedLookup(c,request,source);
  if(!saved&&!definitions.has(key)&&!data.has('consent'))return showError(form,new Error('Approve sending this excerpt to look up its meaning, or close to keep it on this device.'));
  form.querySelector('.form-error').textContent='';
  return busy(form,async()=>{
    working(form,saved||definitions.has(key)?'Opening saved definition…':'Looking up the term in context…');
    const result=saved??await definitions.get(key,async()=>checkedLookup(await study(c,request),request,c.target));
    if(!dialog.open||!form.isConnected||lookupScope!==scope||view!=='reader'||active()!==c||c.sections[section]!==s)return;
    lookupDraft={course:c,result,source};
    const host=form.closest('[data-lookup-body]');
    host.innerHTML=`<div tabindex="-1" data-definition-result>${lookupResult({...result,source},c,{saved:!!saved})}</div>`;
    host.firstElementChild.focus();
  });
}
function flashcards(c){
  return [...(c.glossary??[])].sort((a,b)=>Number(a.status==='Understood')-Number(b.status==='Understood')||(a.lastReviewed??0)-(b.lastReviewed??0)).map(entry=>({entry}));
}
function submitVocabulary(form,data){
  const c=glossaryCourse();
  if(!c||c.id!==form.dataset.course||glossaryUI.demo||view!=='dictionary'||!data.has('consent'))return;
  const setup=practiceInputs(c),key=JSON.stringify([c.id,c.subject,c.target,setup.entries]);
  return busy(form,async()=>{
    working(form,'Selecting exercises from your saved glossary…');
    let items=[],message='No reliable exercises were found. Flashcards are ready instead.';
    if(setup.enough)try{
      const plan=await exercisePlans.get(key,async()=>{
        const result=await study(c,{operation:'vocabulary',entries:setup.entries});
        checkedPractice(result,setup);return result;
      });
      items=checkedPractice(plan,setup);
    }catch(err){message=`${err.message} Flashcards are ready instead.`;}
    if(!dialog.open||!form.isConnected||view!=='dictionary'||glossaryUI.demo||glossaryCourse()!==c)return;
    dialog.close();startGlossaryPractice(items.length?'ai':'flash',items.length?items:flashcards(c),c.id);
    if(!items.length)notify(message,'warning');
  });
}
function renderGlossaryPractice(focus='#practice-heading'){
  render();document.querySelector(focus)?.focus({preventScroll:true});
}
function recordGlossaryPractice(run,entry,status,count){
  if(glossaryUI.demo)return true;
  const c=glossaryCourse(),item=c?.glossary?.find(x=>x.id===entry.id);
  return c?.id===run.courseId&&!!item&&replaceGlossary(c,c.glossary.map(x=>x===item?reviewGlossary(x,{status,count}):x));
}
function glossaryAction(action,key,el){
  if(action==='lookup-open'){
    readerCandidate=lookupPointer?.button===el?lookupPointer.candidate:snapshotReaderSelection()??readerCandidate;
    lookupPointer=null;
    const c=active();if(view==='reader'&&c)openLookupDialog(c,c.sections[section],el);
    return;
  }
  if(action==='save-lookup'){
    const draft=lookupDraft;
    if(!draft||!dialog.open||active()!==draft.course||!state.courses.includes(draft.course))return;
    const {course:c,result,source}=draft;
    const report=message=>{dialog.querySelector('[data-glossary-save-error]').textContent=message;};
    try{
      const {entry,added}=addGlossaryEntry(c,result,source,id());
      if(added&&!replaceGlossary(c,[...(c.glossary??[]),entry],report))return;
      dialog.querySelector('[data-definition-result]').innerHTML=lookupResult(entry,c,{saved:true});
      dialog.querySelector('[data-do="open-glossary"]')?.focus();
      notify(added?'Term saved to your personal glossary.':'This occurrence is already saved.');
    }catch(err){report(err.message);}
    return;
  }
  if(action==='open-glossary'){
    Object.assign(glossaryUI,{courseId:key,query:'',demo:false,run:glossaryUI.run?.courseId===key?glossaryUI.run:null});
    if(dialog.open)dialog.close();go('dictionary');document.querySelector('#glossary-heading')?.focus();return;
  }
  if(action==='glossary-demo'||action==='glossary-demo-exit'){
    Object.assign(glossaryUI,{demo:action==='glossary-demo',query:'',run:null});renderGlossaryPractice('#glossary-heading');return;
  }
  if(action==='glossary-demo-lookup'&&glossaryUI.demo){openDialog('Example contextual lookup',lookupResult(glossaryExample.glossary[0],glossaryExample,{demo:true}));return;}
  const c=glossaryUI.demo?glossaryExample:glossaryCourse(),entry=c?.glossary?.find(item=>item.id===key);
  if(!c)return;
  if(action==='glossary-flash'||action==='glossary-flash-instead'){
    if(dialog.open)dialog.close();startGlossaryPractice('flash',flashcards(c),c.id);return;
  }
  if(action==='glossary-generate'){
    if(glossaryUI.demo){startGlossaryPractice('ai',exampleExercises(),c.id);return;}
    const {entries,enough}=practiceInputs(c);
    if(!enough){startGlossaryPractice('flash',flashcards(c),c.id);return;}
    openDialog('Generate vocabulary practice',`<form class="form-stack glossary-form" data-form="glossary-vocabulary" data-course="${e(c.id)}"><p>Choose exercises from ${entries.length} saved ${entries.length===1?'entry':'entries'} in <bdi>${e(c.name)}</bdi>. Answers use your saved meanings, not new definitions.</p><label class="check consent"><input type="checkbox" name="consent" required> Send the selected terms, short excerpts, and saved meanings to the configured AI provider.</label><div class="actions glossary-actions"><button class="btn primary">Generate exercises</button>${act('glossary-flash-instead','Use flashcards instead','text')}</div><p class="form-error" role="alert"></p><p data-working role="status" class="muted"></p></form>`);return;
  }
  if(!glossaryUI.demo){
    if(action==='glossary-source'&&entry){
      const source=resolveGlossarySource(c,entry);
      if(source){openReader(c.id,source.section.id);document.querySelector(`[data-reader-source="${source.paragraphIndex}"]`)?.focus();}
      else notify('The original location is unavailable. The saved excerpt is still in your glossary.','warning');
      return;
    }
    if(action==='glossary-lab'||action==='glossary-concept'&&entry){
      choose(c.id);
      const linked=entry&&glossaryConceptIds(c,entry)[0];
      if(linked&&!activeLabRun(lab,c.id,'learn'))courseLab(c).conceptId=linked;
      go('lab',{stage:'learn'});return;
    }
    if(action==='glossary-remove'&&entry){confirm('Remove this glossary entry?',`Remove “${entry.term}” and its vocabulary review history? The original reading and course mastery stay unchanged.`,'glossary-remove-confirm','Remove entry',entry.id);return;}
    if(action==='glossary-remove-confirm'&&entry){
      if(replaceGlossary(c,c.glossary.filter(x=>x!==entry))){glossaryUI.run=null;exercisePlans.clear();dialog.close();renderGlossaryPractice('#glossary-heading');notify('Glossary entry removed.');}
      return;
    }
  }
  const run=glossaryUI.run,q=run?.items[run.index];
  if(run?.courseId!==c.id)return;
  if(action==='glossary-end'){glossaryUI.run=null;renderGlossaryPractice('[data-do="glossary-flash"]');return;}
  if(!q)return;
  if(action==='glossary-flip'&&!run.revealed){
    if(recordGlossaryPractice(run,q.entry,undefined,true)){run.revealed=true;renderGlossaryPractice('[data-do="glossary-rate"]');}
    return;
  }
  if(!run.revealed&&run.answer===null)return;
  if(action==='glossary-rate'&&recordGlossaryPractice(run,q.entry,el.dataset.status,false)){
    run.status=el.dataset.status;
    if(!glossaryUI.demo)notify(`Review status: ${run.status}.`);
    renderGlossaryPractice(`[data-do="glossary-rate"][data-status="${run.status}"]`);
  }
  if(action==='glossary-next'){run.index++;run.revealed=false;run.answer=null;run.status=null;renderGlossaryPractice();}
}
function go(next,opts={}){
  if(notifyKind==='info')dismissNotice();
  const c=active(),prevView=view,prevStage=c?courseLab(c).stage:null;
  view=normalizeView(next);
  clearSelectionDraft();
  if(c){
    const nextStage=opts.stage?(LAB_STAGES.includes(opts.stage)?opts.stage:'diagnose'):prevStage;
    if(prevView==='lab'&&prevStage&&(view!=='lab'||nextStage!==prevStage))clearDoneLabRun(lab,c.id,prevStage);
    if(opts.stage)setLabStage(lab,c.id,nextStage);
    if(view==='lab'&&!opts.keepDone&&(prevView!=='lab'||opts.resetDone))clearDoneLabRun(lab,c.id,nextStage);
  }
  lab.view=view;
  saveLabState(lab);
  syncHash();
  navOpen=false;
  render();
  window.scrollTo(0,0);
  focusHeading();
}
function choose(courseId){
  if(state.active!==courseId){
    state.active=courseId;
    guidedDemo=false;demoOpenedBridge=false;demoOpenedFading=false;demoInspectStep=null;
    section=0;level=0;selectedTerm=null;revealed=new Set();
    if(courseId)ensureCourseLab(lab,courseId);
    persist();
  }
}
function openReader(courseId,sectionId){
  choose(courseId);
  const c=active();
  if(c){
    const index=sectionId?c.sections.findIndex(s=>s.id===sectionId):-1;
    if(index>=0&&index!==section){section=index;selectedTerm=null;revealed=new Set();}
    countSection();
  }
  go('reader');
}
function countSection(){
  const c=active(),s=c?.sections[section];if(!s||countedSections.has(s.id))return;
  countedSections.add(s.id);
  for(const t of c.terms)if(s.paragraphs.some(p=>p.original.includes(t.original))){t.record=termRecord(t);t.record.encounters++;}
  persist();
}
function render(){
  readerCandidate=null;lookupPointer=null;
  const content={overview,courses,reader,lab:assessment,dictionary,progress,settings}[view]||overview;
  const hasCreateCtaInPage=view==='courses'||(!state.courses.length&&['overview','reader','lab','dictionary','progress'].includes(view));
  app.innerHTML=`<div class="shell"><header class="topbar"><div class="header-inner"><div class="header-left"><button class="icon-btn menu-btn" type="button" data-do="menu" aria-expanded="${navOpen}" aria-controls="primary-nav" aria-label="Toggle navigation">${icon('menu')}</button><a class="wordmark" href="#overview" data-go="overview">acadelingo</a></div><div id="primary-nav" class="sidebar ${navOpen?'open':''}"><nav aria-label="Study workspace">${Object.entries(nav).map(([k,[name]])=>`<a href="#${k}" data-go="${k}" ${view===k||view==='reader'&&k==='courses'?'aria-current="page"':''}>${name}</a>`).join('')}</nav></div><div class="header-actions"><button type="button" data-do="demo" class="top-demo">Sample courses</button>${hasCreateCtaInPage?'':'<button type="button" data-do="new-course" class="header-cta">New course</button>'}</div></div></header><main id="main" tabindex="-1" class="main ${view==='reader'?'wide':view==='lab'?'lab-main':''}">${content()}</main></div>`;
}
function cards(coursesList){return `<div class="course-grid">${coursesList.map(c=>`<article class="course-card"><div class="card-top"><span class="tile-icon">${icon(c.subject.toLowerCase().includes('econom')?'activity':'book-open')}</span>${c.sample?'<span class="tag">Sample</span>':''}</div><p class="card-meta" dir="auto">${e(c.subject)}</p><h3 dir="auto">${e(c.name)}</h3><p dir="auto">${e(c.description||c.objective||'Your learning material and academic vocabulary.')}</p><div class="card-foot">${pair(c)}${act('read','Open course','text','arrow-up-right',`data-id="${e(c.id)}"`)}</div></article>`).join('')}</div>`;}
function statTiles(attempts,terms){
  const m=metrics(attempts);
  const need=n=>n===1?' (need 2+)':'';
  const stats=[
    ['Unassisted target accuracy',metricPct(m.independent,m.independentN,true),`${m.independentCorrect}/${m.independentN} first tries without translation help${need(m.independentN)}`,'activity'],
    ['Concept accuracy (preferred)',metricPct(m.conceptAccuracy,m.conceptN,true),`${m.conceptCorrect}/${m.conceptN} first tries in preferred language${need(m.conceptN)}`,'flask-conical'],
    ['Translation reliance',metricPct(m.reliance,m.relianceN,true),`${m.assistedFirstN}/${m.relianceN} first tries used translation help${need(m.relianceN)}`,'languages'],
    ['Independent transfer',metricPct(m.transferAccuracy,m.transferN,true),`${m.transferCorrect}/${m.transferN} unassisted on fresh tasks · ${m.repeatedN} repeats`,'arrow-up-right'],
    ['Terms mastered',terms.filter(t=>termRecord(t).status==='Independent').length,`of ${terms.length} saved terms`,'book-open'],
    ['Review due',terms.filter(t=>isDue(t)).length,'Terms ready for review today','clock-3']
  ];
  return `<div class="stats">${stats.map(([name,value,sub,g])=>`<article class="stat"><div>${icon(g)}<h3>${name}</h3></div><strong>${value}</strong><p>${sub}</p></article>`).join('')}</div>`;
}
function recent(attempts){const sessions=groupSessions(attempts).slice(-5).reverse();return sessions.length?`<ul class="session-list">${sessions.map(s=>`<li><div><strong>${e(s[0].mode==='diagnostic'?'Diagnose':s[0].mode==='transfer'?'Transfer':MODES[s[0].mode]||'Learn')}</strong><small>${e(state.courses.find(c=>c.id===s[0].courseId)?.name||'Course')} · ${date(s[0].at)}</small></div><span>${s.filter(a=>a.correct).length}/${s.length} correct</span></li>`).join('')}</ul>`:'<p class="muted">No completed sessions yet.</p>';}
function demoStageState(c,row,rows){
  const history=byCourse(c),fadedCount=c.terms.filter(t=>adaptiveTerm(t,rows)===4).length;
  const hasDiagnostic=row.history.some(a=>a.mode==='diagnostic');
  const hasGap=row.gap!=='Insufficient Evidence'||(row.knowledge.total>=2&&row.language.total>=2&&row.knowledge.sessions>=2&&row.language.sessions>=2);
  const hasPractice=history.some(a=>a.conceptId===row.id&&!['diagnostic','transfer'].includes(a.mode))||demoOpenedBridge;
  const hasFading=fadedCount>0||demoOpenedFading;
  const hasTransfer=row.transferHistory.length>0;
  const stage=!hasGap?1:!hasPractice?2:!hasFading?3:!hasTransfer?4:5;
  const names=['Dual Mastery assessment','Provisional Language Gap','Personalized Language Bridge','Progressive Language Fading','Independent Transfer Test'];
  return {stage,stageName:names[stage-1],fadedCount,hasDiagnostic,hasGap,hasPractice,hasFading,hasTransfer};
}
function guidedDemoStrip(c,row){
  if(!guidedDemo||!c||!row)return '';
  const {stage,stageName}=demoStageState(c,row,rowsFor(c));
  return `<div class="demo-strip" role="status"><span><strong>Guided Demo</strong> · Stage ${stage} of 5: ${e(stageName)}</span><div class="actions">${act('overview','Full guide','text')}${act('demo-close','Hide','text','x')}</div></div>`;
}
function guidedDemoPanel(c,row,rows){
  if(!guidedDemo||!c||!row)return '';
  const {stage,fadedCount,hasDiagnostic,hasGap,hasPractice,hasTransfer}=demoStageState(c,row,rows);
  const inspected=demoInspectStep?.forStage===stage?demoInspectStep.step:stage;
  const stages=[
    ['Dual Mastery','1. Dual Mastery assessment','Checks conceptual understanding in your preferred language separately from target-language ability.',hasDiagnostic?`${row.knowledge.total} concept · ${row.language.total} target answers`:'Ready (0 answers recorded)'],
    ['Language Gap','2. Provisional Language Gap','Identifies whether difficulty comes from the concept, the language, or both once n≥2 distinct answers exist across rounds.',row.gap!=='Insufficient Evidence'?`Current classification: ${row.gap}`:hasGap?`Developing (${row.knowledge.status} / ${row.language.status})`:'Waiting for ≥2 answers per track'],
    ['Language Bridge','3. Personalized Language Bridge','Focuses reading and terminology practice on the barrier identified, keeping the core concept clear.',demoOpenedBridge||hasPractice?'Bridge activity opened':'Next after diagnosis'],
    ['Adaptive Fading','4. Progressive Language Fading','Fades inline term translations step-by-step only after unassisted target-language evidence.',`${fadedCount} of ${c.terms.length} terms faded`],
    ['Transfer Test','5. Independent Transfer Test','Tests whether you can apply the concept to fresh target-language scenarios without translation help.',hasTransfer?`${row.transferHistory.length} transfer responses recorded`:'Unlocked after diagnostic evidence'],
  ];
  const [,activeTitle,activeDesc,activeState]=stages[inspected-1];
  const stepTag=inspected===stage?'Current step':inspected<stage?'Completed':'Upcoming';
  const nextAction=stage===1
    ?act('diagnose-concept','Start Stage 1: Diagnose','primary','flask-conical',pathScope(row))
    :stage===2
      ?act('continue-path',row.gap==='Knowledge Gap'?'Open Stage 2: Concept Repair':'Open Stage 2: Language Bridge','primary','arrow-right',pathScope(row))
      :stage===3
        ?act('demo-adaptive','Try Stage 4: Adaptive Reader','primary','book-open',pathScope(row))
        :stage===4
          ?act('transfer-start','Run Stage 3: Transfer Test','primary','arrow-right',pathScope(row))
          :act('progress','Review Progress Metrics','primary','chart-no-axes-combined');
  return `<section class="surface block demo-guide" aria-label="Guided Demo walkthrough">
    <div class="section-head"><div><p class="card-meta">Guided Demo · <bdi>${e(c.name)}</bdi> · Live workspace</p><h2>Experience the 5-stage learning loop</h2><p>Your recorded progress starts at zero and updates only from your real answers below.</p></div>${act('demo-close','Hide guide','text','x')}</div>
    <ol class="demo-progress" aria-label="Guided Demo progress">${stages.map(([shortLabel],i)=>{
      const n=i+1,isCurrent=n===stage,isDone=n<stage,isInspected=n===inspected;
      const statusText=isCurrent?'Current':isDone?'Done':n===stage+1?'Next':'Upcoming';
      return `<li class="demo-progress-item ${isCurrent?'current':''} ${isDone?'done':''} ${isInspected?'inspected':''}"><button type="button" class="demo-step-btn" data-do="demo-step" data-step="${n}" ${isCurrent?'aria-current="step"':''} aria-expanded="${isInspected}"><span class="demo-step-num" aria-hidden="true">${isDone?'✓':n}</span><span class="demo-step-label"><strong>${e(shortLabel)}</strong><small>${statusText}</small></span></button></li>`;
    }).join('')}</ol>
    <div class="demo-step-panel" aria-live="polite">
      <div class="demo-step-panel-head"><span class="tag ${inspected<stage?'good':inspected===stage?'':'warn'}">Step ${inspected} of 5 · ${stepTag}</span>${inspected!==stage?`<button type="button" class="btn text demo-step-reset" data-do="demo-step" data-step="${stage}">Back to current step</button>`:''}</div>
      <h3>${e(activeTitle)}</h3>
      <p>${e(activeDesc)}</p>
      <p class="demo-step-status">${e(activeState)}</p>
    </div>
    <div class="actions">${nextAction}${stage>1&&stage<5?act('diagnose-concept','Run diagnostic round','secondary','flask-conical',pathScope(row)):''}${act('progress','View Dual Mastery Map','secondary','chart-no-axes-combined')}</div>
    <details class="illustrative-box"><summary>Illustrative walkthrough (prepared example — separate from your recorded progress)</summary><p><strong>Example scenario only (nothing here is added to your metrics or mastery):</strong> Suppose a learner studying <em>Choice &amp; Opportunity Cost</em> answers preferred-language concept questions accurately (2/2 across 2 rounds) while needing terminology help or missing target-language items (0/2 unassisted).</p><ol><li><strong>Dual Mastery assessment:</strong> Preferred-language concept mastery rises to <em>Demonstrated</em>, while target-language mastery stays <em>Needs support</em>.</li><li><strong>Provisional Language Gap:</strong> Because the concept is clear in the preferred language but blocked in the target language, the system provisionally flags a <strong>Language Gap</strong>.</li><li><strong>Personalized Language Bridge:</strong> Learn highlights only the target-language terms linked to that concept, alongside short practice items.</li><li><strong>Progressive Language Fading:</strong> After distinct unassisted target-language answers across sessions, inline glosses for that specific term fade automatically while unrelated terms keep their help.</li><li><strong>Independent Transfer Test:</strong> Fresh target-language scenarios verify whether the learner can apply the concept without inline translations.</li></ol></details>
  </section>`;
}
function hasActiveAssessment(c){
  if(!c)return false;
  return ['diagnose','transfer'].some(st=>{
    const run=activeLabRun(lab,c.id,st);
    return Boolean(run&&!run.done);
  });
}
function excerptPreview(text,max=260){
  const clean=String(text||'').trim().replace(/\s+/gu,' ');
  if([...clean].length<=max)return clean;
  const chars=[...clean].slice(0,max).join('');
  const stop=Math.max(chars.lastIndexOf('。'),chars.lastIndexOf('. '),chars.lastIndexOf(' '));
  return `${(stop>chars.length*0.55?chars.slice(0,stop+1):chars).trimEnd()}…`;
}
function lessonTitleSize(title){
  const len=[...String(title||'')].length;
  return len<=24?'short':len<=46?'medium':'long';
}
function overviewLesson(c){
  if(!c){
    return `<section class="lesson-split" aria-label="Current lesson"><div class="lesson-meta"><p class="lesson-course">Study workspace</p><h1 class="lesson-title" tabindex="-1">Learn beyond language barriers.</h1><p class="lesson-sub">Upload a TXT file, text-based PDF, or pasted notes to study in your target language — or start with a guided sample.</p><div class="lesson-actions">${act('new-course','Create course','primary')}${act('guided-demo','Guided Demo','text')}</div></div><div class="lesson-reading"><div class="lesson-surface"><p class="lesson-excerpt-label">How the study loop works</p><ol class="lesson-steps"><li><strong>01 Diagnose gaps</strong><span>Separate conceptual understanding from target-language difficulty.</span></li><li><strong>02 Learn with fading</strong><span>Read your TXT, PDF, or pasted notes with term help that fades as you master it.</span></li><li><strong>03 Independent transfer</strong><span>Check whether you can apply ideas in fresh contexts without help.</span></li></ol></div></div></section>`;
  }
  const s=c.sections[section]??c.sections[0];
  const p=s?.paragraphs?.[0];
  const demoToggle=guidedDemo?'':act('guided-demo','Guided Demo','text');
  if(!s||!p){
    return `<section class="lesson-split" aria-label="Current lesson"><div class="lesson-meta"><p class="lesson-course" dir="auto">${e(c.name)} · ${e(c.preferred)} → ${e(c.target)}</p><h1 class="lesson-title ${lessonTitleSize(c.name)}" tabindex="-1" dir="auto">${e(c.name)}</h1><p class="lesson-sub" dir="auto">${e(c.objective||'Add your first reading to begin studying this course.')}</p><div class="lesson-actions">${c.sample?act('read','Open course','primary','',`data-id="${e(c.id)}"`):act('import-material','Add material','primary','',`data-id="${e(c.id)}"`)}${demoToggle}</div></div><div class="lesson-reading"><div class="lesson-surface"><p class="lesson-excerpt-label">Next step</p><p class="lesson-excerpt">${c.sample?'This sample course is ready in the reader.':`Upload a text-based PDF or .txt file, or paste source notes in ${e(c.target)} to begin reading.`}</p><div class="lesson-note">${act('read','Open Course reader','text','',`data-id="${e(c.id)}"`)}</div></div></div></section>`;
  }
  const activeAssess=hasActiveAssessment(c);
  const restricted=level===4||activeAssess;
  const translation=!restricted&&p.translation?excerptPreview(p.translation,320):'';
  const supportNote=activeAssess
    ?`<div class="lesson-note"><p>An assessment round is in progress in Learning Lab. Translations stay hidden until you finish or leave the round.</p>${act('lab','Resume in Learning Lab','text')}</div>`
    :level===4
      ?'<div class="lesson-note"><p>Independent study mode is active. Translations stay hidden until you change Language support in Course reader.</p></div>'
      :translation
        ?`<details class="lesson-translation" ${level===1?'open':''}><summary>Translation</summary><p ${lang(c.preferred)}>${e(translation)}</p></details>`
        :`<div class="lesson-note"><p>Original material only — no translation generated yet. Open Course reader when ready to add learning aids.</p>${act('read','Open in Course reader','text','',`data-id="${e(c.id)}" data-section="${e(s.id)}"`)}</div>`;
  return `<section class="lesson-split" aria-label="Current lesson"><div class="lesson-meta"><p class="lesson-course" dir="auto">${e(c.name)} · ${e(c.preferred)} → ${e(c.target)}</p><h1 class="lesson-title ${lessonTitleSize(s.title)}" tabindex="-1" dir="auto">${e(s.title)}</h1><p class="lesson-sub" dir="auto">${e(c.objective||`${c.subject} · ${s.ref||'Current section'}`)}</p><div class="lesson-actions">${act('read','Continue learning','primary','',`data-id="${e(c.id)}" data-section="${e(s.id)}"`)}${demoToggle}</div></div><div class="lesson-reading"><div class="lesson-surface"><p class="lesson-excerpt-label" dir="auto">${e(s.ref||s.title)}${p.ref&&p.ref!==s.ref?` · ${e(p.ref)}`:''}</p><p class="lesson-excerpt" ${lang(c.target)}>${e(excerptPreview(p.original))}</p>${supportNote}</div></div></section>`;
}
function overview(){
  const c=active();const terms=state.courses.flatMap(x=>x.terms);const due=c?.terms.find(t=>isDue(t));
  const courseRows=state.courses.length
    ?`<ul class="course-rows">${state.courses.slice(0,4).map(course=>`<li class="course-row"><div class="course-row-main"><span class="course-row-title" dir="auto">${e(course.name)}${course.sample?'<span class="course-row-tag">Sample</span>':''}</span>${pair(course)}</div>${act('read',course.id===state.active?'Resume':'Open','text','arrow-right',`data-id="${e(course.id)}"`)}</li>`).join('')}</ul>`
    :'<p class="muted">No courses yet. Create your own course to upload a TXT file, text-based PDF, or pasted notes, or try a guided sample above.</p>';
  const materialShortcut=c&&!c.sample
    ?`<div class="material-shortcut"><span>Add a TXT file, text-based PDF, or pasted notes to <strong dir="auto">${e(c.name)}</strong>.</span>${act('import-material','Add material','text','upload')}</div>`
    :c&&c.sample
      ?`<div class="material-shortcut"><span>Sample courses use fixed readings. Create your own course to upload TXT, text-based PDF, or pasted notes.</span></div>`
      :'';
  return `${overviewLesson(c)}
  ${c&&guidedDemo?guidedDemoPanel(c,chosenRow(rowsFor(c)),rowsFor(c)):''}
  <section class="block">${label('Active courses','Each course has its own source language and learning history.',act('courses','See all courses','text','arrow-up-right'))}${courseRows}${materialShortcut}</section>
  <section class="block overview-snapshot">${label('Learning snapshot','Only activity completed in this browser is counted.',act('progress','View progress','text','arrow-up-right'))}${statTiles(state.attempts,terms)}</section>
  <div class="overview-insights block"><section class="overview-panel">${label('Learning trends')}${trend(state.attempts)}</section><section class="overview-panel">${label('Recommended next')}<div class="next-note"><h3>${due?'Review a due term':c?'Check your starting point':'Try the Guided Demo'}</h3><p>${due?`Practice ${e(due.original)} without seeing the translation first.`:c?'Open Learning Lab to diagnose barriers and practice step by step.':'Walk through Diagnose, Learn, fading, and Transfer in under two minutes.'}</p>${due?act('review-term','Review term','secondary','arrow-right',`data-id="${e(due.id)}" data-course="${e(c.id)}"`):c?act('lab','Open Learning Lab','secondary','arrow-right'):act('guided-demo','Try the Guided Demo','secondary','arrow-right')}</div></section></div>
  <section class="block overview-recent">${label('Recent sessions')}${recent(state.attempts)}</section>`;
}
function courses(){return `${heading('My Courses','Keep each subject, language pair, and source in its own workspace.',state.courses.length?act('new-course','New course','primary','plus'):'')}${state.courses.length?cards(state.courses):noCourse()}<section class="block sample-library">${label('Sample library','Original reading material. Works without a live AI connection.')}${cards(templates)}</section>`;}
function renderParagraph(p,c,display,termLevels){
  if(display===1||display===4)return e(p.original);
  const list=c.terms.filter(t=>t.original&&(display===3||(display===0?termLevels.get(t.id):supportFor(t))<4)&&p.original.includes(t.original)).sort((a,b)=>b.original.length-a.original.length);
  if(!list.length)return e(p.original);
  const lookup=new Map(list.map(t=>[t.original,t]));
  const pat=new RegExp([...lookup.keys()].map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'gu');
  let html='',offset=0;const seen=new Set();
  for(const hit of p.original.matchAll(pat)){
    const t=lookup.get(hit[0]);const k=t.id;
    const auto=display===2||display===0&&termLevels.get(t.id)<=2;
    const show=auto&&!seen.has(k)||revealed.has(k)&&!seen.has(k);
    html+=e(p.original.slice(offset,hit.index))+`<button type="button" class="inline-term ${show?'glossed':''}" data-do="reader-term" data-id="${e(k)}" aria-label="${e(`${t.original}${show?`: ${t.translation}`:' — show term help'}`)}">${e(t.original)}</button>${show?`<span data-lookup-decoration> <bdi class="inline-gloss" ${lang(c.preferred)}>${e(t.translation)}</bdi></span>`:''}`;
    seen.add(k);offset=hit.index+hit[0].length;
  }
  return html+e(p.original.slice(offset));
}
function reader(){
  const c=active();if(!c)return `${heading('Course reader')}${noCourse()}`;
  const rows=rowsFor(c),row=chosenRow(rows),termLevels=new Map(c.terms.map(t=>[t.id,adaptiveTerm(t,rows)]));
  const s=c.sections[section];const relevant=c.terms.filter(t=>s?.paragraphs.some(p=>p.original.includes(t.original)));const term=c.terms.find(t=>t.id===selectedTerm);
  const demoBanner=guidedDemoStrip(c,row);
  const contextBanner=row?`<div class="reader-context surface"><span>Recommended next: <strong>${e(row.route.name)}</strong> · <bdi ${lang(c.preferred)}>${e(row.preferredTitle)}</bdi></span>${act('continue-path','Open in Learning Lab','text','arrow-right',pathScope(row))}</div>`:'';
  const banners=demoBanner||contextBanner?`<div class="reader-banners">${demoBanner}${contextBanner}</div>`:'';
  const modeHint=['Terms fade after unassisted target answers. Switch to On demand or Full bilingual any time.','Original paragraphs alongside translations.','Key term translations shown for terms not yet independent.','Select a term only when you need translation help.','Original text only. Switch support modes any time.'][level];
  return `${heading(c.name,`${c.subject} · ${c.preferred} → ${c.target}${c.sample?' · Sample course':''}`,`<div class="actions">${c.sample?'':act('import-material','Add material','secondary','upload')}${act(c.sample?'remove-sample':'edit-course',c.sample?'Remove sample':'Edit course',c.sample?'text quiet-action':'secondary',c.sample?'x':'settings')}</div>`,'reader-head')}
  ${banners}
  ${!s?empty('file-text','Add your first reading','Upload a text-based PDF or text file, or paste source notes.',act('import-material','Add material','primary','upload')):`<div class="reader-layout"><aside class="reader-nav surface"><details ${panelOpen()}><summary><span>Contents</span><small class="muted nav-summary-meta">${c.sections.length>1?`${section+1} of ${c.sections.length}`:'1 section'}</small></summary><ol>${c.sections.map((x,i)=>`<li><button data-do="section" data-index="${i}" ${section===i?'aria-current="location"':''} dir="auto">${e(x.title)}</button></li>`).join('')}</ol><div class="reader-actions">${act('lab-stage','Diagnose','text','flask-conical','data-stage="diagnose"')}${act('lab-stage','Learn','text','book-marked','data-stage="learn"')}</div></details></aside>
  <article class="reading surface"><div class="reading-control"><span class="tag" dir="auto">${e(s.ref)}</span><label>Language support<select data-change="level">${LEVELS.map((l,i)=>`<option value="${i}" ${level===i?'selected':''}>${l}</option>`).join('')}</select></label></div><h2 dir="auto">${e(s.title)}</h2><p class="muted reading-mode">${modeHint}</p>
  <div class="lookup-toolbar"><div class="actions">${act('lookup-open','Look up term','secondary','languages','aria-describedby="lookup-hint"')}${act('open-glossary','Glossary & practice','text','book-open',`data-id="${e(c.id)}"`)}</div><p id="lookup-hint" data-lookup-hint class="muted">Select a word or phrase in the reading, or open Look up term to enter one.</p></div>
  ${s.paragraphs.map((p,i)=>`<div class="paragraph ${level===1?'bilingual':''}"><div>${p.ref&&p.ref!==s.ref?`<small class="muted" dir="auto">${e(p.ref)}</small>`:''}<p class="source-text" data-reader-source="${i}" tabindex="-1" ${lang(c.target)}>${renderParagraph(p,c,level,termLevels)}</p><div class="lookup-local">${act('lookup-open','Look up selection','secondary','languages',`hidden data-lookup-index="${i}"`)}</div></div>${level===1?`<div class="translated"><p ${lang(c.preferred)}>${e(p.translation||'Translation is not available for this material yet.')}</p>${p.uncertainty?`<small>Translation note: ${e(p.uncertainty)}</small>`:''}</div>`:''}</div>`).join('')}
  <div class="reading-end">${section>0?act('section','Previous section','secondary','',`data-index="${section-1}"`):''}${section<c.sections.length-1?act('section','Next section','secondary','arrow-right',`data-index="${section+1}"`):act('lab-stage','Practice in Learning Lab','primary','arrow-right','data-stage="learn"')}</div></article>
  <aside class="reader-side surface"><details ${panelOpen()}><summary><span>Terminology</span><small class="muted nav-summary-meta">${c.terms.filter(t=>termLevels.get(t.id)===4).length}/${c.terms.length} independent</small></summary>${term?`<div class="term-focus"><h3 ${lang(c.target)}>${e(term.original)}</h3><p ${lang(c.preferred)}>${e(term.translation)} · ${e(term.definition)}</p>${status(term)}</div>`:''}${level===4?'<p class="muted">Switch support modes to see terminology.</p>':relevant.length?`<ul class="glossary-list">${relevant.filter(t=>level!==0||termLevels.get(t.id)<4).map(t=>`<li><button data-do="reader-term" data-id="${e(t.id)}" ${lang(c.target)}>${e(t.original)}</button>${status(t)}</li>`).join('')||'<li>All supported terms in this section are independent.</li>'}</ul>`:'<p class="muted">No saved terms in this section.</p>'}</details><p class="muted reader-side-count">${c.terms.filter(t=>termLevels.get(t.id)===4).length} of ${c.terms.length} terms independent</p></aside></div>`}
  ${c.materials.length?`<details class="surface block material-list" ${!c.sample&&(c.materials.some(hasMissingStages)||c.materials.some(m=>failedMaterialIds.has(m.id)))?'open':''}><summary>Source material ${c.materials.length===1?'(1 item)':`(${c.materials.length} items)`}</summary>${c.materials.map(m=>{const retryAi=!c.sample&&(!m.processed||hasMissingStages(m));const failed=!c.sample&&!m.processed&&failedMaterialIds.has(m.id);return `<div class="material-row"><div><strong dir="auto">${e(m.title)}</strong><small>${m.pages.length} text ${m.pages.length===1?'entry':'entries'} · ${materialStatusLabel(c,m)}${!c.sample?' <span class="tag beta">Beta</span>':''}</small>${failed?'<small>AI generation could not be completed. Original source stays saved — retry or explore sample courses.</small>':''}</div>${retryAi?`<div class="actions">${act('analyze',hasMissingStages(m)?'Retry missing stages':failed?'Retry learning aids':'Generate learning aids','secondary','languages',`data-id="${e(m.id)}"`)}${failed||hasMissingStages(m)?act('demo','Sample courses','text'):''}</div>`:''}</div>`;}).join('')}${c.objectives?.length?`<h3>Learning objectives</h3><ul>${c.objectives.map(o=>`<li ${lang(c.preferred)}>${e(o)}</li>`).join('')}</ul>`:''}</details>`:''}`;
}
function bankFor(c,wanted,termId){
  const practice=q=>!['diagnostic','transfer'].includes(q.mode);
  let pool=wanted===AUTO_PRACTICE_MODE?c.questions.filter(practice):c.questions.filter(q=>q.mode===wanted);
  if(termId){
    const direct=c.questions.filter(q=>(q.assessedTermIds??q.termIds).includes(termId)&&practice(q));
    pool=direct.length?direct:c.questions.filter(q=>q.termIds.includes(termId)&&practice(q));
  }
  if((wanted==='review'||wanted===AUTO_PRACTICE_MODE)&&!termId){const due=new Set(c.terms.filter(t=>isDue(t)||termRecord(t).status==='Needs support').map(t=>t.id));const targeted=c.questions.filter(q=>practice(q)&&(q.assessedTermIds??q.termIds).some(id=>due.has(id)));if(targeted.length&&(wanted===AUTO_PRACTICE_MODE||targeted.some(q=>q.mode===wanted)))pool=wanted===AUTO_PRACTICE_MODE?targeted:targeted.filter(q=>q.mode===wanted);}
  if(wanted==='diagnostic'){
    const counts=Map.groupBy(pool,q=>q.conceptId);
    pool=[...counts.values()].sort((a,b)=>b.length-a.length)[0]||[];
  }
  const seen=new Set(byCourse(c).map(a=>a.questionId));
  return [...pool].sort((a,b)=>Number(seen.has(a.id))-Number(seen.has(b.id))).slice(0,wanted==='diagnostic'?4:3);
}
function start(wanted,termId){
  const c=active();if(!c)return;
  const items=bankFor(c,wanted,termId);
  if(!items.length){notify('No matching questions yet. Generate questions from your source or try a sample course.','warning');return;}
  begin(c,wanted,items);
}
function begin(c,wanted,items,row){
  const {stage}=beginLabRun(lab,c.id,{id:id(),courseId:c.id,mode:wanted,conceptId:row?.id||courseLab(c).conceptId||'',items,index:0,results:[],assistance:0,choice:null,done:false,feedback:'',draft:''});
  go('lab',{stage});
  focusQuestion();
}
function startDiagnostic(c,row){
  const cl=courseLab(c);cl.conceptId=row.id;
  const items=diagnosticItems(c,byCourse(c),row.id);
  if(items.length){begin(c,'diagnostic',items,row);return;}
  if(c.sample){notify('No fresh diagnostic items remain for this sample concept. Choose another concept or continue to Learn.','warning');return;}
  generateDialog(c,'diagnostic',row.id);
}
function startLearnPractice(c,row){
  const cl=courseLab(c);
  if(!row){
    const fallbackItems=bankFor(c,isValidPracticeMode(cl.practiceMode)?cl.practiceMode:AUTO_PRACTICE_MODE);
    if(fallbackItems.length){begin(c,fallbackItems[0].mode,fallbackItems);return;}
    if(c.sample){notify('No matching practice questions remain for this course.','warning');return;}
    generateDialog(c,cl.practiceMode===AUTO_PRACTICE_MODE?'review':cl.practiceMode,'');
    return;
  }
  cl.conceptId=row.id;
  const requestedMode=isValidPracticeMode(cl.practiceMode)?cl.practiceMode:AUTO_PRACTICE_MODE;
  const selection=selectLearnPractice(c,byCourse(c),row,requestedMode);
  if(selection.items.length){begin(c,selection.effectiveMode,selection.items,row);return;}
  if(!c.sample){generateDialog(c,selection.isAuto?'review':selection.requestedMode,row.id);return;}
  const altText=selection.alternatives.length
    ?`Available in ${row.preferredTitle}: ${selection.alternatives.map(a=>a.label).join(', ')}.`
    :'Continue to Transfer or choose another concept.';
  notify(selection.isAuto
    ?`All practice questions for ${row.preferredTitle} are complete. ${altText}`
    :`No fresh ${MODES[selection.requestedMode]||selection.requestedMode} questions remain for ${row.preferredTitle}. ${altText}`,'warning');
  render();
}
function startTransfer(c,row){
  const cl=courseLab(c);cl.conceptId=row.id;
  if(!hasDiagnosticBaseline(row)){
    startDiagnostic(c,row);
    notify('Start with a preferred- and target-language diagnostic before taking the transfer test.','warning');
    return;
  }
  const pool=freshQuestions(c,byCourse(c),row.id,q=>q.mode==='transfer'&&q.transferMode===cl.transferMode);
  const items=pool.filter(q=>!q.rubric).slice(0,3);
  if(cl.transferWritten&&pool.some(q=>q.rubric))items.splice(Math.min(2,items.length),1,pool.find(q=>q.rubric));
  if(items.length){begin(c,'transfer',items,row);return;}
  if(c.sample){notify('No fresh questions remain for this task. Customize the transfer mode or choose another concept.','warning');return;}
  generateDialog(c,'transfer',row.id,cl.transferMode);
}
function generateDialog(c,wanted,concept='',task=''){
  aiDialog('Generate a fresh round','generate',c,`data-mode="${e(wanted)}" data-concept="${e(concept)}" data-task="${e(task)}"`,'Generate fresh questions grounded in an excerpt from this course.','Generate questions');
}
function focusQuestion(){document.querySelector('#question-heading')?.focus({preventScroll:true});}

function labStepper(c,cl,compact=false){
  const labels={diagnose:['1. Diagnose','Check gaps'],learn:['2. Learn','Guided practice'],transfer:['3. Transfer','Independent check']};
  return `<nav class="lab-steps${compact?' compact-steps':''}" aria-label="Learning Lab stages">${LAB_STAGES.map(key=>{
    const [title,sub]=labels[key];
    const activeStage=cl.stage===key;
    const hasActiveRun=Boolean(activeLabRun(lab,c.id,key)&&!activeLabRun(lab,c.id,key).done);
    return `<button type="button" class="lab-step ${activeStage?'active':''}" data-do="lab-stage" data-stage="${key}" ${activeStage?'aria-current="step"':''}><strong>${title}</strong><small>${hasActiveRun?'In progress':sub}</small></button>`;
  }).join('')}</nav>`;
}

function diagnoseSetupView(c,row,rows){
  if(!row)return empty('file-text','Generate course concepts first','Open your course material to generate concepts, terms, and diagnostic items.',act('read','Open course','primary','book-open',`data-id="${e(c.id)}"`));
  const hasDiagItems=diagnosticItems(c,byCourse(c),row.id).length>0;
  const diagMissingMat=hasDiagItems?null:missingStageMaterial(c,row,'diagnostic');
  const baselineReady=hasDiagnosticBaseline(row);
  return `<section class="surface lab-intro">
    <p class="card-meta">Stage 1 · Diagnose · ${e(c.name)} (${e(c.preferred)} → ${e(c.target)})</p>
    <h2 ${lang(c.preferred)}>${e(row.preferredTitle)}</h2>
    ${rows.length>1?`<div class="lab-controls"><label>Concept<select data-change="lab-concept">${rows.map(item=>`<option ${lang(c.preferred)} value="${e(item.id)}" ${item.id===row.id?'selected':''}>${e(item.preferredTitle)}</option>`).join('')}</select></label></div>`:''}
    ${diagMissingMat
      ?`<p class="muted" role="status"><span class="tag beta">Beta</span> <strong>Diagnostic assessment unavailable.</strong> AI-generated materials may occasionally be incomplete or fail validation; no unverified questions or mastery scores were added. Your translations, concepts, and terms are ready.</p>
        <div class="actions">${act('lab-stage','Continue to Learn','primary','arrow-right','data-stage="learn"')}${act('analyze','Retry missing stages','secondary','languages',`data-id="${e(diagMissingMat.id)}"`)}${act('demo','Sample courses','text')}</div>`
      :!hasDiagItems
        ?`<div class="assist-note" role="status"><strong>All saved diagnostic rounds for ${e(row.preferredTitle)} are complete.</strong><p>${row.gap!=='Insufficient Evidence'?`Current diagnostic profile: ${e(row.gap)}. `:''}${c.sample?'Continue to Learn or Transfer for this concept, or switch concepts above.':'You can generate a fresh diagnostic round <span class="tag beta">Beta</span> (AI-generated items may occasionally be incomplete and can be retried), or continue to Learn or Transfer.'}</p></div>
          <div class="actions">${act('lab-stage','Continue to Learn','primary','arrow-right','data-stage="learn"')}${baselineReady?act('lab-stage','Continue to Transfer','secondary','arrow-right','data-stage="transfer"'):''}${!c.sample?act('diagnose-concept','Generate fresh diagnostic','secondary','flask-conical',pathScope(row)):''}</div>`
        :`<p>Checks conceptual understanding in <bdi>${e(c.preferred)}</bdi> separately from <bdi>${e(c.target)}</bdi> terminology, reading, and application.</p>
        <div class="actions">${act('diagnose-concept','Start diagnostic','primary','arrow-right',pathScope(row))}</div>`}
  </section>`;
}

function learnStageView(c,row,rows,cl){
  const selectedMode=isValidPracticeMode(cl.practiceMode)?cl.practiceMode:AUTO_PRACTICE_MODE;
  if(!row){
    const fallbackPool=bankFor(c,selectedMode);
    return `<section class="surface lab-intro"><p class="card-meta">Stage 2 · Learn</p><h2>Focused practice</h2><p>Practice target-language terminology and reading before taking a transfer check.</p><div class="actions">${fallbackPool.length?act('learn-practice','Start targeted practice','primary','arrow-right'):act('read','Open course','primary','book-open',`data-id="${e(c.id)}"`)}${act('open-glossary','Review glossary vocabulary','text','book-open',`data-id="${e(c.id)}"`)}</div></section>`;
  }
  const termLevels=new Map(c.terms.map(t=>[t.id,adaptiveTerm(t,rows)]));
  const linkedTerms=c.terms.filter(t=>row.termIds.includes(t.id));
  const matchSection=learningExcerptSection(c,row);
  const excerptParagraphs=matchSection?matchSection.paragraphs.slice(0,2):[];
  const fadedCount=linkedTerms.filter(t=>termLevels.get(t.id)===4).length;
  const selection=selectLearnPractice(c,byCourse(c),row,selectedMode);
  const practiceName=practiceModeLabel(selectedMode,row);
  const hasPracticeItems=c.questions.some(q=>q.conceptId===row.id&&!['diagnostic','transfer'].includes(q.mode));
  const practiceMissingMat=hasPracticeItems?null:missingStageMaterial(c,row,'practice');
  const exhaustedNote=!practiceMissingMat&&!selection.items.length
    ?(selection.isAuto||!selection.alternatives.length
      ?`<div class="assist-note" role="status"><strong>All practice questions for ${e(row.preferredTitle)} are complete.</strong><p>${c.sample?'All saved practice questions for this concept have been answered. You can review vocabulary, continue to Transfer, or switch concepts above.':'All saved practice questions for this concept have been answered. Generate fresh questions <span class="tag beta">Beta</span> (AI-generated items may occasionally be incomplete and can be retried), review vocabulary, or continue to Transfer.'}</p></div>`
      :`<div class="assist-note" role="status"><strong>No fresh ${e(MODES[selectedMode])} questions remain for ${e(row.preferredTitle)}.</strong><p>Available in this concept: ${selection.alternatives.map(a=>`${e(a.label)} (${a.count})`).join(', ')}.${c.sample?'':' You can also generate fresh AI questions <span class="tag beta">Beta</span>.'}</p></div>`)
    :'';
  const learnActions=practiceMissingMat
    ?`${act('analyze','Retry missing stages','secondary','languages',`data-id="${e(practiceMissingMat.id)}"`)}${act('open-glossary','Review glossary vocabulary','primary','book-open',`data-id="${e(c.id)}"`)}${act('demo','Sample courses','text')}`
    :selection.items.length
      ?`${act('learn-practice',selection.isAuto?'Start recommended practice':`Start ${MODES[selectedMode]}`,'primary','arrow-right',pathScope(row))}${row.gap==='Independent'?act('lab-stage','Continue to Transfer','secondary','arrow-right','data-stage="transfer"'):''}`
      :`${!selection.isAuto&&selection.alternatives.length?`${selection.alternatives.map(a=>act('select-practice-mode',`Use ${a.label} (${a.count})`,'secondary','arrow-right',`data-mode="${e(a.mode)}"`)).join('')}${act('select-practice-mode','Use recommended practice','text','arrow-right','data-mode="auto"')}`:''}${!c.sample?act('learn-practice',selection.isAuto?'Generate fresh questions':`Generate ${MODES[selectedMode]} questions`,'primary','plus',pathScope(row)):''}${act('lab-stage','Continue to Transfer',c.sample&&(!selection.alternatives.length||selection.isAuto)?'primary':'secondary','arrow-right','data-stage="transfer"')}${act('open-glossary','Review glossary vocabulary','text','book-open',`data-id="${e(c.id)}"`)}`;
  return `<section class="surface lab-intro learn-stage">
    <div class="section-head"><div><p class="card-meta">Stage 2 · Learn · Recommended route</p><h2>${e(row.route.name)}</h2></div><span class="tag gap">${e(row.gap)}</span></div>
    ${rows.length>1?`<div class="lab-controls"><label>Concept<select data-change="lab-concept">${rows.map(item=>`<option ${lang(c.preferred)} value="${e(item.id)}" ${item.id===row.id?'selected':''}>${e(item.preferredTitle)}</option>`).join('')}</select></label></div>`:''}
    <p><strong ${lang(c.preferred)}>${e(row.preferredTitle)}:</strong> ${e(gapReason(row))}</p>
    <p class="muted">${e(row.route.objective)}</p>
    <div class="learn-focus">
      ${row.gap==='Language Gap'||row.gap==='Dual Gap'
        ?`<h3>Key terminology to bridge</h3>${linkedTerms.length?`<ul class="bridge-terms">${linkedTerms.map(t=>`<li><strong ${lang(c.target)}>${e(t.original)}</strong> · <bdi ${lang(c.preferred)}>${e(t.translation)}</bdi>${t.example?`<p ${lang(c.target)}>${e(t.example)}</p>`:''}</li>`).join('')}</ul>`:`<p ${lang(c.preferred)}>${e(row.definition)}</p>`}`
        :`<h3>Concept focus</h3><p ${lang(c.preferred)}>${e(row.definition)}</p>${linkedTerms.length?`<p class="muted">Linked terms: ${linkedTerms.map(t=>`<bdi ${lang(c.target)}>${e(t.original)}</bdi> (<bdi ${lang(c.preferred)}>${e(t.translation)}</bdi>)`).join(', ')}</p>`:''}`}
    </div>
    ${excerptParagraphs.length?`<div class="learn-excerpt">
      <div class="reading-control">
        <h3>Original material · <span dir="auto">${e(matchSection.title)}</span></h3>
        <label>Language support<select data-change="level">${LEVELS.map((l,i)=>`<option value="${i}" ${level===i?'selected':''}>${e(l)}</option>`).join('')}</select></label>
      </div>
      ${excerptParagraphs.map(p=>`<div class="paragraph ${level===1?'bilingual':''}"><p class="source-text" ${lang(c.target)}>${renderParagraph(p,c,level,termLevels)}</p>${level===1?`<div class="translated"><p ${lang(c.preferred)}>${e(p.translation||'Translation is not available for this material yet.')}</p></div>`:''}</div>`).join('')}
      <p class="muted">${linkedTerms.length?`${fadedCount} of ${linkedTerms.length} linked terms faded automatically based on unassisted evidence.`:''} ${act('read','Open full reading','text','book-open',`data-id="${e(c.id)}" data-section="${e(matchSection.id)}"`)}</p>
    </div>`:''}
    <div class="actions">${act('open-glossary','Review glossary vocabulary','text','book-open',`data-id="${e(c.id)}"`)}</div>
    <details class="customize-box">
      <summary>Practice focus: ${e(practiceName)}</summary>
      <div class="customize-fields">
        <label>Practice mode<select data-change="practice-mode"><option value="auto" ${selectedMode==='auto'?'selected':''}>Recommended (auto)</option>${Object.entries(MODES).map(([k,v])=>`<option value="${k}" ${k===selectedMode?'selected':''}>${e(v)}</option>`).join('')}</select></label>
      </div>
    </details>
    ${practiceMissingMat?`<p class="muted" role="status"><span class="tag beta">Beta</span> <strong>Practice questions unavailable.</strong> AI-generated items may occasionally be incomplete or fail validation; core reading, translations, concepts, and glossary vocabulary remain available.</p>`:''}
    ${exhaustedNote}
    <div class="actions">${learnActions}</div>
  </section>`;
}

function assessment(){
  const c=active();
  if(!c)return `<div class="lab-shell">${heading('Learning Lab','Diagnose barriers, learn with adaptive fading, and verify independent transfer.')}${noCourse()}</div>`;
  const cl=courseLab(c),stage=cl.stage,rows=rowsFor(c),run=activeLabRun(lab,c.id,stage);
  const activeRound=Boolean(run&&!run.done);
  const row=chosenRow(rows,run?.conceptId||cl.conceptId);
  if(row&&!cl.conceptId)cl.conceptId=row.id;
  let html=`<div class="lab-shell${activeRound?' lab-active':''}">${heading('Learning Lab',activeRound?'':'Diagnose barriers, learn with adaptive fading, and verify independent transfer.',available(),activeRound?'lab-head-compact':'')}`;
  html+=labStepper(c,cl,activeRound);
  if(guidedDemo&&!activeRound)html+=guidedDemoStrip(c,row);

  if(!run){
    if(stage==='diagnose')return `${html}${diagnoseSetupView(c,row,rows)}</div>`;
    if(stage==='learn')return `${html}${learnStageView(c,row,rows,cl)}</div>`;
    return `${html}${transferConfig(c,row,cl.transferMode,cl.transferWritten,rows,hasDiagnosticBaseline(row))}</div>`;
  }

  const defer=stage==='diagnose'||stage==='transfer';
  if(run.done){
    if(stage==='diagnose'){
      const summary=diagnostic(run.results);
      const classification=row?row.gap:summary[0];
      const explanation=row?gapReason(row):summary[1];
      return `${html}<section class="surface lab-intro">
        <p class="card-meta">Stage 1 · Diagnose · Complete</p>
        <h2 id="question-heading" tabindex="-1">${e(classification)}</h2>
        <p>${e(explanation)}</p>
        ${row?`<dl class="summary-grid"><div><dt>Concept track (${e(c.preferred)})</dt><dd>${e(row.knowledge.status)} (${row.knowledge.correct}/${row.knowledge.total} unassisted)</dd></div><div><dt>Language track (${e(c.target)})</dt><dd>${e(row.language.status)} (${row.language.correct}/${row.language.total} unassisted)</dd></div></dl>`:`<p class="muted">Based on ${run.results.length} comparable items.</p>`}
        <div class="actions">${row?act('continue-path','Continue to personalized learning','primary','arrow-right',pathScope(row)):act('lab-stage','Continue to personalized learning','primary','arrow-right','data-stage="learn"')}${act('end-run','Back to Diagnose','secondary')}</div>
        <details class="details-box"><summary>View assessment details</summary><ol class="result-list">${run.results.map((a,i)=>`<li><strong>${a.correct===null?'Uncertain':a.correct?'Correct':'Incorrect'} · ${e(a.language)} · ${['No help used','Terminology help','Full translation'][a.assistance]}${a.first?'':' · Repeat'}</strong><p ${lang(a.language)}>${e(a.question)}</p><p ${lang(c.preferred)}>${e(a.explanation||run.items[i]?.explanation)}</p></li>`).join('')}</ol></details>
      </section></div>`;
    }
    if(stage==='transfer'){
      const report=transferSummary(c,row,run.results,byCourse(c));
      const nextBtn=row&&row.gap!=='Independent'
        ?act('continue-path',`Return to Learn (${row.route.name})`,'primary','arrow-right',pathScope(row))
        :act('progress','View Progress','primary','chart-no-axes-combined');
      return `${html}<section class="surface lab-intro">
        <p class="card-meta">Stage 3 · Transfer · Complete</p>
        <h2 id="question-heading" tabindex="-1">Transfer results</h2>
        ${report.summaryHtml}
        <div class="actions">${nextBtn}${act('end-run','Back to Transfer','secondary')}</div>
        <details class="details-box"><summary>View assessment evidence</summary>${report.evidenceHtml}<ol class="result-list">${run.results.map((a,i)=>`<li><strong>${a.correct===null?'Uncertain':a.correct?'Correct':'Incorrect'} · ${e(a.language)} · ${['No help used','Terminology help','Full translation'][a.assistance]}${a.first?'':' · Repeat'}</strong><p ${lang(a.language)}>${e(a.question)}</p><p ${lang(c.preferred)}>${e(a.explanation||run.items[i]?.explanation)}</p></li>`).join('')}</ol></details>
      </section></div>`;
    }
    const m=metrics(run.results);
    return `${html}<section class="surface lab-intro">
      <p class="card-meta">Stage 2 · Learn · Practice complete</p>
      <h2 id="question-heading" tabindex="-1">Round complete</h2>
      <p>${run.results.filter(a=>a.correct).length} of ${run.results.length} correct. Unassisted target accuracy: ${metricPct(m.independent,m.independentN)} (${m.independentCorrect}/${m.independentN}). Translation reliance: ${metricPct(m.reliance,m.relianceN)} (${m.assistedFirstN}/${m.relianceN}).</p>
      <div class="actions">${act('lab-stage','Continue to Transfer','primary','arrow-right','data-stage="transfer"')}${act('end-run','Back to Learn','secondary')}</div>
      <details class="details-box"><summary>View practice answers</summary><ol class="result-list">${run.results.map((a,i)=>`<li><strong>${a.correct===null?'Uncertain':a.correct?'Correct':'Incorrect'} · ${['Independent','Terminology help','Full translation'][a.assistance]}${a.first?'':' · Repeat'}</strong><p ${lang(a.language||c.target)}>${e(a.question)}</p><p ${lang(c.preferred)}>${e(run.items[i]?.explanation||a.explanation)}</p></li>`).join('')}</ol></details>
    </section></div>`;
  }

  const q=currentQ(),answered=run.results.length>run.index;
  const preferred=q.evidenceType===TYPES.preferred,promptLanguage=preferred?c.preferred:c.target;
  const draft=e(run.draft||'');
  const terms=q.termIds.map(key=>c.terms.find(t=>t.id===key)).filter(Boolean);
  const stageBadge=stage==='diagnose'?'Stage 1 · Diagnose':stage==='transfer'?'Stage 3 · Transfer':'Stage 2 · Learn';
  return `${html}<section class="surface question-card"><div class="question-meta"><span>${stageBadge} · Question ${run.index+1} of ${run.items.length}</span><span class="tag">${['Independent','Terminology help used','Full translation used'][run.assistance]}</span></div><progress aria-label="Questions completed" max="${run.items.length}" value="${run.results.length}"></progress>${q.passage?`<blockquote ${lang(q.manual?c.preferred:promptLanguage)}>${e(q.passage)}</blockquote>`:''}<h2 id="question-heading" tabindex="-1" ${lang(q.manual?'English':promptLanguage)}>${e(q.prompt)}</h2><p class="muted" dir="auto">${e(q.ref)} · ${e(q.difficulty)}</p>${defer?`<p class="muted">${preferred?'Concept check':stage==='transfer'?TRANSFER_MODES[q.transferMode]||'Transfer task':'Target-language check'} in <bdi>${e(promptLanguage)}</bdi></p>`:''}
  ${run.assistance>=1?`<div class="assist-note" role="status"><strong>Key terms</strong>${terms.length?`<ul>${terms.map(t=>`<li><bdi ${lang(c.target)}>${e(t.original)}</bdi>: <bdi ${lang(c.preferred)}>${e(t.translation)}</bdi></li>`).join('')}</ul>`:'<p>No glossary terms for this item. You can still reveal the question translation.</p>'}</div>`:''}
  ${run.assistance===2?`<div class="assist-note" ${lang(c.preferred)}>${q.translatedPassage?`<p>${e(q.translatedPassage)}</p>`:''}<p>${e(q.translatedPrompt)}</p></div>`:''}
  <form data-form="answer"><fieldset ${answered?'disabled':''}><legend class="sr-only">Choose one answer</legend><div class="answers">${q.rubric?`<label>Short answer<textarea name="typed" maxlength="1200" rows="3" required ${lang(promptLanguage)}>${draft}</textarea></label><p class="muted">If an answer can’t be evaluated reliably, it is marked uncertain and doesn’t affect mastery.</p>${!c.sample?`<label class="check"><input type="checkbox" name="consent"> Use AI rubric feedback if a local match isn’t found. This sends this answer, prompt and source excerpt to the configured provider.</label>`:''}`:q.manual?`<label>Original term<input name="typed" dir="auto" maxlength="250" value="${draft}" required ${lang(c.target)}></label>`:q.options.map((o,i)=>`<label class="answer ${answered&&run.choice===i?'chosen':''}"><input type="radio" name="choice" value="${i}" ${run.choice===i?'checked':''} required><span><span ${lang(promptLanguage)}>${e(o)}</span>${run.assistance===2?`<small ${lang(c.preferred)}>${e(q.translatedOptions[i])}</small>`:''}</span></label>`).join('')}</div></fieldset>
  ${answered?`<div id="answer-result" tabindex="-1" role="status" class="assist-note"><strong>${defer?'Response saved':run.results.at(-1).correct?'Correct':'Not quite'}</strong><p ${defer?'':lang(c.preferred)}>${defer?'You’ll see the evidence and explanations at the end of the round.':e(q.explanation)}</p></div>`:''}
  <div class="actions">${answered?act('next-question',run.index+1<run.items.length?'Next question':'See results','primary','arrow-right'):`<button type="submit" class="btn primary">Submit answer</button>${!preferred&&run.assistance<2?act('assist',run.assistance===0?'Show key terms':'Translate question','secondary','languages'):''}`}${act('end-run','Leave round','text')}</div></form>
  ${answered&&!defer&&!c.sample&&!q.manual&&!q.rubric?`<details class="written"><summary>Check a written explanation with AI</summary><p>Optional feedback only. This does not change your score.</p><form data-form="feedback"><label>In your own words<textarea name="answer" maxlength="1200" required></textarea></label>${consentLine()}<button class="btn secondary">Check explanation</button><p role="status" data-feedback ${lang(c.preferred)}>${e(run.feedback)}</p></form></details>`:''}</section></div>`;
}

function dictionary(){
  const course=glossaryUI.demo?glossaryExample:glossaryCourse();
  const personal=glossaryPanel({courses:state.courses,course,query:glossaryUI.query,demo:glossaryUI.demo,run:glossaryUI.run?.courseId===course?.id?glossaryUI.run:null,enough:!glossaryUI.demo&&course?practiceInputs(course).enough:false});
  const all=state.courses.flatMap(c=>c.terms.map(t=>({c,t})));const q=dict.query.toLocaleLowerCase().trim();
  const entries=all.filter(({c,t})=>(!dict.course||c.id===dict.course)&&(!dict.subject||c.subject===dict.subject)&&(!dict.language||c.target===dict.language)&&(!dict.status||termRecord(t).status===dict.status)&&(!dict.due||isDue(t))&&(!q||[t.original,t.translation,t.definition].some(s=>s.toLocaleLowerCase().includes(q))));
  const filter=(k,name,values)=>`<label>${name}<select data-dict="${k}"><option value="">All</option>${[...new Set(values)].sort().map(v=>`<option ${dict[k]===v?'selected':''} value="${e(v)}">${e(v)}</option>`).join('')}</select></label>`;
  return `${heading('Academic Dictionary','Keep the meaning tied to the subject and the original source.',state.courses.length?act('new-term','Add term','primary','plus'):'')}${personal}${state.courses.length?'<h2 class="dictionary-bank-heading">Course terminology</h2>':''}${state.courses.length?`<div class="surface filters"><label class="query">Search terms<input type="text" data-dict="query" value="${e(dict.query)}" placeholder="Search a term or definition"></label><label>Course<select data-dict="course"><option value="">All</option>${state.courses.map(c=>courseOption(c,dict.course)).join('')}</select></label>${filter('subject','Subject',state.courses.map(c=>c.subject))}${filter('language','Target language',state.courses.map(c=>c.target))}${filter('status','Mastery',STATUSES)}<label class="check"><input type="checkbox" data-dict="due" ${dict.due?'checked':''}> Due only</label></div><div class="dictionary-grid">${entries.map(({c,t})=>{const r=termRecord(t);return `<article class="surface term-card"><div class="card-top"><span class="card-meta" dir="auto">${e(c.name)}</span>${status(t)}</div><h2 ${lang(c.target)}>${e(t.original)}</h2><p class="term-translation" ${lang(c.preferred)}>${e(t.translation)}</p><p ${lang(c.preferred)}>${e(t.definition)}</p>${t.example?`<blockquote ${lang(c.target)}>${e(t.example)}</blockquote>`:''}<p class="muted" dir="auto">Source: ${e(t.ref||'Manually added')}</p><details><summary>Review history</summary><p>${r.independent} independent correct · ${r.assisted} assisted correct · ${r.incorrect} incorrect</p><p>Last: ${date(r.lastReview)} · Next: ${date(r.nextReview)} · ${r.requests} reading help requests · ${r.encounters} reading encounters</p></details><div class="actions">${act('review-term','Review','secondary','book-marked',`data-id="${e(t.id)}" data-course="${e(c.id)}"`)}${act('speak','Pronounce','text','headphones',`data-id="${e(t.id)}" data-course="${e(c.id)}"`)}${act('edit-term','Edit','text','',`data-id="${e(t.id)}" data-course="${e(c.id)}"`)}</div></article>`;}).join('')}</div>${entries.length?'':empty('search','No matching terms','Clear your filters or add a term from your course material.')}`:noCourse()}`;
}

function progress(){
  if(!state.courses.length)return `${heading('Progress','Course-level readiness, dual mastery evidence, and target-language independence.')}${noCourse()}`;
  const c=state.courses.find(x=>x.id===progressCourse),attempts=c?byCourse(c):state.attempts,terms=c?c.terms:state.courses.flatMap(x=>x.terms),m=metrics(attempts);
  const focusCourse=c||active();
  const focusRows=focusCourse?rowsFor(focusCourse):[];
  const changes=attempts.slice().reverse().flatMap(a=>(a.changes||[]).map(change=>({...change,at:a.at}))).slice(0,8);
  const nextStage=terms.some(t=>isDue(t)||termRecord(t).status==='Needs support')?'learn':m.total?'learn':'diagnose';
  return `${heading('Progress','Course-level readiness, dual mastery evidence, and target-language independence.',`<label class="compact">Course<select data-change="progress"><option value="">All courses</option>${state.courses.map(x=>courseOption(x,progressCourse)).join('')}</select></label>`)}
  ${statTiles(attempts,terms)}
  ${focusCourse?`${readinessView(focusRows,byCourse(focusCourse),focusCourse.name)}${masteryMap(focusCourse,focusRows,mapFilters)}`:''}
  <div class="split block"><section class="surface">${label('Learning trends','Session lines appear once a session has at least 2 eligible target-language attempts.')}${trend(attempts)}</section><section class="surface">${label('Support used on first tries',`${m.relianceN} eligible target-language attempts · ${m.total} total answers`)}${m.relianceN?m.distribution.map((n,i)=>`<div class="bar-row"><span>${['Unassisted','Terminology help','Full translation'][i]}</span><span>${n}/${m.relianceN}</span><meter min="0" max="${m.relianceN}" value="${n}" aria-label="${['Unassisted','Terminology help','Full translation'][i]} eligible target first attempts"></meter></div>`).join(''):'<p class="muted">Complete a target-language round to see translation reliance.</p>'}${m.total?`<p class="muted">Preferred-language concept checks: ${m.conceptN} · Repeated practice: ${m.repeatedN} · Independent transfer: ${m.transferN}${m.uncertainN?` · Uncertain writing: ${m.uncertainN}`:''}</p>`:''}<div class="rule-note"><strong>Recommended next step</strong><p>${terms.some(t=>isDue(t)||termRecord(t).status==='Needs support')?'Review terms marked due or needing support before starting new material.':m.total?'Try a fresh independent item in Learning Lab.':'Run Diagnose in Learning Lab to collect your first evidence.'}</p>${act('lab-stage',nextStage==='diagnose'?'Open Diagnose':'Open Learn','text','arrow-right',`data-stage="${nextStage}"`)}</div></section></div>
  <details class="surface block details-section"><summary>Course comparison (${state.courses.length})</summary><div class="table-wrap"><table><thead><tr><th>Course</th><th>Unassisted target accuracy</th><th>Concept accuracy (preferred)</th><th>Translation reliance</th><th>Independent terms</th><th>Terms reviewed</th></tr></thead><tbody>${(c?[c]:state.courses).map(x=>{const z=metrics(byCourse(x));return `<tr><th scope="row" dir="auto">${e(x.name)}</th><td>${metricPct(z.independent,z.independentN,true)} (n=${z.independentN})</td><td>${metricPct(z.conceptAccuracy,z.conceptN,true)} (n=${z.conceptN})</td><td>${metricPct(z.reliance,z.relianceN,true)} (n=${z.relianceN})</td><td>${x.terms.filter(t=>supportFor(t)===4).length}/${x.terms.length}</td><td>${x.terms.filter(t=>termRecord(t).lastReview).length}</td></tr>`;}).join('')}</tbody></table></div></details>
  <details class="surface block details-section"><summary>Recent mastery changes (${changes.length})</summary>${changes.length?`<ul class="session-list">${changes.map(r=>`<li><div><strong dir="auto">${e(r.term)}</strong><small>${e(r.from)} → ${e(r.to)}</small></div><span>${date(r.at)}</span></li>`).join('')}</ul>`:'<p class="muted">No mastery changes recorded yet.</p>'}</details>
  <details class="surface block details-section"><summary>Recent sessions (${groupSessions(attempts).length})</summary>${recent(attempts)}</details>`;
}

const busyTokens=new WeakMap();
function settings(){const mastery={...THRESHOLDS,...state.profile.mastery};return `${heading('Settings','Your learning data stays in this browser unless you export it or approve an AI request.')}<div class="settings-grid"><section class="surface">${label('Learner preferences')}<form data-form="preferences" class="form-stack"><label>Preferred name <small>(optional)</small><input name="name" value="${e(state.profile.name)}" maxlength="60"></label><div class="form-row">${state.profile.intervals.map((v,i)=>`<label>${['Early review','Developing','Independent'][i]} (days)<input type="number" name="interval${i}" min="1" max="365" value="${v}" required></label>`).join('')}</div><details class="mastery-settings"><summary>Mastery evidence thresholds</summary><p class="muted">These settings apply to your recorded evidence. Mastery still requires distinct questions across rounds.</p><div class="form-row">${Object.entries({minimum:'Minimum answers',correct:'Correct streak',misses:'Recent misses',sessions:'Distinct rounds'}).map(([k,label])=>`<label>${label}<input type="number" name="mastery-${k}" min="2" max="20" value="${mastery[k]}" required></label>`).join('')}</div></details><button class="btn primary">Save preferences</button><p class="form-error" role="alert"></p></form></section><section class="surface">${label('Local learning data')}<p class="muted">Export a backup before changing browsers or clearing site data. An export can contain imported course text.</p><div class="actions">${act('export','Export JSON','secondary','download')}${act('backup','Import backup','secondary','upload')}${act('reset','Reset all data','danger')}</div></section></div>`;}
function openDialog(title,body,badge=''){
  dialog.innerHTML=`<div class="dialog-head"><h2 id="dialog-title">${e(title)}${badge?` ${badge}`:''}</h2><button type="button" class="icon-btn" data-do="close" aria-label="Close dialog">${icon('x')}</button></div>${body}`;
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
  if(c.sample){notify('Create your own course to import material. Sample courses use original bundled readings.','warning');return;}
  openDialog('Add academic material',`<form class="form-stack" data-form="material" data-course="${e(c.id)}"><p>Import a text-based PDF or .txt file, or paste notes in <bdi>${e(c.target)}</bdi>. Up to 18,000 characters. Scanned PDFs need text extracted first.</p><label>Source title<input name="title" maxlength="160" placeholder="e.g. Chapter 2 reading" required></label><label>PDF or text file<input name="file" type="file" accept=".pdf,.txt,application/pdf,text/plain"></label><label>Or paste source text<textarea name="notes" rows="6" maxlength="18000" ${lang(c.target)}></textarea></label><label class="check"><input type="checkbox" name="generate"> <span>Generate translations, terms, and questions after saving <span class="tag beta">Beta</span></span></label><div data-import-consent hidden>${consentLine().replace(' required','')}<p class="muted">AI-generated learning aids may occasionally be incomplete or fail validation. Original text stays saved, and you can retry any time.</p></div><button class="btn primary">Save material</button><p class="form-error" role="alert"></p><p data-working role="status" class="muted"></p></form>`);
}
function aiDialog(title,kind,c,attrs,body,button){
  const beta=kind==='analyze'||kind==='generate';
  openDialog(title,`<form class="form-stack" data-form="${kind}" data-course="${e(c.id)}" ${attrs}><p>${e(body)}</p>${beta?'<p class="muted">AI-generated materials are experimental and may occasionally be incomplete or fail validation. Original text and completed stages stay saved, and you can retry any time.</p>':''}${consentLine()}<button class="btn primary" data-default-label="${e(button)}">${e(button)}</button><p class="form-error" role="alert"></p><div data-recovery class="recovery-note" hidden></div><p data-working role="status" class="muted"></p></form>`,beta?'<span class="tag beta">Beta</span>':'');
}
function termForm(c,t){
  openDialog(t?'Edit term':'Add a term',`<form class="form-stack" data-form="term" data-id="${e(t?.id)}"><label>Course<select name="course" ${t?'disabled':''}>${state.courses.map(x=>courseOption(x,c?.id||state.active)).join('')}</select></label>${[['original','Original term',250,true],['translation','Translation',450,true],['definition','Subject-specific definition',1200,true],['example','Example sentence',1000,false],['ref','Source reference',250,false]].map(([k,l,max,req])=>`<label>${l}<input dir="auto" name="${k}" maxlength="${max}" value="${e(t?.[k])}" ${req?'required':''}></label>`).join('')}<button class="btn primary">Save term</button><p class="form-error" role="alert"></p></form>`);
  if(t)dialog.querySelector('form').dataset.course=c.id;
}
function openSamples(){openDialog('Explore sample courses',`<p class="muted">Start from zero and build real learning evidence. These original courses run without live AI.</p><div class="actions" style="margin-bottom:12px">${act('guided-demo','Try the Guided Demo (Economics sample)','primary','arrow-right')}</div>${cards(templates)}`);}
function confirm(title,text,action,button,dataId=''){openDialog(title,`<p>${e(text)}</p><div class="actions">${act(action,button,'danger','',`data-id="${e(dataId)}"`)}${act('close','Cancel')}</div>`);}
function showError(form,err){const out=form.querySelector('.form-error')||form.querySelector('[data-feedback]');if(out)out.textContent=err.message||'Something went wrong.';else notify(err.message||'Something went wrong.','error');}
function showAiRecovery(form){
  const host=form.querySelector('[data-recovery]');if(!host)return;
  const kind=form.dataset.form,courseId=form.dataset.course||'';
  if(kind!=='analyze'&&kind!=='generate')return;
  const submitBtn=form.querySelector('button:not([type="button"])[data-default-label]');
  if(submitBtn)submitBtn.textContent='Retry';
  const note=kind==='analyze'
    ?'Your original source remains saved. Retry above, try a shorter excerpt, open the course reader, or explore offline sample courses.'
    :'Existing course materials and mastery evidence stay saved. Retry above, review the course in the reader, or explore offline sample courses.';
  host.innerHTML=`<p>${note}</p><div class="actions">${courseId?act('read','Open course reader','secondary','book-open',`data-id="${e(courseId)}"`):''}${kind==='analyze'?act('import-material','Add shorter excerpt','secondary','upload'):''}${act('demo','Sample courses','text')}</div>`;
  host.hidden=false;
}
function busy(form,task){
  const token=Symbol();busyTokens.set(form,token);
  const errEl=form.querySelector('.form-error');if(errEl)errEl.textContent='';
  const recEl=form.querySelector('[data-recovery]');if(recEl){recEl.hidden=true;recEl.innerHTML='';}
  const submitBtn=form.querySelector('button:not([type="button"])[data-default-label]');
  if(submitBtn)submitBtn.textContent=submitBtn.dataset.defaultLabel;
  const controls=[...form.elements].filter(el=>!el.disabled);const close=dialog.open&&dialog.contains(form)?dialog.querySelector('[data-do="close"]'):null;
  controls.forEach(el=>el.disabled=true);if(close)close.disabled=true;form.setAttribute('aria-busy','true');
  return Promise.resolve().then(task).catch(err=>{
    if(busyTokens.get(form)!==token)return;
    const inDialog=dialog.contains(form);
    if(form.isConnected&&(!inDialog||dialog.open)){showError(form,err);showAiRecovery(form);}
  }).finally(()=>{
    if(busyTokens.get(form)!==token)return;
    controls.forEach(el=>el.disabled=false);if(close)close.disabled=false;form.removeAttribute('aria-busy');working(form,'');
  });
}
const working=(form,message)=>{const el=form.querySelector('[data-working]');if(el)el.textContent=message;};
const stageLabels={core:'analyzing excerpt',diagnostic:'generating diagnostic questions',practice:'generating practice questions',review:'generating practice questions',pace:'waiting for rate-limit window'};
async function generateMaterial(c,m,form){
  if(m.processed&&!hasMissingStages(m))throw new Error('This material already has generated learning aids.');
  try{
    const result=await analyzeMaterial(c,m,(i,n,stage)=>working(form,`Generating learning aids: part ${i} of ${n}${stageLabels[stage]?` (${stageLabels[stage]})`:''}…`));
    failedMaterialIds.delete(m.id);
    applyMaterialAnalysis(c,m,result);
  }catch(err){
    failedMaterialIds.add(m.id);
    throw err;
  }finally{if(state.courses.includes(c))persist();}
}
function field(data,key){return String(data.get(key)??'').trim();}
function saveAnswer(choice,typed='',evaluated=null){
  const c=active(),run=currentRun(),q=currentQ();if(!c||!run||!q||run.results.length>run.index)return;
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
  if(kind==='contextual-lookup')return submitLookup(form,data);
  if(kind==='glossary-vocabulary')return submitVocabulary(form,data);
  if(kind==='glossary-answer'){
    const run=glossaryUI.run,q=run?.items[run.index];
    if(!q||run.type!=='ai'||run.answer!==null)return;
    const answer=field(data,q.kind==='cloze'?'glossaryTyped':'glossaryChoice');
    if(!answer||q.kind==='meaning'&&!q.options.some(x=>x.id===answer))return;
    if(recordGlossaryPractice(run,q.entry,undefined,true)){
      run.answer=q.kind==='cloze'?glossaryKey(answer)===glossaryKey(q.entry.term):answer===q.entry.id;
      run.correct+=Number(run.answer);renderGlossaryPractice('[data-practice-result]');
    }
    return;
  }
  if(kind==='answer'){
    const n=data.get('choice'),written=field(data,'typed'),round=currentRun(),q=currentQ();
    if(!q||!round||(n===null&&!written))return;
    if(q.rubric&&written&&!c.sample&&data.has('consent')&&gradeWritten(written,q.rubric)===null)return busy(form,async()=>{
      let result;try{result=await study(c,feedbackPayload(c,q,written,c.target));}catch{notify('Rubric feedback is unavailable. The response will be saved as uncertain.','warning');}
      if(round===currentRun()&&q===currentQ())saveAnswer(null,written,result);
    });
    saveAnswer(n===null?null:Number(n),written);return;
  }
  if(kind==='course'){
    const values=Object.fromEntries(['name','subject','preferred','target','description','objective','confidence'].map(k=>[k,field(data,k)]));
    if(['name','subject','preferred','target','objective'].some(k=>!values[k]))return showError(form,new Error('Complete the course name, subject, languages, and objective.'));
    const existing=state.courses.find(x=>x.id===form.dataset.id);
    if(existing)Object.assign(existing,values);
    else{const newId=id();state.courses.push({id:newId,...values,sample:false,materials:[],sections:[],concepts:[],terms:[],questions:[]});if(data.has('learner'))state.profile.name=field(data,'learner');choose(newId);}
    persist();dialog.close();go('reader');notify(existing?'Course updated.':'Course created. Add your first reading.');return;
  }
  if(kind==='preferences'){const intervals=[0,1,2].map(i=>Number(data.get(`interval${i}`)));if(intervals.some((x,i)=>i&&x<intervals[i-1]))return notify('Review intervals must increase or stay the same.','error');const mastery=Object.fromEntries(Object.keys(THRESHOLDS).map(key=>[key,Number(data.get(`mastery-${key}`))]));if(!validThresholds(mastery))return showError(form,new Error('The correct streak and misses must meet the minimum answer count. Distinct rounds cannot exceed either threshold.'));state.profile={name:field(data,'name'),intervals,mastery};persist();notify('Preferences saved.');return;}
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
    const next=validateBackup(imported);next.courses=next.courses.map(upgradeDemo);for(const course of next.courses)for(const m of course.materials)delete m.analysisCache;
    if(!dialog.open||!form.isConnected)return;
    save(next);state=next;resetGlossaryUI();lab=resetLabState();level=0;section=0;revealed=new Set();countedSections=new Set();selectedTerm=null;dialog.close();go('overview');notify('Learning backup restored.');
  });
  if(!c)return;
  if(kind==='material')return busy(form,async()=>{
    if(!field(data,'title'))throw new Error('Enter a source title.');
    if(data.has('generate')&&!data.has('consent'))throw new Error('Approve transmission or uncheck generation to keep the source local.');
    working(form,'Extracting source text…');
    const pages=await extractMaterial(data.get('file'),field(data,'notes'));
    if(!dialog.open||!form.isConnected||active()!==c)return;
    const m={id:id(),title:field(data,'title'),pages,processed:false};c.materials.push(m);c.sections.push(...rawSections(m));persist();
    if(data.has('generate'))try{await generateMaterial(c,m,form);}catch(err){if(dialog.open&&form.isConnected&&active()===c){dialog.close();openReader(c.id);notify(`Source saved. ${err.message} Retry in Source material below or explore sample courses.`,'warning');}return;}
    if(!dialog.open||!form.isConnected||active()!==c)return;
    dialog.close();openReader(c.id);notify(data.has('generate')?materialReadyNotice(m):'Source saved locally.',data.has('generate')&&(hasMissingStages(m)||m.analysisStatus==='partial')?'warning':'info');
  });
  if(kind==='analyze')return busy(form,async()=>{const m=c.materials.find(m=>m.id===form.dataset.id);if(!data.has('consent')||!m)return;await generateMaterial(c,m,form);if(!dialog.open||!form.isConnected||active()!==c)return;section=0;dialog.close();openReader(c.id);notify(materialReadyNotice(m),hasMissingStages(m)||m.analysisStatus==='partial'?'warning':'info');});
  if(kind==='generate')return busy(form,async()=>{
    if(!data.has('consent'))return;
    working(form,'Generating new questions…');
    const requested=form.dataset.mode,row=rowsFor(c).find(r=>r.id===form.dataset.concept);
    const prior=row?null:bankFor(c,requested)[0];
    const {source,sourceExcerpt}=questionContext(c,{sourceExcerpt:(row??prior)?.sourceExcerpt,refs:row?.sourceRefs??(prior?.ref?[prior.ref]:[])});
    if(!source.length)throw new Error('The source excerpt is unavailable. Open the course to check its source material.');
    const refs=new Set(source.map(s=>s.ref));
    const related=c.questions.filter(q=>refs.has(q.ref)&&(!q.sourceExcerpt||q.sourceExcerpt.sectionId===sourceExcerpt.sectionId));
    const ids=new Set(related.map(q=>q.conceptId));
    const concepts=(row?[row]:c.concepts.filter(v=>ids.has(v.id)).sort((a,b)=>Number(b.id===prior?.conceptId)-Number(a.id===prior?.conceptId))).slice(0,15).map(({id,title})=>({id,title:title.slice(0,250)}));
    const terms=c.terms.filter(t=>source.some(s=>s.ref===t.ref&&s.original.includes(t.original))).slice(0,20).map(({id,original})=>({id,original}));
    if(!concepts.length)throw new Error('Generate learning aids for this source first.');
    const relevant=row?c.questions.filter(q=>q.conceptId===row.id):related;
    const avoid=[...relevant.filter(q=>q.mode!=='transfer').slice(-6),...relevant.filter(q=>q.mode==='transfer').slice(-6)].map(q=>[q.passage,q.prompt].filter(Boolean).join(' — ').slice(0,450));
    const cl=courseLab(c);
    const result=await study(c,{operation:'questions',source,terms,concepts,mode:requested,avoid,...(requested==='transfer'?{transferMode:form.dataset.task,writing:cl.transferWritten}:{})});
    const fresh=freshGeneratedQuestions(result.questions,c.questions,byCourse(c),requested);
    c.questions.push(...fresh.map(q=>({...normalizeQuestion(q),id:id(),sourceExcerpt})));persist();
    if(!dialog.open||!form.isConnected||active()!==c)return;
    dialog.close();
    if(row){
      if(requested==='transfer')startTransfer(c,row);
      else if(requested==='diagnostic')startDiagnostic(c,row);
      else startLearnPractice(c,row);
    }else render();
    notify(`${fresh.length} new questions added.`);
  });
  if(kind==='feedback')return busy(form,async()=>{
    const q=currentQ(),run=currentRun();if(!q||!run||q.manual||!data.has('consent'))return;
    const out=form.querySelector('[data-feedback]');out.textContent='Checking your explanation…';
    const result=await study(c,feedbackPayload(c,q,field(data,'answer')));
    if(!form.isConnected||q!==currentQ()||run!==currentRun())return;
    run.feedback=`${result.assessment}: ${result.explanation}`;saveLabState(lab);out.textContent=run.feedback;
  });
}
function click(ev){
  const el=ev.target.closest('[data-do],[data-go]');if(!el)return;
  if(el.dataset.go){ev.preventDefault();go(el.dataset.go,{resetDone:view==='lab'});return;}
  const action=el.dataset.do,key=el.dataset.id,c=active();
  const picked=state.courses.find(x=>x.id===el.dataset.course);
  if(action==='menu'){navOpen=!navOpen;render();document.querySelector(navOpen?'.sidebar nav a':'.menu-btn')?.focus();return;}
  if(action==='close'){dialog.close();return;}
  if(action==='lookup-open'||action==='save-lookup'||action==='open-glossary'||action.startsWith('glossary-')){glossaryAction(action,key,el);return;}
  if(action==='demo'){openSamples();return;}
  if(action==='demo-close'){guidedDemo=false;demoInspectStep=null;render();return;}
  if(action==='demo-step'&&c){const step=Number(el.dataset.step);if(step>=1&&step<=5){const st=demoStageState(c,chosenRow(rowsFor(c)),rowsFor(c)).stage;demoInspectStep={step,forStage:st};render();document.querySelector(`.demo-step-btn[data-step="${step}"]`)?.focus({preventScroll:true});}return;}
  if(action==='guided-demo'){
    const sample=demoCourses()[0];
    if(!state.courses.some(x=>x.id===sample.id)){state.courses.push(sample);}
    state.active=sample.id;
    const cl=ensureCourseLab(lab,sample.id);
    cl.conceptId=sample.concepts[0]?.id||'';
    cl.stage='diagnose';
    guidedDemo=true;demoOpenedBridge=false;demoOpenedFading=false;demoInspectStep=null;
    if(dialog.open)dialog.close();persist();go('lab',{stage:'diagnose',resetDone:true});
    notify(state.attempts.some(a=>a.courseId===sample.id)?'Guided Demo ready. Continuing from your recorded evidence.':'Guided Demo ready. Start at Stage 1 with real questions.');return;
  }
  if(action==='demo-adaptive'&&c){
    demoOpenedFading=true;level=0;selectedTerm=null;revealed=new Set();openReader(c.id);notify('Adaptive support active: terms fade after unassisted target-language mastery.');return;
  }
  if(action==='new-course'){courseForm();return;}
  if(action==='edit-course'&&c){courseForm(c);return;}
  if(action==='remove-sample'&&c?.sample){confirm('Remove this sample?',`This removes saved attempts for ${c.name} in this browser. You can reopen a fresh copy from Sample courses.`,'delete-confirm','Remove sample',c.id);return;}
  if(action==='delete-course'&&c){confirm('Delete this course?',`This removes ${c.name}, its source material and its saved attempts from this browser.`,'delete-confirm','Delete course',key);return;}
  if(action==='delete-confirm'){
    state.courses=state.courses.filter(x=>x.id!==key);state.attempts=state.attempts.filter(a=>a.courseId!==key);
    clearCourseLab(lab,key);
    if(glossaryUI.courseId===key||glossaryUI.run?.courseId===key)resetGlossaryUI();else{definitions.clear();exercisePlans.clear();}
    if(state.active===key)choose(state.courses[0]?.id||null);
    if(progressCourse===key)progressCourse='';if(dict.course===key)dict.course='';
    persist();dialog.close();go('courses');notify('Course deleted.');return;
  }
  if(action==='read'){
    if(!state.courses.some(x=>x.id===key)){const sample=demoCourses().find(x=>x.id===key);if(!sample)return;state.courses.push(sample);persist();}
    if(dialog.open)dialog.close();openReader(key,el.dataset.section);return;
  }
  if(action==='import-material'){importForm();return;}
  if(action==='analyze'&&c){
    const m=c.materials.find(x=>x.id===key);
    const retry=hasMissingStages(m);
    aiDialog(
      retry?'Generate missing stages':'Generate learning aids',
      'analyze',
      c,
      `data-id="${e(key)}"`,
      retry
        ?'Only missing assessment stages will be requested; completed translations, concepts, and questions stay saved.'
        :'Source text is sent in small sections. Original text remains saved separately.',
      retry?'Retry missing stages':'Generate learning aids',
    );
    return;
  }
  if(action==='generate'&&c){generateDialog(c,el.dataset.mode);return;}
  if(action==='lab-stage'){
    const stage=el.dataset.stage||'diagnose';
    const prevStage=c?courseLab(c).stage:null;
    go('lab',{stage,resetDone:prevStage===stage});return;
  }
  if(action==='select-practice-mode'&&c){
    const nextMode=isValidPracticeMode(el.dataset.mode)?el.dataset.mode:AUTO_PRACTICE_MODE;
    courseLab(c).practiceMode=nextMode;
    saveLabState(lab);
    render();
    (document.querySelector('[data-do="learn-practice"]')||document.querySelector('.learn-stage h2'))?.focus();
    return;
  }
  const routeActions=['continue-path','diagnose-concept','transfer-setup','transfer-start','learn-practice','review-transfer'];
  if(c&&routeActions.includes(action)){
    const row=rowsFor(c).find(r=>r.id===key)||chosenRow(rowsFor(c));
    if(!row)return;
    const cl=courseLab(c);cl.conceptId=row.id;
    if(action==='diagnose-concept'){startDiagnostic(c,row);return;}
    if(action==='transfer-start'){startTransfer(c,row);return;}
    if(action==='transfer-setup'){go('lab',{stage:'transfer'});return;}
    if(action==='learn-practice'){startLearnPractice(c,row);return;}
    if(action==='review-transfer'){
      const last=row.transferHistory.at(-1);if(!last)return;
      const results=row.transferHistory.filter(a=>a.session===last.session);
      beginLabRun(lab,c.id,{id:last.session,mode:'transfer',courseId:c.id,conceptId:row.id,results,items:[],index:0,assistance:0,choice:null,draft:'',feedback:'',done:true});
      go('lab',{stage:'transfer',keepDone:true});focusQuestion();return;
    }
    if(action==='continue-path'){
      demoOpenedBridge=true;
      level=row.gap==='Language Gap'?2:row.gap==='Knowledge Gap'?1:0;
      const existingLearn=activeLabRun(lab,c.id,'learn');
      if(existingLearn&&(existingLearn.done||existingLearn.conceptId!==row.id))clearLabRun(lab,c.id,'learn');
      go('lab',{stage:'learn'});return;
    }
  }
  if(action==='section'){section=Number(el.dataset.index);selectedTerm=null;revealed=new Set();countSection();render();document.querySelector('.reading h2')?.setAttribute('tabindex','-1');document.querySelector('.reading h2')?.focus();return;}
  if(action==='reader-term'&&c){
    const t=c.terms.find(t=>t.id===key);if(!t||level===4||(ev.detail>0&&el.classList.contains('inline-term')&&!window.getSelection()?.isCollapsed))return;
    const automatic=level===1||level===2&&supportFor(t)<4||level===0&&adaptiveTerm(t,rowsFor(c))<=2;
    if(!automatic&&!revealed.has(key)){t.record=termRecord(t);t.record.requests++;t.record.lastRequest=Date.now();persist();}
    selectedTerm=key;revealed.add(key);render();
    const focus=[...document.querySelectorAll('[data-do="reader-term"]')].find(x=>x.dataset.id===key&&x.classList.contains('inline-term'));
    focus?.focus({preventScroll:true});notify(`${t.original}: ${t.translation}`);return;
  }
  if(action==='start'){start(el.dataset.mode);return;}
  if(action==='end-run'&&c){clearLabRun(lab,c.id,courseLab(c).stage);saveLabState(lab);render();focusHeading();return;}
  if(action==='next-question'&&c){
    const run=currentRun();if(!run)return;
    if(run.index+1>=run.items.length)run.done=true;
    else{run.index++;run.assistance=0;run.choice=null;run.feedback='';run.draft='';}
    saveLabState(lab);render();focusQuestion();return;
  }
  if(action==='assist'&&c){
    const run=currentRun();if(!run)return;
    run.draft=document.querySelector('[name=typed]')?.value||'';
    const choice=document.querySelector('[name=choice]:checked');if(choice)run.choice=Number(choice.value);
    run.assistance=Math.min(2,run.assistance+1);
    saveLabState(lab);render();
    const aid=document.querySelector('.question-card .assist-note:last-of-type')||document.querySelector('.question-card .assist-note');
    aid?.setAttribute('tabindex','-1');aid?.focus({preventScroll:true});return;
  }
  if(action==='new-term'){termForm(c);return;}
  if(action==='edit-term'&&picked){const t=picked.terms.find(t=>t.id===key);if(t)termForm(picked,t);return;}
  if(action==='review-term'&&picked){
    choose(picked.id);
    const t=picked.terms.find(t=>t.id===key);if(!t)return;
    if(bankFor(picked,'review',key).length){start('review',key);return;}
    const q={id:`manual-${t.id}`,mode:'review',termIds:[t.id],assessedTermIds:[t.id],conceptId:'manual',ref:t.ref||'Manually added',difficulty:'Introductory',manual:true,prompt:'Recall the original term for this definition.',expected:t.original,translatedPrompt:'Recall the original term for this definition.',passage:t.definition,translatedPassage:t.definition,explanation:`Original term: ${t.original} · ${t.translation}`};
    begin(picked,'review',[q]);return;
  }
  if(action==='speak'&&picked){const t=picked.terms.find(t=>t.id===key);const code=language(picked.target).toLowerCase();const voice=code&&window.speechSynthesis?.getVoices().find(x=>x.lang.toLowerCase()===code)||code&&code.split('-').length===1&&window.speechSynthesis?.getVoices().find(x=>x.lang.toLowerCase().startsWith(`${code}-`));if(!t||!voice){notify(`Pronunciation is unavailable: no installed ${picked.target} voice was found.`,'warning');return;}const msg=new SpeechSynthesisUtterance(t.original);msg.voice=voice;msg.lang=voice.lang;window.speechSynthesis.cancel();window.speechSynthesis.speak(msg);return;}
  if(action==='export'){const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='acadelingo-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);notify('Backup exported.');return;}
  if(action==='backup'){openDialog('Import learning data','<form data-form="backup" class="form-stack"><p>Importing a compatible backup replaces the learning data in this browser. Export a copy first if you want to keep it.</p><label>Backup file<input type="file" accept=".json,application/json" name="file" required></label><label class="check"><input type="checkbox" required> Replace existing local data</label><button class="btn primary">Import and replace</button><p class="form-error" role="alert"></p></form>');return;}
  if(action==='reset'){confirm('Reset all local data?','This permanently clears the workspace in this browser. Export a backup first if you want to keep it.','reset-confirm','Reset local data');return;}
  if(action==='reset-confirm'){state=blank();resetGlossaryUI();lab=resetLabState();section=0;level=0;guidedDemo=false;demoOpenedBridge=false;demoOpenedFading=false;demoInspectStep=null;revealed=new Set();selectedTerm=null;countedSections=new Set();dict={query:'',course:'',subject:'',language:'',status:'',due:false};progressCourse='';persist();dialog.close();go('overview');notify('Local data reset.');return;}
  if(nav[action]){go(action);}
}
function change(ev){
  const el=ev.target,c=active();
  if(el.dataset.change==='glossary-course'){
    Object.assign(glossaryUI,{courseId:el.value,run:null});renderGlossaryPractice('[data-change="glossary-course"]');return;
  }
  if(el.dataset.change==='glossary-status'){
    const c=glossaryCourse(),entry=c?.glossary?.find(x=>x.id===el.dataset.id);
    if(entry){
      if(replaceGlossary(c,c.glossary.map(x=>x===entry?reviewGlossary(x,{status:el.value}):x)))el.closest('.glossary-entry').querySelector('summary .tag').textContent=el.value;
      else el.value=entry.status;
    }
    return;
  }
  if(el.dataset.mastery){mapFilters[el.dataset.mastery]=el.value;render();document.querySelector(`[data-mastery="${el.dataset.mastery}"]`)?.focus();return;}
  if(el.dataset.change==='lab-concept'&&c){courseLab(c).conceptId=el.value;for(const s of LAB_STAGES)clearDoneLabRun(lab,c.id,s);saveLabState(lab);render();document.querySelector('[data-change="lab-concept"]')?.focus();return;}
  if(el.dataset.change==='transfer-concept'&&c){courseLab(c).conceptId=el.value;for(const s of LAB_STAGES)clearDoneLabRun(lab,c.id,s);saveLabState(lab);render();document.querySelector('[data-change="transfer-concept"]')?.focus();return;}
  if(el.dataset.change==='transfer-mode'&&c){
    courseLab(c).transferMode=el.value;saveLabState(lab);
    const pill=document.querySelector('.mode-pill strong');
    if(pill)pill.textContent=`${TRANSFER_MODES[el.value]||TRANSFER_MODES.application}${courseLab(c).transferWritten?' · Short writing enabled':''}`;
    return;
  }
  if(el.dataset.change==='transfer-written'&&c){
    courseLab(c).transferWritten=el.checked;saveLabState(lab);
    const pill=document.querySelector('.mode-pill strong');
    if(pill)pill.textContent=`${TRANSFER_MODES[courseLab(c).transferMode]||TRANSFER_MODES.application}${el.checked?' · Short writing enabled':''}`;
    return;
  }
  if(el.dataset.change==='practice-mode'&&c){
    courseLab(c).practiceMode=isValidPracticeMode(el.value)?el.value:AUTO_PRACTICE_MODE;saveLabState(lab);
    render();
    const sel=document.querySelector('[data-change="practice-mode"]');
    const box=sel?.closest('details');
    if(box)box.open=true;
    sel?.focus();
    return;
  }
  if(el.name==='generate'){
    const box=el.form.querySelector('[data-import-consent]');box.hidden=!el.checked;box.querySelector('input').required=el.checked;return;
  }
  if(el.name==='choice'){const run=currentRun();if(run){run.choice=Number(el.value);saveLabState(lab);}return;}
  if(el.dataset.change==='active'){choose(el.value);render();document.querySelector('[data-change="active"]')?.focus();return;}
  if(el.dataset.change==='level'){level=Number(el.value);selectedTerm=null;revealed=new Set();render();document.querySelector('[data-change="level"]')?.focus();return;}
  if(el.dataset.change==='progress'){progressCourse=el.value;render();document.querySelector('[data-change="progress"]')?.focus();return;}
  if(el.dataset.dict){dict[el.dataset.dict]=el.type==='checkbox'?el.checked:el.value;render();document.querySelector(`[data-dict="${el.dataset.dict}"]`)?.focus();}
}
document.addEventListener('selectionchange',()=>{
  if(view!=='reader'||dialog.open||lookupPointer)return;
  readerCandidate=snapshotReaderSelection();updateLookupBar();
});
app.addEventListener('pointerdown',ev=>{
  const button=ev.target.closest('[data-do="lookup-open"]');
  lookupPointer=button?{button,candidate:snapshotReaderSelection()??readerCandidate}:null;
});
app.addEventListener('pointercancel',()=>{lookupPointer=null;});
app.addEventListener('pointerup',ev=>{if(lookupPointer&&!lookupPointer.button.contains(ev.target))lookupPointer=null;});
dialog.addEventListener('close',()=>{
  if(dialog.open)return;
  const previous=lookupReturn;
  lookupScope=null;lookupDraft=null;lookupReturn=null;
  if(view==='reader'&&previous){
    readerCandidate=null;updateLookupBar();
    (previous.isConnected&&!previous.hidden?previous:app.querySelector('.lookup-toolbar [data-do="lookup-open"]'))?.focus({preventScroll:true});
  }
});
app.addEventListener('click',click);dialog.addEventListener('click',click);
notice.addEventListener('click',ev=>{if(ev.target.closest('.notice-close'))dismissNotice();});
app.addEventListener('submit',submit);dialog.addEventListener('submit',submit);
app.addEventListener('change',change);dialog.addEventListener('change',change);
app.addEventListener('input',ev=>{
  if(ev.target.hasAttribute('data-glossary-search')){glossaryUI.query=ev.target.value;updateGlossaryView();return;}
  if(ev.target.name==='typed'){const run=currentRun();if(run){run.draft=ev.target.value;saveLabState(lab);}return;}
  if(ev.target.dataset.dict!=='query')return;
  const caret=ev.target.selectionStart;dict.query=ev.target.value;render();const next=app.querySelector('[data-dict="query"]');next?.focus();if(caret!==null)next?.setSelectionRange(caret,caret);
});
dialog.addEventListener('cancel',ev=>{if(dialog.querySelector('[aria-busy="true"]'))ev.preventDefault();});
app.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&navOpen){navOpen=false;render();document.querySelector('.menu-btn')?.focus();}});
matchMedia('(min-width: 791px)').addEventListener('change',ev=>{if(view==='reader')for(const d of document.querySelectorAll('.reader-nav details,.reader-side details'))d.open=ev.matches;});
if(state.courses.length&&!active())state.active=state.courses[0].id;
initRouting();
syncHash();
render();
