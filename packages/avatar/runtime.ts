import { AmbientLight, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer } from "three";
import type { AvatarCapabilities, AvatarManifest, AvatarRuntime, DesiredVisual, MouthShape, SpeechTiming, VisualReport } from "../contracts/avatar-speech";
import { createDemoRig, demoManifest, mouthShapes } from "./demo";

import { mixVisual } from "./mixer";

const procedural = { activities: ["none", "phone", "typing", "dance"], gestures: ["nod", "wave"] } as const;

type Rig = ReturnType<typeof createDemoRig>;
export class DemoAvatar implements AvatarRuntime {
  private prepared: { rig: Rig; manifest: AvatarManifest } | null = null;
  private active: Rig | null = null;
  private epoch = 0;
  private desired: DesiredVisual | null = null;
  private receivedAt = 0;
  private caps: AvatarCapabilities | null = null;
  private gestureClock: { id: string; at: number; until: number } | null = null;
  private lost = false;
  private disposed = false;
  private latest: VisualReport = this.neutral();
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(34, 1, .1, 20);

  constructor() {
    this.scene.background = null;
    this.scene.add(new AmbientLight(0xf1deff, 1.5));
    const key = new DirectionalLight(0xffebd7, 2.4);
    key.position.set(2, 3, 4);
    this.scene.add(key);
  }

  async prepare(manifest: AvatarManifest, signal: AbortSignal): Promise<AvatarCapabilities> {
    signal.throwIfAborted();
    if (this.disposed || manifest.format !== "builtin_demo" || manifest.id !== demoManifest.id ||
      manifest.sha256 !== demoManifest.sha256) throw new Error("Unsupported demonstration rig");
    const rig = createDemoRig();
    this.prepared?.rig.dispose();
    this.prepared = { rig, manifest };
    return this.capabilities(manifest.id);
  }

  private capabilities(avatarId: string): AvatarCapabilities {
    return { avatarId, humanoid: true, expressions: Object.keys(demoManifest.expressionMap),
      mouthShapes: [...mouthShapes], gaze: true, activities: [...procedural.activities], gestures: [...procedural.gestures], customClipIds: [] };
  }

  async activate(epoch: number): Promise<void> {
    const candidate = this.prepared;
    if (!candidate || this.disposed || epoch <= this.epoch) throw new Error("Avatar activation requires a fresh epoch and a prepared rig");
    this.prepared = null;
    this.active?.dispose();
    this.active = candidate.rig;
    this.caps = this.capabilities(candidate.manifest.id);
    this.scene.add(candidate.rig.root);
    const { framing, targetHeightRatio, distanceScale } = candidate.manifest.camera;
    const fullBody = framing === "full_body";
    const target = 1.84 * targetHeightRatio;
    this.camera.position.set(0, fullBody ? .93 : target, (fullBody ? 3.7 : 2.15) * distanceScale);
    this.camera.lookAt(0, fullBody ? .93 : target, 0);
    this.lost = false;
    this.reset(epoch);
  }

  setDesired(epoch: number, desired: DesiredVisual): void {
    if (!this.active || this.lost || epoch !== this.epoch || desired.revision <= (this.desired?.revision ?? -1)) return;
    this.desired = structuredClone(desired);
    this.receivedAt = performance.now();
    const gesture = desired.gesture;
    if (gesture && this.gestureClock?.id !== gesture.id) {
      this.gestureClock = { id: gesture.id, at: this.receivedAt, until: this.receivedAt + gesture.ttlMs };
    }
  }

  // WRK-006 binds speech timing to actual playback. Timing alone cannot advance the rig.
  applySpeechTiming(_epoch: number, _timing: SpeechTiming): void {}

  report(): VisualReport { return structuredClone(this.latest); }

  reset(epoch: number): void {
    if (epoch <= this.epoch) return;
    this.epoch = epoch;
    this.desired = null;
    this.gestureClock = null;
    if (this.active) this.active.phone.visible = false;
    this.latest = this.neutral();
    this.active?.humanoid.resetNormalizedPose();
    this.active?.humanoid.update();
    this.active?.expression("sil", 0, 0);
  }

  contextLost(): void {
    this.lost = true;
    this.latest = this.neutral();
  }

