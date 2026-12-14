import {upgradeDemo} from './demo-transition.js';

function sourceMaterial(id, title, sections) {
  return {
    id,
    title,
    pages: sections.map(({ref, paragraphs}) => ({
      ref,
      text: paragraphs.map(({original}) => original).join('\n\n'),
    })),
  };
}

function question({id, mode, conceptId, termIds, assessedTermIds = termIds, ref, difficulty = 'Introductory', prompt, excerpt, choices, correctIndex, explanation}) {
  return {
    id, mode, conceptId, termIds, assessedTermIds, ref, difficulty,
    prompt: prompt[0], translatedPrompt: prompt[1],
    passage: excerpt?.original ?? '', translatedPassage: excerpt?.translation ?? '',
    options: choices.map(([original]) => original),
    translatedOptions: choices.map(([, translation]) => translation),
    correctIndex, explanation,
  };
}

function economicsCourse() {
  const basics = 'Economics notes · p. 1';
  const decisions = 'Economics notes · p. 2';
  const choice = 'econ-concept-choice';
  const nextStep = 'econ-concept-next-step';
  const opportunity = 'econ-term-opportunity';
  const alternative = 'econ-term-alternative';
  const marginal = 'econ-term-marginal';
  const sunk = 'econ-term-sunk';

  const sections = [
    {
      id: 'econ-section-choice', title: 'What a choice costs', ref: basics,
      paragraphs: [
        {
          original: '時間やお金には限りがあります。したいことすべてに使えるほど、資源がないことを希少性といいます。放課後の１時間を一つの活動に使うと、その同じ１時間を別の活動には使えません。',
          translation: 'Time and money are limited. Scarcity means not having enough resources to do everything you want. If you spend an hour after class on one activity, you cannot use that same hour for another.',
        },
        {
          original: '何かを得るために別の何かをあきらめる関係を、トレードオフといいます。選ばなかった案の中でいちばん価値のあるものが、次善の選択肢です。それを選んでいれば得られたはずの価値が、機会費用です。',
          translation: 'A trade-off is what happens when you give up one thing to get another. The most valuable option you did not choose is the next-best alternative. The value you would have gained from it is the opportunity cost.',
        },
        {
          original: '放課後に、友だちと練習する、本を読む、買い物をする、のどれか一つができます。練習を選び、練習がなければ本を読んだとします。この場合、機会費用は読書から得られたはずの楽しさです。読書と買い物の価値を足すわけではありません。',
          translation: 'After class, you can do just one thing: practice with a friend, read a book, or shop. You choose practice, and without that option you would have read. Your opportunity cost is the enjoyment you would have gotten from reading. You do not add together the value of reading and shopping.',
        },
      ],
    },
    {
      id: 'econ-section-next-step', title: 'What matters for the next decision?', ref: decisions,
      paragraphs: [
        {
          original: '美術館の入場券はもう買ってあり、払い戻しはできません。出発直前、友だちから公園で会おうと誘われました。今からできることは、美術館に行くか、公園で友だちに会うかのどちらかです。',
          translation: 'You have already bought a museum ticket, and it cannot be refunded. Just before you leave, a friend invites you to meet in the park. Your two options now are to go to the museum or meet your friend in the park.',
        },
        {
          original: 'どちらを選んでも取り戻せない支出を埋没費用といいます。入場券の代金はその一例です。今からの選択では、それぞれの案でこれから何が得られるかを比べます。',
          translation: 'A past expense that cannot be recovered whichever option you choose is a sunk cost. The ticket price is one example. For the decision you face now, compare what each option would give you from this point forward.',
        },
        {
          original: '勉強をあと３０分続けると決めるとき、その３０分で新たに得られるものを限界便益といいます。例えば、苦手な問題を一つ解けるようになることです。その一方で、同じ３０分で取れたはずの休憩にも価値があります。',
          translation: 'If you are deciding whether to study for another 30 minutes, the marginal benefit is what you gain from those extra 30 minutes, such as learning to solve one problem you find difficult. The break you could have taken in that same time has value, too.',
        },
      ],
    },
  ];

  return {
    id: 'demo-economics', name: 'Economics of Everyday Choices', subject: 'Economics',
    preferred: 'English', target: 'Japanese',
    description: 'Read a short Japanese economics handout about what everyday choices really cost.',
    objective: 'Identify the next-best alternative and distinguish its value from a sunk cost or an extra benefit.',
    confidence: '', sample: true,
    materials: [sourceMaterial('econ-material-notes', 'Economics Notes: Everyday Choices', sections)],
    sections,
    concepts: [
      {id: choice, title: 'Opportunity cost', definition: 'The value of the best alternative you give up when you make a choice.'},
      {id: nextStep, title: 'Costs and benefits of the next step', definition: 'Compare the extra benefits and costs that change with your decision. Ignore costs you cannot recover either way.'},
    ],
    terms: [
      {id: opportunity, original: '機会費用', translation: 'Opportunity cost', definition: 'The value of the best alternative you did not choose.', example: '散歩を選び、次にしたかったことが読書なら、読書の楽しさが機会費用です。', ref: basics},
      {id: 'econ-term-scarcity', original: '希少性', translation: 'Scarcity', definition: 'Resources are limited relative to what people want to do with them.', example: '空き教室が一つしかなく、二つのクラブが同じ時間に使いたがっています。', ref: basics},
      {id: 'econ-term-tradeoff', original: 'トレードオフ', translation: 'Trade-off', definition: 'Getting more of one thing means giving up some or all of another.', example: '帰りに寄り道をすると、家で休む時間が短くなります。', ref: basics},
      {id: alternative, original: '次善の選択肢', translation: 'Next-best alternative', definition: 'The option you would take if your chosen option were unavailable.', example: '自転車が使えないときにバスに乗るなら、バスが次善の選択肢です。', ref: basics},
      {id: sunk, original: '埋没費用', translation: 'Sunk cost', definition: 'A past cost that cannot be recovered regardless of what you choose now.', example: '予定を変えても、払い戻しのない入場券の代金は戻りません。', ref: decisions},
      {id: marginal, original: '限界便益', translation: 'Marginal benefit', definition: 'The additional benefit from doing one more unit of an activity.', example: 'あと１０分練習すると、新しい曲の出だしを弾けるようになります。', ref: decisions},
    ],
    questions: [
      question({
        id: 'econ-q-diag-library', mode: 'diagnostic', conceptId: choice, termIds: [opportunity, alternative], assessedTermIds: [opportunity], ref: basics,
        prompt: ['空き時間に図書館へ行きます。図書館に行けなければ昼寝をし、昼寝もできなければ散歩をします。図書館へ行く機会費用は何ですか。', 'You spend a free period at the library. If you could not go, you would nap; if you could not nap either, you would walk. What is the opportunity cost of going to the library?'],
        choices: [['図書館で学べること', 'What you could learn at the library'], ['昼寝で得られたはずの休息', 'The rest you could have gotten from napping'], ['散歩で得られたはずの気分転換', 'The change of pace you could have gotten from walking'], ['昼寝の休息と散歩の気分転換の両方', 'Both the rest from napping and the change of pace from walking']],
        correctIndex: 1, explanation: 'Without the library, you would have napped. The rest from that one alternative is what you give up.',
      }),
      question({
        id: 'econ-q-diag-gift', mode: 'diagnostic', conceptId: choice, termIds: [opportunity, alternative], assessedTermIds: [opportunity], ref: basics,
        prompt: ['ギフト券でノートを買います。ノートがなければペンを買い、ペンもなければ定規を買います。ノートを買う機会費用は何ですか。', 'You use a gift card to buy a notebook. If it were unavailable, you would buy a pen; if neither were available, you would buy a ruler. What is the opportunity cost of buying the notebook?'],
        choices: [['ノートを使う便利さ', 'The convenience of using the notebook'], ['ペンと定規の両方を使う便利さ', 'The convenience of using both a pen and a ruler'], ['定規を使えたはずの便利さ', 'The convenience you could have gotten from using the ruler'], ['ペンを使えたはずの便利さ', 'The convenience you could have gotten from using the pen']],
        correctIndex: 3, explanation: 'The pen is what you would buy instead. Its value, not the value of both unchosen items, is the opportunity cost.',
      }),
      question({
        id: 'econ-q-diag-lunch', mode: 'diagnostic', conceptId: choice, termIds: [opportunity, alternative], assessedTermIds: [opportunity], ref: basics,
        prompt: ['昼休みに友だちと食事をします。その約束がなければ音楽を聴き、音楽が聴けなければ動画を見ます。友だちと食事をする機会費用は何ですか。', 'You spend lunch break eating with a friend. Without that plan, you would listen to music; if you could not do that, you would watch a video. What is the opportunity cost of eating with your friend?'],
        choices: [['音楽を聴いて得られたはずの楽しさ', 'The enjoyment you could have gotten from listening to music'], ['動画を見て得られたはずの楽しさ', 'The enjoyment you could have gotten from watching a video'], ['音楽と動画の両方から得られたはずの楽しさ', 'The enjoyment you could have gotten from both music and a video'], ['友だちと食事をする楽しさ', 'The enjoyment of eating with your friend']],
        correctIndex: 0, explanation: 'Listening to music is your next choice. Eating with your friend means giving up its enjoyment, not the enjoyment of both alternatives.',
      }),
      question({
        id: 'econ-q-diag-room', mode: 'diagnostic', conceptId: choice, termIds: [opportunity, alternative], assessedTermIds: [opportunity], ref: basics,
        prompt: ['空き教室を演劇部の練習に使います。その練習がなければ合唱部の練習に使い、合唱部も使わなければ会議に使います。演劇部の練習に使う機会費用は何ですか。', 'A free classroom is used for drama rehearsal. Without that rehearsal, it would be used for choir practice; if the choir did not use it either, it would host a meeting. What is the opportunity cost of using the room for drama rehearsal?'],
        choices: [['会議ができたことの価値', 'The value of being able to hold the meeting'], ['演劇部が練習できることの価値', 'The value of being able to hold drama rehearsal'], ['合唱部が練習できたことの価値', 'The value of being able to hold choir practice'], ['合唱部の練習と会議の両方の価値', 'The value of both choir practice and the meeting']],
        correctIndex: 2, explanation: 'Choir practice is the use the room would have had without drama rehearsal. Its value is what the decision sacrifices.',
      }),
      question({
        id: 'econ-q-term', mode: 'terminology', conceptId: choice, termIds: [opportunity], assessedTermIds: [opportunity], ref: basics,
        prompt: ['選ばなかった案のうち、いちばん価値のある案から得られたはずの価値を何といいますか。', 'What do we call the value you could have gained from the most valuable option you did not choose?'],
        choices: [['希少性', 'Scarcity'], ['機会費用', 'Opportunity cost'], ['次善の選択肢', 'Next-best alternative'], ['トレードオフ', 'Trade-off']],
        correctIndex: 1, explanation: 'Opportunity cost is the value you give up. The next-best alternative is the option itself, not its value.',
      }),
      question({
        id: 'econ-q-reading', mode: 'reading', conceptId: choice, termIds: [opportunity, sunk], assessedTermIds: [opportunity], ref: decisions,
        prompt: ['本文の状況で美術館に行くことにします。その選択の機会費用は何ですか。', 'In the situation described, you decide to visit the museum. What is the opportunity cost of that choice?'],
        excerpt: sections[1].paragraphs[0],
        choices: [['入場券を買うために払ったお金', 'The money you paid for the ticket'], ['美術館で作品を見られることの価値', 'The value of seeing the exhibits'], ['友だちと会えたはずの時間の価値', 'The value of the time you could have spent with your friend']],
        correctIndex: 2, explanation: 'By visiting the museum, you give up time with your friend. You cannot get the ticket money back under either choice, so it is not the opportunity cost of this decision.',
      }),
      question({
        id: 'econ-q-instructions', mode: 'instructions', conceptId: choice, termIds: [opportunity, alternative], assessedTermIds: [opportunity], ref: basics,
        prompt: ['「機会費用を示し、理由を一つ述べなさい。」空き時間に散歩をします。散歩に行かなければ、本を読みます。どの答えが指示の両方に従っていますか。', '“Identify the opportunity cost and give one reason.” You take a walk in your free time. If you did not walk, you would read. Which response follows both parts of the instruction?'],
        choices: [['機会費用は読書の楽しさです。散歩に行かなければ読書をしたはずだからです。', 'The opportunity cost is the enjoyment of reading, because I would have read if I had not gone for a walk.'], ['機会費用は読書の楽しさです。', 'The opportunity cost is the enjoyment of reading.'], ['散歩に行かなければ本を読みます。', 'If I did not walk, I would read.']],
        correctIndex: 0, explanation: 'The instruction asks for both the cost and a reason. The complete response gives the value of reading and explains why reading was the alternative forgone.',
      }),
      question({
        id: 'econ-q-independent', mode: 'independent', conceptId: choice, termIds: [opportunity], assessedTermIds: [opportunity], ref: basics, difficulty: 'Intermediate',
        prompt: ['土曜の午後、店を手伝うと１２００円、配達をすると８００円もらえます。両方はできないので、配達を選びました。お金の面だけで考えると、配達を選ぶ機会費用はいくらですか。', 'On Saturday afternoon, you could earn ¥1,200 helping at a shop or ¥800 making a delivery. You cannot do both, so you choose the delivery. Counting only money, what is the opportunity cost of choosing the delivery?'],
        choices: [['４００円', '¥400'], ['１２００円', '¥1,200'], ['８００円', '¥800'], ['２０００円', '¥2,000']],
        correctIndex: 1, explanation: 'You give up the ¥1,200 you could have earned at the shop. The ¥400 difference compares the two payouts; it is not the full value of the option you gave up.',
      }),
      question({
        id: 'econ-q-review', mode: 'review', conceptId: nextStep, termIds: [opportunity, sunk], assessedTermIds: [opportunity, sunk], ref: decisions,
        prompt: ['払い戻しができない講座の受講料を支払いました。講座に出るか、友だちと勉強するかを今から選びます。講座に出る機会費用と、すでに払った受講料の組み合わせとして正しいものはどれですか。', 'You have paid a nonrefundable workshop fee. You now must choose between attending the workshop and studying with a friend. Which pairing correctly describes the opportunity cost of attending and the fee you already paid?'],
        choices: [['機会費用：受講料／埋没費用：友だちと勉強する価値', 'Opportunity cost: the fee / Sunk cost: the value of studying with your friend'], ['機会費用：講座で学べることの価値／埋没費用：受講料', 'Opportunity cost: the value of what you can learn at the workshop / Sunk cost: the fee'], ['機会費用：友だちと勉強できたはずの価値／埋没費用：受講料', 'Opportunity cost: the value you could have gained by studying with your friend / Sunk cost: the fee']],
        correctIndex: 2, explanation: 'Attending means forgoing the benefits of studying with your friend. The fee is a sunk cost because you cannot recover it under either option.',
      }),
      question({
        id: 'econ-q-review-extra', mode: 'review', conceptId: nextStep, termIds: [marginal, opportunity], assessedTermIds: [marginal], ref: decisions, difficulty: 'Intermediate',
        prompt: ['すでに３０分勉強しました。あと１５分続ければ新しい問題を一つ解けるようになり、やめれば１５分休めます。勉強を続けることの限界便益はどれですか。', 'You have already studied for 30 minutes. With another 15 minutes you can learn to solve one new problem; if you stop, you can rest for 15 minutes. What is the marginal benefit of continuing to study?'],
        choices: [['新しい問題を一つ解けるようになること', 'Learning to solve one new problem'], ['１５分休めること', 'Getting 15 minutes of rest'], ['最初の３０分間で学んだことすべて', 'Everything you learned in the first 30 minutes']],
        correctIndex: 0, explanation: 'The marginal benefit is the extra learning from the next 15 minutes. The rest you would give up is an opportunity cost, and earlier learning has already happened.',
      }),
    ],
  };
}

