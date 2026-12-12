import { errorMessage, type Page, type Thread } from "../codex/client";
import type { Connection } from "../codex/connection.svelte";
import type { Workspace } from "./workspace.svelte";

export function threadTitle(value: Thread) {
  return value.name || value.preview || "新会话";
}

export class ThreadList {
  items = $state<Thread[]>([]);
  private cursor = $state<string | null>(null);
  private request = 0;
  hasMore = $derived(Boolean(this.cursor));
  loading = $state(false);

  constructor(
    private readonly connection: Connection,
    private readonly workspace: Workspace,
  ) {}

  reset() {
    this.request++;
    this.loading = false;
    this.items = [];
    this.cursor = null;
  }

  refresh() {
    return this.readPage(null);
  }

  loadMore() {
    if (!this.loading && this.cursor) return this.readPage(this.cursor);
  }

  private async readPage(cursor: string | null) {
    const cwd = this.workspace.path;
    const connectionAtRequest = this.connection.client;
    if (!cwd || !this.connection.info || !connectionAtRequest) return;
    const request = ++this.request;
    const isCurrent = () => this.request === request && this.workspace.path === cwd
      && this.connection.client === connectionAtRequest;
    this.loading = true;
    try {
      const result = await connectionAtRequest.request<Page<Thread>>("thread/list", {
        cwd, cursor, limit: 30, modelProviders: [],
        sourceKinds: ["appServer", "cli", "vscode", "exec"],
        sortKey: "updated_at",
      });
      if (!isCurrent()) return;
      const existing = new Set(this.items.map(({ id }) => id));
      this.items = cursor ? [...this.items, ...result.data.filter(({ id }) => !existing.has(id))] : result.data;
      this.cursor = result.nextCursor;
      return result.data;
    } catch (error) {
      if (isCurrent()) this.connection.failure = errorMessage(error);
    } finally {
      if (this.request === request) this.loading = false;
    }
  }
}
