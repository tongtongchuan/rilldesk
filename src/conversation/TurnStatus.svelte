<script lang="ts">
  import type { Conversation } from "./conversation.svelte";

  let { chat }: { chat: Conversation } = $props();
  const reviews = $derived(chat.reviews);
  const startedAt = $derived(chat.activeTurn?.startedAt ?? null);
  const waitingForQuestion = $derived(Boolean(chat.currentTurn)
    && reviews.questionRequests.some(({ blocking, turnId }) => blocking && turnId === chat.currentTurn));
  const waitingForApproval = $derived(Boolean(chat.currentTurn)
    && reviews.approvals.some(({ status, turnId }) => status === "pending" && turnId === chat.currentTurn));
  const label = $derived.by(() => {
    if (!chat.connection.info) return "";
    if (chat.switching) return "正在恢复会话";
    if (chat.interrupting) return "正在停止";
    if (chat.currentTurn) {
      if (waitingForQuestion) return "等待回答";
      if (waitingForApproval) return "等待审批";
      if (chat.timeline.isRunning(chat.currentTurn, "tool")) return "正在调用工具";
      if (chat.timeline.isRunning(chat.currentTurn, "reasoning")) return "正在思考";
      return "正在工作";
    }
    if (chat.submitting) return "正在提交";
    if (chat.lastTurnStatus === "completed") return "本轮已完成";
    if (chat.lastTurnStatus === "interrupted") return "本轮已停止";
    return chat.lastTurnStatus === "failed" ? "本轮失败" : "";
  });
  const active = $derived(Boolean(label && (chat.submitting || chat.switching
    || (chat.currentTurn && !waitingForQuestion && !waitingForApproval))));

  let seconds = $state(0);
  const elapsed = $derived(Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0"));

  $effect(() => {
    const start = startedAt;
    if (start === null) return;
    const update = () => { seconds = Math.max(0, Math.floor((Date.now() - start) / 1000)); };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  });
</script>

<div class="turn-status" class:visible={Boolean(label)} class:active>
  <span role="status">{#if label}<span class="turn-status-dot" aria-hidden="true"></span>{label}{/if}</span>
  {#if startedAt !== null && label}<time class="turn-elapsed" datetime={"PT" + seconds + "S"} aria-live="off">{elapsed}</time>{/if}
</div>
