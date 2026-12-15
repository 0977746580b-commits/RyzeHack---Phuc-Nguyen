import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudyHandler } from '../server/study.js';
import { findLookupMatch, normalizeLookupText } from '../shared/glossary-text.js';
import { addGlossaryEntry, checkedLookup, lookupContext, lookupKey, readerSelection, resolveGlossarySource, savedLookup } from '../src/glossary.js';
import { lookupForm } from '../src/glossary-view.js';
import { rawSections } from '../src/live.js';

const env = {AI_API_KEY:'inert-fixture-key', AI_BASE_URL:'https://api.groq.com/openai/v1', AI_STUDY_MODEL:'openai/gpt-oss-120b'};
const post = data => new Request('http://localhost/api/study', {
  method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(data),
});
const envelope = output => Response.json({
  status:'completed', output:[{type:'message', content:[{type:'output_text', text:JSON.stringify(output)}]}],
});

function makeCourse({subject='Economics', preferred='English', target='French', title='Study notes', pages}) {
  const material = {id:'mat-1', title, processed:false, pages};
  return {
    id:'course-1', name:'Test Course', subject, preferred, target,
    description:'', objective:'Test lookup normalization', confidence:'', sample:false,
    materials:[material], sections:rawSections(material), terms:[], concepts:[], questions:[],
  };
}

test('NFC/NFD canonical equivalence matches French, Spanish, German, and decomposed Vietnamese while preserving exact original slices', () => {
  const vietNfd = 'tiếng Việt';
  const vietNfc = 'tiếng Việt';
  const vietMixed = 'tiếng Việt'; // Different combining-mark order too.
  const vietContext = `Nghiên cứu ${vietNfd} và ngữ pháp.`;
  const vietCourse = makeCourse({target:'Vietnamese', pages:[{ref:'Page 1', text:vietContext}]});

  for (const query of [vietNfd, vietNfc, vietMixed, vietNfc.toUpperCase()]) {
    const hit = lookupContext(vietCourse, vietCourse.sections[0], 0, query);
    assert.ok(hit, `expected match for ${JSON.stringify(query)}`);
    assert.equal(hit.request.term, vietNfd);
    assert.equal(hit.request.context, vietContext);
    assert.equal(hit.request.termOffset, vietContext.indexOf(vietNfd));
    assert.equal(hit.request.context.slice(hit.request.termOffset, hit.request.termOffset + hit.request.term.length), hit.request.term);
  }

  // Reverse direction: NFC source matched by NFD query for French, Spanish, German.
  for (const [target, nfcContext, nfcTerm] of [
    ['French', 'La liquidité immédiate protège la trésorerie.', 'liquidité'],
    ['Spanish', 'La formación de coágulos depende del tratamiento.', 'formación'],
    ['German', 'Die Währungsgröße beeinflusst die Nachfrage.', 'Währungsgröße'],
  ]) {
    const course = makeCourse({target, pages:[{ref:'Page 1', text:nfcContext}]});
    const hit = lookupContext(course, course.sections[0], 0, nfcTerm.normalize('NFD'));
    assert.ok(hit, target);
    assert.equal(hit.request.term, nfcTerm);
    assert.equal(hit.request.termOffset, nfcContext.indexOf(nfcTerm));
  }
});

