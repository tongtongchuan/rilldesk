import { object, string, type JsonObject } from "./codex";

export type Preferences = {
  providerId: string;
  model: string;
  effort: string;
  sandbox: "read-only" | "workspace-write" | "";
  approval: "on-request" | "";
  mode: "default" | "plan";
};

export type WorkspaceConfig = {
  config: JsonObject;
  origins: Record<string, JsonObject>;
  cwd?: string;
  approvalRequirements?: unknown[] | null;
};
type SettingValue = { value: string; source: string };
type Setting = SettingValue & { label: string };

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

export function resolveSetting(
  snapshot: WorkspaceConfig | null, key: string, override: string, fallback = "",
): SettingValue {
  if (override) return { value: override, source: "RillDesk 工作区覆盖" };
  const value = format(snapshot?.config[key]);
  if (value && snapshot) return { value, source: configSource(snapshot, key) };
  return { value: fallback, source: snapshot && fallback ? "Codex 默认" : "" };
}

function inheritedApproval(snapshot: WorkspaceConfig | null): SettingValue {
  if (!snapshot?.cwd || snapshot.approvalRequirements === undefined) return { value: "", source: "" };
  const projects = object(snapshot.config.projects);
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(snapshot.cwd);
  const normalize = (path: string) => (windows ? path.replace(/\\/g, "/").toLowerCase() : path).replace(/\/+$/, "");
  const cwd = normalize(snapshot.cwd);
  const recorded = Object.entries(projects).find(([path]) => normalize(path) === cwd);
  const explicitlyUntrusted = object(recorded?.[1]).trust_level === "untrusted";
  // Codex may use a Git repository root when it has no exact cwd entry.
  if (!recorded && Object.entries(projects).some(([path, project]) =>
    cwd.startsWith(normalize(path) + "/") && object(project).trust_level === "untrusted")) {
    return { value: "", source: "" };
  }
  const defaultPolicy = explicitlyUntrusted ? "untrusted" : "on-request";
  const allowed = snapshot.approvalRequirements;
  if (!allowed || allowed.includes(defaultPolicy)) return { value: defaultPolicy, source: "Codex 默认" };
  if (allowed.length === 1) return { value: format(allowed[0]), source: "组织配置" };
  return { value: "", source: "" };
}

export function effectiveSettings(
  prefs: Preferences,
  snapshot: WorkspaceConfig | null,
  modelSettings: { provider: SettingValue; model: SettingValue; providerName?: string; defaultEffort?: string },
): Setting[] {
  function row(label: string, setting: SettingValue, fallback: string,
    labels: Record<string, string> = {}): Setting {
    return { label, value: format(setting.value, labels) || fallback, source: setting.source };
  }

  const { provider, model, providerName, defaultEffort } = modelSettings;
  const configuredApproval = resolveSetting(snapshot, "approval_policy", prefs.approval);
  return [
    row("供应商", { ...provider, value: providerName ?? provider.value }, "按 Codex 默认"),
    row("模型", model, "按供应商默认"),
    row("推理强度", resolveSetting(snapshot, "model_reasoning_effort", prefs.effort, defaultEffort), "按模型默认"),
    prefs.sandbox || !string(snapshot?.config.default_permissions)
      ? row("沙箱", resolveSetting(snapshot, "sandbox_mode", prefs.sandbox), "由 Codex 解析", sandboxLabels)
      : row("权限配置", resolveSetting(snapshot, "default_permissions", ""), "由 Codex 解析"),
    row("命令审批", configuredApproval.value ? configuredApproval : inheritedApproval(snapshot), "由 Codex 解析", approvalLabels),
  ];
}

export function sessionSettingRows(
  sandbox: JsonObject | undefined, approval: unknown, reasoning: string | null | undefined,
) {
  return [
    { label: "沙箱", value: format(sandbox?.type, sandboxLabels) },
    { label: "命令审批", value: format(approval, approvalLabels) },
    { label: "推理强度", value: reasoning || "" },
  ].filter(({ value }) => value);
}
