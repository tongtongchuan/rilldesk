<script lang="ts">
  import PendingQuestions from "../requests/PendingQuestions.svelte";
  import type { Settings } from "../settings/settings.svelte";
  import type { SettingId } from "../settings/workspace-config";
  import ChatIcon, { type ChatIconName } from "../ui/ChatIcon.svelte";
  import type { Conversation } from "./conversation.svelte";
  import TurnStatus from "./TurnStatus.svelte";

  let { chat, settings, openSettings }: {
    chat: Conversation;
    settings: Settings;
    openSettings: () => void;
  } = $props();
  let composer: HTMLTextAreaElement;
  const composerSettingIcons: Partial<Record<SettingId, ChatIconName>> = {
    effort: "reasoning", sandbox: "shield", permissionProfile: "shield", approval: "approval",
  };
  const modelContext = $derived(chat.workspace.path
    && [settings.activeProviderName, settings.activeModel].filter(Boolean).join(" · "));
  const composerSettings = $derived((chat.thread ? settings.confirmedSettings : settings.workspaceSettings).flatMap((setting) => {
    const icon = composerSettingIcons[setting.id];
    return chat.workspace.path && icon ? [{ ...setting, icon }] : [];
  }));

  export function focus() {
    composer.focus();
  }
</script>

<footer class="composer-region">
  <div class="content-width">
    {#if chat.connection.failure}
      <div class="error-banner">
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (allow keyboard scrolling of long errors in WebKit) -->
        <p role="alert" tabindex="0">{chat.connection.failure}</p>
        {#if !chat.connection.info}
          <button type="button" class="quiet" disabled={chat.connection.connecting} onclick={openSettings}>检查连接</button>
        {:else}
          <button type="button" class="quiet" onclick={() => chat.connection.failure = ""}>关闭提示</button>
        {/if}
      </div>
    {/if}
    <PendingQuestions reviews={chat.reviews} />
    <TurnStatus {chat} />
    <form class="composer" onsubmit={(event) => { event.preventDefault(); void chat.sendPrompt(); }}>
      <label class="visually-hidden" for="prompt">输入任务</label>
      <textarea id="prompt" rows="2" bind:this={composer} bind:value={chat.workspace.draft}
        placeholder={chat.workspace.path ? "让 Codex 做什么？" : "打开工作区后开始会话"}
        disabled={!chat.workspace.path}
        onkeydown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
            event.preventDefault();
            void chat.sendPrompt();
          }
        }}></textarea>
      <div class="composer-actions">
        <div class="composer-context">
          {#if modelContext}
            <span class="composer-detail composer-model" title={modelContext}>
              <ChatIcon name="model" />
              <span class="detail-text">
                {settings.activeModel}{#if settings.activeProviderName}<span class="composer-provider">&nbsp;· {settings.activeProviderName}</span>{/if}
              </span>
            </span>
          {/if}
          {#each composerSettings as { id, label, value, icon } (id)}
            <span class="composer-detail composer-setting" title={label + " · " + value}>
              <ChatIcon name={icon} />
              <span class="visually-hidden">{label} </span><span class="detail-text">{value}</span>
            </span>
          {/each}
          <div class="mode-control">
            <ChatIcon name="plan" />
            <label class="visually-hidden" for="turn-mode">会话模式</label>
            <select id="turn-mode" value={chat.turnMode} onchange={(event) => chat.selectMode(event.currentTarget.value)}
              disabled={!chat.workspace.path || chat.busy}>
              <option value="default">默认模式</option>
              <option value="plan">计划模式</option>
            </select>
            <ChatIcon name="chevron" class="mode-chevron" />
          </div>
        </div>
        {#if chat.currentTurn}
          <button type="button" class="composer-submit" disabled={chat.interrupting} onclick={() => chat.interrupt()}>
            <ChatIcon name="stop" /> 停止
          </button>
        {:else}
          {#if chat.workspace.path}<kbd class="composer-shortcut" aria-hidden="true">Ctrl / ⌘ + ↵</kbd>{/if}
          <button type="submit" class="composer-submit" aria-keyshortcuts="Control+Enter Meta+Enter"
            disabled={chat.busy || !chat.ready || !chat.workspace.draft.trim()}>
            <ChatIcon name="send" /> 发送
          </button>
        {/if}
      </div>
    </form>
  </div>
</footer>
