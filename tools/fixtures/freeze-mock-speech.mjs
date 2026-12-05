import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const text = "Hello. This is an offline mock reply.";
const pcmFile = new URL("../../packages/audio/assets/mock.pcm", import.meta.url);
const cuesFile = new URL("../../packages/audio/assets/mock-speech.json", import.meta.url);
const args = ["-loglevel", "error", "-f", "lavfi", "-i", `flite=text=${text}:voice=slt`, "-ac", "1", "-ar", "24000", "-f", "s16le", "-"];
const pcm = process.argv.includes("--regenerate") ? execFileSync("ffmpeg", args) : readFileSync(pcmFile);
const windowSamples = 480;
const weights = [];
for (let offset = 0; offset < pcm.length / 2; offset += windowSamples) {
  const end = Math.min(offset + windowSamples, pcm.length / 2);
  let sum = 0;
  for (let i = offset; i < end; i++) sum += (pcm.readInt16LE(i * 2) / 32768) ** 2;
  const rms = Math.sqrt(sum / (end - offset));
  weights.push(Math.round(70 * Math.max(0, Math.min(1, (rms - .015) / .135))));
}
const data = JSON.stringify({
  text, source: "estimated", generator: "FFmpeg flite, SLT voice",
  sampleRate: 24000, sampleCount: pcm.length / 2, windowSamples, weights,
  sha256: createHash("sha256").update(pcm).digest("hex"),
}, null, 2) + "\n";
if (process.argv.includes("--write")) {
  writeFileSync(pcmFile, pcm);
  writeFileSync(cuesFile, data);
} else {
  if (!pcm.equals(readFileSync(pcmFile)) || data !== readFileSync(cuesFile, "utf8")) throw Error("Mock speech fixture drift");
  console.log(`Mock speech fixture matched: ${pcm.length / 2} samples`);
}
