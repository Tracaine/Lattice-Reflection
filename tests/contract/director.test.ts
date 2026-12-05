import { describe, expect, it } from "vitest";
import { Director } from "../../packages/core/director";
import { mockChannel } from "../../packages/channels/mock";
import { mixVisual } from "../../packages/avatar/mixer";
import type { AvatarCapabilities } from "../../packages/contracts/avatar-speech";

const capabilities: AvatarCapabilities = {
  avatarId: "demo", humanoid: true, expressions: ["happy"], mouthShapes: ["aa"], gaze: true,
  activities: ["none", "phone", "typing", "dance"], gestures: ["nod", "wave"], customClipIds: [],
};
function fixture() {
  let at = 100;
  const now = () => at;
  const director = new Director("aster", 9, now);
  const remote = mockChannel("aster", now, input => director.channel(input));
  const advance = (ms: number) => { at += ms; };
  return { director, remote, advance };
}

describe("visual director policy", () => {
  it("never animates merely because a channel connects or another character gets a message", () => {
    const { director, remote } = fixture();
    const before = director.snapshot();
    remote("connected");
    director.channel({ characterId: "rowan", at: 100, turnId: "r", kind: "incoming" });
    expect(director.snapshot()).toEqual(before);
  });
  it("keeps speech independent from phone or manual dance and masks gestures", () => {
    const { director, remote } = fixture();
    remote("incoming", "r");
    expect(mixVisual(director.snapshot(), capabilities, 0, true)).toMatchObject({ actualActivity: "phone", speaking: true });
    director.setManual("dance", 1500);
    director.requestGesture("wave1", "wave", 1000);
    expect(mixVisual(director.snapshot(), capabilities, 0, true)).toMatchObject({ actualActivity: "dance", speaking: true });
    expect(mixVisual(director.snapshot(), capabilities, 0, true).outcomes).toContainEqual({ feature: "gesture", result: "suppressed", detail: "wave" });
  });
  it("suppresses typing during local input and resumes only the remaining lifetime", () => {
    const { director, remote, advance } = fixture();
    remote("reply_processing", "r");
    director.setLocalInput(true);
    expect(director.snapshot()).toMatchObject({ base: "listening", activity: { kind: "none" } });
    advance(1000);
    director.setLocalInput(false);
    expect(director.snapshot().activity).toMatchObject({ kind: "typing", ttlMs: 29000 });
    director.setLocalInput(true);
    advance(29000);
    director.setLocalInput(false);
    expect(director.snapshot().activity.kind).toBe("none");
  });
  it("does not rewind sent phases or extend lifetimes on repeated snapshots and gestures", () => {
    const { director, remote, advance } = fixture();
    remote("incoming", "r");
    advance(1);
    remote("reply_processing", "r");
    advance(1);
    remote("reply_sent", "r");
    director.requestGesture("n1", "nod", 500);
    const first = director.snapshot();
    advance(150);
    remote("reply_processing", "r");
    expect(director.requestGesture("n1", "nod", 2000)).toBe(false);
    expect(director.snapshot()).toMatchObject({ revision: first.revision, gesture: { ttlMs: 350 }, activity: { kind: "phone", ttlMs: 1850 } });
    advance(1850);
    expect(director.snapshot()).toMatchObject({ gesture: null, activity: { kind: "none" } });
  });
  it("treats unsupported and expired animation as actual no-activity", () => {
    const { director, remote } = fixture();
    remote("peer_typing");
    const desired = director.snapshot();
    expect(mixVisual(desired, { ...capabilities, activities: ["none"] }, 0, false)).toMatchObject({
      actualActivity: "none", outcomes: expect.arrayContaining([{ feature: "activity", result: "unsupported", detail: "typing" }]),
    });
    expect(mixVisual(desired, capabilities, 3000, false).actualActivity).toBe("none");
  });
  it("accepts at most one strictly bounded suggestion for the current turn/epoch", () => {
    const { director, advance } = fixture();
    const allowed = new Set(capabilities.activities);
    const suggestion = { activity: "dance", emotion: "happy", ttlMs: 900 };
    director.beginTurn("one");
    expect(director.suggest(8, "one", suggestion, allowed)).toBe(false);
    expect(director.suggest(9, "two", suggestion, allowed)).toBe(false);
    expect(director.suggest(9, "one", { ...suggestion, tool: "fetch" }, allowed)).toBe(false);
    expect(director.suggest(9, "one", suggestion, allowed)).toBe(false);
    director.beginTurn("two");
    expect(director.suggest(9, "two", suggestion, allowed)).toBe(true);
    expect(director.snapshot().emotion.name).toBe("happy");
    advance(901);
    expect(director.snapshot().activity.kind).toBe("none");
    director.beginTurn("three");
    advance(2000);
    expect(director.suggest(9, "three", suggestion, allowed)).toBe(false);
  });
});
