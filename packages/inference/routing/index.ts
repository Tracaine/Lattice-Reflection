/** Standalone, offline route selection. The caller stores the returned snapshot with its turn. */
import { randomUUID } from "node:crypto";
import type { Id, Role } from "../../contracts/common";
import type { ModelProfile, ProviderConnection, ResolvedBinding, RouteBinding, BindingScope, ModelBinding } from "../../contracts/inference";

export interface RouteCatalog {
  connections: readonly ProviderConnection[];
  modelProfiles: readonly ModelProfile[];
  routeBindings: readonly RouteBinding[];
}

export interface RouteRequirements {
  output?: "text" | "json_object" | "json_schema";
  streaming?: boolean;
  instructionRole?: "system" | "developer";
}

export class RouteConfigurationError extends Error {
  readonly name = "RouteConfigurationError";
  constructor(readonly code: "missing_route" | "ambiguous_route" | "invalid_route" | "disabled_route" | "unsupported_capability", message: string) {
    super(message);
  }
}

function fail(code: RouteConfigurationError["code"], message: string): never {
  throw new RouteConfigurationError(code, message);
}

function priority(scope: BindingScope, characterId: Id, channelId: Id): number {
  switch (scope.kind) {
    case "character_channel": return scope.characterId === characterId && scope.channelId === channelId ? 4 : 0;
    case "character": return scope.characterId === characterId ? 3 : 0;
    case "channel": return scope.channelId === channelId ? 2 : 0;
    case "application": return 1;
    default: return 0;
  }
}

function unique<T extends { id: Id }>(items: readonly T[], id: Id, label: string): T {
  const matches = items.filter(item => item.id === id);
  if (matches.length !== 1) fail("invalid_route", `Selected ${label} is missing or duplicated.`);
  return matches[0]!;
}

function positiveInteger(n: number): boolean { return Number.isSafeInteger(n) && n > 0; }

function validateModel(binding: ModelBinding, profile: ModelProfile, connection: ProviderConnection, requirements: RouteRequirements): void {
  const c = profile.capabilities;
  if (!connection.enabled || !positiveInteger(connection.revision) || !positiveInteger(profile.revision) ||
      !profile.modelId?.trim() || !c || c.text !== true || !positiveInteger(c.contextWindowTokens) ||
      !positiveInteger(c.outputTokenLimit) || !positiveInteger(binding.maxOutputTokens) ||
      binding.maxOutputTokens > c.outputTokenLimit || binding.maxOutputTokens > c.contextWindowTokens ||
      !["system", "developer"].includes(c.instructionRole) || !["none", "json_object", "json_schema"].includes(c.structuredOutput) ||
      !["reported", "optional", "unavailable"].includes(c.usage) || typeof c.streaming !== "boolean" ||
      typeof c.supportsTemperature !== "boolean" || typeof c.supportsTopP !== "boolean" ||
      !["mock", "openai-chat", "openrouter-chat", "lmstudio-chat", "custom-chat"].includes(connection.kind) ||
      (connection.kind === "mock" ? connection.baseUrl !== null || connection.auth?.kind !== "none" : !connection.baseUrl?.trim()) ||
      !["none", "bearer"].includes(connection.auth?.kind) ||
      (connection.auth.kind === "bearer" && !connection.auth.secretRef?.trim())) {
    fail("invalid_route", "Selected model profile or connection is invalid or unavailable.");
  }
  if (binding.temperature !== undefined && (!c.supportsTemperature || !Number.isFinite(binding.temperature) || binding.temperature < 0 || binding.temperature > 2))
    fail("unsupported_capability", "Selected model does not support the requested temperature.");
  if (binding.topP !== undefined && (!c.supportsTopP || !Number.isFinite(binding.topP) || binding.topP < 0 || binding.topP > 1))
    fail("unsupported_capability", "Selected model does not support the requested topP.");
  if (requirements.streaming === true && !c.streaming) fail("unsupported_capability", "Selected model does not support streaming.");
  if (requirements.instructionRole && requirements.instructionRole !== c.instructionRole)
    fail("unsupported_capability", "Selected model does not support the requested instruction role.");
  if (requirements.output && requirements.output !== "text" &&
      (c.structuredOutput === "none" || (requirements.output === "json_schema" && c.structuredOutput !== "json_schema")))
    fail("unsupported_capability", "Selected model does not support the requested structured output.");
  // Adapter-specific option allowlists are not available in the standalone resolver.
  // Reject unknown options here; a future adapter validator can explicitly admit them.
  if (!profile.adapterOptions || Object.keys(profile.adapterOptions).length)
    fail("invalid_route", "Selected profile has unvalidated adapter options.");
}

function freezeTree<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

/** Resolves one complete winning binding; never tries a lower scope after a winner fails. */
export function resolveRoute(
  catalog: RouteCatalog, role: Role, characterId: Id, channelId: Id,
  requirements: RouteRequirements = {},
  identity: { selectionId?: Id; resolvedAtMs?: number } = {},
): ResolvedBinding | { mode: "rules" } | { mode: "disabled" } {
  if (!["dialogue", "director", "memory"].includes(role) || !characterId || !channelId)
    fail("invalid_route", "A valid role, character, and channel are required.");
  const candidates = catalog.routeBindings.map(route => ({ route, rank: route.role === role && route.scope ? priority(route.scope, characterId, channelId) : 0 }))
    .filter(candidate => candidate.rank > 0);
  const highest = Math.max(0, ...candidates.map(candidate => candidate.rank));
  const winners = candidates.filter(candidate => candidate.rank === highest);
  if (winners.length > 1) fail("ambiguous_route", "Multiple bindings match the winning scope and role.");
  const winner = winners[0]?.route;
  if (!winner) {
    if (role === "director") return freezeTree({ mode: "rules" as const });
    if (role === "memory") return freezeTree({ mode: "disabled" as const });
    fail("missing_route", "No dialogue route is configured.");
  }
  if (!winner.id || !positiveInteger(winner.revision) || !winner.binding) fail("invalid_route", "Selected binding is invalid.");
  if (winner.binding.mode === "disabled") {
    if (role !== "memory") fail("disabled_route", `Selected ${role} route is disabled.`);
    return freezeTree({ mode: "disabled" as const });
  }
  if (winner.binding.mode === "rules") {
    if (role !== "director") fail("invalid_route", `Selected ${role} route cannot use rules.`);
    return freezeTree({ mode: "rules" as const });
  }
  if (winner.binding.mode !== "model" || !winner.binding.profileId)
    fail("invalid_route", "Selected binding has no valid model.");
  const profile = unique(catalog.modelProfiles, winner.binding.profileId, "profile");
  const connection = unique(catalog.connections, profile.connectionId, "connection");
  validateModel(winner.binding, profile, connection, requirements);
  // Copy before freezing: editing the settings objects cannot mutate an active turn.
  return freezeTree({
    selectionId: identity.selectionId ?? randomUUID(), role, sourceScope: structuredClone(winner.scope),
    sourceRouteId: winner.id, sourceRouteRevision: winner.revision,
    connection: structuredClone(connection), profile: structuredClone(profile),
    parameters: structuredClone(winner.binding), resolvedAtMs: identity.resolvedAtMs ?? Date.now(),
  });
}