test('combined NFC/NFD and flexible whitespace normalization (spaces, tabs, CRLF/LF, NBSP, multi-line)', () => {
  const originalPhrase = 'énergie \n  libre';
  const context = `La ${originalPhrase}\r\nest une grandeur\td’état.`;
  const course = makeCourse({target:'French', pages:[{ref:'Page 1', text:context}]});

  for (const query of ['énergie libre', 'énergie\tlibre', 'énergie  \r\n libre', 'ÉNERGIE LIBRE']) {
    const hit = lookupContext(course, course.sections[0], 0, query);
    assert.ok(hit, JSON.stringify(query));
    assert.equal(hit.request.term, originalPhrase);
    assert.equal(hit.request.context, context);
    assert.equal(hit.request.termOffset, context.indexOf(originalPhrase));
  }

  // Multi-word English phrase split across CRLF/LF.
  const engContext = 'The firm tracks working\r\ncapital across quarters.';
  const engCourse = makeCourse({target:'English', subject:'Finance', pages:[{ref:'Page 1', text:engContext}]});
  const engHit = lookupContext(engCourse, engCourse.sections[0], 0, 'working capital');
  assert.equal(engHit.request.term, 'working\r\ncapital');
  assert.equal(engHit.request.termOffset, engContext.indexOf('working\r\ncapital'));
});

test('CJK phrases (Simplified/Traditional Chinese, Japanese Kanji/Hiragana/Katakana, Korean Hangul/NFD Jamo) match without whitespace boundaries', () => {
  const cases = [
    {target:'Simplified Chinese', context:'细胞分化使不同组织形成特定功能。', query:'细胞分化', expected:'细胞分化'},
    {target:'Traditional Chinese', context:'選擇某方案時必須計算機會成本。', query:'機會成本', expected:'機會成本'},
    {target:'Japanese', context:'それはトレード・オフの関係であり、がんばる必要がある。', query:'トレード･オフ', expected:'トレード・オフ'},
    {target:'Japanese', context:'それはトレード・オフの関係であり、がんばる必要がある。', query:'がんばる', expected:'がんばる'},
    {target:'Korean', context:'기회비용은 포기한 대안의 가치이다.', query:'기회비용', expected:'기회비용'},
    {target:'Korean', context:'기회비용은 포기한 대안의 가치이다.', query:'기회비용', expected:'기회비용'},
    {target:'Korean', context:'열　팽창 계수를 측정한다.', query:'열 팽창', expected:'열　팽창'},
  ];
  for (const {target, context, query, expected} of cases) {
    const course = makeCourse({target, pages:[{ref:'Page 1', text:context}]});
    const hit = lookupContext(course, course.sections[0], 0, query);
    assert.ok(hit, `${target}: ${query}`);
    assert.equal(hit.request.term, expected);
    assert.equal(hit.request.termOffset, context.indexOf(expected));
  }
});

test('curly/straight quotes, dashes/hyphens, full-width/ASCII punctuation, and adjacent punctuation match while preserving exact originals', () => {
  const context = 'L’intérêt dépend du « liquidité », du modèle cost–benefit, du taux long—term, de （機会費用）, de A：B, et du capital, ici.';
  const course = makeCourse({target:'French', pages:[{ref:'Page 1', text:context}]});

  const expectedPairs = [
    ["l'intérêt", 'L’intérêt'],
    ['“liquidité”', 'liquidité'],
    ['"liquidité"', 'liquidité'],
    ['cost-benefit', 'cost–benefit'],
    ['long-term', 'long—term'],
    ['(機会費用)', '（機会費用）'],
    ['機会費用', '機会費用'],
    ['A:B', 'A：B'],
    ['capital', 'capital'],
    ['(capital)', 'capital'],
    ['capital,', 'capital,'],
  ];
  for (const [query, expected] of expectedPairs) {
    const hit = lookupContext(course, course.sections[0], 0, query);
    assert.ok(hit, `expected match for ${query}`);
    assert.equal(hit.request.term, expected);
    assert.equal(hit.request.termOffset, context.indexOf(expected));
  }

  // Query with trailing comma/parens against unpunctuated source term.
  const plainContext = 'The capital and liquidity stay stable.';
  const plainCourse = makeCourse({target:'English', pages:[{ref:'Page 1', text:plainContext}]});
  assert.equal(lookupContext(plainCourse, plainCourse.sections[0], 0, 'capital,').request.term, 'capital');
  assert.equal(lookupContext(plainCourse, plainCourse.sections[0], 0, '(liquidity)').request.term, 'liquidity');
  assert.equal(lookupContext(plainCourse, plainCourse.sections[0], 0, '“liquidity”').request.term, 'liquidity');
  assert.equal(lookupContext(plainCourse, plainCourse.sections[0], 0, '（capital）').request.term, 'capital');
});

