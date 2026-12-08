import type { SavedEpisode } from "../../contracts/common";

const ignored = new Set("about after again also been before being could didn doesn does from have haven into just like more most much only said same should some than that them then there these they thing this those through very want was were what when where which while will with would you your".split(" "));
const terms=(text:string)=>new Set((text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[]).filter(word=>!ignored.has(word)));

/** Reviewed observations only. Prefer rare shared terms; never fill a quota with weak matches. */
export function recallEpisodes(query:string,episodes:SavedEpisode[]):SavedEpisode[]{
  const wanted=terms(query);
  if(!wanted.size)return [];
  const eligible=episodes.filter(episode=>episode.sourceCurrent);
  const indexed=eligible.map(episode=>({episode,tokens:terms(episode.text)}));
  const weights=new Map([...wanted].map(target=>[target,1/indexed.filter(row=>row.tokens.has(target)).length]));
  return indexed.map(({episode,tokens})=>({episode,score:[...wanted].reduce((sum,word)=>sum+(tokens.has(word)?weights.get(word)!:0),0)}))
    .filter(row=>row.score>0).sort((a,b)=>b.score-a.score||b.episode.createdAtMs-a.episode.createdAtMs).slice(0,3).map(row=>row.episode);
}
