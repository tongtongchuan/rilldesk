<script lang="ts">
  import { isTauri } from "@tauri-apps/api/core";
  import { open } from "@tauri-apps/plugin-dialog";
  import { onMount } from "svelte";
  import {
    CodexClient, errorMessage, object, string,
    type Initialization, type JsonObject, type Model, type Page, type Provider,
    type Providers, type RequestId, type ServerEvent, type Thread, type ThreadSession, type Turn,
  } from "./codex";

  type Preferences = {
    providerId: string;
    model: string;
    effort: string;
    sandbox: "read-only" | "workspace-write";
    approval: "on-request" | "";
  };

  type SavedSettings = {
    binary: string;
    workspace: string;
    workspaces: Record<string, Preferences>;
  };

  type Entry = {
    id: string;
    kind: "user" | "agent" | "command" | "files" | "plan";
    text: string;
    output?: string;
  };

  type Approval = { id: RequestId; turnId: string; label: string; detail: string; reason: string };

  type ProviderForm = {
    original?: Provider;
    name: string;
    baseUrl: string;
    envKey: string;
  };

  const defaults: Preferences = {
    providerId: "", model: "", effort: "", sandbox: "read-only", approval: "on-request",
  };
  const settingsKey = "rilldesk.settings.v1";

  function loadSettings(): SavedSettings {
    try {
      const value = JSON.parse(localStorage.getItem(settingsKey) ?? "{}") as Partial<SavedSettings> | null;
      return {
        binary: value?.binary || "codex",
        workspace: value?.workspace || "",
        workspaces: value?.workspaces || {},
      };
    } catch {
      return { binary: "codex", workspace: "", workspaces: {} };
    }
  }

  const saved = loadSettings();
  let binary = $state(saved.binary);
  let workspace = $state(saved.workspace);
  let prefs = $state<Preferences>({ ...defaults, ...saved.workspaces[""], ...saved.workspaces[saved.workspace] });
  let settingsDialog: HTMLDialogElement;
  let diffDialog: HTMLDialogElement;
  let transcript: HTMLElement;
  let composer: HTMLTextAreaElement;

  let client: CodexClient | undefined;
  let connection = $state<Initialization | null>(null);
  let connecting = $state(false);
  let failure = $state("");
  let settingsError = $state("");
  let catalogError = $state("");
  let providers = $state<Provider[]>([]);
  let defaultProviderId = $state("");
  let models = $state<Model[]>([]);
  let providerForm = $state<ProviderForm | null>(null);
  let savingProvider = $state(false);
  let threads = $state<Thread[]>([]);
  let threadsCursor = $state<string | null>(null);
  let thread = $state<Thread | null>(null);
  let historyCursor = $state<string | null>(null);
  let loadingHistory = $state(false);
  let switching = $state(false);
  let timeline = $state<Entry[]>([]);
  let approvals = $state<Approval[]>([]);
  let answering = $state<RequestId[]>([]);
  let currentTurn = $state("");
  let submitting = $state(false);
  let interrupting = $state(false);
  let turnDiff = $state("");
  let prompt = $state("");
  let followOutput = true;
  let scrollFrame = 0;

  const busy = $derived(submitting || switching || Boolean(currentTurn));
  const providerId = $derived(prefs.providerId || defaultProviderId);
  const selectedProvider = $derived(providers.find((provider) => provider.id === providerId));
  const selectedModel = $derived(models.find((model) => model.model === prefs.model));
  const effortOptions = $derived(
    selectedModel?.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort) ?? [],
  );
  const diff = $derived(turnDiff || timeline.filter((item) => item.kind === "files")
    .map((item) => item.output ?? "").filter(Boolean).join("\n"));
  const workspaceName = $derived(workspace.split(/[\\/]/).filter(Boolean).at(-1) ?? workspace);
  const activeProvider = $derived(thread?.modelProvider || providerId);
  const activeModel = $derived(thread ? thread.model : prefs.model.trim());
  const activeProviderName = $derived(providers.find(({ id }) => id === activeProvider)?.name ?? activeProvider);
  const cliVersion = $derived(connection?.userAgent.match(/\/(\d+\.\d+\.\d+[\w.-]*)/)?.[1] ?? "");

  $effect(() => {
    saved.workspaces[workspace] = { ...prefs };
    localStorage.setItem(settingsKey, JSON.stringify({ binary, workspace, workspaces: saved.workspaces }));
  });

  onMount(() => {
    if (isTauri()) void connect();
    else failure = "请在桌面应用中打开此界面。";
    return () => {
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
      void client?.close().catch(() => {});
    };
  });

  async function connect() {
    if (connecting || busy) return;
    connecting = true;
    connection = null;
    failure = "";
    settingsError = "";
    await client?.close().catch(() => {});
    clearThread();
    threads = [];
    threadsCursor = null;
    providers = [];
    defaultProviderId = "";
    models = [];

    const next = new CodexClient(
      (event) => { if (client === next) receive(event); },
      (reason) => {
        if (client !== next) return;
        connection = null;
        currentTurn = "";
        approvals = [];
        answering = [];
        interrupting = false;
        failure = reason;
      },
    );
    client = next;
    try {
      connection = await next.connect(binary.trim() || "codex");
      await refreshProviders();
      await Promise.all([refreshThreads(), refreshModels()]);
    } catch (error) {
      failure = errorMessage(error);
    } finally {
      connecting = false;
    }
  }

  async function refreshProviders() {
    const response = await client?.request<Providers>("modelProvider/list");
    if (!response) return;
    providers = response.data;
    defaultProviderId = response.defaultProviderId;
  }

  async function refreshModels() {
    const connectionAtRequest = client;
    const selectedId = providerId;
    models = [];
    catalogError = "";
    if (!connection || !connectionAtRequest) return;
    try {
      const result = await connectionAtRequest.request<Page<Model>>(
        "model/list", selectedId ? { modelProvider: selectedId, limit: 100 } : { limit: 100 },
      );
      if (client === connectionAtRequest && providerId === selectedId) models = result.data;
    } catch (error) {
      if (client === connectionAtRequest && providerId === selectedId) {
        catalogError = errorMessage(error);
      }
    }
  }

  function selectProvider(id: string) {
    prefs.providerId = id;
    prefs.model = "";
    prefs.effort = "";
    void refreshModels();
  }

  async function refreshThreads(cursor: string | null = null) {
    const cwd = workspace;
    const connectionAtRequest = client;
    if (!cwd || !connection || !connectionAtRequest) return;
    try {
      const result = await connectionAtRequest.request<Page<Thread>>("thread/list", {
        cwd, cursor, limit: 30, modelProviders: [],
        sourceKinds: ["appServer", "cli", "vscode", "exec"],
        sortKey: "updated_at",
      });
      if (workspace !== cwd || client !== connectionAtRequest) return;
      const existing = new Set(threads.map(({ id }) => id));
      threads = cursor ? [...threads, ...result.data.filter(({ id }) => !existing.has(id))] : result.data;
      threadsCursor = result.nextCursor;
    } catch (error) {
      if (workspace === cwd && client === connectionAtRequest) failure = errorMessage(error);
    }
  }

  async function chooseWorkspace() {
    if (busy) return;
    try {
      const path = await open({ directory: true, multiple: false, title: "打开工作区" });
      if (typeof path !== "string" || path === workspace || busy) return;
      workspace = path;
      prefs = { ...defaults, ...saved.workspaces[""], ...saved.workspaces[path] };
      clearThread();
      threads = [];
      threadsCursor = null;
      failure = "";
      await Promise.all([refreshThreads(), refreshModels()]);
    } catch (error) {
      failure = errorMessage(error);
    }
  }

  function clearThread() {
    if (thread && connection) void client?.request("thread/unsubscribe", { threadId: thread.id }).catch(() => {});
    thread = null;
    timeline = [];
    approvals = [];
    answering = [];
    currentTurn = "";
    interrupting = false;
    turnDiff = "";
    historyCursor = null;
    followOutput = true;
  }

  function newThread() {
    if (busy) return;
    clearThread();
    failure = "";
    composer?.focus();
  }

  function threadTitle(value: Thread) {
    return value.name || value.preview || "新会话";
  }

  function rememberThread(session: ThreadSession) {
    thread = { ...session.thread, model: session.model, modelProvider: session.modelProvider };
  }

  async function resumeThread(id: string) {
    if (!client || busy || id === thread?.id) return;
    clearThread();
    switching = true;
    failure = "";
    try {
      const session = await client.request<ThreadSession>("thread/resume", { threadId: id, excludeTurns: true });
      rememberThread(session);
      await readHistory(null);
    } catch (error) {
      failure = errorMessage(error);
    } finally {
      switching = false;
    }
  }

  async function readHistory(cursor: string | null) {
    if (!client || !thread || loadingHistory) return;
    const threadId = thread.id;
    loadingHistory = true;
    try {
      const history = await client.request<Page<Turn>>("thread/turns/list", {
        threadId, cursor, limit: 20, sortDirection: "desc", itemsView: "full",
      });
      if (thread?.id !== threadId) return;
      const entries = history.data.reverse().flatMap((turn) => turn.items.map(entryFrom).filter(isEntry));
      historyCursor = history.nextCursor;
      const seen = new Set(timeline.map(({ id }) => id));
      timeline = [...entries.filter(({ id }) => !seen.has(id)), ...timeline];
      if (cursor === null) scrollToEnd();
    } catch (error) {
      if (thread?.id === threadId) failure = errorMessage(error);
    } finally {
      loadingHistory = false;
    }
  }

  async function sendPrompt() {
    const text = prompt.trim();
    const currentClient = client;
    if (!text || !workspace || !currentClient || !connection || busy) return;
    submitting = true;
    failure = "";
    followOutput = true;
    try {
      const starting = !thread;
      if (starting) {
        const params: JsonObject = { cwd: workspace, sandbox: prefs.sandbox };
        if (providerId) params.modelProvider = providerId;
        if (prefs.model.trim()) params.model = prefs.model.trim();
        if (prefs.approval) Object.assign(params, { approvalPolicy: prefs.approval, approvalsReviewer: "user" });
        const session = await currentClient.request<ThreadSession>("thread/start", params);
        rememberThread(session);
      }
      const threadId = thread?.id;
      if (!threadId) return;
      const params: JsonObject = { threadId, input: [{ type: "text", text, text_elements: [] }] };
      if (starting && prefs.effort) params.effort = prefs.effort;
      turnDiff = "";
      await currentClient.request("turn/start", params);
      if (prompt.trim() === text) prompt = "";
    } catch (error) {
      failure = errorMessage(error);
    } finally {
      submitting = false;
    }
  }

  async function interrupt() {
    if (!client || !thread || !currentTurn || interrupting) return;
    interrupting = true;
    try {
      await client.request("turn/interrupt", { threadId: thread.id, turnId: currentTurn });
    } catch (error) {
      failure = errorMessage(error);
      interrupting = false;
    }
  }

  function isEntry(value: Entry | null): value is Entry {
    return value !== null;
  }

  function entryFrom(item: JsonObject): Entry | null {
    const id = string(item.id);
    if (!id) return null;
    switch (item.type) {
      case "userMessage": {
        const parts = Array.isArray(item.content) ? item.content : [];
        const text = parts.map((part) => string(object(part).text)).filter(Boolean).join("\n");
        return { id, kind: "user", text: text || "附加内容" };
      }
      case "agentMessage": return { id, kind: "agent", text: string(item.text) };
      case "plan": return { id, kind: "plan", text: string(item.text) };
      case "commandExecution":
        return { id, kind: "command", text: string(item.command), output: string(item.aggregatedOutput) };
      case "fileChange": {
        const changes = Array.isArray(item.changes) ? item.changes.map(object) : [];
        return {
          id, kind: "files",
          text: changes.map((change) => string(change.path)).filter(Boolean).join("\n"),
          output: changes.map((change) => string(change.diff)).filter(Boolean).join("\n"),
        };
      }
      default: return null;
    }
  }

  function storeEntry(entry: Entry) {
    const previous = timeline.findIndex(({ id }) => id === entry.id);
    if (previous === -1) timeline.push(entry);
    else timeline[previous] = entry;
    if (entry.kind === "user" && thread && !thread.preview) thread.preview = entry.text;
    scrollToEnd();
  }

  function scrollToEnd() {
    if (!followOutput || scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (followOutput && transcript) transcript.scrollTop = transcript.scrollHeight;
    });
  }

  function receive({ method, params, id }: ServerEvent) {
    if (id !== undefined) {
      const command = method === "item/commandExecution/requestApproval";
      const files = method === "item/fileChange/requestApproval";
      if ((!command && !files) || params.threadId !== thread?.id) {
        void client?.rejectRequest(id).catch(() => {});
        return;
      }
      const host = string(object(params.networkApprovalContext).host);
      const detail = host || string(params.command) || string(params.grantRoot) || string(params.cwd);
      approvals.push({
        id, turnId: string(params.turnId),
        label: host ? "批准网络访问" : command ? "批准命令" : "批准文件修改",
        detail, reason: string(params.reason),
      });
      scrollToEnd();
      return;
    }
    if (params.threadId !== thread?.id || !thread) return;
    switch (method) {
      case "turn/started":
        currentTurn = string(object(params.turn).id);
        break;
      case "turn/completed": {
        const turn = object(params.turn);
        if (turn.id === currentTurn) currentTurn = "";
        interrupting = false;
        if (turn.status === "failed") failure = string(object(turn.error).message) || "Codex 执行失败。";
        approvals = approvals.filter((approval) => approval.turnId !== turn.id);
        void refreshThreads();
        break;
      }
      case "item/started":
      case "item/completed": {
        const item = entryFrom(object(params.item));
        if (item) storeEntry(item);
        break;
      }
      case "item/agentMessage/delta":
      case "item/commandExecution/outputDelta": {
        const itemId = string(params.itemId);
        const delta = string(params.delta);
        if (!itemId || !delta) break;
        const item = timeline.find((entry) => entry.id === itemId);
        if (item) {
          if (method === "item/agentMessage/delta") item.text += delta;
          else item.output = (item.output ?? "") + delta;
          scrollToEnd();
        } else if (method === "item/agentMessage/delta") {
          storeEntry({ id: itemId, kind: "agent", text: delta });
        }
        break;
      }
      case "turn/diff/updated":
        turnDiff = string(params.diff);
        break;
      case "serverRequest/resolved":
        approvals = approvals.filter(({ id }) => id !== params.requestId);
        break;
    }
  }

  async function answerApproval(id: RequestId, decision: "accept" | "decline") {
    if (!client || answering.includes(id)) return;
    answering.push(id);
    try {
      await client.respond(id, { decision });
      approvals = approvals.filter((approval) => approval.id !== id);
    } catch (error) {
      failure = errorMessage(error);
    } finally {
      answering = answering.filter((pending) => pending !== id);
    }
  }

  function editProvider(provider?: Provider) {
    settingsError = "";
    providerForm = {
      original: provider,
      name: provider?.name ?? "",
      baseUrl: provider?.baseUrl ?? "",
      envKey: provider?.settings.type === "customGateway" ? provider.settings.auth.envKey ?? "" : "",
    };
  }

  function editableKey(form: ProviderForm) {
    return form.original?.settings.type !== "customGateway"
      || form.original.settings.auth.mode !== "externallyConfigured";
  }

  async function saveProvider() {
    if (!client || !providerForm || savingProvider) return;
    const form = providerForm;
    const original = form.original;
    const name = form.name.trim();
    const baseUrl = form.baseUrl.trim();
    const envKey = form.envKey.trim();
    if (!name || (!original && !baseUrl)) {
      settingsError = "请输入名称和 Base URL。";
      return;
    }

    savingProvider = true;
    settingsError = "";
    try {
      if (baseUrl && !["http:", "https:"].includes(new URL(baseUrl).protocol)) {
        throw new Error("Base URL 使用 HTTP 或 HTTPS。");
      }
      const patch: JsonObject = { type: "customGateway" };
      const originalKey = original?.settings.type === "customGateway" ? original.settings.auth.envKey ?? "" : "";
      if (!original || name !== original.name) patch.name = name;
      if (baseUrl && baseUrl !== original?.baseUrl) patch.baseUrl = baseUrl;
      if (editableKey(form) && envKey !== originalKey) patch.envKey = envKey || null;

      if (Object.keys(patch).length > 1) {
        if (original) patch.providerId = original.id;
        const { provider } = await client.request<{ provider: Provider }>(
          "modelProvider/config/write", { settings: patch },
        );
        providers = [...providers.filter(({ id }) => id !== provider.id), provider]
          .sort((left, right) => left.name.localeCompare(right.name));
        if (provider.id !== providerId) selectProvider(provider.id);
        else void refreshModels();
      }
      providerForm = null;
    } catch (error) {
      settingsError = errorMessage(error);
    } finally {
      savingProvider = false;
    }
  }
