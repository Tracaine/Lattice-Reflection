import type { MicrophoneState } from "../../../packages/contracts/desktop-voice";
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("companionHost", {
  credentials(op:"status"|"save"|"remove", slot?:string, value?:string, scope?:string) {
    return ipcRenderer.invoke("companion:credentials",op,slot,value,scope);
  },
  buildInfo(){return ipcRenderer.invoke("companion:build-info");},
  openLogs(){return ipcRenderer.invoke("companion:open-logs");},
  backup() { return ipcRenderer.invoke("companion:data","backup"); },
  restore() { return ipcRenderer.invoke("companion:data","restore"); },
  avatar(op: string, id: string, token?: string) { return ipcRenderer.invoke("companion:avatar",op,id,token); },
  setMicState(state:MicrophoneState){ipcRenderer.send("companion:mic",state);},
  getMicState(){return ipcRenderer.invoke("companion:mic");},
  takeMicDraft(conversationId:string){ipcRenderer.send("companion:mic-take",conversationId);},
  onMicState(listener:(state:MicrophoneState)=>void){
    const handle=(_event:Electron.IpcRendererEvent,state:MicrophoneState)=>listener(state);
    ipcRenderer.on("companion:mic",handle);
    return ()=>ipcRenderer.removeListener("companion:mic",handle);
  },
  hostAction(action:string) {ipcRenderer.send("companion:host-action",action);},
  openAvatarMenu() {ipcRenderer.send("companion:menu");},
  drag(phase:string,x?:number,y?:number) {ipcRenderer.send("companion:drag",phase,x,y);},
  setVoiceState(enabled:boolean) {ipcRenderer.send("companion:voice-state",enabled);},
  setVoiceVolume(level:number) {ipcRenderer.send("companion:voice-volume",level);},
  getVoiceVolume() {return ipcRenderer.invoke("companion:voice-volume");},
  onVoiceVolume(listener:(level:number)=>void) {
    const handle=(_event:Electron.IpcRendererEvent,level:number)=>listener(level);
    ipcRenderer.on("companion:voice-volume",handle);
    return ()=>ipcRenderer.removeListener("companion:voice-volume",handle);
  },
  audioLog(code:string) {ipcRenderer.send("companion:audio-log",code);},
  getVoiceState() {return ipcRenderer.invoke("companion:voice-state");},
  onVoiceState(listener:(enabled:boolean)=>void) {
    const handle=(_event:Electron.IpcRendererEvent,value:boolean)=>listener(value);
    ipcRenderer.on("companion:voice-state",handle);
    return ()=>ipcRenderer.removeListener("companion:voice-state",handle);
  },
  onHostAction(listener:(action:string)=>void) {
    const handle=(_event:Electron.IpcRendererEvent,action:string)=>listener(action);
    ipcRenderer.on("companion:host-action",handle);
    return ()=>ipcRenderer.removeListener("companion:host-action",handle);
  },
  connect() {
    ipcRenderer.once("companion:port", event => {
      window.postMessage("companion:port", "companion://app", event.ports);
    });
    ipcRenderer.once("companion:lost", () => {
      window.postMessage("companion:lost", "companion://app");
    });
    ipcRenderer.send("companion:connect");
  },
});
