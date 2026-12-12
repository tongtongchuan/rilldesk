import { object, string, type CollaborationMode, type JsonObject, type SessionSettings } from "../codex/client";

export type Preferences = {
  providerId: string;
  model: string;
  effort: string;
  sandbox: "read-only" | "workspace-write" | "";
  approval: "on-request" | "";
  mode: CollaborationMode;
};

export type WorkspacePaths = { trustPaths: string[]; windows: boolean };

export type WorkspaceConfig = {
  config: JsonObject;
  origins: Record<string, JsonObject>;
  paths?: WorkspacePaths;
  approvalRequirements?: unknown[] | null;
  sandboxRequirements?: unknown[] | null;
  windowsSandboxRequirements?: unknown[] | null;
};
type SettingValue = { value: string; source: string };

const settingLabels = {
  provider: "供应商",
  model: "模型",
  effort: "推理强度",
  sandbox: "沙箱",
  permissionProfile: "权限配置",
  approval: "命令审批",
};
export type SettingId = keyof typeof settingLabels;
type Setting = { id: SettingId; label: string; value: string; source?: string };

function settingRow(id: SettingId, value: string, source?: string): Setting {
  return { id, label: settingLabels[id], value, source };
}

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

function workspaceTrust(snapshot: WorkspaceConfig | null) {
  if (!snapshot?.paths) return undefined;
  const { trustPaths, windows } = snapshot.paths;
  const projects = object(snapshot.config.projects);
  if (!windows) {
    const path = trustPaths.find((candidate) => Object.hasOwn(projects, candidate));
    return path ? string(object(projects[path]).trust_level) : "";
  }

  // std::fs::canonicalize produces extended-length Windows paths.
  const normalize = (path: string) => path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "")
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  for (const path of trustPaths) {
    const key = normalize(path);
    const matched = Object.hasOwn(projects, key) ? key : Object.keys(projects).sort().find((name) => normalize(name) === key);
    if (matched) return string(object(projects[matched]).trust_level);
  }
  return "";
}

function inheritedSetting(value: string, allowed: unknown[] | null | undefined): SettingValue {
  if (value && (allowed === null || allowed?.includes(value))) return { value, source: "Codex 默认" };
  if (allowed?.length === 1) return { value: format(allowed[0]), source: "组织配置" };
  return { value: "", source: "" };
}

function inheritedSandbox(snapshot: WorkspaceConfig | null, trust: string | undefined): SettingValue {
  let value = "";
  if (trust !== undefined) {
    if (!trust) {
      value = "read-only";
    } else if (!snapshot?.paths?.windows) {
      value = "workspace-write";
    } else if (snapshot.windowsSandboxRequirements === null) {
      const mode = string(object(snapshot.config.windows).sandbox);
      const features = object(snapshot.config.features);
      const configured = ["elevated", "unelevated", "mxc"].includes(mode);
      const legacy = features.experimental_windows_sandbox === true
        || features.enable_experimental_windows_sandbox === true
        || features.elevated_windows_sandbox === true;
      if (configured || legacy) value = "workspace-write";
      else if (features.prefer_mxc !== true) value = "read-only";
    }
  }
  return inheritedSetting(value, snapshot?.sandboxRequirements);
}

export function effectiveSettings(
  prefs: Preferences,
  snapshot: WorkspaceConfig | null,
  modelSettings: { provider: SettingValue; model: SettingValue; providerName?: string; defaultEffort?: string },
): Setting[] {
  function row(id: SettingId, setting: SettingValue, fallback: string,
    labels: Record<string, string> = {}): Setting {
    return settingRow(id, format(setting.value, labels) || fallback, setting.source);
  }

  const { provider, model, providerName, defaultEffort } = modelSettings;
  const trust = workspaceTrust(snapshot);
  const configuredSandbox = resolveSetting(snapshot, "sandbox_mode", prefs.sandbox);
  const configuredApproval = resolveSetting(snapshot, "approval_policy", prefs.approval);
  const approvalDefault = trust === undefined ? "" : trust === "untrusted" ? "untrusted" : "on-request";
  return [
    row("provider", { ...provider, value: providerName ?? provider.value }, "按 Codex 默认"),
    row("model", model, "按供应商默认"),
    row("effort", resolveSetting(snapshot, "model_reasoning_effort", prefs.effort, defaultEffort), "按模型默认"),
    prefs.sandbox || !string(snapshot?.config.default_permissions)
      ? row("sandbox", configuredSandbox.value ? configuredSandbox : inheritedSandbox(snapshot, trust), "由 Codex 解析", sandboxLabels)
      : row("permissionProfile", resolveSetting(snapshot, "default_permissions", ""), "由 Codex 解析"),
    row("approval", configuredApproval.value ? configuredApproval
      : inheritedSetting(approvalDefault, snapshot?.approvalRequirements), "由 Codex 解析", approvalLabels),
  ];
}

export function sessionSettingRows(
  { activePermissionProfile, sandbox, approvalPolicy, reasoningEffort }: SessionSettings,
  defaultEffort?: string,
) {
  const profileId = string(activePermissionProfile?.id);
  return [
    settingRow("effort", reasoningEffort || defaultEffort || "按模型默认"),
    profileId ? settingRow("permissionProfile", profileId) : settingRow("sandbox", format(sandbox?.type, sandboxLabels)),
    settingRow("approval", format(approvalPolicy, approvalLabels)),
  ].filter(({ value }) => value);
}
