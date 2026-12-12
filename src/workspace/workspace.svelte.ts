import { string } from "../codex/client";
import type { Preferences } from "../settings/workspace-config";

type WorkspaceActivity = { draft: string; threadId: string | null };
type SessionSelection = { kind: "latest" } | { kind: "new" } | { kind: "saved"; id: string };
type SavedSettings = {
  binary: string;
  workspace: string;
  workspaces: Record<string, Preferences>;
  activity: Record<string, WorkspaceActivity>;
};

const defaults: Preferences = {
  providerId: "", model: "", effort: "", sandbox: "read-only", approval: "on-request", mode: "default",
};
const settingsKey = "rilldesk.settings.v1";

function loadSettings(): SavedSettings {
  try {
    const value = JSON.parse(localStorage.getItem(settingsKey) ?? "{}") as Partial<SavedSettings> | null;
    return {
      binary: value?.binary || "codex",
      workspace: value?.workspace || "",
      workspaces: value?.workspaces || {},
      activity: value?.activity || {},
    };
  } catch {
    return { binary: "codex", workspace: "", workspaces: {}, activity: {} };
  }
}

export class Workspace {
  private readonly saved = loadSettings();
  binary = $state(this.saved.binary);
  path = $state(this.saved.workspace);
  name = $derived(this.path.split(/[\\/]/).filter(Boolean).at(-1) ?? this.path);
  prefs = $state(this.preferences(this.path));
  draft = $state(string(this.saved.activity[this.path]?.draft));
  selection = $state<SessionSelection>(this.savedSession(this.path));

  private preferences(path: string): Preferences {
    return { ...defaults, ...this.saved.workspaces[""], ...this.saved.workspaces[path] };
  }

  private savedSession(path: string): SessionSelection {
    if (!path) return { kind: "new" };
    const id = this.saved.activity[path]?.threadId;
    if (typeof id === "string") return id ? { kind: "saved", id } : { kind: "new" };
    // An older preferences record has never stored an explicit session choice.
    if (id === null || path === this.saved.workspace || Object.hasOwn(this.saved.workspaces, path)) return { kind: "latest" };
    return { kind: "new" };
  }

  switchTo(path: string) {
    this.persist();
    this.path = path;
    this.prefs = this.preferences(path);
    this.draft = string(this.saved.activity[path]?.draft);
    this.selection = this.savedSession(path);
  }

  persist() {
    const { binary, path, prefs, draft, selection } = this;
    const { workspaces, activity } = this.saved;
    workspaces[path] = { ...prefs };
    const threadId = selection.kind === "saved" ? selection.id : selection.kind === "latest" ? null : "";
    activity[path] = { draft, threadId };
    localStorage.setItem(settingsKey, JSON.stringify({ binary, workspace: path, workspaces, activity }));
  }
}
