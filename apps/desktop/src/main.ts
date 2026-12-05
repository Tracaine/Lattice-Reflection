import { app, BrowserWindow, ipcMain, dialog, MessageChannelMain, net, protocol, safeStorage, session, utilityProcess } from "electron";
import { copyFileSync, appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, renameSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { ProviderVault } from "./vault";
import { isProviderSlot } from "../../../packages/contracts/credentials";
import { inspectVrm, maxAvatarBytes } from "../../../packages/avatar/vrm-input";

const origin = "companion://app";
const auditPath = process.env.OPEN_COMPANION_NETWORK_AUDIT;
if (process.env.OPEN_COMPANION_TEST_DATA) app.setPath("userData", process.env.OPEN_COMPANION_TEST_DATA);
else if (app.isPackaged) {
  const preview = join(app.getPath("appData"), "Lattice-Reflection-Preview");
  mkdirSync(preview, { recursive: true });
  app.setPath("userData", preview);
}
app.setName("Open Companion");
app.commandLine.appendSwitch("disable-background-networking");
protocol.registerSchemesAsPrivileged([{ scheme: "companion", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(() => {
  protocol.handle("companion", request => {
    const path = new URL(request.url).pathname;
    if (!["/index.html", "/renderer.js", "/style.css", "/playback-worklet.js", "/mock.pcm"].includes(path)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(join(__dirname, path.slice(1))).href);
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (request, callback) => {
    if (auditPath) appendFileSync(auditPath, request.method + " " + new URL(request.url).origin + "\n");
    callback({ cancel: true });
  });
  if (auditPath) appendFileSync(auditPath, "");
  const window = new BrowserWindow({
    width: 1150, height: 780, minWidth: 520, minHeight: 560,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: join(__dirname, "preload.cjs") },
  });
  const owner = (event: {sender:typeof window.webContents;senderFrame:{url:string}|null}) =>
    event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame?.url === origin + "/index.html";
  const pathFor = (id:unknown) => {
    if (typeof id !== "string" || !/^10000000-0000-4000-8000-[a-f0-9]{12}$/.test(id)) throw new Error("Invalid character.");
    return join(app.getPath("userData"),"avatars",id+".vrm");
  };
  ipcMain.handle("companion:avatar",async (event, op:unknown, id:unknown) => {
    if (!owner(event)) return {error:"Request not authorized."};
    try {
      const dest=pathFor(id);
      if(op==="clear"){rmSync(dest,{force:true});return {bytes:null};}
      if(op==="load") {
        if(!existsSync(dest))return {bytes:null};
        if(statSync(dest).size>maxAvatarBytes)throw new Error("Saved avatar is too large.");
        const bytes=new Uint8Array(readFileSync(dest)).buffer; inspectVrm(bytes);return {bytes};
      }
      if(op==="choose"){
        const picked=await dialog.showOpenDialog(window,{title:"Import a local VRM 1.0 avatar",properties:["openFile"],filters:[{name:"VRM model",extensions:["vrm"]}]});
        if(picked.canceled||!picked.filePaths[0])return {cancelled:true};
        const source=picked.filePaths[0];
        if(!statSync(source).isFile()||statSync(source).size>maxAvatarBytes)throw new Error("Choose a VRM file up to 25 MB.");
        const bytes=new Uint8Array(readFileSync(source)).buffer;
        inspectVrm(bytes);
        mkdirSync(join(app.getPath("userData"),"avatars"),{recursive:true});
        writeFileSync(dest+".pending",new Uint8Array(bytes));renameSync(dest+".pending",dest);
        return {bytes};
      }
      throw new Error("Unknown avatar operation.");
    }catch(error){return {error:error instanceof Error?error.message:"Could not load avatar."};}
  });
  session.defaultSession.setPermissionCheckHandler((contents,permission,requestingOrigin,details) =>
    contents===window.webContents && requestingOrigin===origin && permission==="media" && details.mediaType==="audio");
  session.defaultSession.setPermissionRequestHandler((contents, permission, respond, details) =>
    respond(contents===window.webContents && details.requestingUrl===origin+"/index.html" &&
      permission==="media" && "mediaTypes" in details && details.mediaTypes.length===1 && details.mediaTypes[0]==="audio"));
  const database = join(app.getPath("userData"),"companion.sqlite");
  const pending = database+".restore-pending";
  if(existsSync(pending)){
    const stamp=Date.now();
    for(const suffix of ["","-wal","-shm"]){ if(existsSync(database+suffix))copyFileSync(database+suffix,database+".before-restore-"+stamp+suffix); }
    for(const suffix of ["-wal","-shm"])rmSync(database+suffix,{force:true});
    renameSync(pending,database);
  }
  const broker = utilityProcess.fork(join(__dirname, "broker.cjs"), [database]);
  const vault = new ProviderVault(join(app.getPath("userData"), "provider-keys"), {
    available: async () => process.platform==="win32" && await safeStorage.isAsyncEncryptionAvailable(),
    seal: value => safeStorage.encryptStringAsync(value),
    open: async bytes => (await safeStorage.decryptStringAsync(bytes)).result,
  });
  ipcMain.handle("companion:credentials", async (event, op:unknown, slot:unknown, value:unknown) => {
    if(!owner(event))return {error:"Request not authorized."};
    try {
      if(op==="status")return {status:await vault.status()};
      if(!isProviderSlot(slot))return {error:"Choose a valid provider."};
      if(op==="save") {
        if(typeof value!=="string" || !/^[!-~]{1,4096}$/.test(value))
          return {error:"Enter a key without spaces."};
        if(!(await vault.status()).available)return {error:"OS-protected storage is unavailable. Use a launch environment variable instead."};
        await vault.save(slot,value);
        return {status:await vault.status(),message:"Provider key saved in Windows-protected storage."};
      }
      if(op==="remove") {
        await vault.remove(slot);
        return {status:await vault.status(),message:"Saved provider key removed."};
      }
      return {error:"Unknown credential operation."};
    } catch { return {error:"Could not update or read protected key storage."}; }
  });
  broker.on("message", (event:unknown) => {
    if(!event||typeof event!=="object")return;
    const req=event as Record<string,unknown>;
    if(req.type!=="credentials.resolve"||!isProviderSlot(req.slot)||typeof req.id!=="string"||!(/^[a-f0-9-]{36}$/.test(req.id)))return;
    const {id,slot}=req;
    const deliver=(data:Record<string,unknown>)=>{ if (broker.pid!==undefined) broker.postMessage({type:"credentials.resolved",id,...data}); };
    void vault.load(slot).then(value=>deliver({value}),()=>deliver({error:true})).catch(()=>{});
  });
  ipcMain.handle("companion:data",async(event,op:unknown)=>{
    if(!owner(event))return {error:"Request not authorized."};
    try{
      if(op==="backup"){
        const pick=await dialog.showSaveDialog(window,{title:"Save a conversation database backup",defaultPath:"Reflection-backup.sqlite",
          filters:[{name:"SQLite backup",extensions:["sqlite"]}]});
        if(pick.canceled||!pick.filePath)return {};
        if(resolve(pick.filePath).toLowerCase()===resolve(database).toLowerCase())throw new Error("Choose a separate backup location.");
        const temp=pick.filePath+".new-"+randomUUID();
        const id=randomUUID();
        const ok=await new Promise<boolean>(resolve=>{
          const wait=(_data:unknown)=>{const data=_data as {type:string;id:string;ok:boolean};if(data?.type==="owner.backup.result"&&data.id===id){cleanup();resolve(data.ok);}};
          const cleanup=()=>{clearTimeout(timer);broker.off("message",wait);};
          const timer=setTimeout(()=>{cleanup();resolve(false);},20000);broker.on("message",wait);broker.postMessage({type:"owner.backup",id,path:temp});
        });
        if(!ok)throw new Error("Could not complete backup. Your database was not changed.");
        renameSync(temp,pick.filePath);return {message:"Database backup saved."};
      }
      if(op==="restore"){
        const pick=await dialog.showOpenDialog(window,{title:"Select a Reflection database backup",properties:["openFile"],filters:[{name:"SQLite backup",extensions:["sqlite"]}]});
        if(pick.canceled||!pick.filePaths[0])return {};
        const source=pick.filePaths[0];
        if(resolve(source).toLowerCase()===resolve(database).toLowerCase())throw new Error("Choose the separate backup file.");
        if(!statSync(source).isFile()||statSync(source).size>256*1024*1024)throw new Error("Backup must be a local SQLite file below 256 MB.");
        const checking=pending+".checking";
        copyFileSync(source,checking);
        try{
          const check=new DatabaseSync(checking,{readOnly:true});
          try{
            const integrity=check.prepare("PRAGMA quick_check(1)").get();
            const version=check.prepare("SELECT version FROM schema_migrations ORDER BY version").all();
            const tables=check.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
            if(!integrity||Object.values(integrity)[0]!=="ok"||version.length!==1||version[0]?.version!==1||
              !["characters","messages","turns","conversations"].every(name=>tables.some(t=>t.name===name))) throw new Error("This is not a compatible, intact Reflection backup.");
          }finally{check.close();}
          const yes=await dialog.showMessageBox(window,{type:"warning",buttons:["Cancel","Restore on next launch"],defaultId:0,cancelId:0,
            message:"Replace the current Reflection database on the next launch?",detail:"The current database will be copied first. Avatar files are not changed."});
          if(yes.response!==1)return {};
          renameSync(checking,pending);
        }finally{rmSync(checking,{force:true});}
        return {message:"Restore queued. Close the whole app and start it again."};
      }
      return {error:"Unknown data action."};
    }catch(e){return {error:e instanceof Error?e.message:"Data operation failed."};}
  });
  window.webContents.on("will-navigate", event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  let connected = false;
  ipcMain.on("companion:connect", event => {
    if (connected || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame?.url !== origin + "/index.html") return;
    connected = true;
    const { port1, port2 } = new MessageChannelMain();
    broker.postMessage("connect", [port1]);
    window.webContents.postMessage("companion:port", null, [port2]);
  });
  broker.on("exit", () => { if (!window.isDestroyed()) window.webContents.send("companion:lost"); });
  window.on("closed", () => { broker.kill(); });
  void window.loadURL(origin + "/index.html");
});
app.on("window-all-closed", () => app.quit());
