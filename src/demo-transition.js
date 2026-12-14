// Original sample assessments. No network calls and no pre-seeded learner history.
const preferred='preferred-concept', term='target-terminology', comprehension='target-comprehension', application='target-application', transfer='independent-transfer';

function extend(course, {conceptId, targetTitle, termId, assessed, index, preferredItems, targetItems, scenarios, reading, instructions, writing, tag}) {
  const ref=course.sections[index].ref;
  const prefix=`${conceptId}-v2`;
  const add=(id,evidenceType,[prompt,translatedPrompt,options,translatedOptions,correctIndex,explanation,passage='',translatedPassage=''],extra={})=>({
    id:`${prefix}-${id}`,mode:'diagnostic',conceptId,termIds:[termId],assessedTermIds:evidenceType===preferred?[]:[termId],ref,difficulty:'Introductory',evidenceType,prompt,translatedPrompt,options,translatedOptions,correctIndex,explanation,passage,translatedPassage,...extra,
  });
  const transferItem=(id,mode,content,extra={})=>add(id,transfer,content,{mode:'transfer',transferMode:mode,...extra});
  const added=[...preferredItems.map(([prompt,options,correctIndex,explanation],i)=>add(`preferred-${i}`,preferred,[prompt,prompt,options,options,correctIndex,explanation])),
    ...targetItems.map(([type,...content],i)=>add(`target-${i}`,type,content)),
    ...scenarios.map((item,i)=>transferItem(`application-${i}`,'application',item)),
    ...reading.map((item,i)=>transferItem(`reading-${i}`,'reading',item)),
    ...instructions.map((item,i)=>transferItem(`instructions-${i}`,'instructions',item))];
  if(writing){const [prompt,translatedPrompt,explanation,expected,criteria,accepted]=writing;
    added.push(transferItem('writing','application',[prompt,translatedPrompt,[],[],-1,explanation],{rubric:{expected,criteria,accepted}}));
  }
  const updateQ=q=>{
    const next={...q};
    if(Object.hasOwn(assessed,q.id))next.assessedTermIds=assessed[q.id];
    if(q.conceptId===conceptId&&Object.hasOwn(tag,q.id)){
      next.evidenceType=tag[q.id];
      if(q.mode==='diagnostic')next.assessedTermIds=[termId];
    }
    return next;
  };
  return {...course,concepts:course.concepts.map(c=>c.id===conceptId?{...c,preferredTitle:c.title,targetTitle,sourceRefs:[ref],termIds:[termId],prerequisiteIds:[]}:c),
    questions:[...course.questions.map(updateQ),...added]};
}

