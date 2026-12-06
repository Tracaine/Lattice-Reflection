import type { Route } from "../../../../packages/inference/adapters/compatible";
import type { SeedConfiguration } from "../../../../packages/contracts/management";
import type { ModelProfile, ProviderConnection, ResolvedBinding } from "../../../../packages/contracts/inference";
import { resolveRoute } from "../../../../packages/inference/routing";

/** Project the existing desktop settings onto the private route catalog without a data migration. */
export function resolvePreviewRoute(
  seed: SeedConfiguration, route: Route, revision: number, characterId: string, channelId: string,
): ResolvedBinding {
  const appMock = seed.routeBindings.find(rule => rule.role === "dialogue" && rule.scope.kind === "application");
  if (appMock?.binding.mode !== "model") throw new Error("The desktop mock route is missing.");
  const profileId = appMock.binding.profileId;
  // Both desktop demo characters use the same recorded offline utterance.
  const base = seed.routeBindings.map(rule => rule.role === "dialogue" && rule.binding.mode === "model"
    ? { ...rule, binding: { ...rule.binding, profileId } } : rule);
  const catalog = { connections: [...seed.connections], modelProfiles: [...seed.modelProfiles], routeBindings: base };
  if (route.kind !== "mock") {
    const kind = `${route.kind}-chat` as ProviderConnection["kind"];
    const template = seed.connections.find(item => item.kind === kind);
    if (!template) throw new Error("The desktop provider is unavailable.");
    const connection: ProviderConnection = {
      ...template, id: `preview-connection:${characterId}`, revision, enabled: true,
      baseUrl: route.kind === "lmstudio" ? `http://127.0.0.1:${route.port}/v1` : template.baseUrl,
    };
    const profile: ModelProfile = {
      id: `preview-profile:${characterId}`, revision, label: template.label, connectionId: connection.id, modelId: route.model,
      // These are the preview app's budgets, not claims about the selected provider model.
      capabilities: { text: true, streaming: !route.buffered, instructionRole: "system", structuredOutput: "none",
        usage: "unavailable", contextWindowTokens: 8192, outputTokenLimit: 1024, supportsTemperature: false, supportsTopP: false },
      adapterOptions: {},
    };
    catalog.connections.push(connection);
    catalog.modelProfiles.push(profile);
    catalog.routeBindings = base.filter(rule => rule.role !== "dialogue" ||
      rule.scope.kind !== "character_channel" || rule.scope.characterId !== characterId || rule.scope.channelId !== channelId);
    catalog.routeBindings.push({ id: `preview-route:${characterId}`, revision,
      scope: { kind: "character_channel", characterId, channelId },
      role: "dialogue", binding: { mode: "model", profileId: profile.id, maxOutputTokens: 1024 } });
  }
  const result = resolveRoute(catalog, "dialogue", characterId, channelId);
  if (!("profile" in result)) throw new Error("This character has no active dialogue route.");
  return result;
}
