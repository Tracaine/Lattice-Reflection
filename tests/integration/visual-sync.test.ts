import { expect, it, vi } from "vitest";
import { Director } from "../../packages/core/director";
import { mockChannel } from "../../packages/channels/mock";
import { DemoAvatar } from "../../packages/avatar/runtime";
import { demoManifest } from "../../packages/avatar/demo";

it("projects live channel intent into actual demo poses without taking over speech", async () => {
  let now = 100;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const stage = new DemoAvatar();
  try {
    await stage.prepare(demoManifest, new AbortController().signal);
    await stage.activate(1);
    const director = new Director("aster", 1, () => now);
    const event = mockChannel("aster", () => now, input => director.channel(input));
    function display() {
      stage.setDesired(1, director.snapshot());
      stage.tick(now, { shape: "aa", blink: false, weight: .6, speaking: true });
      return stage.report();
    }
    event("incoming", "turn");
    event("reply_processing", "turn"); // The same clock tick still allows forward phase progression.
    expect(display()).toMatchObject({ actualActivity: "typing", speaking: true });
    director.setLocalInput(true);
    expect(display()).toMatchObject({ actualActivity: "none", actualBase: "listening" });
    director.setLocalInput(false);
    expect(display().actualActivity).toBe("typing");
    stage.reset(2);
    expect(display()).toMatchObject({ appliedRevision: 0, actualActivity: "none" });
    now += 31000;
    expect(director.snapshot().activity.kind).toBe("none");
  } finally {
    stage.dispose();
    clock.mockRestore();
  }
});