</script>

<a class="skip-link" href="#chat-title">跳到会话</a>
<div class="desktop">
  <aside class="sidebar">
    <header class="brand">
      <span class="brand-icon" aria-hidden="true">›_</span>
      <strong>RillDesk</strong>
    </header>

    <button type="button" class="workspace-select" onclick={chooseWorkspace} disabled={busy}>
      <span class="folder-icon" aria-hidden="true"></span>
      <span class="workspace-label">
        <strong>{workspaceName || "打开工作区"}</strong>
        {#if workspace}<small title={workspace}>{workspace}</small>{/if}
      </span>
      {#if workspace}<span class="switch-icon" aria-hidden="true">↗</span>{/if}
    </button>

    <button type="button" class="new-session" onclick={newThread} disabled={!workspace || busy}>
      <span aria-hidden="true">＋</span> 新会话
    </button>

    <nav class="sessions" aria-labelledby="sessions-title">
      <h2 id="sessions-title">会话</h2>
      {#if threads.length}
        <ul>
          {#each threads as session (session.id)}
            <li>
              <button type="button" class="session" class:selected={thread?.id === session.id}
                aria-current={thread?.id === session.id ? "true" : undefined}
                disabled={busy || !connection} onclick={() => resumeThread(session.id)}>
                {threadTitle(session)}
              </button>
            </li>
          {/each}
        </ul>
        {#if threadsCursor}
          <button type="button" class="quiet" onclick={() => refreshThreads(threadsCursor)}>加载更多会话</button>
        {/if}
      {:else if workspace}
        <p class="muted sidebar-empty">{connecting ? "正在连接…" : "此工作区暂无会话"}</p>
      {/if}
    </nav>

    <footer class="sidebar-footer">
      <div class="connection-status" role="status">
        <span class="status-dot" class:ready={Boolean(connection)}></span>
        <span>{connecting ? "正在连接" : connection ? ("Codex " + cliVersion) : "Codex 未连接"}</span>
      </div>
      <button type="button" class="quiet settings-trigger" onclick={() => settingsDialog.showModal()}>设置</button>
    </footer>
  </aside>

  <main class="conversation">
    <header class="topbar">
      <div class="conversation-title">
        <h1 id="chat-title" tabindex="-1">{thread ? threadTitle(thread) : "新会话"}</h1>
        {#if activeProviderName}
          <p>{activeProviderName}{activeModel ? " · " + activeModel : ""}</p>
        {/if}
      </div>
      {#if diff}
        <button type="button" class="secondary" onclick={() => diffDialog.showModal()}>查看变更</button>
      {/if}
    </header>

    <section class="transcript" aria-label="会话内容" bind:this={transcript}
      onscroll={() => { followOutput = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 80; }}>
      <div class="content-width transcript-content">
        {#if !timeline.length && !approvals.length}
          <div class="empty">
            <span class="empty-icon" aria-hidden="true">›_</span>
            <h2>{switching ? "正在恢复会话…" : workspaceName ? "在 " + workspaceName + " 开始会话" : "选择一个工作区"}</h2>
            {#if !workspace}
              <p>打开项目文件夹，在本地使用 Codex。</p>
              <button type="button" class="primary" onclick={chooseWorkspace}>选择文件夹</button>
            {:else if connection && !switching}
              <p>在下方输入任务。可在设置中为这个工作区选择模型和权限。</p>
            {/if}
          </div>
        {:else}
          {#if historyCursor}
            <button type="button" class="quiet older" disabled={loadingHistory} onclick={() => readHistory(historyCursor)}>
              {loadingHistory ? "正在加载…" : "加载更早的消息"}
            </button>
          {/if}
          {#each timeline as entry (entry.id)}
            {#if entry.kind === "command" || entry.kind === "files"}
              <details class="tool-entry">
                <summary>{entry.kind === "command" ? "命令" : "文件变更"} <code>{entry.text}</code></summary>
                {#if entry.output}<pre>{entry.output}</pre>{/if}
              </details>
            {:else}
              <article class="message" class:user={entry.kind === "user"}>
                <span class="message-author">{entry.kind === "user" ? "你" : entry.kind === "plan" ? "计划" : "Codex"}</span>
                <div class="message-body">{entry.text || "…"}</div>
              </article>
            {/if}
          {/each}
          {#each approvals as approval (approval.id)}
            <section class="approval">
              <h2>{approval.label}</h2>
              {#if approval.detail}<pre>{approval.detail}</pre>{/if}
              {#if approval.reason}<p>{approval.reason}</p>{/if}
              <div class="action-row">
                <button type="button" class="secondary" disabled={answering.includes(approval.id)}
                  onclick={() => answerApproval(approval.id, "decline")}>拒绝</button>
                <button type="button" class="primary" disabled={answering.includes(approval.id)}
                  onclick={() => answerApproval(approval.id, "accept")}>批准一次</button>
              </div>
            </section>
          {/each}
        {/if}
      </div>
    </section>

    <footer class="composer-region">
      <div class="content-width">
        {#if failure}
          <div class="error-banner">
            <p role="alert">{failure}</p>
            {#if !connection}
              <button type="button" class="quiet" disabled={connecting} onclick={() => settingsDialog.showModal()}>检查连接</button>
            {:else}
              <button type="button" class="quiet" onclick={() => failure = ""}>关闭提示</button>
            {/if}
          </div>
        {/if}
        <form class="composer" onsubmit={(event) => { event.preventDefault(); void sendPrompt(); }}>
          <label class="visually-hidden" for="prompt">输入任务</label>
          <textarea id="prompt" rows="3" bind:this={composer} bind:value={prompt}
            placeholder={workspace ? "让 Codex 做什么？" : "打开工作区后开始会话"}
            disabled={!workspace || !connection || switching}
            onkeydown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
                event.preventDefault();
                void sendPrompt();
              }
            }}></textarea>
          <div class="composer-actions">
            <button type="button" class="quiet context-button" onclick={() => settingsDialog.showModal()}>
              {thread ? "新会话设置" : activeModel || (prefs.sandbox === "read-only" ? "只读" : "工作区可写")}
            </button>
            {#if currentTurn}
              <button type="button" class="secondary" disabled={interrupting} onclick={interrupt}>停止</button>
            {:else}
              <button type="submit" class="primary" disabled={busy || !workspace || !connection || !prompt.trim()}>发送</button>
            {/if}
          </div>
        </form>
      </div>
    </footer>
  </main>
</div>

<dialog bind:this={settingsDialog} aria-labelledby="settings-title">
  <header class="dialog-header">
    <h1 id="settings-title">设置</h1>
    <form method="dialog"><button class="quiet" type="submit">关闭</button></form>
  </header>

  <section class="settings-section">
    <h2>Codex 连接</h2>
    <label for="binary">Codex 可执行文件</label>
    <div class="input-row">
      <!-- svelte-ignore a11y_autofocus (initial focus for native modal) -->
      <input id="binary" bind:value={binary} placeholder="codex" autofocus />
      <button type="button" class="secondary" disabled={connecting || busy} onclick={connect}>重新连接</button>
    </div>
    {#if connection?.codexHome}<p class="muted path">配置目录 <code>{connection.codexHome}</code></p>{/if}
    {#if failure && !connection}<p class="form-error" role="alert">{failure}</p>{/if}
  </section>

  <section class="settings-section">
    <h2>新会话</h2>
    <label for="provider">模型供应商</label>
    <div class="input-row">
      <select id="provider" value={prefs.providerId} disabled={!connection}
        onchange={(event) => selectProvider(event.currentTarget.value)}>
        <option value="">Codex 默认{defaultProviderId ? " (" + defaultProviderId + ")" : ""}</option>
        {#if prefs.providerId && !selectedProvider}
          <option value={prefs.providerId}>{prefs.providerId}</option>
        {/if}
        {#each providers as provider (provider.id)}
          <option value={provider.id}>{provider.name}</option>
        {/each}
      </select>
      <button type="button" class="secondary" disabled={!connection || savingProvider} onclick={() => editProvider()}>添加</button>
      {#if selectedProvider?.canEdit && selectedProvider.settings.type === "customGateway"}
        <button type="button" class="secondary" disabled={savingProvider} onclick={() => editProvider(selectedProvider)}>编辑</button>
      {/if}
    </div>

    {#if providerForm}
      <form class="provider-form" onsubmit={(event) => { event.preventDefault(); void saveProvider(); }}>
        <h3>{providerForm.original ? "编辑供应商" : "添加供应商"}</h3>
        <div class="field">
          <label for="provider-name">名称</label>
          <input id="provider-name" bind:value={providerForm.name} required />
        </div>
        <div class="field">
          <label for="provider-url">Base URL</label>
          <input id="provider-url" type="url" bind:value={providerForm.baseUrl}
            required={!providerForm.original} placeholder="https://gateway.example/v1" />
        </div>
        {#if editableKey(providerForm)}
          <div class="field">
            <label for="provider-key">API Key 环境变量名</label>
            <input id="provider-key" bind:value={providerForm.envKey} placeholder="可留空" spellcheck="false" />
          </div>
        {/if}
        {#if settingsError}<p class="form-error" role="alert">{settingsError}</p>{/if}
        <div class="action-row">
          <button type="button" class="quiet" disabled={savingProvider} onclick={() => providerForm = null}>取消</button>
          <button type="submit" class="primary" disabled={savingProvider}>保存到 Codex 配置</button>
        </div>
      </form>
    {/if}

    <div class="settings-grid">
      <div class="field">
        <label for="model">模型 ID</label>
        <input id="model" list="available-models" bind:value={prefs.model} placeholder="按供应商默认"
          spellcheck="false" oninput={() => { prefs.effort = ""; }} />
        <datalist id="available-models">
          {#each models as model}
            <option value={model.model}>{model.displayName}</option>
          {/each}
        </datalist>
      </div>
      <div class="field">
        <label for="effort">推理强度</label>
        <select id="effort" bind:value={prefs.effort} disabled={!effortOptions.length}>
          <option value="">按模型默认</option>
          {#each effortOptions as effort}
            <option value={effort}>{effort}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="sandbox">沙箱</label>
        <select id="sandbox" bind:value={prefs.sandbox}>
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
    {#if catalogError}<p class="muted form-error">模型列表读取失败。可以手动输入模型 ID。{catalogError}</p>{/if}
  </section>
</dialog>

<dialog class="diff-dialog" bind:this={diffDialog} aria-labelledby="diff-title">
  <header class="dialog-header">
    <h1 id="diff-title">文件变更</h1>
    <form method="dialog"><button type="submit" class="quiet">关闭</button></form>
  </header>
  <pre class="diff">{#each diff.split("\n") as line}<span class:added={line.startsWith("+") && !line.startsWith("+++")}
    class:removed={line.startsWith("-") && !line.startsWith("---")}>{line + "\n"}</span>{/each}</pre>
</dialog>