test('duplicate occurrences in the same paragraph respect selectedOffset even across line breaks and NFD/NFC', () => {
  const context = 'First working\ncapital funds payroll. Second working\ncapital funds inventory.';
  const course = makeCourse({target:'English', subject:'Finance', pages:[{ref:'Page 1', text:context}]});
  const firstOffset = context.indexOf('working\ncapital');
  const secondOffset = context.lastIndexOf('working\ncapital');
  assert.notEqual(firstOffset, secondOffset);

  // Without offset: matches first occurrence.
  const typed = lookupContext(course, course.sections[0], 0, 'working capital');
  assert.equal(typed.source.offset, firstOffset);
  assert.equal(typed.request.term, 'working\ncapital');

  // With second selectedOffset and input-sanitized query ("working capital"): preserves second occurrence!
  const selected = lookupContext(course, course.sections[0], 0, 'working capital', secondOffset);
  assert.equal(selected.source.offset, secondOffset);
  assert.equal(selected.request.term, 'working\ncapital');
  assert.equal(selected.request.context, context);
  assert.notEqual(lookupKey(course, typed.request), lookupKey(course, selected.request));

  // Verify lookupForm replaces line breaks with spaces so <input> does not glue words, while normalizeLookupText retains offset binding.
  const formHtml = lookupForm(course.sections[0], {term:'working\ncapital', offset:secondOffset, index:0}, 'English');
  assert.match(formHtml, /value="working capital"/);
  assert.equal(normalizeLookupText('working\ncapital'), normalizeLookupText('working capital'));

  // Saved occurrence at secondOffset does not collide with firstOffset.
  const def = {equivalent:'working capital', meaning:'Inventory financing here.', explanation:'Second occurrence.', sense:'academic', relatedTerms:[]};
  const entry = addGlossaryEntry(course, checkedLookup({...def, term:selected.request.term, originalLanguage:'English', originalContext:selected.request.context, segmentId:selected.request.segmentId, sourceRef:selected.request.sourceRef}, selected.request, 'English'), selected.source, 'g-2').entry;
  course.glossary = [entry];
  assert.equal(savedLookup(course, typed.request, typed.source), undefined);
  assert.equal(savedLookup(course, selected.request, selected.source), entry);
});

test('duplicate text across separate documents and segments preserves distinct source identity and cache keys', async () => {
  const shared = 'La liquidité reste essentielle.';
  const docA = {id:'doc-a', title:'Doc A', processed:false, pages:[{ref:'Page 1', text:shared}]};
  const docB = {id:'doc-b', title:'Doc B', processed:false, pages:[{ref:'Page 1', text:shared}]};
  const secA = rawSections(docA)[0], secB = rawSections(docB)[0];
  const course = {
    id:'course-multi', name:'Multi-doc', subject:'Finance', preferred:'English', target:'French',
    description:'', objective:'', confidence:'', sample:false,
    materials:[docA, docB], sections:[secA, secB], terms:[], concepts:[], questions:[],
  };

  const hitA = lookupContext(course, secA, 0, 'liquidité');
  const hitB = lookupContext(course, secB, 0, 'liquidité');
  assert.equal(hitA.request.term, 'liquidité');
  assert.equal(hitB.request.term, 'liquidité');
  assert.notEqual(hitA.request.segmentId, hitB.request.segmentId);
  assert.notEqual(hitA.source.materialId, hitB.source.materialId);
  assert.notEqual(lookupKey(course, hitA.request), lookupKey(course, hitB.request));

  const payload = {subject:'Finance', preferred:'English', target:'French', consent:true, ...hitA.request};
  const modelOut = {equivalent:'liquidity', meaning:'Ability to cover short-term obligations.', explanation:'Refers to available cash.', sense:'academic', relatedTerms:[]};
  const resp = await createStudyHandler(env, async () => envelope(modelOut))(post(payload));
  assert.equal(resp.status, 200);
  const body = await resp.json();
  const checkedA = checkedLookup(body, hitA.request, 'French');
  assert.equal(checkedA.term, 'liquidité');
  assert.throws(() => checkedLookup(body, hitB.request, 'French'), /usable definition/);

  const savedA = addGlossaryEntry(course, checkedA, hitA.source, 'entry-a').entry;
  course.glossary = [savedA];
  assert.equal(resolveGlossarySource(course, savedA).section.id, secA.id);
  assert.equal(savedLookup(course, hitB.request, hitB.source), undefined);
});

