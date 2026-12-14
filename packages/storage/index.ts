import { DatabaseSync, backup } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import type { JsonValue, MessageView, SavedEpisode, TextAttachment } from "../contracts/common";
import type { CharacterProfile } from "../contracts/management";
import { initialMigration, conversationHistoryMigration, providerConnectionsMigration } from "./migration";

type FailurePoint = "migration" | "accept" | "checkpoint";
type Options = { now?: () => number; beforeCommit?: (point: FailurePoint) => void };
type Submission = {
  characterId: string; conversationId: string; commandId: string; clientInputId: string;
  source: "desktop_text" | "transcribed_voice"; text: string; frozenContext: JsonValue; attachment?:TextAttachment|undefined; episodeText?:string|undefined;
};
type HistoryRow = MessageView & { ordinal:number };
export type SanctuaryConnection = {characterId:string;userId:string;baseUrl:string;bearer:boolean;revision:number};
export type ConversationEntry = {id:string;title:string;archived:boolean};
type Acceptance = { turnId: string; messageId: string; assistantMessageId: string };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export class StorageConflict extends Error {}

export class CompanionStore {
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  private readonly options: Options;

  constructor(path: string, options: Options = {}) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.db = new DatabaseSync(path);
    try {
      this.db.exec("PRAGMA foreign_keys = ON");
      this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("PRAGMA synchronous = FULL");
      this.migrate();
      this.db.exec(`CREATE TABLE IF NOT EXISTS desktop_routes (characterId TEXT PRIMARY KEY REFERENCES characters(id), settings TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS desktop_sanctuary (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
          characterId TEXT NOT NULL REFERENCES characters(id), userId TEXT NOT NULL,
          baseUrl TEXT NOT NULL, bearer INTEGER NOT NULL CHECK(bearer IN (0,1)), revision INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS desktop_text_attachments (
          messageId TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
          name TEXT NOT NULL, content TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS desktop_episodes (
          id TEXT PRIMARY KEY, characterId TEXT NOT NULL REFERENCES characters(id),
          conversationId TEXT NOT NULL, messageId TEXT NOT NULL, revision INTEGER NOT NULL,
          text TEXT NOT NULL, createdAtMs INTEGER NOT NULL, UNIQUE(characterId,messageId));
        CREATE INDEX IF NOT EXISTS desktop_episodes_character ON desktop_episodes(characterId,createdAtMs DESC);
        CREATE TABLE IF NOT EXISTS desktop_auto_episode (
          id TEXT PRIMARY KEY REFERENCES desktop_episodes(id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS desktop_forgotten_episode (
          characterId TEXT NOT NULL REFERENCES characters(id), messageId TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
          PRIMARY KEY(characterId,messageId));
        CREATE TABLE IF NOT EXISTS desktop_episode_pause (
          conversationId TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS desktop_memories (id TEXT PRIMARY KEY, characterId TEXT NOT NULL REFERENCES characters(id),
          text TEXT NOT NULL, updatedAtMs INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS desktop_memories_character ON desktop_memories(characterId,updatedAtMs DESC);`);
      this.recover();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private transaction<T>(run: () => T): () => T {
    return () => {
      this.db.exec("BEGIN IMMEDIATE");
      try { const result = run(); this.db.exec("COMMIT"); return result; }
      catch (error) { this.db.exec("ROLLBACK"); throw error; }
    };
  }

  listProfiles():CharacterProfile[]{
    return this.db.prepare("SELECT profileJson FROM characters WHERE deletedAtMs IS NULL ORDER BY createdAtMs,id")
      .all().map(row=>JSON.parse(String(row.profileJson)) as CharacterProfile);
  }

  createCharacter(name:string,channelId:string):{profile:CharacterProfile;conversationId:string}{
    return this.transaction(()=>{
      const profile:CharacterProfile={id:randomUUID(),revision:1,name,biography:"",instructions:"",
        language:"en",avatarId:randomUUID(),voiceBindingId:null};
      const now=this.now();
      this.db.prepare("INSERT INTO characters VALUES (?,?,?,?,?,?,?,?,NULL)")
        .run(profile.id,1,name,JSON.stringify(profile),profile.avatarId,null,now,now);
      const conversationId=this.insertConversation(profile.id,channelId);
      this.rememberConversation(profile.id,conversationId);
      return {profile,conversationId};
    })();
  }

  listConnections():Array<{slot:"lmstudio"|"compatible";revision:number;baseUrl:string;bearer:boolean}>{
    return this.db.prepare("SELECT * FROM desktop_connections ORDER BY slot").all()
      .map(row=>({slot:row.slot as "lmstudio"|"compatible",revision:Number(row.revision),
        baseUrl:String(row.baseUrl),bearer:row.bearer===1}));
  }

  saveConnection(slot:"lmstudio"|"compatible",expectedRevision:number,baseUrl:string,bearer:boolean):void{
    this.transaction(()=>{
      const row=this.db.prepare("SELECT revision FROM desktop_connections WHERE slot=?").get(slot);
      if((row?.revision??0)!==expectedRevision)throw new StorageConflict("Connection changed. Reopen settings.");
      this.db.prepare(`INSERT INTO desktop_connections VALUES (?,?,?,?)
        ON CONFLICT(slot) DO UPDATE SET revision=excluded.revision,baseUrl=excluded.baseUrl,bearer=excluded.bearer`)
        .run(slot,expectedRevision+1,baseUrl,bearer?1:0);
    })();
  }

  sanctuary():SanctuaryConnection|null {
    const row=this.db.prepare("SELECT characterId,userId,baseUrl,bearer,revision FROM desktop_sanctuary WHERE singleton=1").get();
    return row?{characterId:String(row.characterId),userId:String(row.userId),baseUrl:String(row.baseUrl),
      bearer:row.bearer===1,revision:Number(row.revision)}:null;
  }

  saveSanctuary(expectedRevision:number, connection:Omit<SanctuaryConnection,"revision">):void {
    this.transaction(()=>{
      if((this.sanctuary()?.revision??0)!==expectedRevision)throw new StorageConflict("Sanctuary settings changed. Reopen settings.");
      this.getProfile(connection.characterId);
      this.db.prepare(`INSERT INTO desktop_sanctuary VALUES (1,?,?,?,?,?)
        ON CONFLICT(singleton) DO UPDATE SET characterId=excluded.characterId,userId=excluded.userId,
          baseUrl=excluded.baseUrl,bearer=excluded.bearer,revision=excluded.revision`)
        .run(connection.characterId,connection.userId,connection.baseUrl,connection.bearer?1:0,expectedRevision+1);
    })();
  }

  getProfile(id: string): CharacterProfile {
    const row = this.db.prepare("SELECT profileJson FROM characters WHERE id = ?").get(id);
    if (!row) throw new StorageConflict("Unknown character");
    return JSON.parse(String(row.profileJson)) as CharacterProfile;
  }

  saveDesktopProfile(id: string, expectedRevision: number,
    update: Pick<CharacterProfile, "name" | "biography" | "instructions">, settings: string): CharacterProfile {
    return this.transaction(() => {
      const prev = this.getProfile(id);
      if (prev.revision !== expectedRevision) throw new StorageConflict("Character settings changed since you opened them.");
      const next = { ...prev, ...update, revision: prev.revision + 1 };
      const changed = this.db.prepare(`UPDATE characters SET revision = ?, name = ?, profileJson = ?, updatedAtMs = ?
        WHERE id = ? AND revision = ? AND deletedAtMs IS NULL`)
        .run(next.revision, next.name, JSON.stringify(next), this.now(), id, expectedRevision);
      if (changed.changes !== 1) throw new StorageConflict("Character settings are unavailable.");
      this.setRoute(id, settings);
      return next;
    })();
  }

  route(id: string): string | undefined {
    const row = this.db.prepare("SELECT settings FROM desktop_routes WHERE characterId = ?").get(id);
    return row ? String(row.settings) : undefined;
  }

  setRoute(id: string, settings: string): void {
    this.db.prepare("INSERT INTO desktop_routes VALUES (?,?) ON CONFLICT(characterId) DO UPDATE SET settings=excluded.settings").run(id, settings);
  }

  episodes(characterId:string,forRecall=false):SavedEpisode[] {
    const rows=this.db.prepare(`SELECT e.id,e.text,e.conversationId,e.messageId,e.revision,e.createdAtMs,a.id AS autoId,
      EXISTS(SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversationId
        WHERE m.id=e.messageId AND m.conversationId=e.conversationId AND m.revision=e.revision
        AND c.characterId=e.characterId
        AND NOT EXISTS(SELECT 1 FROM desktop_hidden_message h WHERE h.id=m.id)) AS sourceCurrent
      FROM desktop_episodes e LEFT JOIN desktop_auto_episode a ON a.id=e.id
      WHERE e.characterId=? AND (?=0 OR a.id IS NULL OR
        NOT EXISTS(SELECT 1 FROM desktop_episode_pause p WHERE p.conversationId=e.conversationId))
      ORDER BY e.createdAtMs DESC,e.id`).all(characterId,forRecall?1:0);
    return rows.map(r=>({id:String(r.id),text:String(r.text),conversationId:String(r.conversationId),
      messageId:String(r.messageId),revision:Number(r.revision),createdAtMs:Number(r.createdAtMs),sourceCurrent:r.sourceCurrent===1,...(r.autoId?{automatic:true as const}:{})}));
  }

  saveEpisode(characterId:string,conversationId:string,messageId:string,revision:number,text:string):SavedEpisode {
    return this.transaction(()=>{
      const source=this.messageForRevision(characterId,conversationId,messageId,revision);
      if(source.role!=="user")throw new StorageConflict("Only your own messages can be saved as episodes.");
      const reviewed=text.trim();
      if(!reviewed||reviewed.length>1000||!reviewed.isWellFormed())throw new StorageConflict("Enter a concrete episode, up to 1,000 characters.");
      const existing=this.db.prepare("SELECT id FROM desktop_episodes WHERE characterId=? AND messageId=?").get(characterId,messageId);
      const count=this.db.prepare(`SELECT count(*) AS n FROM desktop_episodes e
        WHERE characterId=? AND NOT EXISTS (SELECT 1 FROM desktop_auto_episode a WHERE a.id=e.id)`).get(characterId);
      if(Number(count?.n)>=100&&(!existing||this.db.prepare("SELECT 1 FROM desktop_auto_episode WHERE id=?").get(String(existing.id))))
        throw new StorageConflict("This character has 100 manually saved episodes. Remove one before saving another.");
      const id=existing?String(existing.id):randomUUID(),createdAtMs=this.now();
      this.db.prepare(`INSERT INTO desktop_episodes VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(characterId,messageId) DO UPDATE SET revision=excluded.revision,
          text=excluded.text,createdAtMs=excluded.createdAtMs`).run(id,characterId,conversationId,messageId,revision,reviewed,createdAtMs);
      this.db.prepare("DELETE FROM desktop_auto_episode WHERE id=?").run(id);
      return {id,text:reviewed,conversationId,messageId,revision,createdAtMs,sourceCurrent:true};
    })();
  }

  automaticEpisodesEnabled(characterId:string,conversationId:string):boolean {
    this.assertScope(characterId,conversationId);
    return !this.db.prepare("SELECT 1 FROM desktop_episode_pause WHERE conversationId=?").get(conversationId);
  }

  setAutomaticEpisodes(characterId:string,conversationId:string,enabled:boolean):void {
    this.assertScope(characterId,conversationId);
    if(enabled)this.db.prepare("DELETE FROM desktop_episode_pause WHERE conversationId=?").run(conversationId);
    else this.db.prepare("INSERT OR IGNORE INTO desktop_episode_pause VALUES (?)").run(conversationId);
  }

  // Called only from the transaction that commits the user message or its edit.
  private captureEpisode(characterId:string,conversationId:string,messageId:string,revision:number,text:string|undefined):void {
    if(!text||text.length>280||!text.isWellFormed()||!this.automaticEpisodesEnabled(characterId,conversationId))return;
    if(this.db.prepare("SELECT 1 FROM desktop_forgotten_episode WHERE characterId=? AND messageId=?").get(characterId,messageId))return;
    const existing=this.db.prepare(`SELECT e.id,e.revision,a.id AS autoId FROM desktop_episodes e
      LEFT JOIN desktop_auto_episode a ON a.id=e.id WHERE e.characterId=? AND e.messageId=?`).get(characterId,messageId);
    if(existing&&(!existing.autoId||existing.revision===revision))return;
    const id=existing?String(existing.id):randomUUID();
    this.db.prepare(`INSERT INTO desktop_episodes VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(characterId,messageId) DO UPDATE SET revision=excluded.revision,
        text=excluded.text,createdAtMs=excluded.createdAtMs`).run(id,characterId,conversationId,messageId,revision,text,this.now());
    this.db.prepare("INSERT OR IGNORE INTO desktop_auto_episode VALUES (?)").run(id);
    this.db.prepare(`DELETE FROM desktop_episodes WHERE id IN (
      SELECT e.id FROM desktop_episodes e JOIN desktop_auto_episode a ON a.id=e.id
      WHERE e.characterId=? ORDER BY e.createdAtMs DESC,e.rowid DESC LIMIT -1 OFFSET 100)`).run(characterId);
  }

  deleteEpisode(characterId:string,id:string):void {
    this.transaction(()=>{
      this.db.prepare(`INSERT OR IGNORE INTO desktop_forgotten_episode
        SELECT e.characterId,e.messageId FROM desktop_episodes e JOIN messages m ON m.id=e.messageId
        WHERE e.id=? AND e.characterId=?`).run(id,characterId);
      this.db.prepare("DELETE FROM desktop_episodes WHERE id=? AND characterId=?").run(id,characterId);
    })();
  }
  memories(id: string): Array<{id:string;text:string}> {
    return this.db.prepare("SELECT id,text FROM desktop_memories WHERE characterId=? ORDER BY updatedAtMs DESC,id LIMIT 100")
      .all(id).map(row => ({id:String(row.id),text:String(row.text)}));
  }

  putMemory(characterId: string, id: string, text: string): void {
    this.db.prepare(`INSERT INTO desktop_memories VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text,updatedAtMs=excluded.updatedAtMs
      WHERE desktop_memories.characterId=excluded.characterId`).run(id, characterId, text, this.now());
  }

  deleteMemory(characterId: string, id: string): void {
    this.db.prepare("DELETE FROM desktop_memories WHERE characterId=? AND id=?").run(characterId,id);
  }

  searchHistory(characterId: string, conversationId: string, query: string, before: number): Array<MessageView & {ordinal:number}> {
    this.assertScope(characterId, conversationId);
    return (this.db.prepare(`SELECT id,turnId,role,text,revision,status,createdAtMs,ordinal FROM messages
      WHERE conversationId=? AND ordinal<? AND NOT EXISTS(SELECT 1 FROM desktop_hidden_message h WHERE h.id=messages.id) AND (?='' OR instr(lower(text),lower(?))>0)
      ORDER BY ordinal DESC LIMIT 50`).all(conversationId,before,query,query) as unknown as Array<MessageView & {ordinal:number}>).reverse().map(row=>({...row}));
  }

  private migrate(): void {
    this.transaction(() => {
      const first = {version:1,checksum:hash(initialMigration)};
      const second = {version:2,checksum:hash(conversationHistoryMigration)};
      const third = {version:3,checksum:hash(providerConnectionsMigration)};
      let version=0;
      const known = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='schema_migrations' AND type='table'").get();
      if (known) {
        const revisions = JSON.stringify(this.db.prepare("SELECT version,checksum FROM schema_migrations ORDER BY version").all());
        if (revisions === JSON.stringify([first,second,third])) return;
        if (revisions === JSON.stringify([first,second]))version=2;
        else if (revisions === JSON.stringify([first]))version=1;
        else throw new Error("Unsupported storage schema or migration checksum");
      } else {
        if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) {
          throw new Error("Storage has no recognized schema");
        }
        this.db.exec(initialMigration);
        this.db.prepare("INSERT INTO schema_migrations VALUES (1, ?)").run(first.checksum);
      }
      if(version<2){
        this.db.exec(conversationHistoryMigration);
        this.db.prepare("INSERT INTO schema_migrations VALUES (2, ?)").run(second.checksum);
      }
      this.db.exec(providerConnectionsMigration);
      this.db.prepare("INSERT INTO schema_migrations VALUES (3, ?)").run(third.checksum);
      this.options.beforeCommit?.("migration");
    })();
  }

