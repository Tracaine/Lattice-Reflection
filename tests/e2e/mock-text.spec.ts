import { _electron as electron, expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const desktop = resolve(fileURLToPath(new URL("../../apps/desktop/", import.meta.url)));
const requireDesktop = createRequire(new URL("../../apps/desktop/package.json", import.meta.url));

const args = [
  "--combined-preview",
  ...(process.env.REFLECTION_TEST_SOFTWARE_GL ?
    ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : []),
  ...(process.env.REFLECTION_TEST_FAKE_AUDIO ? ["--disable-audio-output"] : []),
  ...(process.env.REFLECTION_TEST_PACKAGED ? [] : [desktop]),
];

test("streams a scripted reply, persists it across restart, and makes no web requests", async () => {
  const dir = await mkdtemp(join(tmpdir(), "open-companion-desktop-"));
  const audit = join(dir, "network.log");
  const launch = () => electron.launch({
    executablePath: process.env.REFLECTION_TEST_ELECTRON ?? requireDesktop("electron") as string,
    args,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
      OPEN_COMPANION_TEST_DATA: dir, OPEN_COMPANION_NETWORK_AUDIT: audit,
    },
  });
  try {
    let app = await launch();
    try {
      const page = await app.firstWindow();
      const message = page.getByRole("textbox", { name: "Message" });
      await expect(page.getByText("Offline mock conversation",{exact:true})).toBeVisible();
      await expect(page.getByText("Pip · built-in demonstration avatar")).toBeVisible({timeout:10000});
      await page.evaluate(() => {
        const transcript = document.querySelector("ol");
        if (!transcript) throw new Error("Transcript missing");
        const observer = new MutationObserver(() => {
          if (transcript.lastElementChild?.querySelector("p")?.textContent === "Hello. ") {
            transcript.dataset.sawPartial = "true";
          }
        });
        observer.observe(transcript, { childList: true, characterData: true, subtree: true });
      });
      await message.fill("Test offline conversation");
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByText("Hello. This is an offline mock reply.")).toBeVisible({timeout:12000});
      await expect(page.locator("ol")).toHaveAttribute("data-saw-partial", "true");
    } finally {
      await app.close();
    }
    app = await launch();
    try {
      const page = await app.firstWindow();
      await expect(page.getByText("Test offline conversation")).toBeVisible();
      await expect(page.getByText("Hello. This is an offline mock reply.")).toBeVisible({timeout:12000});
      expect(await readFile(audit, "utf8")).toBe("");
    } finally {
      await app.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("speaks offline, stops the mouth, and isolates notes between characters",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"open-companion-presence-"));
  console.log("Presence: launching");
  const app=await electron.launch({
    timeout: 10000,
    executablePath:process.env.REFLECTION_TEST_ELECTRON ?? requireDesktop("electron") as string,
    args,
    env:{...Object.fromEntries(Object.entries(process.env).filter((entry):entry is [string,string]=>entry[1]!==undefined)),OPEN_COMPANION_TEST_DATA:dir},
  });
  try{
    console.log("Presence: awaiting first window");
    const page=await app.firstWindow({timeout:10000});
    page.setDefaultTimeout(5000);
    console.log("Presence: checking stage");
    page.on("pageerror", error => console.log("Renderer error:", error.message));
    page.on("console", message => {
      if (["warning","error"].includes(message.type())) console.log("Renderer:", message.text());
    });
    await expect(page.getByText("Pip · built-in demonstration avatar")).toBeVisible({timeout:8000});
    await page.getByText("Activity diagnostics",{exact:true}).click();
    await page.getByRole("button",{name:"Channel connected",exact:true}).click();
    const activity = page.getByLabel("Actual avatar activity");
    await expect(activity).toHaveText("idle");
    await page.getByRole("button",{name:"Incoming message",exact:true}).click();
    await expect(activity).toHaveText("phone");
    await page.getByRole("button",{name:"Reply processing",exact:true}).click();
    await expect(activity).toHaveText("typing");
    await page.getByRole("button",{name:"Resync session",exact:true}).click();
    await expect(activity).toHaveText("typing");
    await page.getByRole("button",{name:"Dance",exact:true}).click();
    await expect(activity).toHaveText("dance");
    await page.getByRole("button",{name:"Stop",exact:true}).click();
    await expect(activity).toHaveText("idle");
    console.log("Presence: enabling audio");
    await page.getByRole("button",{name:"Enable voice"}).click();
    await expect(page.getByText("Voice ready",{exact:true})).toBeVisible();
    await page.getByRole("textbox",{name:"Message",exact:true}).fill("Voice and avatar check");
    await page.getByRole("button",{name:"Send",exact:true}).click();
    console.log("Presence: checking voice and mouth");
    await expect(page.getByText("Speaking · offline fixture")).toBeVisible({timeout:10000});
    await expect(page.locator("canvas")).toHaveAttribute("data-speaking","true");
    await page.getByRole("button",{name:"Stop",exact:true}).click();
    await expect(page.locator("canvas")).toHaveAttribute("data-speaking","false");
    console.log("Presence: checking notes and character isolation");
    await page.getByText("Reviewed memories",{exact:true}).click();
    await page.getByRole("textbox",{name:"Memory note"}).fill("Aster specific note");
    await page.getByRole("button",{name:"Save note"}).click();
    await expect(page.getByText("Aster specific note",{exact:true})).toBeVisible();
    const character=page.getByRole("combobox",{name:"Character",exact:true});
    await character.selectOption({label:"Rowan"});
    await expect(character.locator("option:checked")).toHaveText("Rowan");
    await expect(page.getByText("Aster specific note",{exact:true})).toHaveCount(0);
    await expect(page.getByText("Voice and avatar check")).toHaveCount(0);
    await character.selectOption({label:"Aster"});
    await expect(character.locator("option:checked")).toHaveText("Aster");
    await expect(page.getByText("Aster specific note",{exact:true})).toBeVisible();
    await expect(page.getByText("Voice and avatar check")).toBeVisible();
    if(process.env.REFLECTION_TEST_SCREENSHOT)await page.screenshot({path:process.env.REFLECTION_TEST_SCREENSHOT});
  } catch (error) {
    console.log("Presence failed:",error instanceof Error?error.message:error);
    throw error;
  } finally {
    console.log("Presence: closing");
    const child=app.process();
    const watchdog=setTimeout(()=>{if(child.exitCode===null)child.kill();},5000);
    try{await app.close();}finally{clearTimeout(watchdog);}
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
    console.log("Presence: closed");
  }
});

