<script lang="ts">
  import ChatIcon from "./ChatIcon.svelte";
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
  const icon = $derived(entry.kind === "reasoning" ? "reasoning" : entry.kind === "planProgress" ? "plan" : entry.icon ?? "tool");
</script>

{#if entry.kind !== "reasoning" || reasoning}
  <details class="activity-entry" class:reasoning-entry={entry.kind === "reasoning"}
    class:running={entry.status === "inProgress"} class:failed={entry.status === "failed" || entry.status === "timedOut"}>
    <summary class="activity-summary">
      <ChatIcon name={icon} />
      <span class="activity-heading">
        {#if entry.kind === "reasoning"}
          <span>思考摘要</span>
          <span class="activity-preview" title={preview}>{preview}</span>
        {:else if entry.kind === "planProgress"}
          <span>计划进度</span>
          <span class="activity-preview">{planDone} / {entry.steps.length} 已完成</span>
        {:else}
          <span>{entry.label}</span>
          {#if entry.text}<span class="activity-preview" title={entry.text}>{entry.text}</span>{/if}
          {#if entry.changes?.length}<span class="activity-preview">{entry.changes.length} 个文件</span>{/if}
        {/if}
      </span>
      {#if entry.kind === "tool"}
        <small class="activity-status" class:completed={entry.status === "completed"}>{activityLabels[entry.status]}</small>
      {:else if entry.status === "inProgress"}
        <small class="activity-status">{entry.kind === "reasoning" ? "思考中" : "进行中"}</small>
      {/if}
      <ChatIcon name="chevron" class="activity-chevron" />
      {#if entry.kind === "tool" && entry.progress && entry.status === "inProgress"}
        <span class="activity-progress">{entry.progress}</span>
      {/if}
    </summary>
    <div class="activity-content">
      {#if entry.kind === "reasoning"}
        <MarkdownMessage text={reasoning} />
      {:else if entry.kind === "planProgress"}
        {#if entry.explanation}<p>{entry.explanation}</p>{/if}
        <ol class="plan-steps">
          {#each entry.steps as step}
            <li>{step.text}
              <small>{step.status === "completed" ? "已完成" : step.status === "inProgress" && entry.status === "inProgress" ? "进行中" : "待完成"}</small>
            </li>
          {/each}
        </ol>
      {:else}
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
      {/if}
    </div>
  </details>
{/if}