  lastCharacter(): string | undefined {
    const row=this.db.prepare("SELECT characterId FROM desktop_current_character WHERE slot=1").get();
    return typeof row?.characterId==="string"?row.characterId:undefined;
  }

  lastConversation(characterId:string): string | undefined {
    const row=this.db.prepare(`SELECT id FROM conversations WHERE characterId=? ORDER BY
      id=(SELECT conversationId FROM desktop_last_conversation WHERE characterId=?) DESC,
      archivedAtMs IS NULL DESC, updatedAtMs DESC, id DESC LIMIT 1`).get(characterId,characterId);
    return typeof row?.id==="string"?row.id:undefined;
  }

  selectConversation(characterId:string,conversationId:string):void {
    this.transaction(()=>this.rememberConversation(characterId,conversationId))();
  }

  private rememberConversation(characterId:string,conversationId:string):void {
    this.assertScope(characterId,conversationId);
    this.db.prepare(`INSERT INTO desktop_last_conversation VALUES (?,?)
      ON CONFLICT(characterId) DO UPDATE SET conversationId=excluded.conversationId`).run(characterId,conversationId);
    this.db.prepare(`INSERT INTO desktop_current_character VALUES (1,?)
      ON CONFLICT(slot) DO UPDATE SET characterId=excluded.characterId`).run(characterId);
  }

