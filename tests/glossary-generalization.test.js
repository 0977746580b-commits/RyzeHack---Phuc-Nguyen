import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudyHandler } from '../server/study.js';
import { inspectGlossary } from '../server/glossary-contract.js';
import { buildLookupOccurrenceAnchor, validateStudyOutput } from '../server/study-contract.js';
import { termExcerpt } from '../shared/glossary-text.js';
import { checkedLookup, lookupContext } from '../src/glossary.js';
import { definition } from '../src/glossary-view.js';
import { rawSections } from '../src/live.js';
import { extractMaterial } from '../src/material.js';
import { e, lang } from '../src/view.js';

const env = {AI_API_KEY:'inert-fixture-key', AI_BASE_URL:'https://api.groq.com/openai/v1', AI_STUDY_MODEL:'openai/gpt-oss-120b'};
const post = data => new Request('http://localhost/api/study', {
  method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(data)
});
const envelope = output => Response.json({status:'completed', output:[{
  type:'message', content:[{type:'output_text', text:JSON.stringify(output)}]
}]});

const cases = [
  {language:'Japanese', tag:'ja', subject:'Economics', term:'機会費用', context:'放課後にアルバイトか勉強を選べる。勉強を選ぶと、得られたはずの賃金が機会費用になる。',
    equivalent:'opportunity cost', meaning:'The value of the best alternative forgone.', explanation:'The passage identifies the wages forgone by choosing to study.', relatedTerms:['賃金']},
  {language:'Simplified Chinese', tag:'zh-Hans', subject:'Biology', term:'细胞分化', context:'这些细胞具有相同的遗传信息。细胞分化使一些细胞形成不同的结构并承担不同的功能。',
    equivalent:'cell differentiation', meaning:'The process by which cells acquire specialized structures and functions.', explanation:'The passage distinguishes specialization from a difference in inherited information.', relatedTerms:['遗传信息']},
  {language:'Korean', tag:'ko', subject:'Engineering', term:'열 팽창', context:'온도가 오르면 금속 막대가 길어진다. 이 열 팽창을 고려하여 이음부에 틈을 둔다.',
    equivalent:'thermal expansion', meaning:'An increase in dimensions as a material warms.', explanation:'The gap accommodates the length change of the heated metal rod.', relatedTerms:['온도']},
  {language:'French', tag:'fr', subject:'Finance', term:'liquidité', context:'La trésorerie permet de payer les salaires demain. La liquidité ne dépend pas de la seule valeur d’un immeuble.',
    equivalent:'liquidity', meaning:'The ability to meet near-term obligations with available cash or quickly accessible resources.', explanation:'The passage contrasts available payroll cash with the value of a building.', relatedTerms:['trésorerie']},
  {language:'German', tag:'de', subject:'Computer Science', term:'API', context:'Das Programm fragt Daten über eine API ab. Die Schnittstelle beschreibt, wie Anfragen gestellt werden.',
    equivalent:'application programming interface', meaning:'A defined interface for requesting data or functions from software.', explanation:'The interface specifies how the program can make its requests.', relatedTerms:['Schnittstelle']},
  {language:'Spanish', tag:'es', subject:'Medicine', term:'anticoagulantes', context:'El glosario describe los anticoagulantes como medicamentos que reducen la formación de coágulos; no los presenta como una cura universal.',
    equivalent:'anticoagulants', meaning:'Medicines that reduce the formation of blood clots.', explanation:'The plural term names a class of medicines related to clot formation in the passage.', relatedTerms:['coágulos']},
  {language:'English', tag:'en', subject:'Law', term:'consideration', context:'The contract note uses consideration to mean the value exchanged for a promise, not careful thought.',
    equivalent:'consideration', meaning:'Value exchanged for a promise in the contract described here.', explanation:'The note distinguishes the contract-law sense from the ordinary meaning of careful thought.', relatedTerms:['contract']},
];

