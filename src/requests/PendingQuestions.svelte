<script lang="ts">
  import type { Reviews } from "./reviews.svelte";

  let { reviews }: { reviews: Reviews } = $props();
  const requests = $derived(reviews.questionRequests);
</script>

{#if requests.length}
  <div class="pending-questions" role="group" aria-label="待回答的问题">
    {#each requests as request (request.id)}
      <button type="button" class="secondary" aria-haspopup="dialog" disabled={reviews.questionSending}
        onclick={() => reviews.openToolQuestion(request)}>
        {requests.length === 1 ? "回答 Codex 的问题" : request.questions[0].header || request.questions[0].title}
      </button>
    {/each}
  </div>
{/if}