  listConversations(characterId:string,query=""):ConversationEntry[] {
    return this.db.prepare(`SELECT v.id,v.title,v.archivedAtMs FROM conversations v
      WHERE v.characterId=? AND (?='' OR instr(lower(v.title),lower(?))>0 OR EXISTS(
        SELECT 1 FROM messages m WHERE m.conversationId=v.id
          AND NOT EXISTS(SELECT 1 FROM desktop_hidden_message h WHERE h.id=m.id)
          AND instr(lower(m.text),lower(?))>0))
      ORDER BY v.updatedAtMs DESC,v.id DESC LIMIT 100`).all(characterId,query,query,query)
      .map(row=>({id:String(row.id),title:String(row.title),archived:row.archivedAtMs!==null}));
  }

  private insertConversation(characterId:string,channelId:string):string {
    const id=randomUUID(),now=this.now();
    this.db.prepare("INSERT INTO conversations VALUES (?,?,?,?,?,?,NULL)")
      .run(id,characterId,channelId,"New Conversation",now,now);
    return id;
  }

  newConversation(characterId:string,previousId:string):string {
    return this.transaction(()=>{
      this.assertScope(characterId,previousId);
      const row=this.db.prepare("SELECT channelId FROM conversations WHERE id=?").get(previousId)!;
      this.db.prepare("UPDATE conversations SET archivedAtMs=coalesce(archivedAtMs,?) WHERE id=?").run(this.now(),previousId);
      const id=this.insertConversation(characterId,String(row.channelId));
      this.rememberConversation(characterId,id);
      return id;
    })();
  }

