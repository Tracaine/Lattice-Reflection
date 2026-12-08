import type { Activity, DesiredVisual, ExpressionName } from "../../contracts/avatar-speech";

export interface ChannelActivity {
  characterId: string;
  turnId: string;
  at: number;
  kind: "connected" | "incoming" | "reply_processing" | "reply_sent" | "peer_typing";
}
const effects = {
  incoming: { kind: "phone", ttl: 5000, phase: 1 },
  reply_processing: { kind: "typing", ttl: 30000, phase: 2 },
  reply_sent: { kind: "phone", ttl: 2000, phase: 3 },
  peer_typing: { kind: "typing", ttl: 3000, phase: 0 },
} as const;
type Timed = { kind: Activity; expires: number };
type Remote = Timed & { turnId: string; at: number; phase: number };
type Gesture = { id: string; name: "nod" | "wave"; expires: number };
type Suggestion = { activity: Activity; emotion: ExpressionName; ttlMs: number };
const activities = new Set<string>(["none", "phone", "typing", "dance"]);
const emotions = new Set<string>(["neutral", "happy", "sad", "angry", "relaxed", "surprised"]);

export function readSuggestion(value: unknown, allowed: ReadonlySet<Activity>): Suggestion | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  if (Object.keys(obj).length !== 3 || !Object.hasOwn(obj,"activity") ||
      !Object.hasOwn(obj,"emotion") || !Object.hasOwn(obj,"ttlMs")) return null;
  const { activity, emotion, ttlMs } = obj;
  if (typeof activity !== "string" || !activities.has(activity) || !allowed.has(activity as Activity) ||
      typeof emotion !== "string" || !emotions.has(emotion) ||
      typeof ttlMs !== "number" || !Number.isInteger(ttlMs) || ttlMs <= 0 || ttlMs > 10000) return null;
  return { activity: activity as Activity, emotion: emotion as ExpressionName, ttlMs };
}

/** One director per foreground presentation epoch. Time is supplied by the host. */
export class Director {
  private revision = 0;
  private last = "";
  private at = -Infinity;
  private remote: Remote | undefined;
  private remoteWatermark: Pick<Remote, "turnId" | "at" | "phase"> | undefined;
  private presence: Timed | undefined;
  private presenceAt = -Infinity;
  private local = false;
  private base: DesiredVisual["base"] = "idle";
  private manual: Timed | undefined;
  private motion = true;
  private gaze: DesiredVisual["gaze"] = "auto";
  private gesture: Gesture | undefined;
  private gestureIds = new Set<string>();
  private suggestion: { value: Suggestion; expires: number } | undefined;
  private turn: { id: string; at: number; consumed: boolean } | undefined;

  constructor(readonly characterId: string, readonly epoch: number, private readonly now: () => number) {}

  private time() {
    const now = this.now();
    if (!Number.isFinite(now)) throw new Error("Director needs finite monotonic time");
    this.at = Math.max(this.at, now);
    return this.at;
  }

  channel(input: ChannelActivity): boolean {
    if (input.characterId !== this.characterId || input.kind === "connected") return false;
    const now = this.time();
    const rule = effects[input.kind];
    if (!Number.isFinite(input.at) || input.at > now || input.at + rule.ttl <= now) return false;
    if (input.kind === "peer_typing") {
      if (input.at <= this.presenceAt) return false;
      this.presenceAt = input.at;
      this.presence = { kind: rule.kind, expires: input.at + rule.ttl };
      return true;
    }
    const previous = this.remoteWatermark;
    if (input.kind === "reply_sent" && previous?.turnId !== input.turnId) return false;
    if (previous && (input.at < previous.at ||
        (input.at === previous.at && (input.turnId !== previous.turnId || rule.phase <= previous.phase)) ||
        (input.turnId === previous.turnId && (rule.phase < previous.phase || previous.phase === 3 ||
          (rule.phase === previous.phase && rule.phase !== 2))))) return false;
    this.remoteWatermark = { turnId: input.turnId, at: input.at, phase: rule.phase };
    this.remote = { ...this.remoteWatermark, kind: rule.kind, expires: input.at + rule.ttl };
    return true;
  }
  setLocalInput(active: boolean) { this.local = active; }
  setThinking(active: boolean) { this.base = active ? "thinking" : "idle"; }
  setPreferences(reducedMotion: boolean, gaze: DesiredVisual["gaze"]) {
    this.motion = !reducedMotion;
    this.gaze = gaze;
  }
  setManual(kind: Activity, ttlMs: number) {
    this.manual = kind !== "none" && ttlMs > 0 ? { kind, expires: this.time() + Math.min(ttlMs, 60000) } : undefined;
  }
  requestGesture(id: string, name: Gesture["name"], ttlMs: number) {
    if (!id || this.gestureIds.has(id) || this.gestureIds.size >= 1024 || !(ttlMs > 0)) return false;
    this.gestureIds.add(id);
    this.gesture = { id, name, expires: this.time() + Math.min(ttlMs, 10000) };
    return true;
  }
  beginTurn(turnId: string) {
    if (this.turn?.id === turnId) return;
    this.turn = { id: turnId, at: this.time(), consumed: false };
    this.suggestion = undefined;
  }
  endTurn(turnId: string) {
    if (this.turn?.id !== turnId) return;
    this.turn = undefined;
    this.suggestion = undefined;
  }
  suggest(epoch: number, turnId: string, value: unknown, allowed: ReadonlySet<Activity>) {
    const now = this.time();
    const turn = this.turn;
    if (epoch !== this.epoch || !turn || turn.id !== turnId || turn.consumed || now - turn.at >= 2000) return false;
    turn.consumed = true;
    const validated = readSuggestion(value, allowed);
    if (!validated) return false;
    this.suggestion = { value: validated, expires: now + validated.ttlMs };
    return true;
  }

  /** A full snapshot carries the remaining TTL, never the original lifetime. */
  snapshot(): DesiredVisual {
    const now = this.time();
    const manual = this.manual && this.manual.expires > now ? this.manual : undefined;
    const remote = [this.remote, this.presence].find(e => e && e.expires > now);
    const model = this.suggestion && this.suggestion.expires > now ? this.suggestion : undefined;
    const gesture = this.gesture && this.gesture.expires > now ? this.gesture : undefined;
    const channel = this.local ? undefined : remote;
    const activity = manual?.kind ?? channel?.kind ?? (!this.local ? model?.value.activity : undefined) ?? "none";
    const activitySource = manual ? "manual" : this.local ? "local_input" : channel ? "channel" : model ? "model" : "local_input";
    const expires = manual?.expires ?? channel?.expires ?? (!this.local ? model?.expires : undefined) ?? now;
    const signature = JSON.stringify([
      this.local, this.base, this.motion, this.gaze, activity, activitySource, activity === "none" ? 0 : expires,
      model, gesture,
    ]);
    if (signature !== this.last) { this.last = signature; this.revision++; }
    return {
      revision: this.revision,
      base: this.local ? "listening" : this.base,
      activity: { kind: activity, source: activitySource, ttlMs: activity === "none" ? 0 : Math.ceil(expires - now) },
      emotion: { name: model?.value.emotion ?? "neutral", weight: model ? 1 : 0, ttlMs: model ? Math.ceil(model.expires - now) : 0 },
      gaze: this.gaze,
      gesture: gesture ? { id: gesture.id, name: gesture.name, ttlMs: Math.ceil(gesture.expires - now) } : null,
      reducedMotion: !this.motion,
    };
  }
}
