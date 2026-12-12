import {
  CodexResponseError, errorMessage, isCollaborationMode, object, string, withThreadSettings,
  type CollaborationMode, type Page, type ServerEvent, type Thread, type ThreadSession, type Turn,
} from "../codex/client";
import type { Connection } from "../codex/connection.svelte";
import { Reviews } from "../requests/reviews.svelte";
import { ThreadList } from "../workspace/threads.svelte";
import type { Workspace } from "../workspace/workspace.svelte";
import { Timeline } from "./timeline.svelte";
import { sessionMode, textInput, threadParams, turnParams } from "./turn-params";

type TurnResult = Exclude<Turn["status"], "inProgress">;

export class Conversation {
  readonly threads: ThreadList;
  readonly timeline: Timeline;
  readonly reviews: Reviews;
  activeSession = $state<ThreadSession | null>(null);
  thread = $derived(this.activeSession?.thread ?? null);
  private pendingMode = $state<CollaborationMode | null>(null);
  private sessionMode = $derived(sessionMode(this.activeSession));
  turnMode = $derived.by(() => this.pendingMode ?? (this.activeSession ? this.sessionMode : this.workspace.prefs.mode));
  attachedThreadId = $state("");
  private openingThreadId = "";
  loadingHistory = $state(false);
  private historyRequest = 0;
  private historyCursor = $state<string | null>(null);
  hasOlder = $derived(Boolean(this.historyCursor));
  switching = $state(false);
  activeTurn = $state<{ id: string; startedAt: number } | null>(null);
  lastTurnStatus = $state<TurnResult | null>(null);
  private turnEvents = 0;
  submitting = $state(false);
  interrupting = $state(false);
  currentTurn = $derived(this.activeTurn?.id ?? "");
  busy = $derived(this.submitting || this.switching || Boolean(this.activeTurn));
  ready = $derived.by(() => {
    const { path, selection } = this.workspace;
    if (!path || !this.connection.info) return false;
    return selection.kind === "new" || (selection.kind === "saved" && selection.id === this.attachedThreadId);
  });

  constructor(
    readonly connection: Connection,
    readonly workspace: Workspace,
    onOutput: () => void,
    private readonly followOutput: () => void,
  ) {
    this.threads = new ThreadList(connection, workspace);
    this.timeline = new Timeline(() => this.thread, onOutput);
    this.reviews = new Reviews(connection, () => this.currentTurn, (text) => this.submitMessageAnswer(text), onOutput);
  }

  disconnect() {
    this.attachedThreadId = "";
    this.invalidateHistory();
    this.settleTurn(this.currentTurn, this.currentTurn ? "interrupted" : this.lastTurnStatus);
    this.reviews.endPendingReviews();
  }

  selectMode(mode: string) {
    if (!isCollaborationMode(mode)) return;
    this.workspace.prefs.mode = mode;
    this.pendingMode = this.activeSession && mode === this.sessionMode ? null : mode;
  }

  private clearThread() {
    if (this.attachedThreadId && this.connection.info) {
      void this.connection.client?.request("thread/unsubscribe", { threadId: this.attachedThreadId }).catch(() => {});
    }
    this.attachedThreadId = "";
    this.activeSession = null;
    this.pendingMode = null;
    this.historyCursor = null;
    this.timeline.reset();
    this.reviews.reset();
    this.activeTurn = null;
    this.lastTurnStatus = null;
    this.interrupting = false;
    this.invalidateHistory();
    this.followOutput();
  }

  newThread() {
    if (this.busy || this.connection.connecting) return;
    this.clearThread();
    this.workspace.selection = { kind: "new" };
    this.connection.failure = "";
  }

  switchWorkspace() {
    this.clearThread();
    this.threads.reset();
    this.connection.failure = "";
    return this.restore();
  }

  private rememberThread(session: ThreadSession) {
    this.activeSession = session;
    this.attachedThreadId = session.thread.id;
    this.workspace.selection = { kind: "saved", id: session.thread.id };
  }

