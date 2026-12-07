import { describe, expect, it } from "vitest";
import { readWindowsVoiceWave } from "../../../packages/speech/adapters/windows";

function wave(rate: number, channels: number, pcm: number[]) {
  const result = Buffer.alloc(44 + pcm.length * 2);
  result.write("RIFF");
  result.writeUInt32LE(result.length - 8, 4);
  result.write("WAVEfmt ", 8);
  result.writeUInt32LE(16, 16);
  result.writeUInt16LE(1, 20);
  result.writeUInt16LE(channels, 22);
  result.writeUInt32LE(rate, 24);
  result.writeUInt32LE(rate * channels * 2, 28);
  result.writeUInt16LE(channels * 2, 32);
  result.writeUInt16LE(16, 34);
  result.write("data", 36);
  result.writeUInt32LE(pcm.length * 2, 40);
  pcm.forEach((sample, i) => result.writeInt16LE(sample, 44 + i * 2));
  return result;
}

describe("desktop voice audio", () => {
  it("keeps native 24 kHz mono PCM byte-for-byte", () => {
    const input = wave(24000, 1, [1, 0, -2]);
    expect(Buffer.from(readWindowsVoiceWave(input))).toEqual(input.subarray(44));
  });
  it("downmixes and resamples an installed voice to the playback clock", () => {
    const output = Buffer.from(readWindowsVoiceWave(wave(16000, 2, [100, -100, 600, 0, 0, 1200])));
    expect([...Array(5)].map((_, i) => output.readInt16LE(i * 2))).toEqual([0, 200, 400, 600, 600]);
  });
  it("rejects a corrupt header or a non-PCM format", () => {
    const input = wave(24000, 1, [0]);
    expect(() => readWindowsVoiceWave(input.subarray(0, -1))).toThrow(/unsupported/);
    input.writeUInt16LE(3, 20);
    expect(() => readWindowsVoiceWave(input)).toThrow(/unsupported/);
  });
});