function build({language,subject,term,context}, pages = [{ref:'Page 1', text:context}]) {
  const material = {id:'audit-source',title:'Original study notes',pages};
  const course = {id:'audit-course',subject,target:language,preferred:'Italian',materials:[material]};
  const sections = rawSections(material);
  const at = (section,paragraph,query = term,offset) => lookupContext(course,sections[section],paragraph,query,offset);
  const payload = lookup => ({subject,preferred:course.preferred,target:language,consent:true,...lookup.request});
  return {at,payload,sections};
}
const outputOf = ({equivalent,meaning,explanation,relatedTerms}) => ({equivalent,meaning,explanation,relatedTerms,sense:'academic'});
const mock = output => createStudyHandler(env,async () => envelope(output));

for (const fixture of cases) test(`lookup matrix: ${fixture.language} · ${fixture.subject} · ${fixture.term}`, async () => {
  const {at,payload} = build(fixture);
  const lookup = at(0,0), request = payload(lookup), output = outputOf(fixture);
  let calls = 0;
  const handler = createStudyHandler(env, async (url,opts) => {
    calls++;
    const body = JSON.parse(opts.body);
    const {segmentId,sourceRef,...expected} = request;
    assert.deepEqual(JSON.parse(body.input),{...expected,selectedOccurrence:buildLookupOccurrenceAnchor(expected)});
    assert.equal(url,'https://api.groq.com/openai/v1/responses');
    assert.equal(body.model,env.AI_STUDY_MODEL);
    assert.equal(body.max_output_tokens,1100);
    assert.match(body.instructions,/English equivalent/);
    assert.match(body.instructions,/input.subject and input.target/);
    assert.equal(expected.context,fixture.context);
    assert.equal(expected.termOffset,fixture.context.indexOf(fixture.term));
    return envelope(output);
  });
  const response = await handler(post(request));
  assert.equal(calls,1);
  assert.equal(response.status,200);
  const definitionData = checkedLookup(await response.json(),request,fixture.language);
  assert.deepEqual(definitionData,{
    ...output,term:fixture.term,originalLanguage:fixture.language,originalContext:fixture.context
  });
  const html = definition({...definitionData,source:lookup.source});
  assert.ok(html.includes(`<h3 dir="auto" lang="${fixture.tag}">${e(fixture.term)}</h3>`));
  assert.ok(html.includes(`<blockquote dir="auto" lang="${fixture.tag}">${e(fixture.context)}</blockquote>`));
  assert.ok(html.includes('Vocabulary from this passage:'));
  assert.ok(html.includes('class="contextual-definition" lang="en"'));
});

test('custom language and subject values travel verbatim; unknown labels render with auto direction', async () => {
  const fixture = {language:'Danish (da-DK)',subject:'History of Science',term:'kildekritik',context:'Vi bruger kildekritik til at vurdere dokumentets troværdighed.'};
  const {at,payload} = build(fixture), request = payload(at(0,0));
  const output = {equivalent:'source criticism',meaning:'Evaluating a source for credibility.',explanation:'The passage relates the practice to judging a document.',sense:'academic',relatedTerms:[]};
  const handler = createStudyHandler(env,async (_url,opts) => {
    const sent = JSON.parse(JSON.parse(opts.body).input);
    assert.equal(sent.target,fixture.language);
    assert.equal(sent.subject,fixture.subject);
    return envelope(output);
  });
  const response = await handler(post(request));
  assert.equal(response.status,200);
  assert.equal(checkedLookup(await response.json(),request,fixture.language).originalLanguage,fixture.language);
  assert.equal(lang(fixture.language),'dir="auto" lang="da-DK"');
  assert.equal(lang('Unlisted Language Name'),'dir="auto"');
});

