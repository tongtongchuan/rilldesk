<script lang="ts">
  import type { Conversation } from "../conversation/conversation.svelte";
  import ChatIcon from "../ui/ChatIcon.svelte";
  import { threadTitle } from "./threads.svelte";

  let { chat, chooseWorkspace, newThread, openSettings }: {
    chat: Conversation;
    chooseWorkspace: () => void;
    newThread: () => void;
    openSettings: () => void;
  } = $props();
  const locked = $derived(chat.busy || chat.connection.connecting);
  const cliVersion = $derived(chat.connection.info?.userAgent.match(/\/(\d+\.\d+\.\d+[\w.-]*)/)?.[1] ?? "");
</script>

<aside class="sidebar" aria-label="工作区和会话">
  <header class="brand">
    <span class="brand-icon" aria-hidden="true">›_</span>
    <strong>RillDesk</strong>
  </header>

  <div class="sidebar-actions">
    <button type="button" class="workspace-select" onclick={chooseWorkspace}
      title={chat.workspace.path || undefined} disabled={locked}>
      <ChatIcon name="folder" />
      <span class="workspace-label">
        <strong>{chat.workspace.name || "打开工作区"}</strong>
        {#if chat.workspace.path}<small>{chat.workspace.path}</small>{/if}
      </span>
      {#if chat.workspace.path}<ChatIcon name="chevron" class="workspace-chevron" />{/if}
    </button>

    <button type="button" class="new-session" onclick={newThread} disabled={!chat.workspace.path || locked}>
      <ChatIcon name="plus" /> 新会话
    </button>
  </div>

  <nav class="sessions" aria-labelledby="sessions-title">
    <h2 id="sessions-title">会话</h2>
    {#if chat.threads.items.length}
      <ul>
        {#each chat.threads.items as session (session.id)}
          {@const title = threadTitle(session)}
          <li>
            <button type="button" class="session" class:selected={chat.thread?.id === session.id}
              aria-current={chat.thread?.id === session.id ? "true" : undefined}
              disabled={locked || !chat.connection.info} onclick={() => chat.resumeThread(session.id)} title={title}>
              <ChatIcon name="conversation" />
              <span>{title}</span>
            </button>
          </li>
        {/each}
      </ul>
      {#if chat.threads.hasMore}
        <button type="button" class="quiet" disabled={chat.threads.loading || !chat.connection.info}
          onclick={() => chat.threads.loadMore()}>加载更多会话</button>
      {/if}
    {:else if chat.workspace.path}
      <p class="muted sidebar-empty">{chat.connection.connecting ? "正在连接…" : "此工作区暂无会话"}</p>
    {/if}
  </nav>

  <footer class="sidebar-footer">
    <div class="connection-status" role="status">
      <span class="status-dot" class:ready={Boolean(chat.connection.info)}></span>
      <span>{chat.connection.connecting ? "正在连接" : chat.connection.info ? ("Codex " + cliVersion) : "Codex 未连接"}</span>
    </div>
    <button type="button" class="quiet settings-trigger" aria-haspopup="dialog" onclick={openSettings}>
      <ChatIcon name="settings" /> 设置
    </button>
  </footer>
</aside>