test("uses the chosen loopback route and a Windows-protected provider key",async()=>{
  test.skip(process.platform!=="win32","Windows-protected storage is only enabled on Windows.");
  const {createServer}=await import("node:http");
  const dir=await mkdtemp(join(tmpdir(),"open-companion-providers-"));
  const requests:Array<{url:string|undefined;auth:string|undefined;body:unknown}>=[];
  const server=createServer(async(req,res)=>{
    try {
      const chunks:Buffer[]=[];
      for await(const part of req)chunks.push(Buffer.from(part));
      const body=JSON.parse(Buffer.concat(chunks).toString("utf8"));
      requests.push({url:req.url,auth:req.headers.authorization,body});
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      if (body.messages?.at(-1)?.content === "Switch while this turn streams") {
        res.write('data: {"choices":[{"delta":{"content":"Keep this partial reply."}}]}\n\n');
        return; // The character switch must interrupt a pending read.
      }
      res.end('data: {"choices":[{"delta":{"content":"Reply from the selected local route."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    } catch {res.writeHead(400);res.end();}
  });
  await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const address=server.address();
  if(!address||typeof address==="string")throw Error("Fixture did not bind to loopback.");
  const launch=()=>electron.launch({
    executablePath:process.env.REFLECTION_TEST_ELECTRON ?? requireDesktop("electron") as string,args,timeout:10000,
    env:{...Object.fromEntries(Object.entries(process.env).filter((entry):entry is [string,string] => entry[1]!==undefined)),
      LM_STUDIO_API_KEY:"",OPEN_COMPANION_TEST_DATA:dir},
  });
  try{
    let app=await launch();
    try{
      const page=await app.firstWindow();
      await page.getByText("Provider keys",{exact:true}).click();
      await page.getByRole("combobox",{name:"Key for"}).selectOption("lmstudio");
      await page.getByLabel("Provider API key",{exact:true}).fill("local-fixture-key");
      await page.getByRole("button",{name:"Save provider key"}).click();
      await expect(page.getByText("An encrypted key is saved.")).toBeVisible();
      const sealed=await readFile(join(dir,"provider-keys","lmstudio.sealed"));
      expect(sealed.includes(Buffer.from("local-fixture-key"))).toBe(false);
      expect(sealed.includes(Buffer.from("local-fixture-key","utf16le"))).toBe(false);
      expect(requests).toHaveLength(0);
      await page.getByText("Character settings",{exact:true}).click();
      await page.getByRole("combobox",{name:"Dialogue provider"}).selectOption("lmstudio");
      await page.getByLabel("Exact model ID").fill("fixture-model");
      await page.getByLabel("LM Studio port").fill(String(address.port));
      await page.getByRole("button",{name:"Save character settings"}).click();
      await expect(page.getByText("lmstudio · fixture-model",{exact:true})).toBeVisible();
      await page.getByRole("button",{name:"Enable voice"}).click();
      await page.getByRole("textbox",{name:"Message",exact:true}).fill("First loopback turn");
      await page.getByRole("button",{name:"Send",exact:true}).click();
      await expect(page.getByText("Reply from the selected local route.",{exact:true})).toHaveCount(1);
      await expect(page.getByText("Text only · no speech configured for this reply",{exact:true})).toBeVisible();
      expect(requests[0]).toMatchObject({url:"/v1/chat/completions",auth:"Bearer local-fixture-key",
        body:{model:"fixture-model",stream:true,messages:expect.arrayContaining([{role:"user",content:"First loopback turn"}])}});
    }finally{await app.close();}
    app=await launch();
    try{
      const page=await app.firstWindow();
      await expect(page.getByText("lmstudio · fixture-model",{exact:true})).toBeVisible();
      await expect(page.getByText("First loopback turn",{exact:true})).toBeVisible();
      await page.getByText("Provider keys",{exact:true}).click();
      await page.getByRole("combobox",{name:"Key for"}).selectOption("lmstudio");
      await expect(page.getByText("An encrypted key is saved.")).toBeVisible();
      await page.getByRole("button",{name:"Remove saved key"}).click();
      await expect(page.getByText("Saved provider key removed.")).toBeVisible();
      await page.getByRole("textbox",{name:"Message",exact:true}).fill("Second loopback turn");
      await page.getByRole("button",{name:"Send",exact:true}).click();
      await expect(page.getByText("Reply from the selected local route.",{exact:true})).toHaveCount(2);
      expect(requests).toHaveLength(2);
      expect(requests[1]?.auth).toBeUndefined();

      const character=page.getByRole("combobox",{name:"Character",exact:true});
      await page.getByRole("textbox",{name:"Message",exact:true}).fill("Switch while this turn streams");
      await page.getByRole("button",{name:"Send",exact:true}).click();
      await expect(page.getByText("Keep this partial reply.",{exact:true})).toBeVisible();
      await character.selectOption({label:"Rowan"});
      await expect(character.locator("option:checked")).toHaveText("Rowan");
      await expect(page.getByText("Keep this partial reply.",{exact:true})).toHaveCount(0);
      await expect(page.getByText("Offline mock conversation",{exact:true})).toBeVisible();
      await character.selectOption({label:"Aster"});
      await expect(page.locator('li[data-status="interrupted"]').filter({hasText:"Keep this partial reply."})).toBeVisible();
      await expect(page.getByText("lmstudio · fixture-model",{exact:true})).toBeVisible();
      expect(requests).toHaveLength(3);

    }finally{await app.close();}
  }finally{
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});

test("pins the development choice to OpenRouter Free and leaves the other character offline",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"open-companion-free-"));
  const app=await electron.launch({
    executablePath:process.env.REFLECTION_TEST_ELECTRON ?? requireDesktop("electron") as string,args,timeout:10000,
    env:{...Object.fromEntries(Object.entries(process.env).filter((entry):entry is [string,string] => entry[1]!==undefined)),
      OPENROUTER_API_KEY:"",OPEN_COMPANION_TEST_DATA:dir},
  });
  try{
    const page=await app.firstWindow();
    await expect(page.getByText("Offline mock conversation",{exact:true})).toBeVisible();
    await page.getByText("Character settings",{exact:true}).click();
    await page.getByRole("combobox",{name:"Dialogue provider",exact:true}).selectOption("openrouter-free");
    const model=page.getByLabel("Exact model ID",{exact:true});
    await expect(model).toHaveValue("openrouter/free");
    await expect(model).not.toBeEditable();
    await page.getByRole("button",{name:"Save character settings"}).click();
    await expect(page.getByText("OpenRouter Free · openrouter/free",{exact:true})).toBeVisible();
    const message=page.getByRole("textbox",{name:"Message",exact:true});
    await message.fill("Synthetic test; no request without a key");
    await page.getByRole("button",{name:"Send",exact:true}).click();
    await expect(page.getByRole("alert")).toHaveText("Add an OpenRouter key under Provider keys to use OpenRouter Free.");
    await page.getByRole("combobox",{name:"Character",exact:true}).selectOption({label:"Rowan"});
    await expect(page.getByText("Offline mock conversation",{exact:true})).toBeVisible();
    await expect(page.getByText("Synthetic test; no request without a key",{exact:true})).toHaveCount(0);
  }finally{
    await app.close();
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});

test("keeps the current avatar when a candidate fails and persists valid independent choices", async () => {
  const {writeFile}=await import("node:fs/promises");
  const {standInVrm}=await import("../fixtures/avatar/stand-in");
  const dir=await mkdtemp(join(tmpdir(),"open-companion-avatar-"));
  const good=join(dir,"good.vrm");
  const bad=join(dir,"no-geometry.vrm");
  const legacy=join(dir,"legacy.vrm");
  await writeFile(legacy,new Uint8Array(standInVrm("Legacy avatar",{legacy:true,mouth:true,textured:true})));
  await writeFile(good,new Uint8Array(standInVrm("Fixture avatar",{mouth:true,textured:true})));
  await writeFile(bad,new Uint8Array(standInVrm("Broken candidate",{empty:true})));
  const launch=()=>electron.launch({
    executablePath:process.env.REFLECTION_TEST_ELECTRON ?? requireDesktop("electron") as string,
    args,timeout:10000,env:{...Object.fromEntries(Object.entries(process.env).filter((entry):entry is [string,string]=>entry[1]!==undefined)),OPEN_COMPANION_TEST_DATA:join(dir,"data")},
  });
  try {
    let app=await launch();
    try {
      const page=await app.firstWindow();
      const selectFile=(file:string)=>app.evaluate(({dialog},path)=>{
        dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
      },file);
      page.on("console", message => {
        if (message.type()==="error") console.log("Avatar renderer:", message.text());
      });
      const importButton=page.getByRole("button",{name:"Import VRM",exact:true});
      const selectedAvatar=page.getByText("Fixture avatar · Reflection fixtures · 1 mouth target",{exact:true});
      await expect(page.getByText("Pip · built-in demonstration avatar")).toBeVisible();
      await selectFile(good);
      await importButton.click();
      await expect(selectedAvatar).toBeVisible();
      await page.getByText("3D diagnostics",{exact:true}).click();
      await expect(page.getByLabel("Mouth").locator("option")).toHaveText(["sil","aa"]);
      await page.getByText("Activity diagnostics",{exact:true}).click();
      await page.getByRole("button",{name:"Dance",exact:true}).click();
      await expect(page.locator("canvas")).toHaveAttribute("data-activity","dance");
      await page.getByRole("button",{name:"Stop",exact:true}).click();
      await expect(page.locator("canvas")).toHaveAttribute("data-activity","none");
      await selectFile(bad);
      await importButton.click();
      await expect(page.getByRole("alert")).toContainText("Invalid avatar dimensions");
      await expect(selectedAvatar).toBeVisible();
      const character=page.getByRole("combobox",{name:"Character",exact:true});
      await character.selectOption({label:"Rowan"});
      await expect(page.getByText("Pip · built-in demonstration avatar")).toBeVisible();
      await selectFile(legacy);
      await importButton.click();
      await expect(page.getByText("Legacy avatar · Reflection fixtures · 1 mouth target",{exact:true})).toBeVisible();
      await page.getByText("3D diagnostics",{exact:true}).click();
      await expect(page.getByLabel("Mouth").locator("option")).toHaveText(["sil","aa"]);
      await character.selectOption({label:"Aster"});
      await expect(selectedAvatar).toBeVisible();
    } finally { await app.close(); }
    app=await launch();
    try {
      await expect((await app.firstWindow()).getByText("Fixture avatar · Reflection fixtures · 1 mouth target",{exact:true})).toBeVisible();
    } finally { await app.close(); }
  } finally { await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100}); }
});