  deleteConversation(characterId:string,conversationId:string):string {
    return this.transaction(()=>{
      this.assertScope(characterId,conversationId);
      const row=this.db.prepare("SELECT channelId FROM conversations WHERE id=?").get(conversationId)!;
      this.db.prepare("DELETE FROM desktop_episodes WHERE characterId=? AND conversationId=? AND id IN (SELECT id FROM desktop_auto_episode)")
        .run(characterId,conversationId);
      this.db.prepare("DELETE FROM conversations WHERE id=?").run(conversationId);
      const next=this.lastConversation(characterId)??this.insertConversation(characterId,String(row.channelId));
      this.rememberConversation(characterId,next);
      return next;
    })();
  }

  messageForRevision(characterId:string,conversationId:string,messageId:string,expectedRevision:number):HistoryRow {
    this.assertScope(characterId,conversationId);
    const row=this.db.prepare(`SELECT id,turnId,role,text,revision,status,createdAtMs,ordinal FROM messages
      WHERE conversationId=? AND id=? AND NOT EXISTS(SELECT 1 FROM desktop_hidden_message h WHERE h.id=messages.id)`)
      .get(conversationId,messageId) as unknown as HistoryRow|undefined;
    if(!row||row.revision!==expectedRevision||row.status==="streaming") throw new StorageConflict("Message changed. Refresh and try again.");
    return row;
  }