test('long context (>2200 UTF-16 units) with surrogate pairs and NFD accents preserves exact UTF-16 termOffset', () => {
  const nfdTerm = 'énergie libre';
  const context = '😀'.repeat(200) + 'abcd '.repeat(170) + ` La ${nfdTerm} compte. ` + 'abcd '.repeat(170) + '𠮷'.repeat(200);
  const course = makeCourse({target:'French', subject:'Engineering', pages:[{ref:'Page 1', text:context}]});
  const hit = lookupContext(course, course.sections[0], 0, 'énergie libre');
  assert.ok(hit);
  assert.equal(hit.request.term, nfdTerm);
  assert.equal(hit.source.offset, context.indexOf(nfdTerm));
  assert.ok(hit.request.context.length <= 2200);
  assert.ok(hit.request.context.isWellFormed());
  assert.equal(hit.request.context.slice(hit.request.termOffset, hit.request.termOffset + hit.request.term.length), nfdTerm);
  assert.equal(context.slice(hit.source.excerptStart, hit.source.excerptStart + hit.request.context.length), hit.request.context);
});

test('negative tests: distinct terms, broad NFKC variants, math operators, inflections, and OCR breaks do not falsely match', () => {
  const mathAndSymbolContext = 'On note A.P.I., le symbole Ｑ, x + y = z, a − b, c*d, u/v, cost-benefit, et liq-\nuidité.';
  const course = makeCourse({target:'French', pages:[{ref:'Page 1', text:mathAndSymbolContext}]});
  const s = course.sections[0];

  // Do not equate A.P.I. with API (either direction) or full-width letters with ASCII (no broad NFKC).
  assert.equal(lookupContext(course, s, 0, 'API'), null);
  assert.equal(findLookupMatch('Le symbole Ｑ apparaît ici.', 'Q'), null);
  assert.equal(lookupContext(course, s, 0, 'Ａ.Ｐ.Ｉ.'), null);
  assert.equal(findLookupMatch('Only API here.', 'A.P.I.'), null);

  // Do not strip meaningful math operators or confuse mathematical minus (− U+2212) with hyphen (-).
  assert.equal(lookupContext(course, s, 0, 'x - y'), null);
  assert.equal(lookupContext(course, s, 0, 'a - b'), null);
  assert.equal(lookupContext(course, s, 0, 'cd'), null);
  assert.equal(lookupContext(course, s, 0, 'uv'), null);
  assert.equal(lookupContext(course, s, 0, 'x y = z'), null);

  // Do not strip diacritics, split combining marks/case-expansions, or collapse hyphenated compounds into spaces.
  assert.equal(findLookupMatch('La liquidité immédiate.', 'liquidite'), null);
  assert.equal(findLookupMatch('La liquidité immédiate.', 'liquiditè'), null);
  assert.equal(findLookupMatch('La liquidité immédiate.', 'liquides'), null);
  assert.equal(findLookupMatch('La lettre q́.', 'q'), null);
  assert.equal(findLookupMatch('La lettre İ.', 'i'), null);
  assert.equal(lookupContext(course, s, 0, 'cost benefit'), null);

  // No OCR / PDF hyphenation repair across line breaks, and no matching across paragraph breaks.
  assert.equal(findLookupMatch('La liq-\nuidité reste.', 'liquidité'), null);
  assert.equal(findLookupMatch('First working\n\ncapital.', 'working capital'), null);

  // Pure punctuation fallback never collapses to empty or strips operators.
  assert.equal(lookupContext(course, s, 0, '(+)'), null);
  assert.equal(lookupContext(course, s, 0, ',,,'), null);
});

