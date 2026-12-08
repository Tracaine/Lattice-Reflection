import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const dist = new URL("./dist/", import.meta.url);
await mkdir(dist, { recursive: true });
const workingDir = fileURLToPath(new URL(".", import.meta.url));
const checkedSha=process.env.GITHUB_SHA??(()=>{try{
  return execFileSync("git",["rev-parse","HEAD"],{cwd:workingDir,encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();
}catch{return "";}})();
const buildId=/^[a-f0-9]{40}$/.test(checkedSha)?checkedSha.slice(0,12):"local build";
await Promise.all([
  build({
    absWorkingDir: workingDir,
    entryPoints: { main: "src/main.ts", broker: "src/broker.ts", preload: "src/preload.ts" },
    outdir: "dist", outExtension: { ".js": ".cjs" }, bundle: true, platform: "node",
    target: "node24", external: ["electron"], define:{"process.env.REFLECTION_BUILD_ID":JSON.stringify(buildId)},
  }),
  build({
    absWorkingDir: workingDir, entryPoints: {renderer:"src/renderer.tsx",avatar:"src/avatar.tsx",chat:"src/chat.tsx"}, outdir: "dist",
    bundle: true, platform: "browser", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  }),
  build({
    absWorkingDir: workingDir, entryPoints: ["../../packages/audio/worklet.ts"],
    outfile: "dist/playback-worklet.js", bundle: true, platform: "browser", format: "esm",
  }),
  copyFile(new URL("../../packages/audio/assets/mock.pcm",import.meta.url),new URL("mock.pcm",dist)),
  ...["index.html", "avatar.html", "chat.html", "style.css"].map(name => copyFile(new URL("src/" + name, import.meta.url), new URL(name, dist))),
]);