  revisionInput(characterId:string,conversationId:string,messageId:string,revision:number,text:string|null):string {
    const selected=this.messageForRevision(characterId,conversationId,messageId,revision);
    if(selected.role==="user"&&text!==null)return text;
    return String(this.db.prepare("SELECT text FROM messages WHERE turnId=? AND role='user'").get(selected.turnId)!.text);
  }

  revise(input:{characterId:string;conversationId:string;messageId:string;expectedRevision:number;
    text:string|null;editId:string;frozenContext:JsonValue;episodeText?:string|undefined}):{turnId:string;user:HistoryRow;assistant:HistoryRow;generate:boolean} {
    return this.transaction(()=>{
      const selected=this.messageForRevision(input.characterId,input.conversationId,input.messageId,input.expectedRevision);
      if(input.text!==null&&(!input.text.isWellFormed()||!input.text.trim()||input.text.length>16000)) throw new StorageConflict("Enter editable text.");
      const user=this.db.prepare("SELECT * FROM messages WHERE turnId=? AND role='user'").get(selected.turnId) as unknown as HistoryRow;
      const ass=this.assistant(selected.turnId);
      const generate=input.text===null||selected.role==="user";
      const now=this.now();
      // Copy the superseded version and effective tail before changing either.
      const start=input.text!==null?selected.ordinal:user.ordinal+1;
      this.db.prepare(`INSERT INTO desktop_archived_message
        SELECT conversationId,?,id,ordinal,role,text,revision,status,? FROM messages
        WHERE conversationId=? AND ordinal>=? AND NOT EXISTS(SELECT 1 FROM desktop_hidden_message h WHERE h.id=messages.id)`)
        .run(input.editId,now,input.conversationId,start);
      this.db.prepare(`INSERT OR IGNORE INTO desktop_hidden_message
        SELECT id FROM messages WHERE conversationId=? AND ordinal>?`).run(input.conversationId,user.ordinal+1);
      if(input.text!==null)this.db.prepare("UPDATE messages SET text=?,revision=revision+1,status='complete' WHERE id=?")
        .run(input.text,selected.id);
      if(selected.role==="user"&&input.text!==null)
        this.captureEpisode(input.characterId,input.conversationId,user.id,user.revision+1,input.episodeText);
      if(generate){
        this.db.prepare("UPDATE turns SET state='accepted',routeSnapshotJson=?,reason=NULL,finishedAtMs=NULL WHERE id=?")
          .run(JSON.stringify(input.frozenContext),selected.turnId);
        this.db.prepare("UPDATE messages SET text='',revision=revision+1,status='streaming' WHERE id=?").run(ass.id);
      }else{
        this.db.prepare("UPDATE turns SET state='completed',reason=NULL,finishedAtMs=? WHERE id=?").run(now,selected.turnId);
      }
      this.touch(input.conversationId,now);
      this.event(input.conversationId,"conversation.revised",{messageId:selected.id,editId:input.editId},now);
      const pair=this.db.prepare("SELECT * FROM messages WHERE turnId=? ORDER BY ordinal").all(selected.turnId) as unknown as [HistoryRow,HistoryRow];
      return {turnId:selected.turnId,user:pair[0],assistant:pair[1],generate};
    })();
  }

