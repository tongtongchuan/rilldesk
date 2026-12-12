<script lang="ts">
  import type { MessageEntry } from "../conversation/conversation-items";
  import type { Reviews } from "./reviews.svelte";

  let { reviews, entry, ready }: { reviews: Reviews; entry: MessageEntry; ready: boolean } = $props();
</script>

{#if reviews.submittedQuestionId === entry.id}
  <p class="muted" role="status">回答已提交</p>
{:else}
  <button type="button" class="secondary message-question" aria-haspopup="dialog"
    disabled={!ready || reviews.questionSending} onclick={() => reviews.openMessageQuestion(entry)}>回答问题</button>
{/if}
