import { useEffect, useRef, useState } from "react";
import type { DesiredVisual, MouthShape, VisualReport } from "../../contracts/avatar-speech";
import { demoManifest, mouthShapes } from "../../avatar/demo";
import { loadImported } from "../../avatar/imported";
import type { Face } from "../../audio/dialogue";
import { DemoAvatar, makeRenderer } from "../../avatar/runtime";

export function Stage({avatar,face,desired,epoch,onReport}:{
  avatar:ArrayBuffer|null; face:()=>Face; desired:DesiredVisual|null; epoch:number;
  onReport:(epoch:number,report:VisualReport)=>void;
}) {
  const inputs = useRef({face,desired,epoch,onReport});
  inputs.current={face,desired,epoch,onReport};
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef({ shape: "sil" as MouthShape, blink: false });
  const samples = useRef<number[] | null>(null);
  const [generation, reload] = useState(0);
  const [status, setStatus] = useState("Preparing Pip");
  const [benchmark, setBenchmark] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const surface = canvas.current!;
    const runtime = new DemoAvatar();
    const controller = new AbortController();
    let renderer: ReturnType<typeof makeRenderer> | undefined;
    let request = 0;
    let imported:Awaited<ReturnType<typeof loadImported>> | undefined;
    let lastFrame = 0;
    let lost = false;
    let lastReport = "";
    const resize = () => {
      const width = Math.max(1, surface.clientWidth);
      const height = Math.max(1, surface.clientHeight);
      renderer?.setSize(width, height, false);
      runtime.camera.aspect = width / height;
      runtime.camera.updateProjectionMatrix();
    };
    const onLost = (event: Event) => {
      event.preventDefault();
      lost = true;
      runtime.contextLost();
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
        renderer = makeRenderer(surface);
        renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
        observer.observe(surface);
        resize();
        const capabilities = await runtime.prepare(demoManifest, controller.signal);
        if (controller.signal.aborted || lost) return;
        let rigEpoch = inputs.current.epoch;
        await runtime.activate(rigEpoch);
        if (controller.signal.aborted || lost) return;
        let name = `${demoManifest.name} · built-in demonstration avatar`;
        if (avatar) {
          try {
            const candidate=await loadImported(avatar);
            if(controller.signal.aborted||lost){candidate.dispose();return;}
            imported=candidate;
            const demo=runtime.scene.children.find(object=>object.type === "Group");
            if(demo)demo.visible=false;
            runtime.scene.add(candidate.vrm.scene);
            name=candidate.info.name+(candidate.info.authors.length?" · "+candidate.info.authors.join(", "):"")+
              ` · ${candidate.available.length-1} mouth targets`;
          } catch { name="VRM could not render. Showing Pip instead."; }
        }
        setReady(true);
        setStatus(name);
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
          if(imported){
            const rx=inputs.current.desired?.base==="thinking"?.08:inputs.current.desired?.base==="listening"?-.08:0;
            const head=imported.vrm.humanoid.getNormalizedBoneNode("head");
            if(head)head.rotation.x=rx+.02*Math.sin(time/800);
            const blink=Math.max(0,1-Math.abs(time%4300-3400)/85);
            imported.apply(face?.shape??"sil",face?.weight??0,preview.current.blink?1:blink,lastFrame?Math.min(.05,(time-lastFrame)/1000):0);
          }
          renderer!.render(runtime.scene, runtime.camera);
          const report = runtime.report();
          if (imported && current.desired) {
            // Imported rigs currently implement posture and supported mouth targets only.
            report.actualActivity = "none";
            report.emotion = "neutral";
            report.outcomes = report.outcomes.map(outcome => outcome.result === "applied" &&
              (outcome.feature === "gesture" || outcome.feature === "activity" && outcome.detail !== "none" ||
                outcome.feature === "emotion" && outcome.detail !== "neutral" ||
                outcome.feature === "gaze" && !["auto", "camera"].includes(outcome.detail))
              ? {...outcome, result:"unsupported"} : outcome);
          }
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
      imported?.dispose();
      runtime.dispose();
      renderer?.dispose();
    };
  }, [generation, avatar]);

  return <section className="stage" aria-label="Avatar stage">
    <canvas ref={canvas} aria-label="Pip demonstration avatar" />
    <p>{status}</p>
    <details><summary>3D diagnostics</summary><label>Mouth <select disabled={!ready} defaultValue="sil"
      onChange={event => { preview.current.shape = event.target.value as MouthShape; }}>
      {mouthShapes.map(shape => <option key={shape}>{shape}</option>)}
    </select></label>
    <label><input type="checkbox" disabled={!ready}
      onChange={event => { preview.current.blink = event.target.checked; }} /> Close eyes</label>
    <button onClick={() => { setBenchmark(""); reload(value => value + 1); }}>Reload rig</button>
    <button disabled={!ready} onClick={() => { samples.current = []; setBenchmark("Measuring 300 frames…"); }}>Measure frames</button>
    <output>{benchmark}</output></details>
  </section>;
}
