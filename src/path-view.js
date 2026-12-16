import {act,date,e,lang,metricPct} from './view.js';
import {metrics} from './engine.js';
import {GAPS,readiness,TRANSFER_MODES,transferReport} from './mastery.js';

const choice = (name, label, values, selected) => `<label>${label}<select data-mastery="${name}"><option value="">All</option>${values.map(v=>`<option ${selected===v?'selected':''}>${e(v)}</option>`).join('')}</select></label>`;
const tracks=['Not assessed','Needs support','Developing','Demonstrated'];
const evidenceLabel=m=>`${m.correct}/${m.total} unassisted correct across ${m.sessions} ${m.sessions===1?'round':'rounds'}`;
const track=m=>`<strong>${m.status}</strong><small>${evidenceLabel(m)}</small>`;
const scope = row => `data-id="${e(row.id)}"`;

export const hasMissingStages=m=>Boolean(m?.missingStages?.diagnostic||m?.missingStages?.practice||m?.incompletePractice);
export function missingStageList(m){
  const missing=[];
  if(m?.missingStages?.diagnostic)missing.push('diagnostic');
  if(m?.missingStages?.practice)missing.push('practice');
  return missing;
}
export function materialStatusLabel(c,m){
  if(c.sample)return 'Original sample';
  if(!m.processed)return 'Original only';
  const missing=missingStageList(m);
  const dropped=m.analysisNote?.droppedTerms||0;
  const incompletePractice=Boolean(m.incompletePractice);
  if(m.analysisStatus==='partial'||missing.length||incompletePractice){
    const details=[];
    if(missing.length)details.push(`${missing.join(' and ')} unavailable`);
    if(incompletePractice)details.push('incomplete practice');
    if(dropped)details.push(`${dropped} unverified ${dropped===1?'term':'terms'} omitted`);
    return details.length?`Partial AI learning aids (${details.join('; ')})`:'Partial AI learning aids';
  }
  return m.glossaryEmpty?'AI learning aids generated (no glossary terms extracted)':'AI learning aids generated';
}
export function materialReadyNotice(m){
  const missing=missingStageList(m);
  const incompletePractice=Boolean(m.incompletePractice);
  if(missing.length){
    const readyParts=['translations','concepts'];
    if(!m.glossaryEmpty)readyParts.push('terms');
    if(!m.missingStages?.diagnostic)readyParts.push('diagnostic questions');
    if(!m.missingStages?.practice)readyParts.push(incompletePractice?'partial practice questions':'practice questions');
    const omitted=m.analysisNote?.droppedTerms?' Unverified glossary terms were omitted.':'';
    const partialPracticeNote=incompletePractice&&!m.missingStages?.practice?' Targeted review practice was omitted after validation failed.':'';
    return `Partial learning aids are ready (${readyParts.join(', ')} saved). ${missing.length===2?'Diagnostic and practice assessments are':missing[0]==='diagnostic'?'Diagnostic assessment is':'Practice generation is'} unavailable after output validation failed.${partialPracticeNote}${omitted}`;
  }
  if(incompletePractice){
    const readyParts=['translations','concepts'];
    if(!m.glossaryEmpty)readyParts.push('terms');
    readyParts.push('diagnostic questions','partial practice questions');
    const omitted=m.analysisNote?.droppedTerms?' Unverified glossary terms were omitted.':'';
    return `Partial learning aids are ready (${readyParts.join(', ')} saved; targeted review practice was omitted after validation failed).${omitted}`;
  }
  if(m.analysisStatus==='partial'){
    return m.glossaryEmpty
      ?'Partial learning aids are ready: translations, concepts, and questions were saved; unverified glossary terms were omitted.'
      :'Partial learning aids are ready: translations, concepts, valid terms, and questions were saved; unverified glossary terms were omitted.';
  }
  return m.glossaryEmpty
    ?'Translations, concepts, and questions are ready (no glossary terms were extracted from this excerpt).'
    :'Translations, terms and questions are ready.';
}
export function missingStageMaterial(c,row,stage){
  if(!c||c.sample)return null;
  return (c.materials||[]).find(m=>m?.missingStages?.[stage]&&(!row?.materialId||m.id===row.materialId))||null;
}

export function learningExcerptSection(course,row){
  if(row.sourceExcerpt)return course.sections.find(s=>s.id===row.sourceExcerpt.sectionId);
  return course.sections.find(s=>row.sourceRefs.includes(s.ref)||s.paragraphs.some(p=>row.sourceRefs.includes(p.ref)))??course.sections[0];
}

