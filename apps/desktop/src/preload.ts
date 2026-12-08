import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("companionHost", {
  credentials(op:"status"|"save"|"remove", slot?:string, value?:string) {
    return ipcRenderer.invoke("companion:credentials",op,slot,value);
  },
  backup() { return ipcRenderer.invoke("companion:data","backup"); },
  restore() { return ipcRenderer.invoke("companion:data","restore"); },
  avatar(op: string, id: string, token?: string) { return ipcRenderer.invoke("companion:avatar",op,id,token); },
  hostAction(action:string) {ipcRenderer.send("companion:host-action",action);},
  openAvatarMenu() {ipcRenderer.send("companion:menu");},
  drag(phase:string,x?:number,y?:number) {ipcRenderer.send("companion:drag",phase,x,y);},
  setVoiceState(enabled:boolean) {ipcRenderer.send("companion:voice-state",enabled);},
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
