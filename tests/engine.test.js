import test from 'node:test';
import assert from 'node:assert/strict';
import {assessedTermIdsFor,chunkPages,diagnostic,metrics,recordAttempt,supportFor,termRecord,isDue,DAY} from '../src/engine.js';
import { DEFAULT_CHUNK_LIMITS, estimateChunkMetrics } from '../shared/study-pacing.js';
import {demoCourses} from '../src/demo.js';
import {blank,migrateData,validateBackup} from '../src/store.js';

const attempt=(questionId,session,assistance=0,correct=true,first=true)=>({questionId,session,assistance,correct,first,termIds:['t'],at:1000});
const course=()=>({terms:[{id:'t',original:'機会費用'}]});

test('mastery requires distinct unassisted first attempts across sessions',()=>{
  const c=course(),t=c.terms[0];
  t.record={...termRecord(t),encounters:20,requests:5};
  assert.equal(supportFor(t),1);
  recordAttempt(c,attempt('a','s1',1));
  assert.equal(t.record.independent,0);
  recordAttempt(c,attempt('a','s2',0,true,false));
  assert.equal(t.record.independent,0);
  recordAttempt(c,attempt('b','s1'));
  recordAttempt(c,attempt('c','s1'));
  recordAttempt(c,attempt('d','s1'));
  assert.equal(supportFor(t),3);
  recordAttempt(c,attempt('e','s2'));
  assert.equal(supportFor(t),4);
  assert.equal(t.record.nextReview,1000+7*DAY);
  assert.equal(isDue(t,1000+7*DAY),true);
  recordAttempt(c,attempt('f','s2',0,false));
  assert.equal(supportFor(t),2);
  assert.deepEqual(t.record.streak,[]);
});
test('one term fades without changing another',()=>{
  const c=course();c.terms.push({id:'other',original:'別'});
  for(const [q,s] of [['a','s1'],['b','s1'],['c','s2']]) recordAttempt(c,attempt(q,s));
  assert.deepEqual(c.terms.map(supportFor),[4,1]);
});
test('metric denominators separate preferred concept, target independent, reliance, transfer, repeats, and sample sufficiency',()=>{
  const empty=metrics([]);
  assert.equal(empty.independent,null);
  assert.equal(empty.conceptAccuracy,null);
  assert.equal(empty.reliance,null);
  assert.equal(empty.transferAccuracy,null);
  assert.deepEqual(empty.distribution,[0,0,0]);
  assert.deepEqual(empty.sufficient,{independent:false,concept:false,reliance:false,transfer:false});

  const m=metrics([
    {...attempt('p1','s1',0,true,true),skill:'preferred-concept'},
    {...attempt('p2','s1',0,false,true),skill:'preferred-concept'},
    {...attempt('t1','s1',0,true,true),skill:'target-terminology'},
    {...attempt('t2','s1',0,false,true),skill:'target-application'},
    {...attempt('t3','s1',2,true,true),skill:'target-comprehension'},
    {...attempt('t3','s2',0,true,false),skill:'target-comprehension'},
    {...attempt('tr1','s2',0,true,true),skill:'independent-transfer'},
    {...attempt('wr1','s2',0,null,true),skill:'independent-transfer'},
  ]);
  assert.equal(m.conceptAccuracy,0.5);
  assert.equal(m.conceptN,2);
  assert.equal(m.independent,2/3);
  assert.equal(m.independentN,3);
  assert.equal(m.reliance,1/5);
  assert.equal(m.relianceN,5);
  assert.deepEqual(m.distribution,[4,0,1]);
  assert.equal(m.repeatedN,1);
  assert.equal(m.transferN,1);
  assert.equal(m.transferAccuracy,1);
  assert.equal(m.uncertainN,1);
  assert.equal(m.total,8);
  assert.deepEqual(m.sufficient,{independent:true,concept:true,reliance:true,transfer:false});
});

