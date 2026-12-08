import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import seed from "../../../examples/mock-configuration.json";
import type { SeedConfiguration } from "../../../packages/contracts/management";
import type { Welcome } from "../../../packages/contracts/companion";
import { CompanionStore, StorageConflict } from "../../../packages/storage";
import { directBackend, mockRoute } from "../../../packages/inference/adapters/compatible";
import { builtinMock } from "../../../packages/session-backends/builtin";
import { speakWindows } from "../../../packages/speech/adapters/windows";
import { openAISpeech } from "../../../packages/speech/adapters/openai";
import type { ProviderSlot } from "../../../packages/contracts/credentials";
import { MockSession } from "../../../packages/core/session";
import { compatibleBaseUrl } from "../../../packages/inference/adapters/compatible/url";
import { RouteConfigurationError } from "../../../packages/inference/routing";
import { resolvePreviewRoute } from "./main/preview-route";
import { previewLog } from "./main/preview-log";

const config = seed as SeedConfiguration;
const path = process.argv[2];
if (!path) throw new Error("Database location missing");
mkdirSync(dirname(path), { recursive: true });
const store = new CompanionStore(path);
const channel = config.channels.find(channel => channel.kind === "desktop");
const firstProfile = config.characters[0];
if (!channel || !firstProfile) throw new Error("Desktop seed incomplete");
config.characters.forEach((character, index) => {
  if(store.lastConversation(character.id))return;
  const id = `10000000-0000-4000-8000-${String(71 + index).padStart(12, "0")}`;
  store.seed(character,{id,channelId:channel.id,title:character.name});
});
const profile=store.listProfiles().find(item=>item.id===store.lastCharacter())??firstProfile;
const conversationId=store.lastConversation(profile.id);
if(!conversationId)throw new Error("Offline conversation seed incomplete");
const logPath = join(dirname(path), "preview-diagnostics.jsonl");
previewLog(logPath, "broker.started");
const resolved = resolvePreviewRoute(config, mockRoute, 1, profile.id, channel.id);
const routeSchema = z.strictObject({
  kind:z.enum(["mock","openai","openrouter","lmstudio","compatible"]), model:z.string().trim().max(200),
  port:z.number().int().min(1).max(65535), buffered:z.boolean(), speech:z.boolean(), localVoice:z.boolean().optional(), voice:z.string().regex(/^[a-z0-9_-]{1,80}$/i),
  maxOutputTokens:z.number().int().min(1).max(32768).optional(),contextWindowTokens:z.number().int().min(512).max(262144).optional(),
  historyMessages:z.number().int().min(0).max(98).optional(),temperature:z.number().min(0).max(2).optional(),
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
  z.strictObject({op:z.literal("character.create"),name:z.string().trim().min(1).max(80)}),
  z.strictObject({op:z.literal("connection.put"),slot:z.enum(["lmstudio","compatible"]),
    expectedRevision:z.number().int().min(0),baseUrl:z.string().max(512),bearer:z.boolean()}),
  z.strictObject({op:z.literal("conversations.search"), characterId:id, query:z.string().max(200)}),
  z.strictObject({op:z.literal("conversation.new"), conversationId:id}),
  z.strictObject({op:z.literal("conversation.select"), conversationId:id, targetId:id}),
  z.strictObject({op:z.literal("conversation.delete"), conversationId:id, confirm:z.literal(true)}),
  z.strictObject({op:z.literal("conversation.versions"), conversationId:id, before:z.number().int().positive()}),
  z.strictObject({op:z.literal("profile"), characterId:id, expectedRevision:z.number().int().positive(), name:z.string().trim().min(1).max(80), biography:z.string().max(6000), instructions:z.string().max(12000), settings:routeSchema}),
  z.strictObject({op:z.literal("memory.put"), id:id, text:z.string().trim().min(1).max(2000)}),
  z.strictObject({op:z.literal("memory.delete"), id:id}),
  z.strictObject({op:z.literal("history"), query:z.string().max(200), before:z.number().int().positive()}),
  z.strictObject({op:z.literal("speech"), messageId:id, requestId:id}),
  z.strictObject({op:z.literal("speech.test"), requestId:id}),
  z.strictObject({op:z.literal("speech.cancel"), requestId:id}),
  z.strictObject({op:z.literal("transcribe"), requestId:id, pcm:z.instanceof(ArrayBuffer)}),
]);
const scopeFor = (characterId:string, conversationId:string) => ({
  characterId, conversationId, channelId:channel.id, avatarId:store.getProfile(characterId).avatarId,
});
const envKeys:Partial<Record<ProviderSlot,string>> = {
  openai:"OPENAI_API_KEY",openrouter:"OPENROUTER_API_KEY",lmstudio:"LM_STUDIO_API_KEY",speech:"OPENAI_SPEECH_API_KEY",
};
const keyRequests=new Map<string,(value?:string,error?:boolean)=>void>();
const providerKey = (slot:ProviderSlot,scope?:string) => new Promise<string|undefined>((resolve,reject)=>{
  const id=randomUUID();
  const finish=(value?:string,error?:boolean)=>{
    clearTimeout(timer);keyRequests.delete(id);
    if(error)reject(new Error("Could not unlock the saved provider key."));
    else {const env=envKeys[slot];resolve(value??(!scope&&env?process.env[env]:undefined));}
  };
  const timer=setTimeout(()=>finish(undefined,true),5000);
  keyRequests.set(id,finish);
  process.parentPort.postMessage({type:"credentials.resolve",id,slot,scope});
});
const hello = z.strictObject({
  protocol: z.literal("companion"), supportedVersions: z.tuple([z.literal(1)]),
  clientId: z.uuidv4(), role: z.literal("owner_ui"),
});
type ClientPort = Electron.MessagePortMain;
const clients = new Set<ClientPort>();
const broadcast = (value:unknown) => { for (const port of clients) port.postMessage(value); };
const session = new MockSession(store, {
  ...scopeFor(profile.id,conversationId),
}, resolved, message => {
  if (message.kind === "system.problem") previewLog(logPath, "dialogue.failed", message.body.code, message.body.diagnosticId);
  broadcast(message);
  if(message.kind==="turn.finished")management();
}, id => {
  const settings=routeFor(id);
  const configured=store.listConnections().find(connection=>connection.slot===settings.kind);
  if(settings.kind==="compatible"&&!configured)throw new RouteConfigurationError("missing_route","Save the compatible API base under Provider connections.");
  const route={...settings,...configured?{baseUrl:configured.baseUrl,bearer:configured.bearer}:{}};
  const selected=resolvePreviewRoute(config,route,store.getProfile(id).revision,id,channel.id,configured?.revision);
  const kind=settings.kind;
  if(kind==="mock")return {backend:builtinMock(selected),selection:selected,historyMessages:settings.historyMessages??20};
  const address=selected.connection.baseUrl;
  const key = configured ? configured.bearer && address ? ()=>providerKey(kind,address) : undefined : ()=>providerKey(kind);
  const backend=directBackend({...route,model:selected.profile.modelId,buffered:!selected.profile.capabilities.streaming,
    maxOutputTokens:selected.parameters.maxOutputTokens,contextWindowTokens:selected.profile.capabilities.contextWindowTokens},key);
  return {backend,selection:selected,historyMessages:settings.historyMessages??20};
});
let media: {id:string;controller:AbortController} | null = null;
const mediaCancel = () => { media?.controller.abort(); media = null; };
const management = () => {
  const selected = session.selected;
  broadcast({ type:"desktop.state", profiles: store.listProfiles(),connections:store.listConnections(),
    settings:routeFor(selected), memories:store.memories(selected), selected,
    conversationId:session.conversationId,conversations:store.listConversations(selected) });
};
const manage = async (value:unknown, post:(value:unknown)=>void, surface:string) => {
  const parsed = op.safeParse(value);
  if (!parsed.success) { post({type:"desktop.error",message:"Invalid settings or request."}); return; }
  const cmd = parsed.data;
  if (surface === "chat" && (cmd.op === "speech" || cmd.op === "speech.test" || cmd.op === "visual.simulate")) return;
  if (surface === "avatar" && cmd.op === "transcribe") return;
  const current = scopeFor(session.selected,session.conversationId);
  if (cmd.op === "load") { management(); return; }
  if (cmd.op === "visual.simulate") { session.simulateChannel(cmd.event); return; }
  if(cmd.op==="character.create"){
    if(session.running){post({type:"desktop.error",message:"Stop the active reply before creating a character."});return;}
    const created=store.createCharacter(cmd.name,channel.id);
    mediaCancel();
    session.select(scopeFor(created.profile.id,created.conversationId),management);
    previewLog(logPath,"character.changed","created");
    return;
  }
  if(cmd.op==="connection.put"){
    try {
      const baseUrl=compatibleBaseUrl(cmd.baseUrl,cmd.slot==="lmstudio");
      store.saveConnection(cmd.slot,cmd.expectedRevision,baseUrl,cmd.bearer);
    }catch(error){
      post({type:"desktop.error",message:error instanceof Error && !(error as NodeJS.ErrnoException).code ? error.message:"Could not save the provider connection."});return;
    }
    previewLog(logPath,"provider.configured",cmd.slot);
    management();return;
  }
  if (cmd.op === "select") {
    const target=store.getProfile(cmd.characterId);
    const id=store.lastConversation(target.id);
    if(!id)throw new Error("Conversation unavailable.");
    mediaCancel();
    session.select(scopeFor(target.id,id),()=>{store.selectConversation(target.id,id);management();});return;
  }
  if(cmd.op==="conversations.search"){
    if(cmd.characterId!==current.characterId)return;
    post({type:"desktop.conversations",characterId:current.characterId,query:cmd.query,
      matches:store.listConversations(current.characterId,cmd.query)});return;
  }
  if(cmd.op==="conversation.versions"){
    if(cmd.conversationId!==current.conversationId)return;
    let units=0;
    const rows=store.archivedMessages(current.characterId,current.conversationId,cmd.before).filter(row=>(units+=row.text.length)<=65000);
    post({type:"desktop.versions",conversationId:current.conversationId,rows,next:rows.at(-1)?.cursor??null});return;
  }
  if(cmd.op==="conversation.new"||cmd.op==="conversation.select"||cmd.op==="conversation.delete"){
    if(cmd.conversationId!==current.conversationId||session.running){
      post({type:"desktop.error",message:"Wait for the active reply, or press Stop, before switching conversations."});return;
    }
    let next=current.conversationId;
    try {
      if(cmd.op==="conversation.new")next=store.newConversation(current.characterId,current.conversationId);
      if(cmd.op==="conversation.select"){next=cmd.targetId;store.selectConversation(current.characterId,next);}
      if(cmd.op==="conversation.delete")next=store.deleteConversation(current.characterId,current.conversationId);
    }catch{
      post({type:"desktop.error",message:"Could not change conversations. Your current chat was kept."});return;
    }
    if(next!==current.conversationId)mediaCancel();
    session.select(scopeFor(current.characterId,next),management);
    previewLog(logPath,"conversation.changed",cmd.op.replace("conversation.",""));
    return;
  }
  if (cmd.op === "profile") {
    if (cmd.settings.kind!=="mock" && !cmd.settings.model) {post({type:"desktop.error",message:"Enter an exact model ID."});return;}
    if((cmd.settings.maxOutputTokens??1024)>=(cmd.settings.contextWindowTokens??8192)){
      post({type:"desktop.error",message:"Output limit must be smaller than the context window."});return;
    }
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
  if (cmd.op === "speech" || cmd.op === "speech.test" || cmd.op === "transcribe") {
    const settings = routeFor(current.characterId);
    const useWindows = cmd.op === "speech.test" || cmd.op === "speech" && "localVoice" in settings && settings.localVoice === true;
    if (!settings.speech && !useWindows) {
      post({type:"desktop.media.error",requestId:cmd.requestId,message:"Enable speech for this character first."}); return;
    }
    mediaCancel();
    const controller = new AbortController();
    media = {id:cmd.requestId,controller};
    const signal=controller.signal;
    try {
      if (useWindows) {
        let text = "Hello, Bill. This is my Windows voice. Can you hear me?";
        if (cmd.op === "speech") {
          const message = store.history(current.characterId, current.conversationId, 5).find(m => m.id === cmd.messageId);
          if (message?.role !== "assistant" || message.status !== "complete" || !message.text) throw Error("Speech requires a completed reply.");
          text = message.text;
        }
        const pcm = await speakWindows(text, signal);
        if (!signal.aborted) post({type:"desktop.pcm",requestId:cmd.requestId,pcm});
        return;
      }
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
      if(!signal.aborted) {
        previewLog(logPath, "speech.failed", useWindows ? "windows_voice" : "openai_speech");
        post({type:"desktop.media.error",requestId:cmd.requestId,
          message:error instanceof Error&&error.name==="Error"?error.message:"Speech request failed."});
      }
    } finally { if (media?.id===cmd.requestId) media=null; }
    return;
  }
  management();
};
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
  const surface = event.data?.surface;
  if (event.data?.type !== "connect" || !port || !["avatar","chat","combined"].includes(surface)) return;
  let ready = false;
  let closed = false;
  const post = (value:unknown) => { if (!closed) port.postMessage(value); };
  port.on("close", () => { closed = true; clients.delete(port); });
  port.on("message", message => {
    if (ready) {
      if (message.data?.type === "desktop.management") {
        void manage(message.data.body, post, surface).catch(() => {
          previewLog(logPath, "desktop.request_failed");
          post({type:"desktop.error",message:"The requested local operation could not be completed."});
        });
      } else if (message.data?.kind === "visual.report") { if (surface !== "chat") session.visualReport(message.data); }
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
    clients.add(port);
    session.snapshot();
    management();
  });
  port.start();
});
