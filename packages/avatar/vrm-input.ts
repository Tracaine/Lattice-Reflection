export const maxAvatarBytes = 25 * 1024 * 1024;
export function inspectVrm(bytes: ArrayBuffer) {
  if (bytes.byteLength < 24 || bytes.byteLength > maxAvatarBytes) throw new Error("Choose a VRM file up to 25 MB.");
  const b = new DataView(bytes);
  if (b.getUint32(0,true)!==0x46546c67 || b.getUint32(4,true)!==2 || b.getUint32(8,true)!==bytes.byteLength ||
      b.getUint32(16,true)!==0x4e4f534a) throw new Error("Not a binary GLB/VRM file.");
  const length = b.getUint32(12,true);
  if (length < 4 || length > 2_000_000 || length+28 > bytes.byteLength) throw new Error("Invalid model metadata.");
  const doc = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.slice(20,20+length)));
  const modern = doc.extensions?.VRMC_vrm;
  const legacy = doc.extensions?.VRM;
  const legacyBones = legacy?.humanoid?.humanBones;
  const legacyVersion = legacy?.specVersion;
  const isV0 = !modern && legacy?.meta && typeof legacy.meta === "object" && !Array.isArray(legacy.meta) &&
    (legacyVersion === undefined || (typeof legacyVersion === "string" && /^0\.\d+$/.test(legacyVersion))) &&
    Array.isArray(legacyBones) && legacyBones.some(bone => bone?.bone === "head" &&
      Number.isSafeInteger(bone.node) && bone.node >= 0 && Array.isArray(doc.nodes) && bone.node < doc.nodes.length);
  const isV1 = !legacy && modern?.specVersion === "1.0" && modern.humanoid?.humanBones?.head;
  if (!isV0 && !isV1) throw new Error("Choose a VRM 0.x or VRM 1.0 humanoid with a head.");
  const name = isV0 ? legacy.meta.title : modern.meta?.name;
  const authors = isV0 ? [legacy.meta.author] : modern.meta?.authors;
  const bin = 20+length;
  const size = b.getUint32(bin,true);
  if (b.getUint32(bin+4,true)!==0x004e4942 || bin+8+size!==bytes.byteLength) throw new Error("Invalid embedded model data.");
  if (doc.buffers?.length!==1 || doc.buffers[0].byteLength>size) throw new Error("The model must use a single embedded buffer.");
  const all = [doc];
  let scanned=0;
  while(all.length){
    const item=all.pop();
    if(typeof item!=="object" || item===null)continue;
    if(++scanned>100000)throw new Error("The model is too complex.");
    if(Object.hasOwn(item,"uri")) throw new Error("External or encoded file references are not allowed.");
    for(const child of Object.values(item)) if(typeof child==="object" && child) all.push(child);
  }
  for(const [key,limit] of Object.entries({nodes:1024,meshes:256,images:32,materials:64,skins:32,accessors:2048,bufferViews:2048,animations:0})) {
    if(doc[key]!=null && (!Array.isArray(doc[key]) || doc[key].length>limit)) throw new Error("Model exceeds the desktop import limits ("+key+").");
  }
  for(const view of doc.bufferViews??[]){
    if(view.buffer!==0 || !Number.isSafeInteger(view.byteLength) || view.byteLength<0 ||
      !Number.isSafeInteger(view.byteOffset??0) || (view.byteOffset??0)<0 || (view.byteOffset??0)+view.byteLength>size) throw new Error("Invalid embedded buffer range.");
  }
  for(const accessor of doc.accessors??[]){
    if(!Number.isInteger(accessor.count)||accessor.count<0||accessor.count>500000)throw new Error("Model geometry is too large.");
  }
  const joints = new Set<number>();
  for (const skin of doc.skins??[]) {
    if (!Array.isArray(skin.joints)) throw new Error("Invalid avatar skeleton.");
    for (const joint of skin.joints) {
      if (!Number.isSafeInteger(joint) || joint < 0 || !doc.nodes?.[joint]) throw new Error("Invalid avatar joint.");
      joints.add(joint);
      if (joints.size > 256) throw new Error("The model exceeds 256 bones.");
    }
  }
  const meshTriangles = (doc.meshes??[]).map((mesh: {primitives?: unknown}) => {
    if (!Array.isArray(mesh.primitives) || !mesh.primitives.length || mesh.primitives.length > 256) throw new Error("Invalid model mesh.");
    let total = 0;
    for (const primitive of mesh.primitives) {
      const mode = primitive.mode ?? 4;
      if (primitive.targets != null && (!Array.isArray(primitive.targets) || primitive.targets.length > 256)) {
        throw new Error("The model has too many expression targets.");
      }
      const count = doc.accessors?.[primitive.indices ?? primitive.attributes?.POSITION]?.count;
      if (!Number.isSafeInteger(count) || count < 0 || ![0,1,2,3,4,5,6].includes(mode)) throw new Error("Invalid model primitive.");
      total += mode === 4 ? Math.ceil(count/3) : mode === 5 || mode === 6 ? Math.max(0,count-2) : 0;
      if (total > 200000) throw new Error("The model exceeds 200,000 triangles.");
    }
    return total;
  });
  let triangles = 0;
  for (const node of doc.nodes??[]) {
    if (node.mesh == null) continue;
    const n = meshTriangles[node.mesh];
    if (!Number.isSafeInteger(node.mesh) || n === undefined) throw new Error("Invalid avatar mesh reference.");
    triangles += n;
    if (triangles > 200000) throw new Error("The model exceeds 200,000 triangles.");
  }
  let decodedBytes = 0;
  // Bound decoded image sizes before Three loads any textures. Only embedded PNG/JPEG.
  for(const image of doc.images??[]){
    const view=doc.bufferViews?.[image.bufferView];
    if(!view)throw new Error("Missing embedded texture.");
    const start=bin+8+(view.byteOffset??0), end=start+view.byteLength;
    let width=0,height=0;
    if(image.mimeType==="image/png" && end-start>=24 && b.getUint32(start)===0x89504e47 && b.getUint32(start+12)===0x49484452){
      width=b.getUint32(start+16);height=b.getUint32(start+20);
    } else if(image.mimeType==="image/jpeg" && end-start>=4 && b.getUint16(start)===0xffd8) {
      let j=start+2;
      while(j+8<end && b.getUint8(j)===255){
        const code=b.getUint8(j+1), n=b.getUint16(j+2);
        if([0xc0,0xc1,0xc2].includes(code)){height=b.getUint16(j+5);width=b.getUint16(j+7);break;}
        if(n<2||j+2+n>end)break;j+=2+n;
      }
    }
    if(!width||!height||width>4096||height>4096)throw new Error("Embedded textures must be PNG/JPEG up to 4096×4096.");
    decodedBytes += width*height*4;
    if (decodedBytes > 256*1024*1024) throw new Error("The model exceeds the decoded texture budget.");
  }
  return {name: typeof name==="string"?name.slice(0,100):"Imported VRM",
    authors: Array.isArray(authors)?authors.filter((x:unknown)=>typeof x==="string").slice(0,10).map((x:string)=>x.slice(0,100)):[]};
}
