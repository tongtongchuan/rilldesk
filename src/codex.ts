import { Channel, invoke } from "@tauri-apps/api/core";

export type RequestId = string | number;
export type JsonObject = Record<string, unknown>;
export type CollaborationMode = "default" | "plan";

export function isCollaborationMode(value: unknown): value is CollaborationMode {
  return value === "default" || value === "plan";
}

export type Provider = {
  id: string;
  name: string;
  baseUrl: string | null;
  canEdit: boolean;
  settings:
    | { type: "openai" | "bedrock" | "gcp" }
    | { type: "customGateway"; auth: { mode: string; envKey?: string | null } };
};

export type Providers = { data: Provider[]; defaultProviderId: string };

export type Model = {
  model: string;
  displayName: string;
  isDefault?: boolean;
  defaultReasoningEffort?: string;
  supportedReasoningEfforts: Array<{ reasoningEffort: string }>;
};

export type Page<T> = { data: T[]; nextCursor: string | null };

export type Thread = {
  id: string;
  name: string | null;
  preview: string;
  modelProvider: string;
  model: string | null;
  status?: { type: string };
};

export type SessionSettings = {
  activePermissionProfile?: { id: string } | null;
  approvalPolicy?: unknown;
  sandbox?: JsonObject;
  reasoningEffort?: string | null;
};

export type ThreadSession = SessionSettings & {
  thread: Thread;
  model: string;
  modelProvider: string;
  collaborationMode?: { mode: CollaborationMode } | null;
};

export type Turn = {
  id: string;
  items: JsonObject[];
  startedAt?: number | null;
  status: "inProgress" | "completed" | "interrupted" | "failed";
  error?: { message: string } | null;
};

export type Initialization = { userAgent: string; codexHome: string };

export type ServerEvent = { method: string; params: JsonObject; id?: RequestId };

export class CodexResponseError extends Error {
  constructor(message: string, readonly code: unknown) {
    super(message);
    this.name = "CodexResponseError";
  }
}

type Output =
  | { type: "message"; message: JsonObject }
  | { type: "closed"; reason: string };

type Pending = {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

let nextGeneration = 0;

export function object(value: unknown): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value as JsonObject;
}

export function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function withThreadSettings(session: ThreadSession, settings: JsonObject): ThreadSession {
  const model = string(settings.model);
  if (!model) return session;
  const mode = object(settings.collaborationMode).mode;
  const profileId = string(object(settings.activePermissionProfile).id);
  // Notifications name these fields differently from thread/start and thread/resume.
  return {
    thread: session.thread,
    model,
    modelProvider: string(settings.modelProvider) || session.modelProvider,
    reasoningEffort: string(settings.effort) || null,
    sandbox: object(settings.sandboxPolicy),
    activePermissionProfile: profileId ? { id: profileId } : null,
    approvalPolicy: settings.approvalPolicy,
    collaborationMode: isCollaborationMode(mode) ? { mode } : session.collaborationMode,
  };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class CodexClient {
  private readonly generation = ++nextGeneration;
  private readonly pending = new Map<number, Pending>();
  private nextId = 0;
  private closed = false;

  constructor(
    private readonly onEvent: (event: ServerEvent) => void,
    private readonly onClose: (reason: string) => void,
  ) {}

  async connect(binary: string): Promise<Initialization> {
    const output = new Channel<Output>((event) => {
      if (this.closed) return;
      if (event.type === "message") this.receive(event.message);
      else {
        this.closed = true;
        this.rejectPending(event.reason);
        this.onClose(event.reason);
      }
    });

    await invoke("start_codex", { binary, generation: this.generation, output });
    const result = await this.request<Initialization>("initialize", {
      clientInfo: { name: "rilldesk", title: "RillDesk", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    await this.send({ method: "initialized", params: {} });
    return result;
  }

  async close() {
    this.closed = true;
    this.rejectPending("Codex 连接已关闭。");
    await invoke("stop_codex", { generation: this.generation });
  }

  request<T = unknown>(method: string, params: JsonObject = {}): Promise<T> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Codex 响应超时：" + method));
      }, 45_000);

      this.pending.set(id, { resolve: (result) => resolve(result as T), reject, timeout });
      void this.send({ id, method, params }).catch((error: unknown) => {
        const request = this.takePending(id);
        request?.reject(new Error(errorMessage(error)));
      });
    });
  }

  respond(id: RequestId, result: JsonObject) {
    return this.send({ id, result });
  }

  rejectRequest(id: RequestId) {
    return this.send({ id, error: { code: -32601, message: "This client does not handle this request." } });
  }

  private send(message: JsonObject) {
    if (this.closed) return Promise.reject(new Error("Codex 连接已关闭。"));
    return invoke<void>("send_codex", { generation: this.generation, message });
  }

  private receive(message: JsonObject) {
    const { id, method, params } = message;
    if (typeof method === "string") {
      this.onEvent({
        method,
        params: object(params),
        id: typeof id === "string" || typeof id === "number" ? id : undefined,
      });
      return;
    }
    if (typeof id !== "number") return;
    const request = this.takePending(id);
    if (!request) return;
    if (message.error) {
      const { message: description, code } = object(message.error);
      request.reject(new CodexResponseError(string(description) || "Codex 返回了错误。", code));
    } else {
      request.resolve(message.result);
    }
  }

  private takePending(id: number) {
    const request = this.pending.get(id);
    if (request) {
      clearTimeout(request.timeout);
      this.pending.delete(id);
    }
    return request;
  }

  private rejectPending(message: string) {
    for (const id of this.pending.keys()) {
      this.takePending(id)?.reject(new Error(message));
    }
  }
}