test('ambiguous and insufficient evidence: unresolved sense is accepted, blank resolved equivalent is rejected', async () => {
  const fixture = {language:'English',subject:'Interdisciplinary Studies',term:'capital',context:'The note mentions capital without further detail.'};
  const {at,payload} = build(fixture), lookup = at(0,0), request = payload(lookup);
  const ambiguous = {equivalent:'',meaning:'The excerpt does not establish which sense is intended.',explanation:'There is no clue identifying money, productive equipment, or a city.',sense:'ambiguous',relatedTerms:[]};
  const response = await mock(ambiguous)(post(request));
  assert.equal(response.status,200);
  const data = checkedLookup(await response.json(),request,fixture.language);
  assert.equal(data.sense,'ambiguous');
  const html = definition({...data,source:lookup.source});
  assert.match(html,/No single English equivalent identified/);
  assert.doesNotMatch(html,/Vocabulary from this passage/);
  const rejected = await mock({...ambiguous,sense:'academic'})(post(request));
  assert.equal(rejected.status,502);
  assert.equal((await rejected.json()).code,'output_validation');
});

test('lookup rejects fabricated vocabulary, spoofed source fields and wholly non-Latin answers', async () => {
  const fixture = cases[1], {at,payload} = build(fixture), request = payload(at(0,0));
  const output = outputOf(fixture);
  for (const [badTerms, expectedRelated] of [[['干细胞'], []], [[fixture.term], []], [['干细胞', '遗传信息'], ['遗传信息']]]) {
    const recovered = await mock({...output, relatedTerms: badTerms})(post(request));
    assert.equal(recovered.status, 200);
    assert.deepEqual((await recovered.json()).relatedTerms, expectedRelated);
  }
  for (const [bad,code] of [
    [{...output,originalContext:'Fabricated excerpt'},'output_schema'],
    [{...output,explanation:'这段文字说明不同细胞有不同功能。'},'output_validation'],
  ]) {
    const response = await mock(bad)(post(request));
    assert.equal(response.status,502);
    assert.equal((await response.json()).code,code);
  }
  for (const bad of [{...request,term:'干细胞'}, {...request,termOffset:0}, {...request,context:''}]) {
    const handler = createStudyHandler(env,() => assert.fail('invalid lookup reached transport'));
    assert.equal((await handler(post(bad))).status,400);
  }
  const valid = await mock(output)(post(request));
  const result = await valid.json();
  assert.throws(() => checkedLookup({...result,segmentId:'different-segment'},request,fixture.language),/usable definition/);
  assert.throws(() => checkedLookup({...result,originalContext:'Fabricated excerpt'},request,fixture.language),/usable definition/);
});

test('lookup rejects clear French, German, Spanish and Vietnamese prose in English output fields', async () => {
  const fixture = cases[3], {at,payload} = build(fixture), request = payload(at(0,0));
  const output = outputOf(fixture);
  const rejected = [
    ['French','La capacité à honorer des obligations à court terme.'],
    ['German','Der Wert der besten nicht gewählten Alternative.'],
    ['Spanish','Es el valor de la mejor alternativa que no se elige.'],
    ['Vietnamese','Giá trị của phương án tốt nhất bị bỏ qua.'],
  ];
  // Deliberately vary the source language: detection must not only compare with input.target.
  for(const [language,prose] of rejected){
    for(const field of ['meaning','explanation','equivalent']){
      const verdict=validateStudyOutput(JSON.stringify({...output,[field]:prose}),{...request,target:'English'});
      assert.deepEqual(verdict,{ok:false,kind:'validation',code:'lookup_language',path:field,
        diagnostic:{ruleId:'lookup_non_english_prose',field,category:'language'}},`${language} ${field}`);
    }
    const response=await mock({...output,explanation:prose})(post(request));
    assert.equal(response.status,502,language);
    assert.equal((await response.json()).code,'output_validation');
  }
  assert.equal(validateStudyOutput(JSON.stringify({...output,explanation:rejected[3][1].normalize('NFD')}),request).code,'lookup_language');
  assert.equal(validateStudyOutput(JSON.stringify({...output,explanation:'Cet extrait ne contient pas de terme technique ambigu.'}),request).code,'lookup_language');
  assert.equal(validateStudyOutput(JSON.stringify({...output,explanation:'English: '+rejected[0][1]}),request).code,'lookup_language');
});

