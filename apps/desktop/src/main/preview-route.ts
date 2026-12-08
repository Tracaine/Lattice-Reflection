import { compatibleBaseUrl } from "../../../../packages/inference/adapters/compatible/url";
import type { Route } from "../../../../packages/inference/adapters/compatible";
import type { SeedConfiguration } from "../../../../packages/contracts/management";
import type { ModelProfile, ProviderConnection, ResolvedBinding } from "../../../../packages/contracts/inference";
import { resolveRoute } from "../../../../packages/inference/routing";

/** Project the existing desktop settings onto the private route catalog without a data migration. */
export function resolvePreviewRoute(
  seed: SeedConfiguration, route: Route, revision: number, characterId: string, channelId: string, connectionRevision?:number,
): ResolvedBinding {
  const appMock = seed.routeBindings.find(rule => rule.role === "dialogue" && rule.scope.kind === "application");
  if (appMock?.binding.mode !== "model") throw new Error("The desktop mock route is missing.");
  const profileId = appMock.binding.profileId;
  // Both desktop demo characters use the same recorded offline utterance.
  const base = seed.routeBindings.map(rule => rule.role === "dialogue" && rule.binding.mode === "model"
    ? { ...rule, binding: { ...rule.binding, profileId } } : rule);
  const catalog = { connections: [...seed.connections], modelProfiles: [...seed.modelProfiles], routeBindings: base };
  if (route.kind !== "mock") {
    const kind = (route.kind==="compatible"?"custom-chat":`${route.kind}-chat`) as ProviderConnection["kind"];
    const template = seed.connections.find(item => item.kind === (route.kind==="compatible"?"lmstudio-chat":kind));
    if (!template) throw new Error("The desktop provider is unavailable.");
    const connection: ProviderConnection = {
      ...template, kind, id: connectionRevision ? `desktop-connection:${route.kind}` : `preview-connection:${characterId}`,
      revision:connectionRevision??revision,enabled:true,
      label:route.kind==="compatible"?"Compatible endpoint":template.label,
      baseUrl:route.kind==="compatible" ? compatibleBaseUrl(route.baseUrl??"") :
        route.kind==="lmstudio" ? compatibleBaseUrl(route.baseUrl??`http://127.0.0.1:${route.port}/v1`,true) : template.baseUrl,
      auth:route.kind==="compatible"||route.kind==="lmstudio"&&route.baseUrl ?
        route.bearer ? {kind:"bearer",secretRef:route.kind} : {kind:"none"} : template.auth,
    };
    const profile: ModelProfile = {
      id: `preview-profile:${characterId}`, revision, label: connection.label, connectionId: connection.id, modelId: route.model,
      // These are the preview app's budgets, not claims about the selected provider model.
      capabilities: { text: true, streaming: !route.buffered, instructionRole: "system", structuredOutput: "none",
        usage: "unavailable", contextWindowTokens: route.contextWindowTokens??8192, outputTokenLimit: route.maxOutputTokens??1024, supportsTemperature: route.temperature!==undefined, supportsTopP: false },
      adapterOptions: {},
    };
    catalog.connections.push(connection);
    catalog.modelProfiles.push(profile);
    catalog.routeBindings = base.filter(rule => rule.role !== "dialogue" ||
      rule.scope.kind !== "character_channel" || rule.scope.characterId !== characterId || rule.scope.channelId !== channelId);
    catalog.routeBindings.push({ id: `preview-route:${characterId}`, revision,
      scope: { kind: "character_channel", characterId, channelId },
      role: "dialogue", binding: { mode: "model", profileId: profile.id, maxOutputTokens: route.maxOutputTokens??1024, ...route.temperature===undefined?{}:{temperature:route.temperature} } });
  }
  const result = resolveRoute(catalog, "dialogue", characterId, channelId);
  if (!("profile" in result)) throw new Error("This character has no active dialogue route.");
  return result;
}
