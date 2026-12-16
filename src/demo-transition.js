// Original sample assessments. No network calls and no pre-seeded learner history.
const preferred='preferred-concept', term='target-terminology', comprehension='target-comprehension', application='target-application', transfer='independent-transfer';

const arraysEqual=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>v===b[i]);

function buildBankItems(course, {conceptId, termId, termIds, sectionIndices, preferredItems, targetItems, practiceItems = [], scenarios, reading, instructions, writing}) {
  const refAt=idx=>course.sections[idx]?.ref??course.sections[0]?.ref??'';
  const defaultRef=refAt(sectionIndices[0]??0);
  const prefix=`${conceptId}-v2`;
  const resolveTerms=(evidenceType,customTerms)=>evidenceType===preferred?[]:(customTerms??[termId]);
  const add=(id,evidenceType,[prompt,translatedPrompt,options,translatedOptions,correctIndex,explanation,passage='',translatedPassage=''],extra={})=>{
    const {assessedTermIds:customAssessed,termIds:customTermIds,ref:customRef,...rest}=extra;
    const assessed=resolveTerms(evidenceType,customAssessed);
    const terms=customTermIds??(assessed.length?assessed:(termIds?.length?[...termIds]:[termId]));
    return {
      id:`${prefix}-${id}`,mode:'diagnostic',conceptId,termIds:terms,assessedTermIds:assessed,ref:customRef??defaultRef,difficulty:'Introductory',evidenceType,prompt,translatedPrompt,options,translatedOptions,correctIndex,explanation,passage,translatedPassage,...rest,
    };
  };
  const transferItem=(id,mode,content,extra={})=>add(id,transfer,content,{mode:'transfer',transferMode:mode,...extra});
  const practiceItem=(id,mode,evidenceType,content,extra={})=>add(id,evidenceType,content,{mode,...extra});
  const added=[
    ...preferredItems.map(([prompt,options,correctIndex,explanation],i)=>add(`preferred-${i}`,preferred,[prompt,prompt,options,options,correctIndex,explanation])),
    ...targetItems.map(([type,...content],i)=>{
      const extra=typeof content.at(-1)==='object'&&!Array.isArray(content.at(-1))?content.pop():{};
      return add(`target-${i}`,type,content,extra);
    }),
    ...practiceItems.map(([idSuffix,mode,type,...content])=>{
      const extra=typeof content.at(-1)==='object'&&!Array.isArray(content.at(-1))?content.pop():{};
      return practiceItem(idSuffix,mode,type,content,extra);
    }),
    ...scenarios.map((item,i)=>{
      const content=[...item];
      const extra=typeof content.at(-1)==='object'&&!Array.isArray(content.at(-1))?content.pop():{};
      return transferItem(`application-${i}`,'application',content,extra);
    }),
    ...reading.map((item,i)=>{
      const content=[...item];
      const extra=typeof content.at(-1)==='object'&&!Array.isArray(content.at(-1))?content.pop():{};
      return transferItem(`reading-${i}`,'reading',content,extra);
    }),
    ...instructions.map((item,i)=>{
      const content=[...item];
      const extra=typeof content.at(-1)==='object'&&!Array.isArray(content.at(-1))?content.pop():{};
      return transferItem(`instructions-${i}`,'instructions',content,extra);
    }),
  ];
  if(writing){
    const [prompt,translatedPrompt,explanation,expected,criteria,accepted,extra={}]=writing;
    added.push(transferItem('writing','application',[prompt,translatedPrompt,[],[],-1,explanation],{...extra,rubric:{expected,criteria,accepted}}));
  }
  return added;
}

