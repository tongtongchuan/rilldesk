import { errorMessage, type Page, type Thread } from "../codex/client";
import type { Connection } from "../codex/connection.svelte";
import type { Workspace } from "./workspace.svelte";

export function threadTitle(value: Thread) {
  return value.name || value.preview || "新会话";
}

export class ThreadList {
  items = $state<Thread[]>([]);
  cursor = $state<string | null>(null);

  constructor(
    private readonly connection: Connection,
    private readonly workspace: Workspace,
  ) {}

  reset() {
    this.items = [];
    this.cursor = null;
  }

  async refresh(cursor: string | null = null) {
    const cwd = this.workspace.path;
    const connectionAtRequest = this.connection.client;
    if (!cwd || !this.connection.info || !connectionAtRequest) return;
    try {
      const result = await connectionAtRequest.request<Page<Thread>>("thread/list", {
        cwd, cursor, limit: 30, modelProviders: [],
        sourceKinds: ["appServer", "cli", "vscode", "exec"],
        sortKey: "updated_at",
      });
      if (this.workspace.path !== cwd || this.connection.client !== connectionAtRequest) return;
      const existing = new Set(this.items.map(({ id }) => id));
      this.items = cursor ? [...this.items, ...result.data.filter(({ id }) => !existing.has(id))] : result.data;
      this.cursor = result.nextCursor;
      return result.data;
    } catch (error) {
      if (this.workspace.path === cwd && this.connection.client === connectionAtRequest) {
        this.connection.failure = errorMessage(error);
      }
    }
  }
}
