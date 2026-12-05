import { _electron as electron, expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const desktop = resolve(fileURLToPath(new URL("../../apps/desktop/", import.meta.url)));
const requireDesktop = createRequire(new URL("../../apps/desktop/package.json", import.meta.url));

const args = [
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
      await page.getByRole("heading", { name: "Open Companion" }).waitFor();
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
      await expect(page.getByText("Hello. This is an offline mock reply.")).toBeVisible();
      await expect(page.locator("ol")).toHaveAttribute("data-saw-partial", "true");
    } finally {
      await app.close();
    }
    app = await launch();
    try {
      const page = await app.firstWindow();
      await expect(page.getByText("Test offline conversation")).toBeVisible();
      await expect(page.getByText("Hello. This is an offline mock reply.")).toBeVisible();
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
