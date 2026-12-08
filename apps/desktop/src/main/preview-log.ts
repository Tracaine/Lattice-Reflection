import { appendFileSync, existsSync, renameSync, rmSync, statSync } from "node:fs";

type Stage = "character.changed" | "provider.configured" | "conversation.changed" | "broker.started" | "sanctuary.memory" | "dialogue.failed" | "speech.failed" | "desktop.request_failed" | "host.avatar_started" | "host.chat_opened" | "host.chat_closed" | "host.position_failed" | "audio.output";

/** Bounded local diagnostics. Never accept messages, content, endpoint URLs or secrets. */
export function previewLog(path: string, stage: Stage, code?: string, diagnosticId?: string): void {
  try {
    if (existsSync(path) && statSync(path).size >= 65536) {
      const previous = path + ".previous";
      rmSync(previous, { force: true });
      renameSync(path, previous);
    }
    appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), stage,
      code: typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? code : undefined,
      diagnosticId: typeof diagnosticId === "string" && /^[0-9a-f-]{36}$/.test(diagnosticId) ? diagnosticId : undefined,
    }) + "\n", { mode: 0o600 });
  } catch { /* Diagnostic failures must never interrupt a conversation. */ }
}
