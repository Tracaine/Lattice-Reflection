import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect,it } from "vitest";
import { ProviderVault } from "../../apps/desktop/src/vault";
import { compatibleBaseUrl } from "../../packages/inference/adapters/compatible/url";

it("rejects unsafe bases and never reuses a protected key for a changed endpoint",async()=>{
  expect(compatibleBaseUrl("http://127.0.0.1:8080/custom/v1/")).toBe("http://127.0.0.1:8080/custom/v1");
  expect(compatibleBaseUrl("https://example.invalid/lorellm")).toBe("https://example.invalid/lorellm");
  for(const value of ["http://192.168.1.5/v1","file:///test","https://nick:key@example.invalid/v1","https://example.invalid/v1?key=x"])
    expect(()=>compatibleBaseUrl(value)).toThrow();
  const dir=await mkdtemp(join(tmpdir(),"reflection-vault-scope-"));
  try{
    // A fake sealer verifies scope behavior; Windows DPAPI is covered in packaged checks.
    const store=new ProviderVault(dir,{available:async()=>true,seal:async value=>Buffer.from(value),open:async bytes=>bytes.toString()});
    const first="https://first.invalid/v1",other="https://second.invalid/v1";
    await store.save("compatible","fixture-key",first);
    expect(await store.load("compatible",first)).toBe("fixture-key");
    expect(await store.load("compatible",other)).toBeUndefined();
    expect(await store.load("compatible")).toBeUndefined();
  }finally{await rm(dir,{recursive:true,force:true});}
});