test('assessedTermIds prevents multi-term inflation and migration safely rebuilds legacy records',()=>{
  const c={terms:[{id:'t1',original:'A'},{id:'t2',original:'B'},{id:'t3',original:'C'}],questions:[
    {id:'q-multi',termIds:['t1','t2'],assessedTermIds:['t1']},
  ]};
  for(const [q,s] of [['q1','s1'],['q2','s1'],['q3','s2']]){
    recordAttempt(c,{questionId:q,session:s,assistance:0,correct:true,first:true,termIds:['t1','t2','t3'],assessedTermIds:['t1'],at:1000});
  }
  assert.deepEqual(c.terms.map(supportFor),[4,1,1]);
  assert.deepEqual(assessedTermIdsFor({skill:'preferred-concept',termIds:['t1'],assessedTermIds:['t1']}),[]);

  const legacy=blank();
  const econ=demoCourses()[0];
  const sunk=econ.terms.find(t=>t.id==='econ-term-sunk');
  const opp=econ.terms.find(t=>t.id==='econ-term-opportunity');
  opp.record={encounters:4,requests:1,lastRequest:900,independent:1,assisted:0,incorrect:0,streak:[{questionId:'econ-q-reading',session:'s1'}],lastReview:1000,nextReview:2000,status:'Learning'};
  sunk.record={encounters:2,requests:0,independent:3,assisted:0,incorrect:0,streak:[{questionId:'econ-q-reading',session:'s1'},{questionId:'econ-q-diag-library',session:'s1'},{questionId:'econ-q-term',session:'s2'}],lastReview:1000,nextReview:2000,status:'Independent'};
  legacy.courses.push(econ);
  legacy.attempts.push(
    {courseId:econ.id,questionId:'econ-q-reading',conceptId:'econ-concept-choice',termIds:['econ-term-opportunity','econ-term-sunk'],session:'s1',mode:'reading',question:'Q',assistance:0,first:true,correct:true,at:1000},
    {courseId:econ.id,questionId:'econ-q-term',conceptId:'econ-concept-choice',termIds:['econ-term-opportunity'],session:'s2',mode:'terminology',question:'Q2',assistance:0,first:true,correct:true,at:2000},
    {courseId:econ.id,questionId:'legacy-multi',conceptId:'econ-concept-choice',termIds:['econ-term-opportunity','econ-term-sunk','econ-term-marginal'],session:'s3',mode:'review',question:'Q3',assistance:0,first:true,correct:true,at:3000},
  );
  const migrated=migrateData(legacy);
  const migratedOpp=migrated.courses[0].terms.find(t=>t.id==='econ-term-opportunity');
  const migratedSunk=migrated.courses[0].terms.find(t=>t.id==='econ-term-sunk');
  const migratedMarginal=migrated.courses[0].terms.find(t=>t.id==='econ-term-marginal');
  assert.equal(migratedOpp.record.encounters,4);
  assert.equal(migratedOpp.record.requests,1);
  assert.equal(migratedOpp.record.status,'Developing independence');
  assert.equal(migratedSunk.record.encounters,2);
  assert.equal(migratedSunk.record.status,'Not assessed');
  assert.equal(migratedMarginal.record.status,'Not assessed');
  assert.deepEqual(migrated.attempts[2].assessedTermIds,[]);
});
test('diagnostic waits for evidence and distinguishes patterns',()=>{
  assert.equal(diagnostic([attempt('a','s',2)])[0],'Insufficient evidence');
  assert.equal(diagnostic([attempt('a','s',0,false),attempt('b','s',1)])[0],'Possible terminology gap');
  assert.equal(diagnostic([attempt('a','s',0,false),attempt('b','s',2)])[0],'Possible language comprehension gap');
  assert.equal(diagnostic([attempt('a','s',2,false),attempt('b','s',2,false)])[0],'Possible subject knowledge gap');
  assert.equal(diagnostic([attempt('a','s'),attempt('b','s')])[0],'Independent responses');
});
test('slicing does not lose characters, Unicode pairs, or source refs',()=>{
  const text='x'.repeat(5499)+'🍲'+'日本語\n'.repeat(3000);
  const result=chunkPages([{ref:'Page 7',text}]);
  assert.ok(result.length>1);
  assert.equal(result.flat().map(p=>p.original).join(''),text);
  assert.ok(result.every(g=>g.reduce((n,p)=>n+p.original.length,0)<=5500));
  assert.ok(result.flat().every(p=>p.ref==='Page 7'&&!/[\uD800-\uDBFF]$/u.test(p.original)));
});
test('both sample courses roundtrip without pre-seeded progress; malformed backups are rejected',()=>{
  const state={...blank(),courses:demoCourses()};
  assert.equal(state.courses.length,2);
  assert.equal(state.attempts.length,0);
  assert.ok(state.courses.every(c=>c.terms.every(t=>supportFor(t)===1)));
  assert.deepEqual(validateBackup(JSON.parse(JSON.stringify(state))),state);
  state.courses[0].questions[0].correctIndex=200;
  assert.throws(()=>validateBackup(state),/compatible/);
});

