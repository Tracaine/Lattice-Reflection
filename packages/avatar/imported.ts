import { Box3, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm";
import type { MouthShape } from "../contracts/avatar-speech";
import { inspectVrm } from "./vrm-input";

export async function loadImported(bytes: ArrayBuffer) {
  const info = inspectVrm(bytes);
  const loader = new GLTFLoader();
  loader.register(parser => new VRMLoaderPlugin(parser));
  const gltf = await loader.parseAsync(bytes, "").catch((error: unknown) => {
    if (error instanceof TypeError && /(?:undefined|null).*colorSpace/.test(error.message)) {
      throw new Error("The preview couldn’t read one of this avatar’s material textures. Your previous avatar was kept.");
    }
    throw error;
  });
  const vrm = gltf.userData.vrm as VRM | undefined;
  if (!vrm?.humanoid?.getNormalizedBoneNode("head")) { VRMUtils.deepDispose(gltf.scene); throw new Error("The imported model has no usable humanoid head."); }
  // Legacy avatars face the opposite direction from the current standard.
  VRMUtils.rotateVRM0(vrm);
  const bounds = new Box3().setFromObject(vrm.scene);
  const size = bounds.getSize(new Vector3());
  if (!Number.isFinite(size.y) || size.y<0.01) { VRMUtils.deepDispose(vrm.scene); throw new Error("Invalid avatar dimensions."); }
  const middle = bounds.getCenter(new Vector3());
  const scale = 1.84 / size.y;
  vrm.scene.scale.multiplyScalar(scale);
  vrm.scene.position.sub(new Vector3(middle.x,bounds.min.y,middle.z).multiplyScalar(scale));
  const mgr = vrm.expressionManager;
  const names = {sil:"",aa:"aa",ih:"ih",ou:"ou",ee:"ee",oh:"oh"};
  const available = (Object.keys(names) as MouthShape[]).filter(x=>x==="sil"||!!mgr?.getExpression(names[x]));
  const blinkAvailable=["blink","blinkLeft","blinkRight"].some(name=>!!mgr?.getExpression(name));
  return {info, vrm, available, blinkAvailable, apply(shape:MouthShape,weight:number,blink:number,dt:number){
    for(const mouth of available){if(mouth!=="sil")mgr?.setValue(names[mouth],mouth===shape?weight:0);}
    if(mgr?.getExpression("blink"))mgr.setValue("blink",blink);
    else for(const eye of ["blinkLeft","blinkRight"])if(mgr?.getExpression(eye))mgr.setValue(eye,blink);
    vrm.update(dt);
  },dispose(){vrm.scene.removeFromParent();VRMUtils.deepDispose(vrm.scene);}};
}
