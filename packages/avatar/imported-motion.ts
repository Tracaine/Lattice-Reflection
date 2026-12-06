import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import { Vector3, type Object3D } from "three";
import type { DesiredVisual } from "../contracts/avatar-speech";

type Axis = { x?: number; y?: number; z?: number };

/** Per-instance pose offsets. Do not modify the asset or assume that absent bones exist. */
export function createImportedMotion(vrm: VRM) {
  const names: VRMHumanBoneName[] = [
    "head", "spine", "hips", "leftUpperArm", "rightUpperArm", "leftUpperLeg", "rightUpperLeg",
  ];
  const bones = new Map<VRMHumanBoneName, { node: Object3D; rest: Object3D["rotation"] }>();
  for (const name of names) {
    const node = vrm.humanoid.getNormalizedBoneNode(name);
    if (node) bones.set(name, { node, rest: node.rotation.clone() });
  }
  // Lower a T- or A-pose to about 65 degrees below horizontal, keeping a
  // rig that already has relaxed arms as-is. Normalized VRM bones use aligned axes.
  const armDrop = (upper: VRMHumanBoneName, lower: VRMHumanBoneName, sign: number) => {
    const shoulder = vrm.humanoid.getNormalizedBoneNode(upper);
    const elbow = vrm.humanoid.getNormalizedBoneNode(lower);
    if (!shoulder || !elbow) return 0;
    const direction = elbow.getWorldPosition(new Vector3()).sub(shoulder.getWorldPosition(new Vector3()));
    const horizontal = Math.hypot(direction.x, direction.z);
    if (!Number.isFinite(horizontal) || horizontal < 1e-4) return 0;
    const bindAngle = Math.atan2(direction.y, horizontal);
    return sign * Math.max(0, Math.min(1.35, bindAngle + 1.14));
  };
  const leftDrop = armDrop("leftUpperArm", "leftLowerArm", -1);
  const rightDrop = armDrop("rightUpperArm", "rightLowerArm", 1);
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
    pose("rightUpperArm", { z: rightDrop + (-.52 - .15 * beat) * w });
    pose("leftUpperArm", { z: leftDrop + (.52 - .15 * beat) * w });
    pose("leftUpperLeg", { x: .13 * beat * w });
    pose("rightUpperLeg", { x: -.13 * beat * w });
  };
}
