// Adapted from Cathedral Restoration's SanctuaryLayout, Message/List, and ComposeArea.
// Layout and local rendering only: Reflection supplies all session state and actions.
import { useEffect, useRef, useState } from "react";
import type { ChatSkin } from "../Chat";
import "./theme.css";
import layout from "./Layout.module.css";
import bubbles from "./Message.module.css";
import list from "./MessageList.module.css";
import compose from "./Compose.module.css";

const Layout: ChatSkin["Layout"] = ({header,transcript,composer,settings,settingsOpen,onToggleSettings,problem,conversationControls}) => (
  <main className={layout.sanctuary} data-chat-surface="sanctuary">
    <div className={layout.header}>
      {header}
      <button type="button" aria-expanded={settingsOpen} aria-controls="sanctuary-settings" onClick={onToggleSettings}>Settings</button>
    </div>
    <div className={layout.stage}>
      <div className={layout.stageInner}>
        <div className={layout.chatSurface}>
          <div className={layout.conversationControls}>{conversationControls}</div>
          {transcript}
        </div>
      </div>
      <section id="sanctuary-settings" aria-label="Chat settings" className={layout.settings} hidden={!settingsOpen}>
        <div className={layout.settingsTop}><button type="button" onClick={onToggleSettings}>Close settings</button></div>
        {settings}
      </section>
    </div>
    <div className={layout.compose}>
      <div className={layout.composeSurface}>
        {problem&&<p className={layout.problem} role="alert">{problem}</p>}
        {composer}
      </div>
    </div>
  </main>
);

// Preserve Sanctuary's emphasis, action text and paragraphs without parsing model/user text as HTML.
const body = (text:string) => text.split(/\n\n+/).map((paragraph,index)=>(
  <p key={index}>{paragraph.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g).map((part,i)=>
    part.startsWith("**")&&part.endsWith("**")&&part.length>4?<strong key={i}>{part.slice(2,-2)}</strong>:
    part.startsWith("*")&&part.endsWith("*")&&part.length>2?<span key={i} className={bubbles.action}>{part.slice(1,-1)}</span>:part
  )}</p>
));
function MessageEditor({original,regenerates,disabled,onSave,onCancel}:{
  original:string;regenerates:boolean;disabled:boolean;onSave:(text:string)=>void;onCancel:()=>void;
}) {
  const [text,setText]=useState(original);
  return <form onSubmit={e=>{e.preventDefault();if(text.trim()&&text.isWellFormed())onSave(text);}}>
    <textarea aria-label="Edit message text" value={text} maxLength={16000} onChange={e=>setText(e.currentTarget.value)} />
    <small>Later replies will move to Previous versions.</small>
    <button type="submit" disabled={disabled||!text.trim()||text===original}>{regenerates?"Save and regenerate":"Save edit"}</button>
    <button type="button" onClick={onCancel}>Cancel edit</button>
  </form>;
}
const Transcript: ChatSkin["Transcript"] = ({messages,character,conversationId,canEdit,editing,onEdit,onCancel,onRevise,onRemember}) => {
  const containerRef=useRef<HTMLDivElement>(null);
  const userScrolled=useRef(false);
  useEffect(()=>{userScrolled.current=false;},[conversationId]);
  useEffect(()=>{
    const el=containerRef.current;
    if(el&&!userScrolled.current)el.scrollTop=el.scrollHeight;
  },[messages,conversationId]);
  return <div ref={containerRef} className={list.messageList} role="log" aria-label="Transcript"
    onScroll={e=>{const el=e.currentTarget;userScrolled.current=el.scrollHeight-el.scrollTop-el.clientHeight>=80;}}>
    {messages.length===0&&<p className={list.empty}>Say something to {character}.</p>}
    {messages.map(message=><div key={message.id} data-status={message.status} data-role={message.role} data-message-id={message.id}
      className={`${bubbles.message} ${message.role==="user"?bubbles.user:bubbles.angel}`}>
      <div className={bubbles.label}>{message.role==="user"?"You":character}</div>
      {editing===message.id?<MessageEditor key={message.id} original={message.text} regenerates={message.role==="user"}
        disabled={!canEdit} onSave={value=>onRevise(message,value)} onCancel={onCancel}/>:<>
      <div className={bubbles.body}>{body(message.text)}
        {message.status==="streaming"&&<span className={bubbles.streamingCursor} aria-label="Reply streaming"/>}
      </div>
      {message.attachmentName&&<small>Attached: {message.attachmentName}</small>}
      {message.status==="interrupted"&&<small>Interrupted</small>}
      {message.status==="failed"&&<small>Failed</small>}
      {message.status!=="streaming"&&<div className={bubbles.actions}>
        <button type="button" disabled={!canEdit} onClick={()=>onEdit(message.id)}>Edit {message.role==="user"?"message":"reply"}</button>
        {message.role==="user"&&<button type="button" disabled={!canEdit} onClick={()=>onRemember(message)}>Remember</button>}
        {message.role==="assistant"&&<button type="button" disabled={!canEdit} onClick={()=>onRevise(message,null)}>Regenerate reply</button>}
      </div>}
      </>}
    </div>)}
  </div>;
};
const Composer: ChatSkin["Composer"] = ({value,onChange,onSend,disabled,sendDisabled,inputRef,children}) => (
  <form className={compose.composeWrapper} onSubmit={e=>{e.preventDefault();onSend();}}>
    <div className={compose.composeRow}>
      <textarea className={compose.textarea} id="input" ref={inputRef} rows={1} maxLength={16000}
        value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}
        placeholder="Say something…" aria-label="Message"
        onKeyDown={e=>{
          if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){
            e.preventDefault();
            if(!sendDisabled)onSend();
          }
        }}/>
      <button className={compose.sendBtn} type="submit" disabled={sendDisabled} title="Send" aria-label="Send">↑</button>
    </div>
    {children}
  </form>
);

export const sanctuarySkin: ChatSkin = {Layout, Transcript, Composer};
