import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Group, Vector3 } from "three";
import { VRMHumanoid, type VRM, type VRMHumanBoneName, type VRMHumanBones } from "@pixiv/three-vrm";
import { createImportedMotion } from "../../packages/avatar/imported-motion";

// Exercise the actual reference skeleton without needing a GPU or decoding textures.
function reference() {
  const bytes = readFileSync(new URL("../../Hatsune Miku [REFERENCE] .vrm", import.meta.url));
  const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
  const nodes: Group[] = doc.nodes.map((n: { translation?: number[]; rotation?: number[]; scale?: number[] }) => {
    const node = new Group();
    if (n.translation) node.position.fromArray(n.translation);
    if (n.rotation) node.quaternion.fromArray(n.rotation);
    if (n.scale) node.scale.fromArray(n.scale);
    return node;
  });
  doc.nodes.forEach((n: { children?: number[] }, i: number) => n.children?.forEach(k => nodes[i]!.add(nodes[k]!)));
  const scene = new Group();
  doc.scenes[0].nodes.forEach((i: number) => scene.add(nodes[i]!));
  scene.updateMatrixWorld(true);
  const humanoid = new VRMHumanoid(Object.fromEntries(doc.extensions.VRM.humanoid.humanBones
    .map((b: { bone: string; node: number }) => [b.bone, { node: nodes[b.node]! }])) as VRMHumanBones);
  scene.add(humanoid.normalizedHumanBonesRoot);
  scene.rotation.y = Math.PI;
  scene.scale.setScalar(1.2);
  return { scene, humanoid, meta: { metaVersion: "0" } } as VRM;
}
const position = (vrm: VRM, name: VRMHumanBoneName) => vrm.humanoid.getRawBoneNode(name)!.getWorldPosition(new Vector3());

function assertArmsDown(vrm: VRM) {
  for (const side of ["left", "right"] as const) {
    const shoulder = position(vrm, `${side}UpperArm`);
    const elbow = position(vrm, `${side}LowerArm`);
    const hand = position(vrm, `${side}Hand`);
    expect(elbow.y).toBeLessThan(shoulder.y - .1);
    expect(hand.y).toBeLessThan(elbow.y - .1);
  }
}

describe("imported motion pose and stale playback", () => {
  it("lowers both arms of Bill's VRM0 reference and restores every driven bone after Dance", () => {
    const vrm = reference();
    const motion = createImportedMotion(vrm);
    motion(0, 1 / 60, null, false);
    vrm.humanoid.update();
    assertArmsDown(vrm);
    const idleKnee = position(vrm, "leftLowerLeg");
    const idleHand = position(vrm, "leftHand");
    for (let i = 0; i < 75; i++) { motion(i * 1000 / 60, 1 / 60, null, true); vrm.humanoid.update(); }
    expect(position(vrm, "leftHand").distanceTo(idleHand)).toBeGreaterThan(.25);
    expect(position(vrm, "leftLowerLeg").distanceTo(idleKnee)).toBeGreaterThan(.08);
    for (let i = 0; i < 60; i++) { motion(0, 1 / 60, null, false); vrm.humanoid.update(); }
    assertArmsDown(vrm);
    expect(position(vrm, "leftHand").distanceTo(idleHand)).toBeLessThan(1e-6);
    expect(position(vrm, "leftLowerLeg").distanceTo(idleKnee)).toBeLessThan(1e-6);
  });

  it.each(["0", "1"] as const)("relaxes a %s rig and keeps an already-relaxed arm down", version => {
    const scene = new Group();
    const sign = version === "0" ? -1 : 1;
    const bones: Record<string, { node: Group }> = {};
    for (const [side, x] of [["left", sign], ["right", -sign]] as const) {
      const arm = new Group(), elbow = new Group(), hand = new Group();
      arm.position.set(x * .2, 1.3, 0); elbow.position.set(x * .2, side === "left" ? 0 : -.6, 0);
      hand.position.set(x * .2, 0, 0); scene.add(arm); arm.add(elbow); elbow.add(hand);
      bones[`${side}UpperArm`] = { node: arm }; bones[`${side}LowerArm`] = { node: elbow }; bones[`${side}Hand`] = { node: hand };
    }
    scene.updateMatrixWorld(true);
    const humanoid = new VRMHumanoid(bones as unknown as VRMHumanBones);
    scene.add(humanoid.normalizedHumanBonesRoot);
    const vrm = { scene, humanoid, meta: { metaVersion: version } } as VRM;
    const motion = createImportedMotion(vrm);
    motion(0, 1 / 60, null, false); humanoid.update();
    for (const side of ["left", "right"] as const) expect(position(vrm, `${side}LowerArm`).y).toBeLessThan(position(vrm, `${side}UpperArm`).y - .1);
  });
});
