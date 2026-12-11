<script lang="ts">
  let { label, active, startedAt }: { label: string; active: boolean; startedAt: number | null } = $props();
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
