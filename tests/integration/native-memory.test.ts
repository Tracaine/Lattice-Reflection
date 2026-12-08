import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { CompanionStore } from "../../packages/storage";
import { recallEpisodes } from "../../packages/core/memory";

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