test('lookup accepts brief English, technical terms, English framing and uncertain fragments', () => {
  const fixture=cases[3], {at,payload}=build(fixture), request=payload(at(0,0));
  const output=outputOf(fixture);
  for(const [equivalent,meaning,explanation] of [
    ['liquidity','Ability to meet short-term obligations.','Cash available now.'],
    ['API','An application programming interface.','REST APIs expose endpoints; HTTP 404 denotes a missing resource.'],
    ['pH','Negative logarithm of hydrogen ion activity.','pH = −log₁₀(aH⁺).'],
    ['in situ','Measured in the original setting.','In vivo measurements complement ex vivo assays.'],
    ['free energy','The passage uses « énergie libre » for free energy.','« La différence entre les deux états » means the difference between states.'],
    ['coût net','Approximate value.','Der Wert.'], // Short foreign fragments are intentionally not asserted to be English.
    ['cell differentiation','Cells acquire specialized functions.','The passage uses 细胞分化 for this process.'],
  ]){
    const verdict=validateStudyOutput(JSON.stringify({...output,equivalent,meaning,explanation}),request);
    assert.equal(verdict.ok,true,explanation);
  }
});

test('lookup still cannot verify factual relevance; existing symbol and Chinese mapping behavior is unchanged', () => {
  const fixture = cases[3], {at,payload} = build(fixture), request = payload(at(0,0));
  const output = outputOf(fixture);
  const unsupported = {...output,meaning:'Liquidity is the same thing as profitability.',explanation:'The building was sold yesterday.',relatedTerms:['demain']};
  assert.equal(validateStudyOutput(JSON.stringify(unsupported),request).ok,true);
  // A valid term may be a single letter; the equivalent validator requires two consecutive ASCII letters.
  const symbol = {language:'English',subject:'Engineering',term:'Q',context:'Q is heat transferred into the system.'};
  const symbolBuild = build(symbol), symbolRequest = symbolBuild.payload(symbolBuild.at(0,0));
  const heat = {equivalent:'Q',meaning:'Heat transferred into the system.',explanation:'The symbol denotes a transfer of energy as heat.',sense:'academic',relatedTerms:[]};
  assert.equal(validateStudyOutput(JSON.stringify(heat),symbolRequest).code,'lookup_language');
  assert.equal(validateStudyOutput(JSON.stringify({...heat,equivalent:'heat transfer'}),symbolRequest).ok,true);
  assert.equal(lang('Chinese'),'dir="auto" lang="zh"');
  assert.equal(lang('Simplified Chinese'),'dir="auto" lang="zh-Hans"');
  assert.equal(lang('Traditional Chinese'),'dir="auto" lang="zh-Hant"');
  assert.equal(lang('Mandarin Chinese'),'dir="auto" lang="zh"');
  assert.equal(lang('Chinese (zh)'),'dir="auto" lang="zh"');
  for (const label of ['Chinese','Simplified Chinese','Traditional Chinese','Mandarin Chinese']) {
    const feedbackInput = {operation:'feedback',subject:'Biology',preferred:'English',target:label,consent:true,source:[{ref:'Page 1',original:cases[1].context}],prompt:'Explain cell differentiation.',expected:'Specialization of cells.',answer:'Cells specialize.'};
    assert.equal(validateStudyOutput(JSON.stringify({assessment:'correct',explanation:'这段文字说明不同细胞有不同功能。'}),feedbackInput).code,'wrong_feedback_language');
  }
});

