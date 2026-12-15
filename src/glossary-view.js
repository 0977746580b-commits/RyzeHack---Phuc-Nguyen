import {act,courseOption,date,e,lang} from './view.js';
import {glossaryConceptIds,REVIEW_STATUS,resolveGlossarySource,searchGlossary} from './glossary.js';

const attr=(name,value)=>`data-${name}="${e(value)}"`;
const lookupConsent='<label class="check consent"><input type="checkbox" name="consent"> <span>Send the term, this excerpt, its document title, the subject and language settings to the configured AI provider. A saved or cached definition stays on this device.</span></label>';
export function lookupForm(section,selected,language){
  const selectedTerm=selected?.term?selected.term.replace(/\r\n?|\n/gu,' '):'';
  return `<form data-form="contextual-lookup" class="form-stack glossary-form">
    <p class="muted" id="lookup-help">Find what this term means in the current subject. Select the original paragraph. If a term appears twice in one paragraph, select the exact occurrence in the reader; typing uses the first match.</p>
    <label>Original word or phrase<input name="term" maxlength="120" required value="${e(selectedTerm)}" ${lang(language)} aria-describedby="lookup-help"></label>
    <label>Source excerpt<select name="paragraph">${section.paragraphs.map((p,i)=>`<option value="${i}" ${i===(selected?.index??0)?'selected':''}>${i+1}. ${e([...p.original.replace(/\s+/gu,' ').trim()].slice(0,85).join(''))}</option>`).join('')}</select></label>
    ${lookupConsent}<button class="btn primary">Look up in context</button><p class="form-error" role="alert"></p><p data-working role="status" class="muted"></p>
  </form>`;
}

const meaningLabel={general:'General meaning',academic:'Discipline-specific meaning',ambiguous:'Meaning uncertain'};
export function definition(entry){
  return `<div class="contextual-definition" lang="en"><p class="card-meta">${meaningLabel[entry.sense]}</p>
    <h3 ${lang(entry.originalLanguage)}>${e(entry.term)}</h3><p class="glossary-equivalent">${e(entry.equivalent||'No single English equivalent identified')} <small class="muted">· ${e(entry.originalLanguage)}</small></p>
    <dl class="glossary-definition"><div><dt>Meaning in this context</dt><dd>${e(entry.meaning)}</dd></div><div><dt>Academic explanation</dt><dd>${e(entry.explanation)}</dd></div></dl>
    <details open class="details-box"><summary>Original excerpt</summary><blockquote ${lang(entry.originalLanguage)}>${e(entry.originalContext)}</blockquote><p class="muted" dir="auto">${e(entry.source.ref)}</p></details>
    ${entry.relatedTerms.length?`<p>Vocabulary from this passage: ${entry.relatedTerms.map(t=>`<bdi ${lang(entry.originalLanguage)}>${e(t)}</bdi>`).join(', ')}</p>`:''}</div>`;
}

export function lookupResult(entry,course,{saved=false,demo=false}={}){
  return `<div class="glossary-form">${demo?'<p class="rule-note">Prepared example. No AI was called.</p>':`<p class="muted">AI interpretation · <bdi>${e(entry.subject??course.subject)}</bdi>. Check the original excerpt when the meaning is uncertain.</p>`}
    ${definition(entry)}${demo?'':`<div class="actions glossary-actions">${saved?'<span class="tag">Saved to glossary</span>':act('save-lookup','Save to glossary','primary','plus')}${act('open-glossary','Open glossary','secondary','book-open',attr('id',course.id))}</div><p class="form-error" data-glossary-save-error role="alert"></p>`}</div>`;
}

export function glossaryEntries(course,query,demo){
  const entries=searchGlossary(course?.glossary??[],query);
  if(!entries.length)return `<p class="muted">${course?.glossary?.length?'No saved entries match this search.':'No terms saved for this course. Open its reading and look up a word or phrase in context.'}</p>`;
  return `<div class="personal-glossary-list">${entries.map(entry=>{
    const source=resolveGlossarySource(course,entry),concept=!demo&&glossaryConceptIds(course,entry).length>0;
    return `<details class="glossary-entry"><summary><span><strong ${lang(entry.originalLanguage)}>${e(entry.term)}</strong>${entry.equivalent?` <span lang="en">· ${e(entry.equivalent)}</span>`:''}<small class="muted" dir="auto">${e(entry.source.title)} · ${e(entry.subject??course.subject)}</small></span><span class="tag">${e(entry.status)}</span></summary>
      <div class="glossary-entry-body">${definition(entry)}
      ${demo?'<p class="muted">Prepared example · No personal progress recorded.</p>':`<p class="muted">Saved ${date(entry.savedAt)} · ${entry.reviewCount} reviews</p>`}
      <div class="actions glossary-actions">
        ${demo?'':`<label>Review status<select data-change="glossary-status" ${attr('id',entry.id)}>${REVIEW_STATUS.map(status=>`<option ${status===entry.status?'selected':''}>${e(status)}</option>`).join('')}</select></label>
        ${source?act('glossary-source','Open original context','secondary','book-open',attr('id',entry.id)):'<span class="muted">Original location unavailable</span>'}
        ${concept?act('glossary-concept','Study linked concept','text','arrow-right',attr('id',entry.id)):''}
        ${act('glossary-remove','Remove','text','x',attr('id',entry.id))}`}</div></div>
    </details>`;
  }).join('')}</div>`;
}

