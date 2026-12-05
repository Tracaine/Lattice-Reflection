import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlaybackReport } from "../../../packages/contracts/avatar-speech";
import type { Lane } from "../../../packages/audio/clock";

const { open } = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("../../../packages/audio/playback", () => ({ openPlayback: open }));
import { DialogueAudio } from "../../../packages/audio/dialogue";

const lane = (): Lane => ({
  sessionId:randomUUID(), characterId:randomUUID(), conversationId:randomUUID(),
  turnId:randomUUID(), utteranceId:randomUUID(), epoch:1,
});
const node = () => ({ dispose: vi.fn(), volume:vi.fn(), start:vi.fn(() => true),
  credit:vi.fn(() => 0), enqueue:vi.fn(), end:vi.fn() });
const pcm = new ArrayBuffer(48000);
new Int16Array(pcm).fill(6000);
const report = (utteranceId:string, state:PlaybackReport["state"], playedSamples:number):PlaybackReport => ({
  utteranceId, state, playedSamples, bufferedSamples:0, nextChunkIndex:0, creditSamples:0,
  clockQuality:"rendered_samples", outputLatencyMs:null, error:null,
});
beforeEach(() => {
  open.mockReset();
  vi.stubGlobal("AudioContext", class {
    state = "running";
    async resume(){}
    async close(){}
  });
  vi.stubGlobal("window", {setTimeout});
});
afterEach(() => vi.unstubAllGlobals());

it("drops cancelled worklet setup and callbacks instead of replaying the old turn", async () => {
  const first = node();
  let release!: (value:ReturnType<typeof node>) => void;
  open.mockReturnValueOnce(new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(node());
  const player = new DialogueAudio(vi.fn());
  await player.enable();
  const old = lane();
  const pending = player.play(pcm,old,"old");
  player.stop();
  const current = lane();
  await player.play(pcm,current,"new");
  release(first);
  await pending;
  expect(first.dispose).toHaveBeenCalledOnce();
  expect(first.start).not.toHaveBeenCalled();
  open.mock.calls[0]![1](report(old.utteranceId,"playing",400));
  expect(player.face.speaking).toBe(false);
  open.mock.calls[1]![1](report(current.utteranceId,"playing",600));
  expect(player.face).toMatchObject({ speaking:true, shape:"aa" });
  player.stop();
  open.mock.calls[1]![1](report(current.utteranceId,"playing",1000));
  expect(player.face).toMatchObject({ speaking:false, weight:0 });
  player.close();
});

it("reports a separate playback failure without trying to fetch or regenerate dialogue", async () => {
  const status = vi.fn();
  open.mockRejectedValueOnce(Error("playback setup failed"));
  const player = new DialogueAudio(status);
  await player.enable();
  await player.play(pcm,lane(),"voice test");
  expect(status).toHaveBeenLastCalledWith("Audio playback unavailable. The reply is saved in chat.");
  expect(player.face.weight).toBe(0);
  expect(open).toHaveBeenCalledOnce();
  player.close();
});
