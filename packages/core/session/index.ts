import { randomUUID } from "node:crypto";
import type { CompanionEvent, EventBodies, Snapshot } from "../../contracts/companion";
import type { DesiredVisual, VisualReport } from "../../contracts/avatar-speech";
import type { SessionBackend } from "../../contracts/backend";
import type { ResolvedBinding } from "../../contracts/inference";
import { matchesActiveScope, parseCommand, parseVisualRendererReport } from "../../contracts/validation";
import { CompanionStore } from "../../storage";
import { builtinMock } from "../../session-backends/builtin";

import { extractEpisode, isFictionalTurn, recallEpisodes } from "../memory";
import { Director } from "../director";
import { mockChannel } from "../../channels/mock";

type SessionScope = { characterId: string; conversationId: string; channelId: string; avatarId: string };

export class MockSession {
  readonly sessionId = randomUUID();
  private seq = 0;
  private busy = false;
  private pendingSelection: {scope: SessionScope; onSelected: (() => void) | undefined} | null = null;
  private epoch = 1;
  private active: {turnId:string; messageId:string; controller:AbortController} | null = null;
  private director: Director;
  private visual: DesiredVisual;
  private actualVisual: VisualReport | null = null;
  private reportSeq = -1;
  private disconnected = false;
  private expiry: ReturnType<typeof setTimeout> | undefined;
  private visualCommands = new Set<string>();
  private captureId: string | null = null;
  private simulatedTurn: string | null = null;
  get running() { return this.busy; }
  get selected() { return this.scope.characterId; }
  get conversationId() { return this.scope.conversationId; }

  private refreshVisual(emit: boolean, turnId: string | null = null) {
    if (this.disconnected) return;
    const next = this.director.snapshot();
    const changed = next.revision !== this.visual.revision;
    this.visual = next;
    clearTimeout(this.expiry);
    const ttls = [next.activity.ttlMs, next.emotion.ttlMs, next.gesture?.ttlMs ?? 0].filter(n => n > 0);
    if (ttls.length) {
      this.expiry = setTimeout(() => this.refreshVisual(true), Math.min(...ttls));
      this.expiry.unref();
    }
    if (changed) {
      this.actualVisual = null;
      if (emit) this.emit("visual.desired", next, turnId);
    }
  }

  private posture(base: DesiredVisual["base"], turnId: string | null = null) {
    this.director.setThinking(base === "thinking");
    this.refreshVisual(true, turnId);
  }

  private resetPresentation(reason: "switch" | "interrupt") {
    clearTimeout(this.expiry);
    this.epoch++;
    this.director = new Director(this.scope.characterId, this.epoch, () => performance.now());
    this.visual = this.director.snapshot();
    this.actualVisual = null;
    this.reportSeq = -1;
    this.visualCommands.clear();
    this.captureId = null;
    this.simulatedTurn = null;
    this.emit("presentation.reset", { epoch: this.epoch, reason, desiredVisual: this.visual }, this.active?.turnId);
  }

  visualReport(value: unknown) {
    let report;
    try { report = parseVisualRendererReport(value); } catch { return; }
    if (report.sessionId !== this.sessionId || report.characterId !== this.scope.characterId ||
        report.epoch !== this.epoch || report.reportSeq <= this.reportSeq ||
        report.body.appliedRevision !== this.visual.revision) return;
    this.reportSeq = report.reportSeq;
    this.actualVisual = report.body;
  }

  simulateChannel(kind: "connected" | "incoming" | "reply_processing" | "reply_sent") {
    if (kind === "incoming" || (kind === "reply_processing" && !this.simulatedTurn)) this.simulatedTurn = randomUUID();
    if (kind === "reply_sent" && !this.simulatedTurn) return;
    mockChannel(this.scope.characterId, () => performance.now(), event => this.director.channel(event))(
      kind, this.simulatedTurn ?? "presence");
    if (kind === "reply_sent") this.simulatedTurn = null;
    this.refreshVisual(true);
  }

  disconnect() { this.disconnected = true; clearTimeout(this.expiry); this.active?.controller.abort(); }

