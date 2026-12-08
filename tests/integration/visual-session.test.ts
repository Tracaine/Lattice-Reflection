import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { CompanionEvent } from "../../packages/contracts/companion";
import type { ResolvedBinding } from "../../packages/contracts/inference";
import { parseEvent } from "../../packages/contracts/validation";
import { MockSession } from "../../packages/core/session";
import { conversation, profile, seeded } from "./storage/fixture";

it("deduplicates visual commands and resyncs scoped actual state without renewing the lease", async () => {
  let now = 100.25;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const store = seeded(":memory:");
  const scope = { characterId: profile.id, conversationId: conversation.id, channelId: conversation.channelId, avatarId: profile.avatarId };
  const events: CompanionEvent[] = [];
  const app = new MockSession(store, scope, {} as ResolvedBinding, e => events.push(parseEvent(e)));
  const prefix = { protocol: "companion", version: 1, sessionId: app.sessionId,
    scope: { characterId: scope.characterId, conversationId: scope.conversationId, expectedEpoch: 1 } } as const;
  const snapshot = () => {
    app.snapshot();
    const e = events.at(-1)!;
    if (e.kind !== "state.snapshot") throw Error("Expected snapshot");
    return e.body;
  };
  try {
    app.simulateChannel("connected");
    expect(events).toEqual([]);
    app.simulateChannel("incoming");
    expect(snapshot().desiredVisual.activity.kind).toBe("phone");
    const command = { ...prefix, commandId: randomUUID(), kind: "visual.set_manual", body: { activity: "dance", durationMs: 800 } };
    await app.receive(command);
    const active = snapshot();
    const actual = { appliedRevision: active.desiredVisual.revision, actualBase: "idle", actualActivity: "dance",
      speaking: true, emotion: "neutral", outcomes: [] };
    const report = { protocol: "companion", version: 1, sessionId: app.sessionId, epoch: 1, characterId: scope.characterId,
      reportSeq: 1, kind: "visual.report", body: actual };
    app.visualReport({ ...report, characterId: randomUUID() });
    expect(snapshot().actualVisual).toBeNull();
    app.visualReport(report);
    app.visualReport({ ...report, body: { ...actual, actualActivity: "none" } });
    now += 300.5;
    await app.receive(command);
    expect(snapshot()).toMatchObject({ actualVisual: actual, desiredVisual: { revision: active.desiredVisual.revision, activity: { kind: "dance", ttlMs: 500 } } });
    now += 500;
    expect(snapshot().desiredVisual.activity.kind).toBe("phone");
    expect(snapshot().actualVisual).toBeNull();
    const captureId = randomUUID();
    await app.receive({ ...prefix, commandId:randomUUID(), kind:"input.capture", body:{captureId,action:"start",totalSamples:null} });
    expect(snapshot().desiredVisual).toMatchObject({base:"listening",activity:{kind:"none"}});
    await app.receive({ ...prefix, commandId:randomUUID(), kind:"input.capture", body:{captureId:randomUUID(),action:"cancel",totalSamples:null} });
    expect(snapshot().desiredVisual.base).toBe("listening");
    await app.receive({ ...prefix, commandId:randomUUID(), kind:"input.capture", body:{captureId,action:"cancel",totalSamples:null} });
    expect(snapshot().desiredVisual.activity.kind).toBe("phone");
    const next = { ...scope, characterId: randomUUID(), conversationId: randomUUID() };
    store.seed({ ...profile, id: next.characterId }, { ...conversation, id: next.conversationId });
    app.select(next);
    app.visualReport(report);
    expect(snapshot()).toMatchObject({ epoch:2, actualVisual:null, desiredVisual:{activity:{kind:"none"}} });
  } finally {
    app.disconnect();
    store.close();
    clock.mockRestore();
  }
});
