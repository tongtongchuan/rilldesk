<script lang="ts">
  import ActivityDisclosure from "../ui/ActivityDisclosure.svelte";
  import DiffView from "../diff/DiffView.svelte";
  import { fileChangeLabel } from "../diff/diffs";
  import MarkdownMessage from "./MarkdownMessage.svelte";
  import { activityLabels, type Activity } from "./conversation-items";

  let { entry }: { entry: Activity } = $props();
  const running = $derived(entry.status === "inProgress");

  function reasoningPreview(parts: string[]) {
    const text = running ? parts[parts.length - 1] : parts[0];
    return text.trim().split("\n", 1)[0].replace(/^#+\s+/, "").replace(/^\*\*(.*?)\*\*$/, "$1");
  }
</script>

{#if entry.kind === "reasoning"}
  {@const parts = entry.summary.filter((part) => part.trim())}
  {#if parts.length}
    <ActivityDisclosure icon="reasoning" label="思考摘要" activityStatus={entry.status}
      preview={reasoningPreview(parts)} hidePreviewWhenOpen status={running ? "思考中" : undefined}>
      <MarkdownMessage text={parts.join("\n\n").trim()} />
    </ActivityDisclosure>
  {/if}
{:else if entry.kind === "planProgress"}
  {@const done = entry.steps.filter(({ status }) => status === "completed").length}
  <ActivityDisclosure icon="plan" label="计划进度" activityStatus={entry.status}
    preview={`${done} / ${entry.steps.length} 已完成`} status={running ? activityLabels.inProgress : undefined}>
    {#if entry.explanation}<p>{entry.explanation}</p>{/if}
    <ol class="plan-steps">
      {#each entry.steps as step}
        <li>{step.text}
          <small>{step.status === "completed" ? "已完成" : step.status === "inProgress" && running ? "进行中" : "待完成"}</small>
        </li>
      {/each}
    </ol>
  </ActivityDisclosure>
{:else}
  {@const fileCount = entry.changes?.length}
  <ActivityDisclosure icon={entry.icon ?? "tool"} label={entry.label} activityStatus={entry.status}
    preview={[entry.text, fileCount ? `${fileCount} 个文件` : ""].filter(Boolean).join(" · ")}
    status={activityLabels[entry.status]} progress={running ? entry.progress : undefined}>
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
  </ActivityDisclosure>
{/if}
