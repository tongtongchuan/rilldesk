import { object, string, type JsonObject, type Page, type Thread, type Turn } from "../codex/client";
import { splitDiff, summarizeChange } from "../diff/diffs";
import { automaticReview, entryFrom, fileChanges, planProgress, type Entry } from "./conversation-items";

export class Timeline {
  entries = $state<Entry[]>([]);
  historyCursor = $state<string | null>(null);
  turnDiff = $state("");

  constructor(
    private readonly getThread: () => Thread | null,
    private readonly onOutput: () => void,
  ) {}

  latestQuestion = $derived.by(() => {
    for (let index = this.entries.length - 1; index >= 0; index--) {
      const entry = this.entries[index];
      if (entry.kind === "user") return null;
      if (entry.kind === "agent" && entry.questions?.length) return entry;
    }
    return null;
  });

  diffFiles = $derived.by(() => {
    const live = splitDiff(this.turnDiff);
    if (live.length) return live.map(summarizeChange);
    return this.entries.flatMap((item) =>
      item.kind === "tool" && item.status === "completed" ? item.changes ?? [] : [])
      .filter(({ path, movePath, diff }) => path || movePath || diff)
      .map(summarizeChange);
  });

  isRunning(turnId: string, kind: "tool" | "reasoning") {
    return this.entries.some((entry) => entry.turnId === turnId && entry.kind === kind && entry.status === "inProgress");
  }

  reset() {
    this.entries = [];
    this.turnDiff = "";
    this.historyCursor = null;
  }

  mergeHistory(history: Page<Turn>, cursor: string | null, currentTurn: string) {
    const thread = this.getThread();
    const cached = new Map(this.entries.map((entry) => [entry.id, entry]));
    const restoredTurn = thread?.status?.type === "active"
      ? history.data.find(({ status }) => status === "inProgress")
      : undefined;
    const entries = history.data.slice().reverse().flatMap((turn) => {
      const active = turn.id === currentTurn || turn.id === restoredTurn?.id;
      const phase = turn.status === "inProgress" && !active ? "interrupted" : turn.status;
      return turn.items.map((item) => entryFrom(item, turn.id, phase))
        .filter((entry): entry is Entry => entry !== null)
        .map((entry) => phase === "inProgress" ? cached.get(entry.id) ?? entry : entry);
    });
    if (cursor !== null) {
      this.entries = [...entries.filter(({ id }) => !cached.has(id)), ...this.entries];
      this.historyCursor = history.nextCursor;
      return;
    }

    // A reconnect can overlap both older pages and events received while resuming.
    const ids = new Set(entries.map(({ id }) => id));
    const overlap = this.entries.findIndex(({ id }) => ids.has(id));
    const first = Math.max(0, overlap);
    this.entries = [...this.entries.slice(0, first), ...entries, ...this.entries.slice(first).filter(({ id }) => !ids.has(id))];
    if (first === 0) this.historyCursor = history.nextCursor;
    this.onOutput();
    return restoredTurn;
  }

  finishActivities(turnId: string, status: "interrupted" | "ended") {
    for (const entry of this.entries) {
      if (entry.turnId === turnId && "status" in entry && entry.status === "inProgress") {
        entry.status = status;
      }
    }
  }

  private storeEntry(entry: Entry) {
    const previous = this.entries.findIndex(({ id }) => id === entry.id);
    if (previous === -1) {
      this.entries.push(entry);
    } else {
      const earlier = this.entries[previous];
      if (entry.kind === "tool" && earlier.kind === "tool") {
        entry.output ||= earlier.output;
        entry.progress ||= earlier.progress;
      }
      if (entry.kind === "reasoning" && earlier.kind === "reasoning"
        && entry.status === "inProgress" && !entry.summary.length) entry.summary = earlier.summary;
      this.entries[previous] = entry;
    }
    const thread = this.getThread();
    if (entry.kind === "user" && thread && !thread.preview) thread.preview = entry.text;
    this.onOutput();
  }

  receive(method: string, params: JsonObject, currentTurn: string) {
    const turnId = string(params.turnId) || currentTurn;
    switch (method) {
      case "turn/plan/updated": {
        const plan = planProgress(turnId, params);
        if (plan) this.storeEntry(plan);
        break;
      }
      case "turn/diff/updated":
        this.turnDiff = string(params.diff);
        break;
      case "item/autoApprovalReview/started":
      case "item/autoApprovalReview/completed": {
        const review = automaticReview(params, method === "item/autoApprovalReview/completed");
        if (review) this.storeEntry(review);
        break;
      }
      case "item/started":
      case "item/completed": {
        const item = entryFrom(
          object(params.item), turnId, method === "item/started" ? "inProgress" : "completed",
        );
        if (item) this.storeEntry(item);
        break;
      }
      case "item/agentMessage/delta":
      case "item/plan/delta": {
        const itemId = string(params.itemId);
        const delta = string(params.delta);
        if (!itemId || !delta) break;
        const kind = method === "item/agentMessage/delta" ? "agent" : "plan";
        const item = this.entries.find((entry) => entry.id === itemId);
        if (item?.kind === kind) {
          item.text += delta;
          this.onOutput();
        } else if (!item) {
          this.storeEntry({ id: itemId, turnId, kind, text: delta });
        }
        break;
      }
      case "item/reasoning/summaryPartAdded":
      case "item/reasoning/summaryTextDelta": {
        const itemId = string(params.itemId);
        const index = params.summaryIndex;
        if (!itemId || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) break;
        const item = this.entries.find((entry) => entry.id === itemId);
        const delta = string(params.delta);
        if (item?.kind === "reasoning" && item.status === "inProgress") {
          item.summary[index] = (item.summary[index] ?? "") + delta;
          if (delta) this.onOutput();
        } else if (!item) {
          const summary: string[] = [];
          summary[index] = delta;
          this.storeEntry({ id: itemId, turnId, kind: "reasoning", status: "inProgress", summary });
        }
        break;
      }
      case "item/commandExecution/outputDelta":
      case "item/fileChange/outputDelta":
      case "item/fileChange/patchUpdated":
      case "item/mcpToolCall/progress": {
        const item = this.entries.find((entry) => entry.id === params.itemId);
        if (item?.kind !== "tool") break;
        if (method === "item/mcpToolCall/progress") item.progress = string(params.message);
        else if (method === "item/fileChange/patchUpdated") item.changes = fileChanges(params.changes);
        else item.output = (item.output ?? "") + string(params.delta);
        this.onOutput();
        break;
      }
    }
  }
}
