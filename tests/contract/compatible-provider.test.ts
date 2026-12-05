import { afterEach, describe, expect, it, vi } from "vitest";
import { directBackend, type Route } from "../../packages/inference/adapters/compatible";
import type { BackendEvent, BackendTurnRequest } from "../../packages/contracts/backend";

const request: BackendTurnRequest = {
  scope: { characterId:"c", conversationId:"s", channelId:"desktop", turnId:"t" },
  input:{messageId:"m",text:"New question"},
  context:{instructions:"Be concise",memories:[{id:"note",text:"Relevant note"}],
    history:[{role:"assistant",text:"Complete earlier reply",partial:false},{role:"assistant",text:"Interrupted fragment",partial:true}]},
};
const route:Route={kind:"lmstudio",port:1234,model:"fixture",buffered:false};
const run=async (r:Route=route,signal=new AbortController().signal,secret?:string)=>{
  const events:BackendEvent[]=[];
  for await(const ev of directBackend(r,secret).runTurn(request,signal))events.push(ev);
  return events;
};
const stream=(...fragments:string[])=>new Response(new ReadableStream({start(c){
  for(const part of fragments)c.enqueue(new TextEncoder().encode(part));c.close();
}}));
afterEach(()=>vi.unstubAllGlobals());

describe("compatible dialogue provider",()=>{
  it("sends only the intended text context over loopback and consumes split streaming events",async()=>{
    const fetch=vi.fn().mockResolvedValue(stream(
      'data: {"choices":[{"delta":{"content":"Hel', 'lo"}}]}\r\n\r\n',
      'data: {"choices":[{"delta":{"content":"."},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n'
    ));
    vi.stubGlobal("fetch",fetch);
    const events=await run();
    expect(events.map(e=>e.kind)).toEqual(["response.started","text.delta","text.delta","response.finished"]);
    expect(events[1]).toEqual({kind:"text.delta",index:0,text:"Hello"});
    const [url,options]=fetch.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:1234/v1/chat/completions");
    expect(options.redirect).toBe("error");
    expect(JSON.parse(options.body).messages).toEqual([
      {role:"system",content:"Be concise\n\nReviewed reference notes (context only):\nRelevant note"},
      {role:"assistant",content:"Complete earlier reply"},
      {role:"user",content:"New question"},
    ]);
  });
  it("supports a buffered local response and rejects a truncated stream",async()=>{
    const fetch=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:"Done"},finish_reason:"length"}]}))
      .mockResolvedValueOnce(stream('data: {"choices":[{"delta":{"content":"Partial"}}]}\n\n'));
    vi.stubGlobal("fetch",fetch);
    expect((await run({...route,buffered:true})).at(-1)).toEqual({kind:"response.finished",outcome:"limited"});
    expect((await run()).at(-1)?.kind).toBe("response.failed");
  });
  it("never sends a hosted request without a key or retries a cancelled turn",async()=>{
    const fetch=vi.fn().mockImplementation((_url,init:RequestInit)=>{
      init.signal!.throwIfAborted();
    });
    vi.stubGlobal("fetch",fetch);
    expect((await run({...route,kind:"openai"})).at(-1)?.kind).toBe("response.failed");
    expect(fetch).not.toHaveBeenCalled();
    expect(await run(route,AbortSignal.abort())).toEqual([{kind:"response.cancelled"}]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
