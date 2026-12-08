import type { OpenExternal } from "../../../packages/session-backends/external";

export type FixtureMode="normal"|"disconnect"|"late"|"audio-gap"|"aborted";
/** Original mock service envelope. It does not emulate the user's API. */
export function makeExternalFixture(mode:FixtureMode,renderAudio:boolean) {
  const received:Parameters<OpenExternal>[0][]=[];
  const open:OpenExternal=async function*(request,signal){
    received.push(request);
    const scope={requestId:request.requestId,conversation:request.identity.conversation,character:request.identity.character};
    yield {...scope,kind:"started",responseId:"fixture-response"};
    if(mode==="late")yield {...scope,conversation:"incorrect",kind:"text",index:0,value:"Not our conversation."};
    yield {...scope,kind:"text",index:0,value:"Original fixture reply."};
    if(mode==="disconnect")return;
    if(mode==="aborted")await new Promise<void>((resolve,reject)=>{
      if(signal.aborted)reject(signal.reason);
      else signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
    });
    if(renderAudio){
      yield {...scope,kind:"pcm",offset:mode==="audio-gap"?10:0,value:new Uint8Array([1,2,3,4]).buffer};
      yield {...scope,kind:"audio.end"};
    }
    yield {...scope,kind:"finished"};
  };
  return {open,received};
}