  archivedMessages(characterId:string,conversationId:string,before:number) {
    this.assertScope(characterId,conversationId);
    return this.db.prepare(`SELECT rowid AS cursor, editId,messageId,role,text,revision,archivedAtMs
      FROM desktop_archived_message WHERE conversationId=? AND rowid<? ORDER BY rowid DESC LIMIT 25`)
      .all(conversationId,before).map(row=>({cursor:Number(row.cursor),editId:String(row.editId),messageId:String(row.messageId),
        role:String(row.role),text:String(row.text),revision:Number(row.revision),archivedAtMs:Number(row.archivedAtMs)}));
  }

  seed(profile: CharacterProfile, conversation: { id: string; channelId: string; title: string }): void {
    this.transaction(() => {
      const now = this.now();
      this.db.prepare("INSERT INTO characters VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO NOTHING")
        .run(profile.id, profile.revision, profile.name, JSON.stringify(profile), profile.avatarId, profile.voiceBindingId, now, now);
      this.db.prepare("INSERT INTO channels VALUES (?) ON CONFLICT(id) DO NOTHING").run(conversation.channelId);
      this.db.prepare("INSERT INTO conversations VALUES (?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO NOTHING")
        .run(conversation.id, profile.id, conversation.channelId, conversation.title, now, now);
    })();
  }