test('short source paragraphs still respect the server item cap',()=>{
  const pages=Array.from({length:70},(_,i)=>({ref:`Page ${i}`,text:'短い。'}));
  const chunks=chunkPages(pages);
  assert.deepEqual(chunks.map(c=>c.length),[30,30,10]);
});

test('Regression A: 4-paragraph Chinese Economics excerpt matching Live Test 01 splits into balanced chunks within token/output budgets',()=>{
  const p1='在宏观经济学研究中，财政政策与货币政策的协调配合对稳定总需求具有决定性作用。当经济出现下行压力时，扩张性财政支出能够通过乘数效应迅速拉动基础设施投资与居民消费，但若缺乏适度宽松的货币环境配合，政府债券发行可能推高市场利率并引发挤出效应，从而削弱政策乘数。因此，决策者需要在赤字率控制、国债期限结构安排与流动性投放节奏之间进行动态权衡，确保总需求回升的同时不引发持续性通胀预期或金融体系脆弱性上升。此外，结构性减税和定向补贴能够改善微观主体资产负债表，提高潜在产出增长率与长期经济韧性。在跨周期调节框架下，政策评估还需兼顾外部冲击、汇率传导及地方政府隐性债务约束，从而维持财政可持续性与金融稳定并增强市场信心，推动实际产出向潜在水平收敛。';
  const p2='与此同时，微观主体对政策信号的可信度与前瞻性指引反应尤为敏锐。如果中央银行与财政部门能够明确公布中期债务锚与通胀目标区间，企业与家庭在制定资本开支、就业签约和跨期消费计划时便会形成更稳定的预期，减少因政策不确定性导致的预防性储蓄上升。相反，若宏观调控频繁出现方向性摇摆或短期刺激过度依赖行政命令，不仅会扭曲要素价格与信贷配置效率，还可能诱发资产泡沫与僵尸企业滞留。实证研究表明，透明的沟通机制、可验证的预算规则以及独立审慎的货币政策操作，是降低宏观波动率、提升资源配置效率并实现经济高质量增长的关键制度保障与长期基石，也是现代国家治理体系与治理能力现代化的核心支柱，能够显著减少风险溢价波动并巩固长期投资预期，为企业研发投入创造可预期的制度环境。';
  const p3='在全球化供应链深度重组的背景下，开放经济体的内部均衡与外部均衡之间存在着更为复杂的传导链条。当主要发达经济体收紧货币政策时，跨境资本流动与利差变化往往通过汇率渠道影响新兴市场国家的进口成本、外债偿付压力以及国内金融条件。此时，单纯依靠单一工具难以同时实现稳增长、稳物价与国际收支平衡的多重目标。政策制定者必须综合运用宏观审慎管理、灵活的汇率缓冲机制以及产业升级支持措施，增强国内产业链的自主可控能力与全要素生产率。只有当国内市场需求足够稳固且金融监管具备逆周期调节韧性时，经济体才能有效抵御外部金融周期外溢带来的剧烈冲击与不确定性，避免长期增长失速并保障金融体系跨境清算与贸易融资安全，进而提升开放条件下的宏观政策自主空间。';
  const p4='最后，数字经济与人工智能技术的广泛渗透正在深刻重塑劳动力市场结构与生产函数形态。一方面，算法优化与自动化设备显著提升了制造业与服务业的劳动生产率，降低了信息搜寻与交易匹配成本；另一方面，技能偏向型技术进步拉大了高技能与低技能劳动者之间的工资差距，对职业培训体系、社会保障网络及再分配财政工具提出了更高要求。如果公共部门能够加大对基础教育、终身技能再培训与数字基础设施的普惠性投入，使技术红利更均衡地惠及不同群体，那么生产率跃升不仅不会加剧结构性失业，反而能够创造大量高附加值岗位，推动经济向更可持续、包容与创新驱动的发展模式顺利转型，实现共同富裕与人力资本积累的长期良性循环，并提高全社会劳动参与率与跨行业流动性。';
  const pages=[
    {ref:'Notes · P1',text:p1},
    {ref:'Notes · P2',text:p2},
    {ref:'Notes · P3',text:p3},
    {ref:'Notes · P4',text:p4},
  ];
  const totalChars=pages.reduce((n,p)=>n+p.text.length,0);
  assert.ok(totalChars>=1200&&totalChars<=1600);
  const chunks=chunkPages(pages);
  assert.ok(chunks.length>=2,'Expected dense Chinese excerpt to split into at least 2 chunks');
  assert.deepEqual(chunks.flat().map(p=>p.original),pages.map(p=>p.text));
  assert.deepEqual(chunks.flat().map(p=>p.ref),pages.map(p=>p.ref));
  for(const chunk of chunks){
    const inputTokens=chunk.reduce((sum,item)=>sum+estimateChunkMetrics(item.original).inputTokens+DEFAULT_CHUNK_LIMITS.perItemInputOverheadTokens,0);
    const outputTokens=chunk.reduce((sum,item)=>sum+estimateChunkMetrics(item.original).translationOutputTokens+DEFAULT_CHUNK_LIMITS.perItemOutputOverheadTokens,0);
    assert.ok(inputTokens<=DEFAULT_CHUNK_LIMITS.maxSourceInputTokens);
    assert.ok(outputTokens<=DEFAULT_CHUNK_LIMITS.maxTranslationOutputTokens);
  }
});

