import { randomUUID } from "node:crypto";
import type { CompanionEvent } from "../../../../packages/contracts/companion";
import { segmentSpeech, type SpeechSegment } from "../../../../packages/speech/segments";
import type { Lane } from "../../../../packages/audio/clock";

type Send = (value:unknown)=>void;
type Voice = {label:string;synthesize:(text:string,signal:AbortSignal)=>Promise<ArrayBuffer>};
type SpeechJob = {lane:Omit<Lane,"utteranceId">;messageId:string;source:string;through:number;controller:AbortController;
  voice:Voice; waiting:SpeechSegment[];outstanding:Set<string>;running:boolean;sealed:boolean};
type ReplyFrame=Extract<CompanionEvent,{kind:"message.delta"|"message.final"}>;

/** Committed broker events are the only source. A snapshot or opening chat never schedules speech. */
export class ReplySpeech {
  private sink:Send|undefined;
  private job:SpeechJob|undefined;
  constructor(private readonly voice:()=>Voice|undefined,private readonly log:(code:string)=>void){}
  subscribe(sink:Send|undefined){this.clear();this.sink=sink;}
  clear(){this.job?.controller.abort();this.job=undefined;}
  accept(frame:CompanionEvent){
    if(frame.kind==="presentation.reset"||frame.kind==="turn.started"){this.clear();return;}
    if((frame.kind!=="message.delta"&&frame.kind!=="message.final")||!this.sink)return;
    if(frame.kind==="message.final"&&["failed","interrupted"].includes(frame.body.outcome)){
      this.clear();this.sink({type:"desktop.speech.stop"});return;
    }
    this.add(frame);
  }
  private add(frame:ReplyFrame){
    if(!frame.characterId||!frame.conversationId||!frame.turnId)return;
    if(this.job?.lane.turnId!==frame.turnId||this.job?.lane.epoch!==frame.epoch){
      this.clear();
      const voice=this.voice();
      if(!voice)return;
      this.job={lane:{sessionId:frame.sessionId,epoch:frame.epoch,turnId:frame.turnId,
        characterId:frame.characterId,conversationId:frame.conversationId},messageId:frame.body.messageId,
        source:"",through:0,controller:new AbortController(),voice,waiting:[],outstanding:new Set(),running:false,sealed:false};
    }
    const job=this.job;
    if(job.sealed||job.messageId!==frame.body.messageId)return;
    if(frame.kind==="message.delta"){
      if(frame.body.offsetUtf16!==job.source.length)return;
      job.source+=frame.body.textDelta;
    }else{
      job.source=frame.body.text;
      job.sealed=true;
    }
    try{
      for(const segment of segmentSpeech(job.source,job.sealed?"end":"boundary")){
        if(segment.startUtf16<job.through)continue;
        job.through=segment.endUtf16;job.waiting.push(segment);
      }
    }catch{job.sealed=true;this.log("speech_text_limit");}
    void this.pump(job);
  }
  done(utteranceId:string){
    const job=this.job;
    if(job?.outstanding.delete(utteranceId))void this.pump(job);
  }
  private async pump(job:SpeechJob){
    if(job.running||this.job!==job)return;
    job.running=true;
    try{
      while(this.job===job&&job.outstanding.size<2&&job.waiting.length){
        const segment=job.waiting.shift()!;
        const utteranceId=randomUUID();
        const signal=job.controller.signal;
        try{
          const pcm=await job.voice.synthesize(segment.text,signal);
          if(signal.aborted||this.job!==job)return;
          if(!pcm.byteLength||pcm.byteLength>2_880_000||pcm.byteLength%2)throw Error("Invalid speech segment");
          job.outstanding.add(utteranceId);
          this.sink?.({type:"desktop.speech.segment",lane:{...job.lane,utteranceId},pcm,label:job.voice.label});
          this.log("segment_ready");
        }catch(error){
          if(signal.aborted||this.job!==job)return;
          const stage=error instanceof Error&&"stage" in error&&typeof error.stage==="string" ? error.stage : "segment_failed";
          job.waiting.length=0;job.sealed=true;
          this.log(stage);this.sink?.({type:"desktop.speech.problem",message:"Speech output failed. The reply is still in chat."});
        }
      }
    }finally{job.running=false;}
  }
}
