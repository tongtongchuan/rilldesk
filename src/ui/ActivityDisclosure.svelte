<script lang="ts">
  import type { Snippet } from "svelte";
  import ChatIcon, { type ChatIconName } from "./ChatIcon.svelte";
  import type { Activity } from "../conversation/conversation-items";

  let { icon, label, preview, status, activityStatus, progress, hidePreviewWhenOpen, children }: {
    icon: ChatIconName;
    label: string;
    preview?: string;
    status?: string;
    activityStatus?: Activity["status"];
    progress?: string;
    hidePreviewWhenOpen?: boolean;
    children: Snippet;
  } = $props();
</script>

<details class="activity-entry" class:hide-preview-when-open={hidePreviewWhenOpen}
  class:running={activityStatus === "inProgress"} class:failed={activityStatus === "failed" || activityStatus === "timedOut"}>
  <summary class="activity-summary">
    <ChatIcon name={icon} />
    <span class="activity-heading">
      <span>{label}</span>
      {#if preview}<span class="activity-preview" title={preview}>{preview}</span>{/if}
    </span>
    {#if status}<small class="activity-status" class:completed={activityStatus === "completed"}>{status}</small>{/if}
    <ChatIcon name="chevron" class="activity-chevron" />
    {#if progress}<span class="activity-progress">{progress}</span>{/if}
  </summary>
  <div class="activity-content">{@render children()}</div>
</details>
