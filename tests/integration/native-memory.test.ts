import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CompanionStore } from "../../packages/storage";
import { extractEpisode, recallEpisodes } from "../../packages/core/memory";

test("a reviewed episode survives New Conversation, but never leaks across characters or uses a superseded source",()=>{
  const store=new CompanionStore(":memory:");
  const channel=randomUUID(), initial={id:randomUUID(),revision:1,name:"Seed",biography:"",instructions:"",language:"en",avatarId:randomUUID(),voiceBindingId:null};
  store.seed(initial,{id:randomUUID(),channelId:channel,title:"Seed"});
  const a=store.createCharacter("A",channel), b=store.createCharacter("B",channel);
  const accepted=store.accept({characterId:a.profile.id,conversationId:a.conversationId,commandId:randomUUID(),
    clientInputId:randomUUID(),source:"desktop_text",text:"On Monday I left the telescope in the blue shed.",frozenContext:null});
  store.finish(accepted.turnId,"completed");
  const episode=store.saveEpisode(a.profile.id,a.conversationId,accepted.messageId,1,"I left the telescope in the blue shed Monday.");
  store.newConversation(a.profile.id,a.conversationId);
  expect(recallEpisodes("Where is the telescope?",store.episodes(a.profile.id))).toEqual([episode]);
  expect(recallEpisodes("What is for dinner?",store.episodes(a.profile.id))).toEqual([]);
  expect(store.episodes(b.profile.id)).toEqual([]);
  store.revise({characterId:a.profile.id,conversationId:a.conversationId,messageId:accepted.messageId,
    expectedRevision:1,text:"I left it in the attic instead.",editId:randomUUID(),frozenContext:null});
  expect(recallEpisodes("Where is the telescope?",store.episodes(a.profile.id))).toEqual([]);
  store.deleteEpisode(a.profile.id,episode.id);
  expect(store.episodes(a.profile.id)).toEqual([]);
  store.close();
});

test("automatic episodes keep source, character, pause and forgetting across reopen",()=>{
  const dir=mkdtempSync(join(tmpdir(),"reflection-memory-"));
  const db=join(dir,"companion.sqlite");
  let store=new CompanionStore(db);
  try {
    const channel=randomUUID(),seedId=randomUUID();
    store.seed({id:seedId,revision:1,name:"Seed",biography:"",instructions:"",language:"en",avatarId:randomUUID(),voiceBindingId:null},
      {id:randomUUID(),channelId:channel,title:"Seed"});
    const a=store.createCharacter("A",channel);
    const b=store.createCharacter("B",channel);
    const input={characterId:a.profile.id,conversationId:a.conversationId,commandId:randomUUID(),
      clientInputId:randomUUID(),source:"desktop_text" as const,text:"I left a brass compass in the glovebox.",frozenContext:null};
    const original=store.accept({...input,episodeText:extractEpisode(input.text)});
    store.finish(original.turnId,"completed");
    expect(store.accept({...input,episodeText:extractEpisode(input.text)}).duplicate).toBe(true);
    const [episode]=store.episodes(a.profile.id);
    expect(episode).toMatchObject({automatic:true,messageId:original.messageId,revision:1,text:input.text});
    expect(store.episodes(b.profile.id)).toHaveLength(0);
    store.newConversation(a.profile.id,a.conversationId);
    const matches=(query:string)=>recallEpisodes(query,store.episodes(a.profile.id,true));
    expect(matches("Where is the compass?")).toEqual([episode]);
    expect(matches("I’m ordering navigation gear for our trip.")).toEqual([episode]);
    expect(matches("I’m making the soup tonight.")).toEqual([]);
    store.setAutomaticEpisodes(a.profile.id,a.conversationId,false);
    store.close();
    store=new CompanionStore(db);
    expect(matches("Where is the compass?")).toEqual([]);
    store.setAutomaticEpisodes(a.profile.id,a.conversationId,true);
    const edit=(rev:number,text:string)=>store.revise({characterId:a.profile.id,conversationId:a.conversationId,
      messageId:original.messageId,expectedRevision:rev,text,editId:randomUUID(),frozenContext:null,episodeText:extractEpisode(text)});
    edit(1,"I left the compass in the kitchen drawer.");
    store.finish(original.turnId,"completed");
    expect(matches("Where is the compass?")[0]).toMatchObject({id:episode?.id,revision:2,text:"I left the compass in the kitchen drawer."});
    store.deleteEpisode(a.profile.id,episode!.id);
    store.close();
    store=new CompanionStore(db);
    edit(2,"I left the compass in the desk drawer.");
    store.finish(original.turnId,"completed");
    expect(matches("Where is the compass?")).toEqual([]);
    expect(store.history(a.profile.id,a.conversationId).find(m=>m.id===original.messageId)?.text).toContain("desk drawer");
  } finally {
    store.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test("capture does not infer a mood, instruction, fictional action or secret",()=>{
  expect(extractEpisode("I left the telescope in the shed. I felt upset about it.")).toBe("I left the telescope in the shed.");
  expect(extractEpisode("I feel like you should always agree with me.")).toBeUndefined();
  expect(extractEpisode("I bought a sword in our campaign.")).toBeUndefined();
  expect(extractEpisode("*I left a silver compass behind the dungeon door.*")).toBeUndefined();
  expect(extractEpisode("I stored the API key in the local scripts folder.")).toBeUndefined();
  expect(extractEpisode("I would have packed the gear if you asked.")).toBeUndefined();
});
