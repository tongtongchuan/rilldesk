import { errorMessage, type Page, type Thread } from "../codex/client";
import type { Connection } from "../codex/connection.svelte";
import type { Workspace } from "./workspace.svelte";

export function threadTitle(value: Thread) {
  return value.name || value.preview || "新会话";
}

export class ThreadList {
  private pages = $state.raw<Page<Thread>[]>([]);
  private pending = $state<{ first?: symbol; more?: symbol }>({});
  private cursor = $derived(this.pages.at(-1)?.nextCursor ?? null);
  hasMore = $derived(Boolean(this.cursor));
  loading = $derived(Boolean(this.pending.first || this.pending.more));
  items = $derived.by(() => {
    const threads = new Map<string, Thread>();
    for (const page of this.pages) {
      for (const thread of page.data) {
        if (!threads.has(thread.id)) threads.set(thread.id, thread);
      }
    }
    return Array.from(threads.values());
  });

  constructor(
    private readonly connection: Connection,
    private readonly workspace: Workspace,
  ) {}

  reset() {
    this.pending = {};
    this.pages = [];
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
    const slot = cursor === null ? "first" : "more";
    const request = Symbol();
    this.pending[slot] = request;
    const isCurrent = () => this.pending[slot] === request && this.workspace.path === cwd
      && this.connection.client === connectionAtRequest;
    try {
      const result = await connectionAtRequest.request<Page<Thread>>("thread/list", {
        cwd, cursor, limit: 30, modelProviders: [],
        sourceKinds: ["appServer", "cli", "vscode", "exec"],
        sortKey: "updated_at",
      });
      if (!isCurrent()) return;
      if (cursor !== null) {
        this.pages = [...this.pages, result];
      } else if (this.pages[0]?.nextCursor === result.nextCursor) {
        // A turn completion can refresh the first page before or after the next page arrives.
        this.pages = [result, ...this.pages.slice(1)];
      } else {
        this.pending.more = undefined;
        this.pages = [result];
      }
      return result.data;
    } catch (error) {
      if (isCurrent()) this.connection.failure = errorMessage(error);
    } finally {
      if (this.pending[slot] === request) this.pending[slot] = undefined;
    }
  }
}
