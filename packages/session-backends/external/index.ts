import { randomUUID } from "node:crypto";
import type { BackendCapabilities, BackendEvent, BackendTurnRequest, SessionBackend } from "../../contracts/backend";

export type ExternalIdentity = { character:string; conversation:string; peer:string };
export type OpenExternal = (input:{
  requestId:string;
  identity:ExternalIdentity;
  text:string;
  context:BackendTurnRequest["context"];
  history:NonNullable<BackendTurnRequest["history"]>;
},signal:AbortSignal) => AsyncIterable<unknown>;
type Settings = {
  capabilities:BackendCapabilities;
  identify:(request:BackendTurnRequest["scope"])=>ExternalIdentity;
  open:OpenExternal;
  timeoutMs?:number;
  failureMessage?:(reason:unknown)=>string;
};
class ExternalProtocolError extends Error {}
const terminal=(message:string):BackendEvent => ({
  kind:"response.failed",error:{code:"dependency_failed",message,retryable:false,diagnosticId:randomUUID()},
});
/** No vendor wire assumptions here. The configured transport must map its events to the
 * fixture's bounded envelope. This adapter never reconnects or submits a turn twice. */
export function externalSession({capabilities,identify,open,timeoutMs=120000,failureMessage}:Settings):SessionBackend {
  const negotiated=Object.freeze({...capabilities});
  return {
    capabilities:()=>({...negotiated}),
    async *runTurn(request,stop) {
      if(stop.aborted)return;
      const identity=identify(request.scope),requestId=request.input.messageId;
      if(![identity.character,identity.conversation,identity.peer,requestId].every(x=>typeof x==="string"&&x.length>0&&x.length<=128))
        {yield terminal("External conversation mapping is invalid.");return;}
      const timeout=AbortSignal.timeout(timeoutMs),signal=AbortSignal.any([timeout,stop]);
      let index=0,bytes=0,chars=0,audioEnded=false,started=false,frames=0;
      try{
        const stream=open({requestId,identity,text:request.input.text,
          context:negotiated.contextOwner==="external"?null:request.context,history:request.history??[]},signal);
        for await(const raw of stream){
          signal.throwIfAborted();
          if(++frames>10000)throw new ExternalProtocolError("Too many external response events.");
          if(!raw||typeof raw!=="object")throw new ExternalProtocolError("Malformed external response.");
          const r=raw as Record<string,unknown>;
          if(r.requestId!==requestId||r.conversation!==identity.conversation||r.character!==identity.character)continue;
          if(r.kind==="started"){
            if(started)throw new ExternalProtocolError("Duplicate external response start.");
            if(typeof r.responseId!=="string"||r.responseId.length>128)throw new ExternalProtocolError("Invalid external response identifier.");
            started=true;yield {kind:"response.started",externalResponseId:r.responseId};continue;
          }
          if(r.kind==="failed"){yield terminal(failureMessage?.(r.reason)??"External session could not complete this turn.");return;}
          if(r.kind==="cancelled"){yield {kind:"response.cancelled"};return;}
          if(!started)throw new ExternalProtocolError("External response did not start.");
          if(r.kind==="text"){
            if(!negotiated.text||r.index!==index||typeof r.value!=="string"||!r.value.length||
               !r.value.isWellFormed()||(chars+=r.value.length)>32768)throw new ExternalProtocolError("External text is out of order or too large.");
            yield {kind:"text.delta",index:index++,text:r.value};
          }else if(r.kind==="memory"&&negotiated.contextOwner==="external"){
            const number=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=1_000_000?Number(value):null;
            yield {kind:"memory.diagnostic",injectedCount:number(r.injectedCount),silentCount:number(r.silentCount),historyCount:number(r.historyCount)};
          }else if(r.kind==="pcm"){
            const pcm=r.value;
            if(negotiated.audio!=="pcm24_mono"||audioEnded||!(pcm instanceof ArrayBuffer)||!pcm.byteLength||
               pcm.byteLength%2||pcm.byteLength>96000||r.offset!==bytes/2||(bytes+=pcm.byteLength)>5760000)
              throw new ExternalProtocolError("External audio is out of order or invalid.");
            yield {kind:"audio",event:{kind:"audio",pcm,sampleRate:24000,channels:1}};
          }else if(r.kind==="audio.end"){
            if(negotiated.audio!=="pcm24_mono"||audioEnded||!bytes)throw new ExternalProtocolError("Invalid external audio completion.");
            audioEnded=true;yield {kind:"audio",event:{kind:"finished"}};
          }else if(r.kind==="finished"){
            if(negotiated.audio==="pcm24_mono"&&!audioEnded)throw new ExternalProtocolError("External audio ended without completion.");
            if(negotiated.text&&index===0)throw new ExternalProtocolError("External session produced no text.");
            yield {kind:"response.finished",outcome:r.outcome==="limited"||r.outcome==="filtered"?r.outcome:"completed"};return;
          }else{
            throw new ExternalProtocolError("Unknown external response event.");
          }
        }
        signal.throwIfAborted();
        yield terminal("External response disconnected before finishing.");
      }catch(error){
        if(stop.aborted){yield {kind:"response.cancelled"};return;}
        yield terminal(timeout.aborted?"External session timed out.":error instanceof ExternalProtocolError?error.message:"External session transport failed.");
      }
    },
  };
}
