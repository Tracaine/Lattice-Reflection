import type { SavedEpisode } from "../../contracts/common";

const ignored = new Set(
  ("about after again all also and any are back been before being but can could day did didn " +
    "does from get got had has have here how into just know like look looking made make many " +
    "might more most much need new not now off one only our out over put really said same see " +
    "should some tell than that the them then there these they thing this those through time too " +
    "use very want was way well were what when where which while who why will with would yes yet you your " +
    "left found bought stored picked went tried played monday tuesday wednesday thursday friday saturday sunday today yesterday")
    .split(" "),
);

function terms(text:string):Set<string>{
  const words = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return new Set(words
    .filter(word=>!ignored.has(word))
    .map(word=>word.length>4&&word.endsWith("s")&&!word.endsWith("ss")?word.slice(0,-1):word));
}

// A small local vocabulary for indirect callbacks. Groups are evidence, never facts.
const related = [
  ["compass","navigation","gps","wayfinding"],
  ["telescope","stargazing","astronomy","observing","binocular"],
  ["walk","hike","hiking","trail","trek"],
  ["rain","rainy","drizzle","downpour"],
  ["bike","bicycle","cycling","pedal"],
  ["bake","baking","oven","pastry"],
  ["garden","gardening","seedling","horticulture"],
  ["cook","cooking","recipe","stovetop"],
  ["book","novel","paperback","ebook"],
].map(group=>new Set(group));

const fictional = /\b(?:role[\s-]?play(?:ing)?|in[\s-]character|out[\s-]of[\s-]character|my character|fictional|pretend|imagine (?:that|we|you|I)|in (?:the|our|this) (?:story|scene|campaign|game)|as the narrator|we roll initiative)\b|(?:^|\n)\s*(?:\*[^*\n]+\*|OOC:)/i;

export function isFictionalTurn(text:string):boolean{
  return fictional.test(text);
}

/**
 * Save a plainly stated past event verbatim, not a summary or an inferred preference.
 * This intentionally favors missing a candidate over saving ambiguous material.
 */
export function extractEpisode(text:string):string|undefined{
  if(!text.isWellFormed()||text.length>800||isFictionalTurn(text))return;
  if(/https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b(?:password|secret|api[\s_-]?key|access[\s_-]?token|login|bank account|credit card|patient|diagnosis|address|phone number)\b|[A-Za-z0-9_-]{25,}/i.test(text))return;
  const observations = text.trim().split(/(?<=[.!?])\s+|\n+/);
  return observations.find(sentence=>
    sentence.length>=22&&sentence.length<=280&&
    /^(?:(?:on (?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|today|yesterday|last (?:night|week|month|year)|this (?:morning|afternoon|evening)),?\s+)?I (?:left|stored|placed|bought|picked up|packed|found|lost|replaced|installed|finished|started|fixed|made|cooked|baked|planted|visited|tried|watched|read|played|went|moved|put|learned) \S+/i.test(sentence)&&
    !/[?*"“”\x60]/.test(sentence)&&
    !/\b(?:if|would|could|hypothetically|apparently|maybe|might|dream(?:ed|t)|think I|I feel|I felt|remember to|you (?:must|should|need to|have to)|because (?:I|you|he|she|they) (?:was|were|felt|wanted))\b/i.test(sentence)&&
    terms(sentence).size>=2);
}

/** Historical, source-linked notes with no result on weak or unrelated queries. */
export function recallEpisodes(query:string,episodes:SavedEpisode[]):SavedEpisode[]{
  const wanted=terms(query);
  if(!wanted.size)return [];
  const indexed=episodes.filter(episode=>episode.sourceCurrent).map(episode=>({episode,tokens:terms(episode.text)}));
  const weights=new Map([...wanted].map(target=>[target,1/Math.sqrt(Math.max(1,indexed.filter(row=>row.tokens.has(target)).length))]));
  const topicGroups=related.filter(group=>[...wanted].some(word=>group.has(word)));
  return indexed.map(({episode,tokens})=>{
    const matched=[...wanted].filter(word=>tokens.has(word));
    const direct=matched.reduce((sum,word)=>sum+weights.get(word)!,0);
    const relatedTopic=topicGroups.some(group=>[...tokens].some(word=>group.has(word)&&!wanted.has(word)));
    return {episode,score:direct+(relatedTopic?0.65:0),
      relevant:direct>=0.56||relatedTopic};
  }).filter(row=>row.relevant)
    .sort((a,b)=>b.score-a.score||b.episode.createdAtMs-a.episode.createdAtMs)
    .slice(0,3).map(row=>row.episode);
}