test('exact evidence preserves Unicode spelling, spaces, punctuation and inflections while normalizing equivalent forms', async () => {
  const phrase = 'énergie libre';
  const context = `🙂 La ${phrase} est une grandeur d’état. Elle est étudiée ici. On note A.P.I. ailleurs. Le symbole Ｑ apparaît aussi.`;
  const fixture = {language:'French',subject:'Engineering',term:phrase,context};
  const {at,payload} = build(fixture);
  const picked = at(0,0,phrase,context.indexOf(phrase));
  assert.equal(picked.request.term,phrase);
  assert.equal(picked.request.context,context);
  assert.equal(picked.request.termOffset,context.indexOf(phrase));
  for (const equivalentQuery of ['énergie libre', phrase.normalize('NFC')]) {
    const normalizedHit = at(0,0,equivalentQuery);
    assert.equal(normalizedHit.request.term,phrase);
    assert.equal(normalizedHit.request.context,context);
    assert.equal(normalizedHit.request.termOffset,context.indexOf(phrase));
  }
  assert.equal(at(0,0,'API'),null);
  assert.equal(at(0,0,'Q'),null);
  assert.equal(at(0,0,'Ａ.Ｐ.Ｉ.'),null);
  assert.equal(at(0,0,'a.p.i.').request.term,'A.P.I.');
  const spanish = build(cases[5]);
  assert.equal(spanish.at(0,0,'anticoagulante').request.term,'anticoagulante'); // Literal prefix, not a lemma match.
  assert.equal(spanish.at(0,0,'anticoagulación'),null);
  const output = {equivalent:'free energy',meaning:'A thermodynamic state quantity.',explanation:'The excerpt identifies it as a state quantity without specifying a particular convention.',sense:'academic',relatedTerms:[]};
  const response = await mock(output)(post(payload(picked)));
  assert.equal(response.status,200);
  assert.equal((await response.json()).originalContext,context);
});

test('same term in multiple occurrences and segments keeps the selected evidence distinct', async () => {
  const fixture = {language:'English',subject:'Finance',term:'capital',context:''};
  const first = 'A capital city appears on the map. The capital funds the purchase.';
  const next = 'The oven is physical capital.';
  const {at,payload} = build(fixture,[{ref:'Page 1',text:`${first}\n\nThe toolkit mentions working\n\ncapital separately.`},{ref:'Page 2',text:next}]);
  assert.equal(at(0,0).request.termOffset,first.indexOf(fixture.term));
  const selected = at(0,0,fixture.term,first.lastIndexOf(fixture.term));
  const other = at(0,3);
  assert.equal(selected.request.termOffset,first.lastIndexOf(fixture.term));
  assert.equal(other.request.context,next);
  assert.notEqual(selected.request.segmentId,other.request.segmentId);
  assert.match(other.request.sourceRef,/Page 2$/);
  assert.equal(at(0,1,'working capital'),null);
  assert.equal(at(0,2,'working capital'),null);
  const response = await mock({equivalent:'capital',meaning:'Funds available for the purchase.',explanation:'The selected instance refers to financing, not a city.',sense:'academic',relatedTerms:[]})(post(payload(selected)));
  const body = await response.json();
  assert.equal(response.status,200);
  assert.ok(checkedLookup(body,selected.request,'English'));
  assert.throws(() => checkedLookup(body,other.request,'English'),/usable definition/);
});

test('long context has an exact UTF-16 window; imported chunk breaks can bisect a term', () => {
  const term = 'thermal expansion', context = '🙂'.repeat(200) + ' ' + 'x'.repeat(850) + ` ${term}. ` + 'x'.repeat(850) + ' ' + '🙂'.repeat(200);
  const fixture = {language:'English',subject:'Engineering',term,context};
  const {at} = build(fixture), lookup = at(0,0);
  assert.ok(lookup.request.context.length <= 2200);
  assert.ok(lookup.request.context.isWellFormed());
  assert.equal(lookup.request.context,context.slice(lookup.source.excerptStart,lookup.source.excerptStart+lookup.request.context.length));
  assert.equal(lookup.request.context.slice(lookup.request.termOffset,lookup.request.termOffset+term.length),term);
  const trim = termExcerpt('🙂🙂Term🙂🙂','Term',4,6);
  assert.equal(trim.text,'Term');
  assert.equal(trim.offset,0);
  const split = build({...fixture,context:`${'x'.repeat(3700)}${term} is important.`});
  assert.equal(split.sections.length,2);
  assert.equal(split.at(0,0),null);
  assert.equal(split.at(1,0),null);
});