test("speaks a completed reply with the Windows voice and no provider key", async () => {
  test.skip(process.platform !== "win32", "Windows voice uses the built-in desktop speech engine.");
  const dir = await mkdtemp(join(tmpdir(), "reflection-windows-voice-"));
  const audit = join(dir, "network.log");
  const app = await electron.launch({
    executablePath: process.env.REFLECTION_TEST_ELECTRON ?? requireDesktop("electron") as string,
    args, timeout: 10000, env: { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
      OPEN_COMPANION_TEST_DATA: dir, OPEN_COMPANION_NETWORK_AUDIT: audit, OPENAI_SPEECH_API_KEY: "" },
  });
  try {
    const page = await app.firstWindow();
    await page.getByText("Character settings", { exact: true }).click();
    await page.getByLabel("Speak replies with Windows voice (offline)").check();
    await page.getByRole("button", { name: "Save character settings" }).click();
    await expect(page.getByLabel("Speak replies with Windows voice (offline)")).toBeChecked();
    await page.getByRole("button", { name: "Enable voice" }).click();
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Try the installed Windows desktop voice.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("Speaking · Windows voice", { exact: true })).toBeVisible({ timeout: 18000 });
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.locator("canvas")).toHaveAttribute("data-speaking", "false");
    expect(await readFile(audit, "utf8")).toBe("");
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("desktop avatar can move and reopen chat without restarting or replaying the turn",async()=>{
  test.setTimeout(85000);
  const {createServer}=await import("node:http");
  const requests:Array<Array<{role:string;content:string}>>=[];
  const server=createServer(async(request,response)=>{
    const chunks:Buffer[]=[];
    for await(const chunk of request)chunks.push(Buffer.from(chunk));
    const messages=JSON.parse(Buffer.concat(chunks).toString("utf8")).messages as Array<{role:string;content:string}>;
    requests.push(messages);
    const input=messages.at(-1)?.content;
    response.writeHead(200,{"Content-Type":"text/event-stream"});
    if(input==="Test a cancellable stream"){
      response.write('data: {"choices":[{"delta":{"content":"Partial reply stays visible."}}]}\n\n');
      return;
    }
    response.end("data: "+JSON.stringify({choices:[{delta:{content:"Fixture answer: "+input},finish_reason:"stop"}]})+"\n\ndata: [DONE]\n\n");
  });
  await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const endpoint=server.address();
  if(!endpoint||typeof endpoint==="string")throw Error("Loopback fixture did not bind.");
  const dir=await mkdtemp(join(tmpdir(),"reflection-two-windows-"));
  const launch=()=>electron.launch({
    executablePath:process.env.REFLECTION_TEST_ELECTRON ?? requireDesktop("electron") as string,
    args:args.filter(arg=>arg!=="--combined-preview"),timeout:10000,
    env:{...Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>e[1]!==undefined)),OPEN_COMPANION_TEST_DATA:dir,LM_STUDIO_API_KEY:"",OPEN_COMPANION_NETWORK_AUDIT:join(dir,"network.log")},
  });
  let app=await launch();
  try {
    const avatar=await app.firstWindow();
    await expect(avatar).toHaveURL(/\/avatar\.html$/);
    const canvas=avatar.locator("canvas");
    await expect(canvas).toHaveAttribute("data-speaking","false",{timeout:10000});
    const original=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0]?.getPosition());
    expect(app.windows()).toHaveLength(1);
    const box=await canvas.boundingBox();
    if(!box)throw Error("Avatar canvas is unavailable.");
    await avatar.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await avatar.mouse.down();
    await avatar.mouse.move(box.x+box.width/2-50,box.y+box.height/2-40);
    await avatar.mouse.up();
    await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0]?.getPosition())).not.toEqual(original);
    const saved=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0]?.getPosition());
    await expect.poll(async()=>{try {
      const point=JSON.parse(await readFile(join(dir,"avatar-position.json"),"utf8"));
      return [point.x,point.y];
    } catch {return null;}}).toEqual(saved);

    // Open the actual Electron context menu, then invoke its native items in the main process.
    const interceptMenu=()=>app.evaluate(({Menu})=>{
      const state=globalThis as typeof globalThis & {reflectionMenu?:Electron.Menu};
      Menu.prototype.popup=function(){state.reflectionMenu=this;};
    });
    await interceptMenu();
    const menu=async(label:string,target=canvas)=>{
      await target.click({button:"right"});
      await expect.poll(()=>app.evaluate(()=>((globalThis as typeof globalThis & {reflectionMenu?:Electron.Menu}).reflectionMenu?.items??[]).map(i=>i.label)))
        .toEqual(expect.arrayContaining(["Open Chat","Settings","Stop","Quit"]));
      await app.evaluate(({BrowserWindow},label)=>{
        const state=globalThis as typeof globalThis & {reflectionMenu?:Electron.Menu};
        const item=state.reflectionMenu?.items.find(i=>i.label===label);
        if(!item)throw Error("Missing native menu item: "+label);
        item.click(item,BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith("/avatar.html")),new Event("click"));
        delete state.reflectionMenu;
      },label);
    };
    const opened=app.waitForEvent("window");
    await menu("Open Chat");
    let chat=await opened;
    await expect(chat).toHaveURL(/\/chat\.html$/);
    await expect(chat.locator("canvas")).toHaveCount(0);
    const sanctuary=chat.locator('[data-chat-surface="sanctuary"]');
    await expect(sanctuary).toBeVisible();
    await expect(sanctuary).toHaveCSS("display","grid");
    await chat.getByRole("button",{name:"Enable voice"}).click();
    await expect(chat.getByRole("button",{name:"Mute voice"})).toBeVisible();
    if(process.platform==="win32"){
      await chat.getByRole("button",{name:"Test Windows voice",exact:true}).click();
      await expect(canvas).toHaveAttribute("data-speaking","true",{timeout:18000});
      await chat.getByRole("button",{name:"Stop",exact:true}).click();
      await expect(canvas).toHaveAttribute("data-speaking","false");
    }
    await chat.getByRole("textbox",{name:"Message",exact:true}).fill("One shared desktop turn");
    await chat.getByRole("textbox",{name:"Message",exact:true}).press("Enter");
    await expect(chat.getByText("Hello. This is an offline mock reply.",{exact:true})).toBeVisible();
    await expect(canvas).toHaveAttribute("data-speaking","true");
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes("/chat.html"))?.close());
    await expect.poll(()=>app.windows().length).toBe(1);
    expect(avatar.isClosed()).toBe(false);
    await expect(canvas).toHaveAttribute("data-speaking","false",{timeout:9000});
    await avatar.evaluate(()=>{
      const node=document.querySelector("canvas")!;
      let replayed=false;
      const monitor=new MutationObserver(entries=>{
        if(entries.some(e=>e.oldValue==="true")||node.dataset.speaking==="true")replayed=true;
      });
      monitor.observe(node,{attributeFilter:["data-speaking"],attributeOldValue:true});
      Object.defineProperty(window,"testAudioReplayed",{get:()=>replayed});
    });
    const reopened=app.waitForEvent("window");
    await menu("Settings");
    chat=await reopened;
    await expect(chat.getByText("One shared desktop turn",{exact:true})).toHaveCount(1);
    await expect(chat.getByText("Hello. This is an offline mock reply.",{exact:true})).toHaveCount(1);
    await expect(chat.getByLabel("Conversation instructions")).toBeVisible();
    await expect(canvas).toHaveAttribute("data-speaking","false");
    expect(await avatar.evaluate(()=>Reflect.get(window,"testAudioReplayed"))).toBe(false);

    // Exercise Sanctuary's composer and Stop against a held, synthetic broker stream.
    await chat.getByRole("combobox",{name:"Dialogue provider"}).selectOption("lmstudio");
    await chat.getByLabel("Exact model ID").fill("order-four-fixture");
    await chat.getByLabel("LM Studio port").fill(String(endpoint.port));
    await chat.getByRole("button",{name:"Save character settings"}).click();
    await expect(chat.getByText("lmstudio · order-four-fixture",{exact:true})).toBeVisible();
    await chat.getByRole("button",{name:"Close settings"}).click();
    await chat.getByRole("textbox",{name:"Message",exact:true}).fill("Test a cancellable stream");
    await chat.getByRole("button",{name:"Send",exact:true}).click();
    const partial=chat.getByRole("log",{name:"Transcript"}).locator('[data-role="assistant"]').filter({hasText:"Partial reply stays visible."});
    await expect(partial).toHaveAttribute("data-status","streaming");
    await chat.getByRole("button",{name:"Stop",exact:true}).click();
    await expect(partial).toHaveAttribute("data-status","interrupted");
    expect(requests).toHaveLength(1);

    const picker=chat.getByRole("combobox",{name:"Saved conversations"});
    const firstId=await picker.inputValue();
    await chat.getByRole("button",{name:"New Conversation",exact:true}).click();
    await expect(picker).not.toHaveValue(firstId);
    const secondId=await picker.inputValue();
    const submit=async(text:string,expectAnswer=true)=>{
      await chat.getByRole("textbox",{name:"Message",exact:true}).fill(text);
      await chat.getByRole("textbox",{name:"Message",exact:true}).press("Enter");
      if(expectAnswer)await expect(chat.getByText("Fixture answer: "+text,{exact:true})).toBeVisible();
    };
    await submit("Second chat note");
    const search=chat.getByRole("textbox",{name:"Search saved conversations"});
    await search.fill("missing phrase");
    await expect(chat.getByText("No matching saved chats.")).toBeVisible();
    await search.fill("Second chat note");
    await expect(chat.getByText("No matching saved chats.")).toHaveCount(0);
    await search.fill("");
    await picker.selectOption(firstId);
    const transcript=()=>chat.getByRole("log",{name:"Transcript"});
    const first=transcript().locator('[data-role="user"]').filter({hasText:"One shared desktop turn"});
    await expect(first).toBeVisible();
    const stable=await first.getAttribute("data-message-id");
    await first.getByRole("button",{name:"Edit message",exact:true}).click();
    await chat.getByRole("textbox",{name:"Edit message text"}).fill("Corrected opening");
    await chat.getByRole("button",{name:"Save and regenerate",exact:true}).click();
    const edited=transcript().locator('[data-role="user"]').filter({hasText:"Corrected opening"});
    await expect(edited).toHaveAttribute("data-message-id",stable!);
    const reply=transcript().locator('[data-role="assistant"]').filter({hasText:"Fixture answer: Corrected opening"});
    await expect(reply).toBeVisible();
    await expect(transcript().getByText("Test a cancellable stream",{exact:true})).toHaveCount(0);
    expect(requests.at(-1)?.filter(m=>m.role!=="system")).toEqual([{role:"user",content:"Corrected opening"}]);
    const beforeManualEdit=requests.length;
    await reply.getByRole("button",{name:"Edit reply",exact:true}).click();
    await chat.getByRole("textbox",{name:"Edit message text"}).fill("My saved corrected reply");
    await chat.getByRole("button",{name:"Save edit",exact:true}).click();
    await expect(transcript().getByText("My saved corrected reply",{exact:true})).toBeVisible();
    expect(requests).toHaveLength(beforeManualEdit);
    await chat.getByText("Conversation options",{exact:true}).click();
    await chat.getByRole("button",{name:"Previous versions",exact:true}).click();
    const archive=chat.getByLabel("Archived revisions",{exact:true});
    await expect(archive.getByText("One shared desktop turn",{exact:true})).toBeVisible();
    await expect(archive.getByText("Test a cancellable stream",{exact:true})).toBeVisible();
    await chat.getByText("Conversation options",{exact:true}).click();
    await picker.selectOption(secondId);
    await expect(transcript().getByText("Second chat note",{exact:true})).toBeVisible();
    await picker.selectOption(firstId);
    await expect(transcript().getByText("My saved corrected reply",{exact:true})).toBeVisible();
    expect(await readFile(join(dir,"network.log"),"utf8")).toBe("");
    const log=await readFile(join(dir,"preview-diagnostics.jsonl"),"utf8");
    expect(log.match(/"stage":"broker.started"/g)).toHaveLength(1);
    expect(log).not.toContain("One shared desktop turn");
    await app.close();
    app=await launch();
    const restored=await app.firstWindow();
    await expect(restored).toHaveURL(/\/avatar\.html$/);
    expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0]?.getPosition())).toEqual(saved);
    await interceptMenu();
    const reopenAfterRestart=app.waitForEvent("window");
    await menu("Open Chat",restored.locator("canvas"));
    chat=await reopenAfterRestart;
    await expect(transcript().getByText("My saved corrected reply",{exact:true})).toBeVisible();
    expect(requests).toHaveLength(beforeManualEdit);
    await submit("Continue after restart");
    expect(requests.at(-1)?.filter(m=>m.role!=="system")).toEqual([
      {role:"user",content:"Corrected opening"},{role:"assistant",content:"My saved corrected reply"},
      {role:"user",content:"Continue after restart"},
    ]);
  } finally {
    await app.close().catch(()=>{});
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});

