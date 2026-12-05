import type { MouthShape } from "../contracts/avatar-speech";
import { openPlayback } from "./playback";
import type { Lane } from "./clock";

export type Face = { shape:MouthShape; weight:number; speaking:boolean };
export const neutralFace:Face = {shape:"sil",weight:0,speaking:false};
export function estimateFace(pcm:ArrayBuffer,offset:number):Face {
  const view=new DataView(pcm);
  const total=pcm.byteLength/2;
  let sum=0,n=0;
  for(let i=Math.floor(offset);i<Math.min(total,offset+360);i+=6){const v=view.getInt16(i*2,true)/32768;sum+=v*v;n++;}
  const power=n?Math.sqrt(sum/n):0;
  if(power<.012)return {...neutralFace,speaking:true};
  const shapes:MouthShape[]=["aa","ih","oh","ee","ou"];
  return {shape:shapes[Math.floor(offset/2100)%shapes.length]!,weight:Math.min(1,power*7),speaking:true};
}

export class DialogueAudio {
  private context:AudioContext|undefined;
  private node:Awaited<ReturnType<typeof openPlayback>>|undefined;
  private serial=0;
  private timer=0;
  face:Face=neutralFace;
  private level=0.72;
  private muted=false;
  constructor(private readonly show:(status:string)=>void) {}
  async enable() {
    this.context??=new AudioContext({sampleRate:48000});
    await this.context.resume();
  }
  volume(muted:boolean,level:number){
    this.muted=muted;this.level=level;
    this.node?.volume(muted,level);
    if(muted)this.face=neutralFace;
  }
  stop(clear=true){
    this.serial++;
    this.node?.dispose(); this.node=undefined; this.face=neutralFace;
    clearTimeout(this.timer);
    if(clear)this.show("");
  }
  close(){this.stop(false);if(this.context&&this.context.state!=="closed")void this.context.close().catch(()=>{});}
  async play(pcm:ArrayBuffer,lane:Lane, diagnosticLabel:string){
    this.stop(false);
    const serial=this.serial;
    const context=this.context;
    if(!context||context.state!=="running") {this.show("Click Enable voice to hear replies.");return;}
    if(this.muted)return;
    if(!pcm.byteLength||pcm.byteLength%2){this.show("Invalid speech audio.");return;}
    let offset=0,chunk=0,ended=false;
    const total=pcm.byteLength/2;
    try {
      const node=await openPlayback(context,report=>{
        if(serial!==this.serial)return;
        if(report.state==="completed"||report.state==="failed"||report.state==="cancelled"){
          this.stop(false);this.show(report.error?.message??(report.state==="completed"?"Voice ready":"Voice stopped"));return;
        }
        if((report.state==="playing"||report.state==="draining")&&!this.muted){
          this.face=estimateFace(pcm,report.playedSamples);
          this.show(diagnosticLabel);
        }else this.face=neutralFace;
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
      this.timer=window.setTimeout(()=>{if(serial===this.serial){this.stop(false);this.show("Audio playback stalled.");}},Math.ceil(total/24)+10000);
    }catch{if(serial===this.serial){this.stop(false);this.show("Audio playback unavailable. The reply is saved in chat.");}}
  }
}
