<script lang="ts">
  import DiffView from "./DiffView.svelte";
  import { fileChangeLabel } from "./diffs";
  import MarkdownMessage from "./MarkdownMessage.svelte";
  import { activityLabels, type Activity } from "./conversation-items";

  let { entry }: { entry: Activity } = $props();
  const reasoning = $derived(entry.kind === "reasoning" ? entry.summary.filter(Boolean).join("\n\n").trim() : "");
  const previewSource = $derived(entry.kind === "reasoning" && entry.status === "inProgress"
    ? entry.summary.filter((part) => part.trim()).at(-1) ?? reasoning : reasoning);
  const preview = $derived(previewSource.trim().split("\n", 1)[0].replace(/^#+\s+/, "").replace(/^\*\*(.*?)\*\*$/, "$1"));
  const planDone = $derived(entry.kind === "planProgress" ? entry.steps.filter(({ status }) => status === "completed").length : 0);
</script>

{#if entry.kind === "reasoning"}
  {#if reasoning}
    <details class="tool-entry activity-entry reasoning-entry">
      <summary>
        <span class="activity-heading">
          <span>思考摘要</span>
          <span class="activity-preview">{preview}</span>
          {#if entry.status === "inProgress"}<small>思考中</small>{/if}
        </span>
      </summary>
      <div class="activity-content"><MarkdownMessage text={reasoning} /></div>
    </details>
  {/if}
{:else if entry.kind === "planProgress"}
  <details class="tool-entry activity-entry">
    <summary>
      <span class="activity-heading">
        <span>计划进度</span>
        <small>{planDone} / {entry.steps.length} 已完成</small>
      </span>
    </summary>
    <div class="activity-content">
      {#if entry.explanation}<p>{entry.explanation}</p>{/if}
      <ol class="plan-steps">
        {#each entry.steps as step}
          <li>{step.text}
            <small>{step.status === "completed" ? "已完成" : step.status === "inProgress" && entry.status === "inProgress" ? "进行中" : "待完成"}</small>
          </li>
        {/each}
      </ol>
    </div>
  </details>
{:else}
  <details class="tool-entry activity-entry" class:running={entry.status === "inProgress"}>
    <summary>
      <span class="activity-heading">
        <span>{entry.label}</span>
        {#if entry.text}<code class="activity-preview" title={entry.text}>{entry.text}</code>{/if}
        {#if entry.changes?.length}<small>{entry.changes.length} 个文件</small>{/if}
        <small>{activityLabels[entry.status]}</small>
      </span>
      {#if entry.progress && entry.status === "inProgress"}<span class="activity-progress">{entry.progress}</span>{/if}
    </summary>
    <div class="activity-content">
      {#if entry.cwd}<p class="tool-cwd">工作目录 <code>{entry.cwd}</code></p>{/if}
      {#if entry.exitCode !== undefined || entry.durationMs !== undefined}
        <p class="tool-cwd activity-meta">
          {#if entry.exitCode !== undefined}<span>退出码 {entry.exitCode}</span>{/if}
          {#if entry.durationMs !== undefined}<span>{entry.durationMs} ms</span>{/if}
        </p>
      {/if}
      {#if entry.argumentsText}
        <p class="tool-cwd">参数</p>
        <pre aria-label="参数">{entry.argumentsText}</pre>
      {/if}
      {#if entry.error}<p class="activity-error">{entry.error}</p>{/if}
      {#if entry.output}<pre aria-label="工具输出">{entry.output}</pre>{/if}
      {#each entry.changes ?? [] as change}
        <details class="file-entry">
          <summary><code>{fileChangeLabel(change)}</code></summary>
          {#if change.diff}<DiffView diff={change.diff} kind={change.kind} />{/if}
        </details>
      {/each}
    </div>
  </details>
{/if}
