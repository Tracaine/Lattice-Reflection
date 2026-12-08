import type { MouthShape } from "../contracts/avatar-speech";
import { openPlayback } from "./playback";
import { fixtureMouthWeight } from "../speech/mock";
export { hasMockUtterance, mockSpeech } from "../speech/mock";
import type { Lane } from "./clock";

export type Face = { shape:MouthShape; weight:number; speaking:boolean };
export const neutralFace:Face = {shape:"sil",weight:0,speaking:false};
export function estimateFace(pcm:ArrayBuffer,offset:number):Face {
  if(pcm.byteLength%2 || !Number.isFinite(offset) || offset<0)return neutralFace;
  const view=new DataView(pcm);
  const total=pcm.byteLength/2;
  let sum=0,n=0;
  for(let i=Math.max(0,Math.floor(offset));i<Math.min(total,offset+480);i++){const v=view.getInt16(i*2,true)/32768;sum+=v*v;n++;}
  const power=n?Math.sqrt(sum/n):0;
  if(power<.015)return {...neutralFace,speaking:true};
  return {shape:"aa",weight:Math.min(.7,(power-.015)*.7/.135),speaking:true};
}

export class DialogueAudio {
  private context:AudioContext|undefined;
  private node:Awaited<ReturnType<typeof openPlayback>>|undefined;
  private serial=0;
  private timer=0;
  face:Face=neutralFace;
  private level=0.72;
  private muted=false;
  constructor(private readonly show:(status:string)=>void, private readonly log:(code:string)=>void=()=>{}) {}
  async enable() {
    try {
      this.context??=new AudioContext({sampleRate:48000});
      await this.context.resume();
      if(this.context.state!=="running")throw Error("Output context did not start");
      this.log("context_running");
    }catch(error){this.log("context_failed");throw error;}
  }
  volume(muted:boolean,level:number){
    this.muted=muted;this.level=level;
    this.node?.volume(muted,level);
    if(muted)this.face=neutralFace;
    this.log(muted?"muted":level===0?"gain_zero":"gain_changed");
  }
  stop(clear=true){
    this.serial++;
    this.node?.dispose(); this.node=undefined; this.face=neutralFace;
    clearTimeout(this.timer);
    if(clear)this.show("");
    if(clear)this.log("stopped");
  }
  close(){this.stop(false);if(this.context&&this.context.state!=="closed")void this.context.close().catch(()=>{});}
  async play(pcm:ArrayBuffer,lane:Lane, diagnosticLabel:string, fixture=false){
    this.stop(false);
    const serial=this.serial;
    const context=this.context;
    if(!context||context.state!=="running") {this.log("context_not_running");this.show("Click Enable voice to hear replies.");return;}
    if(this.muted||this.level===0){this.log(this.muted?"playback_muted":"gain_zero");return;}
    if(!pcm.byteLength||pcm.byteLength%2){this.log("invalid_pcm");this.show("Invalid speech audio.");return;}
    let offset=0,chunk=0,ended=false,previous=0,weight=0;
    const total=pcm.byteLength/2;
    try {
      const node=await openPlayback(context,report=>{
        if(serial!==this.serial)return;
        if(report.state==="completed"||report.state==="failed"||report.state==="cancelled"){
          this.log(report.state==="failed"?"playback_failed":report.state==="completed"?"playback_completed":"playback_cancelled");
          this.stop(false);this.show(report.error?.message??(report.state==="completed"?"Voice ready":"Voice stopped"));return;
        }
        if((report.state==="playing"||report.state==="draining")&&!this.muted){
          const target=fixture?fixtureMouthWeight(report.playedSamples):estimateFace(pcm,report.playedSamples).weight;
          const elapsed=Math.max(0,report.playedSamples-previous)/24;
          previous=report.playedSamples;
          weight+= (target-weight)*(1-Math.exp(-elapsed/(target>weight?40:80)));
          this.face={shape:weight>.005?"aa":"sil",weight,speaking:true};
          this.show(diagnosticLabel);
        }else { this.face=neutralFace; weight=0; previous=report.playedSamples; }
        if(ended||!this.node)return;
        while(offset<total){
          const count=Math.min(480,total-offset);
          if(this.node.credit()<count||!this.node.enqueue({...lane,chunkIndex:chunk,sampleOffset:offset,sampleCount:count,pcm:pcm.slice(offset*2,(offset+count)*2)}))break;
          offset+=count;chunk++;
        }
        if(offset===total){ended=true;this.node.end(total);}
      });
      if(serial!==this.serial){node.dispose();return;}
      this.node=node;
      node.volume(this.muted,this.level);
      if(!node.start(lane))throw new Error("Could not start playback.");
      this.log("playback_started");
      this.timer=window.setTimeout(()=>{if(serial===this.serial){this.log("playback_stalled");this.stop(false);this.show("Audio playback stalled.");}},Math.ceil(total/24)+10000);
    }catch{if(serial===this.serial){this.log("playback_setup_failed");this.stop(false);this.show("Audio playback unavailable. The reply is saved in chat.");}}
  }
}
