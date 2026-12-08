import type { VRMHumanBoneName } from "@pixiv/three-vrm";

export type Rotation = readonly [number, number, number];

// Original eight-count step-touch/disco choreography, 120 BPM, four-second loop.
// Offsets from relaxed idle in canonical +Z-facing humanoid space. Counts alternate
// a knee lift and an overhead point, then open both arms. No downloaded assets.
const counts = [
  // left arm lift, right arm lift, left elbow, right elbow, twist (degrees)
  [70, 70, 45, 45, 0],
  [125, 25, 10, 85, -12],
  [70, 70, 45, 45, 0],
  [25, 125, 85, 10, 12],
  [85, 85, 20, 20, 0],
  [115, 50, 15, 75, -16],
  [85, 85, 20, 20, 0],
  [50, 115, 75, 15, 16],
  [70, 70, 45, 45, 0],
] as const;
const radians = Math.PI / 180;

export function sampleDance(seconds: number) {
  const beat = (seconds % 4) * 2;
  const index = Math.floor(beat);
  const t = .5 - .5 * Math.cos((beat - index) * Math.PI);
  const a = counts[index]!;
  const b = counts[index + 1]!;
  const value = (i: number) => (a[i]! + (b[i]! - a[i]!) * t) * radians;
  const step = Math.sin(beat * Math.PI);
  const left = Math.max(0, step);
  const right = Math.max(0, -step);
  const bounce = .5 - .5 * Math.cos(beat * Math.PI * 2);
  const rotations: Partial<Record<VRMHumanBoneName, Rotation>> = {
    hips: [0, value(4) * .6, .045 * step],
    spine: [.03 * bounce, value(4) * .4, -.07 * step],
    chest: [0, -value(4) * .25, 0],
    head: [0, -value(4) * .5, -.045 * step],
    leftUpperArm: [-.20, -.12, value(0)],
    rightUpperArm: [-.20, .12, -value(1)],
    leftLowerArm: [0, -value(2), .10 * bounce],
    rightLowerArm: [0, value(3), -.10 * bounce],
    leftHand: [0, 0, .12 * step], rightHand: [0, 0, -.12 * step],
    leftUpperLeg: [-.38 * left - .10 * bounce, 0, .045 * step],
    rightUpperLeg: [-.38 * right - .10 * bounce, 0, .045 * step],
    leftLowerLeg: [.65 * left + .20 * bounce, 0, 0],
    rightLowerLeg: [.65 * right + .20 * bounce, 0, 0],
    leftFoot: [-.27 * left - .10 * bounce, 0, -.045 * step],
    rightFoot: [-.27 * right - .10 * bounce, 0, -.045 * step],
  };
  return { rotations, shift: .075 * step };
}
