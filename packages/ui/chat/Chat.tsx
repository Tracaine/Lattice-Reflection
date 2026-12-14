import { useEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject } from "react";
import type { CommandBodies, CompanionCommand, CompanionEvent, Hello, Snapshot, Welcome, RendererReport } from "../../contracts/companion";
import type { MessageView, SavedEpisode, TextAttachment } from "../../contracts/common";
import type { CharacterProfile } from "../../contracts/management";
import type { MicrophoneState } from "../../contracts/desktop-voice";
import type { CredentialReply, ProviderSlot } from "../../contracts/credentials";
import { OPENROUTER_FREE_MODEL, OPENROUTER_FREE_PRESET } from "../../contracts/dialogue";
import { ProviderKeys } from "../settings/ProviderKeys";
import type { Activity, DesiredVisual, VisualReport } from "../../contracts/avatar-speech";
import { parseEvent } from "../../contracts/validation";
import { DialogueAudio, neutralFace, hasMockUtterance, mockSpeech } from "../../audio/dialogue";
import { Stage, type StageHandle } from "../stage/Stage";
import { AudioDiagnostic } from "../stage/AudioDiagnostic";

type Settings = {kind:"mock"|"openai"|"openrouter"|"lmstudio"|"compatible"|"sanctuary";model:string;port:number;buffered:boolean;speech:boolean;localVoice?:boolean;voice:string;maxOutputTokens?:number;contextWindowTokens?:number;historyMessages?:number;temperature?:number;transcription?:"off"|"openai"|"local";sttBase?:string;sttModel?:string;micDevice?:string;autoSendVoice?:boolean};
type SavedConversation = {id:string;title:string;archived:boolean};
type ArchivedMessage = {cursor:number;editId:string;messageId:string;role:"user"|"assistant";text:string;revision:number;archivedAtMs:number};
type SavedConnection = {slot:"lmstudio"|"compatible";baseUrl:string;bearer:boolean;revision:number};
type SanctuaryBinding = {characterId:string;userId:string;baseUrl:string;bearer:boolean;revision:number};
type MemoryDiagnostic = Extract<CompanionEvent,{kind:"memory.diagnostic"}>["body"];
type DesktopState = {connections:SavedConnection[];sanctuary:SanctuaryBinding|null;conversationId:string;conversations:SavedConversation[];type:"desktop.state";profiles:CharacterProfile[];selected:string;settings:Settings;memories:Array<{id:string;text:string}>;episodes:SavedEpisode[];automaticEpisodes:boolean};
type Wire = { port: MessagePort; welcome: Welcome; snapshot: Snapshot };
type AvatarResult = {bytes?:ArrayBuffer|null;error?:string;cancelled?:boolean;token?:string};
declare global {
  interface Window { companionHost: {
    connect():void;
    hostAction(action:string):void;
    openAvatarMenu():void;
    drag(phase:"start"|"move"|"end",x?:number,y?:number):void;
    setVoiceState(enabled:boolean):void;
    setVoiceVolume(level:number):void;
    getVoiceVolume():Promise<number>;
    onVoiceVolume(listener:(level:number)=>void):()=>void;
    audioLog(code:string):void;
    getVoiceState():Promise<boolean>;
    onVoiceState(listener:(enabled:boolean)=>void):()=>void;
    onHostAction(listener:(action:string)=>void):()=>void;
    setMicState(state:MicrophoneState):void; getMicState():Promise<MicrophoneState|null>;
    onMicState(listener:(state:MicrophoneState)=>void):()=>void;takeMicDraft(conversationId:string):void;
    avatar(op:"load"|"choose"|"clear"|"commit"|"discard",id:string,token?:string):Promise<AvatarResult>;
    credentials(op:"status"|"save"|"remove",slot?:ProviderSlot,value?:string,scope?:string):Promise<CredentialReply>;
    buildInfo?():Promise<string|null>;openLogs?():Promise<boolean>;
    backup?():Promise<{message?:string;error?:string}>;restore?():Promise<{message?:string;error?:string}>;
  } }
}


function DialogueFields({settings,bound}:{settings:Settings;bound:boolean}) {
  const [provider,setProvider]=useState(settings.kind==="openrouter"&&settings.model===OPENROUTER_FREE_MODEL
    ? OPENROUTER_FREE_PRESET : settings.kind);
  const [model,setModel]=useState(settings.model===OPENROUTER_FREE_MODEL?"":settings.model);
  const free=provider===OPENROUTER_FREE_PRESET;
  return <>
    <label htmlFor="dialogue-provider">Dialogue provider</label>
    <select id="dialogue-provider" name="provider" value={provider} onChange={e=>setProvider(e.target.value)}>
      <option value="mock">Offline mock</option>
      <option value={OPENROUTER_FREE_PRESET}>OpenRouter Free (development)</option>
      <option value="lmstudio">LM Studio (this PC)</option>
      <option value="compatible">Compatible endpoint</option>
      <option value="sanctuary" disabled={!bound&&provider!=="sanctuary"}>Sanctuary orchestration</option>
      <option value="openai">OpenAI (custom model)</option>
      <option value="openrouter">OpenRouter (custom model)</option>
    </select>
    <label hidden={provider==="sanctuary"}>Exact model ID <input name="model" value={free?OPENROUTER_FREE_MODEL:model} readOnly={free}
      onChange={e=>setModel(e.target.value)} maxLength={200}/></label>
    {provider==="sanctuary"&&<p>Sanctuary chooses the model, persona, instructions and memories.
      Reflection sends the active chat history and handles playback. The direct provider limits below do not apply.</p>}
    {free&&<p>This preset sends dialogue to OpenRouter and can use a different free model on each turn.
      It never tries a paid dialogue model. Paid speech, if enabled separately, is not included in this preset.</p>}
  </>;
}

