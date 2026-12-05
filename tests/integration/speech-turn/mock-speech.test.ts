import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { fixtureMouthWeight, hasMockUtterance, mockSpeech } from "../../../packages/speech/mock";
import { segmentSpeech } from "../../../packages/speech/segments";

it("binds the transcript and reproducible PCM to one bounded utterance", () => {
  const pcm = readFileSync(new URL("../../../packages/audio/assets/mock.pcm", import.meta.url));
  expect(createHash("sha256").update(pcm).digest("hex")).toBe(mockSpeech.sha256);
  expect(pcm.length).toBe(mockSpeech.sampleCount * 2);
  expect(mockSpeech.source).toBe("estimated");
  expect(hasMockUtterance(mockSpeech.text)).toBe(true);
  expect(hasMockUtterance("a different reply")).toBe(false);
  expect(mockSpeech.weights.length).toBe(mockSpeech.sampleCount / mockSpeech.windowSamples);
  expect(fixtureMouthWeight(0)).toBe(0);
  const peak = Math.max(...mockSpeech.weights);
  expect(fixtureMouthWeight(mockSpeech.weights.indexOf(peak) * 480)).toBe(peak / 100);
  expect(fixtureMouthWeight(mockSpeech.sampleCount)).toBe(0);
});

it("projects speakable text without altering committed markdown or losing source offsets", () => {
  const source = "  A **bold** [label](https://example.test) should be spoken.\n```js\nthrow 1\n```\nAfter the code, omit `constx` and https://example.test/bare\n";
  const segments = segmentSpeech(source);
  expect(segments).toHaveLength(2);
  expect(segments[0]?.text).toBe("A bold label  should be spoken.");
  expect(segments[0]?.startUtf16).toBe(2);
  expect(source.slice(segments[0]!.startUtf16, segments[0]!.endUtf16).endsWith("spoken.")).toBe(true);
  expect(segments[1]?.text).not.toMatch(/throw|constx|https/);
  expect(source).toContain("```js");
});

it("bounds segments, splits at UTF-16 boundaries and refuses oversized speech", () => {
  const words = "chessboard ".repeat(40);
  expect(segmentSpeech(words).every(part => part.text.length <= 240)).toBe(true);
  expect(segmentSpeech("a".repeat(239) + "😀z").every(part => part.text.isWellFormed())).toBe(true);
  expect(segmentSpeech("short fragment", "boundary")).toEqual([]);
  expect(segmentSpeech("A long enough fragment ready to flush soon", "elapsed").map(part=>part.text))
    .toEqual(["A long enough fragment ready to flush"]);
  expect(() => segmentSpeech("a".repeat(4097))).toThrow("speakable-text limit");
});
