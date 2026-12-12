<script lang="ts">
  import type { Thread } from "../codex/client";
  import ChatIcon from "../ui/ChatIcon.svelte";
  import { threadTitle } from "../workspace/threads.svelte";
  import type { Workspace } from "../workspace/workspace.svelte";

  let { workspace, thread, hasChanges, openSettings, openDiff }: {
    workspace: Workspace;
    thread: Thread | null;
    hasChanges: boolean;
    openSettings: () => void;
    openDiff: () => void;
  } = $props();
  const conversationTitle = $derived(thread ? threadTitle(thread) : "新会话");
</script>

<header class="topbar">
  <div class="conversation-title">
    <h1 id="chat-title" tabindex="-1" title={conversationTitle}>{conversationTitle}</h1>
    {#if workspace.name}<p class="conversation-workspace" title={workspace.path}>{workspace.name}</p>{/if}
  </div>
  <div class="conversation-actions">
    {#if workspace.path}
      {@const settingsLabel = "工作区设置"}
      <button type="button" class="quiet" aria-haspopup="dialog" aria-label={settingsLabel} title={settingsLabel} onclick={openSettings}>
        <ChatIcon name="settings" /> <span>{settingsLabel}</span>
      </button>
    {/if}
    {#if hasChanges}
      <button type="button" class="secondary" aria-haspopup="dialog" onclick={openDiff}>
        <ChatIcon name="diff" /> <span>查看变更</span>
      </button>
    {/if}
  </div>
</header>
