import { object, string, type JsonObject, type Turn } from "../codex/client";
import type { FileChange } from "../diff/diffs";
import { asyncQuestions, type Question } from "../requests/questions";

export const activityLabels = {
  inProgress: "进行中",
  completed: "已完成",
  approved: "已批准",
  timedOut: "审批超时",
  failed: "失败",
  declined: "已拒绝",
  interrupted: "已停止",
  ended: "已结束",
};

type ActivityStatus = keyof typeof activityLabels;
type EntryId = { id: string; turnId: string };

export type MessageEntry = EntryId & {
  kind: "user" | "agent" | "plan";
  text: string;
  questions?: Question[];
};

type ReasoningEntry = EntryId & {
  kind: "reasoning";
  status: ActivityStatus;
  summary: string[];
};

type ToolEntry = EntryId & {
  kind: "tool";
  status: ActivityStatus;
  label: string;
  icon?: "terminal" | "diff" | "shield" | "agents";
  text: string;
  progress?: string;
  argumentsText?: string;
  output?: string;
  error?: string;
  cwd?: string;
  exitCode?: number;
  durationMs?: number;
  changes?: FileChange[];
};

type PlanProgress = EntryId & {
  kind: "planProgress";
  status: ActivityStatus;
  explanation: string;
  steps: Array<{ text: string; status: string }>;
};

export type Activity = ReasoningEntry | ToolEntry | PlanProgress;
export type Entry = MessageEntry | Activity;

function status(value: unknown, turnStatus: Turn["status"]): ActivityStatus {
  if (value === "inProgress" && turnStatus !== "inProgress") {
    return turnStatus === "interrupted" ? "interrupted" : "ended";
  }
  if (typeof value === "string" && Object.hasOwn(activityLabels, value)) return value as ActivityStatus;
  return turnStatus === "failed" ? "ended" : turnStatus;
}

function textParts(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value.map((part) => string(object(part).text)).filter(Boolean).join("\n");
}

function jsonText(value: unknown): string {
  return value == null ? "" : JSON.stringify(value, null, 2) ?? "";
}

export function fileChanges(value: unknown): FileChange[] {
  if (!Array.isArray(value)) return [];
  return value.map(object).map(({ path, diff, kind }) => {
    const { type, move_path } = object(kind);
    return {
      path: string(path), diff: string(diff),
      kind: type === "add" || type === "delete" || type === "update" ? type : undefined,
      movePath: type === "update" ? string(move_path) : undefined,
    };
  });
}

export function planProgress(turnId: string, params: JsonObject): PlanProgress | null {
  const steps = Array.isArray(params.plan) ? params.plan.map(object)
    .map(({ step, status }) => ({ text: string(step), status: string(status) }))
    .filter(({ text }) => text) : [];
  if (!steps.length) return null;
  return {
    id: "plan-progress:" + turnId, turnId, kind: "planProgress",
    status: steps.every((step) => step.status === "completed") ? "completed" : "inProgress",
    explanation: string(params.explanation), steps,
  };
}

export function automaticReview(params: JsonObject, completed: boolean): ToolEntry | null {
  const reviewId = string(params.reviewId);
  if (!reviewId) return null;
  const review = object(params.review);
  const action = object(params.action);
  const target = [action.server, action.toolTitle ?? action.toolName].map(string).filter(Boolean).join(" / ");
  const files = Array.isArray(action.files) ? action.files.map(string).filter(Boolean).join(", ") : "";
  const result = review.status === "denied" ? "declined"
    : review.status === "aborted" ? "interrupted" : review.status;
  return {
    id: "auto-review:" + reviewId,
    turnId: string(params.turnId),
    kind: "tool",
    label: "自动审批",
    icon: "shield",
    text: string(action.command) || string(action.program) || string(action.target)
      || target || files || (action.type === "requestPermissions" ? "额外权限" : ""),
    cwd: string(action.cwd),
    output: string(review.rationale),
    status: status(result, completed ? "completed" : "inProgress"),
  };
}

export function entryFrom(item: JsonObject, turnId: string, phase: Turn["status"]): Entry | null {
  const id = string(item.id);
  if (!id) return null;
  const key = { id, turnId };
  const activity = { ...key, status: status(item.status, phase) };
  const durationMs = typeof item.durationMs === "number" ? item.durationMs : undefined;

  switch (item.type) {
    case "userMessage":
      return { ...key, kind: "user", text: textParts(item.content) || "附加内容" };
    case "agentMessage":
      return { ...key, kind: "agent", text: string(item.text), questions: asyncQuestions(item.questions) };
    case "plan":
      return { ...key, kind: "plan", text: string(item.text) };
    case "reasoning":
      return { ...activity, kind: "reasoning", summary: Array.isArray(item.summary) ? item.summary.map(string) : [] };
    case "commandExecution":
      return {
        ...activity, kind: "tool", label: "命令", icon: "terminal", text: string(item.command),
        cwd: string(item.cwd), output: string(item.aggregatedOutput), durationMs,
        exitCode: typeof item.exitCode === "number" ? item.exitCode : undefined,
      };
    case "fileChange":
      return { ...activity, kind: "tool", label: "文件变更", icon: "diff", text: "", changes: fileChanges(item.changes) };
    case "mcpToolCall": {
      const result = object(item.result);
      return {
        ...activity, kind: "tool", label: "MCP 工具", text: [item.server, item.tool].map(string).filter(Boolean).join(" / "),
        argumentsText: jsonText(item.arguments), durationMs,
        output: textParts(result.content) || jsonText(result.structuredContent), error: string(object(item.error).message),
      };
    }
    case "dynamicToolCall":
      return {
        ...activity, kind: "tool", label: "工具调用", text: [item.namespace, item.tool].map(string).filter(Boolean).join(" / "),
        argumentsText: jsonText(item.arguments), output: textParts(item.contentItems), durationMs,
      };
    case "collabAgentToolCall":
    case "collabToolCall":
      return { ...activity, kind: "tool", label: "子代理工具", icon: "agents", text: string(item.tool), argumentsText: string(item.prompt) };
    case "webSearch": {
      const action = object(item.action);
      const query = Array.isArray(action.queries) ? action.queries.map(string).filter(Boolean).join(" · ") : "";
      return {
        ...activity, kind: "tool", label: "网页搜索",
        text: string(action.url) || query || string(action.query) || string(item.query),
      };
    }
    case "imageView":
      return { ...activity, kind: "tool", label: "查看图片", text: string(item.path) };
    case "imageGeneration":
      return {
        ...activity, kind: "tool", label: "生成图片", text: string(item.savedPath),
        argumentsText: string(item.revisedPrompt), error: string(object(item.failure).message),
      };
    case "functionCallOutput":
      return {
        ...activity, kind: "tool", label: "工具输出", text: [item.namespace, item.name].map(string).filter(Boolean).join(" / "),
        output: string(item.output) || textParts(item.output),
      };
    case "sleep":
      return { ...activity, kind: "tool", label: "等待", text: "", durationMs };
    case "contextCompaction":
      return { ...activity, kind: "tool", label: "压缩会话上下文", text: "" };
    default:
      return null;
  }
}