export function gapReason(row) {
  if (!row) return '';
  if (row.gap === 'Knowledge Gap') {
    return row.literacy.status === 'Demonstrated'
      ? 'Target-language recognition is stronger than preferred-language concept application. Recognition alone does not establish understanding.'
      : 'Target-language application is stronger than preferred-language concept application. Practice applying the concept in your preferred language.';
  }
  if (row.gap === 'Insufficient Evidence') {
    return 'The two tracks do not yet show a stable pattern. Collect distinct unassisted answers across at least two rounds.';
  }
  if (row.gap === 'Language Gap') {
    return 'You understand the core concept in your preferred language, while target-language work still needs support.';
  }
  if (row.gap === 'Dual Gap') {
    return 'Both the underlying concept and target-language expression need step-by-step practice.';
  }
  return 'Both preferred-language concept understanding and target-language application are demonstrated.';
}

export function masteryMap(c,rows,filters){
  const matching=rows.filter(r=>(!filters.gap||r.gap===filters.gap)&&(!filters.knowledge||r.knowledge.status===filters.knowledge)&&(!filters.language||r.language.status===filters.language));
  return `<section class="surface block mastery-map"><div class="section-head"><div><h2>Dual Mastery Map · ${e(c.name)}</h2><p>Concept and target-language mastery are tracked separately. Assisted answers never count toward mastery.</p></div></div>${rows.length?`<div class="mastery-filters">${choice('gap','Provisional barrier',GAPS,filters.gap)}${choice('knowledge','Concept mastery',tracks,filters.knowledge)}${choice('language','Language mastery',tracks,filters.language)}</div>`:''}${matching.length?`<div class="mastery-rows">${matching.map(row=>`<article class="mastery-row"><div class="mastery-name"><h3 ${lang(c.preferred)}>${e(row.preferredTitle)}</h3>${row.targetTitle?`<p ${lang(c.target)}>${e(row.targetTitle)}</p>`:''}<span class="tag gap">${row.gap}</span><small>Route: ${row.route.name}</small></div><dl class="mastery-tracks"><div><dt>Concept Mastery</dt><dd>${track(row.knowledge)}</dd></div><div><dt>Language Mastery</dt><dd>${track(row.language)}</dd></div></dl><div class="mastery-actions">${act('diagnose-concept','Diagnose','secondary','',scope(row))}${act('continue-path','Learn','text','',scope(row))}</div>${row.lastAssessment||row.sourceRefs.length?`<details><summary>Evidence details</summary><p>Most recent assessment: ${date(row.lastAssessment)}. Assisted practice: ${row.assisted}. Transfer responses: ${row.transferHistory.length}.</p><p dir="auto">Source: ${e(row.sourceRefs.join('; ')||'Not recorded')}${row.prerequisiteIds.length?` · Prerequisites: ${e(row.prerequisiteIds.map(id=>c.concepts.find(x=>x.id===id)?.preferredTitle||c.concepts.find(x=>x.id===id)?.title).filter(Boolean).join(', '))}`:''}</p>${row.transferHistory.length?act('review-transfer','View latest transfer report','text','',scope(row)):''}</details>`:''}</article>`).join('')}</div>`:`<p class="muted">${rows.length?'No concepts match your filters.':'No concepts yet. Generate learning aids from course material or open a sample.'}</p>`}</section>`;
}

export function readinessView(rows,history,courseName=''){
  const r=readiness(rows);
  const m=metrics(history);
  return `<section class="surface block readiness"><h2>Academic Readiness${courseName?` · ${e(courseName)}`:''}</h2><p>${r.assessed} of ${r.total} concepts have assessment evidence. Target-language application demonstrated for ${r.application}; both tracks demonstrated for ${r.independent}.</p><ul class="readiness-list">${[[r.language,'Language Gap'],[r.knowledge,'Knowledge Gap'],[r.dual,'Dual Gap'],[r.insufficient,'Insufficient Evidence']].map(([n,label])=>`<li><strong>${n}</strong> ${label}</li>`).join('')}</ul><details class="details-inline"><summary>Course accuracy &amp; reliance details</summary><p>Unassisted target accuracy: ${metricPct(m.independent,m.independentN)} (${m.independentCorrect}/${m.independentN} eligible). Concept accuracy (preferred): ${metricPct(m.conceptAccuracy,m.conceptN)} (${m.conceptCorrect}/${m.conceptN} eligible).</p><p>Translation reliance: ${metricPct(m.reliance,m.relianceN)} (${m.assistedFirstN}/${m.relianceN} eligible first tries). Independent transfer accuracy: ${metricPct(m.transferAccuracy,m.transferN)} (${m.transferCorrect}/${m.transferN} items).</p><p class="muted">Repeated practice: ${m.repeatedN} · Assisted target attempts (all): ${m.assistedTotalN}${m.uncertainN?` · Uncertain writing: ${m.uncertainN}`:''}. Percentages require at least 2 eligible attempts and reflect course-level evidence, not certification or long-term retention.</p></details></section>`;
}

