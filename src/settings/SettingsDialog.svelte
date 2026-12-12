<script lang="ts">
  import type { Connection } from "../codex/connection.svelte";
  import ProviderEditor from "./ProviderEditor.svelte";
  import type { Settings } from "./settings.svelte";

  let { settings, connection, busy, hasSession, connect }: {
    settings: Settings;
    connection: Connection;
    busy: boolean;
    hasSession: boolean;
    connect: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  const workspace = $derived(settings.workspace);
  const prefs = $derived(workspace.prefs);

  export function show() {
    dialog.showModal();
    void settings.refresh();
  }

  export function isOpen() {
    return dialog.open;
  }
</script>

<dialog bind:this={dialog} aria-labelledby="settings-title">
  <header class="dialog-header">
    <!-- svelte-ignore a11y_autofocus (announce the modal title and start at the workspace settings) -->
    <h1 id="settings-title" tabindex="-1" autofocus>设置</h1>
    <form method="dialog"><button class="quiet" type="submit">关闭</button></form>
  </header>

  {#if workspace.path}
    <section class="settings-section workspace-settings" aria-labelledby="workspace-settings-title">
      <h2 id="workspace-settings-title">工作区生效设置</h2>
      <p class="muted path"><code>{workspace.path}</code></p>
      <h3>新会话</h3>
      <dl class="effective-settings">
        {#each settings.workspaceSettings as setting (setting.id)}
          <div>
            <dt>{setting.label}</dt>
            <dd>
              {setting.value}
              {#if setting.source}<small>{setting.source}</small>{/if}
            </dd>
          </div>
        {/each}
      </dl>
      {#if settings.configError}<p class="form-error" role="status">读取 Codex 配置失败。{settings.configError}</p>{/if}
      {#if hasSession}
        <h3>当前会话</h3>
        <dl class="effective-settings">
          <div><dt>供应商</dt><dd>{settings.activeProviderName}</dd></div>
          <div><dt>模型</dt><dd>{settings.activeModel || "Codex 默认"}</dd></div>
          {#each settings.confirmedSettings as setting (setting.id)}
            <div><dt>{setting.label}</dt><dd>{setting.value}</dd></div>
          {/each}
        </dl>
      {/if}
    </section>
  {/if}

  <section class="settings-section">
    <h2>Codex 连接</h2>
    <label for="binary">Codex 可执行文件</label>
    <div class="input-row">
      <input id="binary" bind:value={workspace.binary} placeholder="codex" />
      <button type="button" class="secondary" disabled={connection.connecting || busy} onclick={connect}>重新连接</button>
    </div>
    {#if connection.info?.codexHome}<p class="muted path">配置目录 <code>{connection.info.codexHome}</code></p>{/if}
    {#if connection.failure && !connection.info}<p class="form-error" role="alert">{connection.failure}</p>{/if}
  </section>

  <section class="settings-section">
    <div class="settings-heading">
      <h2>新会话设置</h2>
      <button type="button" class="quiet" onclick={() => settings.inheritConfig()}>全部跟随 Codex 配置</button>
    </div>
    <ProviderEditor {settings} connected={Boolean(connection.info)} />

    <div class="settings-grid">
      <div class="field">
        <label for="model">模型 ID</label>
        <input id="model" list="available-models" bind:value={prefs.model} placeholder="跟随 Codex 配置"
          spellcheck="false" oninput={() => { prefs.effort = ""; }} />
        <datalist id="available-models">
          {#each settings.models as model}
            <option value={model.model}>{model.displayName}</option>
          {/each}
        </datalist>
      </div>
      <div class="field">
        <label for="effort">推理强度</label>
        <select id="effort" bind:value={prefs.effort}>
          <option value="">跟随 Codex 配置</option>
          {#if prefs.effort && !settings.effortOptions.includes(prefs.effort)}
            <option value={prefs.effort}>{prefs.effort}</option>
          {/if}
          {#each settings.effortOptions as effort}
            <option value={effort}>{effort}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="sandbox">沙箱</label>
        <select id="sandbox" bind:value={prefs.sandbox}>
          <option value="">跟随 Codex 配置</option>
          <option value="read-only">只读</option>
          <option value="workspace-write">工作区可写</option>
        </select>
      </div>
      <div class="field">
        <label for="approval-policy">命令审批</label>
        <select id="approval-policy" bind:value={prefs.approval}>
          <option value="on-request">按需确认</option>
          <option value="">跟随 Codex 配置</option>
        </select>
      </div>
    </div>
    {#if settings.catalogError}<p class="muted form-error">模型列表读取失败。可以手动输入模型 ID。{settings.catalogError}</p>{/if}
  </section>
</dialog>
