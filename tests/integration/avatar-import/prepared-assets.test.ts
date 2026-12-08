import { expect, it, vi } from "vitest";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AvatarAssets, readCandidate } from "../../../apps/desktop/src/main/assets/avatar-assets";
import { inspectVrm } from "../../../packages/avatar/vrm-input";
import { PreparedSlot } from "../../../packages/avatar-import/prepared-slot";

const id = "10000000-0000-4000-8000-000000000031";
const other = "10000000-0000-4000-8000-000000000032";
function model(name:string, extra:Record<string,unknown> = {}) {
  let json = JSON.stringify({buffers:[{byteLength:4}],extensions:{VRMC_vrm:{
    specVersion:"1.0",meta:{name},humanoid:{humanBones:{head:{node:0}}},
  }},...extra});
  json=json.padEnd(Math.ceil(json.length/4)*4," ");
  const header=Buffer.alloc(20);
  header.write("glTF");header.writeUInt32LE(2,4);header.writeUInt32LE(32+json.length,8);
  header.writeUInt32LE(json.length,12);header.write("JSON",16);
  const bin=Buffer.alloc(12);bin.writeUInt32LE(4);bin.write("BIN\0",4);
  return new Uint8Array(Buffer.concat([header,Buffer.from(json),bin])).buffer;
}

