import type { AvatarCapabilities, BodyMask, DesiredVisual, VisualReport } from "../../contracts/avatar-speech";

const masks: Record<DesiredVisual["activity"]["kind"], BodyMask[]> = {
  none: [], phone: ["torso", "right_arm", "head"], typing: ["torso", "left_arm", "right_arm", "head"],
  dance: ["torso", "left_arm", "right_arm", "legs", "head"],
};
const priorities = { manual: 90, local_input: 80, channel: 70, model: 50 };
const gestureMasks = { nod: "head", wave: "right_arm" } as const;

/** Evaluate actual availability at the renderer, not when an activity is requested. */
export function mixVisual(desired: DesiredVisual, caps: AvatarCapabilities, elapsedMs: number, speaking: boolean): VisualReport {
  type Outcome = VisualReport["outcomes"][number];
  const outcomes: Outcome[] = [];
  const outcome = (feature: Outcome["feature"], result: Outcome["result"], detail: string) => {
    outcomes.push({ feature, result, detail });
  };
  const activity = desired.activity;
  const hasActivity = activity.kind !== "none";
  const activityResult = !hasActivity ? "applied" : elapsedMs >= activity.ttlMs ? "expired" :
    desired.reducedMotion ? "suppressed" : !caps.activities.includes(activity.kind) ? "unsupported" : "applied";
  outcome("activity", activityResult, activity.kind);
  const actual = activityResult === "applied" ? activity.kind : "none";
  const phone = actual === "phone" || actual === "typing";
  outcome("gaze", !caps.gaze || (desired.gaze === "phone" && !phone) ? "unsupported" : "applied", desired.gaze);
  const emotion = desired.emotion;
  const emotionResult = emotion.name === "neutral" ? "applied" : elapsedMs >= emotion.ttlMs ? "expired" :
    !caps.expressions.includes(emotion.name) ? "unsupported" : speaking ? "suppressed" : "applied";
  outcome("emotion", emotionResult, emotion.name);
  const gesture = desired.gesture;
  if (gesture) {
    const masked = (desired.base === "listening" && gesture.name === "nod") ||
      (priorities[activity.source] > 30 && masks[actual].includes(gestureMasks[gesture.name]));
    outcome("gesture", elapsedMs >= gesture.ttlMs ? "expired" :
      desired.reducedMotion || masked ? "suppressed" :
      !caps.gestures.includes(gesture.name) ? "unsupported" : "applied", gesture.name);
  }
  return { appliedRevision: desired.revision, actualBase: desired.base, actualActivity: actual, speaking,
    emotion: emotionResult === "applied" ? emotion.name : "neutral", outcomes };
}
