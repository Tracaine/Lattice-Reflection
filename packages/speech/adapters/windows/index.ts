import { execFile } from "node:child_process";
import { isAbsolute, join } from "node:path";

const script = `
$ErrorActionPreference = 'Stop'
try { Add-Type -AssemblyName System.Speech } catch { exit 11 }
try {
  $speech = [System.Speech.Synthesis.SpeechSynthesizer]::new()
  if (@($speech.GetInstalledVoices() | Where-Object Enabled).Count -eq 0) { exit 12 }
} catch { exit 12 }
$stream = [System.IO.MemoryStream]::new()
try {
  $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))
  $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(
    24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $speech.SetOutputToWaveStream($stream, $format)
  $speech.Speak($text)
  $speech.SetOutputToNull()
  $bytes = $stream.ToArray()
  $stdout = [Console]::OpenStandardOutput()
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
} catch { exit 13 } finally {
  $speech.Dispose()
  $stream.Dispose()
}
`;

/** Accept only the voice engine's 24 kHz 16-bit mono PCM, not the WAV container. */
export function readWindowsVoiceWave(wave: Buffer): ArrayBuffer {
  const invalid = () => new Error("Windows returned an unsupported voice audio format.");
  if (wave.length < 44 || wave.toString("ascii", 0, 4) !== "RIFF" || wave.toString("ascii", 8, 12) !== "WAVE" ||
      wave.readUInt32LE(4) + 8 !== wave.length) throw invalid();
  let format = false;
  for (let at = 12; at + 8 <= wave.length;) {
    const tag = wave.toString("ascii", at, at + 4);
    const size = wave.readUInt32LE(at + 4);
    const start = at + 8, end = start + size;
    if (end > wave.length) throw invalid();
    if (tag === "fmt ") {
      format = size >= 16 && wave.readUInt16LE(start) === 1 && wave.readUInt16LE(start + 2) === 1 &&
        wave.readUInt32LE(start + 4) === 24000 && wave.readUInt16LE(start + 12) === 2 && wave.readUInt16LE(start + 14) === 16;
    } else if (tag === "data") {
      if (!format || !size || size % 2 !== 0) throw invalid();
      return Uint8Array.from(wave.subarray(start, end)).buffer;
    }
    at = end + size % 2;
  }
  throw invalid();
}

export async function speakWindows(text: string, signal: AbortSignal): Promise<ArrayBuffer> {
  signal.throwIfAborted();
  const root = process.env.SystemRoot;
  if (process.platform !== "win32" || !root || !isAbsolute(root)) throw new Error("Windows voice is only available on Windows.");
  // Keep the command fixed. Reply text is plain Speak() input over stdin, never shell/SSML or a temp file.
  const excerpt = Array.from(text.trim()).slice(0, 1600).join("");
  if (!excerpt) throw new Error("There is no text to speak.");
  const wave = await new Promise<Buffer>((resolve, reject) => {
    const child = execFile(join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
      { encoding: "buffer", windowsHide: true, timeout: 15_000, maxBuffer: 4_000_000, signal },
      (error, stdout) => error
        ? reject(new Error(
          error.code === 11 ? "The Windows desktop speech engine is unavailable." :
          error.code === 12 ? "No compatible Windows desktop voice is available." :
          error.code === 13 ? "The Windows speech engine could not synthesize audio." :
          "Windows voice did not start or finish."
        ))
        : resolve(stdout));
    child.stdin?.on("error", () => { /* execFile reports failed or cancelled processes. */ });
    child.stdin?.end(Buffer.from(excerpt, "utf8").toString("base64"), "ascii");
  });
  signal.throwIfAborted();
  return readWindowsVoiceWave(wave);
}