  select(scope: SessionScope, onSelected?: () => void) {
    if (this.busy) {
      this.pendingSelection = {scope, onSelected};
      if (this.active && !this.active.controller.signal.aborted) {
        this.active.controller.abort();
        this.resetPresentation("interrupt");
      }
      return;
    }
    if (scope.characterId !== this.scope.characterId || scope.conversationId !== this.scope.conversationId) {
      this.scope = scope;
      this.resetPresentation("switch");
      this.snapshot();
    }
    onSelected?.();
  }

  constructor(
    private readonly store: CompanionStore,
    private scope: SessionScope,
    private readonly binding: ResolvedBinding,
    private readonly send: (event: CompanionEvent) => void,
    private readonly pickBackend?: (characterId: string) => { backend: SessionBackend; modelId?: string; selection?: ResolvedBinding; historyMessages?:number; externalConnection?:{id:string;revision:number} },
    private readonly externalMedia?: (phase: {
      turnId:string; epoch:number; audio:import("../../contracts/avatar-speech").SpeechProviderEvent
    }) => void,
  ) {
    this.director = new Director(scope.characterId, this.epoch, () => performance.now());
    this.visual = this.director.snapshot();
  }

  private emit<K extends keyof EventBodies>(kind: K, body: EventBodies[K], turnId: string | null = null) {
    this.send({
      protocol: "companion", version: 1, sessionId: this.sessionId, eventId: randomUUID(),
      eventSeq: ++this.seq, epoch: this.epoch, characterId: this.scope.characterId,
      conversationId: this.scope.conversationId, turnId, kind, body,
    } as CompanionEvent);
  }

  snapshot() {
    this.refreshVisual(false);
    const { characterId, conversationId, avatarId, channelId } = this.scope;
    const transcriptTail = this.store.history(characterId, conversationId).map(({ ordinal: _, ...message }) => message);
    const body: Snapshot = {
      epoch: this.epoch, characterId, conversationId, avatarId, channelId, state: "ready",
      activeTurn: this.active ? {turnId:this.active.turnId,messageId:this.active.messageId,state:this.active.controller.signal.aborted ? "cancelling" : "running"} : null,
      transcriptTail, desiredVisual: this.visual, actualVisual: this.actualVisual,
      audio: { muted: false, volume: 1, replay: false },
    };
    while (transcriptTail.reduce((total, message) => total + message.text.length, 0) > 48000 ||
      new TextEncoder().encode(JSON.stringify(body)).byteLength > 260000) transcriptTail.shift();
    this.emit("state.snapshot", body);
  }