function applyCourseBanks(course, banks) {
  let changed=false;
  const concepts=course.concepts.map(c=>{
    const bank=banks.find(b=>b.conceptId===c.id);
    if(!bank)return c;
    const sourceRefs=bank.sectionIndices.map(i=>course.sections[i]?.ref).filter(Boolean);
    const termIds=bank.conceptTermIds??[bank.termId];
    const prerequisiteIds=bank.prerequisiteIds??[];
    const same=c.preferredTitle===c.title&&c.targetTitle===bank.targetTitle&&arraysEqual(c.sourceRefs,sourceRefs)&&arraysEqual(c.termIds,termIds)&&arraysEqual(c.prerequisiteIds,prerequisiteIds);
    if(same)return c;
    changed=true;
    return {...c,preferredTitle:c.title,targetTitle:bank.targetTitle,sourceRefs,termIds,prerequisiteIds};
  });

  const assessedById=Object.assign({},...banks.map(b=>b.assessed||{}));
  const tagById=Object.assign({},...banks.map(b=>b.tag||{}));
  const generatedByBank=banks.map(b=>({bank:b,items:buildBankItems(course,b)}));
  const generatedById=new Map(generatedByBank.flatMap(({items})=>items.map(item=>[item.id,item])));

  const questions=course.questions.map(q=>{
    let next=q;
    const set=(key,val)=>{if(next===q)next={...q};next[key]=val;changed=true;};
    if(Object.hasOwn(assessedById,q.id)&&!arraysEqual(q.assessedTermIds,assessedById[q.id])){
      set('assessedTermIds',[...assessedById[q.id]]);
    }
    if(Object.hasOwn(tagById,q.id)&&q.evidenceType!==tagById[q.id]){
      set('evidenceType',tagById[q.id]);
    }
    const spec=generatedById.get(q.id);
    if(spec){
      if(!Array.isArray(next.assessedTermIds))set('assessedTermIds',[...spec.assessedTermIds]);
      if(!next.evidenceType&&spec.evidenceType)set('evidenceType',spec.evidenceType);
      if(!arraysEqual(next.termIds,spec.termIds))set('termIds',[...spec.termIds]);
    }else if(!Array.isArray(next.assessedTermIds)){
      const owner=banks.find(b=>q.id.startsWith(`${b.conceptId}-v2-`));
      if(owner)set('assessedTermIds',next.evidenceType===preferred?[]:[owner.termId]);
    }
    return next;
  });

  const existingIds=new Set(questions.map(q=>q.id));
  for(const {items} of generatedByBank){
    for(const item of items){
      if(!existingIds.has(item.id)){
        questions.push(item);
        existingIds.add(item.id);
        changed=true;
      }
    }
  }

  return changed?{...course,concepts,questions}:course;
}

