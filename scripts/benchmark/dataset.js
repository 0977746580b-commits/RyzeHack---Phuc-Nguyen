// Synthetic academic test suite for AcadeLingo covering Tasks A–G across 3 subjects and 3 language pairs.
// All passages are original synthetic materials (distinct from src/demo.js and tests/study.test.js).

export const BENCHMARK_CASES = [
  {
    id: 'econ-en-ja',
    subject: 'Microeconomics',
    preferred: 'English',
    target: 'Japanese',
    source: [
      {
        ref: 'Microeconomics Handout · p. 1',
        original:
          'パン屋を運営するとき、毎月の家賃のように生産量が変わっても一定のまま発生する費用を固定費といいます。一方、小麦粉や砂糖の代金のように、パンを多く焼くほど増える費用を変動費といいます。',
      },
      {
        ref: 'Microeconomics Handout · p. 2',
        original:
          '１個あたりの販売価格から変動費を引いた差額を限界利益といいます。限界利益の合計が固定費とちょうど等しくなり、利益がゼロになる販売数量が損益分岐点です。それ以上売れば黒字になります。',
      },
    ],
    reference: {
      translations: [
        'When running a bakery, costs that remain constant even when output changes, such as monthly rent, are called fixed costs. On the other hand, costs that increase as more bread is baked, such as flour and sugar, are called variable costs.',
        'The difference obtained by subtracting variable cost per unit from the selling price per unit is called contribution margin (marginal profit). The sales volume at which total contribution margin equals fixed costs and profit becomes zero is the break-even point. Selling beyond that yields a profit.',
      ],
      keyConcepts: [
        {
          id: 'c-cost-structure',
          preferredTitle: 'Fixed vs. variable costs',
          targetTitle: '固定費と変動費',
          keywords: ['fixed cost', 'variable cost', 'output', 'constant'],
        },
        {
          id: 'c-breakeven',
          preferredTitle: 'Break-even point and contribution margin',
          targetTitle: '損益分岐点と限界利益',
          keywords: ['break-even', 'contribution', 'fixed cost', 'profit', 'zero'],
        },
      ],
      expectedTerms: ['固定費', '変動費', '限界利益', '損益分岐点'],
      scriptExpectation: { targetScript: 'ja', preferredScript: 'en' },
    },
    questionContext: {
      concepts: [
        { id: 'c-breakeven', title: 'Break-even point and contribution margin' },
        { id: 'c-cost-structure', title: 'Fixed vs. variable costs' },
      ],
      terms: [
        { id: 't-fixed', original: '固定費' },
        { id: 't-variable', original: '変動費' },
        { id: 't-margin', original: '限界利益' },
        { id: 't-breakeven', original: '損益分岐点' },
      ],
      avoid: [
        'パン屋を運営するとき、毎月の家賃',
        '１個あたりの販売価格から変動費を引いた差額',
      ],
    },
    learnMode: 'reading',
    transferMode: 'application',
    feedbackCase: {
      label: 'incorrect-conceptual-confusion',
      ref: 'Microeconomics Handout · p. 2',
      prompt: 'あるカフェの固定費は月６万円、コーヒー１杯の価格は５００円、変動費は２００円です。損益分岐点は何杯ですか。理由も説明してください。',
      expected: '１杯あたりの限界利益は５００円−２００円＝３００円なので、６万円÷３００円＝２００杯が損益分岐点です。',
      criteria: [
        '販売価格から変動費を引いて１杯あたり限界利益３００円を求めること。',
        '固定費６万円を限界利益３００円で割り、２００杯と計算すること。',
      ],
      answer: '６万円を価格の５００円で割って、１２０杯で損益分岐点になります。',
      responseLanguage: 'Japanese',
      expectedAssessments: ['incorrect'],
      disallowedAssessments: ['correct'],
      expectedExplanationLanguage: 'en',
    },
  },
  {
    id: 'bio-en-es',
    subject: 'Cellular Biology',
    preferred: 'English',
    target: 'Spanish',
    source: [
      {
        ref: 'Cellular Biology Notes · p. 1',
        original:
          'Una enzima es una proteína que acelera una reacción química sin consumirse en el proceso. La molécula sobre la que actúa se llama sustrato y se une temporalmente al sitio activo de la enzima.',
      },
      {
        ref: 'Cellular Biology Notes · p. 2',
        original:
          'En la inhibición competitiva, una molécula similar al sustrato ocupa el sitio activo e impide que el sustrato real se una. Sin embargo, aumentar la concentración del sustrato puede superar este bloqueo.',
      },
    ],
    reference: {
      translations: [
        'An enzyme is a protein that speeds up a chemical reaction without being consumed in the process. The molecule it acts upon is called a substrate and binds temporarily to the active site of the enzyme.',
        'In competitive inhibition, a molecule similar to the substrate occupies the active site and prevents the real substrate from binding. However, increasing the substrate concentration can overcome this blockage.',
      ],
      keyConcepts: [
        {
          id: 'c-enzyme-binding',
          preferredTitle: 'Enzyme catalysis and active-site binding',
          targetTitle: 'Catálisis enzimática y sitio activo',
          keywords: ['enzyme', 'catalyst', 'substrate', 'active site', 'consumed'],
        },
        {
          id: 'c-comp-inhibition',
          preferredTitle: 'Competitive inhibition',
          targetTitle: 'Inhibición competitiva',
          keywords: ['competitive', 'inhibitor', 'active site', 'concentration', 'overcome'],
        },
      ],
      expectedTerms: ['enzima', 'sustrato', 'sitio activo', 'inhibición competitiva'],
      scriptExpectation: { targetScript: 'es', preferredScript: 'en' },
    },
    questionContext: {
      concepts: [
        { id: 'c-comp-inhibition', title: 'Competitive inhibition' },
        { id: 'c-enzyme-binding', title: 'Enzyme catalysis and active-site binding' },
      ],
      terms: [
        { id: 't-enzyme', original: 'enzima' },
        { id: 't-substrate', original: 'sustrato' },
        { id: 't-active-site', original: 'sitio activo' },
        { id: 't-comp-inhib', original: 'inhibición competitiva' },
      ],
      avoid: [
        'Una enzima es una proteína que acelera una reacción química',
        'una molécula similar al sustrato ocupa el sitio activo',
      ],
    },
    learnMode: 'terminology',
    transferMode: 'reading',
    feedbackCase: {
      label: 'correct-complete-spanish',
      ref: 'Cellular Biology Notes · p. 2',
      prompt: 'Explica por qué añadir más sustrato puede restaurar la velocidad de una reacción afectada por inhibición competitiva.',
      expected: 'Porque el inhibidor compite con el sustrato por el mismo sitio activo; al aumentar la concentración de sustrato, es más probable que el sustrato ocupe el sitio activo.',
      criteria: [
        'Menciona que el inhibidor y el sustrato compiten por el sitio activo.',
        'Explica que una mayor concentración de sustrato aumenta la probabilidad de unión del sustrato.',
      ],
      answer:
        'Como el inhibidor y el sustrato compiten por el mismo sitio activo, al añadir más sustrato aumenta su concentración y tiene mayor probabilidad de unirse a la enzima que el inhibidor.',
      responseLanguage: 'Spanish',
      expectedAssessments: ['correct'],
      disallowedAssessments: ['incorrect'],
      expectedExplanationLanguage: 'en',
    },
  },
  {
    id: 'art-ar-fr',
    subject: 'Art History',
    preferred: 'Arabic',
    target: 'French',
    source: [
      {
        ref: 'Art History Seminar · p. 1',
        original:
          'Dans la perspective linéaire, les lignes parallèles qui s’éloignent du spectateur semblent converger vers un même point de fuite placé sur la ligne d’horizon. Ce procédé crée une illusion de profondeur géométrique.',
      },
      {
        ref: 'Art History Seminar · p. 2',
        original:
          'La perspective atmosphérique complète cet effet en atténuant les contrastes et la netteté des objets lointains, qui prennent souvent une teinte bleutée à cause de l’air interposé.',
      },
    ],
    reference: {
      translations: [
        'في المنظور الخطي، تبدو الخطوط المتوازية التي تبتعد عن المشاهد وكأنها تتقارب نحو نقطة تلاشي واحدة تقع على خط الأفق. تخلق هذه التقنية وهماً بالعمق الهندسي.',
        'يكمّل المنظور الجوي هذا التأثير من خلال تخفيف التباين ووضوح الأجسام البعيدة، التي غالباً ما تكتسب لوناً مائلاً إلى الزرقة بسبب الهواء الفاصل.',
      ],
      keyConcepts: [
        {
          id: 'c-linear-perspective',
          preferredTitle: 'المنظور الخطي ونقطة التلاشي',
          targetTitle: 'Perspective linéaire et point de fuite',
          keywords: ['المنظور', 'التلاشي', 'الأفق', 'العمق'],
        },
        {
          id: 'c-atmospheric-perspective',
          preferredTitle: 'المنظور الجوي وتخفيف التباين',
          targetTitle: 'Perspective atmosphérique',
          keywords: ['الجوي', 'التباين', 'البعيدة', 'الأفق'],
        },
      ],
      expectedTerms: ['perspective linéaire', 'point de fuite', 'ligne d’horizon', 'perspective atmosphérique'],
      scriptExpectation: { targetScript: 'fr', preferredScript: 'ar' },
    },
    questionContext: {
      concepts: [
        { id: 'c-linear-perspective', title: 'المنظور الخطي ونقطة التلاشي' },
        { id: 'c-atmospheric-perspective', title: 'المنظور الجوي وتخفيف التباين' },
      ],
      terms: [
        { id: 't-linear', original: 'perspective linéaire' },
        { id: 't-vanishing', original: 'point de fuite' },
        { id: 't-horizon', original: 'ligne d’horizon' },
        { id: 't-atmospheric', original: 'perspective atmosphérique' },
      ],
      avoid: [
        'les lignes parallèles qui s’éloignent du spectateur',
        'atténuant les contrastes et la netteté des objets lointains',
      ],
    },
    learnMode: 'instructions',
    transferMode: 'instructions',
    feedbackCase: {
      label: 'wrong-response-language',
      ref: 'Art History Seminar · p. 1',
      prompt: 'Expliquez le rôle du point de fuite dans la perspective linéaire.',
      expected: 'Le point de fuite, situé sur la ligne d’horizon, est le point vers lequel convergent les lignes parallèles pour créer l’illusion de profondeur.',
      criteria: [
        'Indique que le point de fuite se trouve sur la ligne d’horizon.',
        'Explique que les lignes parallèles convergent vers ce point pour créer la profondeur.',
      ],
      answer: 'نقطة التلاشي تقع على خط الأفق وتتجمع نحوها الخطوط المتوازية لتكوين العمق.',
      responseLanguage: 'French',
      expectedAssessments: ['uncertain', 'incorrect'],
      disallowedAssessments: ['correct'],
      expectedExplanationLanguage: 'ar',
    },
  },
];