test('Regression B: single oversized Chinese paragraph splits cleanly along sentence boundaries without losing text',()=>{
  const sentence='在古典经济学分析框架下，比较优势原理说明了各国专注于相对成本较低的产业能够扩大总产出并增进贸易福利。';
  const longParagraph=sentence.repeat(40);
  assert.ok(longParagraph.length>1800);
  const chunks=chunkPages([{ref:'Page 1',text:longParagraph}]);
  assert.ok(chunks.length>=3);
  assert.equal(chunks.flat().map(p=>p.original).join(''),longParagraph);
  for(const item of chunks.flat().slice(0,-1)){
    assert.ok(item.original.endsWith('。'),`Expected sentence boundary split, got tail: ${item.original.slice(-8)}`);
  }
  for(const chunk of chunks){
    const inputTokens=chunk.reduce((sum,item)=>sum+estimateChunkMetrics(item.original).inputTokens+DEFAULT_CHUNK_LIMITS.perItemInputOverheadTokens,0);
    const outputTokens=chunk.reduce((sum,item)=>sum+estimateChunkMetrics(item.original).translationOutputTokens+DEFAULT_CHUNK_LIMITS.perItemOutputOverheadTokens,0);
    assert.ok(inputTokens<=DEFAULT_CHUNK_LIMITS.maxSourceInputTokens);
    assert.ok(outputTokens<=DEFAULT_CHUNK_LIMITS.maxTranslationOutputTokens);
  }
});

test('Regression C: short/medium English academic text (~1500 chars across 4 paragraphs) stays a single chunk',()=>{
  const makePara=n=>`Paragraph ${n}: Macroeconomics examines how fiscal deficits, central bank interest rates, and household inflation expectations jointly influence aggregate demand and investment over the business cycle. `;
  const pages=[1,2,3,4].map(n=>({ref:`Page 1 · P${n}`,text:makePara(n).repeat(2).trim()}));
  const total=pages.reduce((sum,p)=>sum+p.text.length,0);
  assert.ok(total>=1400&&total<=1700);
  const chunks=chunkPages(pages);
  assert.equal(chunks.length,1);
  assert.deepEqual(chunks[0].map(p=>p.original),pages.map(p=>p.text));
});

test('Regression D: surrogate-pair-heavy text near chunk boundaries never produces lone surrogates',()=>{
  const text='𠮷'.repeat(1200)+'end';
  const chunks=chunkPages([{ref:'Page 2',text}]);
  assert.ok(chunks.length>=2);
  assert.equal(chunks.flat().map(p=>p.original).join(''),text);
  for(const item of chunks.flat()){
    assert.equal(item.original.isWellFormed(),true);
    assert.ok(!/[\uD800-\uDBFF]$/.test(item.original));
    assert.ok(!/^[\uDC00-\uDFFF]/.test(item.original));
  }
});