  tick(now: number, preview?: { shape: MouthShape; blink: boolean; weight?:number; speaking?:boolean }): void {
    const rig = this.active;
    if (!rig || this.lost) return;
    const desired = this.desired;
    const elapsed = now - this.receivedAt;
    const reduced = desired?.reducedMotion ?? false;
    const base = desired?.base ?? "idle";
    const speaking = preview?.speaking ?? false;
    const report = desired && this.caps ? mixVisual(desired, this.caps, elapsed, speaking) : this.neutral();
    const gesture = this.gestureClock;
    if (desired?.gesture && gesture && now >= gesture.until) {
      report.outcomes = report.outcomes.map(o => o.feature === "gesture" ? { ...o, result: "expired" } : o);
    }
    const emotion = report.emotion;
    rig.humanoid.resetNormalizedPose();
    const head = rig.humanoid.getNormalizedBoneNode("head")!;
    const spine = rig.humanoid.getNormalizedBoneNode("spine")!;
    spine.rotation.x = reduced ? 0 : .018 * Math.sin(now / 680);
    head.rotation.x = reduced ? 0 : base === "listening" ? -.10 : base === "thinking" ? .10 : .025 * Math.sin(now / 840);
    head.rotation.y = desired?.gaze === "away" ? .22 : 0;
    const activity = report.actualActivity;
    const phase = Math.min(1, Math.max(0, elapsed / 150));
    const blend = phase * phase * (3 - 2 * phase);
    const right = rig.humanoid.getNormalizedBoneNode("rightUpperArm")!;
    const rightElbow = rig.humanoid.getNormalizedBoneNode("rightLowerArm")!;
    const left = rig.humanoid.getNormalizedBoneNode("leftUpperArm")!;
    const leftElbow = rig.humanoid.getNormalizedBoneNode("leftLowerArm")!;
    rig.phone.visible = activity === "phone" || activity === "typing";
    if (activity === "phone") {
      right.rotation.z = -.85 * blend;
      rightElbow.rotation.z = -1.35 * blend;
      if (desired?.gaze === "auto" || desired?.gaze === "phone") head.rotation.z = -.13 * blend;
    } else if (activity === "typing") {
      right.rotation.x = -1.15 * blend;
      left.rotation.x = -1.10 * blend;
      rightElbow.rotation.x = -.28 * blend;
      leftElbow.rotation.x = (-.28 + .10 * Math.sin(now / 90)) * blend;
      if (desired?.gaze === "auto" || desired?.gaze === "phone") head.rotation.x = .25 * blend;
    } else if (activity === "dance") {
      const beat = Math.sin(now / 200) * blend;
      spine.rotation.z = .18 * beat;
      right.rotation.z = -(.8 * blend + .25 * beat);
      left.rotation.z = .8 * blend - .25 * beat;
      rig.humanoid.getNormalizedBoneNode("leftUpperLeg")!.rotation.x = .19 * beat;
      rig.humanoid.getNormalizedBoneNode("rightUpperLeg")!.rotation.x = -.19 * beat;
    } else if (speaking && !reduced && base !== "listening") {
      left.rotation.x = .065 * Math.sin(now / 340);
    }
    if (gesture && report.outcomes.some(o => o.feature === "gesture" && o.result === "applied")) {
      const progress = Math.min(1, Math.max(0, (now - gesture.at) / (gesture.until - gesture.at)));
      const envelope = Math.sin(progress * Math.PI);
      if (desired?.gesture?.name === "nod") head.rotation.x += .28 * envelope;
      else { right.rotation.z -= 1.2 * envelope; rightElbow.rotation.z -= (.5 + .3 * Math.sin(progress * Math.PI * 6)) * envelope; }
    }
    rig.humanoid.update();
    const cycle = Math.floor(now / 4200);
    const blinkCenter = 3000 + (cycle * 137 % 800);
    const blink = reduced ? 0 : Math.max(0, 1 - Math.abs(now % 4200 - blinkCenter) / 80);
    rig.expression(preview?.shape ?? (emotion === "happy" ? "ee" : emotion === "surprised" ? "oh" : "sil"),
      preview ? preview.weight ?? 1 : desired?.emotion.weight ?? 0, preview?.blink ? 1 : blink);
    this.latest = { ...report, actualBase: base, speaking };
  }

  private neutral(): VisualReport {
    return { appliedRevision: 0, actualBase: "idle", actualActivity: "none", speaking: false, emotion: "neutral", outcomes: [] };
  }

  dispose(): void {
    this.active?.dispose();
    this.prepared?.rig.dispose();
    this.active = null;
    this.prepared = null;
    this.disposed = true;
    this.latest = this.neutral();
  }
}

export function makeRenderer(canvas: HTMLCanvasElement) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  return renderer;
}