test('readerSelection handles CRLF DOM normalization without shifting UTF-16 offsets', () => {
  const original = 'First\r\nworking\r\ncapital here.';
  const domText = original.replace(/\r\n/gu, '\n'); // How HTML parses CRLF inside <p>.
  const makeNode = text => ({nodeType:3, textContent:text});
  const textNode = makeNode(domText);
  const layer = {
    contains: node => node === layer || node === textNode,
    ownerDocument: {
      createRange() {
        let start = 0, end = domText.length;
        return {
          selectNodeContents() { start = 0; end = domText.length; },
          setEnd(_node, offset) { end = offset; },
          cloneContents() {
            return {
              querySelectorAll: () => [],
              textContent: domText.slice(start, end),
            };
          },
        };
      },
    },
  };
  const domStart = domText.indexOf('working\ncapital');
  const domEnd = domStart + 'working\ncapital'.length;
  const selection = {
    isCollapsed:false,
    rangeCount:1,
    getRangeAt: () => ({
      startContainer:textNode, startOffset:domStart,
      endContainer:textNode, endOffset:domEnd,
      cloneContents: () => ({querySelectorAll: () => [], textContent: domText.slice(domStart, domEnd)}),
    }),
  };

  const picked = readerSelection(selection, layer, original);
  assert.deepEqual(picked, {term:'working\r\ncapital', offset:original.indexOf('working\r\ncapital')});
  assert.equal(original.slice(picked.offset, picked.offset + picked.term.length), 'working\r\ncapital');

  // readerSelection rejects partial combining-mark or surrogate-pair selections.
  const splitDom = 'First q\u0301 and 😀.';
  const splitNode = makeNode(splitDom);
  const splitLayer = {
    contains: node => node === splitLayer || node === splitNode,
    ownerDocument: {
      createRange() {
        let start = 0, end = splitDom.length;
        return {
          selectNodeContents() { start = 0; end = splitDom.length; },
          setEnd(_node, offset) { end = offset; },
          cloneContents() { return {querySelectorAll: () => [], textContent: splitDom.slice(start, end)}; },
        };
      },
    },
  };
  const splitCombSel = {
    isCollapsed:false, rangeCount:1,
    getRangeAt: () => ({
      startContainer:splitNode, startOffset:6, endContainer:splitNode, endOffset:7,
      cloneContents: () => ({querySelectorAll: () => [], textContent: 'q'}),
    }),
  };
  const splitSurrogateSel = {
    isCollapsed:false, rangeCount:1,
    getRangeAt: () => ({
      startContainer:splitNode, startOffset:13, endContainer:splitNode, endOffset:14,
      cloneContents: () => ({querySelectorAll: () => [], textContent: '\uD83D'}),
    }),
  };
  assert.equal(readerSelection(splitCombSel, splitLayer, splitDom), null);
  assert.equal(readerSelection(splitSurrogateSel, splitLayer, splitDom), null);
});

