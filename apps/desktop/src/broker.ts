import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import seed from "../../../examples/mock-configuration.json";
import type { SeedConfiguration } from "../../../packages/contracts/management";
import type { ResolvedBinding } from "../../../packages/contracts/inference";
import type { Welcome } from "../../../packages/contracts/companion";
import { CompanionStore, StorageConflict } from "../../../packages/storage";
import { directBackend, mockRoute } from "../../../packages/inference/adapters/compatible";
import { builtinMock } from "../../../packages/session-backends/builtin";
import { openAISpeech } from "../../../packages/speech/adapters/openai";
import type { ProviderSlot } from "../../../packages/contracts/credentials";
import { MockSession } from "../../../packages/core/session";

const config = seed as SeedConfiguration;
const path = process.argv[2];
if (!path) throw new Error("Database location missing");
mkdirSync(dirname(path), { recursive: true });
const store = new CompanionStore(path);
const channel = config.channels.find(channel => channel.kind === "desktop");
const profile = config.characters[0];
if (!channel || !profile) throw new Error("Desktop seed incomplete");
const conversations = config.characters.map((character, index) => {
  const id = `10000000-0000-4000-8000-${String(71 + index).padStart(12, "0")}`;
  const conversation = { id, channelId: channel.id, title: character.name };
  store.seed(character, conversation);
  return conversation;
});
const conversation = conversations[0];
const route = config.routeBindings.find(route => route.scope.kind === "application" && route.role === "dialogue");
const binding = route?.binding;
const model = config.modelProfiles.find(profile => binding?.mode === "model" && profile.id === binding.profileId);
const connection = config.connections.find(connection => connection.id === model?.connectionId && connection.kind === "mock");
if (!conversation || !profile || !route || binding?.mode !== "model" || !model || !connection) throw new Error("Offline seed incomplete");

