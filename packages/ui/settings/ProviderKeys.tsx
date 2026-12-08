import { useEffect, useId, useState, type FormEvent } from "react";
import type { CredentialReply, CredentialStatus, ProviderSlot } from "../../contracts/credentials";

const labels:Record<ProviderSlot,string>={openai:"OpenAI dialogue",openrouter:"OpenRouter dialogue",lmstudio:"LM Studio (optional)",compatible:"Compatible endpoint",sanctuary:"Sanctuary backend (optional)",speech:"OpenAI voice output",transcription:"OpenAI microphone transcription"};
type CredentialCommand=(op:"status"|"save"|"remove",slot?:ProviderSlot,value?:string,scope?:string)=>Promise<CredentialReply>;
export function ProviderKeys({command,disabled,endpoints}:{command:CredentialCommand; disabled:boolean;endpoints?:Partial<Record<ProviderSlot,string>>}) {
  const [open,setOpen]=useState(false);
  const [slot,select]=useState<ProviderSlot>("openai");
  const [status,setStatus]=useState<CredentialStatus>();
  const [result,setResult]=useState("");
  const [busy,setBusy]=useState(false);
  const id=useId();
  useEffect(()=>{
    if(!open)return;
    let alive=true;
    void command("status").then(r=>{if(alive){setStatus(r.status);setResult(r.error??"");}},
      ()=>{if(alive)setResult("Could not read key storage.");});
    return ()=>{alive=false;};
  },[command,open]);
  async function run(op:"save"|"remove",key?:string) {
    if(busy||disabled)return;
    setBusy(true);setResult("");
    try { const r=await command(op,slot,key,endpoints?.[slot]); if(r.status)setStatus(r.status);setResult(r.error??r.message??""); }
    catch {setResult("Could not update key storage.");} finally{setBusy(false);}
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const field=event.currentTarget.elements.namedItem("providerKey") as HTMLInputElement;
    const key=field.value.trim();
    field.value="";
    if(key)void run("save",key);
  }
  return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Provider keys</summary>
    <p>The offline demo needs no key. Dialogue and speech are separate. Saved keys stay protected by this Windows account and are excluded from chat backups. Adding a key does not send a request. Keys for configured endpoints are kept separate and bound to that exact address.</p>
    <form onSubmit={submit}>
      <label htmlFor={id+"-slot"}>Key for</label>
      <select id={id+"-slot"} value={slot} disabled={busy} onChange={e=>select(e.target.value as ProviderSlot)}>
        {Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
      <p>{status?.saved.includes(slot)?"An encrypted key is saved.":"No key saved in the app."}</p>
      <label htmlFor={id+"-value"}>Provider API key</label>
      <input id={id+"-value"} name="providerKey" type="password" autoComplete="new-password" maxLength={4096}
        required disabled={!status?.available||busy||disabled} key={slot}/>
      <div className="row"><button disabled={!status?.available||busy||disabled}>Save provider key</button>
        <button type="button" disabled={!status?.saved.includes(slot)||busy||disabled} onClick={()=>void run("remove")}>Remove saved key</button></div>
    </form>
    {status?.available===false&&<p>Protected key storage is unavailable. The launch environment remains supported.</p>}
    <output aria-live="polite">{result}</output>
  </details>;
}