it("leaves the previous selection on disk until the checked candidate commits", () => {
  const dir=mkdtempSync(join(tmpdir(),"reflection-avatar-"));
  let time = 0;
  try {
    const source=join(dir,"original.vrm");
    const original=model("Original");
    writeFileSync(source,new Uint8Array(original));
    writeFileSync(join(dir,id+".vrm"),new Uint8Array(original));
    const assets=new AvatarAssets(dir,()=>time);
    expect(readCandidate(source)).toEqual(original);
    const first=assets.stage(id,model("Not applied"));
    const next=assets.stage(id,model("Next"));
    expect(()=>assets.commit(id,first)).toThrow(/expired/);
    expect(inspectVrm(assets.load(id)!).name).toBe("Original");
    expect(()=>assets.commit(other,next)).toThrow(/expired/);
    assets.commit(id,next);
    const reopen=new AvatarAssets(dir);
    expect(inspectVrm(reopen.load(id)!).name).toBe("Next");
    expect(reopen.load(other)).toBeNull();
    const same=assets.stage(other,model("Next"));assets.commit(other,same);
    expect(readdirSync(join(dir,"objects"))).toHaveLength(1);
    const lost=assets.stage(id,model("Expired"));
    time += 120001;
    expect(()=>assets.commit(id,lost)).toThrow(/expired/);
    assets.clear(id);
    expect(reopen.load(id)).toBeNull();
    expect(inspectVrm(reopen.load(other)!).name).toBe("Next");
    expect(readCandidate(source)).toEqual(original);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

it("retains the active asset on failed preparation, failed save and stale completion", async () => {
  const disposed:string[]=[];
  const activate=vi.fn();
  const save=vi.fn(async()=>{});
  const slot=new PreparedSlot<string>(asset=>disposed.push(asset));
  expect(await slot.replace(async()=>"one",save,activate)).toBe(true);
  await expect(slot.replace(async()=>{throw Error("bad model");},save,activate)).rejects.toThrow("bad model");
  await expect(slot.replace(async()=>"two",async()=>{throw Error("disk failure");},activate)).rejects.toThrow("disk failure");
  let resolve!:(s:string)=>void;
  const old = slot.replace(()=>new Promise<string>(success=>{resolve=success;}),save,activate);
  const ready=await slot.replace(async()=>"three",save,activate);
  resolve("stale");
  expect(await old).toBe(false);
  expect(ready).toBe(true);
  expect(activate.mock.calls).toEqual([["one"],["three"]]);
  expect(disposed).toEqual(["two","one","stale"]);
  slot.dispose();
  expect(disposed.at(-1)).toBe("three");
});

it("enforces up-front local resource limits without invoking the renderer", () => {
  expect(()=>inspectVrm(model("Textures", {images:[{uri:"https://example.invalid/texture.png"}]}))).toThrow("references");
  expect(()=>inspectVrm(model("Materials", {materials:Array.from({length:65},()=>({}))}))).toThrow("materials");
  expect(()=>inspectVrm(model("Faces",{nodes:[{mesh:0},{mesh:0}],accessors:[{count:300003}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}]}))).toThrow("200,000 triangles");
});

it("prepares a real VRM, detects missing mouth targets, and rejects a non-renderable candidate", async () => {
  const { loadImported } = await import("../../../packages/avatar/imported");
  const { standInVrm } = await import("../../fixtures/avatar/stand-in");
  const silent=await loadImported(standInVrm());
  expect(silent.available).toEqual(["sil"]);
  silent.dispose();
  const vocal=await loadImported(standInVrm("Mouth fixture",{mouth:true}));
  expect(vocal.available).toEqual(["sil","aa"]);
  vocal.apply("aa",.5,0,0);
  expect(vocal.vrm.expressionManager?.getValue("aa")).toBe(.5);
  vocal.dispose();
  await expect(loadImported(standInVrm("Empty",{empty:true}))).rejects.toThrow("dimensions");
});

it("lowers both elbows out of T-pose, then dances from the relaxed pose", async () => {
  const { Vector3 } = await import("three");
  const { createImportedMotion } = await import("../../../packages/avatar/imported-motion");
  const { loadImported } = await import("../../../packages/avatar/imported");
  const { standInVrm } = await import("../../fixtures/avatar/stand-in");
  const asset = await loadImported(standInVrm());
  const { humanoid } = asset.vrm;
  const elbowHeight = (side: "left" | "right") =>
    humanoid.getRawBoneNode(side === "left" ? "leftLowerArm" : "rightLowerArm")!.getWorldPosition(new Vector3()).y;
  try {
    const tPose = [elbowHeight("left"), elbowHeight("right")];
    const motion = createImportedMotion(asset.vrm);
    motion(0, 1 / 60, null, false);
    asset.apply("sil", 0, 0, 1 / 60);
    const resting = [elbowHeight("left"), elbowHeight("right")];
    for (let i = 0; i < 2; ++i) expect(resting[i]!).toBeLessThan(tPose[i]! - .1);
    motion(0, .2, null, true);
    asset.apply("sil", 0, 0, 1 / 60);
    expect(elbowHeight("left")).toBeGreaterThan(resting[0]!);
    expect(elbowHeight("right")).toBeGreaterThan(resting[1]!);
  } finally { asset.dispose(); }
});

it("loads a VRM 0.x rig with normalized facing, mouth and blink", async () => {
  const { loadImported } = await import("../../../packages/avatar/imported");
  const { standInVrm } = await import("../../fixtures/avatar/stand-in");
  const asset = await loadImported(standInVrm("Legacy fixture", {legacy:true,mouth:true}));
  try {
    expect(asset.info).toEqual({name:"Legacy fixture",authors:["Reflection fixtures"]});
    expect(asset.vrm.scene.rotation.y).toBeCloseTo(Math.PI);
    expect(asset.available).toEqual(["sil","aa"]);
    expect(asset.blinkAvailable).toBe(true);
    asset.apply("aa",.5,.4,0);
    expect(asset.vrm.expressionManager?.getValue("aa")).toBe(.5);
    expect(asset.vrm.expressionManager?.getValue("blink")).toBe(.4);
  } finally { asset.dispose(); }
});

it("keeps external references blocked for legacy avatars too", () => {
  const legacy = { VRM: {specVersion:"0.0",meta:{title:"Legacy fixture"},humanoid:{humanBones:[{bone:"head",node:0}]}} };
  expect(()=>inspectVrm(model("Legacy", {extensions:legacy,nodes:[{}],images:[{uri:"https://example.invalid/a.png"}]}))).toThrow("references");
});