export function glossaryPanel({courses,course,query,demo,run,enough}){
  const hasTerms=Boolean(course?.glossary?.length);
  return `<section class="surface block personal-glossary" aria-labelledby="glossary-heading">
    <div class="section-head"><div><h2 id="glossary-heading" tabindex="-1">Personal glossary</h2><p>Save the meaning a term has in your reading. Review vocabulary here, then test the concept in Learning Lab.</p></div>
    ${act(demo?'glossary-demo-exit':'glossary-demo',demo?'Exit example':'Try prepared example','text','book-open')}</div>
    ${demo?`<p class="rule-note"><strong>Prepared example</strong> · No live AI calls or personal progress. ${act('glossary-demo-lookup','See an example lookup','text','languages')}</p>`:''}
    ${!demo&&courses.length?`<div class="glossary-controls"><label>Glossary course<select data-change="glossary-course">${courses.map(c=>courseOption(c,course?.id)).join('')}</select></label><label>Search saved terms<input type="search" data-glossary-search value="${e(query)}" placeholder="Term, meaning or document" maxlength="180"></label></div>`:''}
    <div class="actions glossary-actions">${hasTerms?`${act('glossary-flash','Review flashcards','primary','book-marked')}${enough||demo?act('glossary-generate',demo?'Try example exercises':'Generate practice with AI','secondary','flask-conical'):''}`:''}
    ${!demo&&course?.sections.length?act('read','Open course reading','text','book-open',attr('id',course.id)):''}
    ${!demo&&course?act('glossary-lab','Continue to Learning Lab','text','arrow-right',attr('id',course.id)):''}</div>
    ${hasTerms&&!enough&&!demo?'<p class="muted">Use flashcards for now. AI exercises need a source excerpt with a usable blank or three distinct saved meanings.</p>':''}
    ${run?practiceView(run,demo):''}<div data-glossary-results>${glossaryEntries(course,query,demo)}</div>
  </section>`;
}

function reviewButtons(status){
  return `<div class="actions glossary-actions">${act('glossary-rate','Need practice','secondary','',`data-status="Need practice" aria-pressed="${status==='Need practice'}"`)}${act('glossary-rate','Understood','secondary','',`data-status="Understood" aria-pressed="${status==='Understood'}"`)}${act('glossary-next','Next','primary','arrow-right')}</div>`;
}
function practiceView(run,demo){
  const q=run.items[run.index];
  const heading=run.type==='flash'?'Flashcard review':'Contextual vocabulary practice';
  const stop=act('glossary-end','Close practice','text','x');
  if(!q)return `<section class="glossary-practice" aria-labelledby="practice-heading"><h3 id="practice-heading" tabindex="-1">Practice complete</h3><p>${run.type==='flash'?'Flashcard review finished.':`${run.correct} of ${run.items.length} correct.`} ${demo?'No progress was recorded.':'Vocabulary reviews do not change course mastery.'}</p>${stop}</section>`;
  const entry=q.entry;
  let body;
  if(run.type==='flash')body=`<p class="flash-term" ${lang(entry.originalLanguage)}>${e(entry.term)}</p>${run.revealed?definition(entry)+reviewButtons(run.status):act('glossary-flip','Reveal meaning','primary','arrow-right')}`;
  else if(run.answer!==null)body=`<p role="status" tabindex="-1" data-practice-result><strong>${run.answer?'Correct':'Not quite'}</strong></p>${definition(entry)}${reviewButtons(run.status)}`;
  else{
    const question=q.kind==='meaning'?`<p>Which meaning fits the term <strong ${lang(entry.originalLanguage)}>${e(entry.term)}</strong> in this source?</p><blockquote ${lang(entry.originalLanguage)}>${e(entry.originalContext)}</blockquote><fieldset><legend class="sr-only">Select a meaning</legend><div class="answers">${q.options.map(option=>`<label class="answer"><input type="radio" name="glossaryChoice" value="${e(option.id)}" required><span lang="en">${e(option.meaning)}</span></label>`).join('')}</div></fieldset>`:
      `<p>Which original term belongs in the blank?</p><blockquote ${lang(entry.originalLanguage)}>${e(q.mask.before)}<span class="glossary-blank" aria-label="blank">_____</span>${e(q.mask.after)}</blockquote><label>Missing term<input name="glossaryTyped" maxlength="120" required ${lang(entry.originalLanguage)}></label>`;
    body=`<form data-form="glossary-answer" class="form-stack">${question}<button class="btn primary">Check answer</button><p class="form-error" role="alert"></p></form>`;
  }
  return `<section class="glossary-practice" aria-labelledby="practice-heading"><p class="card-meta">${run.index+1} of ${run.items.length} · ${demo?'Prepared example':e(q.kind==='cloze'?'Fill in the blank':q.kind==='meaning'?'Choose the meaning':'Flashcard')}</p><h3 id="practice-heading" tabindex="-1">${heading}</h3>${body}${stop}</section>`;
}
