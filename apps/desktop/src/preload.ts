import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("companionHost", {
  credentials(op:"status"|"save"|"remove", slot?:string, value?:string) {
    return ipcRenderer.invoke("companion:credentials",op,slot,value);
  },
  backup() { return ipcRenderer.invoke("companion:data","backup"); },
  restore() { return ipcRenderer.invoke("companion:data","restore"); },
  avatar(op: string, id: string, token?: string) { return ipcRenderer.invoke("companion:avatar",op,id,token); },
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
