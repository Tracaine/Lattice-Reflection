import manifest from "../audio/assets/mock-speech.json";
import { segmentSpeech } from "./segments";

export const mockSpeech = Object.freeze({ ...manifest, weights: Object.freeze(manifest.weights) });
export function hasMockUtterance(text: string) {
  // The fixture is intentionally not a general-purpose synthesizer.
  if (text !== mockSpeech.text) return false;
  const segment = segmentSpeech(text);
  return segment.length === 1 && segment[0]?.text === mockSpeech.text;
}
export function fixtureMouthWeight(playedSamples: number): number {
  if (!Number.isFinite(playedSamples) || playedSamples < 0 || playedSamples >= mockSpeech.sampleCount) return 0;
  const position = playedSamples / mockSpeech.windowSamples;
  const index = Math.floor(position);
  const start = mockSpeech.weights[index] ?? 0;
  const end = mockSpeech.weights[index + 1] ?? 0;
  return (start + (end - start) * (position - index)) / 100;
}