const economicsChoice={
  conceptId:'econ-concept-choice',targetTitle:'機会費用',termId:'econ-term-opportunity',conceptTermIds:['econ-term-opportunity'],sectionIndices:[0,1],prerequisiteIds:[],
  assessed:{
    'econ-q-diag-library':['econ-term-opportunity'],'econ-q-diag-gift':['econ-term-opportunity'],'econ-q-diag-lunch':['econ-term-opportunity'],'econ-q-diag-room':['econ-term-opportunity'],
    'econ-q-term':['econ-term-opportunity'],'econ-q-reading':['econ-term-opportunity'],'econ-q-instructions':['econ-term-opportunity'],'econ-q-independent':['econ-term-opportunity'],
    'econ-q-review':['econ-term-opportunity','econ-term-sunk'],'econ-q-review-extra':['econ-term-marginal'],
  },
  tag:{
    'econ-q-diag-library':application,'econ-q-diag-gift':application,'econ-q-diag-lunch':application,'econ-q-diag-room':application,
    'econ-q-term':term,'econ-q-reading':comprehension,'econ-q-instructions':comprehension,'econ-q-independent':application,
  },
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

const economicsNextStep={
  conceptId:'econ-concept-next-step',targetTitle:'次の選択の費用と便益',termId:'econ-term-sunk',conceptTermIds:['econ-term-sunk','econ-term-marginal'],sectionIndices:[1],prerequisiteIds:['econ-concept-choice'],
  tag:{'econ-q-review':application,'econ-q-review-extra':application},
  preferredItems:[
    ['You bought a $25 nonrefundable ticket to an indoor show. Before it starts, a friend invites you to a free outdoor concert you would enjoy much more. How should you treat the $25 when deciding what to do now?', ['Ignore the $25 because you cannot recover it either way','Go to the indoor show only so the $25 is not wasted','Subtract $25 from the enjoyment of the outdoor concert'],0,'The $25 is a sunk cost—it is gone whether you attend the show or go to the concert, so compare only the enjoyment ahead.'],
    ['You have already studied for one hour. Studying 20 more minutes lets you master one extra formula, while stopping lets you rest for 20 minutes. What is the marginal benefit of the extra 20 minutes?', ['Everything you learned during the first hour','Mastering that one extra formula from those 20 minutes','The total score on next week’s exam'],1,'Marginal benefit is only the additional gain from the next step—the extra 20 minutes—not what you already achieved earlier.'],
    ['A café spent $400 printing flyers that cannot be returned. Today the owner can keep using the old menu or switch to a better menu that earns more profit. How should the $400 affect today’s choice?', ['It should force the café to keep the old menu','It should be ignored when comparing future profits','It should count as an extra cost of the new menu'],1,'Past spending that cannot be recovered under either option does not change future outcomes and should not guide the next decision.'],
    ['After practicing piano for 40 minutes, practicing 15 more minutes helps you play one difficult measure cleanly. Why is deciding about those 15 minutes a marginal decision?', ['Because you compare the extra benefit and extra trade-off of that next step','Because you add the first 40 minutes to the next 15 minutes','Because earlier practice time can be refunded if you stop'],0,'A marginal choice weighs the additional benefit and forgone alternative of the next increment, leaving past effort in the past.'],
  ],
  targetItems:[
    [term,'「埋没費用」の意味として正しいものはどれですか。','Which statement defines a “sunk cost”?',['どちらを選んでも取り戻せない過去の支出','これから得る追加の利益','次の選択であきらめる最善の案の価値'],['A past expense that cannot be recovered under either choice','An extra benefit gained from continuing','The value of the best option forgone next'],0,'A sunk cost is past spending that stays lost regardless of which option you pick next.',{assessedTermIds:['econ-term-sunk']}],
    [term,'「限界便益」とは何ですか。','What is “marginal benefit”?',['あと１単位だけ続けたときに新しく得られる便益','すでに支払って戻らない費用','最初の選択から合計でかかった時間'],['The new benefit gained from adding one more unit of an activity','An unrecoverable expense already paid','The total time spent since the beginning'],0,'Marginal benefit measures the extra gain from one additional step.',{assessedTermIds:['econ-term-marginal']}],
    [comprehension,'この文章で、なぜ前売り券の代金は「埋没費用」にあたりますか。','According to the passage, why is the advance ticket price a sunk cost?',['雨が降ったときだけ返金されるから','どちらを選んでも代金が戻らないから','友だちが代金を払ってくれるから'],['Because it is refunded only when it rains','Because the money cannot be recovered whichever option you choose','Because a friend pays it back'],1,'The ticket is nonrefundable whether you go or stay home, so it cannot be recovered either way.','スポーツ観戦の前売り券を買い、払い戻しはできません。当日になって雨が降り、家で休むか会場へ行くか迷っています。','You bought a nonrefundable advance ticket for a game. On game day it rains, and you are deciding between resting at home or going to the venue.',{assessedTermIds:['econ-term-sunk']}],
    [comprehension,'この文章によると、あと２０分続けることによる限界便益は何ですか。','According to the passage, what is the marginal benefit of continuing for 20 more minutes?',['最初の１時間で覚えた単語','新しい表現を５つ覚えられること','２０分早く寝られること'],['The words learned in the first hour','Learning five new expressions','Going to sleep 20 minutes earlier'],1,'The extra 20 minutes adds five new expressions; earlier study is in the past and sleeping earlier is the forgone alternative.','単語を１時間覚えたあと、あと２０分続けると新しい表現を５つ覚えられます。やめれば２０分早く寝られます。','After studying words for one hour, continuing for 20 more minutes lets you learn five new expressions. Stopping lets you sleep 20 minutes earlier.',{assessedTermIds:['econ-term-marginal']}],
    [application,'プールの回数券に払い戻し不可の１５００円をすでに払いました。そこに、ずっと楽しみにしていた無料のハイキングに誘われました。これからの判断として正しいのはどれですか。','You already paid a nonrefundable ¥1,500 for a pool pass, then get invited to a free hike you would enjoy much more. Which decision makes the right comparison?',['１５００円はどちらを選んでも戻らないので無視し、これからの楽しみを比べる','１５００円がもったいないので必ずプールに行く','ハイキングの楽しみに１５００円を足して比べる'],['Ignore the ¥1,500 since it will not come back either way, and compare future enjoyment','Go to the pool no matter what so the ¥1,500 is not wasted','Add ¥1,500 to the enjoyment of the hike'],0,'Because the ¥1,500 cannot be recovered under either option, compare only the enjoyment of the pool versus the hike from now on.',{assessedTermIds:['econ-term-sunk']}],
    [application,'パン屋は朝にオーブンを準備しました。閉店前にあと３０分だけ焼くと、パン１２個（売上３６００円）が追加で売れ、追加の電気代が６００円かかります。どう判断すべきですか。','A bakery already prepared its oven in the morning. Baking 30 extra minutes before closing yields 12 extra loaves (¥3,600 revenue) and uses ¥600 of extra electricity. How should the baker decide?',['朝の準備費だけを見て判断する','追加の売上３６００円と追加の電気代６００円を比べる','１日全体の売上だけを比べる'],['Judge solely by the morning setup cost','Compare the ¥3,600 extra revenue against the ¥600 extra electricity cost','Compare only total revenue for the whole day'],1,'Morning setup costs do not change with the extra 30 minutes; compare the marginal revenue against the marginal cost.',{assessedTermIds:['econ-term-marginal']}],
  ],
  practiceItems:[
    ['practice-term-0','terminology',term,'すでに支払ってしまい、これからの選択では取り戻せない費用を何といいますか。','What do we call a past expense that has already been paid and cannot be recovered in the next choice?',['限界便益','埋没費用','機会費用','希少性'],['Marginal benefit','Sunk cost','Opportunity cost','Scarcity'],1,'A sunk cost is unrecoverable regardless of which future option you choose.',{assessedTermIds:['econ-term-sunk']}],
    ['practice-reading-0','reading',comprehension,'本文によると、「あと３０分勉強を続ける」ときの限界便益にあたるものはどれですか。','According to the excerpt, what is the marginal benefit of continuing to study for another 30 minutes?',['苦手な問題を一つ解けるようになること','３０分の休憩を取ること','それまでの勉強時間すべて'],['Learning to solve one difficult problem','Taking a 30-minute break','All the study time completed earlier'],0,'The extra 30 minutes produces one new problem solved; the break is the alternative given up.','勉強をあと３０分続けると決めるとき、その３０分で新たに得られるものを限界便益といいます。例えば、苦手な問題を一つ解けるようになることです。その一方で、同じ３０分で取れたはずの休憩にも価値があります。','If you are deciding whether to study for another 30 minutes, the marginal benefit is what you gain from those extra 30 minutes, such as learning to solve one problem you find difficult. The break you could have taken in that same time has value, too.',{assessedTermIds:['econ-term-marginal']}],
    ['practice-instructions-0','instructions',comprehension,'「埋没費用を指摘し、これからの選択で比べるべき点を述べなさい。」払い戻せない電車の切符を買ったあと、無料の車に乗せてもらえることになりました。指示の両方に従っているのはどれですか。','“Point out the sunk cost and state what to compare in the choice ahead.” After buying a nonrefundable train ticket, you are offered a free car ride. Which response follows both parts of the instruction?',['切符代は埋没費用なので無視し、これから電車と車の快適さや速さを比べます。','電車の切符は払い戻しができません。','これからの選択では、電車と車の速さを比べます。'],['Ignore the ticket price as a sunk cost, and compare the comfort and speed of the train versus the car ahead.','The train ticket is nonrefundable.','For the choice ahead, compare the speed of the train and the car.'],0,'The complete response both identifies the ticket price as a sunk cost and states what forward-looking benefits to compare.',{assessedTermIds:['econ-term-sunk','econ-term-marginal']}],
    ['practice-independent-0','independent',application,'すでに登録料２０００円（返金不可）を払ったオンライン講座に出るか、同じ時間に始まる無料の勉強会に参加するか迷っています。これからの選択を正しく考えているのはどれですか。','You paid a nonrefundable ¥2,000 fee for an online course and must now choose between attending it or joining a free study session at the same time. Which reasoning is sound?',['２０００円を払ったから、楽しめなくてもオンライン講座に出るべきだ。','２０００円は取り戻せない費用なので判断から外し、今からどちらがより役立つかを比べる。','無料の勉強会を選ぶと２０００円の追加費用がかかる。'],['Because I paid ¥2,000, I must attend the online course even if it helps less.','Leave the ¥2,000 out of the comparison since it cannot be recovered, and compare which option helps more from now on.','Choosing the free study session adds an extra ¥2,000 cost.'],1,'The ¥2,000 is gone either way; comparing only the future value of the two sessions avoids the sunk cost trap.',{difficulty:'Intermediate',assessedTermIds:['econ-term-sunk']}],
  ],
  scenarios:[
    ['払い戻せない展覧会のチケット（１８００円）を買ったあと、友だちからもっと聴きたかった無料の演奏会に誘われました。これからどう選ぶべきですか。','After buying a nonrefundable ¥1,800 exhibition ticket, a friend invites you to a free recital you would prefer. How should you choose now?',['１８００円を払ったので展覧会に決め打ちする','１８００円は戻らないものとして外し、展覧会と演奏会の楽しみを比べる','演奏会の楽しみに１８００円を足して計算する'],['Pick the exhibition automatically because ¥1,800 was paid','Set aside the unrecoverable ¥1,800 and compare enjoying the exhibition versus the recital','Add ¥1,800 to the value of the recital'],1,'Ignore the unrecoverable ticket price and compare only what each option brings from this point forward.',{assessedTermIds:['econ-term-sunk']}],
    ['すでに５キロ走りました。あと１キロ走ると持久力が少し高まる一方、足がさらに疲れます。あと１キロ走るかどうかを決めるとき、何と何を比べますか。','You have already run 5 km. Running one more kilometer adds a bit of endurance while adding fatigue. When deciding whether to run that extra kilometer, what should you compare?',['最初の５キロの疲れと最初の５キロの達成感','あと１キロで得られる持久力の伸びと、追加の疲れや休息の価値','靴を買ったときの代金とこれまでの走行距離'],['The fatigue and satisfaction of the first 5 km','The extra endurance gain from one more kilometer against the extra fatigue and rest forgone','The shoe price and total distance run so far'],1,'A marginal decision compares the extra benefit and extra cost of the next kilometer, not past kilometers or the shoe purchase.',{assessedTermIds:['econ-term-marginal']}],
    ['年間会員費５０００円（返金不可）をすでに払ったジムへ行くか、近所の公園で走るか迷っています。ジムに行くには往復バス代４００円がかかります。今日の判断に含めるべきお金の費用はどれですか。','You already paid a nonrefundable ¥5,000 annual gym membership and are deciding whether to go to the gym or jog in a park. Going to the gym costs ¥400 in bus fare. Which monetary cost belongs in today’s decision?',['会員費５０００円','バス代４００円','会員費５０００円とバス代４００円の合計'],['The ¥5,000 membership fee','The ¥400 bus fare','The ¥5,400 sum of membership fee and bus fare'],1,'The ¥5,000 fee is already sunk; only the ¥400 bus fare changes with today’s choice.',{assessedTermIds:['econ-term-sunk','econ-term-marginal']}],
  ],
  reading:[
    ['本文によると、店が営業をあと１時間延ばすかどうかを決めるとき、比べるべきものはどれですか。','According to the passage, what should the shop compare when deciding whether to stay open one extra hour?',['先月の改装費と今夜の売上','追加の１時間の売上と、追加の人件費や電気代','先月の改装費と１か月の家賃'],['Last month’s remodeling cost and tonight’s revenue','Extra sales from the additional hour and extra staff and electricity costs','Last month’s remodeling cost and monthly rent'],1,'Remodeling happened last month and will not change tonight; compare the marginal sales and marginal operating costs of that extra hour.','ある店は先月、壁を塗り替える改装費を支払った。今夜、閉店をあと１時間延ばすと追加の売上が見込める一方、追加の電気代とアルバイト代がかかる。','A shop paid to repaint its walls last month. Tonight, staying open one extra hour brings expected extra sales along with extra electricity and staff costs.',{assessedTermIds:['econ-term-marginal']}],
  ],
  instructions:[
    ['次のうち、指示の両方に従っている回答はどれですか。','Which response follows both parts of the instruction?',['前の予約金は戻らない。','前の予約金は埋没費用なので外し、これからの２案から得られる価値を比べます。','これからの２案のうち楽しい方を選びます。'],['The earlier deposit is nonrefundable.','Leave out the earlier deposit as a sunk cost, and compare the value each option gives from now on.','Choose whichever of the two options is more fun.'],1,'The instruction asks to name the unrecoverable cost first and then state what to compare going forward.','「取り戻せない費用を指摘し、これからの選択で何を比べるべきか書きなさい。」','“Identify the unrecoverable cost and write what should be compared in the choice ahead.”',{assessedTermIds:['econ-term-sunk','econ-term-marginal']}],
  ],
  writing:[
    '払い戻せない映画の前売り券を買ったあと、友だちから無料の音楽会に誘われました。前売り券の代金は今後の選択でどう扱うべきですか。日本語で短く答えなさい。',
    'After buying a nonrefundable movie ticket, a friend invites you to a free concert. How should you treat the ticket price in your decision now? Answer briefly in Japanese.',
    'The ticket price is a sunk cost that cannot be recovered either way, so it should be ignored in the choice ahead.',
    '埋没費用なので無視する',
    ['前売り券の代金を埋没費用（取り戻せない費用）として今後の判断から外すことを示す。'],
    ['無視する','埋没費用として無視する','取り戻せないため考えない','今後の選択では比べない','判断に含めない','埋没費用なので関係ない'],
    {assessedTermIds:['econ-term-sunk']},
  ],
};

const psychologyRetrieval={
  conceptId:'psych-concept-retrieval',targetTitle:'Pratique de récupération',termId:'psych-term-retrieval',conceptTermIds:['psych-term-retrieval'],sectionIndices:[0,1],prerequisiteIds:[],
  assessed:{
    'psych-q-diag-sleep':['psych-term-retrieval'],'psych-q-diag-attention':['psych-term-retrieval'],'psych-q-diag-perception':['psych-term-retrieval'],'psych-q-diag-emotion':['psych-term-retrieval'],
    'psych-q-term':['psych-term-retrieval'],'psych-q-reading':['psych-term-delay'],'psych-q-instructions':['psych-term-retrieval','psych-term-feedback'],
    'psych-q-independent':['psych-term-retrieval','psych-term-feedback'],'psych-q-review':['psych-term-delay'],'psych-q-review-spacing':['psych-term-spacing'],
  },
  tag:{
    'psych-q-diag-sleep':application,'psych-q-diag-attention':application,'psych-q-diag-perception':application,'psych-q-diag-emotion':application,
    'psych-q-term':term,'psych-q-reading':comprehension,'psych-q-instructions':comprehension,'psych-q-independent':application,
  },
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

const psychologyRetention={
  conceptId:'psych-concept-retention',targetTitle:'Mesurer la rétention',termId:'psych-term-delay',conceptTermIds:['psych-term-delay','psych-term-spacing'],sectionIndices:[1],prerequisiteIds:['psych-concept-retrieval'],
  tag:{'psych-q-reading':comprehension,'psych-q-review':application,'psych-q-review-spacing':application},
  preferredItems:[
    ['Two students study the same chapter for 15 minutes. One feels confident right after rereading; the other takes a test three days later without notes. Which gives better evidence of lasting retention?', ['The feeling of confidence right after reading','The delayed test without notes three days later','Counting how many times each student highlighted the page'],1,'Retention is shown by what remains in memory after a delay, not by how familiar the page feels immediately afterward.'],
    ['A teacher wants to test whether flashcards beat rereading for one-week retention. Which comparison is fair?', ['Give both groups the same study time and the same one-week delay before testing without notes','Test the flashcard group one week later and the rereading group right after reading','Let the flashcard group study twice as long before the test'],0,'Keeping study time and the delay equal lets the test isolate the effect of the study method.'],
    ['Right after reading a summary three times, Sam finds every sentence easy to recognize and concludes they will remember it next Friday. What mistake is Sam making?', ['Confusing immediate familiarity with retention after a delay','Using spacing instead of rereading','Testing without notes too early'],0,'Rereading creates short-term familiarity right away, which does not guarantee what will remain in memory days later.'],
    ['Two groups both use retrieval practice for 30 minutes total: Group A studies 30 minutes on Monday, while Group B studies 10 minutes each on Monday, Wednesday, and Friday. Both take the same test one week after their last session. What does this design test?', ['Spacing sessions over time while keeping the study method and delay comparable','Whether retrieval practice works better than highlighting','How quickly students read aloud'],0,'Both groups use the same method, total study time, and delay, isolating the timing (spacing) of study sessions.'],
  ],
  targetItems:[
    [term,'Que mesure un « test différé » ?','What does a “delayed test” measure?',['Ce qui reste en mémoire après un délai suivant l’étude.','L’impression de facilité juste après avoir lu.','Le nombre de pages lues à voix haute.'],['What remains in memory after a time delay following study.','How easy the text feels right after reading.','How many pages were read aloud.'],0,'A delayed test checks lasting memory after time has passed.',{assessedTermIds:['psych-term-delay']}],
    [term,'Que désigne « l’espacement » dans ces notes ?','What does “spacing” mean in these notes?',['Répartir les séances d’étude dans le temps plutôt que tout faire d’un coup.','Vérifier sa réponse dans le corrigé juste après l’effort.','Relire un chapitre trois fois le même soir.'],['Spreading study sessions out over time rather than doing them all at once.','Checking an answer against the key right after trying.','Rereading a chapter three times on the same evening.'],0,'Spacing describes when study happens—spread across separate sessions over time.',{assessedTermIds:['psych-term-spacing']}],
    [comprehension,'Selon ce passage, pourquoi les deux classes attendent-elles quatre jours avec le même temps d’étude ?','According to this passage, why do both classes wait four days with equal study time?',['Pour comparer de façon équitable ce qui reste en mémoire après le même délai.','Pour voir quelle classe lit le texte le plus vite.','Pour remplacer le contrôle sans cahier par une impression immédiate.'],['To compare fairly what remains in memory after the same delay.','To see which class reads the text faster.','To replace a closed-book test with an immediate impression.'],0,'Equal study time and an equal four-day delay make the retention comparison fair.','Deux classes étudient la même leçon pendant vingt minutes. Quatre jours plus tard, les deux classes passent le même contrôle sans cahier.','Two classes study the same lesson for twenty minutes. Four days later, both classes take the same closed-notebook quiz.',{assessedTermIds:['psych-term-delay']}],
    [comprehension,'D’après ce passage, quelle est la différence entre l’espacement et la pratique de récupération ?', 'According to this passage, what is the difference between spacing and retrieval practice?',['L’espacement indique quand on étudie, et la récupération indique ce que l’on fait.','L’espacement remplace le rappel sans notes.','Les deux termes désignent exactement la même action.'],['Spacing describes when you study, and retrieval describes what you do.','Spacing replaces closed-book recall.','Both terms refer to the exact same action.'],0,'The passage notes that spacing refers to timing across sessions while retrieval refers to recalling during study.','On peut espacer des séances de relecture ou des séances de pratique de récupération : l’espacement indique quand on étudie, et la récupération indique ce que l’on fait.','You can space out rereading sessions or retrieval practice sessions: spacing describes when you study, and retrieval describes what you do.',{assessedTermIds:['psych-term-spacing']}],
    [application,'Clara vient de relire son cours et trouve tout très familier. Elle veut savoir ce dont elle se souviendra vraiment pour l’examen. Que doit-elle faire ?','Clara just reread her lesson and everything feels very familiar. She wants to know what she will truly remember for the exam. What should she do?',['Faire un test différé sans notes quelques jours plus tard.','Relire encore une fois juste avant de dormir.','Noter à quel point le texte lui semble facile maintenant.'],['Take a delayed test without notes a few days later.','Reread once more right before going to sleep.','Rate how easy the text feels right now.'],0,'Testing without notes after a delay measures retention rather than immediate familiarity.',{assessedTermIds:['psych-term-delay']}],
    [application,'Un formateur veut comparer une révision groupée et une révision espacée avec pratique de récupération pour la rétention à dix jours. Quel plan est équitable ?', 'A trainer wants to compare massed versus spaced retrieval practice for 10-day retention. Which plan is fair?',['Utiliser la pratique de récupération dans les deux groupes, avec le même temps total et un test dix jours après la dernière séance.','Donner des questions sans notes à un groupe et des notes ouvertes à l’autre.','Tester un groupe le jour même et l’autre dix jours plus tard.'],['Use retrieval practice in both groups, with equal total study time and a test 10 days after the final session.','Give one group closed-book questions and the other open notes.','Test one group the same day and the other 10 days later.'],0,'Holding study method, total time, and delay constant ensures only spacing differs.',{assessedTermIds:['psych-term-spacing','psych-term-delay']}],
  ],
  practiceItems:[
    ['practice-term-0','terminology',term,'Quel terme désigne un contrôle effectué après un certain temps pour mesurer ce qui reste en mémoire ?','Which term refers to a test given after time has passed to measure what remains in memory?',['Un test différé','Une relecture','Une impression de facilité','Un titre'],['A delayed test','Rereading','A feeling of ease','A heading'],0,'A delayed test measures retention after a gap since study.',{assessedTermIds:['psych-term-delay']}],
    ['practice-instructions-0','instructions',comprehension,'« Indiquez comment rendre la comparaison équitable, puis précisez quand mesurer ce qui reste en mémoire. » Quelle réponse suit les deux parties de la consigne ?','“State how to make the comparison fair, then specify when to measure what remains in memory.” Which response follows both parts of the instruction?',['Garder le même temps d’étude pour les deux groupes, puis faire passer le même test sans notes une semaine plus tard.','Tester le premier groupe dès la fin de la lecture.','Comparer seulement quel groupe trouve le texte plus familier.'],['Keep study time equal for both groups, then give the same closed-book test one week later.','Test the first group right at the end of reading.','Compare only which group finds the text more familiar.'],0,'The complete response states both the fair control (equal study time) and the delayed measurement (a week later without notes).',{assessedTermIds:['psych-term-delay','psych-term-spacing']}],
    ['practice-independent-0','independent',application,'Pour comparer deux méthodes, la classe A étudie 40 minutes et passe un test tout de suite ; la classe B étudie 20 minutes et passe un test une semaine plus tard. Pourquoi cette comparaison ne mesure-t-elle pas équitablement la rétention ?', 'To compare two methods, Class A studies 40 minutes and is tested right away; Class B studies 20 minutes and is tested a week later. Why does this comparison fail to measure retention fairly?',['Parce que le temps d’étude et le délai avant le test ne sont pas les mêmes.','Parce que les deux classes ont passé un test sans notes.','Parce que la classe B a attendu une semaine.'],['Because both the study time and the delay before the test are unequal.','Because both classes took a closed-book test.','Because Class B waited one week.'],0,'To compare retention across methods, both study time and the test delay must match.',{difficulty:'Intermediate',assessedTermIds:['psych-term-delay']}],
  ],
  scenarios:[
    ['Léo obtient 10/10 juste après avoir relu son texte ; Maya retrouve 7/10 quatre jours plus tard sans notes. Quel score mesure la rétention après un délai ?','Léo scores 10/10 right after rereading his text; Maya recalls 7/10 four days later without notes. Whose score measures retention after a delay?',['Le score de Léo juste après la relecture','Le score de Maya au test différé sans notes','La moyenne des deux scores le premier jour'],['Léo’s score right after rereading','Maya’s score on the delayed closed-book test','The average of both scores on day one'],1,'Maya’s score reflects what lasted in memory after a four-day gap without notes.',{assessedTermIds:['psych-term-delay']}],
    ['Deux groupes utilisent la pratique de récupération pendant 30 minutes au total : l’un en une seule séance, l’autre en trois séances de 10 minutes réparties sur la semaine. Que faut-il faire pour comparer ce qui reste en mémoire ?', 'Two groups use retrieval practice for 30 minutes total: one in a single session, the other in three 10-minute sessions across the week. What is needed to compare what remains in memory?',['Donner aux deux groupes le même test sans notes après le même délai.','Demander seulement juste après la séance quel groupe se sent le plus à l’aise.','Tester le premier groupe tout de suite et le second un mois plus tard.'],['Give both groups the same closed-book test after the same delay.','Ask only right after the session which group feels more confident.','Test the first group immediately and the second a month later.'],0,'Matching the final test and delay isolates the effect of spacing on retention.',{assessedTermIds:['psych-term-spacing','psych-term-delay']}],
    ['À la fin d’une séance de révision, Marc reconnaît chaque définition sur sa feuille et pense ne plus avoir besoin de vérifier plus tard. Quel risque court-il ?', 'At the end of a study session, Marc recognizes every definition on his sheet and thinks he will not need to check later. What mistake is he making?',['Il confond la familiarité immédiate avec ce qui restera en mémoire après un délai.','Il utilise trop de tests différés sans notes.','Il espace trop ses séances de révision.'],['He confuses immediate familiarity with what will remain in memory after a delay.','He uses too many closed-book delayed tests.','He spaces out his study sessions too much.'],0,'Recognizing text while looking at it right after study does not verify delayed recall.',{assessedTermIds:['psych-term-delay']}],
  ],
  reading:[
    ['D’après ce passage, qu’est-ce que cette expérience permet d’évaluer ?', 'According to this passage, what does this experiment assess?',['L’effet de l’espacement sur ce qui reste en mémoire après une semaine.','La vitesse de lecture des deux groupes le lundi.','La préférence des élèves pour la relecture.'],['The effect of spacing on what remains in memory after one week.','How fast both groups read on Monday.','Students’ preference for rereading.'],0,'Both groups use retrieval practice for 30 minutes total and take the same test seven days after their final session, isolating spacing.','Deux groupes révisent des règles de grammaire par pratique de récupération pendant trente minutes au total. Le groupe 1 fait tout le lundi ; le groupe 2 révise dix minutes le lundi, le mercredi et le vendredi. Chaque groupe passe le même test sans notes sept jours après sa dernière séance.','Two groups study grammar rules using retrieval practice for thirty minutes total. Group 1 does all thirty minutes on Monday; Group 2 studies ten minutes on Monday, Wednesday, and Friday. Each group takes the same closed-book test seven days after its final session.',{assessedTermIds:['psych-term-spacing','psych-term-delay']}],
  ],
  instructions:[
    ['Quelle réponse suit les deux parties de la consigne ?', 'Which response follows both parts of the instruction?',['La facilité immédiate montre juste que le texte semble familier ; il faut faire un test différé sans notes quelques jours plus tard.','Je relis le texte dès que j’ai fini.','Un test différé se fait après un délai.'],['Immediate ease only shows familiarity; take a delayed test without notes a few days later.','I reread the text as soon as I finish.','A delayed test happens after a delay.'],0,'The response both explains why immediate ease is insufficient and proposes a delayed closed-book test.','« Expliquez pourquoi l’impression de facilité immédiate ne suffit pas, puis proposez un test différé. »','“Explain why the feeling of immediate ease is not enough, then propose a delayed test.”',{assessedTermIds:['psych-term-delay']}],
  ],
  writing:[
    'Complétez en français : pour mesurer ce qui reste vraiment en mémoire après un cours, il faut faire un…',
    'Complete in French: To measure what truly remains in memory after a lesson, you need to give a…',
    'A delayed test (test différé) measures what lasts in memory after time has passed.',
    'test différé',
    ['Indique un test administré après un délai (test différé) plutôt qu’une impression immédiate.'],
    ['test différé.','un test différé','test après un délai','test différé sans notes'],
    {assessedTermIds:['psych-term-delay']},
  ],
};

export function upgradeDemo(course){
  const banks=course.id==='demo-economics'?[economicsChoice,economicsNextStep]:course.id==='demo-psychology'?[psychologyRetrieval,psychologyRetention]:null;
  if(!course.sample||!banks)return course;
  return applyCourseBanks(course,banks);
}
