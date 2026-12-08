import { app, BrowserWindow, ipcMain, dialog, Menu, MessageChannelMain, net, protocol, safeStorage, screen, session, shell, utilityProcess } from "electron";
import { copyFileSync, appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, renameSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { ProviderVault } from "./vault";
import { sanctuaryBaseUrl } from "../../../packages/session-backends/external/sanctuary";
import { compatibleBaseUrl } from "../../../packages/inference/adapters/compatible/url";
import type { MicrophoneState } from "../../../packages/contracts/desktop-voice";
import { isProviderSlot } from "../../../packages/contracts/credentials";
import { previewLog } from "./main/preview-log";
import { AvatarAssets, readCandidate } from "./main/assets/avatar-assets";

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
    if (!["/index.html", "/renderer.js", "/avatar.html", "/avatar.js", "/chat.html", "/chat.js", "/chat.css", "/style.css", "/playback-worklet.js", "/mock.pcm"].includes(path)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(join(__dirname, path.slice(1))).href);
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (request, callback) => {
    if (auditPath) appendFileSync(auditPath, request.method + " " + new URL(request.url).origin + "\n");
    callback({ cancel: true });
  });
  if (auditPath) appendFileSync(auditPath, "");
  const combined = app.commandLine.hasSwitch("combined-preview");
  const avatarPage = combined ? "/index.html" : "/avatar.html";
  const positionPath = join(app.getPath("userData"), "avatar-position.json");
  const logPath = join(app.getPath("userData"), "preview-diagnostics.jsonl");
  const webPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false,
    preload: join(__dirname, "preload.cjs") };
  const window = new BrowserWindow(combined ? {
    width:1150,height:780,minWidth:520,minHeight:560,webPreferences,
  } : {
    width:340,height:520,transparent:true,frame:false,hasShadow:false,resizable:false,
    backgroundColor:"#00000000",alwaysOnTop:true,skipTaskbar:true,show:false,webPreferences:{...webPreferences,autoplayPolicy:"no-user-gesture-required"},
  });
  let chat:BrowserWindow|null=null;
  const protect = (view:BrowserWindow) => {
    view.webContents.on("will-navigate", event => event.preventDefault());
    view.webContents.setWindowOpenHandler(() => ({ action:"deny" }));
  };
  protect(window);
  type Sender = {sender:typeof window.webContents;senderFrame:{url:string}|null};
  const from = (event:Sender, view:BrowserWindow|null, path:string) =>
    !!view && !view.isDestroyed() && event.sender === view.webContents &&
    event.senderFrame === view.webContents.mainFrame && (event.senderFrame?.url === origin+path || path === "/chat.html" && event.senderFrame?.url === origin+path+"?settings=1");
  const fromAvatar = (event:Sender) => from(event,window,avatarPage);
  const fromChat = (event:Sender) => from(event,chat,"/chat.html");
  const owner = (event:Sender) => fromAvatar(event)||fromChat(event);
  ipcMain.handle("companion:build-info",event=>owner(event)?process.env.REFLECTION_BUILD_ID??"local build":null);
  ipcMain.handle("companion:open-logs",event=>{
    if(!owner(event))return false;
    shell.showItemInFolder(logPath);
    return true;
  });
  const showChat = (settings=false) => {
    if (combined) { window.show(); return; }
    if (chat && !chat.isDestroyed()) {
      chat.show(); chat.focus();
      if (settings) chat.webContents.send("companion:host-action","settings");
      return;
    }
    const panel = new BrowserWindow({width:750,height:820,minWidth:430,minHeight:460,show:false,webPreferences});
    chat=panel;
    protect(panel);
    panel.setMenuBarVisibility(false);
    panel.once("ready-to-show",()=>{if (!panel.isDestroyed()) panel.show();});
    panel.on("closed",()=>{if(chat===panel)chat=null;previewLog(logPath,"host.chat_closed");});
    void panel.loadURL(origin+"/chat.html"+(settings?"?settings=1":""));
    previewLog(logPath,"host.chat_opened");
  };
  const avatars = new AvatarAssets(join(app.getPath("userData"), "avatars"));
  ipcMain.handle("companion:avatar",async (event, op:unknown, id:unknown, token:unknown) => {
    if (!fromAvatar(event)) return {error:"Request not authorized."};
    try {
      if (typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) throw new Error("Invalid character.");
      const profiles=new DatabaseSync(database,{readOnly:true});
      try {
        if(!profiles.prepare("SELECT 1 FROM characters WHERE id=? AND deletedAtMs IS NULL").get(id))throw new Error("Unknown character.");
      }finally{profiles.close();}
      if (op === "load") return {bytes:avatars.load(id)};
      if (op === "clear") { avatars.clear(id); return {bytes:null}; }
      if ((op === "commit" || op === "discard") && typeof token === "string") {
        if (op === "commit") avatars.commit(id, token);
        else avatars.discard(id, token);
        return {};
      }
      if (op === "choose") {
        const picked = await dialog.showOpenDialog(window,{title:"Import a local VRM avatar",properties:["openFile"],filters:[{name:"VRM model",extensions:["vrm"]}]});
        if(picked.canceled || !picked.filePaths[0])return {cancelled:true};
        const bytes = readCandidate(picked.filePaths[0]);
        return {bytes, token:avatars.stage(id, bytes)};
      }
      throw new Error("Unknown avatar operation.");
    } catch(error) { return {error:error instanceof Error?error.message:"Could not load avatar."}; }
  });
  session.defaultSession.setPermissionCheckHandler((contents,permission,requestingOrigin,details) =>
    (contents===window.webContents) && requestingOrigin===origin && permission==="media" && details.mediaType==="audio");
  session.defaultSession.setPermissionRequestHandler((contents, permission, respond, details) =>
    respond(contents===window.webContents&&details.requestingUrl===origin+avatarPage&&
      permission==="media"&&"mediaTypes" in details&&details.mediaTypes.length===1&&details.mediaTypes[0]==="audio"));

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
  ipcMain.handle("companion:credentials", async (event, op:unknown, slot:unknown, value:unknown, scope:unknown) => {
    if(!owner(event))return {error:"Request not authorized."};
    try {
      if(op==="status")return {status:await vault.status()};
      if(!isProviderSlot(slot))return {error:"Choose a valid provider."};
      if(op==="save") {
        if(typeof value!=="string" || !/^[!-~]{1,4096}$/.test(value))
          return {error:"Enter a key without spaces."};
        if(!(await vault.status()).available)return {error:"OS-protected storage is unavailable. Use a launch environment variable instead."};
        const address=slot==="sanctuary"&&typeof scope==="string"?sanctuaryBaseUrl(scope):(slot==="lmstudio"||slot==="compatible")&&typeof scope==="string" ?
          compatibleBaseUrl(scope,slot==="lmstudio") : undefined;
        if((slot==="compatible"||slot==="sanctuary")&&!address)return {error:"Save the connection endpoint before adding its key."};
        await vault.save(slot,value,address);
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
    void vault.load(slot,typeof req.scope==="string"?req.scope:undefined).then(value=>deliver({value}),()=>deliver({error:true})).catch(()=>{});
  });
  ipcMain.handle("companion:data",async(event,op:unknown)=>{
    if(!owner(event))return {error:"Request not authorized."};
    try{
      if(op==="backup"){
        const pick=await dialog.showSaveDialog(chat??window,{title:"Save a conversation database backup",defaultPath:"Reflection-backup.sqlite",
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
        const pick=await dialog.showOpenDialog(chat??window,{title:"Select a Reflection database backup",properties:["openFile"],filters:[{name:"SQLite backup",extensions:["sqlite"]}]});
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
            if(!integrity||Object.values(integrity)[0]!=="ok"||![1,2,3].includes(version.length)||version.some((row,i)=>row.version!==i+1)||
              !["characters","messages","turns","conversations"].every(name=>tables.some(t=>t.name===name))) throw new Error("This is not a compatible, intact Reflection backup.");
          }finally{check.close();}
          const yes=await dialog.showMessageBox(chat??window,{type:"warning",buttons:["Cancel","Restore on next launch"],defaultId:0,cancelId:0,
            message:"Replace the current Reflection database on the next launch?",detail:"The current database will be copied first. Avatar files are not changed."});
          if(yes.response!==1)return {};
          renameSync(checking,pending);
        }finally{rmSync(checking,{force:true});}
        return {message:"Restore queued. Close the whole app and start it again."};
      }
      return {error:"Unknown data action."};
    }catch(e){return {error:e instanceof Error?e.message:"Data operation failed."};}
  });
  const connected = new Set<number>();
  ipcMain.on("companion:connect", event => {
    if (!owner(event) || connected.has(event.sender.id)) return;
    const id=event.sender.id;
    connected.add(id);
    event.sender.once("destroyed",()=>connected.delete(id));
    const { port1, port2 } = new MessageChannelMain();
    const surface=fromChat(event)?"chat":combined?"combined":"avatar";
    broker.postMessage({type:"connect",surface}, [port1]);
    event.sender.postMessage("companion:port", null, [port2]);
  });
  broker.on("exit", () => {
    for(const view of [window,chat]) if (view&&!view.isDestroyed()) view.webContents.send("companion:lost");
  });
  let saveTimer:ReturnType<typeof setTimeout>|undefined;
  const savePosition = () => {
    if(combined||window.isDestroyed()) return;
    const [x,y]=window.getPosition();
    try {writeFileSync(positionPath+".tmp",JSON.stringify({x,y}));renameSync(positionPath+".tmp",positionPath);}
    catch {previewLog(logPath,"host.position_failed");}
  };
  if(!combined) {
    const constrain = (x:number,y:number) => {
      const area=screen.getDisplayNearestPoint({x:x+170,y:y+130}).workArea;
      const {width:w,height:h}=window.getBounds();
      return [Math.max(area.x-w+48,Math.min(x,area.x+area.width-48)),
        Math.max(area.y,Math.min(y,area.y+area.height-Math.min(h,64)))] as const;
    };
    const work=screen.getPrimaryDisplay().workArea;
    let x=work.x+work.width-365,y=work.y+work.height-555;
    try {
      const saved=JSON.parse(readFileSync(positionPath,"utf8"));
      if(Number.isSafeInteger(saved.x)&&Number.isSafeInteger(saved.y)){x=saved.x;y=saved.y;}
    } catch { /* First launch. */ }
    window.setPosition(...constrain(x,y));
    window.on("move",()=>{clearTimeout(saveTimer);saveTimer=setTimeout(savePosition,180);});
    window.on("close",()=>{clearTimeout(saveTimer);savePosition();});
    window.once("ready-to-show",()=>window.showInactive());
    let microphone:MicrophoneState={conversationId:null,recording:false,status:"",devices:[],draft:null};
    const sendMic=()=>{if(chat&&!chat.isDestroyed())chat.webContents.send("companion:mic",microphone);};
    ipcMain.on("companion:mic", (event,update:unknown)=>{
      if(!fromAvatar(event)||!update||typeof update!=="object")return;
      const state=update as MicrophoneState;
      if(typeof state.recording!=="boolean"||typeof state.status!=="string"||state.status.length>300||
        !Array.isArray(state.devices)||state.devices.length>30||
        state.conversationId!==null&&(typeof state.conversationId!=="string"||!(/^[a-f0-9-]{36}$/.test(state.conversationId)))||
        state.draft!==null&&(typeof state.draft!=="string"||state.draft.length>16000))return;
      const devices=state.devices.filter(d=>d&&typeof d.id==="string"&&d.id.length<=256&&typeof d.label==="string"&&d.label.length<=256);
      microphone={...state,devices};sendMic();
    });
    ipcMain.handle("companion:mic",event=>fromChat(event)?microphone:null);
    ipcMain.on("companion:mic-take",(event,conversationId:unknown)=>{
      if(fromChat(event)&&conversationId===microphone.conversationId){
        microphone={...microphone,draft:null};
        if(!window.isDestroyed())window.webContents.send("companion:host-action","mic.draft.taken");
      }
    });
    let voiceEnabled=false;
    let voiceVolume=.72;
    ipcMain.on("companion:audio-log",(event,code:unknown)=>{
      if(fromAvatar(event)&&typeof code==="string"&&/^[a-z_]{1,40}$/.test(code))previewLog(logPath,"audio.output",code);
    });
    ipcMain.on("companion:voice-volume",(event,level:unknown)=>{
      if(fromChat(event)&&typeof level==="number"&&Number.isFinite(level)&&level>=0&&level<=1){
        voiceVolume=level;
        window.webContents.send("companion:voice-volume",level);
      }
    });
    ipcMain.handle("companion:voice-volume",event=>owner(event)?voiceVolume:.72);
    const sendAvatar = (action:string) => {if(!window.isDestroyed())window.webContents.send("companion:host-action",action);};
    ipcMain.on("companion:voice-state",(event,enabled:unknown)=>{
      if(fromAvatar(event)&&typeof enabled==="boolean"){
        voiceEnabled=enabled;
        if(chat&&!chat.isDestroyed())chat.webContents.send("companion:voice-state",voiceEnabled);
      }
    });
    ipcMain.handle("companion:voice-state",event=>owner(event)&&voiceEnabled);
    ipcMain.on("companion:host-action",(event,action:unknown)=>{
      if(fromAvatar(event)&&(action==="chat"||action==="mic.show-draft")){showChat();return;}
      if(fromChat(event)&&["voice.toggle","voice.test","avatar.choose","avatar.clear","mic.start","mic.finish","mic.cancel","mic.refresh"].includes(String(action)))sendAvatar(String(action));
    });
    let drag:{px:number;py:number;x:number;y:number}|null=null;
    ipcMain.on("companion:drag",(event,phase:unknown,px:unknown,py:unknown)=>{
      if(!fromAvatar(event))return;
      if(phase==="end"){drag=null;return;}
      if(typeof px!=="number"||typeof py!=="number"||!Number.isFinite(px)||!Number.isFinite(py)||Math.abs(px)>100000||Math.abs(py)>100000)return;
      if(phase==="start"){const {x,y}=window.getBounds();drag={x,y,px,py};}
      if(phase==="move"&&drag)window.setPosition(...constrain(Math.round(drag.x+px-drag.px),Math.round(drag.y+py-drag.py)));
    });
    const popup=()=>Menu.buildFromTemplate([
      {label:"Open Chat",click:()=>showChat()},
      {label:"Settings",click:()=>showChat(true)},
      {type:"separator"},
      {label:voiceEnabled?"Mute":"Unmute",click:()=>sendAvatar("voice.toggle")},
      {label:"Dance",click:()=>sendAvatar("visual.dance")},
      {label:"Stop",click:()=>sendAvatar("stop")},
      {label:microphone.recording?"Finish recording":"Start microphone",click:()=>sendAvatar(microphone.recording?"mic.finish":"mic.start")},
      {label:"Cancel microphone",click:()=>sendAvatar("mic.cancel")},
      {type:"separator"},
      {label:"Quit",click:()=>app.quit()},
    ]).popup({window});
    ipcMain.on("companion:menu",event=>{if(fromAvatar(event))popup();});
    app.on("second-instance",()=>showChat());
    previewLog(logPath,"host.avatar_started");
  }
  app.once("before-quit",()=>broker.kill());
  window.on("closed",()=>app.quit());
  void window.loadURL(origin+avatarPage);
});
app.on("window-all-closed", () => app.quit());
