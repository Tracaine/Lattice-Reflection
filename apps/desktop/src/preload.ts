import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("companionHost", {
  backup() { return ipcRenderer.invoke("companion:data","backup"); },
  restore() { return ipcRenderer.invoke("companion:data","restore"); },
  avatar(op: string, id: string) { return ipcRenderer.invoke("companion:avatar",op,id); },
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
