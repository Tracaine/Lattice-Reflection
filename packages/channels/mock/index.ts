import type { ChannelActivity } from "../../core/director";

/** Scriptable local channel. No account, network, or implicit replies. */
export function mockChannel(
  characterId: string, now: () => number, publish: (event: ChannelActivity) => void,
) {
  return (kind: ChannelActivity["kind"], turnId = "presence") => publish({ kind, characterId, turnId, at: now() });
}