test('selectedOffset enforces Unicode token boundaries and never falls back on an invalid explicit offset', () => {
  assert.equal(findLookupMatch('q\u0301', 'q', 0), null);
  assert.equal(findLookupMatch('First q then q\u0301', 'q', 13), null);
  assert.equal(findLookupMatch('😀', '\uD83D', 0), null);
  assert.equal(findLookupMatch('😀', '\uDE00', 1), null);
  assert.equal(findLookupMatch('First 😀 then 😀', '😀', 7), null);
  assert.equal(findLookupMatch('First 😀 then 😀', '😀', 14).offset, 14);
  assert.equal(findLookupMatch('First capital, second capital', 'capital', 15), null);
  assert.equal(findLookupMatch('First capital, second capital', 'capital', -1), null);
  assert.equal(findLookupMatch('First capital, second capital', 'capital', 999), null);
  assert.deepEqual(findLookupMatch('La énergie libre reste essentielle.', 'énergie libre', 3), {
    offset: 3,
    term: 'énergie libre',
  });
});

test('Unicode paragraph separators and repeated bare CRs block cross-paragraph matching and match source splitting', () => {
  for (const sep of ['\u2029', '\r\r', '\r \r', '\n\n', '\r\n\r\n']) {
    const text = `working${sep}capital`;
    assert.equal(findLookupMatch(text, 'working capital'), null);
    assert.equal(findLookupMatch(text, `working${sep}capital`), null);
    const paragraphs = rawSections({id:'p', title:'Doc', pages:[{ref:'P1', text}]}).flatMap(s => s.paragraphs.map(p => p.original));
    assert.deepEqual(paragraphs, ['working', 'capital']);
  }
  for (const wrap of ['\n', '\r\n', '\r', '\u2028']) {
    const text = `First working${wrap}capital stays together.`;
    const paragraphs = rawSections({id:'p', title:'Doc', pages:[{ref:'P1', text}]}).flatMap(s => s.paragraphs.map(p => p.original));
    assert.deepEqual(paragraphs, [text]);
    assert.deepEqual(findLookupMatch(text, 'working capital'), {
      offset: text.indexOf('working'),
      term: `working${wrap}capital`,
    });
  }
});

test('Hangul LV+T and NFC canonical equivalence preserve original source offsets in both directions', () => {
  const lvPlusT = '가\u11A8';
  const nfc = '각';
  assert.notEqual(lvPlusT, nfc);
  assert.equal(lvPlusT.normalize('NFC'), nfc);

  const lvtText = `이 ${lvPlusT}도는 중요하다.`;
  const lvtHit = findLookupMatch(lvtText, nfc);
  assert.deepEqual(lvtHit, {offset: 2, term: lvPlusT});
  assert.equal(lvtText.slice(lvtHit.offset, lvtHit.offset + lvtHit.term.length), lvPlusT);

  const nfcText = `이 ${nfc}도는 중요하다.`;
  const nfcHit = findLookupMatch(nfcText, lvPlusT);
  assert.deepEqual(nfcHit, {offset: 2, term: nfc});

  // Never split a Hangul LV+T cluster or merge LVT + trailing Jamo.
  assert.equal(findLookupMatch(lvPlusT, '가', 0), null);
  assert.equal(findLookupMatch(lvPlusT, '\u11A8', 1), null);
  assert.deepEqual(findLookupMatch(`${nfc}\u11A8`, `${nfc}\u11A8`), {offset: 0, term: `${nfc}\u11A8`});
});

