<script lang="ts">
  import ActivityDisclosure from "../ui/ActivityDisclosure.svelte";
  import ChatIcon from "../ui/ChatIcon.svelte";
  import type { Reviews } from "./reviews.svelte";

  let { reviews }: { reviews: Reviews } = $props();
  const reviewStatuses = { accepted: "已批准", declined: "已拒绝", cancelled: "已取消", closed: "请求已结束" };
</script>

{#each reviews.approvals as approval (approval.key)}
  {#if approval.status === "pending"}
    <section class="approval">
      <h2><ChatIcon name="shield" /> {approval.label}</h2>
      {#if approval.detail}<pre>{approval.detail}</pre>{/if}
      {#if approval.cwd}<p class="tool-cwd">工作目录 <code>{approval.cwd}</code></p>{/if}
      {#if approval.reason}<p>{approval.reason}</p>{/if}
      <div class="action-row">
        <button type="button" class="secondary" disabled={approval.sending}
          onclick={() => reviews.answerApproval(approval, approval.declineDecision)}>
          {approval.declineDecision === "cancel" ? "取消" : "拒绝"}
        </button>
        {#if approval.canAccept}
          <button type="button" class="primary" disabled={approval.sending}
            onclick={() => reviews.answerApproval(approval, "accept")}>{approval.kind === "permissions" ? "批准本轮" : "批准一次"}</button>
        {/if}
      </div>
    </section>
  {:else}
    <ActivityDisclosure icon="shield" label={approval.label} status={reviewStatuses[approval.status]}
      preview={approval.kind === "decision" ? approval.detail : undefined}>
      {#if approval.kind === "permissions"}<pre>{approval.detail}</pre>{/if}
      {#if approval.cwd}<p class="tool-cwd">工作目录 <code>{approval.cwd}</code></p>{/if}
      {#if approval.reason}<p class="tool-cwd">{approval.reason}</p>{/if}
    </ActivityDisclosure>
  {/if}
{/each}
