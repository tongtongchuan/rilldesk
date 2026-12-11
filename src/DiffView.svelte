<script lang="ts">
  import { diffLines, type FileChangeKind } from "./diffs";

  let { diff, kind }: { diff: string; kind?: FileChangeKind } = $props();
  const lines = $derived(diffLines(diff, kind));
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (make the scrollable diff reachable by keyboard) -->
<div class="diff-scroll" role="region" tabindex="0" aria-label="统一差异">
  <pre class="diff">{#each lines as line}<span class:added={line.kind === "added"}
  class:removed={line.kind === "removed"}>{line.text + "\n"}</span>{/each}</pre>
</div>
