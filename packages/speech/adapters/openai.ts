import { randomUUID } from "node:crypto";
import type { PublicError } from "../../contracts/common";
import type { SpeechProvider } from "../../contracts/avatar-speech";

const api = "https://api.openai.com/v1/audio/";
export const maxCaptureSamples = 1_440_000; // 60 seconds at 24 kHz
const maxSpeech = 5_760_000; // 120 seconds of PCM
function pcmWav(pcm:ArrayBuffer) {
  if (!pcm.byteLength || pcm.byteLength%2 || pcm.byteLength>2*maxCaptureSamples) throw Error("Record up to 60 seconds of audio.");
  const output=new Uint8Array(44+pcm.byteLength);
  const view=new DataView(output.buffer);
  const ascii=(index:number,s:string)=>output.set(new TextEncoder().encode(s),index);
  ascii(0,"RIFF"); view.setUint32(4,pcm.byteLength+36,true); ascii(8,"WAVEfmt ");
  view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,1,true);
  view.setUint32(24,24000,true); view.setUint32(28,48000,true);
  view.setUint16(32,2,true); view.setUint16(34,16,true); ascii(36,"data");
  view.setUint32(40,pcm.byteLength,true); output.set(new Uint8Array(pcm),44);
  return output;
}
function problem(message:string):PublicError {
  return { code:"dependency_failed",message,retryable:true,diagnosticId:randomUUID() };
}
export function openAISpeech({key,voice,transport=fetch,timeoutMs=45000,transcriptionUrl=api+"transcriptions",transcriptionModel="gpt-4o-mini-transcribe"}:{
  key:string; voice:string; transport?:typeof fetch; timeoutMs?:number; transcriptionUrl?:string; transcriptionModel?:string;
}):SpeechProvider {
  const headers={Authorization:"Bearer "+key};
  return {
    async *synthesize(request,stop) {
      const timeout=AbortSignal.timeout(timeoutMs);
      const signal=AbortSignal.any([stop,timeout]);
      try {
        if (!request.text.trim() || request.text.length>4000) throw Error("Reply exceeds the speech text limit.");
        signal.throwIfAborted();
        const res=await transport(api+"speech",{
          method:"POST",headers:{...headers,"Content-Type":"application/json"},redirect:"error",signal,
          body:JSON.stringify({model:"gpt-4o-mini-tts",voice,input:request.text,response_format:"pcm"}),
        });
        if(!res.ok||!res.body) throw Error("Speech provider HTTP "+res.status+".");
        const type=res.headers.get("content-type");
        if (type && !/^(audio\/|application\/octet-stream\b)/i.test(type)) throw Error("Speech provider did not return audio.");
        const reader=res.body.getReader(); let total=0,carry=-1;
        try {
          while(true) {
            signal.throwIfAborted();
            const result=await reader.read();
            if (!result.value && result.done) break;
            if(!result.value?.byteLength)continue;
            const input=result.value;
            total+=input.length;
            if(total>maxSpeech)throw Error("Speech exceeded two minutes.");
            const size=(input.length+Number(carry>=0)) & ~1;
            const aligned=new Uint8Array(size);
            let offset=0;
            if(carry>=0){aligned[0]=carry;offset=1;}
            aligned.set(input.subarray(0,size-offset),offset);
            carry=input.length>size-offset ? input[input.length-1]! : -1;
            if(size) yield {kind:"audio",pcm:aligned.buffer,sampleRate:24000,channels:1};
          }
          signal.throwIfAborted();
          if(!total||carry>=0)throw Error("Speech response was not valid 24 kHz PCM.");
          yield {kind:"finished"};
        } finally { void reader.cancel().catch(()=>{}); reader.releaseLock(); }
      } catch(error) {
        if(stop.aborted)return;
        const text=timeout.aborted?"Speech request timed out.":error instanceof Error&&error.name==="Error"?error.message:"Could not read the speech response.";
        yield {kind:"failed",error:problem(text)};
      }
    },
    async transcribe(input,stop) {
      if(input.sampleRate!==24000||input.channels!==1)throw Error("Unexpected microphone audio format.");
      const signal=AbortSignal.any([stop,AbortSignal.timeout(timeoutMs)]);
      const form=new FormData();
      form.append("model",transcriptionModel);
      form.append("file",new Blob([pcmWav(input.pcm)],{type:"audio/wav"}),"capture.wav");
      if(input.language)form.append("language",input.language);
      signal.throwIfAborted();
      const response=await transport(transcriptionUrl,{method:"POST",redirect:"error",signal,headers:key?headers:{},body:form});
      if(!response.ok||!response.body)throw Error("Transcription provider HTTP "+response.status+".");
      const reader=response.body.getReader(); const decoder=new TextDecoder(); let text="",bytes=0;
      try {
        while(true) {
          signal.throwIfAborted();
          const {done,value}=await reader.read();
          if(done)break;
          if((bytes+=value.byteLength)>262144)throw Error("Transcription response exceeded the size limit.");
          text+=decoder.decode(value,{stream:true});
        }
        signal.throwIfAborted();
        const result=JSON.parse(text+decoder.decode()) as {text?:unknown;language?:unknown};
        if(typeof result.text!=="string"||!result.text.trim())throw Error("No words detected.");
        return {text:result.text.trim().slice(0,16000),language:typeof result.language==="string"?result.language.slice(0,32):null};
      } finally { void reader.cancel().catch(()=>{}); reader.releaseLock(); }
    },
  };
}
