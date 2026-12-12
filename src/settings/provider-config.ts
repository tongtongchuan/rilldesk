import type { Provider } from "../codex/client";

export type ProviderDraft = {
  original?: Provider;
  name: string;
  baseUrl: string;
  envKey: string;
};

type GatewayPatch = {
  type: "customGateway";
  providerId?: string;
  name?: string;
  baseUrl?: string;
  envKey?: string | null;
};

function gatewayAuth(provider?: Provider) {
  return provider?.settings.type === "customGateway" ? provider.settings.auth : undefined;
}

export function canEditKey(provider?: Provider) {
  return gatewayAuth(provider)?.mode !== "externallyConfigured";
}

export function providerDraft(original?: Provider): ProviderDraft {
  return {
    original,
    name: original?.name ?? "",
    baseUrl: original?.baseUrl ?? "",
    envKey: gatewayAuth(original)?.envKey ?? "",
  };
}

export function providerPatch(draft: ProviderDraft): GatewayPatch | null {
  const { original } = draft;
  const name = draft.name.trim();
  const baseUrl = draft.baseUrl.trim();
  const envKey = draft.envKey.trim();
  if (!name || (!original && !baseUrl)) throw new Error("请输入名称和 Base URL。");
  if (baseUrl && !["http:", "https:"].includes(new URL(baseUrl).protocol)) {
    throw new Error("Base URL 使用 HTTP 或 HTTPS。");
  }

  const patch: GatewayPatch = { type: "customGateway" };
  if (name !== original?.name) patch.name = name;
  if (baseUrl && baseUrl !== original?.baseUrl) patch.baseUrl = baseUrl;
  if (canEditKey(original) && envKey !== (gatewayAuth(original)?.envKey ?? "")) patch.envKey = envKey || null;
  if (Object.keys(patch).length === 1) return null;
  if (original) patch.providerId = original.id;
  return patch;
}
