<script lang="ts">
  import { onDestroy } from "svelte";
  import Approvals from "../requests/Approvals.svelte";
  import ActivityEntry from "./ActivityEntry.svelte";
  import MarkdownMessage from "./MarkdownMessage.svelte";
  import type { Conversation } from "./conversation.svelte";

  let { chat, chooseWorkspace }: { chat: Conversation; chooseWorkspace: () => void } = $props();
  const reviews = $derived(chat.reviews);
  let transcript: HTMLElement;
  let followOutput = true;
  let scrollFrame = 0;

  export function follow() {
    followOutput = true;
  }

  export function scrollToEnd() {
    if (!followOutput || scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (followOutput && transcript) transcript.scrollTop = transcript.scrollHeight;
    });
  }

  onDestroy(() => {
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
  });
</script>

<section class="transcript" aria-label="会话内容" bind:this={transcript}
  onscroll={() => { followOutput = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 80; }}>
  <div class="content-width transcript-content">
    {#if !chat.timeline.entries.length && !reviews.approvals.length}
      <div class="empty">
        <span class="empty-icon" aria-hidden="true">›_</span>
        <h2>{chat.switching ? "正在恢复会话…" : chat.workspace.name ? "在 " + chat.workspace.name + " 开始会话" : "选择一个工作区"}</h2>
        {#if !chat.workspace.path}
          <p>打开项目文件夹，在本地使用 Codex。</p>
          <button type="button" class="primary" onclick={chooseWorkspace}>选择文件夹</button>
        {/if}
      </div>
    {:else}
      {#if chat.timeline.historyCursor}
        <button type="button" class="quiet older" disabled={chat.loadingHistory}
          onclick={() => chat.readHistory(chat.timeline.historyCursor)}>
          {chat.loadingHistory ? "正在加载…" : "加载更早的消息"}
        </button>
      {/if}
      {#each chat.timeline.entries as entry (entry.id)}
        {#if "status" in entry}
          <ActivityEntry {entry} />
        {:else}
          <article class="message" class:user={entry.kind === "user"} class:plan-message={entry.kind === "plan"}
            aria-label={entry.kind === "user" ? "用户消息" : undefined}>
            {#if entry.kind === "user"}
              <div class="message-body">{entry.text || "…"}</div>
            {:else}
              {#if entry.kind === "plan"}<p class="entry-label">计划</p>{/if}
              <MarkdownMessage text={entry.text} />
            {/if}
            {#if chat.timeline.latestQuestion?.id === entry.id}
              {#if reviews.submittedQuestionId === entry.id}
                <p class="muted" role="status">回答已提交</p>
              {:else}
                <button type="button" class="secondary message-question" aria-haspopup="dialog"
                  disabled={!chat.ready || reviews.questionSending} onclick={() => reviews.openMessageQuestion(entry)}>回答问题</button>
              {/if}
            {/if}
          </article>
        {/if}
      {/each}
      <Approvals {reviews} />
    {/if}
  </div>
</section>
