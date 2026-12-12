<script lang="ts">
  import DiffView from "./DiffView.svelte";
  import { fileChangeLabel, type ChangeSummary } from "./diffs";

  let { files }: { files: ChangeSummary[] } = $props();
  let dialog: HTMLDialogElement;
  let diffIndex = $state(0);
  const selectedDiff = $derived(files[diffIndex] ?? files[0]);

  export function show() {
    diffIndex = 0;
    dialog.showModal();
  }

  export function isOpen() {
    return dialog.open;
  }
</script>

<dialog class="diff-dialog" bind:this={dialog} aria-labelledby="diff-title">
  <header class="dialog-header">
    <h1 id="diff-title">文件变更</h1>
    <form method="dialog"><button type="submit" class="quiet">关闭</button></form>
  </header>
  {#if selectedDiff}
    <ul class="diff-files" aria-label="变更文件">
      {#each files as file, index}
        <li>
          <button type="button" aria-pressed={selectedDiff === file} onclick={() => { diffIndex = index; }}>
            <code>{fileChangeLabel(file)}</code>
            <span class="diff-counts"><span class="diff-added">+{file.added}</span><span class="diff-removed">−{file.removed}</span></span>
          </button>
        </li>
      {/each}
    </ul>
    <DiffView diff={selectedDiff.diff} kind={selectedDiff.kind} />
  {/if}
</dialog>