test("new characters keep separate rigs, conversations and model assignments across restart",async()=>{
  test.setTimeout(60000);
  const {createServer}=await import("node:http");
  const {writeFile}=await import("node:fs/promises");
  const {standInVrm}=await import("../fixtures/avatar/stand-in");
  const dir=await mkdtemp(join(tmpdir(),"reflection-characters-"));
  const alphaPath=join(dir,"alpha.vrm"), betaPath=join(dir,"beta.vrm");
  await writeFile(alphaPath,new Uint8Array(standInVrm("Alpha rig",{mouth:true})));
  await writeFile(betaPath,new Uint8Array(standInVrm("Beta rig",{legacy:true,mouth:true})));
  const requests:Array<{url:string|undefined;body:Record<string,unknown>}>=[];
  const server=createServer(async(req,res)=>{
    const parts:Buffer[]=[];
    for await(const chunk of req)parts.push(Buffer.from(chunk));
    requests.push({url:req.url,body:JSON.parse(Buffer.concat(parts).toString())});
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    res.write('data: {"choices":[{"delta":{"content":"Configured "}}]}\n\n');
    setTimeout(()=>res.end('data: {"choices":[{"delta":{"content":"stream worked."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'),600);
  });
  await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const endpoint=server.address();
  if(!endpoint||typeof endpoint==="string")throw Error("Fixture did not bind.");
  const launch=()=>electron.launch({
    executablePath: process.env.REFLECTION_TEST_ELECTRON ?? requireDesktop("electron") as string,
    args:args.filter(arg=>arg!=="--combined-preview"),timeout:10000,
    env:{...Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>e[1]!==undefined)),OPEN_COMPANION_TEST_DATA:dir}
  });
  let app=await launch();
  const chatWindow=async()=>{
    const avatar=await app.firstWindow();
    const opened=app.waitForEvent("window");
    // Activate the same owner bridge as the native avatar menu, without driving a native menu click.
    await avatar.evaluate(()=>window.companionHost.hostAction("chat"));
    return {avatar,chat:await opened};
  };
  try{
    let {avatar,chat}=await chatWindow();
    await chat.getByRole("button",{name:"Settings",exact:true}).click();
    await chat.getByText("Provider connections",{exact:true}).click();
    await chat.getByLabel("Compatible API base").fill(`http://127.0.0.1:${endpoint.port}/fixture/api`);
    await chat.getByRole("button",{name:"Save Compatible connection"}).click();
    await chat.getByText("Characters",{exact:true}).click();
    const picker=()=>chat.getByRole("combobox",{name:"Character",exact:true});
    async function create(name:string,file:string,rig:string){
      await chat.getByLabel("New character name").fill(name);
      await chat.getByRole("button",{name:"Create character",exact:true}).click();
      await expect(picker().locator("option:checked")).toHaveText(name);
      await app.evaluate(({dialog},file)=>{
        dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
      },file);
      await chat.getByRole("button",{name:"Import VRM",exact:true}).click();
      await expect(avatar.getByText(rig+" · Reflection fixtures · 1 mouth target",{exact:true})).toHaveCount(1);
    }
    await create("Alpha fixture",alphaPath,"Alpha rig");
    await chat.getByRole("combobox",{name:"Dialogue provider"}).selectOption("compatible");
    await chat.getByLabel("Exact model ID").fill("alpha-dialogue");
    await chat.getByLabel("Max output tokens").fill("96");
    await chat.getByLabel("Speech voice ID").fill("nova");
    await chat.getByRole("button",{name:"Save character settings"}).click();
    await expect(chat.getByText("compatible · alpha-dialogue",{exact:true})).toBeVisible();
    await chat.getByRole("button",{name:"Close settings"}).click();
    await chat.getByRole("textbox",{name:"Message",exact:true}).fill("Alpha history");
    await chat.getByRole("button",{name:"Send",exact:true}).click();
    await expect(chat.locator('[data-status="streaming"]').filter({hasText:"Configured"})).toBeVisible();
    await expect(chat.getByText("Configured stream worked.",{exact:true})).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({url:"/fixture/api/chat/completions",body:{model:"alpha-dialogue",stream:true,max_tokens:96}});
    await chat.getByRole("button",{name:"Settings",exact:true}).click();
    await create("Beta fixture",betaPath,"Beta rig");
    await chat.getByLabel("Speech voice ID").fill("alloy");
    await chat.getByRole("button",{name:"Save character settings"}).click();
    await expect(chat.getByRole("option",{name:"Offline mock",exact:true})).toBeAttached();
    await app.close();
    app=await launch();
    ({avatar,chat}=await chatWindow());
    await expect(picker().locator("option:checked")).toHaveText("Beta fixture");
    await expect(avatar.getByText("Beta rig · Reflection fixtures · 1 mouth target",{exact:true})).toHaveCount(1);
    await expect(chat.getByText("Offline mock conversation",{exact:true})).toBeVisible();
    await picker().selectOption({label:"Alpha fixture"});
    await expect(chat.getByRole("log",{name:"Transcript"}).getByText("Alpha history",{exact:true})).toBeVisible();
    await expect(chat.getByText("compatible · alpha-dialogue",{exact:true})).toBeVisible();
    await expect(avatar.getByText("Alpha rig · Reflection fixtures · 1 mouth target",{exact:true})).toHaveCount(1);
    await chat.getByRole("button",{name:"Settings",exact:true}).click();
    await expect(chat.getByLabel("Speech voice ID")).toHaveValue("nova");
    expect(requests).toHaveLength(1);
  }finally{
    await app.close().catch(()=>{});
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});