test('pasted OCR text and extracted-PDF-style pages match their text, not reconstructed words', async () => {
  const fixture = {language:'French',subject:'Finance',term:'liquidité',context:''};
  const noisy = 'La liq-\nuidité doit couvrir les salaires.';
  const pages = await extractMaterial(null,noisy);
  assert.equal(build(fixture,pages).at(0,0),null);
  const extracted = build(fixture,[{ref:'Page 3',text:'La liquidité\ndoit couvrir les salaires.'}]);
  const result = extracted.at(0,0);
  assert.equal(result.request.context,'La liquidité\ndoit couvrir les salaires.');
  assert.match(result.request.sourceRef,/Page 3$/);
  assert.equal(build(fixture,[{ref:'Page 3',text:'La liquiditè doit couvrir les salaires.'}]).at(0,0),null);
});

test('G1–G4 regression: concise English equivalent, G2 verbatim relatedTerms grounding, G3 explicit contrasts, and G4 grounded arithmetic', async () => {
  const g1 = {
    language: 'English',
    subject: 'Biology',
    term: 'cell differentiation',
    context: 'During vertebrate embryogenesis, a single zygote gives rise to hundreds of specialized cell types, yet genomic sequencing confirms that neurons, hepatocytes, and skeletal myocytes retain virtually identical DNA sequences. Rather than deleting unused genes, developing tissues achieve cell differentiation by activating lineage-specific transcription factors and remodeling chromatin accessibility so that distinct subsets of genes are transcribed into RNA and translated into specialized proteins. Crucially, this specialization differs from mitotic proliferation, which expands cell numbers without necessarily altering cellular identity; in adult intestinal crypts, rapidly dividing progenitor cells remain largely unspecialized until positional signals along the villus axis trigger terminal maturation.',
  };
  const g1Build = build(g1, [{ref: 'Page 1', text: g1.context}]);
  const g1Req = g1Build.payload(g1Build.at(0, 0));
  const g1Out = {
    equivalent: 'cell differentiation',
    meaning: 'The process by which unspecialized cells acquire specialized gene-expression profiles and functions without deleting unused DNA.',
    explanation: 'Lineage-specific transcription factors and chromatin accessibility direct distinct RNA and protein production, distinguishing specialization from mitotic proliferation.',
    sense: 'academic',
    relatedTerms: ['lineage-specific transcription factors', 'chromatin accessibility', 'mitotic proliferation', 'positional signals'],
  };
  const g1Res = await mock(g1Out)(post(g1Req));
  assert.equal(g1Res.status, 200);
  assert.equal(checkedLookup(await g1Res.json(), g1Req, 'English').equivalent, 'cell differentiation');

  const g2 = {
    language: 'English',
    subject: 'Computer Science',
    term: 'Recursion',
    context: 'Recursion defines a computational procedure or mathematical relation in terms of itself, where recursive calls may reduce a problem to smaller instances. Defining a base case alone does not guarantee termination; a terminating recursive procedure must eventually reach a base case, and a well-founded measure can establish progress toward termination. In an introductory Python module, the function `def factorial(n): return 1 if n <= 1 else n * factorial(n - 1)` illustrates this structure concretely by pushing one stack frame per call until `n <= 1` is reached. Confusing the general mechanism with that single factorial routine obscures why the same principle governs structurally recursive algorithms such as depth-first traversal on arbitrary trees, where each recursive call branches across child subtrees rather than decrementing an integer counter.',
  };
  const g2Build = build(g2, [{ref: 'Page 1', text: g2.context}]);
  const g2Req = g2Build.payload(g2Build.at(0, 0));
  const g2Valid = {
    equivalent: 'recursion',
    meaning: 'Defining a computational procedure or mathematical relation in terms of itself across smaller or structural subinstances.',
    explanation: 'Termination requires reaching a base case under a well-founded measure; factorial pushes one stack frame per call, while depth-first traversal branches across child subtrees.',
    sense: 'academic',
    relatedTerms: ['base case', 'well-founded measure', 'stack frame', 'depth-first traversal'],
  };
  const g2Ok = await mock(g2Valid)(post(g2Req));
  assert.equal(g2Ok.status, 200);
  assert.deepEqual(checkedLookup(await g2Ok.json(), g2Req, 'English').relatedTerms, g2Valid.relatedTerms);

  for (const [badTerms, expectedRule, recoveredTerms] of [
    [['Base case'], 'lookup_related_not_in_context', []],
    [['depth-first tree traversal'], 'lookup_related_not_in_context', []],
    [['call stack'], 'lookup_related_not_in_context', []],
    [[' stack frame'], 'lookup_related_untrimmed', []],
    [['recursion'], 'lookup_related_matches_term', []],
    [['Recursion'], 'lookup_related_matches_term', []],
    [['base case', 'Base case'], 'lookup_related_duplicate', ['base case']],
    [['stack frame', 'stack frame'], 'lookup_related_duplicate', ['stack frame']],
    [['base case', 'well-founded measure', 'stack frame', 'depth-first traversal', 'child subtrees'], 'lookup_related_count', ['base case', 'well-founded measure', 'stack frame', 'depth-first traversal']],
  ]) {
    const candidate = {...g2Valid, relatedTerms: badTerms};
    const directVerdict = inspectGlossary(candidate, g2Req, () => false);
    assert.equal(directVerdict.ok, false, JSON.stringify(badTerms));
    assert.equal(directVerdict.diagnostic.ruleId, expectedRule, JSON.stringify(badTerms));
    const verdict = validateStudyOutput(JSON.stringify(candidate), g2Req);
    assert.equal(verdict.ok, true, JSON.stringify(badTerms));
    assert.deepEqual(verdict.data.relatedTerms, recoveredTerms, JSON.stringify(badTerms));
    const res = await mock(candidate)(post(g2Req));
    assert.equal(res.status, 200);
    assert.deepEqual(checkedLookup(await res.json(), g2Req, 'English').relatedTerms, recoveredTerms);
  }

  const g3 = {
    language: 'English',
    subject: 'Law',
    term: 'liability',
    context: "In ordinary English, calling a person or thing 'a liability' may describe it as a drawback or source of risk; in tort law, however, liability refers to enforceable civil legal responsibility. Under a negligence-based tort claim, civil liability may arise when a claimant establishes that the defendant owed a recognized duty of care, breached that duty, and thereby proximately caused legally cognizable harm, potentially exposing the defendant to civil remedies such as compensatory damages. This form of liability is distinct from moral blame or criminal conviction. Other doctrines, including strict-liability rules, may impose civil responsibility without requiring proof that the defendant failed to exercise reasonable care.",
  };
  const g3Build = build(g3, [{ref: 'Page 1', text: g3.context}]);
  const g3LegalOffset = g3.context.indexOf('liability', g3.context.indexOf('tort law'));
  assert.equal(g3LegalOffset, 132);
  const g3Req = g3Build.payload(g3Build.at(0, 0, 'liability', g3LegalOffset));
  const g3Out = {
    equivalent: 'civil legal responsibility',
    meaning: 'Enforceable civil legal responsibility in tort law, rather than the ordinary-English sense of a drawback or source of risk.',
    explanation: 'Negligence liability requires duty of care, breach, proximate causation, and legally cognizable harm leading to civil remedies such as compensatory damages, whereas strict-liability rules impose civil responsibility without proving failure to exercise reasonable care; both remain distinct from moral blame and criminal conviction.',
    sense: 'academic',
    relatedTerms: ['duty of care', 'compensatory damages', 'moral blame', 'strict-liability'],
  };
  const g3Res = await mock(g3Out)(post(g3Req));
  assert.equal(g3Res.status, 200);
  const g3Checked = checkedLookup(await g3Res.json(), g3Req, 'English');
  assert.match(g3Checked.meaning, /ordinary-English/i);
  assert.match(g3Checked.explanation, /strict-liability.*without proving failure to exercise reasonable care/i);
  assert.match(g3Checked.explanation, /moral blame.*criminal conviction/i);

  const g4 = {
    language: 'Chinese',
    subject: 'Economics',
    term: '机会成本',
    context: '某制造企业拥有一条闲置生产线，本季度只能在甲、乙、丙三种互斥生产方案中择一实施。文中所有金额均以人民币计价。若选择生产甲产品，预计可获得净收益五万元；若改为生产乙产品，预计毛收入为十二万元，归属于乙产品的所有相关增量成本合计为八万元，且不存在其他随生产方案选择而变化的成本；若选择生产丙产品，预计净收益为三万元。此外，企业去年购置该设备所支出的二十万元属于已发生的沉没成本，不随本季度的生产决策而改变。在评估选择甲产品时的机会成本时，需严格区分净收益与毛收入，并排除无关的历史支出。',
  };
  const g4Build = build(g4, [{ref: 'Page 1', text: g4.context}]);
  const g4Req = g4Build.payload(g4Build.at(0, 0));
  assert.equal(g4Req.termOffset, 211);
  const g4Out = {
    equivalent: 'opportunity cost',
    meaning: 'The net benefit of the best forgone mutually exclusive production alternative when choosing Product A, equal to RMB 40,000.',
    explanation: 'Product B yields RMB 40,000 in net return (RMB 120,000 gross revenue minus RMB 80,000 incremental costs), exceeding Product C at RMB 30,000; gross revenue is not substituted for net return, and the prior RMB 200,000 equipment outlay is an excluded sunk cost.',
    sense: 'academic',
    relatedTerms: ['净收益', '毛收入', '增量成本', '沉没成本'],
  };
  const g4Res = await mock(g4Out)(post(g4Req));
  assert.equal(g4Res.status, 200);
  const g4Checked = checkedLookup(await g4Res.json(), g4Req, 'Chinese');
  assert.match(g4Checked.explanation, /RMB 40,000/);
  assert.match(g4Checked.explanation, /Product B.*Product C/s);
  assert.match(g4Checked.explanation, /RMB 200,000.*excluded sunk cost/i);

  const g4Incomplete = {
    language: 'Chinese',
    subject: 'Economics',
    term: '机会成本',
    context: '若选择甲产品可获得净收益五万元；若改为生产乙产品，预计毛收入为十二万元，但乙产品的相关增量成本尚未确定，无法评估选择甲产品时的机会成本。',
  };
  const g4IncBuild = build(g4Incomplete, [{ref: 'Page 1', text: g4Incomplete.context}]);
  const g4IncReq = g4IncBuild.payload(g4IncBuild.at(0, 0));
  const g4IncOut = {
    equivalent: 'opportunity cost',
    meaning: 'The net benefit of the best forgone alternative, whose numerical value cannot be determined here because Product B incremental costs are missing.',
    explanation: 'Although gross revenue for Product B is RMB 120,000, net return cannot be calculated without incremental costs, so no exact opportunity cost figure is computed.',
    sense: 'academic',
    relatedTerms: ['净收益', '毛收入', '增量成本'],
  };
  const g4IncRes = await mock(g4IncOut)(post(g4IncReq));
  assert.equal(g4IncRes.status, 200);
});