  private assertScope(characterId: string, conversationId: string): void {
    const row = this.db.prepare(`
      SELECT 1 FROM conversations v JOIN characters c ON v.characterId = c.id
      WHERE v.id = ? AND c.id = ? AND c.deletedAtMs IS NULL
    `).get(conversationId, characterId);
    if (!row) throw new StorageConflict("Conversation is unavailable in this character scope");
  }

  accept(input: Submission): Acceptance & { duplicate: boolean } {
    return this.transaction(() => {
      this.assertScope(input.characterId, input.conversationId);
      const digest = hash(JSON.stringify([input.characterId, input.conversationId, input.clientInputId, input.source, input.text,...(input.attachment?[input.attachment]:[])]));
      const receipt = this.db.prepare("SELECT digest, resultJson FROM command_receipts WHERE commandId = ?")
        .get(input.commandId) as { digest: string; resultJson: string } | undefined;
      if (receipt) {
        if (receipt.digest !== digest) throw new StorageConflict("Command ID has a different payload");
        return { ...JSON.parse(receipt.resultJson) as Acceptance, duplicate: true };
      }
      if (!input.text.isWellFormed() || input.text.length > 16000 || !input.text.trim()) throw new RangeError("Invalid input text");
      const now = this.now();
      const result = { turnId: randomUUID(), messageId: randomUUID(), assistantMessageId: randomUUID() };
      this.db.prepare("INSERT INTO turns VALUES (?, ?, ?, 'accepted', ?, NULL, ?, NULL)")
        .run(result.turnId, input.conversationId, input.commandId, JSON.stringify(input.frozenContext), now);
      const ordinal = (this.db.prepare("SELECT coalesce(max(ordinal), 0) AS value FROM messages WHERE conversationId = ?")
        .get(input.conversationId) as { value: number }).value;
      if(ordinal===0)this.db.prepare("UPDATE conversations SET title=? WHERE id=? AND title='New Conversation'")
        .run(Array.from(input.text.trim().replace(/\s+/g," ")).slice(0,54).join(""),input.conversationId);
      const insert = this.db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)");
      insert.run(result.messageId, input.conversationId, result.turnId, ordinal + 1, "user", input.text, "complete", now);
      insert.run(result.assistantMessageId, input.conversationId, result.turnId, ordinal + 2, "assistant", "", "streaming", now);
      this.captureEpisode(input.characterId,input.conversationId,result.messageId,1,input.episodeText);
      if(input.attachment)this.db.prepare("INSERT INTO desktop_text_attachments VALUES (?,?,?)")
        .run(result.messageId,input.attachment.name,input.attachment.content);
      this.db.prepare("INSERT INTO command_receipts VALUES (?, ?, ?)").run(input.commandId, digest, JSON.stringify(result));
      this.touch(input.conversationId, now);
      this.event(input.conversationId, "turn.accepted", result, now);
      this.options.beforeCommit?.("accept");
      return { ...result, duplicate: false };
    })();
  }

  checkpoint(turnId: string, expectedRevision: number, delta: string): MessageView {
    return this.transaction(() => {
      const message = this.assistant(turnId);
      if (message.status !== "streaming" || message.revision !== expectedRevision) {
        throw new StorageConflict("Assistant revision has changed");
      }
      if (!delta || !delta.isWellFormed() || message.text.length + delta.length > 32768) throw new RangeError("Invalid assistant delta");
      this.db.prepare("UPDATE turns SET state = 'running' WHERE id = ? AND state = 'accepted'").run(turnId);
      const now = this.now();
      const revision = message.revision + 1;
      this.db.prepare("UPDATE messages SET text = ?, revision = ? WHERE id = ?").run(message.text + delta, revision, message.id);
      this.event(message.conversationId, "message.checkpoint", { messageId: message.id, revision, delta }, now);
      this.touch(message.conversationId, now);
      this.options.beforeCommit?.("checkpoint");
      return { id: message.id, turnId, role: message.role, status: message.status, createdAtMs: message.createdAtMs, text: message.text + delta, revision };
    })();
  }

  finish(turnId: string, state: "completed" | "cancelled" | "failed", reason: string | null = null): void {
    this.transaction(() => this.finishTurn(turnId, state, reason))();
  }

  private finishTurn(turnId: string, state: "completed" | "cancelled" | "failed", reason: string | null): void {
    const message = this.assistant(turnId);
    const now = this.now();
    const result = this.db.prepare("UPDATE turns SET state = ?, reason = ?, finishedAtMs = ? WHERE id = ? AND state IN ('accepted', 'running')")
      .run(state, reason, now, turnId);
    if (!result.changes) return;
    const status = { completed: "complete", cancelled: "interrupted", failed: "failed" }[state];
    this.db.prepare("UPDATE messages SET status = ?, revision = revision + 1 WHERE id = ? AND status = 'streaming'").run(status, message.id);
    this.event(message.conversationId, "turn.finished", { turnId, state, reason }, now);
    this.touch(message.conversationId, now);
  }

  private recover(): void {
    this.transaction(() => {
      const active = this.db.prepare("SELECT id FROM turns WHERE state IN ('accepted', 'running')").all() as { id: string }[];
      for (const { id } of active) this.finishTurn(id, "cancelled", "process_restart");
    })();
  }

  private assistant(turnId: string): MessageView & { conversationId: string } {
    const row = this.db.prepare("SELECT * FROM messages WHERE turnId = ? AND role = 'assistant'").get(turnId);
    if (!row) throw new StorageConflict("Turn is unavailable");
    return row as unknown as MessageView & { conversationId: string };
  }

  attachment(turnId:string):TextAttachment|undefined {
    const row=this.db.prepare(`SELECT a.name,a.content FROM desktop_text_attachments a JOIN messages m ON m.id=a.messageId
      WHERE m.turnId=? AND m.role='user'`).get(turnId);
    return row?{name:String(row.name),content:String(row.content)}:undefined;
  }

  priorMessages(characterId:string,conversationId:string,currentMessageId:string):Array<{role:"user"|"assistant";text:string;partial:boolean}> {
    this.assertScope(characterId,conversationId);
    return (this.db.prepare(`SELECT role,text,status FROM messages
      WHERE conversationId=? AND ordinal < (SELECT ordinal FROM messages WHERE conversationId=? AND id=?)
        AND NOT EXISTS(SELECT 1 FROM desktop_hidden_message h WHERE h.id=messages.id)
      ORDER BY ordinal ASC`).all(conversationId,conversationId,currentMessageId) as unknown as
        Array<{role:"user"|"assistant";text:string;status:string}>)
      .map(row=>({role:row.role,text:row.text,partial:row.status!=="complete"}));
  }

  history(characterId: string, conversationId: string, limit = 50, beforeOrdinal = Number.MAX_SAFE_INTEGER): Array<MessageView & { ordinal: number }> {
    this.assertScope(characterId, conversationId);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(beforeOrdinal) || beforeOrdinal < 1) {
      throw new RangeError("Invalid history page");
    }
    return (this.db.prepare(`
      SELECT id, turnId, role, text, revision, status, createdAtMs, ordinal,
        (SELECT name FROM desktop_text_attachments a WHERE a.messageId=messages.id) AS attachmentName
        FROM messages
      WHERE conversationId = ? AND ordinal < ? AND NOT EXISTS(SELECT 1 FROM desktop_hidden_message h WHERE h.id=messages.id) ORDER BY ordinal DESC LIMIT ?
    `).all(conversationId, beforeOrdinal, limit) as unknown as Array<MessageView & { ordinal: number }>).reverse().map(({attachmentName,...row}) => attachmentName?{...row,attachmentName}:row);
  }

  events(afterSeq = 0): Array<{ seq: number; kind: string; payload: string }> {
    return this.db.prepare("SELECT seq, kind, payload FROM domain_events WHERE seq > ? ORDER BY seq LIMIT 100")
      .all(afterSeq) as Array<{ seq: number; kind: string; payload: string }>;
  }

  private touch(conversationId: string, now: number): void {
    this.db.prepare("UPDATE conversations SET updatedAtMs = ? WHERE id = ?").run(now, conversationId);
  }

  private event(conversationId: string, kind: string, payload: JsonValue, now: number): void {
    this.db.prepare("INSERT INTO domain_events (conversationId, kind, payload, createdAtMs) VALUES (?, ?, ?, ?)")
      .run(conversationId, kind, JSON.stringify(payload), now);
  }

  async backup(path: string): Promise<void> {
    await backup(this.db, path);
  }

  close(): void {
    this.db.close();
  }
}
