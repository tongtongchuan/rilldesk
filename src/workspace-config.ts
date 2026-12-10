import { object, string, type JsonObject } from "./codex";

export type Preferences = {
  providerId: string;
  model: string;
  effort: string;
  sandbox: "read-only" | "workspace-write" | "";
  approval: "on-request" | "";
  mode: "default" | "plan";
};

export type WorkspaceConfig = { config: JsonObject; origins: Record<string, JsonObject> };
type Setting = { label: string; value: string; source: string };

const sandboxLabels: Record<string, string> = {
  "read-only": "只读", readOnly: "只读",
  "workspace-write": "工作区可写", workspaceWrite: "工作区可写",
  "danger-full-access": "完全访问", dangerFullAccess: "完全访问",
  externalSandbox: "外部沙箱",
};
const approvalLabels: Record<string, string> = {
  "on-request": "按需确认", untrusted: "仅信任部分命令", never: "从不", granular: "细粒度审批",
};

function format(value: unknown, labels: Record<string, string> = {}) {
  const key = string(value) || Object.keys(object(value))[0];
  return key ? (Object.hasOwn(labels, key) ? labels[key] : key) : "";
}

function configSource(snapshot: WorkspaceConfig, key: string): string {
  const metadata = snapshot.origins[key]
    ?? Object.entries(snapshot.origins).find(([path]) => path.startsWith(key + "."))?.[1];
  const layer = object(metadata?.name);
  switch (layer.type) {
    case "project": return string(layer.dotCodexFolder) + "/config.toml";
    case "user":
    case "system":
    case "packagedDefaults":
    case "legacyManagedConfigTomlFromFile": return string(layer.file) || "Codex 配置";
    case "enterpriseManaged": return string(layer.name) || "组织配置";
    case "mdm":
    case "legacyManagedConfigTomlFromMdm": return "设备管理配置";
    case "sessionFlags": return "Codex 启动参数";
    default: return "Codex 配置";
  }
}

export function effectiveSettings(
  prefs: Preferences,
  snapshot: WorkspaceConfig | null,
  providerNames: Record<string, string>,
  defaultProvider: string,
  defaultModel: string,
  defaultEffort: string,
): Setting[] {
  const config = snapshot?.config;
  function setting(label: string, override: string, key: string, fallback: string,
    labels: Record<string, string> = {}): Setting {
    if (override) return { label, value: format(override, labels), source: "RillDesk 工作区覆盖" };
    const value = format(config?.[key], labels);
    if (value && snapshot) return { label, value, source: configSource(snapshot, key) };
    return { label, value: fallback, source: snapshot ? "Codex 默认" : "" };
  }
  return [
    setting("供应商", prefs.providerId, "model_provider", format(defaultProvider, providerNames) || "按 Codex 默认", providerNames),
    setting("模型", prefs.model.trim(), "model", defaultModel || "按供应商默认"),
    setting("推理强度", prefs.effort, "model_reasoning_effort", defaultEffort || "按模型默认"),
    prefs.sandbox || !string(config?.default_permissions)
      ? setting("沙箱", prefs.sandbox, "sandbox_mode", "由 Codex 解析", sandboxLabels)
      : setting("权限配置", "", "default_permissions", "由 Codex 解析"),
    setting("命令审批", prefs.approval, "approval_policy", "由 Codex 解析", approvalLabels),
  ];
}

export function sessionPermissions(
  sandbox: JsonObject | undefined, approval: unknown, reasoning: string | null | undefined,
) {
  return [
    { label: "沙箱", value: format(sandbox?.type, sandboxLabels) },
    { label: "命令审批", value: format(approval, approvalLabels) },
    { label: "推理强度", value: reasoning || "" },
  ].filter(({ value }) => value);
}
