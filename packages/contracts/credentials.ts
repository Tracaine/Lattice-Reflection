export const providerSlots = ["openai", "openrouter", "lmstudio", "compatible", "sanctuary", "speech", "transcription"] as const;
export type ProviderSlot = typeof providerSlots[number];
export function isProviderSlot(value: unknown): value is ProviderSlot {
  return typeof value === "string" && providerSlots.some(slot => slot === value);
}
export type CredentialStatus = { available: boolean; saved: ProviderSlot[] };
export type CredentialReply = { status?: CredentialStatus; message?: string; error?: string };
