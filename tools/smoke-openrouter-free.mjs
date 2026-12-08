import { randomUUID } from "node:crypto";
import { directBackend } from "../packages/inference/adapters/compatible/index.ts";
import { OPENROUTER_FREE_MODEL } from "../packages/contracts/dialogue.ts";

const key = process.env.OPENROUTER_API_KEY?.trim();
if (!key) {
  console.error("No OPENROUTER_API_KEY in this shell. No provider request was made.");
  process.exit(2);
}
// Never send real project context or conversation history in this check.
const backend = directBackend({ kind: "openrouter", model: OPENROUTER_FREE_MODEL, port: 1234, buffered: false }, key);
const events = await Array.fromAsync(backend.runTurn({
  scope: { characterId: randomUUID(), conversationId: randomUUID(), channelId: randomUUID(), turnId: randomUUID() },
  input: { messageId: randomUUID(), text: "Reply with the single word READY." },
  context: null,
}, AbortSignal.timeout(45_000)));
const final = events.at(-1);
if (final?.kind !== "response.finished" || !events.some(event => event.kind === "text.delta")) {
  console.error(final?.kind === "response.failed" ? final.error.message : "No complete OpenRouter Free reply.");
  process.exit(1);
}
console.log("OpenRouter Free returned a complete text reply; no fallback requested.");