  async restore() {
    const cwd = this.workspace.path;
    const currentClient = this.connection.client;
    const listing = this.threads.refresh();
    if (this.workspace.selection.kind === "latest") {
      const sessions = await listing;
      if (cwd !== this.workspace.path || currentClient !== this.connection.client || !this.connection.info) return;
      if (this.workspace.selection.kind === "latest" && sessions) {
        const latest = sessions[0];
        this.workspace.selection = latest ? { kind: "saved", id: latest.id } : { kind: "new" };
      }
    }
    const { selection } = this.workspace;
    await Promise.all([listing, selection.kind === "saved" ? this.resumeThread(selection.id) : undefined]);
  }

  async resumeThread(id: string) {
    const currentClient = this.connection.client;
    if (!currentClient || !this.connection.info || this.busy || id === this.attachedThreadId) return;
    if (this.thread?.id !== id) this.clearThread();
    this.switching = true;
    this.openingThreadId = id;
    this.connection.failure = "";
    try {
      const session = await currentClient.request<ThreadSession>("thread/resume", { threadId: id, excludeTurns: true });
      if (this.connection.client !== currentClient || !this.connection.info) return;
      this.rememberThread(session);
      await this.readHistory(null);
    } catch (error) {
      this.connection.failure = "恢复会话失败。可以重新连接、选择其他会话或新建会话。" + errorMessage(error);
    } finally {
      this.openingThreadId = "";
      this.switching = false;
    }
  }

  private invalidateHistory() {
    this.historyRequest++;
    this.loadingHistory = false;
  }

  loadOlder() {
    if (this.historyCursor) return this.readHistory(this.historyCursor);
  }

  private async readHistory(cursor: string | null) {
    const currentClient = this.connection.client;
    const threadId = this.attachedThreadId;
    if (!currentClient || !threadId || this.loadingHistory) return;
    const eventsBeforeRequest = this.turnEvents;
    const request = ++this.historyRequest;
    this.loadingHistory = true;
    try {
      const history = await currentClient.request<Page<Turn>>("thread/turns/list", {
        threadId, cursor, limit: 20, sortDirection: "desc", itemsView: "full",
      });
      if (this.historyRequest !== request || this.connection.client !== currentClient || this.attachedThreadId !== threadId) return;
      const { restoredTurn, keptOlder } = this.timeline.mergeHistory(history.data, cursor !== null, this.currentTurn);
      if (!keptOlder) this.historyCursor = history.nextCursor;
      if (cursor === null && eventsBeforeRequest === this.turnEvents && !this.currentTurn) {
        if (restoredTurn) {
          this.startTurnActivity(restoredTurn.id, restoredTurn.startedAt);
        } else {
          const latestStatus = history.data[0]?.status;
          this.lastTurnStatus = latestStatus === "inProgress" ? "interrupted" : latestStatus ?? null;
        }
      }
    } catch (error) {
      if (this.connection.client === currentClient && this.attachedThreadId === threadId) {
        this.connection.failure = errorMessage(error);
      }
    } finally {
      if (this.historyRequest === request) this.loadingHistory = false;
    }
  }

  async sendPrompt(answer?: string) {
    const draft = this.workspace.draft;
    const text = answer ?? draft.trim();
    const currentClient = this.connection.client;
    if (!text || !currentClient || this.busy || !this.ready) return false;
    this.submitting = true;
    this.connection.failure = "";
    this.followOutput();
    try {
      if (!this.attachedThreadId) {
        const params = threadParams(this.workspace.path, this.workspace.prefs);
        const session = await currentClient.request<ThreadSession>("thread/start", params);
        if (this.connection.client !== currentClient || !this.connection.info) return false;
        this.rememberThread(session);
        // A new thread has no mode until its first turn. Resumed threads follow Codex.
        const { mode } = this.workspace.prefs;
        if (!session.collaborationMode && mode !== this.sessionMode) this.pendingMode = mode;
      }
      const session = this.activeSession;
      if (!session) return false;
      const mode = this.turnMode;
      const params = turnParams(session, mode, text);
      this.timeline.turnDiff = "";
      const eventsBeforeSend = this.turnEvents;
      const { turn } = await currentClient.request<{ turn: Turn }>("turn/start", params);
      if (this.connection.client === currentClient && this.connection.info
        && eventsBeforeSend === this.turnEvents && turn?.status === "inProgress") {
        this.startTurnActivity(turn.id, turn.startedAt);
      }
      if (this.activeSession === session && params.collaborationMode) session.collaborationMode = { mode };
      this.pendingMode = null;
      if (answer === undefined && this.workspace.draft === draft) this.workspace.draft = "";
      return true;
    } catch (error) {
      this.connection.failure = errorMessage(error);
      return false;
    } finally {
      this.submitting = false;
    }
  }