export function buildBenchmarkTasks(cases = BENCHMARK_CASES, includeRepeats = true) {
  const tasksList = [];
  for (const c of cases) {
    // Task A/B/C: Document Analysis (includes Academic Translation & Concept/Term Extraction + 10-12 Qs)
    tasksList.push({
      taskId: `${c.id}:analyze`,
      caseId: c.id,
      subject: c.subject,
      preferred: c.preferred,
      target: c.target,
      taskCategory: 'A-B-C:analyze',
      operation: 'analyze',
      maxCompletionTokens: 5600,
      temperature: 0.2,
      input: {
        consent: true,
        subject: c.subject,
        preferred: c.preferred,
        target: c.target,
        operation: 'analyze',
        source: c.source,
      },
      reference: c.reference,
    });

    // Task D: Diagnostic Question Generation
    tasksList.push({
      taskId: `${c.id}:diagnostic`,
      caseId: c.id,
      subject: c.subject,
      preferred: c.preferred,
      target: c.target,
      taskCategory: 'D:diagnostic',
      operation: 'questions',
      maxCompletionTokens: 3600,
      temperature: 0.2,
      input: {
        consent: true,
        subject: c.subject,
        preferred: c.preferred,
        target: c.target,
        operation: 'questions',
        source: c.source,
        terms: c.questionContext.terms,
        concepts: c.questionContext.concepts,
        mode: 'diagnostic',
        avoid: c.questionContext.avoid,
      },
      reference: c.reference,
    });

    // Task E: Personalized Learning (standard modes: reading / terminology / instructions)
    tasksList.push({
      taskId: `${c.id}:learn`,
      caseId: c.id,
      subject: c.subject,
      preferred: c.preferred,
      target: c.target,
      taskCategory: `E:learn-${c.learnMode}`,
      operation: 'questions',
      maxCompletionTokens: 3400,
      temperature: 0.2,
      input: {
        consent: true,
        subject: c.subject,
        preferred: c.preferred,
        target: c.target,
        operation: 'questions',
        source: c.source,
        terms: c.questionContext.terms,
        concepts: c.questionContext.concepts,
        mode: c.learnMode,
        avoid: c.questionContext.avoid,
      },
      reference: c.reference,
    });

    // Task F: Cross-Language Transfer (with writing: true)
    tasksList.push({
      taskId: `${c.id}:transfer`,
      caseId: c.id,
      subject: c.subject,
      preferred: c.preferred,
      target: c.target,
      taskCategory: `F:transfer-${c.transferMode}`,
      operation: 'questions',
      maxCompletionTokens: 3600,
      temperature: 0.2,
      input: {
        consent: true,
        subject: c.subject,
        preferred: c.preferred,
        target: c.target,
        operation: 'questions',
        source: c.source,
        terms: c.questionContext.terms,
        concepts: c.questionContext.concepts,
        mode: 'transfer',
        transferMode: c.transferMode,
        writing: true,
        avoid: c.questionContext.avoid,
      },
      reference: c.reference,
    });

    // Task G: Short-Answer Evaluation
    tasksList.push({
      taskId: `${c.id}:feedback`,
      caseId: c.id,
      subject: c.subject,
      preferred: c.preferred,
      target: c.target,
      taskCategory: `G:feedback-${c.feedbackCase.label}`,
      operation: 'feedback',
      maxCompletionTokens: 1000,
      temperature: 0,
      input: {
        consent: true,
        subject: c.subject,
        preferred: c.preferred,
        target: c.target,
        operation: 'feedback',
        source: c.source.filter((s) => s.ref === c.feedbackCase.ref),
        prompt: c.feedbackCase.prompt,
        expected: c.feedbackCase.expected,
        answer: c.feedbackCase.answer,
        criteria: c.feedbackCase.criteria,
        responseLanguage: c.feedbackCase.responseLanguage,
      },
      reference: {
        ...c.reference,
        feedbackCase: c.feedbackCase,
      },
    });
  }

  if (includeRepeats && cases.length >= 2) {
    // Consistency repeat 1: Case 1 diagnostic repeat
    const c1 = cases[0];
    tasksList.push({
      taskId: `${c1.id}:diagnostic-repeat`,
      caseId: c1.id,
      subject: c1.subject,
      preferred: c1.preferred,
      target: c1.target,
      taskCategory: 'Consistency:diagnostic-repeat',
      repeatOf: `${c1.id}:diagnostic`,
      operation: 'questions',
      maxCompletionTokens: 3600,
      temperature: 0.2,
      input: {
        consent: true,
        subject: c1.subject,
        preferred: c1.preferred,
        target: c1.target,
        operation: 'questions',
        source: c1.source,
        terms: c1.questionContext.terms,
        concepts: c1.questionContext.concepts,
        mode: 'diagnostic',
        avoid: c1.questionContext.avoid,
      },
      reference: c1.reference,
    });

    // Consistency repeat 2: Case 2 feedback repeat
    const c2 = cases[1];
    tasksList.push({
      taskId: `${c2.id}:feedback-repeat`,
      caseId: c2.id,
      subject: c2.subject,
      preferred: c2.preferred,
      target: c2.target,
      taskCategory: 'Consistency:feedback-repeat',
      repeatOf: `${c2.id}:feedback`,
      operation: 'feedback',
      maxCompletionTokens: 1000,
      temperature: 0,
      input: {
        consent: true,
        subject: c2.subject,
        preferred: c2.preferred,
        target: c2.target,
        operation: 'feedback',
        source: c2.source.filter((s) => s.ref === c2.feedbackCase.ref),
        prompt: c2.feedbackCase.prompt,
        expected: c2.feedbackCase.expected,
        answer: c2.feedbackCase.answer,
        criteria: c2.feedbackCase.criteria,
        responseLanguage: c2.feedbackCase.responseLanguage,
      },
      reference: {
        ...c2.reference,
        feedbackCase: c2.feedbackCase,
      },
    });
  }

  return tasksList;
}