test("microphone draft and early speech survive the separate chat window",async()=>{
  test.skip(process.platform!=="win32","Uses the installed Windows synthesizer.");
  test.setTimeout(65000);
  const {createServer}=await import("node:http");
  let recordings=0;
  const prompts:string[]=[];
  const sentence="The first sentence arrives early and the avatar speaks before the rest.";
  const server=createServer(async(req,res)=>{
    const pieces:Buffer[]=[];
    for await(const chunk of req)pieces.push(Buffer.from(chunk));
    const data=Buffer.concat(pieces);
    if(req.url==="/v1/audio/transcriptions"){
      if(!/multipart\/form-data/.test(req.headers["content-type"]??"")||
        !data.includes(Buffer.from("capture.wav"))||!data.includes(Buffer.from("RIFF"))){
        res.writeHead(400).end();return;
      }
      recordings++;
      res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify({text:"A recognized test sentence"}));
      return;
    }
    if(req.url!=="/v1/chat/completions"){res.writeHead(404).end();return;}
    const input=JSON.parse(data.toString()).messages.at(-1)?.content as string;
    prompts.push(input);
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    const send=(content:string,finish=false)=>"data: "+JSON.stringify({choices:[{delta:{content},...(finish?{finish_reason:"stop"}:{})}]})+"\n\n";
    if(prompts.length===1){
      res.write(send(sentence+" "));
      return; // No finished event yet. Speech must be active without this response completing.
    }
    res.end(send("The next reply is fresh, and the previous speech does not return.",true)+"data: [DONE]\n\n");
  });
  await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const endpoint=server.address();
  if(!endpoint||typeof endpoint==="string")throw Error("No fixture endpoint.");
  const dir=await mkdtemp(join(tmpdir(),"reflection-voice-loop-"));
  const app=await electron.launch({
    executablePath:process.env.REFLECTION_TEST_ELECTRON??requireDesktop("electron") as string,
    args:[...args.filter(arg=>arg!=="--combined-preview"),"--use-fake-device-for-media-stream"],timeout:10000,
    env:{...Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>e[1]!==undefined)),
      OPEN_COMPANION_TEST_DATA:dir,OPENAI_SPEECH_API_KEY:"",OPENAI_TRANSCRIPTION_API_KEY:"",LM_STUDIO_API_KEY:""}
  });
  try{
    const avatar=await app.firstWindow();
    const open=async()=>{
      const opened=app.waitForEvent("window");
      await avatar.evaluate(()=>window.companionHost.hostAction("chat"));
      return opened;
    };
    let chat=await open();
    await chat.getByRole("button",{name:"Settings",exact:true}).click();
    await chat.getByRole("combobox",{name:"Dialogue provider"}).selectOption("lmstudio");
    await chat.getByLabel("Exact model ID").fill("voice-loop-fixture");
    await chat.getByLabel("LM Studio port").fill(String(endpoint.port));
    await chat.getByLabel("Speak replies with Windows voice (offline)").check();
    await chat.getByLabel("Transcription service").selectOption("local");
    await chat.getByLabel("Local transcription API base").fill(`http://127.0.0.1:${endpoint.port}/v1`);
    await expect(chat.getByLabel("Send transcriptions automatically")).not.toBeChecked();
    await chat.getByRole("button",{name:"Save character settings"}).click();
    await expect(chat.getByText("lmstudio · voice-loop-fixture",{exact:true})).toBeVisible();
    await chat.getByRole("button",{name:"Close settings"}).click();
    await chat.getByRole("button",{name:"Enable voice",exact:true}).click();
    await expect(chat.getByRole("button",{name:"Mute voice",exact:true})).toBeVisible();
    await chat.getByRole("button",{name:"Start microphone",exact:true}).click();
    await expect(chat.getByLabel("Microphone status")).toHaveText("Microphone recording");
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes("/chat.html"))?.close());
    await expect.poll(()=>app.windows().length).toBe(1);
    chat=await open();
    await expect(chat.getByLabel("Microphone status")).toHaveText("Microphone recording");
    await chat.getByRole("button",{name:"Finish recording",exact:true}).click();
    const input=chat.getByRole("textbox",{name:"Message",exact:true});
    await expect(input).toHaveValue("A recognized test sentence");
    expect(recordings).toBe(1);expect(prompts).toHaveLength(0);
    await input.fill("Edited transcript before send");
    await input.press("Enter");
    const early=chat.locator('[data-status="streaming"]').filter({hasText:sentence});
    await expect(early).toBeVisible();
    const canvas=avatar.locator("canvas");
    await expect(canvas).toHaveAttribute("data-speaking","true",{timeout:18000});
    await expect(early).toBeVisible();
    await chat.getByRole("button",{name:"Stop",exact:true}).click();
    await expect(canvas).toHaveAttribute("data-speaking","false");
    await expect(chat.getByText("Interrupted",{exact:true})).toBeVisible();
    await input.fill("Continue after interruption");
    await input.press("Enter");
    await expect(chat.getByText("The next reply is fresh, and the previous speech does not return.",{exact:true})).toBeVisible();
    await expect(canvas).toHaveAttribute("data-speaking","true",{timeout:18000});
    expect(prompts).toEqual(["Edited transcript before send","Continue after interruption"]);
    expect(await readFile(join(dir,"preview-diagnostics.jsonl"),"utf8")).not.toContain("recognized test");
  }finally{
    await app.close();
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});

