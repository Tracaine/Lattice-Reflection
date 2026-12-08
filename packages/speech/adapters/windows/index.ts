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
  try { $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) } catch { exit 13 }
  try { $speech.SetOutputToWaveStream($stream) } catch { exit 14 }
  try { $speech.Speak($text) } catch { exit 15 }
  try {
    $speech.SetOutputToNull()
    $bytes = $stream.ToArray()
    $stdout = [Console]::OpenStandardOutput()
    $stdout.Write($bytes, 0, $bytes.Length)
    $stdout.Flush()
  } catch { exit 16 }
} finally {
  $speech.Dispose()
  $stream.Dispose()
}
`;

/** Normalize the installed voice's bounded 16-bit PCM WAV to 24 kHz mono. */
export function readWindowsVoiceWave(wave: Buffer): ArrayBuffer {
  const invalid = () => new Error("Windows returned an unsupported voice audio format.");
  if (wave.length < 44 || wave.toString("ascii", 0, 4) !== "RIFF" || wave.toString("ascii", 8, 12) !== "WAVE" ||
      wave.readUInt32LE(4) + 8 !== wave.length) throw invalid();
  let channels = 0, rate = 0;
  for (let at = 12; at + 8 <= wave.length;) {
    const tag = wave.toString("ascii", at, at + 4);
    const size = wave.readUInt32LE(at + 4);
    const start = at + 8, end = start + size;
    if (end + size % 2 > wave.length) throw invalid();
    if (tag === "fmt ") {
      if (channels || size < 16 || wave.readUInt16LE(start) !== 1 || wave.readUInt16LE(start + 14) !== 16) throw invalid();
      channels = wave.readUInt16LE(start + 2);
      rate = wave.readUInt32LE(start + 4);
      if ((channels !== 1 && channels !== 2) || rate < 8000 || rate > 48000 ||
          wave.readUInt16LE(start + 12) !== channels * 2 || wave.readUInt32LE(start + 8) !== rate * channels * 2) throw invalid();
    } else if (tag === "data") {
      const stride = channels * 2;
      if (!stride || !size || size % stride !== 0) throw invalid();
      const frames = size / stride;
      if (frames > rate * 120) throw invalid();
      if (rate === 24000 && channels === 1) return Uint8Array.from(wave.subarray(start, end)).buffer;
      const output = new ArrayBuffer(Math.max(1, Math.round(frames * 24000 / rate)) * 2);
      const samples = new DataView(output);
      const mono = (frame: number) => {
        const offset = start + frame * stride;
        const left = wave.readInt16LE(offset);
        return channels === 1 ? left : (left + wave.readInt16LE(offset + 2)) / 2;
      };
      for (let i = 0; i < output.byteLength / 2; i++) {
        const source = Math.min(frames - 1, i * rate / 24000);
        const first = Math.floor(source);
        const a = mono(first), b = mono(Math.min(frames - 1, first + 1));
        samples.setInt16(i * 2, Math.round(a + (b - a) * (source - first)), true);
      }
      return output;
    }
    at = end + size % 2;
  }
  throw invalid();
}

class WindowsVoiceError extends Error {
  constructor(message:string,readonly stage:string,readonly canRetry:boolean){super(message);}
}

export async function speakWindows(text: string, signal: AbortSignal): Promise<ArrayBuffer> {
  try{return await renderVoice(text,signal);}
  catch(error){
    signal.throwIfAborted();
    if(!(error instanceof WindowsVoiceError)||!error.canRetry)throw error;
    // Windows' local speech process can fail to start or emit a WAV once.
    // Nothing has reached the playback queue yet. Never retry a stopped job.
    return renderVoice(text,signal);
  }
}

async function renderVoice(text: string, signal: AbortSignal): Promise<ArrayBuffer> {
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
        ? reject(new WindowsVoiceError(
          error.code === 11 ? "The Windows desktop speech engine is unavailable." :
          error.code === 12 ? "No compatible Windows desktop voice is available." :
          error.code === 13 ? "Windows voice could not read the reply." :
          error.code === 14 ? "Windows voice could not open its audio stream." :
          error.code === 15 ? "The Windows speech engine could not synthesize audio." :
          error.code === 16 ? "Windows voice could not return the audio." :
          "Windows voice did not start or finish.",
          ({11:"windows_assembly",12:"windows_no_voice",13:"windows_input",14:"windows_stream",15:"windows_synthesis",16:"windows_output"} as Record<number,string>)[Number(error.code)]??"windows_process",
          !(typeof error.code==="number"&&[11,12,13].includes(error.code))
        ))
        : resolve(stdout));
    child.stdin?.on("error", () => { /* execFile reports failed or cancelled processes. */ });
    child.stdin?.end(Buffer.from(excerpt, "utf8").toString("base64"), "ascii");
  });
  signal.throwIfAborted();
  try{return readWindowsVoiceWave(wave);}
  catch{throw new WindowsVoiceError("Windows returned an unsupported voice audio format.","windows_wav",true);}
}
