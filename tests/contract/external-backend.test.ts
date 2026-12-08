import { describe,expect,it } from "vitest";
import type { BackendEvent, BackendTurnRequest } from "../../packages/contracts/backend";
import { externalSession } from "../../packages/session-backends/external";
import { makeExternalFixture,type FixtureMode } from "../fixtures/external-server/fixture";

const turn:BackendTurnRequest = {
  scope:{characterId:"a",conversationId:"a1",channelId:"desktop",turnId:"turn"},
  input:{messageId:"message",text:"My message"},
  context:{instructions:"Private profile",memories:[{id:"private",text:"Do not forward this"}],history:[]},
};
function runFixture(mode:FixtureMode, options:{external?:boolean;voice?:boolean}={}) {
  const f=makeExternalFixture(mode,!!options.voice);
  const backend=externalSession({
    capabilities:{text:true,audio:options.voice?"pcm24_mono":"none",visualSuggestions:false,cancellation:"best_effort",
      contextOwner:options.external?"external":"companion"},
    identify:()=>({character:"mapped-character",conversation:"mapped-chat",peer:"mapped-peer"}),
    open:f.open,
  });
  const read=async(ctl=new AbortController())=>{
    const seen:BackendEvent[]=[];
    for await(const event of backend.runTurn(turn,ctl.signal))seen.push(event);
    return seen;
  };
  return {...f,backend,read};
}
describe("external session port",()=>{
  it("uses the mapped IDs and withholds local memory with external ownership",async()=>{
    const f=runFixture("normal",{external:true,voice:true});
    const events=await f.read();
    expect(f.received).toEqual([{requestId:"message",identity:{character:"mapped-character",conversation:"mapped-chat",peer:"mapped-peer"},text:"My message",context:null,history:[]}]);
    expect(events.map(e=>e.kind)).toEqual(["response.started","text.delta","audio","audio","response.finished"]);
  });
  it("passes allowed companion context and discards mis-scoped events",async()=>{
    const f=runFixture("late");
    expect((await f.read()).filter(e=>e.kind==="text.delta")).toEqual([{kind:"text.delta",index:0,text:"Original fixture reply."}]);
    expect(f.received[0]?.context).toEqual(turn.context);
  });
  it("fails on premature disconnect and noncontiguous audio without resubmission",async()=>{
    for(const mode of ["disconnect","audio-gap"] as const){
      const f=runFixture(mode,{voice:true});
      expect((await f.read()).at(-1)?.kind).toBe("response.failed");
      expect(f.received).toHaveLength(1);
    }
  });
  it("does not replay a cancelled request",async()=>{
    const f=runFixture("aborted");
    const ctl=new AbortController();
    const iterator=f.backend.runTurn(turn,ctl.signal)[Symbol.asyncIterator]();
    await iterator.next();await iterator.next();
    const next=iterator.next();ctl.abort();
    expect((await next).value).toEqual({kind:"response.cancelled"});
    expect((await iterator.next()).done).toBe(true);
    expect(f.received).toHaveLength(1);
  });
});