const resolved: ResolvedBinding = {
  selectionId: randomUUID(), role: "dialogue", sourceScope: route.scope, sourceRouteId: route.id,
  sourceRouteRevision: route.revision, connection, profile: model, parameters: binding, resolvedAtMs: Date.now(),
};
const routeSchema = z.strictObject({
  kind:z.enum(["mock","openai","openrouter","lmstudio"]), model:z.string().trim().max(200),
  port:z.number().int().min(1).max(65535), buffered:z.boolean(), speech:z.boolean(), voice:z.string().regex(/^[a-z0-9_-]{1,40}$/i),
});
const defaultSettings = {...mockRoute, speech:false, voice:"alloy"};
const routeFor = (id: string) => {
  const stored = store.route(id);
  return stored ? routeSchema.parse(JSON.parse(stored)) : defaultSettings;
};
const id = z.uuidv4();
const op = z.discriminatedUnion("op", [
  z.strictObject({op:z.literal("load")}),
  z.strictObject({op:z.literal("visual.simulate"), event:z.enum(["connected","incoming","reply_processing","reply_sent"])}),
  z.strictObject({op:z.literal("select"), characterId:id}),
  z.strictObject({op:z.literal("profile"), characterId:id, expectedRevision:z.number().int().positive(), name:z.string().trim().min(1).max(80), biography:z.string().max(6000), instructions:z.string().max(12000), settings:routeSchema}),
  z.strictObject({op:z.literal("memory.put"), id:id, text:z.string().trim().min(1).max(2000)}),
  z.strictObject({op:z.literal("memory.delete"), id:id}),
  z.strictObject({op:z.literal("history"), query:z.string().max(200), before:z.number().int().positive()}),
  z.strictObject({op:z.literal("speech"), messageId:id, requestId:id}),
  z.strictObject({op:z.literal("speech.cancel"), requestId:id}),
  z.strictObject({op:z.literal("transcribe"), requestId:id, pcm:z.instanceof(ArrayBuffer)}),
]);
const scopeAt = (index: number) => ({
  characterId:config.characters[index]!.id, conversationId:conversations[index]!.id, channelId:channel.id,
  avatarId:store.getProfile(config.characters[index]!.id).avatarId,
});
const envKeys:Record<ProviderSlot,string> = {
  openai:"OPENAI_API_KEY",openrouter:"OPENROUTER_API_KEY",lmstudio:"LM_STUDIO_API_KEY",speech:"OPENAI_SPEECH_API_KEY",
};
const keyRequests=new Map<string,(value?:string,error?:boolean)=>void>();
const providerKey = (slot:ProviderSlot) => new Promise<string|undefined>((resolve,reject)=>{
  const id=randomUUID();
  const finish=(value?:string,error?:boolean)=>{
    clearTimeout(timer);keyRequests.delete(id);
    if(error)reject(new Error("Could not unlock the saved provider key."));
    else resolve(value??process.env[envKeys[slot]]);
  };
  const timer=setTimeout(()=>finish(undefined,true),5000);
  keyRequests.set(id,finish);
  process.parentPort.postMessage({type:"credentials.resolve",id,slot});
});
const hello = z.strictObject({
  protocol: z.literal("companion"), supportedVersions: z.tuple([z.literal(1)]),
  clientId: z.uuidv4(), role: z.literal("owner_ui"),
});
process.parentPort.on("message", event => {
  if(event.data?.type==="credentials.resolved" && typeof event.data.id==="string") {
    const value=event.data.value;
    keyRequests.get(event.data.id)?.(typeof value==="string"?value:undefined,event.data.error===true);
    return;
  }
  if (event.data?.type === "owner.backup" && typeof event.data.path === "string" && typeof event.data.id === "string") {
    const {path,id}=event.data as {path:string;id:string};
    void store.backup(path).then(()=>process.parentPort.postMessage({type:"owner.backup.result",id,ok:true}))
      .catch(()=>process.parentPort.postMessage({type:"owner.backup.result",id,ok:false}));
    return;
  }
  const port = event.ports[0];
  if (event.data !== "connect" || !port) return;
  const session = new MockSession(store, {
    characterId: profile.id, conversationId: conversation.id, channelId: conversation.channelId, avatarId: profile.avatarId,
  }, resolved, message => { if (!closed) port.postMessage(message); }, id => {
    const settings = routeFor(id);
    const kind=settings.kind;
    return {backend:kind==="mock"?builtinMock(resolved):directBackend(settings,()=>providerKey(kind)),
      modelId:kind==="mock"?resolved.profile.modelId:settings.model};
  });
  let closed = false;
  let media: {id:string;controller:AbortController} | null = null;
  const mediaCancel = () => { media?.controller.abort(); media = null; };
  port.on("close", () => { closed = true; mediaCancel(); session.disconnect(); });
  const post = (value:unknown) => { if (!closed) port.postMessage(value); };
  const management = () => {
    const selected = session.selected;
    post({ type:"desktop.state", profiles: config.characters.map(item=>store.getProfile(item.id)),
      settings:routeFor(selected), memories:store.memories(selected), selected });
  };
  const manage = async (value:unknown) => {
    const parsed = op.safeParse(value);
    if (!parsed.success) { post({type:"desktop.error",message:"Invalid settings or request."}); return; }
    const cmd = parsed.data;
    const charIndex = config.characters.findIndex(item=>item.id===session.selected);
    const current = scopeAt(charIndex);
    if (cmd.op === "load") { management(); return; }
    if (cmd.op === "visual.simulate") { session.simulateChannel(cmd.event); return; }
    if (cmd.op === "select") {
      const index = config.characters.findIndex(item=>item.id===cmd.characterId);
      if (index < 0) throw new Error("Unknown character.");
      if (session.running) throw new Error("Stop the current reply first.");
      mediaCancel();
      session.select(scopeAt(index));
    }
    if (cmd.op === "profile") {
      if (cmd.settings.kind!=="mock" && !cmd.settings.model) throw new Error("Enter an exact model ID.");
      try {
        if (cmd.characterId !== current.characterId) throw new StorageConflict("You switched characters before saving.");
        store.saveDesktopProfile(cmd.characterId,cmd.expectedRevision,
          {name:cmd.name,biography:cmd.biography,instructions:cmd.instructions},JSON.stringify(cmd.settings));
      } catch (error) {
        if (!(error instanceof StorageConflict)) throw error;
        post({type:"desktop.profile.conflict",message:error.message}); return;
      }
    }
    if (cmd.op === "memory.put") store.putMemory(current.characterId,cmd.id,cmd.text);
    if (cmd.op === "memory.delete") store.deleteMemory(current.characterId,cmd.id);
    if (cmd.op === "history") {
      const hits = store.searchHistory(current.characterId,current.conversationId,cmd.query,cmd.before);
      // Keep one management response bounded, even when individual messages are long.
      let size = 0; const page = hits.slice().reverse().filter(entry => (size += entry.text.length) <= 65000).reverse();
      post({type:"desktop.history",hits:page,next:page[0]?.ordinal ?? null}); return;
    }
    if (cmd.op === "speech.cancel") { if(media?.id===cmd.requestId) mediaCancel(); return; }
    if (cmd.op === "speech" || cmd.op === "transcribe") {
      const settings = routeFor(current.characterId);
      if (!settings.speech) {
        post({type:"desktop.media.error",requestId:cmd.requestId,message:"Enable independent speech for this character first."}); return;
      }
      mediaCancel();
      const controller = new AbortController();
      media = {id:cmd.requestId,controller};
      const signal=controller.signal;
      try {
        const key=await providerKey("speech");
        if(signal.aborted)return;
        if(!key)throw Error("Add a key for OpenAI speech under Provider keys.");
        const provider=openAISpeech({key,voice:settings.voice});
        if (cmd.op==="speech") {
          const message=store.history(current.characterId,current.conversationId,5).find(m=>m.id===cmd.messageId);
          if(message?.role!=="assistant"||message.status!=="complete"||!message.text)throw Error("Speech requires a completed reply.");
          const parts:ArrayBuffer[]=[];
          let size=0,finished=false;
          for await (const event of provider.synthesize({utteranceId:cmd.requestId,segmentId:cmd.requestId,text:message.text,voiceBindingId:cmd.requestId},signal)){
            if(signal.aborted)return;
            if(event.kind==="failed")throw Error(event.error.message);
            if(event.kind==="finished")finished=true;
            if(event.kind==="audio"){parts.push(event.pcm);size+=event.pcm.byteLength;}
          }
          if(!signal.aborted&&finished){
            const pcm=new Uint8Array(size);let at=0;
            for(const part of parts){pcm.set(new Uint8Array(part),at);at+=part.byteLength;}
            post({type:"desktop.pcm",requestId:cmd.requestId,pcm:pcm.buffer});
          }
        } else {
          const result=await provider.transcribe({captureId:cmd.requestId,pcm:cmd.pcm,sampleRate:24000,channels:1,language:null},signal);
          if(!signal.aborted)post({type:"desktop.transcript",requestId:cmd.requestId,text:result.text});
        }
      } catch (error) {
        if(!signal.aborted)post({type:"desktop.media.error",requestId:cmd.requestId,
          message:error instanceof Error&&error.name==="Error"?error.message:"Speech request failed."});
      } finally { if (media?.id===cmd.requestId) media=null; }
      return;
    }
    management();
  };
  let ready = false;
  port.on("message", message => {
    if (ready) {
      if (message.data?.type === "desktop.management") {
        void manage(message.data.body).catch(() => post({type:"desktop.error",message:"The requested local operation could not be completed."}));
      } else if (message.data?.kind === "visual.report") session.visualReport(message.data);
      else void session.receive(message.data);
      return;
    }
    const result = hello.safeParse(message.data);
    if (!result.success) { port.close(); return; }
    ready = true;
    const welcome: Welcome = {
      protocol: "companion", version: 1, sessionId: session.sessionId,
      clientId: result.data.clientId, heartbeatMs: 500, maximumControlBytes: 262144,
    };
    port.postMessage(welcome);
    session.snapshot();
    management();
  });
  port.start();
});