  async interrupt() {
    if (!this.connection.client || !this.thread || !this.currentTurn || this.interrupting) return;
    this.interrupting = true;
    try {
      await this.connection.client.request("turn/interrupt", { threadId: this.thread.id, turnId: this.currentTurn });
    } catch (error) {
      this.connection.failure = errorMessage(error);
      this.interrupting = false;
    }
  }

  private startTurnActivity(id: string, startedAt: unknown) {
    if (id) {
      const time = typeof startedAt === "number" && startedAt > 0 ? startedAt * 1000 : Date.now();
      this.activeTurn = { id, startedAt: time };
      this.lastTurnStatus = null;
    }
  }

  private settleTurn(id: string, status: TurnResult | null) {
    if (id) {
      this.timeline.finishActivities(id, status === "interrupted" ? "interrupted" : "ended");
      this.reviews.endPendingReviews(id);
    }
    if (!this.currentTurn || this.currentTurn === id) {
      this.activeTurn = null;
      this.interrupting = false;
      this.lastTurnStatus = status;
    }
  }

  private async submitMessageAnswer(text: string) {
    const currentClient = this.connection.client;
    const threadId = this.attachedThreadId;
    if (!currentClient || !threadId) throw new Error("暂时无法提交回答，请重试。");
    const expectedTurnId = this.currentTurn;
    if (expectedTurnId) {
      try {
        await currentClient.request("turn/steer", {
          threadId, expectedTurnId, input: textInput(text),
        });
        return;
      } catch (error) {
        // The turn can finish before its completion notification reaches the client.
        if (!(error instanceof CodexResponseError) || error.code !== -32600
          || error.message !== "no active turn to steer"
          || this.connection.client !== currentClient || this.attachedThreadId !== threadId) throw error;
        if (this.currentTurn) {
          const { thread: storedThread } = await currentClient.request<{ thread: Thread }>("thread/read", {
            threadId, includeTurns: false,
          });
          if (this.connection.client !== currentClient || this.attachedThreadId !== threadId || storedThread.status?.type !== "idle"
            || (this.currentTurn && this.currentTurn !== expectedTurnId)) throw error;
          if (this.currentTurn === expectedTurnId) this.settleTurn(expectedTurnId, null);
        }
      }
    }
    if (!await this.sendPrompt(text)) throw new Error(this.connection.failure || "暂时无法提交回答，请重试。");
  }

  receive({ method, params, id }: ServerEvent, canPrompt: boolean) {
    const threadId = string(params.threadId);
    const forCurrentThread = Boolean(threadId && (threadId === this.attachedThreadId || threadId === this.openingThreadId));
    if (id !== undefined) {
      if (!forCurrentThread || !this.reviews.receive(method, id, params, canPrompt)) {
        void this.connection.client?.rejectRequest(id).catch(() => {});
      }
      return;
    }
    if (!forCurrentThread) return;
    switch (method) {
      case "thread/settings/updated":
        if (this.activeSession) this.activeSession = withThreadSettings(this.activeSession, object(params.threadSettings));
        break;
      case "turn/started": {
        const turn = object(params.turn);
        this.turnEvents++;
        this.startTurnActivity(string(turn.id), turn.startedAt);
        break;
      }
      case "turn/completed": {
        this.turnEvents++;
        const turn = object(params.turn);
        const completedId = string(turn.id);
        const status = turn.status === "failed" || turn.status === "interrupted" ? turn.status : "completed";
        if ((!this.currentTurn || completedId === this.currentTurn) && status === "failed") {
          this.connection.failure = string(object(turn.error).message) || "Codex 执行失败。";
        }
        this.settleTurn(completedId, status);
        void this.threads.refresh();
        break;
      }
      case "serverRequest/resolved":
        this.reviews.resolve(params.requestId);
        break;
      default:
        this.timeline.receive(method, params, this.currentTurn);
    }
  }
}
