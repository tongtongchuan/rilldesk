import { object, string, type JsonObject, type RequestId } from "../codex/client";

type Decision = "accept" | "decline" | "cancel";

const decisionStatus = { accept: "accepted", decline: "declined", cancel: "cancelled" } as const;

type ApprovalDetails = {
  id: RequestId;
  turnId: string;
  label: string;
  detail: string;
  cwd: string;
  reason: string;
  status: "pending" | "closed" | typeof decisionStatus[Decision];
  sending: boolean;
  canAccept: boolean;
  declineDecision: "decline" | "cancel";
};

export type Approval = ApprovalDetails & ({ kind: "decision" } | { kind: "permissions"; permissions: JsonObject });

export function approvalRequest(method: string, id: RequestId, params: JsonObject): Approval | null {
  const common = {
    id, turnId: string(params.turnId), cwd: string(params.cwd), reason: string(params.reason),
    status: "pending" as const, sending: false,
  };

  if (method === "item/permissions/requestApproval") {
    const { network, fileSystem } = object(params.permissions);
    const permissions: JsonObject = {};
    if (Object.keys(object(network)).length) permissions.network = network;
    if (Object.keys(object(fileSystem)).length) permissions.fileSystem = fileSystem;
    return {
      ...common, kind: "permissions", label: "额外权限请求", detail: JSON.stringify(permissions, null, 2), permissions,
      canAccept: Object.keys(permissions).length > 0, declineDecision: "decline",
    };
  }

  const command = method === "item/commandExecution/requestApproval";
  if (!command && method !== "item/fileChange/requestApproval") return null;
  const host = string(object(params.networkApprovalContext).host);
  const decisions = command && Array.isArray(params.availableDecisions) ? params.availableDecisions : null;
  return {
    ...common, kind: "decision", label: host ? "批准网络访问" : command ? "批准命令" : "批准文件修改",
    detail: host || string(params.command) || string(params.grantRoot),
    canAccept: decisions?.includes("accept") ?? true,
    declineDecision: decisions && !decisions.includes("decline") && decisions.includes("cancel") ? "cancel" : "decline",
  };
}

export function approvalResponse(approval: Approval, decision: Decision) {
  const result = approval.kind === "permissions"
    ? { permissions: decision === "accept" ? approval.permissions : {}, scope: "turn" }
    : { decision };
  return { result, status: decisionStatus[decision] };
}
