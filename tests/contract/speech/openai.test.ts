import { describe, expect, it, vi } from "vitest";
import { openAISpeech } from "../../../packages/speech/adapters/openai";
import type { SpeechProviderEvent } from "../../../packages/contracts/avatar-speech";

const req={text:"A short reply.",utteranceId:"utterance",segmentId:"one",voiceBindingId:"separate"};
const s=()=>new AbortController().signal;
const collect=async(events:AsyncIterable<SpeechProviderEvent>)=>{
  const out:SpeechProviderEvent[]=[];for await(const ev of events)out.push(ev);return out;
};
const pcm=(...chunks:number[][])=>new Response(new ReadableStream<Uint8Array>({
  start(c){for(const ch of chunks)c.enqueue(Uint8Array.from(ch));c.close();},
}),{headers:{"Content-Type":"audio/pcm"}});
describe("independent OpenAI speech adapter",()=>{
  it("normalizes PCM when provider chunks split samples, with no invented visemes",async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(pcm([1],[2,3],[4,5,6]));
    const voice=openAISpeech({key:"speech-fixture",voice:"alloy",transport});
    expect((await collect(voice.synthesize(req,s()))).map(ev=>ev.kind==="audio"?
      {rate:ev.sampleRate,channels:ev.channels,data:[...new Uint8Array(ev.pcm)]}:ev.kind)).toEqual([
      {rate:24000,channels:1,data:[1,2]},{rate:24000,channels:1,data:[3,4,5,6]},"finished",
    ]);
    const [url,info]=transport.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/audio/speech");
    expect(info).toMatchObject({method:"POST",headers:{Authorization:"Bearer speech-fixture"},redirect:"error"});
    expect(JSON.parse(info!.body as string)).toEqual({model:"gpt-4o-mini-tts",input:req.text,voice:"alloy",response_format:"pcm"});
  });
  it("rejects incomplete PCM and never calls a provider after cancellation",async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(pcm([1]));
    const voice=openAISpeech({key:"test",voice:"alloy",transport});
    expect((await collect(voice.synthesize(req,s()))).at(-1)?.kind).toBe("failed");
    expect(await collect(voice.synthesize(req,AbortSignal.abort()))).toEqual([]);
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("aborts pending synthesis without leaking the provider error",async()=>{
    const ctl=new AbortController();
    const transport=vi.fn<typeof fetch>().mockImplementation((_url,init)=>new Promise((_resolve,reject)=>{
      init?.signal?.addEventListener("abort",()=>reject(new Error("sensitive upstream detail")),{once:true});
    }));
    const voice=openAISpeech({key:"test",voice:"alloy",transport});
    const pending=collect(voice.synthesize(req,ctl.signal));
    ctl.abort();
    expect(await pending).toEqual([]);
  });
  it("uses a 24 kHz mono WAV upload and returns a trimmed transcription",async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(Response.json({text:"  Only a draft.  "}));
    const voice=openAISpeech({key:"speech-fixture",voice:"alloy",transport});
    expect(await voice.transcribe({captureId:"capture",pcm:Uint8Array.from([0,0,1,2]).buffer,sampleRate:24000,channels:1,language:null},s()))
      .toEqual({text:"Only a draft.",language:null});
    const [url,info]=transport.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    const form=info!.body as FormData;
    expect(form.get("model")).toBe("gpt-4o-mini-transcribe");
    const wav=await (form.get("file") as Blob).arrayBuffer(),v=new DataView(wav);
    expect(new TextDecoder().decode(wav.slice(0,4))).toBe("RIFF");
    expect([v.getUint16(22,true),v.getUint32(24,true),v.getUint16(34,true),v.getUint32(40,true)]).toEqual([1,24000,16,4]);
    expect([...new Uint8Array(wav.slice(44))]).toEqual([0,0,1,2]);
  });
});