test("Sanctuary SSE uses edited broker history and stops one speech stream",async()=>{
  test.skip(process.platform!=="win32","Exercises the Windows speech pipeline.");
  test.setTimeout(65000);
  const {createServer}=await import("node:http");
  type Request={message:string;user_id:string;session_id:string;message_history:{role:string;content:string}[]};
  const requests:Request[]=[];
  let cancelled=false;
  const firstReply="This is the first Sanctuary fixture sentence, spoken before the stream ends.";
  const server=createServer(async(req,res)=>{
    if(req.method!=="POST"||req.url!=="/chat/stream"){res.writeHead(404).end();return;}
    const chunks:Buffer[]=[];
    for await(const chunk of req)chunks.push(Buffer.from(chunk));
    const input=JSON.parse(Buffer.concat(chunks).toString()) as Request;
    requests.push(input);
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    res.write("data: "+JSON.stringify({type:"memory_debug",injected_count:2,silent_count:1,
      recent_history_count:input.message_history.length,system_prompt:"Fixture private instructions"})+"\n\n");
    if(requests.length===1){
      res.on("close",()=>{cancelled=true;});
      res.write("data: "+JSON.stringify({text:firstReply+" "})+"\n\n");
      return;
    }
    res.end("data: "+JSON.stringify({text:"Fixture reply to "+input.message+"."})+"\n\ndata: [DONE]\n\n");
  });
  await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const endpoint=server.address();
  if(!endpoint||typeof endpoint==="string")throw Error("No Sanctuary fixture endpoint.");
  const dir=await mkdtemp(join(tmpdir(),"reflection-sanctuary-"));
  const launch=()=>electron.launch({
    executablePath:process.env.REFLECTION_TEST_ELECTRON??requireDesktop("electron") as string,
    args:args.filter(arg=>arg!=="--combined-preview"),timeout:10000,
    env:{...Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>e[1]!==undefined)),
      OPEN_COMPANION_TEST_DATA:dir,OPENAI_SPEECH_API_KEY:""},
  });
  let app=await launch();
  try{
    let avatar=await app.firstWindow();
    const open=async()=>{
      const opened=app.waitForEvent("window");
      await avatar.evaluate(()=>window.companionHost.hostAction("chat"));
      return opened;
    };
    let chat=await open();
    await chat.getByRole("button",{name:"Settings",exact:true}).click();
    await chat.getByText("Sanctuary backend",{exact:true}).click();
    await chat.getByLabel("Sanctuary server base").fill(`http://127.0.0.1:${endpoint.port}`);
    await chat.getByLabel("Sanctuary user ID").fill("fixture-companion");
    await chat.getByRole("button",{name:"Save Sanctuary binding"}).click();
    await expect(chat.getByText("Bound to Aster.",{exact:true})).toBeVisible();
    await chat.getByRole("combobox",{name:"Dialogue provider"}).selectOption("sanctuary");
    await chat.getByLabel("Speak replies with Windows voice (offline)").check();
    await chat.getByRole("button",{name:"Save character settings"}).click();
    await expect(chat.getByText("Sanctuary orchestration",{exact:true}).and(chat.locator("p"))).toBeVisible();
    await chat.getByRole("button",{name:"Close settings"}).click();
    await chat.getByRole("button",{name:"Enable voice",exact:true}).click();
    const submit=async(message:string)=>{
      const textbox=chat.getByRole("textbox",{name:"Message",exact:true});
      await textbox.fill(message);await textbox.press("Enter");
    };
    const sessionId=await chat.getByRole("combobox",{name:"Saved conversations"}).inputValue();
    await submit("First turn");
    const early=chat.locator('[data-status="streaming"]').filter({hasText:firstReply});
    await expect(early).toBeVisible();
    await expect(avatar.locator("canvas")).toHaveAttribute("data-speaking","true",{timeout:18000});
    expect(requests).toEqual([{message:"First turn",user_id:"fixture-companion",session_id:sessionId,message_history:[]}]);
    await chat.getByRole("button",{name:"Stop",exact:true}).click();
    await expect(chat.getByText("Interrupted",{exact:true})).toBeVisible();
    await expect(avatar.locator("canvas")).toHaveAttribute("data-speaking","false");
    await expect.poll(()=>cancelled).toBe(true);
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith("/chat.html"))?.close());
    await expect.poll(()=>app.windows().length).toBe(1);
    chat=await open();
    await expect(chat.getByText(firstReply,{exact:true})).toBeVisible();
    expect(requests).toHaveLength(1);
    await expect(avatar.locator("canvas")).toHaveAttribute("data-speaking","false");
    await submit("Superseded tail");
    await expect(chat.getByText("Fixture reply to Superseded tail.",{exact:true})).toBeVisible();
    const first=chat.locator('[data-role="user"]').filter({hasText:"First turn"});
    await first.getByRole("button",{name:"Edit message",exact:true}).click();
    await chat.getByRole("textbox",{name:"Edit message text"}).fill("Edited turn");
    await chat.getByRole("button",{name:"Save and regenerate",exact:true}).click();
    await expect(chat.getByText("Fixture reply to Edited turn.",{exact:true})).toBeVisible();
    expect(requests[2]).toEqual({message:"Edited turn",user_id:"fixture-companion",session_id:sessionId,message_history:[]});
    await app.close();
    app=await launch();avatar=await app.firstWindow();chat=await open();
    await expect(chat.getByText("Fixture reply to Edited turn.",{exact:true})).toBeVisible();
    expect(requests).toHaveLength(3);
    await submit("After restart");
    await expect(chat.getByText("Fixture reply to After restart.",{exact:true})).toBeVisible();
    expect(requests[3]).toEqual({message:"After restart",user_id:"fixture-companion",session_id:sessionId,message_history:[
      {role:"user",content:"Edited turn"},{role:"assistant",content:"Fixture reply to Edited turn."},
    ]});
    expect(requests).toHaveLength(4);
    expect(await readFile(join(dir,"preview-diagnostics.jsonl"),"utf8")).not.toMatch(/Fixture private instructions|Edited turn|fixture-companion/);
  }finally{
    await app.close();
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});