export function transferConfig(c,row,selected,written=false,rows=[row],hasBaseline=true){
  if(!row)return '';
  const modeLabel=TRANSFER_MODES[selected]||TRANSFER_MODES.application;
  return `<section class="surface lab-intro transfer-setup">
    <p class="card-meta">Stage 3 · Transfer</p>
    <h2>Test independent transfer</h2>
    <p>Check whether you can apply the concept in <bdi>${e(c.target)}</bdi> on fresh tasks without relying on inline translation.</p>
    <div class="lab-controls">
      <label>Concept<select data-change="transfer-concept">${rows.map(item=>`<option ${lang(c.preferred)} value="${e(item.id)}" ${item.id===row.id?'selected':''}>${e(item.preferredTitle)}</option>`).join('')}</select></label>
      <div class="mode-pill"><span>Transfer mode</span><strong>${e(modeLabel)}${written?' · Short writing enabled':''}</strong></div>
    </div>
    <details class="customize-box">
      <summary>Customize assessment</summary>
      <div class="customize-fields">
        <label>Transfer mode<select data-change="transfer-mode">${Object.entries(TRANSFER_MODES).map(([key,label])=>`<option value="${key}" ${key===selected?'selected':''}>${e(label)}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" data-change="transfer-written" ${written?'checked':''}> Include short writing if available</label>
      </div>
    </details>
    ${!hasBaseline?'<p class="muted">Diagnostic baseline not yet recorded for this concept. Starting will open Diagnose first to check your starting point.</p>':''}
    <div class="actions">${act('transfer-start','Start transfer test','primary','arrow-right',scope(row))}</div>
  </section>`;
}

export function transferSummary(c,row,attempts,history){
  const t=transferReport(attempts,history);
  const first=attempts[0]?.before,last=attempts.at(-1)?.after;
  const stats=(v)=>`${v.filter(a=>a.correct).length}/${v.length}`;
  const independentN=attempts.filter(a=>!a.assistance&&a.first&&typeof a.correct==='boolean').length;
  const assistedN=attempts.filter(a=>a.assistance>0&&typeof a.correct==='boolean').length;
  const tracks=[['knowledge','Concept Mastery'],['language','Language Mastery'],['gap','Provisional barrier']];
  const langBarrier = row
    ? `${e(row.language.status)} (${row.language.correct}/${row.language.total} unassisted target-language items across rounds).`
    : 'Not enough evidence yet.';
  const conceptBarrier = row
    ? (row.knowledge.status==='Demonstrated'
        ? `Concept understood in ${e(c.preferred)} (${row.knowledge.correct}/${row.knowledge.total} unassisted).`
        : `${row.knowledge.status} in ${e(c.preferred)} (${row.knowledge.correct}/${row.knowledge.total} unassisted).`)
    : 'Not enough evidence yet.';
  const nextStep = !independentN
    ? 'This round has no gradable, independent first responses. Try a fresh transfer task without support to collect evidence.'
    : row?.gap==='Independent'
      ? (t.independentCorrect===independentN
          ? 'All gradable independent first responses were correct in this round. Try another fresh task or choose a different concept.'
          : 'Review the missed transfer items, then try a fresh scenario before drawing conclusions from this round.')
      : row?.route.activity ?? 'Complete a diagnostic round to choose the next learning route.';

  return {
    summaryHtml: `<div class="transfer-summary">
      ${row?`<p class="muted">Concept assessed: <bdi ${lang(c.preferred)}>${e(row.preferredTitle)}</bdi> · <strong>${e(TRANSFER_MODES[attempts[0]?.transferMode]||'Concept application')}</strong> in <bdi>${e(c.target)}</bdi></p>`:''}
      <dl class="summary-grid">
        <div><dt>Independent correct</dt><dd>${t.independentCorrect}/${independentN}${t.uncertain?` · ${t.uncertain} uncertain`:''}</dd></div>
        <div><dt>Assisted responses</dt><dd>${t.assistedCorrect}/${assistedN}${assistedN?` (${t.assistance[1]} key terms, ${t.assistance[2]} full)`:''}</dd></div>
        <div><dt>Language track across rounds</dt><dd>${langBarrier}</dd></div>
        <div><dt>Concept track across rounds</dt><dd>${conceptBarrier}</dd></div>
      </dl>
      <p class="next-action-note"><strong>Recommended next action:</strong> ${e(nextStep)}</p>
    </div>`,
    evidenceHtml: `<div class="transfer-evidence">
      <p class="muted">Support requested: ${t.assistance[0]} unassisted, ${t.assistance[1]} key terms, ${t.assistance[2]} full translation. Incorrect: ${t.incorrect}.</p>
      ${t.baseline.length&&t.later.length?`<p>Comparable application items at the same difficulty: ${stats(t.baseline)} initially, ${stats(t.later)} on fresh items. Small samples do not establish long-term retention.</p>`:'<p class="muted">No matched baseline for this task and difficulty. This is an immediate result, not evidence of long-term retention.</p>'}
      ${first&&last?`<ul>${tracks.map(([k,label])=>`<li>${label}: ${e(first[k])}${first[k]!==last[k]?` → ${e(last[k])}`:' (unchanged)'}</li>`).join('')}</ul>`:''}
    </div>`,
  };
}
