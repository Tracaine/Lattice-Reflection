import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isProviderSlot, providerSlots, type ProviderSlot } from "../../../packages/contracts/credentials";

type Sealer = { available():Promise<boolean>; seal(value:string):Promise<Buffer>; open(value:Buffer):Promise<string> };
const tokenPattern = /^[!-~]{1,4096}$/;
const missing = (error:unknown) => (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
export class ProviderVault {
  constructor(private readonly dir:string, private readonly sealer:Sealer) {}
  private path(slot:ProviderSlot) {
    if (!isProviderSlot(slot)) throw Error("Unknown provider key.");
    return join(this.dir,slot+".sealed");
  }
  async status() {
    const entries=await Promise.all(providerSlots.map(async slot=>{
      try { return (await stat(this.path(slot))).isFile() ? slot : null; }
      catch (error) { if (missing(error)) return null; throw error; }
    }));
    return { available:await this.sealer.available(), saved:entries.filter(e=>e!==null) };
  }
  async save(slot:ProviderSlot, value:string, scope?:string) {
    const path=this.path(slot);
    if (!tokenPattern.test(value)) throw Error("Use a nonempty key without spaces.");
    if (!await this.sealer.available()) throw Error("OS-protected storage is unavailable.");
    const enc=await this.sealer.seal(scope?JSON.stringify({scope,value}):value);
    if (!enc.length || enc.length > 32768) throw Error("Invalid protected key.");
    await mkdir(this.dir,{recursive:true,mode:0o700});
    const tmp=path+"."+randomUUID()+".tmp";
    try {
      await writeFile(tmp,enc,{mode:0o600,flag:"wx"});
      await rename(tmp,path);
    } finally { await rm(tmp,{force:true}); }
  }
  async load(slot:ProviderSlot, scope?:string):Promise<string|undefined> {
    const path=this.path(slot);
    let bytes:Buffer;
    try {
      const metadata=await stat(path);
      if (!metadata.isFile() || metadata.size > 32768 || metadata.size===0) throw Error("Invalid protected key.");
      bytes=await readFile(path);
    } catch (error) { if (missing(error)) return; throw error; }
    if (!await this.sealer.available()) throw Error("OS-protected storage is unavailable.");
    let value=await this.sealer.open(bytes);
    if(value.startsWith("{")){
      const decoded=JSON.parse(value) as {scope?:string;value?:string};
      if(!scope||decoded.scope!==scope)return;
      value=decoded.value??"";
    }else if(scope)return;
    if (!tokenPattern.test(value)) throw Error("Invalid protected key.");
    return value;
  }
  async remove(slot:ProviderSlot) { await rm(this.path(slot), {force:true}); }
}
