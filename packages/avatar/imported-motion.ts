import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import type { Object3D } from "three";
import type { DesiredVisual } from "../contracts/avatar-speech";

type Axis = { x?: number; y?: number; z?: number };

/** Per-instance pose offsets. Leave the imported rest pose and absent bones alone. */
export function createImportedMotion(vrm: VRM) {
  const names: VRMHumanBoneName[] = [
    "head", "spine", "hips", "leftUpperArm", "rightUpperArm", "leftUpperLeg", "rightUpperLeg",
  ];
  const bones = new Map<VRMHumanBoneName, { node: Object3D; rest: Object3D["rotation"] }>();
  for (const name of names) {
    const node = vrm.humanoid.getNormalizedBoneNode(name);
    if (node) bones.set(name, { node, rest: node.rotation.clone() });
  }
  const position = vrm.scene.position.clone();
  const rotation = vrm.scene.rotation.clone();
  let danceWeight = 0;

  const pose = (name: VRMHumanBoneName, offset: Axis) => {
    const bone = bones.get(name);
    if (!bone) return;
    const { node, rest } = bone;
    node.rotation.set(rest.x + (offset.x ?? 0), rest.y + (offset.y ?? 0), rest.z + (offset.z ?? 0), rest.order);
  };

  return (time: number, dt: number, desired: DesiredVisual | null, dance: boolean) => {
    const reduced = desired?.reducedMotion ?? false;
    const target = dance && !reduced ? 1 : 0;
    danceWeight += (target - danceWeight) * Math.min(1, Math.max(0, dt) * 7);
    if (Math.abs(danceWeight - target) < .001) danceWeight = target;
    const idle = reduced ? 0 : 1;
    const beat = Math.sin(time / 225);
    const sway = Math.sin(time / 1300);
    const w = danceWeight;

    // Moving the root also gives unskinned fixture geometry a visible response.
    vrm.scene.rotation.set(rotation.x, rotation.y, rotation.z + idle * .012 * sway + .085 * beat * w, rotation.order);
    vrm.scene.position.set(position.x + .035 * beat * w, position.y + idle * .008 * Math.sin(time / 760), position.z);
    pose("spine", { x: idle * .016 * Math.sin(time / 760), z: .12 * beat * w });
    pose("hips", { z: .035 * beat * w });
    pose("head", {
      x: (desired?.base === "thinking" ? .08 : desired?.base === "listening" ? -.08 : 0) + idle * .02 * Math.sin(time / 830),
      z: -.06 * beat * w,
    });
    pose("rightUpperArm", { z: (-.52 - .15 * beat) * w });
    pose("leftUpperArm", { z: (.52 - .15 * beat) * w });
    pose("leftUpperLeg", { x: .13 * beat * w });
    pose("rightUpperLeg", { x: -.13 * beat * w });
  };
}
