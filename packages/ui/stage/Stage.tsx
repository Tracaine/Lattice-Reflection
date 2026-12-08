import { WebGLRenderer } from "three";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { DesiredVisual, MouthShape, VisualReport } from "../../contracts/avatar-speech";
import { demoManifest, mouthShapes } from "../../avatar/demo";
import { loadImported } from "../../avatar/imported";
import { createImportedMotion } from "../../avatar/imported-motion";
import type { Face } from "../../audio/dialogue";
import { PreparedSlot } from "../../avatar-import/prepared-slot";
import { DemoAvatar, makeRenderer } from "../../avatar/runtime";

export type StageHandle = { replace:(bytes:ArrayBuffer|null, save:()=>Promise<void>)=>Promise<boolean> };
export function Stage({avatar,face,desired,epoch,onReport,ref,transparent=false}:{
  avatar:ArrayBuffer|null; face:()=>Face; desired:DesiredVisual|null; epoch:number;
  onReport:(epoch:number,report:VisualReport)=>void; ref?:Ref<StageHandle>; transparent?:boolean;
}) {
  const inputs = useRef({avatar,face,desired,epoch,onReport});
  inputs.current={avatar,face,desired,epoch,onReport};
  const command = useRef<StageHandle["replace"]|null>(null);
  const safeReplace = (bytes:ArrayBuffer|null,save:()=>Promise<void>) => {
    if (!command.current) return Promise.reject(new Error("The avatar stage isn’t ready yet."));
    return command.current(bytes, save);
  };
  useImperativeHandle(ref, () => ({replace:safeReplace}), []);
  useEffect(() => {
    // Also handles an avatar loaded from disk after the character stage mounts.
    void command.current?.(avatar, async()=>{}).catch(()=>setStatus("Saved VRM could not render. Showing the current avatar."));
  }, [avatar]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef({ shape: "sil" as MouthShape, blink: false });
  const samples = useRef<number[] | null>(null);
  const [generation, reload] = useState(0);
  const [status, setStatus] = useState("Preparing Pip");
  const [benchmark, setBenchmark] = useState("");
  const [ready, setReady] = useState(false);
  const [mouthTargets,setMouthTargets]=useState<readonly MouthShape[]>(mouthShapes);
  const [blinkAvailable,setBlinkAvailable]=useState(true);

  useEffect(() => {
    const surface = canvas.current!;
    const runtime = new DemoAvatar();
    const controller = new AbortController();
    let renderer: ReturnType<typeof makeRenderer> | undefined;
    let request = 0;
    type Imported = Awaited<ReturnType<typeof loadImported>>;
    let imported:Imported|null = null;
    let importedMotion:ReturnType<typeof createImportedMotion>|null = null;
    const slot = new PreparedSlot<Imported>(rig=>rig.dispose());
    let activeBytes:ArrayBuffer|null = null;
    let lastFrame = 0;
    let lost = false;
    let lastReport = "";
    const resize = () => {
      const width = Math.max(1, surface.clientWidth);
      const height = Math.max(1, surface.clientHeight);
      renderer?.setSize(width, height, false);
      runtime.camera.aspect = width / height;
      if (imported) {
        // Include feet and raised hands; the demo's waist-up camera hides the dance.
        const distance = Math.max(1.25, .90 / runtime.camera.aspect) / Math.tan(runtime.camera.fov * Math.PI / 360);
        runtime.camera.position.set(0, 1.08, distance);
        runtime.camera.lookAt(0, 1.08, 0);
      }
      runtime.camera.updateProjectionMatrix();
    };
    const onLost = (event: Event) => {
      event.preventDefault();
      lost = true;
      runtime.contextLost();
      slot.invalidate();
      command.current=null;
      delete surface.dataset.speaking;
      delete surface.dataset.activity;
      const current = inputs.current;
      current.onReport(current.epoch, { ...runtime.report(), appliedRevision: current.desired?.revision ?? 0,
        outcomes: [{ feature: "activity", result: "failed", detail: "Graphics context lost" }] });
      cancelAnimationFrame(request);
      samples.current = null;
      setReady(false);
      setStatus("Graphics context lost. Chat is still available.");
    };
    const onRestored = () => reload(value => value + 1);
    surface.addEventListener("webglcontextlost", onLost);
    surface.addEventListener("webglcontextrestored", onRestored);
    const observer = new ResizeObserver(resize);

    async function start() {
      try {
        // Only the desktop surface drops the backdrop; leave the rig and motion unchanged.
        renderer = transparent ? new WebGLRenderer({canvas:surface,antialias:true,alpha:true}) : makeRenderer(surface);
        if (transparent) runtime.scene.background = null;
        renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
        observer.observe(surface);
        resize();
        const capabilities = await runtime.prepare(demoManifest, controller.signal);
        if (controller.signal.aborted || lost) return;
        let rigEpoch = inputs.current.epoch;
        await runtime.activate(rigEpoch);
        if (controller.signal.aborted || lost) return;
        const demoCameraPosition = runtime.camera.position.clone();
        const demoCameraRotation = runtime.camera.quaternion.clone();
        const demo = runtime.scene.children.find(object=>object.type === "Group");
        const defaultName = `${demoManifest.name} · built-in demonstration avatar`;
        const replace:StageHandle["replace"] = async (bytes, save) => {
          if (lost || controller.signal.aborted) return false;
          if (bytes === activeBytes) { slot.invalidate(); await save(); return true; }
          return slot.replace(
            async()=>bytes ? await loadImported(bytes) : null,
            save,
            candidate => {
              if (demo) demo.visible = !candidate;
              if (candidate) runtime.scene.add(candidate.vrm.scene);
              imported = candidate;
              importedMotion = candidate ? createImportedMotion(candidate.vrm) : null;
              if (!candidate) {
                runtime.camera.position.copy(demoCameraPosition);
                runtime.camera.quaternion.copy(demoCameraRotation);
              }
              resize();
              activeBytes = bytes;
              lastReport = "";
              preview.current = {shape:"sil", blink:false};
              setMouthTargets(candidate?.available ?? mouthShapes);
              setBlinkAvailable(candidate?.blinkAvailable ?? true);
              const count = candidate ? candidate.available.length - 1 : 0;
              setStatus(candidate ? candidate.info.name +
                (candidate.info.authors.length ? " · "+candidate.info.authors.join(", ") : "") +
                ` · ${count} mouth target${count===1?"":"s"}` + (count === 0 ? " · Voice plays without lip sync" : "") : defaultName);
            },
          );
        };
        command.current = replace;
        setReady(true);
        setStatus(defaultName);
        setMouthTargets(mouthShapes);
        setBlinkAvailable(true);
        void replace(inputs.current.avatar, async()=>{}).catch(()=>{
          if (!controller.signal.aborted && !lost) setStatus("Saved VRM could not render. Showing Pip instead.");
        });
        const frame = (time: number) => {
          const current = inputs.current;
          if (current.epoch !== rigEpoch) {
            rigEpoch = current.epoch;
            runtime.reset(rigEpoch);
            lastReport = "";
          }
          if(current.desired)runtime.setDesired(rigEpoch, current.desired);
          const f=current.face();
          const face = f.speaking ? {...f,blink:false} : preview.current.shape!=="sil"||preview.current.blink ? {...preview.current,weight:1} : undefined;
          runtime.tick(time,face);
          const report = runtime.report();
          if(imported){
            const dt=lastFrame?Math.min(.05,Math.max(0,(time-lastFrame)/1000)):1/60;
            importedMotion?.(time,dt,current.desired,report.actualActivity==="dance",f.speaking?f.weight:0);
            const blink=Math.max(0,1-Math.abs(time%4300-3400)/85);
            imported.apply(face?.shape??"sil",face?.weight??0,preview.current.blink?1:blink,dt);
          }
          renderer!.render(runtime.scene, runtime.camera);
          if (imported && current.desired) {
            // The imported rig supports procedural dance; other demo activities remain unsupported.
            if(report.actualActivity!=="dance") report.actualActivity = "none";
            report.emotion = "neutral";
            report.outcomes = report.outcomes.map(outcome => outcome.result === "applied" &&
              (outcome.feature === "gesture" || outcome.feature === "activity" && !["none","dance"].includes(outcome.detail) ||
                outcome.feature === "emotion" && outcome.detail !== "neutral" ||
                outcome.feature === "gaze" && !["auto", "camera"].includes(outcome.detail))
              ? {...outcome, result:"unsupported"} : outcome);
          }
          surface.dataset.presence=f.speaking?"speaking":report.actualBase;
          surface.dataset.speaking=f.speaking?"true":"false";
          surface.dataset.activity=report.actualActivity;
          const signature = JSON.stringify(report);
          if (signature !== lastReport) {
            lastReport = signature;
            current.onReport(rigEpoch, report);
          }
          const timings = samples.current;
          if (timings && lastFrame) {
            timings.push(time - lastFrame);
            if (timings.length === 300) {
              const sorted = [...timings].sort((a, b) => a - b);
              const mean = timings.reduce((a, b) => a + b, 0) / timings.length;
              const gl = renderer!.getContext();
              const ext = gl.getExtension("WEBGL_debug_renderer_info");
              const gpu = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
              setBenchmark(`${gpu} | ${renderer!.domElement.width}×${renderer!.domElement.height} | ${renderer!.info.render.triangles} triangles | 300 frames | mean ${mean.toFixed(1)} ms | p95 ${sorted[284]!.toFixed(1)} ms | max ${sorted[299]!.toFixed(1)} ms`);
              samples.current = null;
            }
          }
          lastFrame = time;
          request = requestAnimationFrame(frame);
        };
        request = requestAnimationFrame(frame);
      } catch {
        if (!controller.signal.aborted) {
          setReady(false);
          setStatus("3D stage unavailable. Chat is still available.");
        }
      }
    }
    setReady(false);
    setStatus("Preparing Pip");
    void start();
    return () => {
      controller.abort();
      samples.current = null;
      cancelAnimationFrame(request);
      observer.disconnect();
      surface.removeEventListener("webglcontextlost", onLost);
      surface.removeEventListener("webglcontextrestored", onRestored);
      command.current=null;
      slot.dispose();
      runtime.dispose();
      renderer?.dispose();
    };
  }, [generation,transparent]);

  return <section className="stage" aria-label="Avatar stage">
    <canvas ref={canvas} aria-label="Pip demonstration avatar" />
    <p>{status}</p>
    <details><summary>3D diagnostics</summary><label>Mouth <select disabled={!ready} defaultValue="sil"
      onChange={event => { preview.current.shape = event.target.value as MouthShape; }}>
      {mouthTargets.map(shape => <option key={shape}>{shape}</option>)}
    </select></label>
    <label><input type="checkbox" disabled={!ready||!blinkAvailable}
      onChange={event => { preview.current.blink = event.target.checked; }} /> Close eyes</label>
    <button onClick={() => { setBenchmark(""); reload(value => value + 1); }}>Reload rig</button>
    <button disabled={!ready} onClick={() => { samples.current = []; setBenchmark("Measuring 300 frames…"); }}>Measure frames</button>
    <output>{benchmark}</output></details>
  </section>;
}