test("standalone chat recalls a reviewed episode and keeps a text attachment through regeneration",async()=>{
  test.setTimeout(60000);
  const {createServer}=await import("node:http");
  const sent:Array<{role:string;content:string}[]>=[];
  const server=createServer(async(req,res)=>{
    if(req.url!=="/v1/chat/completions"){res.writeHead(404).end();return;}
    const parts:Buffer[]=[];
    for await(const chunk of req)parts.push(Buffer.from(chunk));
    const input=JSON.parse(Buffer.concat(parts).toString()).messages as {role:string;content:string}[];
    sent.push(input);
    const system=input.find(m=>m.role==="system")?.content??"";
    const latest=input.at(-1)?.content??"";
    const answer=latest.includes("Invoice total: 42")?"The invoice total is 42.":
      system.includes("blue shed")?"The telescope is in the blue shed.":"Noted.";
    res.writeHead(200,{"Content-Type":"text/event-stream"}).end(
      "data: "+JSON.stringify({choices:[{delta:{content:answer},finish_reason:"stop"}]})+"\n\ndata: [DONE]\n\n");
  });
  await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const address=server.address();
  if(!address||typeof address==="string")throw Error("No direct provider fixture endpoint");
  const dir=await mkdtemp(join(tmpdir(),"reflection-standalone-"));
  const launch=()=>electron.launch({
    executablePath:process.env.REFLECTION_TEST_ELECTRON??requireDesktop("electron") as string,
    args:args.filter(arg=>arg!=="--combined-preview"),timeout:10000,
    env:{...Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>e[1]!==undefined)),
      OPEN_COMPANION_TEST_DATA:dir,LM_STUDIO_API_KEY:""},
  });
  let app=await launch();
  try{
    const openChat=async()=>{
      const avatar=await app.firstWindow(), opened=app.waitForEvent("window");
      await avatar.evaluate(()=>window.companionHost.hostAction("chat"));
      return opened;
    };
    let chat=await openChat();
    await chat.getByRole("button",{name:"Settings",exact:true}).click();
    await chat.getByRole("combobox",{name:"Dialogue provider"}).selectOption("lmstudio");
    await chat.getByLabel("Exact model ID").fill("standalone-fixture");
    await chat.getByLabel("LM Studio port").fill(String(address.port));
    await chat.getByRole("button",{name:"Save character settings"}).click();
    await expect(chat.getByText("lmstudio · standalone-fixture",{exact:true})).toBeVisible();
    await chat.getByText("Build and logs",{exact:true}).click();
    await expect(chat.getByRole("button",{name:"Open Logs",exact:true})).toBeVisible();
    await chat.getByRole("button",{name:"Close settings"}).click();
    const submit=async(message:string)=>{
      const input=chat.getByRole("textbox",{name:"Message",exact:true});
      await input.fill(message);await input.press("Enter");
    };
    const answer=(text:string)=>chat.locator('[data-role="assistant"][data-status="complete"]').filter({hasText:text});
    await submit("On Monday I left the telescope in the blue shed.");
    await expect(answer("Noted.")).toBeVisible();
    await chat.getByRole("button",{name:"Remember",exact:true}).click();
    await chat.getByLabel("Concrete episode").fill("On Monday, I left the telescope in the blue shed.");
    await chat.getByRole("button",{name:"Save episode",exact:true}).click();
    await expect(chat.getByLabel("Concrete episode")).toHaveCount(0);
    await chat.getByRole("button",{name:"Close settings"}).click();
    await chat.getByRole("button",{name:"New Conversation",exact:true}).click();
    await expect(answer("Noted.")).toHaveCount(0);
    await submit("Where is the telescope?");
    await expect(answer("The telescope is in the blue shed.")).toBeVisible();
    await expect(chat.getByText("Episode context sent with the latest reply",{exact:true})).toBeVisible();
    expect(sent[1]?.filter(m=>m.role==="user").map(m=>m.content)).toEqual(["Where is the telescope?"]);
    await chat.getByLabel("Attach text or Markdown").setInputFiles({
      name:"invoice.txt",mimeType:"text/plain",buffer:Buffer.from("Invoice total: 42"),
    });
    await expect(chat.getByText("invoice.txt",{exact:true})).toBeVisible();
    await submit("What is the total?");
    await expect(answer("The invoice total is 42.")).toBeVisible();
    await expect(chat.getByText("Attached: invoice.txt",{exact:true})).toBeVisible();
    expect(sent[2]?.at(-1)?.content).toContain("Invoice total: 42");
    await app.close();app=await launch();chat=await openChat();
    await expect(chat.getByText("Attached: invoice.txt",{exact:true})).toBeVisible();
    expect(sent).toHaveLength(3);
    await answer("The invoice total is 42.").getByRole("button",{name:"Regenerate reply",exact:true}).click();
    await expect.poll(()=>sent.length).toBe(4);
    await expect(answer("The invoice total is 42.")).toBeVisible();
    expect(sent[3]?.at(-1)?.content).toBe(sent[2]?.at(-1)?.content);
    expect(await readFile(join(dir,"preview-diagnostics.jsonl"),"utf8")).not.toMatch(/blue shed|invoice\.txt|Invoice total/);
  }finally{
    await app.close();
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});
