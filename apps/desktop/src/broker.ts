import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import seed from "../../../examples/mock-configuration.json";
import type { SeedConfiguration } from "../../../packages/contracts/management";
import type { ResolvedBinding } from "../../../packages/contracts/inference";
import type { Welcome } from "../../../packages/contracts/companion";
import { CompanionStore } from "../../../packages/storage";
import { directBackend, mockRoute } from "../../../packages/inference/adapters/compatible";
import { builtinMock } from "../../../packages/session-backends/builtin";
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
  z.strictObject({op:z.literal("select"), characterId:id}),
  z.strictObject({op:z.literal("profile"), name:z.string().trim().min(1).max(80), biography:z.string().max(6000), instructions:z.string().max(12000), settings:routeSchema}),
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
const wav = (pcm: ArrayBuffer) => {
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(pcm.byteLength+36,4); header.write("WAVEfmt ",8);
  header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22);
  header.writeUInt32LE(24000,24); header.writeUInt32LE(48000,28); header.writeUInt16LE(2,32); header.writeUInt16LE(16,34);
  header.write("data",36); header.writeUInt32LE(pcm.byteLength,40);
  return Buffer.concat([header,Buffer.from(pcm)]);
};
const hello = z.strictObject({
  protocol: z.literal("companion"), supportedVersions: z.tuple([z.literal(1)]),
  clientId: z.uuidv4(), role: z.literal("owner_ui"),
});
process.parentPort.on("message", event => {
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
    const key = settings.kind === "openai" ? process.env.OPENAI_API_KEY : settings.kind === "openrouter" ?
      process.env.OPENROUTER_API_KEY : process.env.LM_STUDIO_API_KEY;
    return {backend: settings.kind === "mock" ? builtinMock(resolved) : directBackend(settings, key),
      modelId:settings.kind === "mock" ? resolved.profile.modelId : settings.model};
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
    if (cmd.op === "select") {
      const index = config.characters.findIndex(item=>item.id===cmd.characterId);
      if (index < 0) throw new Error("Unknown character.");
      if (session.running) throw new Error("Stop the current reply first.");
      mediaCancel();
      session.select(scopeAt(index));
    }
    if (cmd.op === "profile") {
      if (cmd.settings.kind!=="mock" && !cmd.settings.model) throw new Error("Enter an exact model ID.");
      store.saveProfile(current.characterId,{name:cmd.name,biography:cmd.biography,instructions:cmd.instructions});
      store.setRoute(current.characterId,JSON.stringify(cmd.settings));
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
      if (!settings.speech || !process.env.OPENAI_SPEECH_API_KEY) {
        post({type:"desktop.media.error",requestId:cmd.requestId,message:"Enable OpenAI speech and launch with OPENAI_SPEECH_API_KEY to use real speech."}); return;
      }
      mediaCancel();
      const controller = new AbortController();
      media = {id:cmd.requestId,controller};
      const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(45000)]);
      const headers = { Authorization:"Bearer "+process.env.OPENAI_SPEECH_API_KEY };
      try {
        if (cmd.op === "speech") {
          const message = store.history(current.characterId,current.conversationId,5).find(m=>m.id===cmd.messageId);
          if (message?.role!=="assistant" || message.status!=="complete" || !message.text) throw new Error("Speech requires a completed reply.");
          if (message.text.length > 4000) throw new Error("Reply is too long for the speech profile.");
          const response = await fetch("https://api.openai.com/v1/audio/speech",{method:"POST",redirect:"error",signal,headers:{...headers,"Content-Type":"application/json"},
            body:JSON.stringify({model:"gpt-4o-mini-tts",voice:settings.voice,input:message.text,response_format:"pcm"})});
          if (!response.ok || !response.body) throw new Error("Speech provider HTTP "+response.status+".");
          let size=0;
          const parts:Uint8Array[]=[];
          const reader = response.body.getReader();
          try {
            while (true) { const p=await reader.read(); if(p.done) break; size+=p.value.length; if(size>5_760_000) throw new Error("Speech exceeded two minutes."); parts.push(p.value); }
          } finally { void reader.cancel().catch(()=>{}); reader.releaseLock(); }
          if (!size || size%2) throw new Error("Speech response was not valid 24 kHz PCM.");
          const pcm = new Uint8Array(size); let at=0; for(const part of parts){pcm.set(part,at);at+=part.length;}
          if (!signal.aborted) post({type:"desktop.pcm",requestId:cmd.requestId,pcm:pcm.buffer});
        } else {
          if (!cmd.pcm.byteLength || cmd.pcm.byteLength>1_440_000 || cmd.pcm.byteLength%2) throw new Error("Record up to 30 seconds.");
          const form = new FormData();
          form.append("model","gpt-4o-mini-transcribe");
          form.append("file",new Blob([new Uint8Array(wav(cmd.pcm))],{type:"audio/wav"}),"capture.wav");
          const response = await fetch("https://api.openai.com/v1/audio/transcriptions",{method:"POST",redirect:"error",signal,headers,body:form});
          if (!response.ok) throw new Error("Transcription provider HTTP "+response.status+".");
          const result = await response.json() as {text?:unknown};
          if (typeof result.text!=="string" || !result.text.trim()) throw new Error("No words detected.");
          if (!signal.aborted) post({type:"desktop.transcript",requestId:cmd.requestId,text:result.text.slice(0,16000)});
        }
      } catch (error) {
        if (!controller.signal.aborted) post({type:"desktop.media.error",requestId:cmd.requestId,
          message:signal.aborted?"Speech request timed out.":error instanceof Error?error.message:"Speech request failed."});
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
      } else void session.receive(message.data);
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
