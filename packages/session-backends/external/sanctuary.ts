import { compatibleBaseUrl } from "../../inference/adapters/compatible/url";
import { externalSession } from "./index";

export function sanctuaryBaseUrl(value:string):string {
  const base=compatibleBaseUrl(value);
  if(/\/chat\/stream$/i.test(base))throw new Error("Enter the Sanctuary server base, without /chat/stream.");
  return base;
}

type Connection={baseUrl:string;userId:string;characterId:string};
type Transport=(url:URL,init:RequestInit)=>Promise<Response>;
const count=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=1_000_000 ? Number(value) : null;

async function* frames(body:ReadableStream<Uint8Array>,signal:AbortSignal){
  const reader=body.getReader(), decoder=new TextDecoder("utf-8",{fatal:true});
  const onAbort=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener("abort",onAbort,{once:true});
  let buffer="", parts:string[]=[],units=0;
  try {
    while(true){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done)break;
      buffer+=decoder.decode(value,{stream:true});
      let cursor=0,lineEnd:number;
      while((lineEnd=buffer.indexOf("\n",cursor))!==-1){
        const line=buffer.slice(cursor,lineEnd).replace(/\r$/,"");
        cursor=lineEnd+1;
        if(!line.length){if(parts.length)yield parts.join("\n");parts=[];units=0;continue;}
        if(line.startsWith("data:")){
          const part=line.slice(5).replace(/^ /,"");
          if((units+=part.length+1)>16_777_216)throw new Error("Oversized SSE frame");
          parts.push(part);
        }
      }
      buffer=buffer.slice(cursor);
      if(buffer.length+units>16_777_216)throw new Error("Oversized SSE frame");
    }
  }finally{
    signal.removeEventListener("abort",onAbort);
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

/** One Sanctuary conversation request, not a model provider or a second prompt builder. */
export function sanctuaryBackend(connection:Connection,key?:()=>Promise<string|undefined>,transport:Transport=fetch){
  const {baseUrl,userId,characterId}=connection;
  const url=new URL(sanctuaryBaseUrl(baseUrl)+"/chat/stream");
  return externalSession({
    capabilities:{contextOwner:"external",text:true,audio:"none",visualSuggestions:false,cancellation:"best_effort"},
    identify:scope=>({character:scope.characterId===characterId?characterId:"",conversation:scope.conversationId,peer:userId}),
    failureMessage:reason=>{
      switch(reason){
        case "credentials":return "Save the Sanctuary bearer key under Provider keys.";
        case "auth":return "Sanctuary rejected authentication. Check its saved key.";
        case "unreachable":return "Could not reach Sanctuary. Check the server and its address.";
        case "history_limit":return "This conversation is too large to send to Sanctuary. Start a new conversation.";
        case "protocol":return "Sanctuary sent an invalid event stream.";
        case "server":return "Sanctuary could not generate a reply. Check the server logs.";
        default:return "Sanctuary rejected the request. Check the server logs.";
      }
    },
    async *open({requestId,identity,text,history},signal){
      const stamp={requestId,character:identity.character,conversation:identity.conversation};
      const failed=(reason:string)=>({...stamp,kind:"failed",reason});
      const headers:Record<string,string>={"Content-Type":"application/json","Accept":"text/event-stream"};
      if(key){
        let token:string|undefined;
        try{token=await key();}catch{yield failed("credentials");return;}
        if(!token){yield failed("credentials");return;}
        headers.Authorization="Bearer "+token;
      }
      const body=JSON.stringify({message:text,session_id:identity.conversation,user_id:identity.peer,
        message_history:history.filter(row=>row.text.trim()).map(row=>({role:row.role,content:row.text}))});
      if(Buffer.byteLength(body)>8_388_608){yield failed("history_limit");return;}
      signal.throwIfAborted();
      let result:Response;
      try{result=await transport(url,{method:"POST",headers,body,signal,redirect:"error"});}
      catch{signal.throwIfAborted();yield failed("unreachable");return;}
      if(!result.ok||!result.body||!/^text\/event-stream(?:\s*;|$)/i.test(result.headers.get("content-type")??"")){
        void result.body?.cancel().catch(()=>{});
        yield failed(result.status===401||result.status===403?"auth":result.ok?"protocol":"http");return;
      }
      yield {...stamp,kind:"started",responseId:requestId};
      let index=0;
      for await(const data of frames(result.body,signal)){
        if(data.trim()==="[DONE]"){yield {...stamp,kind:"finished"};return;}
        let payload:Record<string,unknown>;
        try{
          const parsed:unknown=JSON.parse(data);
          if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error();
          payload=parsed as Record<string,unknown>;
        }catch{yield failed("protocol");return;}
        if(payload.type==="error"){yield failed("server");return;}
        if(payload.type==="memory_debug"){
          yield {...stamp,kind:"memory",injectedCount:count(payload.injected_count),
            silentCount:count(payload.silent_count),historyCount:count(payload.recent_history_count)};
        }else if(typeof payload.text==="string"){
          if(payload.text)yield {...stamp,kind:"text",index:index++,value:payload.text};
        }else{yield failed("protocol");return;}
      }
    },
  });
}
