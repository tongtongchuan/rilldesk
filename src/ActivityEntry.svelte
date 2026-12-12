<script lang="ts">
  import ActivityDisclosure from "./ActivityDisclosure.svelte";
  import DiffView from "./DiffView.svelte";
  import { fileChangeLabel } from "./diffs";
  import MarkdownMessage from "./MarkdownMessage.svelte";
  import { activityLabels, type Activity } from "./conversation-items";

  let { entry }: { entry: Activity } = $props();
  const reasoning = $derived(entry.kind === "reasoning" ? entry.summary.filter(Boolean).join("\n\n").trim() : "");
  const summary = $derived.by(() => {
    const running = entry.status === "inProgress";
    if (entry.kind === "reasoning") {
      const latest = running ? entry.summary.filter((part) => part.trim()).at(-1) : undefined;
      const preview = (latest ?? reasoning).trim().split("\n", 1)[0]
        .replace(/^#+\s+/, "").replace(/^\*\*(.*?)\*\*$/, "$1");
      return {
        icon: "reasoning" as const, label: "思考摘要", preview,
        status: running ? "思考中" : undefined, hidePreviewWhenOpen: true,
      };
    }
    if (entry.kind === "planProgress") {
      const done = entry.steps.filter(({ status }) => status === "completed").length;
      return {
        icon: "plan" as const, label: "计划进度", preview: `${done} / ${entry.steps.length} 已完成`,
        status: running ? activityLabels.inProgress : undefined,
      };
    }
    const fileCount = entry.changes?.length;
    return {
      icon: entry.icon ?? ("tool" as const), label: entry.label,
      preview: [entry.text, fileCount ? `${fileCount} 个文件` : ""].filter(Boolean).join(" · "),
      status: activityLabels[entry.status], progress: running ? entry.progress : undefined,
    };
  });
</script>

{#if entry.kind !== "reasoning" || reasoning}
  <ActivityDisclosure {...summary} activityStatus={entry.status}>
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
  </ActivityDisclosure>
{/if}