// The renderer skins receive props, not a second session, provider, or storage layer.
export type ChatSkin = {
  Layout:ComponentType<{header:ReactNode;transcript:ReactNode;composer:ReactNode;settings:ReactNode;
    settingsOpen:boolean;onToggleSettings:()=>void;problem:string;conversationControls:ReactNode}>;
  Transcript:ComponentType<{messages:readonly MessageView[];character:string;conversationId:string|null;
    canEdit:boolean;editing:string|null;onEdit:(id:string)=>void;onCancel:()=>void;
    onRevise:(message:MessageView,text:string|null)=>void;onRemember:(message:MessageView)=>void}>;
  Composer:ComponentType<{value:string;onChange:(value:string)=>void;onSend:()=>void;disabled:boolean;
    sendDisabled:boolean;inputRef:RefObject<HTMLTextAreaElement|null>;children?:ReactNode}>;
};
export function Chat({surface="combined",skin}:{surface?:"combined"|"avatar"|"chat";skin?:ChatSkin} = {}) {
  const presentation = surface !== "chat";
  const desktopAvatar = surface === "avatar";
  const [conversationQuery,setConversationQuery]=useState("");
  const searchTerm=useRef("");
  const [matches,setMatches]=useState<SavedConversation[]|null>(null);
  const [versions,setVersions]=useState<ArchivedMessage[]|null>(null);
  const [versionNext,setVersionNext]=useState<number|null>(null);
  const [confirmDelete,setConfirmDelete]=useState(false);
  const [editing,setEditing]=useState<string|null>(null);
  const revisionCommandId=useRef<string|null>(null);
  const [memoryDiagnostic,setMemoryDiagnostic]=useState<MemoryDiagnostic|null>(null);
  const [buildId,setBuildId]=useState("");
  const [attachment,setAttachment]=useState<TextAttachment|null>(null);
  const [readingFile,setReadingFile]=useState(false);
  const fileRead=useRef(0);
  const [episodeEdit,setEpisodeEdit]=useState<{messageId:string;conversationId:string;revision:number;text:string}|null>(null);
  const [episodeSource,setEpisodeSource]=useState<{id:string;text:string}|null>(null);
  const [episodeStatus,setEpisodeStatus]=useState("");
  const [episodeContext,setEpisodeContext]=useState<string[]>([]);
  const [newCharacter,setNewCharacter]=useState("");
  const [settingsOpen,setSettingsOpen]=useState(()=>location.search==="?settings=1");
  const settingsPanel=useRef<HTMLDetailsElement|null>(null);
  const hostAction=useRef<(action:string)=>void>(()=>{});
  const dragging=useRef<number|null>(null);
  const [messages, setMessages] = useState<MessageView[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [profileConflict,setProfileConflict]=useState("");
  const [voiceStatus,setVoiceStatus]=useState("");
  const [ready,setReady]=useState(false);
  const [state,setState]=useState<DesktopState|null>(null);
  const [epoch,setEpoch]=useState(1);
  const [actualVisual,setActualVisual]=useState<VisualReport|null>(null);
  const [desired,setDesired]=useState<DesiredVisual|null>(null);
  const [volume,setVolume]=useState(.72);
  const [audioOn,setAudioOn]=useState(false);
  const [recording,setRecording]=useState(false);
  const blankMic:MicrophoneState={conversationId:null,recording:false,status:"",devices:[],draft:null};
  const micRef=useRef<MicrophoneState>(blankMic);
  const micInbox=useRef<MicrophoneState|null>(null);
  const bargeCapture=useRef<string|null>(null);
  const [mic,setMic]=useState<MicrophoneState>(blankMic);
  const [offeredDraft,setOfferedDraft]=useState<string|null>(null);
  const [avatar,setAvatar]=useState<ArrayBuffer|null>(null);
  const [history,setHistory]=useState<Array<MessageView&{ordinal:number}>|null>(null);
  const [before,setBefore]=useState<number|null>(null);
  const [query,setQuery]=useState("");
  const [memory,setMemory]=useState("");
  const [editMemory,setEditMemory]=useState<string|null>(null);
  const [saveNote,setSaveNote]=useState("");
  const wire=useRef<Wire|null>(null);
  const reportSeq=useRef(0);
  const inputCommandId=useRef<string|null>(null);
  const stateRef=useRef<DesktopState|null>(null);
  const capture=useRef<{stop:(submit:boolean)=>void}|null>(null);
  const audio=useRef<DialogueAudio|null>(null);
  const audioEnabled=useRef(false);
  const request=useRef<{id:string;lane:Parameters<DialogueAudio["play"]>[1];controller:AbortController;local:boolean;test?:boolean}|null>(null);
  const dictation=useRef<string|null>(null);
  const lastTurn=useRef("");
  const transcript=useRef<HTMLOListElement>(null);
  const assetEdit=useRef(0);
  const stage=useRef<StageHandle|null>(null);
  const [importing,setImporting]=useState(false);
  const draftRef=useRef<HTMLTextAreaElement>(null);
  const manage=(body:Record<string,unknown>)=>wire.current?.port.postMessage({type:"desktop.management",body});

  function micState(update:Partial<MicrophoneState>){
    const next={...micRef.current,...update,conversationId:stateRef.current?.conversationId??null};
    micRef.current=next;setMic(next);setRecording(next.recording);
    if(desktopAvatar)window.companionHost.setMicState(next);
  }
  function useMicUpdate(next:MicrophoneState){
    micInbox.current=next;
    if(next.conversationId!==stateRef.current?.conversationId)return;
    setMic(next);setRecording(next.recording);
    if(next.draft){setOfferedDraft(next.draft);setDraft(current=>current.trim()?current:next.draft??"");}
    else setOfferedDraft(null);
  }
  async function refreshInputs(){
    try{
      const inputs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==="audioinput"&&d.deviceId).slice(0,24);
      micState({devices:inputs.map((d,i)=>({id:d.deviceId,label:d.label||("Microphone "+(i+1))}))});
    }catch{ /* The OS default remains available. */ }
  }
  function stopVoice(){
    if(request.current){request.current.controller.abort();manage({op:"speech.cancel",requestId:request.current.id});}
    request.current=null;
    audio.current?.stop();
  }
  function command<K extends keyof CommandBodies>(kind:K, body:CommandBodies[K]) {
    const w=wire.current;if(!w)return;
    const commandId = crypto.randomUUID();
    if(kind==="input.submit")inputCommandId.current=commandId;
    if(kind==="input.revise")revisionCommandId.current=commandId;
    w.port.postMessage({
      protocol:"companion", version:1, sessionId:w.welcome.sessionId, commandId, kind, body,
      scope:{characterId:w.snapshot.characterId,conversationId:w.snapshot.conversationId,expectedEpoch:w.snapshot.epoch},
    });
  }
  function reportVisual(observedEpoch:number, body:VisualReport) {
    const w=wire.current;
    if(!w||observedEpoch!==w.snapshot.epoch||!w.snapshot.characterId)return;
    setActualVisual(body);
    w.port.postMessage({ protocol:"companion", version:1, kind:"visual.report", sessionId:w.welcome.sessionId,
      epoch:observedEpoch, characterId:w.snapshot.characterId, reportSeq:++reportSeq.current, body } satisfies RendererReport);
  }
  useEffect(()=>{
    if(surface!=="avatar")void window.companionHost.buildInfo?.().then(value=>setBuildId(value??"")).catch(()=>{});
  },[surface]);
  useEffect(()=>{
    const player=presentation?new DialogueAudio(setVoiceStatus,code=>{
      if(desktopAvatar)window.companionHost.audioLog(code);
    }):null;
    audio.current=player;
    let port:MessagePort|undefined,welcome:Welcome|undefined,seq=0,disposed=false;
    const clientId=crypto.randomUUID();
    const asset=async (id:string)=>{
      const serial=++assetEdit.current;
      setAvatar(null);
      try { const result=await window.companionHost.avatar("load",id);
        if(disposed||serial!==assetEdit.current)return;
        if(result.error)setProblem(result.error);
        setAvatar(result.bytes??null);
      }catch{if(!disposed&&serial===assetEdit.current)setProblem("Could not open the saved avatar.");}
    };
    const desktopValue=(data:any)=>{
      if(data.type==="desktop.state"){
        if(stateRef.current?.selected!==data.selected){
          if(presentation)stopVoice();
          if(presentation)void asset(data.selected);
          searchTerm.current="";setConversationQuery("");setMatches(null);setMemory("");setEditMemory(null);
        }
        if(stateRef.current?.conversationId!==data.conversationId){
          if(presentation)cancelCapture();
          dictation.current=null;setDraft("");setHistory(null);setBefore(null);setOfferedDraft(null);
          if(!presentation){setRecording(false);setMic(blankMic);}
          setEditing(null);setVersions(null);setVersionNext(null);setConfirmDelete(false);setMemoryDiagnostic(null);setEpisodeEdit(null);setEpisodeSource(null);setEpisodeStatus("");setEpisodeContext([]);fileRead.current++;setAttachment(null);setReadingFile(false);
        }
        const changed=stateRef.current?.conversationId!==data.conversationId;
        stateRef.current=data;setState(data);
        if(changed&&presentation)micState({recording:false,status:"",draft:null});
        if(changed&&!presentation&&micInbox.current)useMicUpdate(micInbox.current);
        return true;
      }
      if(data.type==="desktop.episode.source"){
        if(stateRef.current?.selected===data.characterId)setEpisodeSource({id:data.id,text:data.text});
        return true;
      }
      if(data.type==="desktop.episode.saved"){setEpisodeEdit(null);setEpisodeSource(null);setEpisodeStatus(data.message);return true;}
      if(data.type==="desktop.profile.conflict"){setProfileConflict(data.message);return true;}
      if(data.type==="desktop.error"){setProblem(data.message);return true;}
      if(data.type==="desktop.conversations"){
        if(data.characterId===stateRef.current?.selected&&data.query===searchTerm.current)setMatches(data.matches);
        return true;
      }
      if(data.type==="desktop.versions"){
        if(data.conversationId===stateRef.current?.conversationId){
          setVersions(data.rows);setVersionNext(data.next);
        }
        return true;
      }
      if(data.type==="desktop.history"){setHistory(data.hits);setBefore(data.next);return true;}
      if(data.type==="desktop.pcm"){
        const current=request.current;
        if(current&&current.id===data.requestId&&data.pcm instanceof ArrayBuffer)
          void player?.play(data.pcm,current.lane,current.test?"Speaking · Windows voice test":current.local ? "Speaking · Windows voice" : "Speaking · audio-timed mouth movement");
        return true;
      }
      if(data.type==="desktop.speech.segment"){
        const w=wire.current,lane=data.lane;
        if(presentation&&audioEnabled.current&&w&&lane?.sessionId===w.welcome.sessionId&&
          lane.epoch===w.snapshot.epoch&&lane.conversationId===w.snapshot.conversationId&&data.pcm instanceof ArrayBuffer)
          player?.enqueue(data.pcm,lane,data.label,()=>manage({op:"speech.segment.done",utteranceId:lane.utteranceId}));
        return true;
      }
      if(data.type==="desktop.speech.stop"){stopVoice();return true;}
      if(data.type==="desktop.speech.problem"){setVoiceStatus(data.message);return true;}
      if(data.type==="desktop.transcript"){
        if(dictation.current===data.requestId){
          dictation.current=null;
          if(stateRef.current?.settings.autoSendVoice){
            micState({status:"Transcript sent",recording:false,draft:null});
            command("input.submit",{text:data.text,source:"transcribed_voice",clientInputId:crypto.randomUUID()});
          }else{
            micState({status:"Transcript ready to review",recording:false,draft:data.text});
            if(!desktopAvatar){setDraft(data.text);draftRef.current?.focus();}
            else window.companionHost.hostAction("mic.show-draft");
          }
        }
        return true;
      }
      if(data.type==="desktop.media.error"){
        if(dictation.current===data.requestId){dictation.current=null;micState({status:data.message,recording:false});}
        if(request.current?.id===data.requestId){request.current=null;setVoiceStatus(data.message);}
        return true;
      }
      return false;
    };
    const receive=(event:CompanionEvent)=>{
      if(event.kind==="state.snapshot"&&welcome&&port){
        if(wire.current && wire.current.snapshot.epoch!==event.body.epoch)stopVoice();
        wire.current={welcome,port,snapshot:event.body};
        setEpoch(event.body.epoch);setActualVisual(event.body.actualVisual);
        setReady(true);setMessages(event.body.transcriptTail);setPending(Boolean(event.body.activeTurn));setDesired(event.body.desiredVisual);
      }
      if(event.kind==="presentation.reset"){
        if(wire.current)wire.current.snapshot.epoch=event.body.epoch;
        setEpoch(event.body.epoch);setActualVisual(null);
        stopVoice();
        if(bargeCapture.current&&event.body.reason==="interrupt"){
          const captureId=bargeCapture.current;bargeCapture.current=null;
          if(capture.current)command("input.capture",{captureId,action:"start",totalSamples:null});
        }else if(presentation){bargeCapture.current=null;cancelCapture();}
        setDesired(event.body.desiredVisual);
      }
      if(event.kind==="visual.desired")setDesired(event.body);
      if(event.kind==="command.result"&&event.body.commandId===inputCommandId.current){
        inputCommandId.current=null;
        if(event.body.status==="accepted"){
          setDraft("");setOfferedDraft(null);setAttachment(null);
          const conversationId=wire.current?.snapshot.conversationId;
          if(surface==="chat"&&conversationId)window.companionHost.takeMicDraft(conversationId);
        }
        else {setPending(false);setProblem(event.body.error?.message??"Input rejected.");}
      }
      if(event.kind==="command.result"&&event.body.commandId===revisionCommandId.current){
        revisionCommandId.current=null;
        if(event.body.status==="accepted"){setEditing(null);setHistory(null);setVersions(null);setVersionNext(null);}
        else {setPending(false);setProblem(event.body.error?.message??"Could not revise this message.");}
      }
      if(event.kind==="episode.context")setEpisodeContext(event.body.ids);
      if(event.kind==="presentation.reset")setEpisodeContext([]);
      if(event.kind==="memory.diagnostic")setMemoryDiagnostic(event.body);
      if(event.kind==="turn.started"){
        setMemoryDiagnostic(null);setEpisodeContext([]);
        const {userMessage,assistantMessageId,turnId}=event.body;
        stopVoice();
        if(presentation&&(capture.current||dictation.current))cancelCapture();
        setPending(true);
        lastTurn.current=turnId;
        setMessages(p=>[...p,userMessage,{id:assistantMessageId,turnId,role:"assistant",revision:1,text:"",createdAtMs:userMessage.createdAtMs,status:"streaming"}]);
      }
      if(event.kind==="message.delta"){
        const d=event.body;setMessages(p=>p.map(m=>m.id===d.messageId&&m.revision===d.fromRevision&&m.text.length===d.offsetUtf16?
          {...m,text:m.text+d.textDelta,revision:d.toRevision}:m));
      }
      if(event.kind==="message.final"){
        const f=event.body;
        setMessages(p=>p.map(m=>m.id===f.messageId?{...m,text:f.text,revision:f.revision,status:f.status}:m));
        const current=stateRef.current;
        if(presentation&&audioEnabled.current&&current&&f.outcome==="completed"&&event.turnId&&event.characterId&&event.conversationId){
          const id=crypto.randomUUID();
          const lane={sessionId:event.sessionId,epoch:event.epoch,turnId:event.turnId,characterId:event.characterId,conversationId:event.conversationId,utteranceId:id};
          const controller=new AbortController();
          request.current={id,lane,controller,local:current.settings.localVoice===true};
          if(current.settings.localVoice||current.settings.speech){
            // The broker streams sentence PCM to this renderer; final text must not replay it.
            request.current=null;
          } else if (current.settings.kind==="mock"&&hasMockUtterance(f.text)) {
            void fetch("./mock.pcm",{signal:controller.signal})
              .then(response=>{if(!response.ok)throw new Error();return response.arrayBuffer();})
              .then(pcm=>{
                if(pcm.byteLength!==mockSpeech.sampleCount*2)throw new Error();
                if(request.current?.id===id)void player?.play(pcm,lane,"Speaking · offline fixture",true);
              })
              .catch(()=>{if(request.current?.id===id)setVoiceStatus("The bundled speech fixture could not load.");});
          } else {
            request.current = null;
            setVoiceStatus("Text only · no speech configured for this reply");
          }
        }
      }
      if(event.kind==="system.problem")setProblem(event.body.message);
      if(event.kind==="turn.finished"){setPending(false);draftRef.current?.focus();}
    };
    const onHost=(event:MessageEvent)=>{
      if(event.source!==window||event.origin!==location.origin)return;
      if(event.data==="companion:lost"){wire.current=null;setReady(false);setPending(false);stopVoice();setProblem("The conversation process stopped. Restart Open Companion to recover your transcript.");return;}
      if(event.data!=="companion:port"||port||!event.ports[0])return;
      port=event.ports[0];
      port.onmessage=({data}:MessageEvent)=>{
        if(!data||typeof data!=="object")return;
        if(!welcome){
          if(data.protocol==="companion"&&data.version===1&&data.clientId===clientId)welcome=data as Welcome;
          return;
        }
        if(desktopValue(data))return;
        try{
          const frame=parseEvent(data);
          if(frame.sessionId!==welcome.sessionId||frame.eventSeq<=seq)return;
          if(frame.eventSeq!==seq+1&&frame.kind!=="state.snapshot"){
            port?.postMessage({protocol:"companion",version:1,sessionId:welcome.sessionId,commandId:crypto.randomUUID(),
              kind:"sync.request",scope:{characterId:null,conversationId:null,expectedEpoch:null},body:{lastEventSeq:seq}} satisfies CompanionCommand);return;
          }
          seq=frame.eventSeq;receive(frame);
        }catch{setProblem("The conversation received an invalid event.");}
      };
      port.postMessage({protocol:"companion",supportedVersions:[1],clientId,role:"owner_ui"} satisfies Hello);
    };
    window.addEventListener("message",onHost);window.companionHost.connect();
    const loseFocus=()=>{if(!desktopAvatar)capture.current?.stop(false);};
    window.addEventListener("blur",loseFocus);
    return()=>{disposed=true;capture.current?.stop(false);window.removeEventListener("blur",loseFocus);window.removeEventListener("message",onHost);request.current?.controller.abort();port?.close();player?.close();audio.current=null;wire.current=null;};
  },[presentation]);
  useEffect(()=>{
    if(surface==="combined")return;
    const unsubscribe=window.companionHost.onHostAction(action=>hostAction.current(action));
    if(surface==="avatar")return unsubscribe;
    let live=true;
    const off=window.companionHost.onVoiceState(setAudioOn);
    const offMic=window.companionHost.onMicState(useMicUpdate);
    void window.companionHost.getMicState().then(value=>{if(live&&value)useMicUpdate(value);}).catch(()=>{});
    const offVolume=window.companionHost.onVoiceVolume(setVolume);
    void window.companionHost.getVoiceState().then(value=>{if(live)setAudioOn(value);}).catch(()=>{});
    void window.companionHost.getVoiceVolume().then(value=>{if(live)setVolume(value);}).catch(()=>{});
    return()=>{live=false;off();offMic();offVolume();unsubscribe();};
  },[surface]);
  useEffect(()=>{if(settingsOpen)settingsPanel.current?.scrollIntoView({block:"nearest"});},[settingsOpen,state?.selected]);
  useEffect(()=>{if(transcript.current)transcript.current.scrollTop=transcript.current.scrollHeight;},[messages]);
  useEffect(()=>{audio.current?.volume(!audioOn,volume);},[audioOn,volume]);
  useEffect(()=>{
    if(surface==="avatar"){
      let live=true;
      const off=window.companionHost.onVoiceVolume(setVolume);
      void window.companionHost.getVoiceVolume().then(value=>{if(live)setVolume(value);}).catch(()=>{});
      return()=>{live=false;off();};
    }
  },[surface]);

  async function changeAvatar(op:"choose"|"clear"){
    const id=stateRef.current?.selected;if(!id)return;
    const seq=++assetEdit.current;
    const stillCurrent=()=>seq===assetEdit.current&&stateRef.current?.selected===id;
    let token:string|undefined;
    setImporting(true);
    try {
      if (op === "choose") {
        const r=await window.companionHost.avatar("choose",id);
        token=r.token;
        if(!stillCurrent()||r.cancelled)return;
        if(r.error||!r.bytes||!token)throw Error(r.error??"Could not stage that avatar.");
        if(!stage.current)throw Error("The avatar stage isn’t ready yet.");
        const applied=await stage.current.replace(r.bytes,async()=>{
          if(!stillCurrent())throw Error("The selected character changed.");
          stopVoice();
          const result=await window.companionHost.avatar("commit",id,token);
          if(result.error)throw Error(result.error);
        });
        if(applied&&stillCurrent()){setProblem("");setAvatar(r.bytes);}
      } else {
        if(!stage.current)throw Error("The avatar stage isn’t ready yet.");
        const applied=await stage.current.replace(null,async()=>{
          if(!stillCurrent())throw Error("The selected character changed.");
          stopVoice();
          const result=await window.companionHost.avatar("clear",id);
          if(result.error)throw Error(result.error);
        });
        if(applied&&stillCurrent()){setProblem("");setAvatar(null);}
      }
    }catch(error){if(stillCurrent())setProblem(error instanceof Error ? error.message : "Could not prepare that avatar.");}
    finally{
      if(token)void window.companionHost.avatar("discard",id,token).catch(()=>{});
      setImporting(false);
    }
  }
  async function toggleAudio(){
    if(!presentation){window.companionHost.hostAction("voice.toggle");return;}
    const player=audio.current;
    if(!player)return;
    if(audioEnabled.current){audioEnabled.current=false;setAudioOn(false);if(desktopAvatar)window.companionHost.setVoiceState(false);manage({op:"speech.subscribe",enabled:false});stopVoice();return;}
    try {await player.enable();audioEnabled.current=true;setAudioOn(true);if(desktopAvatar)window.companionHost.setVoiceState(true);manage({op:"speech.subscribe",enabled:true});setVoiceStatus("Voice ready");}
    catch{setVoiceStatus("Could not open audio output.");}
  }
  async function testVoice(){
    if(!presentation){window.companionHost.hostAction("voice.test");return;}
    if(!audioEnabled.current){try{await toggleAudio();}catch{return;}}
    if(!audioEnabled.current)return;
    stopVoice();
    const w=wire.current;
    if(!w?.snapshot.characterId||!w.snapshot.conversationId){setVoiceStatus("Conversation not ready for voice test.");return;}
    const id=crypto.randomUUID();
    request.current={id,test:true,local:true,controller:new AbortController(),lane:{
      sessionId:w.welcome.sessionId,epoch:w.snapshot.epoch,characterId:w.snapshot.characterId,
      conversationId:w.snapshot.conversationId,turnId:crypto.randomUUID(),utteranceId:id,
    }};
    setVoiceStatus("Preparing Windows voice test…");
    manage({op:"speech.test",requestId:id});
  }
  function cancelCapture(){
    bargeCapture.current=null;capture.current?.stop(false);
    if(dictation.current){
      manage({op:"speech.cancel",requestId:dictation.current});
      dictation.current=null;micState({recording:false,status:"Microphone cancelled"});
    }
  }
  async function record(){
    if(!presentation||capture.current)return;
    const current=stateRef.current;
    if(!wire.current||!current?.settings.transcription||current.settings.transcription==="off"){
      micState({status:"Choose a transcription service in Character settings. You can still type."});
      if(desktopAvatar)window.companionHost.hostAction("mic.show-draft");
      return;
    }
    if(dictation.current)cancelCapture();
    const selected=current.selected,conversationId=current.conversationId;
    const sameScope=()=>stateRef.current?.selected===selected&&stateRef.current?.conversationId===conversationId;
    const pieces:Blob[]=[];
    let released:boolean|null=null,recorder:MediaRecorder|null=null,timer=0;
    let stream:MediaStream|undefined;
    const tracksOff=()=>stream?.getTracks().forEach(t=>t.stop());
    const captureId=crypto.randomUUID();
    const finish=()=>{if(capture.current===active){
      capture.current=null;micState({recording:false});
      // End the visual capture lease; transcription has its own request lifecycle.
      command("input.capture",{captureId,action:"cancel",totalSamples:null});
    }};
    const active={stop(submit:boolean){
      if(released!==null&&!submit)released=false;
      if(released!==null){if(!submit)micState({status:"Microphone cancelled"});return;}
      released=submit;
      clearTimeout(timer);
      if(recorder&&recorder.state!=="inactive")recorder.stop();
      else {tracksOff();finish();micState({status:submit?"No audio recorded.":"Microphone cancelled"});}
    }};
    capture.current=active;
    bargeCapture.current=captureId;
    stopVoice();
    command("turn.interrupt",{reason:"barge_in"});
    micState({recording:true,status:"Opening microphone…",draft:null});
    try{
      const device=current.settings.micDevice;
      stream=await navigator.mediaDevices.getUserMedia({audio:device?{deviceId:{exact:device}}:true,video:false});
      void refreshInputs();
      if(released!==null||!sameScope()){tracksOff();finish();return;}
      recorder=new MediaRecorder(stream);
      recorder.ondataavailable=e=>{if(e.data.size&&released!==false)pieces.push(e.data);};
      recorder.onstop=async()=>{
        clearTimeout(timer);tracksOff();finish();
        if(released!==true||!sameScope()||!pieces.length)return;
        const requestId=crypto.randomUUID();dictation.current=requestId;
        let context:AudioContext|undefined;
        try{
          context=new AudioContext({sampleRate:24000});
          micState({status:"Transcribing…"});
          const decoded=await context.decodeAudioData(await new Blob(pieces,{type:recorder!.mimeType}).arrayBuffer());
          if(dictation.current!==requestId||!sameScope())return;
          const len=Math.min(decoded.length,1440000),pcm=new ArrayBuffer(len*2),out=new DataView(pcm);
          for(let ch=0;ch<decoded.numberOfChannels;ch++){
            const samples=decoded.getChannelData(ch);
            for(let n=0;n<len;n++)out.setInt16(n*2,out.getInt16(n*2,true)+Math.trunc(Math.min(1,Math.max(-1,samples[n]!))*32767/decoded.numberOfChannels),true);
          }
          manage({op:"transcribe",requestId,pcm});
        }catch{if(dictation.current===requestId){dictation.current=null;micState({status:"Could not read microphone audio."});}}
        finally{pieces.length=0;void context?.close().catch(()=>{});}
      };
      recorder.onerror=()=>{clearTimeout(timer);released=false;pieces.length=0;tracksOff();finish();micState({status:"Microphone recording failed."});};
      stream.getAudioTracks().forEach(track=>track.addEventListener("ended",()=>active.stop(false),{once:true}));
      recorder.start();timer=window.setTimeout(()=>active.stop(true),60000);micState({status:"Microphone recording"});
    }catch{tracksOff();finish();if(released===null)micState({status:"Microphone unavailable. Check the selected input and Windows permissions."});}
  }

  const selected=state?.profiles.find(profile=>profile.id===state.selected);
  const attachmentsSupported=Boolean(state&&state.settings.kind!=="mock"&&state.settings.kind!=="sanctuary");
  async function chooseTextFile(file:File){
    if(!attachmentsSupported||pending||recording)return;
    const read=++fileRead.current;
    if(!/^[^\p{Cc}\\/]+\.(txt|md|markdown)$/iu.test(file.name)||!file.name.isWellFormed()||file.name.length>180||file.size>24000){
      setProblem("Choose a .txt or Markdown file up to 24 KB. Images and other formats are not supported in this build.");return;
    }
    setReadingFile(true);setProblem("");
    try{
      const content=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
      if(!content.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(content))throw new Error();
      if(read===fileRead.current)setAttachment({name:file.name,content});
    }catch{if(read===fileRead.current)setProblem("That file is empty or not UTF-8 text.");}
    finally{if(read===fileRead.current)setReadingFile(false);}
  }
  const send=()=>{
    if(!ready||pending||recording||readingFile||!draft.trim()||!draft.isWellFormed()||(attachment&&!attachmentsSupported))return;
    stopVoice();setProblem("");setPending(true);command("input.submit",{text:draft,clientInputId:crypto.randomUUID(),source:"desktop_text",...(attachment?{attachment}:{})});
  };
  const stop = () => {stopVoice();cancelCapture();command("turn.interrupt",{reason:"stop_button"});};
  hostAction.current=action=>{
    if(action==="settings"){setSettingsOpen(true);settingsPanel.current?.scrollIntoView({block:"nearest"});}
    if(!desktopAvatar)return;
    if(action==="voice.toggle")void toggleAudio();
    if(action==="voice.test")void testVoice();
    if(action==="mic.start")void record();
    if(action==="mic.finish")capture.current?.stop(true);
    if(action==="mic.cancel")cancelCapture();
    if(action==="mic.refresh")void refreshInputs();
    if(action==="mic.draft.taken")micState({draft:null,status:""});
    if(action==="stop")stop();
    if(action==="visual.dance")command("visual.set_manual",{activity:"dance",durationMs:5000});
    if(action==="avatar.choose"&&!pending&&!importing)void changeAvatar("choose");
    if(action==="avatar.clear"&&!pending&&!importing)void changeAvatar("clear");
  };
  const avatarView = (
    <aside>
      {!desktopAvatar&&<p className="eyebrow">LATTICE REFLECTION</p>}
      <Stage key={selected?.id} ref={stage} avatar={avatar} desired={desired} epoch={epoch} onReport={reportVisual}
        transparent={desktopAvatar} face={()=>audio.current?.face??neutralFace}/>
      {!desktopAvatar&&<div className="stage controls">
        <div className="row"><button onClick={toggleAudio}>{audioOn?"Mute voice":"Enable voice"}</button>
        <button onClick={()=>{stopVoice();cancelCapture();command("turn.interrupt",{reason:"stop_button"});}}>Stop</button></div>
        <label>Voice volume <input type="range" min="0" max="1" step=".05" value={volume} onChange={e=>setVolume(Number(e.target.value))}/></label>
        <output aria-live="polite">{voiceStatus}</output>
        <div className="row"><button disabled={!selected||importing||pending||recording} onClick={()=>void changeAvatar("choose")}>Import VRM</button>
        <button disabled={!selected||!avatar||importing||pending||recording} onClick={()=>void changeAvatar("clear")}>Use Pip</button></div>
        <AudioDiagnostic/>
        <details><summary>Activity diagnostics</summary>
          <output aria-label="Actual avatar activity">{actualVisual
            ? actualVisual.actualActivity === "none" ? actualVisual.actualBase : actualVisual.actualActivity
            : "Not reported"}</output>
          <p>Local simulation only. It won’t send a message or use a provider.</p>
          <div className="row">{(["phone","typing","dance","none"] as Activity[]).map(activity=>
            <button key={activity} disabled={!ready}
              onClick={()=>command("visual.set_manual",{activity,durationMs:5000})}>{activity==="none"?"Clear pose":activity==="dance"?"Dance":activity}</button>)}</div>
          <div className="row">{([["connected","Channel connected"],["incoming","Incoming message"],["reply_processing","Reply processing"],["reply_sent","Reply sent"]] as const)
            .map(([event,label])=><button key={event} disabled={!ready} onClick={()=>manage({op:"visual.simulate",event})}>{label}</button>)}</div>
          <button disabled={!ready} onClick={()=>command("sync.request",{lastEventSeq:null})}>Resync session</button>
        </details>
      </div>}
    </aside>
  );
  if(desktopAvatar)return <div className="desktop-avatar"
    onContextMenu={e=>{e.preventDefault();window.companionHost.openAvatarMenu();}}
    onPointerDown={e=>{
      if(e.button!==0||!(e.target instanceof HTMLCanvasElement))return;
      e.currentTarget.setPointerCapture(e.pointerId);dragging.current=e.pointerId;
      window.companionHost.drag("start",e.screenX,e.screenY);
    }}
    onPointerMove={e=>{if(dragging.current===e.pointerId)window.companionHost.drag("move",e.screenX,e.screenY);}}
    onLostPointerCapture={()=>{dragging.current=null;window.companionHost.drag("end");}}
    onPointerUp={e=>{
      if(dragging.current!==e.pointerId)return;
      dragging.current=null;window.companionHost.drag("end");
    }}>
    {avatarView}
    <button className="avatar-menu-button" aria-label="Avatar menu" title="Avatar menu" onClick={()=>window.companionHost.openAvatarMenu()}>⋯</button>
    {problem&&<p role="alert">{problem}</p>}
  </div>;
  const header = <header><h1>Open Companion</h1>
        <p>{state?.settings.kind==="mock"?"Offline mock conversation":
          state?.settings.kind==="sanctuary"?"Sanctuary orchestration":
          state?.settings.kind==="openrouter"&&state.settings.model===OPENROUTER_FREE_MODEL?
            "OpenRouter Free · "+OPENROUTER_FREE_MODEL:`${state?.settings.kind??"Connecting"} · ${state?.settings.model??""}`}</p>
        {state&&<div className="character-picker"><label htmlFor="character-picker">Character</label> <select id="character-picker" value={state.selected} disabled={recording||importing} title="Switching characters stops the current reply." onChange={e=>{stopVoice();setProblem("");setProfileConflict("");manage({op:"select",characterId:e.target.value});}}>
          {state.profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
      </header>;
  const voiceControls = !presentation&&<div className="row">
    <button type="button" onClick={toggleAudio}>{audioOn?"Mute voice":"Enable voice"}</button>
    <button type="button" onClick={()=>void testVoice()}>Test Windows voice</button>
    <button type="button" onClick={stop}>Stop</button>
    <label>Voice volume <input type="range" min="0" max="1" step=".05" value={volume} onChange={e=>{
      const level=Number(e.target.value);setVolume(level);window.companionHost.setVoiceVolume(level);
    }}/></label>
  </div>;
  const micControls = <>
    <button type="button" disabled={!ready||(!recording&&(!state?.settings.transcription||state.settings.transcription==="off"))}
      onClick={()=>{
        if(desktopAvatar||surface==="combined"){if(recording)capture.current?.stop(true);else void record();}
        else window.companionHost.hostAction(recording?"mic.finish":"mic.start");
      }}>{recording?"Finish recording":"Start microphone"}</button>
    <button type="button" disabled={!recording&&!mic.status.startsWith("Transcribing")}
      onClick={()=>presentation?cancelCapture():window.companionHost.hostAction("mic.cancel")}>Cancel microphone</button>
    <output aria-label="Microphone status">{mic.status}</output>
    {offeredDraft&&draft!==offeredDraft&&<button type="button" onClick={()=>{setDraft(offeredDraft);draftRef.current?.focus();}}>Use transcript</button>}
  </>;
  const connections=state?.connections??[];
  const settings = selected&&state&&<>
        <details><summary>Characters</summary>
          <form onSubmit={e=>{
            e.preventDefault();
            if(!newCharacter.trim()||!ready||pending)return;
            setProblem("");manage({op:"character.create",name:newCharacter});setNewCharacter("");
          }}>
            <label>New character name <input required maxLength={80} value={newCharacter} onChange={e=>setNewCharacter(e.target.value)}/></label>
            <button disabled={!ready||pending||!newCharacter.trim()}>Create character</button>
          </form>
          <p>New characters start with their own chat and the built-in avatar. Import a VRM in Character settings.</p>
        </details>
        <details><summary>Provider connections</summary>
          <p>Connections are shared. Character settings choose a provider, its exact model and a voice. A failed provider never switches to another one.</p>
          <p>OpenAI and OpenRouter use their official endpoints. Mock is offline.</p>
          {(["lmstudio","compatible"] as const).map(slot=>{
            const connection=connections.find(item=>item.slot===slot);
            const label=slot==="lmstudio"?"LM Studio":"Compatible";
            return <form key={slot+":"+connection?.revision} onSubmit={e=>{
              e.preventDefault();setProblem("");
              const fields=new FormData(e.currentTarget);
              manage({op:"connection.put",slot,expectedRevision:connection?.revision??0,
                baseUrl:String(fields.get("baseUrl")??""),bearer:fields.has("bearer")});
            }}>
              <label>{label} API base <input name="baseUrl" required maxLength={512}
                defaultValue={connection?.baseUrl??(slot==="lmstudio"?"http://127.0.0.1:1234/v1":"")}
                placeholder={slot==="lmstudio"?"http://127.0.0.1:1234/v1":"https://provider.example/v1"}/></label>
              <label><input name="bearer" type="checkbox" defaultChecked={connection?.bearer}/> Require saved {label} key</label>
              <button>Save {label} connection</button>
            </form>;
          })}
          <p>Enter the API base, without /chat/completions. Only loopback HTTP or HTTPS is allowed. LM Studio stays on this PC. Saving its shared connection replaces the old per-character port for new turns.</p>
        </details>
        <details><summary>Sanctuary backend</summary>
          <p>Bind one Reflection character to the existing Sanctuary companion. The exact user ID selects the
            server's memory namespace. Changing the display name here does not change the server persona.</p>
          {state.sanctuary&&<p>Bound to {state.profiles.find(p=>p.id===state.sanctuary?.characterId)?.name??"another character"}.</p>}
          <form key={selected.id+"-sanctuary-"+(state.sanctuary?.revision??0)} onSubmit={e=>{
            e.preventDefault();setProblem("");
            const f=new FormData(e.currentTarget);
            manage({op:"sanctuary.put",characterId:selected.id,expectedRevision:state.sanctuary?.revision??0,
              baseUrl:String(f.get("sanctuaryBase")??""),userId:String(f.get("sanctuaryUser")??""),bearer:f.has("sanctuaryBearer")});
          }}>
            <label>Sanctuary server base <input name="sanctuaryBase" required maxLength={512}
              defaultValue={state.sanctuary?.baseUrl??"http://localhost:8100"}/></label>
            <label>Sanctuary user ID <input name="sanctuaryUser" required maxLength={128}
              defaultValue={state.sanctuary?.characterId===selected.id?state.sanctuary.userId:""}/></label>
            <label><input name="sanctuaryBearer" type="checkbox" defaultChecked={state.sanctuary?.bearer}/> Require saved Sanctuary bearer key</label>
            <button disabled={pending||recording}>{state.sanctuary&&state.sanctuary.characterId!==selected.id?
              "Move Sanctuary binding to "+selected.name:"Save Sanctuary binding"}</button>
          </form>
          <p>After binding, choose Sanctuary orchestration in Character settings. No request is made until you send a message.</p>
          {memoryDiagnostic&&state.settings.kind==="sanctuary"&&<p role="status">Last Sanctuary memory report:
            {" "}{memoryDiagnostic.injectedCount??"unknown"} injected, {memoryDiagnostic.silentCount??"unknown"} silent,
            {" "}{memoryDiagnostic.historyCount??"unknown"} prior messages.</p>}
        </details>
        <details ref={settingsPanel} open={settingsOpen} onToggle={e=>setSettingsOpen(e.currentTarget.open)}><summary>Character settings</summary>
          {!presentation&&<div className="row">
            <button disabled={pending||recording} onClick={()=>window.companionHost.hostAction("avatar.choose")}>Import VRM</button>
            <button disabled={pending||recording} onClick={()=>window.companionHost.hostAction("avatar.clear")}>Use Pip</button>
            <button disabled={!ready} onClick={()=>command("visual.set_manual",{activity:"dance",durationMs:5000})}>Dance</button>
          </div>}
          <form key={selected.id+"-"+selected.revision} onSubmit={e=>{
            e.preventDefault();const f=new FormData(e.currentTarget);const str=(k:string)=>String(f.get(k)??"");
            const free=str("provider")===OPENROUTER_FREE_PRESET;
            manage({op:"profile",characterId:selected.id,expectedRevision:selected.revision,name:str("name"),biography:str("bio"),instructions:str("instructions"),
              settings:{kind:free?"openrouter":str("provider"),model:free?OPENROUTER_FREE_MODEL:str("model"),port:f.has("port")?Number(str("port")):state.settings.port,buffered:f.has("buffered"),speech:f.has("speech"),
                localVoice:f.has("localVoice"),voice:str("voice"),maxOutputTokens:Number(str("output")),contextWindowTokens:Number(str("context")),
                historyMessages:Number(str("history")),transcription:str("transcription"),sttBase:str("sttBase"),
                sttModel:str("sttModel"),micDevice:str("micDevice"),autoSendVoice:f.has("autoSendVoice"),
                ...(str("temperature")?{temperature:Number(str("temperature"))}:{})}});
            setProblem("");
          }}>
            <label>Name <input name="name" defaultValue={selected.name} maxLength={80} required/></label>
            <label>Biography <textarea name="bio" defaultValue={selected.biography} maxLength={6000}/></label>
            <label>Conversation instructions <textarea name="instructions" defaultValue={selected.instructions} maxLength={12000}/></label>
            <DialogueFields settings={state.settings} bound={state.sanctuary?.characterId===selected.id}/>
            {!connections.some(item=>item.slot==="lmstudio")&&
              <label>LM Studio port <input name="port" type="number" min="1" max="65535" defaultValue={state.settings.port} required/></label>}
            <label>Max output tokens <input name="output" type="number" min="1" max="32768" defaultValue={state.settings.maxOutputTokens??1024} required/></label>
            <label>Context budget (tokens, estimated) <input name="context" type="number" min="512" max="262144" defaultValue={state.settings.contextWindowTokens??8192} required/></label>
            <label>Recent messages for context <input name="history" type="number" min="0" max="98" defaultValue={state.settings.historyMessages??20} required/></label>
            <label>Temperature (blank uses provider default) <input name="temperature" type="number" min="0" max="2" step=".01" defaultValue={state.settings.temperature??""}/></label>
            <label><input type="checkbox" name="buffered" defaultChecked={state.settings.buffered}/> Buffered provider response</label>
            <label><input type="checkbox" name="localVoice" defaultChecked={state.settings.localVoice}/> Speak replies with Windows voice (offline)</label>
            <label><input type="checkbox" name="speech" defaultChecked={state.settings.speech}/> Enable independent OpenAI speech (may incur API charges)</label>
            <label>Speech voice ID <input name="voice" defaultValue={state.settings.voice} maxLength={80} required/></label>
            <label>Transcription service <select name="transcription" defaultValue={state.settings.transcription??"off"}>
              <option value="off">Off (type instead)</option><option value="openai">OpenAI transcription</option>
              <option value="local">Local compatible transcription</option>
            </select></label>
            <label>Local transcription API base <input name="sttBase" maxLength={512} defaultValue={state.settings.sttBase??""} placeholder="http://127.0.0.1:8000/v1"/></label>
            <label>Local transcription model <input name="sttModel" maxLength={200} defaultValue={state.settings.sttModel??"whisper-1"}/></label>
            <label>Microphone input <select name="micDevice" defaultValue={state.settings.micDevice??""}>
              <option value="">Windows default input</option>
              {state.settings.micDevice&&!mic.devices.some(d=>d.id===state.settings.micDevice)&&
                <option value={state.settings.micDevice}>Previously selected input</option>}
              {mic.devices.map(device=><option key={device.id} value={device.id}>{device.label}</option>)}
            </select></label>
            <button type="button" onClick={()=>presentation?void refreshInputs():window.companionHost.hostAction("mic.refresh")}>Refresh microphone list</button>
            <label><input type="checkbox" name="autoSendVoice" defaultChecked={state.settings.autoSendVoice}/> Send transcriptions automatically</label>
            <p>By default, review and edit a transcript before sending. The microphone uses only the selected transcription service.</p>
            <p>Hosted dialogue sends your inputs, recent conversation, and relevant saved memories to the selected provider. Windows voice takes precedence for playback and does not upload replies. OpenAI voice output is separate from microphone transcription. Keys are managed under Provider keys.</p>
            {profileConflict&&<p role="alert">{profileConflict} Copy any unsaved edits before reloading the settings.</p>}
            {profileConflict&&<button type="button" onClick={()=>{setProfileConflict("");manage({op:"load"});}}>Reload character settings</button>}
            <button disabled={pending||!!profileConflict}>Save character settings</button>
          </form>
        </details>
        <ProviderKeys disabled={pending||recording} command={window.companionHost.credentials}
          endpoints={{...Object.fromEntries(connections.map(c=>[c.slot,c.baseUrl])),...(state.sanctuary?{sanctuary:state.sanctuary.baseUrl}:{})}}/>
        <details open={episodeEdit!==null?true:undefined}><summary>Saved episodes</summary>
          <p>Reflection saves some plainly stated past events from your messages and can bring them up in later chats.
            Use Remember to choose one yourself. For a fictional scene or a chat you don’t want remembered automatically, turn this off.</p>
          <label><input type="checkbox" checked={state.automaticEpisodes} disabled={pending||state.settings.kind==="sanctuary"}
            onChange={event=>manage({op:"episodes.automatic",characterId:state.selected,conversationId:state.conversationId,
              enabled:event.target.checked})}/> Automatic episodes for this conversation</label>
          <p>{state.settings.kind==="sanctuary"?"Sanctuary uses its own memory. Local episodes are not sent to it.":
            "Turning this off stops automatic capture and recall here, and pauses this chat’s automatic episodes in other chats. Manually saved episodes stay available."}</p>
          <output aria-live="polite">{episodeStatus}</output>
          {episodeEdit&&<form onSubmit={event=>{
            event.preventDefault();
            manage({op:"episode.put",characterId:state.selected,...episodeEdit});setProblem("");
          }}>
            <label>Concrete episode <textarea required maxLength={1000} value={episodeEdit.text}
              onChange={event=>setEpisodeEdit({...episodeEdit,text:event.target.value})}/></label>
            <button disabled={!episodeEdit.text.trim()}>Save episode</button>
            <button type="button" onClick={()=>setEpisodeEdit(null)}>Cancel episode</button>
          </form>}
          {!state.episodes.length&&<p>No saved episodes yet.</p>}
          {state.episodes.map(episode=><article key={episode.id}>
            <p>{episode.text}</p>
            <small>{episode.automatic?"Auto-saved · ":""}{episode.sourceCurrent?new Date(episode.createdAtMs).toLocaleDateString():"Source edited or removed. This episode will not be recalled."}</small>
            {episode.sourceCurrent&&<button type="button" onClick={()=>episodeSource?.id===episode.id?setEpisodeSource(null):
              manage({op:"episode.source",characterId:state.selected,id:episode.id})}>{episodeSource?.id===episode.id?"Hide source":"Show source"}</button>}
            {episode.sourceCurrent&&<button type="button" onClick={()=>setEpisodeEdit({messageId:episode.messageId,conversationId:episode.conversationId,revision:episode.revision,text:episode.text})}>Edit episode</button>}
            <button type="button" onClick={()=>manage({op:"episode.delete",characterId:state.selected,id:episode.id})}>Remove episode</button>
            {episodeSource?.id===episode.id&&<blockquote>{episodeSource.text}</blockquote>}
          </article>)}
        </details>
        <details><summary>Reviewed memories</summary>
          <p>{state.settings.kind==="sanctuary"?"These local notes are not sent to Sanctuary. The backend retrieves its own memories.":
            "Private to this character. Only saved notes that match a new message are included as context."}</p>
          <form onSubmit={e=>{e.preventDefault();manage({op:"memory.put",id:editMemory??crypto.randomUUID(),text:memory});setMemory("");setEditMemory(null);}}>
            <label>Memory note <textarea maxLength={2000} value={memory} onChange={e=>setMemory(e.target.value)}/></label>
            <button disabled={!memory.trim()}>{editMemory?"Update note":"Save note"}</button>
          </form>
          {state.memories.map(m=><article key={m.id}><p>{m.text}</p><button onClick={()=>{setEditMemory(m.id);setMemory(m.text);}}>Edit note</button> <button onClick={()=>manage({op:"memory.delete",id:m.id})}>Remove note</button></article>)}
        </details>
        <details><summary>Search conversation history</summary>
          <form onSubmit={e=>{e.preventDefault();manage({op:"history",query,before:Number.MAX_SAFE_INTEGER});}}>
            <label>Search text <input maxLength={200} value={query} onChange={e=>setQuery(e.target.value)}/></label><button>Find messages</button>
          </form>
          {history&&<div>{history.length===0?<p>No more matching messages.</p>:history.map(m=><p key={m.id}><strong>{m.role==="user"?"You":selected.name}:</strong> {m.text}</p>)}
            {before!==null&&<button onClick={()=>manage({op:"history",query,before})}>Older matches</button>}</div>}
        </details>
        {buildId&&<details><summary>Build and logs</summary>
          <p>Build <code>{buildId}</code></p>
          <button type="button" onClick={()=>void window.companionHost.openLogs?.()}>Open Logs</button>
          <p>Logs contain stage and error codes, not conversations or keys.</p>
        </details>}
        {window.companionHost.backup&&<details><summary>Data backup</summary>
          <p>Copies the local SQLite database. Copied avatar files are separate.</p>
          <button onClick={()=>void window.companionHost.backup?.().then(r=>setSaveNote(r.error??r.message??""))}>Save database backup</button>
          <button onClick={()=>void window.companionHost.restore?.().then(r=>setSaveNote(r.error??r.message??""))}>Restore database backup</button>
          <output>{saveNote}</output>
        </details>}
      </>;
  const attachmentControls=<div className="row">
    {attachmentsSupported&&<label>Attach text or Markdown <input type="file" aria-label="Attach text or Markdown"
      accept=".txt,.md,.markdown,text/plain,text/markdown" disabled={pending||recording||readingFile} onChange={event=>{
        const file=event.currentTarget.files?.[0];event.currentTarget.value="";if(file)void chooseTextFile(file);
      }}/></label>}
    {attachment&&<><small role="status">{attachment.name}{!attachmentsSupported?" · switch to a direct model or remove":""}</small>
      <button type="button" disabled={pending} onClick={()=>setAttachment(null)}>Remove attachment</button></>}
  </div>;
  const sendDisabled = !ready||pending||recording||readingFile||!draft.trim()||!!attachment&&!attachmentsSupported;
  const canEdit=ready&&!pending&&!recording;
  const revise=(message:MessageView,text:string|null)=>{
    if(!canEdit||(text!==null&&(!text.trim()||!text.isWellFormed())))return;
    setProblem("");setPending(true);
    command("input.revise",{messageId:message.id,expectedRevision:message.revision,text});
  };
  const conversationAction=(op:"conversation.new"|"conversation.select"|"conversation.delete",targetId?:string)=>{
    if(!state||!canEdit)return;
    setProblem("");setConfirmDelete(false);
    manage({op,conversationId:state.conversationId,...(op==="conversation.select"?{targetId}:op==="conversation.delete"?{confirm:true}:{})});
  };
  const loadVersions=(before=Number.MAX_SAFE_INTEGER)=>{
    if(state)manage({op:"conversation.versions",conversationId:state.conversationId,before});
  };
  const saved=matches??state?.conversations??[];
  const currentConversation=state?.conversations.find(item=>item.id===state.conversationId);
  const conversationControls=state&&<>
    <div className="row">
      <button type="button" disabled={!canEdit} onClick={()=>conversationAction("conversation.new")}>New Conversation</button>
      <select aria-label="Saved conversations" value={state.conversationId} disabled={!canEdit}
        onChange={e=>conversationAction("conversation.select",e.currentTarget.value)}>
        {!saved.some(item=>item.id===state.conversationId)&&<option value={state.conversationId}>{currentConversation?.title??"Current conversation"}</option>}
        {saved.map(item=><option key={item.id} value={item.id}>{item.title}{item.archived?" (archived)":""}</option>)}
      </select>
      <input aria-label="Search saved conversations" placeholder="Search saved chats" value={conversationQuery}
        maxLength={200} onChange={e=>{
          const value=e.target.value;setConversationQuery(value);searchTerm.current=value.trim();
          if(!searchTerm.current){setMatches(null);return;}
          manage({op:"conversations.search",characterId:state.selected,query:searchTerm.current});
        }}/>
    </div>
    {matches?.length===0&&<small>No matching saved chats.</small>}
    {!!episodeContext.length&&<details><summary>Episode context sent with the latest reply</summary>
      <ul>{episodeContext.map(id=><li key={id}>{state.episodes.find(e=>e.id===id)?.text??"Episode no longer saved"}</li>)}</ul>
    </details>}
    <details>
      <summary>Conversation options</summary>
      <button type="button" onClick={()=>loadVersions()}>Previous versions</button>
      {!confirmDelete?<button type="button" disabled={!canEdit} onClick={()=>setConfirmDelete(true)}>Delete conversation…</button>:
        <div role="group" aria-label="Confirm permanent deletion">
          <p>Permanently delete this conversation, including its previous versions? Character settings and long-term memory stay.</p>
          <button type="button" onClick={()=>setConfirmDelete(false)}>Cancel</button>
          <button type="button" disabled={!canEdit} onClick={()=>conversationAction("conversation.delete")}>Delete permanently</button>
        </div>}
      {versions&&<div className="archived-versions" aria-label="Archived revisions">
        {versions.length===0?<p>No previous versions on this page.</p>:versions.map(row=>
          <article key={row.cursor}><strong>{row.role==="user"?"You":selected?.name??"Companion"} · archived version {row.revision}</strong>
            <p>{row.text}</p></article>)}
        {versionNext!==null&&<button type="button" onClick={()=>loadVersions(versionNext)}>Older archived messages</button>}
      </div>}
    </details>
  </>;
  if(skin&&surface==="chat"){
    const {Layout,Transcript,Composer}=skin;
    return <Layout header={header} transcript={<Transcript messages={messages}
      character={selected?.name??"Companion"} conversationId={wire.current?.snapshot.conversationId??null}
      canEdit={canEdit} editing={editing} onEdit={setEditing} onCancel={()=>setEditing(null)} onRevise={revise}
      onRemember={message=>{
        if(!state)return;
        setEpisodeEdit({conversationId:state.conversationId,messageId:message.id,revision:message.revision,text:Array.from(message.text).slice(0,500).join("")});
        setEpisodeStatus("");setSettingsOpen(true);
      }}/>}
      composer={<Composer value={draft} onChange={setDraft} onSend={send} disabled={pending}
        sendDisabled={sendDisabled} inputRef={draftRef}>{voiceControls}<div className="row">{micControls}</div>{attachmentControls}</Composer>}
      settings={settings} conversationControls={conversationControls} settingsOpen={settingsOpen} onToggleSettings={()=>setSettingsOpen(open=>!open)} problem={problem}/>;
  }
  return <div className={presentation?"desktop-layout":"desktop-layout desktop-chat"}>
    {presentation&&avatarView}
    <main>
      {header}
      {voiceControls}
      <ol ref={transcript} aria-label="Transcript" aria-live="polite">
        {messages.map(m=><li key={m.id} data-status={m.status} data-role={m.role}><strong>{m.role==="user"?"You":selected?.name??"Companion"}</strong>
          <p>{m.text||(m.status==="streaming"?"…":"")}</p>{m.status==="interrupted"&&<small>Interrupted</small>}{m.status==="failed"&&<small>Failed</small>}</li>)}
      </ol>
      {problem&&<p role="alert">{problem}</p>}
      <form onSubmit={e=>{e.preventDefault();send();}}>
        <label htmlFor="input">Message</label>
        <textarea ref={draftRef} id="input" value={draft} placeholder="Say something…" onChange={e=>setDraft(e.target.value)} maxLength={16000}
          onKeyDown={e=>{if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();send();}}} disabled={pending}/>
        <div className="row"><button disabled={sendDisabled}>Send</button>
        {micControls}</div>
      </form>
      {settings}
    </main>
  </div>;
}
