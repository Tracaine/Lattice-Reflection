// An original untextured triangle and minimal humanoid. Test geometry only.
export function standInVrm(name="Fixture rig",options:{empty?:boolean;mouth?:boolean}={}) {
  const bones = [
    ["hips", [0,.85,0], [1,7,10]], ["spine", [0,.2,0], [2,13,16]],
    ["head", [0,.55,0], []], ["unused1",[0,0,0],[]], ["unused2",[0,0,0],[]],
    ["unused3",[0,0,0],[]], ["unused4",[0,0,0],[]],
    ["leftUpperLeg",[.15,-.08,0],[8]], ["leftLowerLeg",[0,-.35,0],[9]], ["leftFoot",[0,-.35,0],[]],
    ["rightUpperLeg",[-.15,-.08,0],[11]], ["rightLowerLeg",[0,-.35,0],[12]], ["rightFoot",[0,-.35,0],[]],
    ["leftUpperArm",[.22,.28,0],[14]], ["leftLowerArm",[.22,0,0],[15]], ["leftHand",[.19,0,0],[]],
    ["rightUpperArm",[-.22,.28,0],[17]], ["rightLowerArm",[-.22,0,0],[18]], ["rightHand",[-.19,0,0],[]],
  ] as const;
  const humanBones=Object.fromEntries(bones.flatMap(([bone],i)=>bone.startsWith("unused")?[]:[[bone,{node:i}]]));
  const nodes: Array<{name:string; translation?:readonly number[]; children?:readonly number[]; mesh?:number}> = bones
    .map(([name,translation,children])=>({name,translation,...(children.length?{children}:{})}));
  if (!options.empty) nodes.push({name:"Triangle",mesh:0});
  const rootNodes=[0, ...(options.empty?[]:[nodes.length-1])];
  const delta=options.mouth ? 36 : 0;
  const doc={
    asset:{version:"2.0"},scene:0,scenes:[{nodes:rootNodes}],nodes,
    buffers:[{byteLength:36+delta}],bufferViews:[{buffer:0,byteLength:36,byteOffset:0,target:34962},
      ...(options.mouth?[{buffer:0,byteLength:36,byteOffset:36,target:34962}]:[])],
    accessors:[{bufferView:0,componentType:5126,count:3,type:"VEC3",min:[-.3,0,0],max:[.3,1.7,0]},
      ...(options.mouth?[{bufferView:1,componentType:5126,count:3,type:"VEC3",min:[0,0,0],max:[0,.05,0]}]:[])],
    meshes:options.empty?[]:[{primitives:[{attributes:{POSITION:0},...(options.mouth?{targets:[{POSITION:1}]}:{})}]}],
    extensionsUsed:["VRMC_vrm"],extensions:{VRMC_vrm:{specVersion:"1.0",
      meta:{name,authors:["Reflection fixtures"],licenseUrl:"https://vrm.dev/licenses/1.0/"},
      humanoid:{humanBones},
      ...(options.mouth?{expressions:{preset:{aa:{morphTargetBinds:[{node:19,index:0,weight:1}]}}}}:{})}},
  };
  let json=JSON.stringify(doc);
  json=json.padEnd(Math.ceil(json.length/4)*4," ");
  const header=Buffer.alloc(20);header.write("glTF");header.writeUInt32LE(2,4);
  header.writeUInt32LE(20+json.length+8+36+delta,8);header.writeUInt32LE(json.length,12);header.write("JSON",16);
  const bin=Buffer.alloc(8+36+delta);bin.writeUInt32LE(36+delta);bin.write("BIN\0",4);
  [-.3,0,0,.3,0,0,0,1.7,0,...(options.mouth?[0,0,0,0,0,0,0,.05,0]:[])]
    .forEach((n,i)=>bin.writeFloatLE(n,8+i*4));
  return new Uint8Array(Buffer.concat([header,Buffer.from(json),bin])).buffer;
}
