/** Only explicit API bases, no embedded credentials, queries, redirects, or insecure LAN transport. */
export function compatibleBaseUrl(value:string,localOnly=false):string {
  const invalid=()=>new Error(localOnly?
    "Use an LM Studio API base on this PC (localhost, 127.0.0.1, or [::1]).":
    "Enter an HTTPS API base, or an HTTP loopback URL for a server on this PC.");
  let url:URL;
  if(value.length>512||/[?#\\\s]/.test(value.trim()))throw invalid();
  try{url=new URL(value.trim());}catch{throw invalid();}
  const loopback=["localhost","127.0.0.1","[::1]"].includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||(localOnly&&!loopback)||
    !(url.protocol==="https:"||url.protocol==="http:"&&loopback))throw invalid();
  const base=url.href.replace(/\/+$/,"");
  if(/\/chat\/completions$/i.test(base))throw new Error("Enter the API base, without /chat/completions.");
  return base;
}
