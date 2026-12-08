import { describe, expect, it } from "vitest";
import seed from "../../examples/mock-configuration.json";
import type { RoleBinding, RouteBinding, ProviderConnection, ModelProfile } from "../../packages/contracts/inference";
import { resolveRoute, RouteConfigurationError } from "../../packages/inference/routing";

const aster = seed.characters[0]!.id;
const rowan = seed.characters[1]!.id;
const desktop = seed.channels[0]!.id;
const telegram = "telegram-channel";
const short = seed.modelProfiles[1]!.id;

function catalog() {
  return structuredClone(seed) as unknown as { connections: ProviderConnection[]; modelProfiles: ModelProfile[]; routeBindings: RouteBinding[] };
}

function route(scope: RouteBinding["scope"], role: RouteBinding["role"], binding: RoleBinding): RouteBinding {
  return { id: `route-${role}-${scope.kind}`, revision: 1, scope, role, binding };
}

const model = (profileId = short): RoleBinding => ({ mode: "model", profileId, maxOutputTokens: 64 });
const select = (data = catalog(), role: RouteBinding["role"] = "dialogue", character = aster, channel = desktop) =>
  resolveRoute(data, role, character, channel, {}, { selectionId: "selection", resolvedAtMs: 123 });

function errorCode(run: () => unknown, code: RouteConfigurationError["code"]) {
  expect(run).toThrow(RouteConfigurationError);
  try { run(); } catch (error) { expect(error).toMatchObject({ code }); }
}

describe("standalone route resolution", () => {
  it("selects a complete binding by character+channel, character, channel, application precedence", () => {
    const data = catalog();
    data.routeBindings = data.routeBindings.filter(x => x.scope.kind !== "character_channel");
    data.routeBindings.push(route({ kind: "channel", channelId: desktop }, "dialogue", model()));
    data.routeBindings.push(route({ kind: "character", characterId: aster }, "dialogue", model()));
    expect(select(data)).toMatchObject({ sourceScope: { kind: "character", characterId: aster }, parameters: { maxOutputTokens: 64 } });
    data.routeBindings.push(route({ kind: "character_channel", characterId: aster, channelId: desktop }, "dialogue", model()));
    expect(select(data)).toMatchObject({ sourceScope: { kind: "character_channel", characterId: aster, channelId: desktop } });
    expect(select(data, "dialogue", aster, telegram)).toMatchObject({ sourceScope: { kind: "character", characterId: aster } });
    expect(select(data, "dialogue", rowan, telegram)).toMatchObject({ sourceScope: { kind: "application" } });
    expect(select(data, "dialogue", rowan, desktop)).toMatchObject({ sourceScope: { kind: "channel", channelId: desktop } });
  });

  it("keeps character and role bindings isolated, including the seeded character override", () => {
    const data = catalog();
    expect(select(data, "dialogue", rowan, desktop)).toMatchObject({ profile: { id: short } });
    expect(select(data, "dialogue", aster, desktop)).toMatchObject({ profile: { id: seed.modelProfiles[0]!.id } });
    expect(select(data, "director", rowan, desktop)).toEqual({ mode: "rules" });
    expect(select(data, "memory", rowan, desktop)).toEqual({ mode: "disabled" });
    data.routeBindings.push(route({ kind: "character", characterId: aster }, "director", model()));
    expect(select(data, "director", aster, desktop)).toMatchObject({ role: "director", profile: { id: short } });
    expect(select(data, "director", rowan, desktop)).toEqual({ mode: "rules" });
  });

  it("never falls through disabled, missing, unavailable, or duplicate winning routes", () => {
    const data = catalog();
    const winning = route({ kind: "character", characterId: aster }, "dialogue", { mode: "disabled" });
    data.routeBindings.push(winning);
    errorCode(() => select(data), "disabled_route");
    winning.binding = model("missing-profile");
    errorCode(() => select(data), "invalid_route");
    winning.binding = model();
    data.connections[0]!.enabled = false;
    errorCode(() => select(data), "invalid_route");
    data.connections[0]!.enabled = true;
    data.routeBindings.push(route({ kind: "character", characterId: aster }, "dialogue", model()));
    errorCode(() => select(data), "ambiguous_route");
  });

  it("enforces role modes and model capabilities before selecting", () => {
    const data = catalog();
    data.routeBindings.push(route({ kind: "character", characterId: aster }, "memory", { mode: "rules" }));
    errorCode(() => select(data, "memory"), "invalid_route");
    const dialogue = data.routeBindings.find(x => x.role === "dialogue" && x.scope.kind === "application")!;
    dialogue.binding = { mode: "rules" };
    errorCode(() => select(data, "dialogue", aster, telegram), "invalid_route");
    dialogue.binding = { mode: "model", profileId: short, maxOutputTokens: 9000 };
    errorCode(() => select(data, "dialogue", aster, telegram), "invalid_route");
    dialogue.binding = { mode: "model", profileId: short, maxOutputTokens: 64, temperature: 0.7 };
    errorCode(() => select(data, "dialogue", aster, telegram), "unsupported_capability");
    dialogue.binding = model();
    data.modelProfiles[1]!.capabilities.streaming = false;
    errorCode(() => resolveRoute(data, "dialogue", aster, telegram, { streaming: true }), "unsupported_capability");
    data.modelProfiles[1]!.capabilities.structuredOutput = "none";
    errorCode(() => resolveRoute(data, "dialogue", aster, telegram, { output: "json_schema" }), "unsupported_capability");
  });

  it("freezes a per-turn copy across subsequent route, profile and connection edits", () => {
    const data = catalog();
    const selected = select(data);
    if (!("profile" in selected)) throw new Error("Expected a model route");
    data.routeBindings.find(x => x.id === selected.sourceRouteId)!.binding = model(short);
    data.modelProfiles[0]!.modelId = "edited-model";
    data.connections[0]!.label = "edited connection";
    expect(selected).toMatchObject({ profile: { modelId: "mock-companion-v1" }, connection: { label: "Offline mock" }, parameters: { maxOutputTokens: 512 }, sourceRouteRevision: 1, selectionId: "selection", resolvedAtMs: 123 });
    expect(Object.isFrozen(selected.profile.capabilities)).toBe(true);
    expect(Object.isFrozen(selected.parameters)).toBe(true);
    expect(select(data)).toMatchObject({ profile: { id: short } });
  });
});