const economics={
  conceptId:'econ-concept-choice',targetTitle:'機会費用',termId:'econ-term-opportunity',index:0,
  assessed:{'econ-q-diag-library':['econ-term-opportunity'],'econ-q-diag-gift':['econ-term-opportunity'],'econ-q-diag-lunch':['econ-term-opportunity'],'econ-q-diag-room':['econ-term-opportunity'],'econ-q-term':['econ-term-opportunity'],'econ-q-reading':['econ-term-opportunity'],'econ-q-instructions':['econ-term-opportunity'],'econ-q-independent':['econ-term-opportunity'],'econ-q-review':['econ-term-opportunity','econ-term-sunk'],'econ-q-review-extra':['econ-term-marginal']},
  tag:{'econ-q-diag-library':application,'econ-q-diag-gift':application,'econ-q-term':term,'econ-q-reading':comprehension,'econ-q-instructions':comprehension,'econ-q-independent':application},
  preferredItems:[
    ['A town builds a playground on a lot. If it had not built the playground, it would have planted a community garden. What is the opportunity cost?', ['The value of playing on the playground','The benefits the community would have gained from the garden','The benefits of every other possible use of the lot'],1,'The garden is the option the town would have chosen instead. Its benefit is the value the town gives up.'],
    ['Robin accepts a volunteer shift. Without it, they would take a paid shift worth $45. Counting only immediate pay, what did Robin give up?', ['$0','$45 minus the value of volunteering','$45'],2,'The paid shift would have earned $45. That is the monetary value of the forgone alternative.'],
    ['A bakery has one oven slot. It makes rolls. Its second choice would be bread, and its third would be cookies. Which value is the opportunity cost?', ['The value of making bread','The value of making cookies','The value of making both bread and cookies'],0,'Only one alternative would have used the slot: bread.'],
    ['A hall is booked for a concert. Without the concert, a club would have used the hall at no charge. Which statement is right?', ['There is no cost because no rent was paid','The value of the club meeting is an opportunity cost','Only the concert tickets count as a cost'],1,'An alternative can have value even without a price. The club loses the benefit of holding its meeting.'],
  ],
  targetItems:[
    [term,'「機会費用」を表す説明はどれですか。','Which description refers to an opportunity cost?',['選んだ活動から得る利益','すでに払って戻らない費用','選ばなかった最も有利な案から得られたはずの価値'],['The benefit from the chosen activity','An unrecoverable expense already paid','The value of the best alternative forgone'],2,'Opportunity cost refers to the alternative’s value, not a past payment or the chosen option’s benefit.'],
    [term,'機会費用を考えるとき、比較する対象はどれですか。','Which alternative matters when identifying opportunity cost?',['選ばなかった案のうち最善の一つ','選ばなかったすべての案の合計','すでに支払った代金だけ'],['The best of the alternatives not chosen','The sum of all alternatives not chosen','Only the money already spent'],0,'Count the one best alternative, not all unused options.'],
    [comprehension,'記事で述べられている機会費用は何ですか。','What opportunity cost does the note describe?',['展示を見る楽しさ','講演を聴いて学ぶ機会','移動にかかった時間'],['Enjoyment of the exhibit','The chance to learn by attending the talk','Time spent travelling'],1,'The alternative use of the time was the talk. Its learning benefit is forgone.','時間の都合で展示と講演の一方にしか参加できません。展示に行くことにしました。展示がなければ、講演に行くつもりでした。','There is only time for the exhibit or the talk. You chose the exhibit. If it had not been available you would have attended the talk.'],
    [comprehension,'この人が映画を選んで手放したものは何ですか。','What does this person give up by choosing the film?',['友人と話す時間の価値','映画を見た満足感','別の日の予定'],['The value of time talking to a friend','The satisfaction of watching the film','A plan on another day'],0,'Time talking with the friend was the next option.','夜は映画を見ることにしました。映画を見なければ、友人に電話するつもりでした。','They chose to watch a film in the evening. Otherwise they would have phoned a friend.'],
  ],
  scenarios:[
    ['週末に畑の手入れをします。手入れをしなければ、時給ではなく総額で３０００円もらえる仕事を引き受けます。お金だけを考えると、畑の手入れの機会費用はいくらですか。','You work in the garden this weekend. Otherwise you would take a job that pays ¥3,000 total. Counting only money, what is the opportunity cost?',['０円','３０００円','６０００円'],['¥0','¥3,000','¥6,000'],1,'Working in the garden means giving up ¥3,000 in earnings.'],
    ['市は広場を朝市に使います。朝市がなければ演奏会を開き、演奏会もなければ展示会を開きます。朝市を開く機会費用は何ですか。','The city uses a square for a market. Otherwise it would host a concert, and without the concert it would host an exhibition. What is the opportunity cost of the market?',['演奏会と展示会の価値の合計','朝市の価値','演奏会の価値'],['The total value of the concert and exhibition','The value of the market','The value of the concert'],2,'The concert is what would actually have happened next. Its value is the opportunity cost.'],
    ['職人は木材を棚に使います。棚を作らなければ、机の修理に使います。棚を作る機会費用は何ですか。','A craftsperson uses wood to build a shelf. Otherwise they would repair a desk with it. What is the opportunity cost of making the shelf?',['机を修理できたはずの価値','棚が完成する価値','使った木材の重さ'],['The value of being able to repair the desk','The value of the completed shelf','The weight of the wood used'],0,'The repair is the next-best use of the wood; its value is what is given up.'],
  ],
  reading:[
    ['本文によると、研修に参加する機会費用は何ですか。','According to the passage, what is the opportunity cost of attending the training?',['展示の準備から得られる経験','資料代の一部','研修の参加費'],['Experience that could be gained by preparing the exhibition','Part of the price of the materials','The training fee'],0,'The alternative was preparing the exhibition. The material fee is paid either way.','美術館の職員は研修に参加する。参加しなければ展示を準備する。すでに払った資料代はどちらを選んでも戻らない。','The museum staff member will attend training. Otherwise they would prepare an exhibition. The amount already paid for materials is nonrefundable under either option.'],
  ],
  instructions:[
    ['次の三つの回答のうち、指示にすべて従っているのはどれですか。','Which response meets the full instruction?',['通勤には電車を選んだ。','自転車で運動できる価値。','自転車で運動できたはずの価値。電車を選ばなければ自転車で通勤したから。'],['They chose the train.','The benefit of exercising by bicycle.','The benefit they could have gained by cycling, because without the train they would have cycled.'],2,'The task asks for both the value given up and a reason.', '「機会費用を書き、その理由を述べなさい。」通勤には電車を選んだ。電車を選ばなければ自転車で通勤した。','“State the opportunity cost and explain why.” They chose the train for the commute. Otherwise they would have cycled.'],
  ],
  writing:['放課後は絵を描きます。絵を描かなければ、映画を見て楽しみます。何を手放しましたか。日本語で短く答えなさい。','After class you paint. Otherwise you would enjoy watching a film. What did you give up? Answer briefly in Japanese.','The value given up is the enjoyment of watching the film.','映画を見る楽しさ',['選ばなかった映画の価値（楽しさ）を示す。'],['映画を楽しむこと','映画を見て得られたはずの楽しさ','映画を見る楽しさ。']],
};

