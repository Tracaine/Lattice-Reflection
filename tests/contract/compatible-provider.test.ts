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
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("OpenRouter Free development route",()=>{
  const free:Route={kind:"openrouter",port:1234,model:"openrouter/free",buffered:false};
  it("posts the exact free router and zero price ceilings to Chat Completions",async()=>{
    const fetch=vi.fn().mockResolvedValue(stream(
      ': OPENROUTER PROCESSING\n\n',
      'data: {"model":"fixture-free","choices":[{"delta":{"content":"Ready"},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ));
    vi.stubGlobal("fetch",fetch);
    expect((await run(free,undefined,"fixture-key")).at(-1)).toEqual({kind:"response.finished",outcome:"completed"});
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url,options]=fetch.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(options).toMatchObject({redirect:"error",method:"POST",headers:{Authorization:"Bearer fixture-key"}});
    const body=JSON.parse(options.body);
    expect(body).toMatchObject({model:"openrouter/free",stream:true,provider:{max_price:{prompt:0,completion:0,request:0}}});
    expect(body).not.toHaveProperty("models");
    expect(body).not.toHaveProperty("route");
  });
  it.each([402,429,503])("does not substitute a model on HTTP %s",async(status)=>{
    const fetch=vi.fn().mockResolvedValue(Response.json({error:{message:"private provider details"}},{status}));
    vi.stubGlobal("fetch",fetch);
    const events=await run(free,undefined,"fixture-key");
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe("response.failed");
    expect(JSON.stringify(events)).not.toContain("private provider details");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("does not send on a missing key and keeps another OpenRouter model a separate choice",async()=>{
    const fetch=vi.fn().mockResolvedValue(stream('data: {"choices":[{"delta":{"content":"Ready"},"finish_reason":"stop"}]}\n\n'));
    vi.stubGlobal("fetch",fetch);
    expect(await run(free)).toMatchObject([{kind:"response.failed",error:{message:"Add an OpenRouter key under Provider keys to use OpenRouter Free."}}]);
    expect(fetch).not.toHaveBeenCalled();
    await run({...free,model:"explicit/custom"},undefined,"fixture-key");
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).not.toHaveProperty("provider");
  });
});
