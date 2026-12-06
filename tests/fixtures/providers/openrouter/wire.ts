/** Synthetic, credential-free OpenRouter wire frames for the current desktop backend. */
const frame = (payload: object | "[DONE]") => `data: ${typeof payload === "string" ? payload : JSON.stringify(payload)}\n\n`;

export const heartbeat = ": OPENROUTER PROCESSING\n\n";
export const repeatedFinish = [
  heartbeat,
  frame({ model: "private/upstream-model", provider: { name: "private-provider" }, choices: [{ index: 0, delta: { content: "Ready" }, finish_reason: "stop" }] }),
  heartbeat,
  frame({ model: "private/upstream-model", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 } }),
  frame("[DONE]"),
] as const;

export const errorOnly = [
  heartbeat,
  frame({ error: { message: "private routing details", code: 502 }, provider: { name: "private-provider" } }),
] as const;

export const partialThenError = [
  frame({ choices: [{ index: 0, delta: { content: "Partial" } }] }),
  frame({ error: { message: "private routing details", code: 502 }, choices: [{ index: 0, delta: { content: "must not display" }, finish_reason: "stop" }] }),
  frame("[DONE]"),
] as const;

export const textThenLateChunk = [
  frame({ choices: [{ index: 0, delta: { content: "First" } }] }),
  frame({ choices: [{ index: 0, delta: { content: "Late" }, finish_reason: "stop" }] }),
  frame("[DONE]"),
] as const;
