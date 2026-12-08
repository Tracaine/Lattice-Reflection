import { expect, test, vi } from "vitest";
import { sanctuaryBackend } from "../../packages/session-backends/external/sanctuary";

const scope={characterId:"character",conversationId:"8a933f9d-0ee5-4961-adab-029354fc103e",channelId:"desktop",turnId:"turn"};
const request={scope,input:{messageId:"msg",text:"New text"},context:null,
  history:[{role:"assistant" as const,text:"Edited prior reply",partial:false}]};
const connection={baseUrl:"http://127.0.0.1:8100",userId:"explicit-user",characterId:"character"};

test("sends canonical history once and does not expose private diagnostics",async()=>{
  const transport=vi.fn(async (_url:URL, _init:RequestInit)=>new Response(
    'data: {"type":"memory_debug","injected_count":2,"silent_count":1,"recent_history_count":1,"system_prompt":"PRIVATE"}\r\n\r\n'+
    'data: {"text":"One sentence."}\n\ndata: [DONE]\n\n',{headers:{"Content-Type":"text/event-stream"}}));
  const events=[];
  for await(const event of sanctuaryBackend(connection,undefined,transport).runTurn(request,new AbortController().signal))events.push(event);
  expect(transport).toHaveBeenCalledTimes(1);
  const [url,init]=transport.mock.calls[0]!;
  expect(url.href).toBe("http://127.0.0.1:8100/chat/stream");
  expect(JSON.parse(String(init.body))).toEqual({
    message:"New text",session_id:scope.conversationId,user_id:"explicit-user",
    message_history:[{role:"assistant",content:"Edited prior reply"}],
  });
  expect(events.map(event=>event.kind)).toEqual(["response.started","memory.diagnostic","text.delta","response.finished"]);
  expect(events[1]).toEqual({kind:"memory.diagnostic",injectedCount:2,silentCount:1,historyCount:1});
  expect(JSON.stringify(events)).not.toContain("PRIVATE");
});

test("an SSE error followed by DONE cannot complete a failed reply",async()=>{
  const transport=async()=>new Response('data: {"type":"error","message":"private stack detail"}\n\ndata: [DONE]\n\n',
    {headers:{"Content-Type":"text/event-stream"}});
  const events=[];
  for await(const event of sanctuaryBackend(connection,undefined,transport).runTurn({...request,history:[]},new AbortController().signal))events.push(event);
  expect(events.at(-1)?.kind).toBe("response.failed");
  expect(JSON.stringify(events)).not.toContain("private stack detail");
});
