import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import { Euler, Quaternion, Vector3 } from "three";
import type { DesiredVisual } from "../contracts/avatar-speech";
import { sampleDance, type Rotation } from "./motions/dance";

/** Animate normalized bones only; three-vrm transfers them to the original skin. */
export function createImportedMotion(vrm: VRM) {
  const names: VRMHumanBoneName[] = [
    "hips", "spine", "chest", "neck", "head", "leftUpperArm", "rightUpperArm",
    "leftLowerArm", "rightLowerArm", "leftHand", "rightHand",
    "leftUpperLeg", "rightUpperLeg", "leftLowerLeg", "rightLowerLeg", "leftFoot", "rightFoot",
  ];
  // VRM 0 faces -Z before rotateVRM0. Convert authored +Z rotations to its axes.
  const axis = vrm.meta.metaVersion === "0" ? -1 : 1;
  const euler = new Euler();
  const target = new Quaternion();
  const direction = new Vector3();
  const bones = new Map(names.flatMap(name => {
    const node = vrm.humanoid.getNormalizedBoneNode(name);
    return node ? [[name, { node, rest: node.quaternion.clone() }] as const] : [];
  }));
  const armDrop = (upper: VRMHumanBoneName, lower: VRMHumanBoneName) => {
    const shoulder = bones.get(upper)?.node;
    const elbow = bones.get(lower)?.node;
    if (!shoulder || !elbow) return 0;
    // Measure in parent space, independent of scene rotation and scale.
    shoulder.parent!.updateWorldMatrix(true, true);
    elbow.getWorldPosition(direction);
    shoulder.parent!.worldToLocal(direction).sub(shoulder.position);
    const horizontal = Math.hypot(direction.x, direction.z);
    if (horizontal < 1e-5) return 0;
    const angle = Math.atan2(direction.y, horizontal);
    // Hard-coded left/right signs raise VRM0 arms; use the measured direction.
    return -Math.sign(direction.x) * Math.max(0, Math.min(1.55, angle + 1.32));
  };
  const leftDrop = armDrop("leftUpperArm", "leftLowerArm");
  const rightDrop = armDrop("rightUpperArm", "rightLowerArm");
  const hips = bones.get("hips")?.node;
  const hipsRest = hips?.position.clone();
  const leftFoot = bones.get("leftFoot")?.node;
  const rightFoot = bones.get("rightFoot")?.node;
  const root = vrm.humanoid.normalizedHumanBonesRoot;
  const world = new Vector3();
  const feetY = () => Math.min(...[leftFoot, rightFoot].flatMap(node => node ? [node.getWorldPosition(world).y] : []));
  root.updateWorldMatrix(true, true);
  const floor = feetY();
  const height = hips && Number.isFinite(floor) ? Math.max(.1, hips.getWorldPosition(world).y - floor) : 1;
  const unit = height / root.getWorldScale(world).y;
  let weight = 0;
  let elapsed = 0;
  let wasDancing = false;
  let settled = true;

  console.info("[avatar.motion] ready", JSON.stringify({
    vrmVersion: vrm.meta.metaVersion, bones: bones.size,
    armDropDegrees: [leftDrop, rightDrop].map(v => Math.round(v * 180 / Math.PI)),
    clip: "step-touch-disco", durationSeconds: 4,
  }));

  return (time: number, dt: number, desired: DesiredVisual | null, dance: boolean, speechWeight=0) => {
    const reduced = desired?.reducedMotion ?? false;
    const active = dance && !reduced;
    const step = Math.min(.05, Math.max(0, dt));
    if (active !== wasDancing) {
      if (active) elapsed = 0;
      console.info(`[avatar.motion] ${active ? "dance_started" : "returning_to_idle"}`);
      wasDancing = active;
      settled = false;
    }
    weight += ((active ? 1 : 0) - weight) * (1 - Math.exp(-step * 12));
    if (!active && weight < .002) weight = 0;
    if (active || weight) elapsed += step;
    const clip = sampleDance(elapsed);
    const breathe = reduced ? 0 : Math.sin(time / 950);
    const sway = reduced ? 0 : Math.sin(time / 2100);
    const beat=reduced?0:Math.max(0,Math.min(1,speechWeight));
    const idle: Partial<Record<VRMHumanBoneName, Rotation>> = {
      spine: [.012 * breathe-.018*beat, 0, .008 * sway],
      head: [(desired?.base === "thinking" ? .07 : desired?.base === "listening" ? -.06 : 0) + .012 * breathe-.025*beat, .018 * sway, 0],
      leftUpperArm: [-.035, 0, leftDrop * axis], rightUpperArm: [-.035, 0, rightDrop * axis],
      leftLowerArm: [0, -.12, 0], rightLowerArm: [0, .12, 0],
    };
    for (const [name, { node, rest }] of bones) {
      const base = idle[name] ?? [0, 0, 0];
      const action = clip.rotations[name] ?? [0, 0, 0];
      euler.set(base[0] * axis, base[1], base[2] * axis);
      node.quaternion.copy(rest).multiply(target.setFromEuler(euler));
      euler.set((base[0] + action[0]) * axis, base[1] + action[1], (base[2] + action[2]) * axis);
      target.setFromEuler(euler).premultiply(rest);
      node.quaternion.slerp(target, weight);
    }
    if (hips && hipsRest) {
      hips.position.copy(hipsRest);
      hips.position.x += axis * clip.shift * unit * weight;
      // Keep the supporting ankle on its original floor as the other knee lifts.
      // Moving/rolling the whole scene would make planted feet skate.
      root.updateWorldMatrix(true, true);
      if (Number.isFinite(floor)) hips.position.y += (floor - feetY()) / root.getWorldScale(world).y;
    }
    if (!active && weight === 0 && !settled) {
      settled = true;
      console.info("[avatar.motion] idle_restored");
    }
  };
}
