import { cp, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const desktop = join(root, "apps", "desktop");
const requireDesktop = createRequire(join(desktop, "package.json"));
const defaultRuntime = () => {
  if (process.platform !== "win32" || process.arch !== "x64") {
    throw new Error("Package on Windows x64, or pass the path to an extracted Windows x64 Electron runtime.");
  }
  return dirname(requireDesktop("electron"));
};
const runtime = resolve(process.argv[2] ?? defaultRuntime());
const dest = join(root, "apps", "desktop", "dist", "windows", "Lattice-Reflection");
const staging = dest + ".staging";
const runtimeExe = join(runtime, "electron.exe");
const exe = (await readFile(runtimeExe)).subarray(0, 4096);
const pe = exe.readUInt32LE(0x3c);
if (exe.readUInt16LE(0) !== 0x5a4d || pe > exe.length - 6 || exe.readUInt32LE(pe) !== 0x4550 ||
    exe.readUInt16LE(pe + 4) !== 0x8664) throw new Error("The Electron runtime is not a Windows x64 executable.");
const built = ["main.cjs", "broker.cjs", "preload.cjs", "renderer.js", "avatar.js", "chat.js", "chat.css", "style.css", "index.html", "avatar.html", "chat.html", "mock.pcm", "playback-worklet.js"];
for (const file of built) if (!(await stat(join(desktop, "dist", file))).isFile()) throw new Error("Build the desktop app first.");

await rm(staging, { recursive: true, force: true });
await cp(runtime, staging, { recursive: true });
try {
  const bundle = join(staging, "resources", "app");
  await rm(join(staging, "resources", "default_app.asar"), { force: true });
  await mkdir(join(bundle, "dist"), { recursive: true });
  await writeFile(join(bundle, "package.json"), JSON.stringify({ name: "open-companion", productName: "Open Companion", version: "0.1.0", main: "dist/main.cjs" }));
  for (const file of built) await cp(join(desktop, "dist", file), join(bundle, "dist", file));
  await cp(join(root, "START-WINDOWS.md"), join(staging, "START-WINDOWS.txt"));
  await rename(join(staging, "electron.exe"), join(staging, "Lattice-Reflection.exe"));
  await rm(dest, { recursive: true, force: true });
  await rename(staging, dest);
  console.log(dest);
} catch (error) {
  await rm(staging, { recursive: true, force: true });
  throw error;
}
