export interface SpeechSegment { text: string; startUtf16: number; endUtf16: number }
const hidden = /(^[ \t]{0,3}(?:```|~~~)[^\n]*(?:\n|$)[\s\S]*?(?:^[ \t]{0,3}(?:```|~~~)[ \t]*(?:\n|$)|(?![\s\S])))|!\[[^\]\n]*\]\([^\n)]*\)|`[^`\n]*`|https?:\/\/[^\s<>)]+|(?<=\])\([^\n)]*\)/gm;

function projection(text: string) {
  const removed = new Uint8Array(text.length);
  for (const match of text.matchAll(hidden)) removed.fill(1, match.index, match.index + match[0].length);
  let plain = "";
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (removed[i] || /[*_~`#[\]<>]/.test(ch)) {
      if (removed[i] && plain && !/\s/.test(plain.at(-1)!)) { plain += " "; map.push(i); }
      continue;
    }
    plain += ch;
    map.push(i);
  }
  return { plain, map };
}

/** Bounded projection of committed text. Original text and offsets are never rewritten. */
export function segmentSpeech(source: string, flush: "end" | "boundary" | "elapsed" = "end"): SpeechSegment[] {
  if (source.length > 16000 || !source.isWellFormed()) throw Error("Reply exceeds the speech input limit.");
  const { plain, map } = projection(source);
  if (plain.trim().length > 4096) throw Error("Reply exceeds the speakable-text limit.");
  const output: SpeechSegment[] = [];
  let at = 0;
  while (at < plain.length) {
    while (at < plain.length && /\s/.test(plain[at]!)) at++;
    if (at >= plain.length) break;
    const range = plain.slice(at, at + 240);
    const sentence = /[.!?](?:\s|$)|\n/g;
    let end = 0;
    for (const m of range.matchAll(sentence)) {
      if (m.index + 1 >= 30 && (m.index + 1 < range.length || at + range.length === plain.length)) {
        end = m.index + 1; break;
      }
    }
    if (!end && ((range.length === 240 && at + 240 < plain.length) || flush === "elapsed" && range.length >= 30)) {
      const cut = range.search(/\s\S*$/u);
      if (cut > 0 && (flush !== "elapsed" || cut >= 30)) end = cut;
      else if (range.length === 240 && at + 240 < plain.length) end = /[\uD800-\uDBFF]/.test(range.at(-1)!) ? 239 : 240;
    }
    if (!end && flush === "end") end = range.length;
    if (!end) break;
    const speech = range.slice(0, end).trimEnd();
    if (speech) output.push({ text: speech, startUtf16: map[at]!, endUtf16: map[at + speech.length - 1]! + 1 });
    if (output.length > 20) throw Error("Reply exceeds the speech segment limit.");
    at += end;
  }
  return output;
}
