import type { CollaborationMode, JsonObject, ThreadSession } from "../codex/client";
import type { Preferences } from "../settings/workspace-config";

// Omit inherited settings so Codex can apply its own workspace configuration.
export function threadParams(cwd: string, prefs: Preferences) {
  const params: JsonObject = { cwd };
  if (prefs.sandbox) params.sandbox = prefs.sandbox;
  if (prefs.providerId) params.modelProvider = prefs.providerId;
  if (prefs.model.trim()) params.model = prefs.model.trim();
  if (prefs.approval) Object.assign(params, { approvalPolicy: prefs.approval, approvalsReviewer: "user" });
  if (prefs.effort) params.config = { model_reasoning_effort: prefs.effort };
  return params;
}

export function textInput(text: string) {
  return [{ type: "text", text, text_elements: [] }];
}

export function sessionMode(session: ThreadSession | null): CollaborationMode {
  return session?.collaborationMode?.mode ?? "default";
}

export function turnParams(session: ThreadSession, mode: CollaborationMode, text: string) {
  const params: JsonObject = { threadId: session.thread.id, input: textInput(text) };
  if (session.model && mode !== sessionMode(session)) {
    params.collaborationMode = {
      mode, settings: {
        model: session.model, reasoning_effort: session.reasoningEffort ?? null, developer_instructions: null,
      },
    };
  }
  return params;
}
