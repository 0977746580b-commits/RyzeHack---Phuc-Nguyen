import {maskGlossaryTerm} from '../shared/glossary-text.js';

// An explicitly labeled, local illustration. It is never used by real lookups or saved reviews.
const rows=[
  ['資本','Capital','Equipment used to produce goods, such as the bakery’s oven.','In this example, capital is a productive asset, not a capital city or simply cash.','このパン屋では、パンを焼くオーブンを生産に使う資本として扱います。'],
  ['固定費','Fixed costs','Costs that do not change when the bakery bakes a different number of loaves in this period.','The rent is fixed over the period in the example; it is not a cost per loaf.','一か月の家賃は、生産したパンの数にかかわらず同じなので固定費です。'],
  ['変動費','Variable costs','Costs that change with production, such as the total amount spent on flour.','Using more flour for more loaves increases the total variable cost in this example.','パンを多く焼くと小麦粉を多く使うため、小麦粉の費用は変動費です。'],
];
const ref='Bakery economics · Example notes';
const glossary=rows.map(([term,equivalent,meaning,explanation,originalContext],i)=>({id:`example-${i}`,term,equivalent,meaning,explanation,originalContext,
  originalLanguage:'Japanese',sense:'academic',relatedTerms:[],conceptIds:[],status:'Need practice',reviewCount:0,lastReviewed:null,savedAt:0,
  source:{title:'Bakery economics',ref,materialId:null,sectionId:'example-reading',segmentId:`example-reading:${i}`,paragraphIndex:i,offset:originalContext.indexOf(term),excerptStart:0}}));
export const glossaryExample={id:'glossary-example',name:'Bakery economics',subject:'Microeconomics',preferred:'English',target:'Japanese',concepts:[],glossary,
  sections:[{id:'example-reading',ref,paragraphs:glossary.map(e=>({original:e.originalContext,ref}))}]};
export function exampleExercises(){
  const [capital,fixed,variable]=glossary;
  return [{kind:'meaning',entry:capital,options:[fixed,capital,variable]},
    {kind:'cloze',entry:variable,mask:maskGlossaryTerm(variable.originalContext,variable.term)}];
}