const psychology={
  conceptId:'psych-concept-retrieval',targetTitle:'Pratique de récupération',termId:'psych-term-retrieval',index:0,
  assessed:{'psych-q-diag-sleep':['psych-term-retrieval'],'psych-q-diag-attention':['psych-term-retrieval'],'psych-q-diag-perception':['psych-term-retrieval'],'psych-q-diag-emotion':['psych-term-retrieval'],'psych-q-term':['psych-term-retrieval'],'psych-q-reading':['psych-term-delay'],'psych-q-instructions':['psych-term-retrieval','psych-term-feedback'],'psych-q-independent':['psych-term-retrieval','psych-term-feedback'],'psych-q-review':['psych-term-delay'],'psych-q-review-spacing':['psych-term-spacing']},
  tag:{'psych-q-diag-sleep':application,'psych-q-diag-attention':application,'psych-q-term':term,'psych-q-reading':comprehension,'psych-q-instructions':comprehension,'psych-q-independent':application},
  preferredItems:[
    ['A learner can recognize a definition with notes open. How should they test whether they can retrieve it?', ['Read it in a larger font','Cover it and state it from memory before checking','Copy it onto another page'],1,'The learner attempts to produce an answer before seeing it.'],
    ['Elena is studying a poem’s structure. Which task adds retrieval to their study?', ['Highlighting the stanza breaks','Listening to an explanation twice','Closing the text and listing its sections before checking'],2,'Listing the sections without looking requires recall.'],
    ['A class is learning a map. Which activity uses both retrieval and corrective feedback?', ['Draw the map from memory, then compare it with the original','Trace the map while looking','Read labels, then trace the outlines'],0,'The drawing attempt uses recall; comparing the result makes feedback possible.'],
    ['Pat says reading a familiar page proves they can recall it. Which check would test that claim?', ['Ask whether the layout looks familiar','Ask Pat to explain the main ideas with the page closed','Ask Pat to find a phrase while looking at the page'],1,'The closed-page task requires producing the ideas rather than recognizing them.'],
  ],
  targetItems:[
    [term,'Que signifie « pratique de récupération » dans ces notes ?','What does “retrieval practice” mean in these notes?',['Relire jusqu’à reconnaître chaque phrase.','Chercher une réponse en mémoire avant de vérifier.','Espacer seulement les séances.'],['Reread until each sentence looks familiar.','Try to retrieve an answer from memory before checking.','Only space out the sessions.'],1,'The defining step is attempting recall before seeing the answer.'],
    [term,'Quel terme correspond au fait de retrouver une information sans la regarder ?','Which term means bringing information to mind without looking at it?',['La relecture.','Le retour correctif.','Le rappel.'],['Rereading.','Corrective feedback.','Recall.'],2,'Recall means producing information from memory.'],
    [comprehension,'À quel moment Sam cherche-t-il la réponse en mémoire ?','When does Sam try to retrieve the answer from memory?',['Quand il explique la règle sans fiche.','Quand il lit le titre.','Quand il vérifie la règle dans la fiche.'],['When explaining the rule without the handout.','When reading the heading.','When checking the rule on the handout.'],0,'Explaining without the handout is the retrieval step.','Sam lit le titre, ferme la fiche et explique une règle. Ensuite, il ouvre la fiche pour corriger son explication.','Sam reads the heading, closes the handout and explains the rule. Then they reopen it to check their explanation.'],
    [comprehension,'Quelle activité du passage sert de retour correctif ?','Which activity in the passage provides corrective feedback?',['Choisir une page au hasard.','Comparer la réponse au corrigé.','Écrire la réponse de mémoire.'],['Pick a random page.','Compare the answer to the answer key.','Write the answer from memory.'],1,'Comparison with the key reveals what was missed.','L’élève choisit une page, rédige sa réponse sans notes, puis compare sa réponse au corrigé.','The student picks a page, writes an answer without notes, then compares it with the answer key.'],
  ],
  scenarios:[
    ['Pour réviser une chronologie, quel exercice utilise la pratique de récupération ?','To review a timeline, which exercise uses retrieval practice?',['Recopier les dates du manuel.','Fermer le manuel et placer les dates de mémoire.','Relire le sommaire.'],['Copy the dates from the textbook.','Close the book and place the dates from memory.','Reread the contents.'],1,'Placing dates without seeing them requires recall.'],
    ['Un groupe révise une scène de théâtre. Quelle méthode combine récupération et retour correctif ?','A group reviews a play scene. Which approach combines retrieval with corrective feedback?',['Relire ensemble la scène deux fois.','Souligner les répliques pendant une lecture.','Jouer la scène de mémoire, puis vérifier les répliques dans le texte.'],['Reread the scene together twice.','Highlight the lines during a reading.','Perform from memory, then check the lines in the script.'],2,'Performing from memory is retrieval; checking the script provides feedback.'],
    ['Ana veut vérifier si le cours est mémorisé, plutôt que simplement familier. Que faire ?','Ana wants to check their recall rather than familiarity. What should they do?',['Résumer le cours sans notes, puis vérifier.','Parcourir les titres pour voir s’ils semblent connus.','Recopier la première phrase du cours.'],['Summarize without notes, then check.','Scan headings to see whether they look familiar.','Copy the first sentence.'],0,'Producing a summary without notes tests what can be recalled.'],
  ],
  reading:[['D’après le passage, quelle action demande un rappel ?','According to the passage, which action uses recall?',['Relire la liste.','Nommer une cause après avoir caché la liste.','Comparer la cause à la liste.'],['Reread the list.','Name a cause after hiding the list.','Compare the cause with the list.'],1,'The learner names a cause without seeing it.','Jo relit une liste de causes, la cache, en nomme une, puis vérifie si elle figure sur la liste.','Jo rereads a list of causes, hides it, names one and checks that it is on the list.']],
  instructions:[['Quel élève suit les deux étapes de la consigne ?','Which student follows both steps?',['Un élève lit les deux notions à voix haute.','Un élève définit deux notions de mémoire, puis vérifie dans le manuel.','Un élève ferme le manuel après avoir copié les définitions.'],['A student reads the two terms aloud.','A student defines two terms from memory, then checks the book.','A student closes the book after copying definitions.'],1,'The response follows the order: recall first, check afterward.','« Sans regarder le manuel, définissez deux notions. Ensuite, vérifiez vos définitions. »','“Without looking at the textbook, define two terms. Then check your definitions.”']],
  writing:['Complétez en français : pour pratiquer le rappel, essayez d’abord de répondre…','Complete in French: To practice recall, first try to answer…','The first step is to try to answer without looking at the notes.','sans regarder les notes',['Indique que la réponse est produite sans consulter les notes.'],['de mémoire','sans regarder les notes.','sans les notes']],
};

export function upgradeDemo(course){
  const bank=course.id==='demo-economics'?economics:course.id==='demo-psychology'?psychology:null;
  if(!course.sample||!bank)return course;
  if(!course.questions.some(q=>q.id===`${bank.conceptId}-v2-preferred-0`))return extend(course,bank);
  let changed=false;
  const questions=course.questions.map(q=>{
    if(Array.isArray(q.assessedTermIds))return q;
    changed=true;
    if(Object.hasOwn(bank.assessed,q.id))return {...q,assessedTermIds:bank.assessed[q.id]};
    if(q.id.startsWith(`${bank.conceptId}-v2-`))return {...q,assessedTermIds:q.evidenceType===preferred?[]:[bank.termId]};
    return q;
  });
  return changed?{...course,questions}:course;
}