test('Greek case folding handles uppercase, medial sigma, and final sigma variants cleanly', () => {
  const upper = 'Ο ΛΌΓΟΣ καὶ ΟΣ ἐστι.';
  assert.deepEqual(findLookupMatch(upper, 'ος'), {offset: upper.indexOf('ΟΣ'), term: 'ΟΣ'});
  assert.deepEqual(findLookupMatch(upper, 'Οσ'), {offset: upper.indexOf('ΟΣ'), term: 'ΟΣ'});
  assert.deepEqual(findLookupMatch(upper, 'λόγος'), {offset: upper.indexOf('ΛΌΓΟΣ'), term: 'ΛΌΓΟΣ'});
  assert.deepEqual(findLookupMatch(upper, 'λόγοσ'), {offset: upper.indexOf('ΛΌΓΟΣ'), term: 'ΛΌΓΟΣ'});

  const lower = 'Ὁ λόγος καὶ ος ἐστι.';
  assert.deepEqual(findLookupMatch(lower, 'ΟΣ'), {offset: lower.indexOf('ος'), term: 'ος'});
  assert.deepEqual(findLookupMatch(lower, 'ΛΌΓΟΣ'), {offset: lower.indexOf('λόγος'), term: 'λόγος'});
  assert.deepEqual(findLookupMatch('ΤΗΣ', 'της'), {offset: 0, term: 'ΤΗΣ'});
  assert.deepEqual(findLookupMatch('Ϊ́', 'ΐ'), {offset: 0, term: 'Ϊ́'});
});

test('conservative punctuation fallback and technical identifier boundaries prevent false matches', () => {
  assert.equal(findLookupMatch('See Fig 1 for details.', 'Fig.'), null);
  assert.equal(findLookupMatch('Use const here.', 'const:'), null);
  assert.equal(findLookupMatch('Evaluate x+y carefully.', '(x+y)'), null);
  assert.equal(findLookupMatch('Evaluate x + y carefully.', '(x + y)'), null);
  assert.equal(findLookupMatch('Use Fig. 1 for details.', 'Fig.').term, 'Fig.');
  assert.equal(findLookupMatch('Use const: value here.', 'const:').term, 'const:');
  assert.equal(findLookupMatch('Evaluate (x+y) carefully.', '(x+y)').term, '(x+y)');

  // Short technical identifiers must not match inside longer punctuation-bearing identifiers.
  assert.equal(findLookupMatch('We use C++ here.', 'C'), null);
  assert.equal(findLookupMatch('We use C here.', 'C++'), null);
  assert.equal(findLookupMatch('We use C# here.', 'C'), null);
  assert.equal(findLookupMatch('We use C here.', 'C#'), null);
  assert.equal(findLookupMatch('We use C++ here.', 'C+'), null);
  assert.equal(findLookupMatch('We use C++17 here.', 'C++'), null);
  assert.equal(findLookupMatch('We use F# here.', 'F'), null);
  assert.equal(findLookupMatch('Use Node.js today.', 'Node'), null);
  assert.equal(findLookupMatch('Use .NET today.', 'NET'), null);
  assert.equal(findLookupMatch('Use API_2 today.', 'API'), null);
  assert.equal(findLookupMatch('Use std::vector today.', 'std'), null);

  // Exact matches and ordinary natural-language occurrences remain intact.
  assert.deepEqual(findLookupMatch('We use C++, C#, and C.', 'C'), {offset: 20, term: 'C'});
  assert.deepEqual(findLookupMatch('We use C++ and C# here.', 'C++'), {offset: 7, term: 'C++'});
  assert.deepEqual(findLookupMatch('We use C++ and C# here.', 'C#'), {offset: 15, term: 'C#'});
  assert.deepEqual(findLookupMatch('Use Node.js today.', 'Node.js'), {offset: 4, term: 'Node.js'});
  assert.deepEqual(findLookupMatch('los anticoagulantes', 'anticoagulante'), {offset: 4, term: 'anticoagulante'});
  assert.deepEqual(findLookupMatch('Use input/output today.', 'input/output'), {offset: 4, term: 'input/output'});
});

test('ambiguous U+00AD soft hyphen and U+200B zero-width space are not speculatively stripped', () => {
  assert.equal(findLookupMatch('La liq\u00ADuidité immédiate.', 'liquidité'), null);
  assert.equal(findLookupMatch('First working\u200Bcapital.', 'working capital'), null);
  assert.deepEqual(findLookupMatch('La liq\u00ADuidité immédiate.', 'liq\u00ADuidité'), {
    offset: 3,
    term: 'liq\u00ADuidité',
  });
});
