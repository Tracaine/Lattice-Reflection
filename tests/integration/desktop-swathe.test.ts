import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { directBackend } from "../../packages/inference/adapters/compatible";
import { estimateFace } from "../../packages/audio/dialogue";
import { inspectVrm } from "../../packages/avatar/vrm-input";

afterEach(()=>vi.unstubAllGlobals());

const request = {
  scope:{characterId:randomUUID(),conversationId:randomUUID(),channelId:randomUUID(),turnId:randomUUID()},
  input:{messageId:randomUUID(),text:"query"},
  context:{instructions:"Be brief",memories:[{id:randomUUID(),text:"Reviewed fact"}],history:[]},
};
it("normalizes split LM Studio SSE and only sends reviewed scoped context",async()=>{
  const encoder=new TextEncoder();
  const fetch=vi.fn(async()=>new Response(new ReadableStream({start(c){
    for(const part of ["data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"he","llo\"}}]}\r\n\r\ndata: {\"choices\":[{\"index\":0,\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n"])c.enqueue(encoder.encode(part));
    c.close();
  }})));
  vi.stubGlobal("fetch",fetch);
  const output=await Array.fromAsync(directBackend({kind:"lmstudio",model:"local-test",port:1234,buffered:false}).runTurn(request,new AbortController().signal));
  expect(output.map(x=>x.kind)).toEqual(["response.started","text.delta","response.finished"]);
  expect(output[1]).toMatchObject({text:"hello"});
  expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:1234/v1/chat/completions",expect.objectContaining({body:expect.stringContaining("Reviewed fact"),redirect:"error"}));
});
it("fails a truncated SSE instead of presenting the reply as complete",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>new Response('data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\n')));
  const output=await Array.fromAsync(directBackend({kind:"lmstudio",model:"local-test",port:1234,buffered:false}).runTurn(request,new AbortController().signal));
  expect(output.at(-1)).toMatchObject({kind:"response.failed"});
});
it("does not resend failed or unconfigured hosted calls",async()=>{
  const fetch=vi.fn();vi.stubGlobal("fetch",fetch);
  expect((await Array.fromAsync(directBackend({kind:"openai",model:"configured",port:1234,buffered:false}).runTurn(request,new AbortController().signal))).at(-1))
    .toMatchObject({kind:"response.failed"});
  expect(fetch).not.toHaveBeenCalled();
});
it("drives offline fixture mouth from audio samples, not text tokens",()=>{
  const pcm=new Uint8Array(readFileSync(new URL("../../packages/audio/assets/mock.pcm",import.meta.url))).buffer;
  expect(pcm.byteLength).toBe(144000);
  expect(estimateFace(pcm,pcm.byteLength/2).shape).toBe("sil");
  expect(Array.from({length:60},(_,i)=>estimateFace(pcm,i*1000).shape).some(shape=>shape!=="sil")).toBe(true);
});
function vrm(extra:Record<string,unknown>={}){
  let json=JSON.stringify({buffers:[{byteLength:4}],extensions:{VRMC_vrm:{specVersion:"1.0",humanoid:{humanBones:{head:{node:0}}},meta:{name:"Test model"}}},...extra});
  json=json.padEnd(Math.ceil(json.length/4)*4," ");
  const h=Buffer.alloc(20);h.write("glTF",0);h.writeUInt32LE(2,4);h.writeUInt32LE(32+json.length,8);h.writeUInt32LE(json.length,12);h.write("JSON",16);
  const data=Buffer.alloc(12);data.writeUInt32LE(4,0);data.write("BIN\0",4);
  return new Uint8Array(Buffer.concat([h,Buffer.from(json),data])).buffer;
}
it("inspects an embedded VRM 1 without permitting external references",()=>{
  expect(inspectVrm(vrm()).name).toBe("Test model");
  expect(()=>inspectVrm(vrm({images:[{uri:"https://example.test/texture.png"}]}))).toThrow(/references/);
  expect(()=>inspectVrm(new ArrayBuffer(12))).toThrow();
});