function psychologyCourse() {
  const strategies = 'Psychology notes · p. 1';
  const evidence = 'Psychology notes · p. 2';
  const retrievalConcept = 'psych-concept-retrieval';
  const retention = 'psych-concept-retention';
  const retrieval = 'psych-term-retrieval';
  const recall = 'psych-term-recall';
  const feedback = 'psych-term-feedback';
  const delay = 'psych-term-delay';
  const spacing = 'psych-term-spacing';

  const sections = [
    {
      id: 'psych-section-strategies', title: 'Remembering without looking', ref: strategies,
      paragraphs: [
        {
          original: 'La relecture rend souvent un texte plus familier. Mais reconnaître une idée en la voyant ne veut pas dire qu’on saura l’expliquer sans le texte. Le rappel consiste à retrouver une information en mémoire sans avoir la réponse sous les yeux.',
          translation: 'Rereading often makes a text feel more familiar. But recognizing an idea when you see it does not mean you can explain it without the text. Recall means bringing information to mind without having the answer in front of you.',
        },
        {
          original: 'La pratique de récupération consiste à s’exercer au rappel. Après avoir lu un cours sur le sommeil, fermez vos notes et essayez de citer deux idées. Rouvrez ensuite vos notes pour vérifier et corriger votre réponse : cette vérification vous donne un retour correctif.',
          translation: 'Retrieval practice means exercising recall. After reading a lesson on sleep, close your notes and try to name two ideas. Then reopen your notes to check and correct your response: this check gives you corrective feedback.',
        },
        {
          original: 'Il n’est pas nécessaire de réussir chaque tentative. Si votre réponse est incomplète, vérifiez ce qui manque, puis essayez de nouveau sans regarder. L’effort de rappel et la correction n’ont pas le même rôle : l’un vous fait retrouver l’information, l’autre vous aide à repérer vos erreurs.',
          translation: 'You do not need to succeed on every attempt. If your answer is incomplete, check what is missing, then try again without looking. Attempting recall and correcting your answer play different roles: one gets you to retrieve information, and the other helps you spot errors.',
        },
      ],
    },
    {
      id: 'psych-section-evidence', title: 'Checking what lasts', ref: evidence,
      paragraphs: [
        {
          original: 'Deux groupes étudient le même texte pendant dix minutes. Le premier groupe relit le texte. Le second essaie de retrouver les idées de mémoire, puis vérifie ses réponses dans le texte. Une semaine plus tard, les deux groupes répondent aux mêmes questions sans leurs notes.',
          translation: 'Two groups study the same text for ten minutes. The first group rereads it. The second tries to recall the ideas and then checks its answers against the text. A week later, both groups answer the same questions without their notes.',
        },
        {
          original: 'Un test différé évalue ce qui reste en mémoire après un délai. Il ne faut pas le confondre avec l’impression de bien connaître le texte juste après l’avoir lu. Pour comparer deux méthodes, on peut garder le même temps d’étude et le même délai avant le test.',
          translation: 'A delayed test assesses what remains in memory after a gap. Do not confuse it with the feeling of knowing a text well right after reading it. To compare two methods, you can keep study time and the delay before the test the same.',
        },
        {
          original: 'L’espacement consiste à répartir les séances d’étude dans le temps plutôt qu’à tout faire en une fois. On peut espacer des séances de relecture ou des séances de pratique de récupération : l’espacement indique quand on étudie, et la récupération indique ce que l’on fait.',
          translation: 'Spacing means spreading study sessions over time instead of doing everything at once. You can space out rereading sessions or retrieval practice sessions: spacing describes when you study, and retrieval describes what you do.',
        },
      ],
    },
  ];

  return {
    id: 'demo-psychology', name: 'Psychology of Learning and Memory', subject: 'Psychology',
    preferred: 'English', target: 'French',
    description: 'Read a short French psychology handout about why feeling familiar with a lesson is not the same as remembering it.',
    objective: 'Recognize retrieval practice, explain the role of feedback, and choose a fair way to measure later recall.',
    confidence: '', sample: true,
    materials: [sourceMaterial('psych-material-notes', 'Psychology Notes: Making Learning Last', sections)],
    sections,
    concepts: [
      {id: retrievalConcept, title: 'Retrieval practice', definition: 'Trying to bring learned information to mind before looking at the answer.'},
      {id: retention, title: 'Measuring retention', definition: 'Assessing what learners can remember after a delay, rather than how familiar the material feels just after study.'},
    ],
    terms: [
      {id: retrieval, original: 'pratique de récupération', translation: 'Retrieval practice', definition: 'Studying by trying to retrieve an answer from memory before checking it.', example: 'Je cache la définition, je la formule de mémoire, puis je la vérifie.', ref: strategies},
      {id: recall, original: 'rappel', translation: 'Recall', definition: 'Bringing learned information to mind without seeing the answer.', example: 'Sans regarder le cours, je cite deux idées de la séance précédente.', ref: strategies},
      {id: 'psych-term-rereading', original: 'relecture', translation: 'Rereading', definition: 'Reading the same material again.', example: 'Je relis le passage avant de fermer le livre.', ref: strategies},
      {id: feedback, original: 'retour correctif', translation: 'Corrective feedback', definition: 'Information that shows what was incorrect or missing in a response.', example: 'Le corrigé me montre que j’ai oublié une étape.', ref: strategies},
      {id: delay, original: 'test différé', translation: 'Delayed test', definition: 'A test given after time has passed since study.', example: 'Le test a lieu le vendredi, trois jours après la séance du mardi.', ref: evidence},
      {id: spacing, original: 'espacement', translation: 'Spacing', definition: 'Distributing study over separate sessions instead of doing it all at once.', example: 'Je révise dix minutes le lundi et dix minutes le jeudi.', ref: evidence},
    ],
    questions: [
      question({
        id: 'psych-q-diag-sleep', mode: 'diagnostic', conceptId: retrievalConcept, termIds: [retrieval, recall], assessedTermIds: [retrieval], ref: strategies,
        prompt: ['Lina vient de lire un texte sur le sommeil. Quelle activité relève de la pratique de récupération ?', 'Lina has just read a text about sleep. Which activity is an example of retrieval practice?'],
        choices: [['Relire le passage à voix haute.', 'Reread the passage aloud.'], ['Surligner les phrases importantes.', 'Highlight the important sentences.'], ['Fermer le texte et en expliquer deux idées de mémoire.', 'Close the text and explain two ideas from memory.'], ['Recopier les idées en gardant le texte ouvert.', 'Copy the ideas while keeping the text open.']],
        correctIndex: 2, explanation: 'Lina retrieves the ideas only when she tries to produce them without looking. Reading, highlighting, and copying leave the answers visible.',
      }),
      question({
        id: 'psych-q-diag-attention', mode: 'diagnostic', conceptId: retrievalConcept, termIds: [retrieval, recall], assessedTermIds: [retrieval], ref: strategies,
        prompt: ['Noé vient de lire une fiche sur l’attention. Quelle activité relève de la pratique de récupération ?', 'Noé has just read a handout on attention. Which activity is an example of retrieval practice?'],
        choices: [['Retourner la fiche et donner un exemple de mémoire.', 'Turn the handout over and give an example from memory.'], ['Souligner l’exemple donné sur la fiche.', 'Underline the example given on the handout.'], ['Recopier l’exemple tel qu’il est écrit.', 'Copy the example as written.'], ['Relire deux fois l’exemple.', 'Reread the example twice.']],
        correctIndex: 0, explanation: 'Noé has to bring an example to mind after turning the handout over. The other activities let him work directly from an example he can see.',
      }),
      question({
        id: 'psych-q-diag-perception', mode: 'diagnostic', conceptId: retrievalConcept, termIds: [retrieval, recall], assessedTermIds: [retrieval], ref: strategies,
        prompt: ['Camille vient d’étudier un cours sur la perception. Quelle activité relève de la pratique de récupération ?', 'Camille has just studied a lesson on perception. Which activity is an example of retrieval practice?'],
        choices: [['Relire les titres et les définitions.', 'Reread the headings and definitions.'], ['Recopier une définition dans un cahier.', 'Copy a definition into a notebook.'], ['Écouter à nouveau la définition enregistrée.', 'Listen to the recorded definition again.'], ['Cacher les notes et reformuler une définition de mémoire.', 'Hide the notes and restate a definition from memory.']],
        correctIndex: 3, explanation: 'Restating the definition without seeing it requires recall. Copying, rereading, and listening again give Camille the definition instead.',
      }),
      question({
        id: 'psych-q-diag-emotion', mode: 'diagnostic', conceptId: retrievalConcept, termIds: [retrieval, recall], assessedTermIds: [retrieval], ref: strategies,
        prompt: ['Malik vient de travailler sur les émotions. Quelle activité relève de la pratique de récupération ?', 'Malik has just studied emotions. Which activity is an example of retrieval practice?'],
        choices: [['Relire les exemples dans ses notes.', 'Reread the examples in his notes.'], ['Fermer ses notes et retrouver deux exemples de mémoire.', 'Close his notes and recall two examples from memory.'], ['Classer les exemples en les laissant sous ses yeux.', 'Sort the examples while leaving them in view.'], ['Recopier deux exemples dans la marge.', 'Copy two examples into the margin.']],
        correctIndex: 1, explanation: 'Malik practices retrieval when he brings the examples to mind without seeing them. Sorting the visible examples may be useful, but it does not require recalling them.',
      }),
      question({
        id: 'psych-q-term', mode: 'terminology', conceptId: retrievalConcept, termIds: [retrieval], assessedTermIds: [retrieval], ref: strategies,
        prompt: ['Quel terme désigne une méthode d’étude où l’on essaie de produire une réponse de mémoire avant de la vérifier ?', 'Which term describes a study method in which you try to produce an answer from memory before checking it?'],
        choices: [['Retour correctif', 'Corrective feedback'], ['Relecture', 'Rereading'], ['Pratique de récupération', 'Retrieval practice'], ['Espacement', 'Spacing']],
        correctIndex: 2, explanation: 'Retrieval practice is the attempt to bring an answer to mind. Corrective feedback is the information you get when you check that attempt.',
      }),
      question({
        id: 'psych-q-reading', mode: 'reading', conceptId: retention, termIds: [delay, retrieval], assessedTermIds: [delay], ref: evidence,
        prompt: ['Selon le passage, quelle comparaison permet d’évaluer ce que les groupes ont retenu après une semaine ?', 'According to the passage, which comparison assesses what the groups retained after a week?'],
        excerpt: sections[1].paragraphs[0],
        choices: [['Comparer leurs réponses aux mêmes questions une semaine plus tard.', 'Compare their answers to the same questions one week later.'], ['Comparer leurs impressions juste après la séance.', 'Compare their impressions just after the session.'], ['Comparer le nombre de fois où ils ont regardé le texte.', 'Compare how many times they looked at the text.']],
        correctIndex: 0, explanation: 'The shared test a week later measures how much each group can recall after the same delay. Immediate impressions and the number of times each group looked at the text do not measure that.',
      }),
      question({
        id: 'psych-q-instructions', mode: 'instructions', conceptId: retrievalConcept, termIds: [retrieval, feedback], assessedTermIds: [retrieval, feedback], ref: strategies,
        prompt: ['« Donnez un exemple de rappel, puis indiquez comment vérifier votre réponse. » Quelle réponse suit les deux parties de la consigne ?', '“Give an example of recall, then say how to check your answer.” Which response follows both parts of the instruction?'],
        choices: [['Je ferme mes notes et je cite deux idées de mémoire.', 'I close my notes and name two ideas from memory.'], ['Je relis d’abord les deux idées, puis je les recopie.', 'I reread the two ideas first, then copy them down.'], ['Je ferme mes notes, je cite deux idées de mémoire, puis je compare ma réponse avec le cours.', 'I close my notes, name two ideas from memory, then compare my answer with the lesson.']],
        correctIndex: 2, explanation: 'The instruction asks for a recall attempt followed by a way to check it. Naming the ideas from memory does the first part; comparing them with the lesson does the second.',
      }),
      question({
        id: 'psych-q-independent', mode: 'independent', conceptId: retrievalConcept, termIds: [retrieval, feedback], assessedTermIds: [retrieval, feedback], ref: strategies, difficulty: 'Intermediate',
        prompt: ['Sur une carte de révision, Inès lit la question et la réponse en même temps. Quel changement transformerait cette activité en pratique de récupération avec retour correctif ?', 'On a study card, Inès reads the question and the answer at the same time. Which change would turn this activity into retrieval practice with corrective feedback?'],
        choices: [['Lire la réponse, puis la recopier de mémoire sans la vérifier.', 'Read the answer, then write it from memory without checking it.'], ['Cacher la réponse, essayer de répondre, puis retourner la carte pour comparer.', 'Hide the answer, try to respond, then turn over the card to compare.'], ['Lire la carte aux mêmes heures sur deux jours différents.', 'Read the card at the same time on two different days.'], ['Retourner la carte pour lire la réponse avant de tenter de répondre.', 'Turn the card over to read the answer before attempting to respond.']],
        correctIndex: 1, explanation: 'Inès first tries to produce a response without seeing it, then compares her response with the card. This keeps the recall attempt separate from the feedback.',
      }),
      question({
        id: 'psych-q-review', mode: 'review', conceptId: retention, termIds: [retrieval, delay], assessedTermIds: [delay], ref: evidence, difficulty: 'Intermediate',
        prompt: ['On veut comparer la relecture et la pratique de récupération pour savoir ce dont les élèves se souviennent après une semaine. Quel protocole convient le mieux ?', 'You want to compare rereading and retrieval practice to find out what students remember after a week. Which design is best suited to that goal?'],
        choices: [['Donner aux deux groupes le même temps d’étude, puis le même test sans notes une semaine plus tard.', 'Give both groups the same study time, then the same test without notes one week later.'], ['Donner aux deux groupes le même temps d’étude et demander seulement quel texte leur semble facile.', 'Give both groups the same study time and only ask which text seems easy to them.'], ['Tester un groupe le jour même et l’autre une semaine plus tard.', 'Test one group that day and the other a week later.']],
        correctIndex: 0, explanation: 'Keeping study time and the test delay the same makes the methods easier to compare. The delayed test measures recall rather than a feeling of ease.',
      }),
      question({
        id: 'psych-q-review-spacing', mode: 'review', conceptId: retrievalConcept, termIds: [retrieval, spacing], assessedTermIds: [spacing], ref: evidence,
        prompt: ['Aya veut espacer ses révisions et y intégrer la pratique de récupération. Quel programme combine les deux ?', 'Aya wants to space out her studying and include retrieval practice. Which plan combines the two?'],
        choices: [['Relire ses notes le mardi et le vendredi.', 'Reread her notes on Tuesday and Friday.'], ['Répondre de mémoire à toutes les questions pendant une seule séance.', 'Answer every question from memory in a single session.'], ['Recopier ses notes pendant une seule séance.', 'Copy her notes in a single session.'], ['Répondre à quelques questions sans notes le mardi, puis recommencer le vendredi.', 'Answer a few questions without notes on Tuesday, then do it again on Friday.']],
        correctIndex: 3, explanation: 'Aya attempts recall without notes, and she spreads those attempts across separate days. Rereading on two days applies spacing but does not require retrieval.',
      }),
    ],
  };
}

export function demoCourses() {
  return [economicsCourse(), psychologyCourse()].map(upgradeDemo);
}
