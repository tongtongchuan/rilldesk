import type { JsonObject, RequestId } from "../src/codex/client";

type Message = { id?: RequestId; method?: string; params?: JsonObject; result?: unknown; error?: unknown };
type Channel = (event: { index: number; message: unknown }) => void;

declare global {
  interface Window {
    codex: {
      calls: Message[];
      emit: (message: Message) => void;
      disconnect: () => void;
      folder: string;
      deferNext?: string;
      release?: (reply?: Pick<Message, "result" | "error">) => void;
    };
  }
}

// Run in the WebView before the app loads. The real CodexClient still owns RPC and event dispatch.
export function mockCodex() {
  const key = "rilldesk.settings.v1";
  if (!localStorage.getItem(key)) {
    localStorage.setItem(key, JSON.stringify({
      workspace: "/project",
      workspaces: { "/project": { mode: "plan" } },
      activity: { "/project": { draft: "草稿", threadId: null } },
    }));
  }

  const callbacks = new Map<number, Channel>();
  let nextId = 0;
  let output: Channel;
  let index = 0;
  function emit(message: Message) {
    output({ index: index++, message: { type: "message", message } });
  }
  window.codex = {
    calls: [], emit, folder: "/other",
    disconnect: () => output({ index: index++, message: { type: "closed", reason: "连接已断开" } }),
  };

  const saved = { id: "saved", name: "已保存的会话", status: { type: "idle" } };
  const live = { id: "live", name: "进行中的会话", status: { type: "active" } };
  const session = { model: "original", modelProvider: "openai", collaborationMode: { mode: "default" } };
  const active = { id: "turn", status: "inProgress" };
  const agent = { id: "agent", type: "agentMessage", text: "历史消息" };
  let gateway: JsonObject = {};

  function respond(method: string, params: JsonObject) {
    switch (method) {
      case "initialize": return { userAgent: "codex/0.1.0", codexHome: "/home/test" };
      case "modelProvider/list": return { data: [{ id: "openai", name: "OpenAI" }], defaultProviderId: "openai" };
      case "model/list": return { data: [] };
      case "modelProvider/config/write": {
        gateway = { ...gateway, ...params.settings as JsonObject };
        return { provider: {
          id: "local", name: gateway.name, baseUrl: gateway.baseUrl, canEdit: true,
          settings: { type: "customGateway", auth: { mode: "envVar", envKey: gateway.envKey } },
        } };
      }
      case "config/read": return { config: { model: "inherited" }, origins: {} };
      case "configRequirements/read": return { requirements: null };
      case "thread/list":
        if (params.cwd !== "/project") return { data: [], nextCursor: null };
        if (params.cursor === "more") return { data: [live, { ...saved, id: "old", name: "旧会话" }], nextCursor: null };
        return { data: [saved, live], nextCursor: "more" };
      case "thread/resume": return { ...session, thread: params.threadId === "live" ? live : saved };
      case "thread/start": return { ...session, model: params.model, thread: { id: "new" }, collaborationMode: null };
      case "thread/unsubscribe":
      case "turn/steer": return {};
      case "thread/turns/list": {
        if (params.threadId === "live") {
          // A delta arrives before the slower history snapshot for this same item.
          emit({ method: "item/agentMessage/delta", params: {
            threadId: "live", turnId: "turn", itemId: "agent", delta: "实时消息",
          } });
          return { data: [{ ...active, items: [agent] }], nextCursor: null };
        }
        const items = params.cursor ? [agent, { ...agent, id: "old", text: "更早的消息" }] : [agent];
        return { data: [{ id: "past", status: "completed", items }], nextCursor: params.cursor ? null : "older" };
      }
      case "turn/start": return { turn: active };
      case "turn/interrupt":
        emit({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: "turn", status: "interrupted" } } });
        return {};
      default: throw new Error("Unexpected request: " + method);
    }
  }

  Object.assign(window, {
    isTauri: true,
    __TAURI_INTERNALS__: {
      transformCallback(callback: Channel) {
        callbacks.set(++nextId, callback);
        return nextId;
      },
      unregisterCallback(id: number) { callbacks.delete(id); },
      async invoke(command: string, args: { binary: string; output: { id: number }; message: Message }) {
        switch (command) {
          case "plugin:dialog|open": return window.codex.folder;
          case "workspace_paths": return { trustPaths: ["/project"], windows: false };
          case "start_codex":
            if (args.binary === "missing") throw new Error("找不到 Codex");
            output = callbacks.get(args.output.id)!;
            index = 0;
            return;
          case "stop_codex": return;
          case "send_codex": {
            const { id, method, params } = args.message;
            window.codex.calls.push(args.message);
            if (method && method === window.codex.deferNext) {
              window.codex.deferNext = undefined;
              const reply = await new Promise<Pick<Message, "result" | "error"> | undefined>((resolve) => {
                window.codex.release = resolve;
              });
              window.codex.release = undefined;
              if (reply) return emit({ id, ...reply });
            }
            if (id !== undefined && method) emit({ id, result: respond(method, params ?? {}) });
            return;
          }
          default: throw new Error("Unexpected command: " + command);
        }
      },
    },
  });
}