  async receive(value: unknown) {
    let command;
    try {
      command = parseCommand(value);
    } catch {
      return;
    }
    if (command.sessionId !== this.sessionId) return;
    if (command.kind === "sync.request") {
      this.snapshot();
      return;
    }
    const reject = (code: "busy" | "stale_epoch" | "unsupported_capability" | "storage_failed" | "conflict", message: string) =>
      this.emit("command.result", {
        commandId: command.commandId, status: "rejected", effect: "noop",
        turnId: null, messageId: null, error: { code, message, retryable: code === "busy", diagnosticId: randomUUID() },
      });
    if (!matchesActiveScope(command, { ...this.scope, sessionId: this.sessionId, epoch: this.epoch })) {
      return reject("stale_epoch", "The active conversation changed.");
    }
    if (command.kind === "turn.interrupt") {
      this.active?.controller.abort();
      this.resetPresentation("interrupt");
      return;
    }
    if (command.kind === "visual.set_manual" || command.kind === "input.capture") {
      if (this.visualCommands.has(command.commandId) || this.visualCommands.size >= 4096) return;
      this.visualCommands.add(command.commandId);
      if (command.kind === "visual.set_manual") {
        this.director.setManual(command.body.activity, command.body.durationMs);
      } else if (command.body.action === "start" && !this.captureId) {
        this.captureId = command.body.captureId;
        this.director.setLocalInput(true);
      } else if (command.body.action !== "start" && this.captureId === command.body.captureId) {
        this.captureId = null;
        this.director.setLocalInput(false);
      }
      this.refreshVisual(true);
      this.emit("command.result", { commandId: command.commandId, status: "accepted",
        effect: "scheduled", turnId: null, messageId: null, error: null });
      return;
    }
    if (command.kind !== "input.submit" && command.kind !== "input.revise") return reject("unsupported_capability", "Command unavailable in this desktop build.");
    if (this.busy) return reject("busy", "Wait for the current reply.");
    const { characterId, conversationId, channelId } = this.scope;

    this.busy = true;
    let turnId: string | null = null;
    const controller = new AbortController();
    try {
      const text = command.kind==="input.submit"?command.body.text:
        this.store.revisionInput(characterId,conversationId,command.body.messageId,command.body.expectedRevision,command.body.text);
      const profile = this.store.getProfile(characterId);
      const picked = this.pickBackend?.(characterId);
      const backend = picked?.backend ?? builtinMock(this.binding);
      const selection = picked?.selection ?? this.binding;
      const capabilities = backend.capabilities();
      const selectedMessage=command.kind==="input.revise"
        ? this.store.messageForRevision(characterId,conversationId,command.body.messageId,command.body.expectedRevision) : null;
      const attachment=command.kind==="input.submit"?command.body.attachment:
        selectedMessage?this.store.attachment(selectedMessage.turnId):undefined;
      if(attachment&&!capabilities.textAttachments&&(command.kind==="input.submit"||command.body.text===null||selectedMessage?.role==="user")){
        return reject("unsupported_capability","Text files need a direct model connection. This route does not send attached files.");
      }
      const localContext=capabilities.contextOwner==="companion";
      const automaticEpisodes=localContext&&this.store.automaticEpisodesEnabled(characterId,conversationId);
      const recentUserText=automaticEpisodes
        ? (selectedMessage?this.store.priorMessages(characterId,conversationId,selectedMessage.id):
          this.store.history(characterId,conversationId,24)).filter(message=>message.role==="user").slice(-12) : [];
      const fictionalTurn=isFictionalTurn(text)||recentUserText.some(message=>isFictionalTurn(message.text));
      const episodeText=automaticEpisodes&&!fictionalTurn&&!attachment?extractEpisode(text):undefined;
      const memories = localContext ? this.store.memories(characterId) : [];
      // Rank reviewed notes lexically; an empty match deliberately sends no memories.
      const tokens = new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
      const relevant = memories.map(m => ({m, score: new Set((m.text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(t => tokens.has(t))).size}))
        .filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,5).map(x=>x.m);
      const frozenContext = picked?.externalConnection ? {
        contextOwner: "external", connectionId: picked.externalConnection.id,
        connectionRevision:picked.externalConnection.revision, profileRevision:profile.revision,
      } : { modelId: picked?.modelId ?? selection.profile.modelId, selectionId: selection.selectionId,
        routeRevision: selection.sourceRouteRevision, routeId: selection.sourceRouteId,
        connectionRevision: selection.connection.revision,connectionId:selection.connection.id,
        maxOutputTokens:selection.parameters.maxOutputTokens,contextWindowTokens:selection.profile.capabilities.contextWindowTokens,
        historyMessages:picked?.historyMessages??20,temperature:selection.parameters.temperature??null,memoryIds: relevant.map(m=>m.id), profileRevision: profile.revision };
      let messageId:string,assistantMessageId:string,revision=1;

      if(command.kind==="input.revise"){
        const edited=this.store.revise({characterId,conversationId,...command.body,editId:command.commandId,frozenContext,episodeText});
        messageId=edited.user.id;
        assistantMessageId=edited.assistant.id;
        revision=edited.assistant.revision;
        this.emit("command.result",{commandId:command.commandId,status:"accepted",effect:"committed",
          turnId:edited.turnId,messageId:command.body.messageId,error:null},edited.turnId);
        this.resetPresentation("interrupt");
        if(!edited.generate){this.snapshot();return;}
        turnId=edited.turnId;
        this.active={turnId,messageId:assistantMessageId,controller};
        this.posture("thinking",turnId);
        // Snapshots replace the visible tail instead of adding a duplicate turn on edit.
        this.snapshot();
      }else{
        const accepted=this.store.accept({characterId,conversationId,commandId:command.commandId,...command.body,frozenContext,episodeText});
        this.emit("command.result",{commandId:command.commandId,status:"accepted",effect:"committed",
          turnId:accepted.turnId,messageId:accepted.messageId,error:null},accepted.turnId);
        if(accepted.duplicate)return;
        turnId=accepted.turnId;
        messageId=accepted.messageId;
        assistantMessageId=accepted.assistantMessageId;
        this.active={turnId,messageId:assistantMessageId,controller};
        this.posture("thinking",turnId);
        const userMessage=this.store.history(characterId,conversationId,2).find(message=>message.id===messageId);
        if(!userMessage)throw new Error("Accepted message missing");
        const {ordinal:_,...user}=userMessage;
        this.emit("turn.started",{turnId,userMessage:user,assistantMessageId},turnId);
      }
      const history=capabilities.contextOwner==="companion"
        ? this.store.history(characterId,conversationId,Math.min(100,(picked?.historyMessages??20)+2)) : [];
      const episodes=capabilities.contextOwner==="companion"
        ? recallEpisodes(text,this.store.episodes(characterId,true).filter(e=>e.messageId!==messageId&&(!e.automatic||(automaticEpisodes&&!fictionalTurn)))) : [];
      let offset = 0;
      let outcome: "completed" | "failed" | "cancelled" = "failed";
      let finishKind: "completed" | "limited" | "filtered" = "completed";
      for await (const event of backend.runTurn({
        scope: { characterId, conversationId, channelId, turnId },
        input: { messageId, text, ...(attachment?{attachment}:{}) },
        ...(capabilities.contextOwner==="external" ? {history:this.store.priorMessages(characterId,conversationId,messageId)} : {}),
        context: capabilities.contextOwner==="external" ? null : { instructions: profile.instructions, memories: [...relevant,...episodes.map(({id,text})=>({id,text,kind:"episode" as const}))], history: history
          .filter(message => message.turnId !== turnId)
          .map(message => ({ role: message.role, text: message.text, partial: message.status !== "complete" })) },
      }, controller.signal)) {
        if (controller.signal.aborted) break;
        if (event.kind === "text.delta") {
          const updated = this.store.checkpoint(turnId, revision, event.text);
          this.emit("message.delta", {
            messageId: updated.id, fromRevision: revision, toRevision: updated.revision,
            offsetUtf16: offset, textDelta: event.text,
          }, turnId);
          revision = updated.revision;
          offset = updated.text.length;
        }
        if(event.kind==="response.started"&&event.episodeIds?.length){
          const ids=episodes.filter(episode=>event.episodeIds!.includes(episode.id)).map(episode=>episode.id);
          if(ids.length)this.emit("episode.context",{ids},turnId);
        }
        if(event.kind==="memory.diagnostic"){
          const {kind:_,...counts}=event;
          this.emit("memory.diagnostic",counts,turnId);
        }
        if(event.kind==="audio"&&capabilities.audio==="pcm24_mono") this.externalMedia?.({turnId,epoch:this.epoch,audio:event.event});
        if (event.kind === "response.finished") { outcome = "completed"; finishKind = event.outcome; }
        if (event.kind === "response.failed") this.emit("system.problem", event.error, turnId);
        if (event.kind === "response.cancelled") outcome = "cancelled";
      }
      if (controller.signal.aborted) outcome = "cancelled";
      this.store.finish(turnId, outcome);
      const final = this.store.history(characterId, conversationId, 1)[0];
      if (!final) throw new Error("Final message missing");
      this.emit("message.final", { messageId: final.id, revision: final.revision, text: final.text, status: final.status, outcome: outcome === "cancelled" ? "interrupted" : outcome === "completed" ? finishKind : "failed" }, turnId);
      this.posture("idle",turnId);
      this.emit("turn.finished", { turnId, state: outcome, warnings: [] }, turnId);
    } catch (error) {
      if (turnId === null) {
        reject(error instanceof Error && error.constructor.name === "StorageConflict" ? "conflict" : "storage_failed", error instanceof Error && error.name==="RouteConfigurationError" ? error.message : command.kind==="input.revise"?"Could not revise this message. Refresh and try again.":"Could not save this input.");
      } else {
        try { this.store.finish(turnId, "failed"); } catch { /* Startup recovery preserves committed text. */ }
        this.emit("system.problem", { code: "storage_failed", message: "The turn could not finish.", retryable: false, diagnosticId: randomUUID() }, turnId);
        this.posture("idle",turnId);
        this.emit("turn.finished", { turnId, state: "failed", warnings: [] }, turnId);
      }
    } finally {
      this.active = null;
      this.busy = false;
      const next = this.pendingSelection;
      this.pendingSelection = null;
      if (next && !this.disconnected) this.select(next.scope, next.onSelected);
    }
  }
}
