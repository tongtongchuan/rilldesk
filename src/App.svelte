<script lang="ts">
  import { invoke, isTauri } from "@tauri-apps/api/core";
  import { open } from "@tauri-apps/plugin-dialog";
  import { onMount } from "svelte";
  import ActivityDisclosure from "./ActivityDisclosure.svelte";
  import ActivityEntry from "./ActivityEntry.svelte";
  import ChatIcon, { type ChatIconName } from "./ChatIcon.svelte";
  import DiffView from "./DiffView.svelte";
  import MarkdownMessage from "./MarkdownMessage.svelte";
  import QuestionDialog from "./QuestionDialog.svelte";
  import TurnStatus from "./TurnStatus.svelte";
  import {
    CodexClient, CodexResponseError, errorMessage, object, string, withThreadSettings,
    type Initialization, type JsonObject, type Model, type Page, type Provider,
    type Providers, type RequestId, type ServerEvent, type Thread, type ThreadSession, type Turn,
  } from "./codex";
  import { providerPresets, type ProviderPreset } from "./provider-presets";

  import { approvalRequest, approvalResponse, type Approval } from "./approval-requests";
  import { automaticReview, entryFrom, fileChanges, planProgress, type Entry, type MessageEntry } from "./conversation-items";
  import { diffLines, fileChangeLabel, splitDiff } from "./diffs";
  import { toolQuestions, type Answer, type Question, type QuestionRequest } from "./questions";
  import {
    effectiveSettings, resolveSetting, sessionSettingRows,
    type Preferences, type SettingId, type WorkspaceConfig, type WorkspacePaths,
  } from "./workspace-config";

  type WorkspaceActivity = { draft: string; threadId: string | null };
  type SessionSelection = { kind: "latest" } | { kind: "new" } | { kind: "saved"; id: string };
  type TurnResult = Exclude<Turn["status"], "inProgress">;
  type SavedSettings = {
    binary: string;
    workspace: string;
    workspaces: Record<string, Preferences>;
    activity: Record<string, WorkspaceActivity>;
  };

  type ActiveQuestion =
    | { kind: "tool"; id: RequestId; turnId: string; questions: Question[] }
    | { kind: "message"; id: string; questions: Question[] };

  type ProviderForm = {
    original?: Provider;
    preset: ProviderPreset | null;
    name: string;
    baseUrl: string;
    envKey: string;
  };

  const defaults: Preferences = {
    providerId: "", model: "", effort: "", sandbox: "read-only", approval: "on-request", mode: "default",
  };
  const composerSettingIcons: Partial<Record<SettingId, ChatIconName>> = {
    effort: "reasoning", sandbox: "shield", permissionProfile: "shield", approval: "approval",
  };
  const settingsKey = "rilldesk.settings.v1";

  function loadSettings(): SavedSettings {
    try {
      const value = JSON.parse(localStorage.getItem(settingsKey) ?? "{}") as Partial<SavedSettings> | null;
      return {
        binary: value?.binary || "codex",
        workspace: value?.workspace || "",
        workspaces: value?.workspaces || {},
        activity: value?.activity || {},
      };
    } catch {
      return { binary: "codex", workspace: "", workspaces: {}, activity: {} };
    }
  }

  const saved = loadSettings();

  function savedSession(path: string): SessionSelection {
    if (!path) return { kind: "new" };
    const id = saved.activity[path]?.threadId;
    if (typeof id === "string") return id ? { kind: "saved", id } : { kind: "new" };
    // An older preferences record has never stored an explicit session choice.
    if (id === null || path === saved.workspace || Object.hasOwn(saved.workspaces, path)) return { kind: "latest" };
    return { kind: "new" };
  }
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
  let config = $state<WorkspaceConfig | null>(null);
  let configError = $state("");
  let configRequest = 0;
  let providerForm = $state<ProviderForm | null>(null);
  let savingProvider = $state(false);
  let threads = $state<Thread[]>([]);
  let threadsCursor = $state<string | null>(null);
  let activeSession = $state<ThreadSession | null>(null);
  const thread = $derived(activeSession?.thread ?? null);
  let pendingMode = $state<Preferences["mode"] | null>(null);
  const sessionMode = $derived(activeSession?.collaborationMode?.mode ?? "default");
  const turnMode = $derived(pendingMode ?? (activeSession ? sessionMode : prefs.mode));
  let attachedThreadId = $state("");
  let openingThreadId = "";
  let sessionSelection = $state<SessionSelection>(savedSession(saved.workspace));
  let historyCursor = $state<string | null>(null);
  let loadingHistory = $state(false);
  let historyRequest = 0;
  let switching = $state(false);
  let timeline = $state<Entry[]>([]);
  let approvals = $state<Array<Approval & { key: number }>>([]);
  let approvalKey = 0;
  let questionRequests = $state<QuestionRequest[]>([]);
  let activeQuestion = $state<ActiveQuestion | null>(null);
  let questionOpen = $state(false);
  let questionSending = $state(false);
  let questionError = $state("");
  let submittedQuestionId = $state("");
  let activeTurn = $state<{ id: string; startedAt: number } | null>(null);
  let lastTurnStatus = $state<TurnResult | null>(null);
  let turnEvents = 0;
  let submitting = $state(false);
  let interrupting = $state(false);
  let turnDiff = $state("");
  let diffIndex = $state(0);
  let prompt = $state(string(saved.activity[saved.workspace]?.draft));
  let followOutput = true;
  let scrollFrame = 0;

  const currentTurn = $derived(activeTurn?.id ?? "");
  const busy = $derived(submitting || switching || Boolean(activeTurn));
  const waitingForQuestion = $derived(Boolean(currentTurn)
    && questionRequests.some(({ blocking, turnId }) => blocking && turnId === currentTurn));
  const waitingForApproval = $derived(Boolean(currentTurn)
    && approvals.some(({ status, turnId }) => status === "pending" && turnId === currentTurn));
  const workLabel = $derived.by(() => {
    if (!connection) return "";
    if (switching) return "正在恢复会话";
    if (interrupting) return "正在停止";
    if (currentTurn) {
      if (waitingForQuestion) return "等待回答";
      if (waitingForApproval) return "等待审批";
      if (timeline.some((entry) => entry.turnId === currentTurn && entry.kind === "tool" && entry.status === "inProgress")) {
        return "正在调用工具";
      }
      if (timeline.some((entry) => entry.turnId === currentTurn && entry.kind === "reasoning" && entry.status === "inProgress")) {
        return "正在思考";
      }
      return "正在工作";
    }
    if (submitting) return "正在提交";
    if (lastTurnStatus === "completed") return "本轮已完成";
    if (lastTurnStatus === "interrupted") return "本轮已停止";
    return lastTurnStatus === "failed" ? "本轮失败" : "";
  });
  const threadReady = $derived(sessionSelection.kind === "new"
    || (sessionSelection.kind === "saved" && sessionSelection.id === attachedThreadId));
  const providerSelection = $derived(resolveSetting(config, "model_provider", prefs.providerId, defaultProviderId));
  const providerId = $derived(providerSelection.value);
  const selectedProvider = $derived(providers.find((provider) => provider.id === providerId));
  const catalogDefault = $derived(models.find((model) => model.isDefault));
  const modelSelection = $derived(resolveSetting(config, "model", prefs.model.trim(), catalogDefault?.model));
  const configuredModel = $derived(modelSelection.value);
  const selectedModel = $derived(models.find((model) => model.model === configuredModel));
  const effortOptions = $derived(
    selectedModel?.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort) ?? [],
  );
  const workspaceSettings = $derived(effectiveSettings(prefs, config, {
    provider: providerSelection, model: modelSelection, providerName: selectedProvider?.name,
    defaultEffort: selectedModel?.defaultReasoningEffort,
  }));
  const confirmedSettings = $derived.by(() => {
    if (!activeSession) return [];
    const { model, modelProvider } = activeSession;
    const defaultEffort = modelProvider === providerId
      ? models.find((entry) => entry.model === model)?.defaultReasoningEffort
      : undefined;
    return sessionSettingRows(activeSession, defaultEffort);
  });
  const diffFiles = $derived.by(() => {
    const live = splitDiff(turnDiff);
    const recorded = timeline.flatMap((item) =>
      item.kind === "tool" && item.status === "completed" ? item.changes ?? [] : []);
    const files = live.length ? live : recorded.filter(({ path, movePath, diff }) => path || movePath || diff);
    return files.map((file) => {
      const lines = diffLines(file.diff, file.kind);
      return {
        ...file,
        added: lines.filter(({ kind }) => kind === "added").length,
        removed: lines.filter(({ kind }) => kind === "removed").length,
      };
    });
  });
  const selectedDiff = $derived(diffFiles[diffIndex] ?? diffFiles[0]);

  function openDiff() {
    diffIndex = 0;
    diffDialog.showModal();
  }
  const latestQuestion = $derived.by(() => {
    for (let index = timeline.length - 1; index >= 0; index--) {
      const entry = timeline[index];
      if (entry.kind === "user") return null;
      if (entry.kind === "agent" && entry.questions?.length) return entry;
    }
    return null;
  });
  const workspaceName = $derived(workspace.split(/[\\/]/).filter(Boolean).at(-1) ?? workspace);
  const conversationTitle = $derived(thread ? threadTitle(thread) : "新会话");
  const activeProvider = $derived(activeSession?.modelProvider || providerId);
  const activeModel = $derived(activeSession?.model ?? configuredModel);
  const activeProviderName = $derived(providers.find(({ id }) => id === activeProvider)?.name ?? activeProvider);
  const modelContext = $derived([activeProviderName, activeModel].filter(Boolean).join(" · "));
  const composerSettings = $derived((thread ? confirmedSettings : workspaceSettings).flatMap((setting) => {
    const icon = composerSettingIcons[setting.id];
    const showDefaultEffort = setting.id === "effort" && Boolean(workspace);
    return icon && (thread || setting.source || showDefaultEffort) ? [{ ...setting, icon }] : [];
  }));
  const reviewStatuses = { accepted: "已批准", declined: "已拒绝", cancelled: "已取消", closed: "请求已结束" };
  const cliVersion = $derived(connection?.userAgent.match(/\/(\d+\.\d+\.\d+[\w.-]*)/)?.[1] ?? "");

  function persistWorkspace() {
    saved.workspaces[workspace] = { ...prefs };
    const threadId = sessionSelection.kind === "saved" ? sessionSelection.id
      : sessionSelection.kind === "latest" ? null : "";
    saved.activity[workspace] = { draft: prompt, threadId };
    localStorage.setItem(settingsKey, JSON.stringify({
      binary, workspace, workspaces: saved.workspaces, activity: saved.activity,
    }));
  }

  $effect(persistWorkspace);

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
    attachedThreadId = "";
    invalidateHistory();
    endPendingReviews();
    const previous = client;
    client = undefined;
    await previous?.close().catch(() => {});
    providers = [];
    defaultProviderId = "";
    models = [];
    config = null;
    configError = "";

    const next = new CodexClient(
      (event) => { if (client === next) receive(event); },
      (reason) => {
        if (client !== next) return;
        connection = null;
        attachedThreadId = "";
        settleTurn(currentTurn, currentTurn ? "interrupted" : lastTurnStatus);
        endPendingReviews();
        failure = reason;
      },
    );
    client = next;
    try {
      connection = await next.connect(binary.trim() || "codex");
      await Promise.all([
        refreshProviders().catch((error) => { failure = errorMessage(error); }),
        refreshWorkspaceConfig(),
        refreshWorkspaceThreads(),
      ]);
      await refreshModels();
    } catch (error) {
      failure = errorMessage(error);
    } finally {
      connecting = false;
    }
  }

  async function refreshProviders() {
    const currentClient = client;
    if (!currentClient) return;
    const response = await currentClient.request<Providers>("modelProvider/list");
    if (client !== currentClient) return;
    providers = response.data;
    defaultProviderId = response.defaultProviderId;
  }

  async function refreshWorkspaceConfig() {
    const currentClient = client;
    const cwd = workspace;
    const request = ++configRequest;
    configError = "";
    if (!connection || !currentClient || !cwd) return;
    try {
      const [response, constraints, paths] = await Promise.all([
        currentClient.request<WorkspaceConfig>("config/read", { cwd, includeLayers: false }),
        currentClient.request<{ requirements: {
          allowedApprovalPolicies?: unknown[] | null;
          allowedSandboxModes?: unknown[] | null;
          allowedWindowsSandboxImplementations?: unknown[] | null;
        } | null }>("configRequirements/read").catch(() => undefined),
        invoke<WorkspacePaths>("workspace_paths", { cwd }).catch(() => undefined),
      ]);
      if (configRequest === request && workspace === cwd && client === currentClient) {
        const {
          model_provider, model, model_reasoning_effort, sandbox_mode, default_permissions, approval_policy, projects, windows, features,
        } = response.config;
        config = {
          paths,
          config: { model_provider, model, model_reasoning_effort, sandbox_mode, default_permissions, approval_policy, projects, windows, features },
          origins: response.origins,
          approvalRequirements: constraints ? constraints.requirements?.allowedApprovalPolicies ?? null : undefined,
          sandboxRequirements: constraints ? constraints.requirements?.allowedSandboxModes ?? null : undefined,
          windowsSandboxRequirements: constraints ? constraints.requirements?.allowedWindowsSandboxImplementations ?? null : undefined,
        };
      }
    } catch (error) {
      if (configRequest === request && workspace === cwd && client === currentClient) configError = errorMessage(error);
    }
  }

  async function openSettings() {
    settingsDialog.showModal();
    const priorProvider = providerId;
    await refreshWorkspaceConfig();
    if (priorProvider !== providerId) await refreshModels();
  }

  function inheritConfig() {
    prefs = { ...prefs, providerId: "", model: "", effort: "", sandbox: "", approval: "" };
    void refreshModels();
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

  function selectMode(mode: string) {
    if (mode !== "default" && mode !== "plan") return;
    prefs.mode = mode;
    pendingMode = activeSession && mode === sessionMode ? null : mode;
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
      return result.data;
    } catch (error) {
      if (workspace === cwd && client === connectionAtRequest) failure = errorMessage(error);
    }
  }

  async function chooseWorkspace() {
    if (busy || connecting) return;
    try {
      const path = await open({ directory: true, multiple: false, title: "打开工作区" });
      if (typeof path !== "string" || path === workspace || busy || connecting) return;
      persistWorkspace();
      clearThread();
      workspace = path;
      prefs = { ...defaults, ...saved.workspaces[""], ...saved.workspaces[path] };
      prompt = string(saved.activity[path]?.draft);
      sessionSelection = savedSession(path);
      threads = [];
      threadsCursor = null;
      config = null;
      models = [];
      failure = "";
      await Promise.all([
        refreshWorkspaceThreads(),
        refreshWorkspaceConfig().then(refreshModels),
      ]);
    } catch (error) {
      failure = errorMessage(error);
    }
  }

  function clearThread() {
    if (attachedThreadId && connection) {
      void client?.request("thread/unsubscribe", { threadId: attachedThreadId }).catch(() => {});
    }
    attachedThreadId = "";
    activeSession = null;
    pendingMode = null;
    timeline = [];
    submittedQuestionId = "";
    approvals = [];
    endPendingReviews();
    activeTurn = null;
    lastTurnStatus = null;
    interrupting = false;
    turnDiff = "";
    historyCursor = null;
    invalidateHistory();
    followOutput = true;
  }

  function newThread() {
    if (busy || connecting) return;
    clearThread();
    sessionSelection = { kind: "new" };
    failure = "";
    composer?.focus();
  }

  function threadTitle(value: Thread) {
    return value.name || value.preview || "新会话";
  }

  function rememberThread(session: ThreadSession) {
    activeSession = session;
    attachedThreadId = session.thread.id;
    sessionSelection = { kind: "saved", id: session.thread.id };
  }

  async function refreshWorkspaceThreads() {
    const cwd = workspace;
    const currentClient = client;
    const listing = refreshThreads();
    if (sessionSelection.kind === "latest") {
      const sessions = await listing;
      if (cwd !== workspace || currentClient !== client || !connection) return;
      if (sessionSelection.kind === "latest" && sessions) {
        const latest = sessions[0];
        sessionSelection = latest ? { kind: "saved", id: latest.id } : { kind: "new" };
      }
    }
    await Promise.all([listing, sessionSelection.kind === "saved" ? resumeThread(sessionSelection.id) : undefined]);
  }

  async function resumeThread(id: string) {
    const currentClient = client;
    if (!currentClient || !connection || busy || id === attachedThreadId) return;
    if (thread?.id !== id) clearThread();
    switching = true;
    openingThreadId = id;
    failure = "";
    try {
      const session = await currentClient.request<ThreadSession>("thread/resume", { threadId: id, excludeTurns: true });
      if (client !== currentClient || !connection) return;
      rememberThread(session);
      await readHistory(null);
    } catch (error) {
      failure = "恢复会话失败。可以重新连接、选择其他会话或新建会话。" + errorMessage(error);
    } finally {
      openingThreadId = "";
      switching = false;
    }
  }

  function invalidateHistory() {
    historyRequest++;
    loadingHistory = false;
  }

  async function readHistory(cursor: string | null) {
    const currentClient = client;
    const threadId = attachedThreadId;
    if (!currentClient || !threadId || loadingHistory) return;
    const eventsBeforeRequest = turnEvents;
    const request = ++historyRequest;
    loadingHistory = true;
    try {
      const history = await currentClient.request<Page<Turn>>("thread/turns/list", {
        threadId, cursor, limit: 20, sortDirection: "desc", itemsView: "full",
      });
      if (historyRequest !== request || client !== currentClient || attachedThreadId !== threadId) return;
      const cached = new Map(timeline.map((entry) => [entry.id, entry]));
      const restoredTurn = thread?.status?.type === "active"
        ? history.data.find(({ status }) => status === "inProgress")
        : undefined;
      const entries = history.data.slice().reverse().flatMap((turn) => {
        const active = turn.id === currentTurn || turn.id === restoredTurn?.id;
        const phase = turn.status === "inProgress" && !active ? "interrupted" : turn.status;
        return turn.items.map((item) => entryFrom(item, turn.id, phase))
          .filter((entry): entry is Entry => entry !== null)
          .map((entry) => phase === "inProgress" ? cached.get(entry.id) ?? entry : entry);
      });
      const ids = new Set(entries.map(({ id }) => id));
      if (cursor !== null) {
        timeline = [...entries.filter(({ id }) => !cached.has(id)), ...timeline];
        historyCursor = history.nextCursor;
      } else {
        const overlap = timeline.findIndex(({ id }) => ids.has(id));
        const first = Math.max(0, overlap);
        timeline = [...timeline.slice(0, first), ...entries, ...timeline.slice(first).filter(({ id }) => !ids.has(id))];
        if (first === 0) historyCursor = history.nextCursor;
        if (eventsBeforeRequest === turnEvents && !currentTurn) {
          if (restoredTurn) {
            startTurnActivity(restoredTurn.id, restoredTurn.startedAt);
          } else {
            const latestStatus = history.data[0]?.status;
            lastTurnStatus = latestStatus === "inProgress" ? "interrupted" : latestStatus ?? null;
          }
        }
        scrollToEnd();
      }
    } catch (error) {
      if (client === currentClient && attachedThreadId === threadId) failure = errorMessage(error);
    } finally {
      if (historyRequest === request) loadingHistory = false;
    }
  }

  async function sendPrompt(answer?: string) {
    const draft = prompt;
    const text = answer ?? draft.trim();
    const currentClient = client;
    if (!text || !workspace || !currentClient || !connection || busy || !threadReady) return false;
    submitting = true;
    failure = "";
    followOutput = true;
    try {
      if (!attachedThreadId) {
        const params: JsonObject = { cwd: workspace };
        if (prefs.sandbox) params.sandbox = prefs.sandbox;
        if (prefs.providerId) params.modelProvider = prefs.providerId;
        if (prefs.model.trim()) params.model = prefs.model.trim();
        if (prefs.approval) Object.assign(params, { approvalPolicy: prefs.approval, approvalsReviewer: "user" });
        if (prefs.effort) params.config = { model_reasoning_effort: prefs.effort };
        const session = await currentClient.request<ThreadSession>("thread/start", params);
        if (client !== currentClient || !connection) return false;
        rememberThread(session);
        // A new thread has no mode until its first turn. Resumed threads follow Codex.
        if (!session.collaborationMode && prefs.mode !== sessionMode) pendingMode = prefs.mode;
      }
      const params: JsonObject = { threadId: attachedThreadId, input: [{ type: "text", text, text_elements: [] }] };
      const mode = turnMode;
      const session = activeSession;
      if (session?.model && mode !== sessionMode) {
        params.collaborationMode = {
          mode, settings: {
            model: session.model, reasoning_effort: session.reasoningEffort ?? null, developer_instructions: null,
          },
        };
      }
      turnDiff = "";
      const eventsBeforeSend = turnEvents;
      const { turn } = await currentClient.request<{ turn: Turn }>("turn/start", params);
      if (client === currentClient && connection && eventsBeforeSend === turnEvents && turn?.status === "inProgress") {
        startTurnActivity(turn.id, turn.startedAt);
      }
      if (session && activeSession === session && params.collaborationMode) session.collaborationMode = { mode };
      pendingMode = null;
      if (answer === undefined && prompt === draft) prompt = "";
      return true;
    } catch (error) {
      failure = errorMessage(error);
      return false;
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

  function startTurnActivity(id: string, startedAt: unknown) {
    if (id) {
      const time = typeof startedAt === "number" && startedAt > 0 ? startedAt * 1000 : Date.now();
      activeTurn = { id, startedAt: time };
      lastTurnStatus = null;
    }
  }

  function finishActivities(turnId: string, status: "interrupted" | "ended") {
    for (const entry of timeline) {
      if (entry.turnId === turnId && "status" in entry && entry.status === "inProgress") {
        entry.status = status;
      }
    }
  }

  function settleTurn(id: string, status: TurnResult | null) {
    if (id) {
      finishActivities(id, status === "interrupted" ? "interrupted" : "ended");
      endPendingReviews(id);
    }
    if (!currentTurn || currentTurn === id) {
      activeTurn = null;
      interrupting = false;
      lastTurnStatus = status;
    }
  }

  function storeEntry(entry: Entry) {
    const previous = timeline.findIndex(({ id }) => id === entry.id);
    if (previous === -1) {
      timeline.push(entry);
    } else {
      const earlier = timeline[previous];
      if (entry.kind === "tool" && earlier.kind === "tool") {
        entry.output ||= earlier.output;
        entry.progress ||= earlier.progress;
      }
      if (entry.kind === "reasoning" && earlier.kind === "reasoning"
        && entry.status === "inProgress" && !entry.summary.length) entry.summary = earlier.summary;
      timeline[previous] = entry;
    }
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

  function endPendingReviews(turnId?: unknown) {
    for (const approval of approvals) {
      if (approval.status !== "pending") continue;
      if (turnId === undefined || (approval.turnId === turnId && !approval.sending)) approval.status = "closed";
    }
    questionRequests = questionRequests.filter((request) => turnId !== undefined && request.turnId !== turnId);
    if (turnId === undefined || (activeQuestion?.kind === "tool" && activeQuestion.turnId === turnId)) {
      closeQuestion();
    }
  }

  function receiveRequest(method: string, id: RequestId, params: JsonObject) {
    if (method === "item/tool/requestUserInput") {
      const questions = toolQuestions(params.questions);
      if (!questions.length) return false;
      const request = { id, turnId: string(params.turnId), blocking: params.isBlocking !== false, questions };
      questionRequests.push(request);
      if (request.blocking && !questionOpen && !settingsDialog?.open && !diffDialog?.open) {
        openToolQuestion(request);
      }
      return true;
    }

    const approval = approvalRequest(method, id, params);
    if (!approval) return false;
    approvals.push({ ...approval, key: ++approvalKey });
    scrollToEnd();
    return true;
  }

  function receive({ method, params, id }: ServerEvent) {
    const threadId = string(params.threadId);
    const forCurrentThread = Boolean(threadId && (threadId === attachedThreadId || threadId === openingThreadId));
    if (id !== undefined) {
      if (!forCurrentThread || !receiveRequest(method, id, params)) void client?.rejectRequest(id).catch(() => {});
      return;
    }
    if (!forCurrentThread) return;
    switch (method) {
      case "thread/settings/updated":
        if (activeSession) activeSession = withThreadSettings(activeSession, object(params.threadSettings));
        break;
      case "turn/started": {
        const turn = object(params.turn);
        turnEvents++;
        startTurnActivity(string(turn.id), turn.startedAt);
        break;
      }
      case "turn/completed": {
        turnEvents++;
        const turn = object(params.turn);
        const completedId = string(turn.id);
        const status = turn.status === "failed" || turn.status === "interrupted" ? turn.status : "completed";
        if ((!currentTurn || completedId === currentTurn) && status === "failed") {
          failure = string(object(turn.error).message) || "Codex 执行失败。";
        }
        settleTurn(completedId, status);
        void refreshThreads();
        break;
      }
      case "turn/plan/updated": {
        const plan = planProgress(string(params.turnId) || currentTurn, params);
        if (plan) storeEntry(plan);
        break;
      }
      case "turn/diff/updated":
        turnDiff = string(params.diff);
        break;
      case "serverRequest/resolved": {
        const approval = approvals.find(({ id, status }) => id === params.requestId && status === "pending");
        if (approval && !approval.sending) approval.status = "closed";
        questionRequests = questionRequests.filter(({ id }) => id !== params.requestId);
        if (activeQuestion?.kind === "tool" && activeQuestion.id === params.requestId) closeQuestion();
        break;
      }
      default:
        receiveActivity(method, params);
    }
  }

  function receiveActivity(method: string, params: JsonObject) {
    const turnId = string(params.turnId) || currentTurn;
    switch (method) {
      case "item/autoApprovalReview/started":
      case "item/autoApprovalReview/completed": {
        const review = automaticReview(params, method === "item/autoApprovalReview/completed");
        if (review) storeEntry(review);
        break;
      }
      case "item/started":
      case "item/completed": {
        const item = entryFrom(
          object(params.item), turnId, method === "item/started" ? "inProgress" : "completed",
        );
        if (item) storeEntry(item);
        break;
      }
      case "item/agentMessage/delta":
      case "item/plan/delta": {
        const itemId = string(params.itemId);
        const delta = string(params.delta);
        if (!itemId || !delta) break;
        const kind = method === "item/agentMessage/delta" ? "agent" : "plan";
        const item = timeline.find((entry) => entry.id === itemId);
        if (item?.kind === kind) {
          item.text += delta;
          scrollToEnd();
        } else if (!item) {
          storeEntry({ id: itemId, turnId: turnId, kind, text: delta });
        }
        break;
      }
      case "item/reasoning/summaryPartAdded":
      case "item/reasoning/summaryTextDelta": {
        const itemId = string(params.itemId);
        const index = params.summaryIndex;
        if (!itemId || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) break;
        const item = timeline.find((entry) => entry.id === itemId);
        const delta = string(params.delta);
        if (item?.kind === "reasoning" && item.status === "inProgress") {
          item.summary[index] = (item.summary[index] ?? "") + delta;
          if (delta) scrollToEnd();
        } else if (!item) {
          const summary: string[] = [];
          summary[index] = delta;
          storeEntry({ id: itemId, turnId: turnId, kind: "reasoning", status: "inProgress", summary });
        }
        break;
      }
      case "item/commandExecution/outputDelta":
      case "item/fileChange/outputDelta":
      case "item/fileChange/patchUpdated":
      case "item/mcpToolCall/progress": {
        const item = timeline.find((entry) => entry.id === params.itemId);
        if (item?.kind !== "tool") break;
        if (method === "item/mcpToolCall/progress") item.progress = string(params.message);
        else if (method === "item/fileChange/patchUpdated") item.changes = fileChanges(params.changes);
        else item.output = (item.output ?? "") + string(params.delta);
        scrollToEnd();
        break;
      }
    }
  }

  async function answerApproval(approval: Approval, decision: "accept" | Approval["declineDecision"]) {
    const currentClient = client;
    if (!currentClient || approval.status !== "pending" || approval.sending) return;
    approval.sending = true;
    try {
      const response = approvalResponse(approval, decision);
      await currentClient.respond(approval.id, response.result);
      if (approval.status === "pending") approval.status = response.status;
    } catch (error) {
      failure = errorMessage(error);
      if (approval.turnId !== currentTurn) approval.status = "closed";
    } finally {
      approval.sending = false;
    }
  }

  function openQuestion(question: ActiveQuestion) {
    if (questionSending) return;
    if (activeQuestion?.kind !== question.kind || activeQuestion.id !== question.id) {
      activeQuestion = question;
      questionError = "";
    }
    questionOpen = true;
  }

  function openToolQuestion({ id, turnId, questions }: QuestionRequest) {
    openQuestion({ kind: "tool", id, turnId, questions });
  }

  function openMessageQuestion(entry: MessageEntry) {
    if (submittedQuestionId !== entry.id && entry.questions?.length) {
      openQuestion({ kind: "message", id: entry.id, questions: entry.questions });
    }
  }

  function closeQuestion() {
    questionOpen = false;
    activeQuestion = null;
    questionSending = false;
    questionError = "";
  }

  async function submitMessageAnswer(currentClient: CodexClient, threadId: string, text: string) {
    const expectedTurnId = currentTurn;
    if (expectedTurnId) {
      try {
        await currentClient.request("turn/steer", {
          threadId, expectedTurnId, input: [{ type: "text", text, text_elements: [] }],
        });
        return;
      } catch (error) {
        // The turn can finish before its completion notification reaches the client.
        if (!(error instanceof CodexResponseError) || error.code !== -32600
          || error.message !== "no active turn to steer"
          || client !== currentClient || attachedThreadId !== threadId) throw error;
        if (currentTurn) {
          const { thread: storedThread } = await currentClient.request<{ thread: Thread }>("thread/read", {
            threadId, includeTurns: false,
          });
          if (client !== currentClient || attachedThreadId !== threadId || storedThread.status?.type !== "idle"
            || (currentTurn && currentTurn !== expectedTurnId)) throw error;
          if (currentTurn === expectedTurnId) settleTurn(expectedTurnId, null);
        }
      }
    }
    if (!await sendPrompt(text)) throw new Error(failure || "暂时无法提交回答，请重试。");
  }

  async function answerQuestion(answers: Answer[]) {
    const selection = activeQuestion;
    const currentClient = client;
    if (!selection || !connection || !currentClient || questionSending) return;
    questionSending = true;
    questionError = "";
    try {
      if (selection.kind === "tool") {
        const response = Object.fromEntries(selection.questions.map(({ id, options }, index) => {
          const { option, text } = answers[index];
          const values = option ? [option] : options.length ? ["None of the above"] : [];
          if (text) values.push("user_note: " + text);
          return [id, { answers: values }];
        }));
        await currentClient.respond(selection.id, { answers: response });
        if (client === currentClient) {
          const id = selection.id;
          questionRequests = questionRequests.filter((request) => request.id !== id);
        }
      } else {
        const message = selection.questions.map(({ title }, index) =>
          title + "\n" + (answers[index].option ?? answers[index].text),
        ).join("\n\n");
        const threadId = attachedThreadId;
        if (!threadId) return;
        await submitMessageAnswer(currentClient, threadId, message);
        if (client === currentClient && attachedThreadId === threadId) submittedQuestionId = selection.id;
      }
      if (activeQuestion === selection) closeQuestion();
    } catch (error) {
      if (activeQuestion === selection) questionError = errorMessage(error);
    } finally {
      if (activeQuestion === selection) questionSending = false;
    }
  }

  function editProvider(provider?: Provider) {
    settingsError = "";
    providerForm = {
      original: provider,
      preset: null,
      name: provider?.name ?? "",
      baseUrl: provider?.baseUrl ?? "",
      envKey: provider?.settings.type === "customGateway" ? provider.settings.auth.envKey ?? "" : "",
    };
  }

  function chooseProviderPreset(preset: ProviderPreset | null) {
    if (!providerForm || providerForm.original) return;
    providerForm.preset = preset;
    settingsError = "";

    if (preset) {
      providerForm.name = preset.name;
      providerForm.baseUrl = preset.baseUrl;
      providerForm.envKey = preset.envKey;
    }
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
        await refreshWorkspaceConfig();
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
  <aside class="sidebar" aria-label="工作区和会话">
    <header class="brand">
      <span class="brand-icon" aria-hidden="true">›_</span>
      <strong>RillDesk</strong>
    </header>

    <div class="sidebar-actions">
      <button type="button" class="workspace-select" onclick={chooseWorkspace} title={workspace || undefined} disabled={busy || connecting}>
        <ChatIcon name="folder" />
        <span class="workspace-label">
          <strong>{workspaceName || "打开工作区"}</strong>
          {#if workspace}<small>{workspace}</small>{/if}
        </span>
        {#if workspace}<ChatIcon name="chevron" class="workspace-chevron" />{/if}
      </button>

      <button type="button" class="new-session" onclick={newThread} disabled={!workspace || busy || connecting}>
        <ChatIcon name="plus" /> 新会话
      </button>
    </div>

    <nav class="sessions" aria-labelledby="sessions-title">
      <h2 id="sessions-title">会话</h2>
      {#if threads.length}
        <ul>
          {#each threads as session (session.id)}
            {@const title = threadTitle(session)}
            <li>
              <button type="button" class="session" class:selected={thread?.id === session.id}
                aria-current={thread?.id === session.id ? "true" : undefined}
                disabled={busy || connecting || !connection} onclick={() => resumeThread(session.id)} title={title}>
                <ChatIcon name="conversation" />
                <span>{title}</span>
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
      <button type="button" class="quiet settings-trigger" aria-haspopup="dialog" onclick={openSettings}>
        <ChatIcon name="settings" /> 设置
      </button>
    </footer>
  </aside>

  <main class="conversation">
    <header class="topbar">
      <div class="conversation-title">
        <h1 id="chat-title" tabindex="-1" title={conversationTitle}>{conversationTitle}</h1>
        {#if workspaceName}<p class="conversation-workspace" title={workspace}>{workspaceName}</p>{/if}
      </div>
      <div class="conversation-actions">
        {#if workspace}
          {@const settingsLabel = "工作区设置"}
          <button type="button" class="quiet" aria-haspopup="dialog" aria-label={settingsLabel} title={settingsLabel} onclick={openSettings}>
            <ChatIcon name="settings" /> <span>{settingsLabel}</span>
          </button>
        {/if}
        {#if diffFiles.length}
          <button type="button" class="secondary" aria-haspopup="dialog" onclick={openDiff}>
            <ChatIcon name="diff" /> <span>查看变更</span>
          </button>
        {/if}
      </div>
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
            {/if}
          </div>
        {:else}
          {#if historyCursor}
            <button type="button" class="quiet older" disabled={loadingHistory} onclick={() => readHistory(historyCursor)}>
              {loadingHistory ? "正在加载…" : "加载更早的消息"}
            </button>
          {/if}
          {#each timeline as entry (entry.id)}
            {#if "status" in entry}
              <ActivityEntry {entry} />
            {:else}
              <article class="message" class:user={entry.kind === "user"} class:plan-message={entry.kind === "plan"}
                aria-label={entry.kind === "user" ? "用户消息" : undefined}>
                {#if entry.kind === "user"}
                  <div class="message-body">{entry.text || "…"}</div>
                {:else}
                  {#if entry.kind === "plan"}<p class="entry-label">计划</p>{/if}
                  <MarkdownMessage text={entry.text} />
                {/if}
                {#if latestQuestion?.id === entry.id}
                  {#if submittedQuestionId === entry.id}
                    <p class="muted" role="status">回答已提交</p>
                  {:else}
                    <button type="button" class="secondary message-question" aria-haspopup="dialog"
                      disabled={!connection || !threadReady || questionSending} onclick={() => openMessageQuestion(entry)}>回答问题</button>
                  {/if}
                {/if}
              </article>
            {/if}
          {/each}
          {#each approvals as approval (approval.key)}
            {#if approval.status === "pending"}
              <section class="approval">
                <h2><ChatIcon name="shield" /> {approval.label}</h2>
                {#if approval.detail}<pre>{approval.detail}</pre>{/if}
                {#if approval.cwd}<p class="tool-cwd">工作目录 <code>{approval.cwd}</code></p>{/if}
                {#if approval.reason}<p>{approval.reason}</p>{/if}
                <div class="action-row">
                  <button type="button" class="secondary" disabled={approval.sending}
                    onclick={() => answerApproval(approval, approval.declineDecision)}>
                    {approval.declineDecision === "cancel" ? "取消" : "拒绝"}
                  </button>
                  {#if approval.canAccept}
                    <button type="button" class="primary" disabled={approval.sending}
                      onclick={() => answerApproval(approval, "accept")}>{approval.kind === "permissions" ? "批准本轮" : "批准一次"}</button>
                  {/if}
                </div>
              </section>
            {:else}
              <ActivityDisclosure icon="shield" label={approval.label} status={reviewStatuses[approval.status]}
                preview={approval.kind === "decision" ? approval.detail : undefined}>
                {#if approval.kind === "permissions"}<pre>{approval.detail}</pre>{/if}
                {#if approval.cwd}<p class="tool-cwd">工作目录 <code>{approval.cwd}</code></p>{/if}
                {#if approval.reason}<p class="tool-cwd">{approval.reason}</p>{/if}
              </ActivityDisclosure>
            {/if}
          {/each}
        {/if}
      </div>
    </section>

    <footer class="composer-region">
      <div class="content-width">
        {#if failure}
          <div class="error-banner">
            <!-- svelte-ignore a11y_no_noninteractive_tabindex (allow keyboard scrolling of long errors in WebKit) -->
            <p role="alert" tabindex="0">{failure}</p>
            {#if !connection}
              <button type="button" class="quiet" disabled={connecting} onclick={openSettings}>检查连接</button>
            {:else}
              <button type="button" class="quiet" onclick={() => failure = ""}>关闭提示</button>
            {/if}
          </div>
        {/if}
        {#if questionRequests.length}
          <div class="pending-questions" role="group" aria-label="待回答的问题">
            {#each questionRequests as request (request.id)}
              <button type="button" class="secondary" aria-haspopup="dialog" disabled={questionSending}
                onclick={() => openToolQuestion(request)}>
                {questionRequests.length === 1 ? "回答 Codex 的问题" : request.questions[0].header || request.questions[0].title}
              </button>
            {/each}
          </div>
        {/if}
        <TurnStatus label={workLabel} startedAt={activeTurn?.startedAt ?? null}
          active={Boolean(workLabel && (submitting || switching || (currentTurn && !waitingForQuestion && !waitingForApproval)))} />
        <form class="composer" onsubmit={(event) => { event.preventDefault(); void sendPrompt(); }}>
          <label class="visually-hidden" for="prompt">输入任务</label>
          <textarea id="prompt" rows="2" bind:this={composer} bind:value={prompt}
            placeholder={workspace ? "让 Codex 做什么？" : "打开工作区后开始会话"}
            disabled={!workspace}
            onkeydown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
                event.preventDefault();
                void sendPrompt();
              }
            }}></textarea>
          <div class="composer-actions">
            <div class="composer-context">
              {#if modelContext}
                <span class="composer-detail composer-model" title={modelContext}>
                  <ChatIcon name="model" />
                  <span class="detail-text">
                    {#if activeProviderName && activeModel}<span class="composer-provider">{activeProviderName} · </span>{/if}
                    {activeModel || activeProviderName}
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
                <select id="turn-mode" value={turnMode} onchange={(event) => selectMode(event.currentTarget.value)}
                  disabled={!workspace || busy}>
                  <option value="default">默认模式</option>
                  <option value="plan">计划模式</option>
                </select>
                <ChatIcon name="chevron" class="mode-chevron" />
              </div>
            </div>
            {#if currentTurn}
              <button type="button" class="composer-submit" disabled={interrupting} onclick={interrupt}>
                <ChatIcon name="stop" /> 停止
              </button>
            {:else}
              {#if workspace}<kbd class="composer-shortcut" aria-hidden="true">Ctrl / ⌘ + ↵</kbd>{/if}
              <button type="submit" class="composer-submit" aria-keyshortcuts="Control+Enter Meta+Enter"
                disabled={busy || !workspace || !connection || !threadReady || !prompt.trim()}>
                <ChatIcon name="send" /> 发送
              </button>
            {/if}
          </div>
        </form>
      </div>
    </footer>
  </main>
</div>

<dialog bind:this={settingsDialog} aria-labelledby="settings-title">
  <header class="dialog-header">
    <!-- svelte-ignore a11y_autofocus (announce the modal title and start at the workspace settings) -->
    <h1 id="settings-title" tabindex="-1" autofocus>设置</h1>
    <form method="dialog"><button class="quiet" type="submit">关闭</button></form>
  </header>

  {#if workspace}
    <section class="settings-section workspace-settings" aria-labelledby="workspace-settings-title">
      <h2 id="workspace-settings-title">工作区生效设置</h2>
      <p class="muted path"><code>{workspace}</code></p>
      <h3>新会话</h3>
      <dl class="effective-settings">
        {#each workspaceSettings as setting (setting.id)}
          <div>
            <dt>{setting.label}</dt>
            <dd>
              {setting.value}
              {#if setting.source}<small>{setting.source}</small>{/if}
            </dd>
          </div>
        {/each}
      </dl>
      {#if configError}<p class="form-error" role="status">读取 Codex 配置失败。{configError}</p>{/if}
      {#if thread && attachedThreadId}
        <h3>当前会话</h3>
        <dl class="effective-settings">
          <div><dt>供应商</dt><dd>{activeProviderName}</dd></div>
          <div><dt>模型</dt><dd>{activeModel || "Codex 默认"}</dd></div>
          {#each confirmedSettings as setting (setting.id)}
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
      <input id="binary" bind:value={binary} placeholder="codex" />
      <button type="button" class="secondary" disabled={connecting || busy} onclick={connect}>重新连接</button>
    </div>
    {#if connection?.codexHome}<p class="muted path">配置目录 <code>{connection.codexHome}</code></p>{/if}
    {#if failure && !connection}<p class="form-error" role="alert">{failure}</p>{/if}
  </section>

  <section class="settings-section">
    <div class="settings-heading">
      <h2>新会话设置</h2>
      <button type="button" class="quiet" onclick={inheritConfig}>全部跟随 Codex 配置</button>
    </div>
    <label for="provider">模型供应商</label>
    <div class="input-row">
      <select id="provider" value={prefs.providerId} disabled={!connection}
        onchange={(event) => selectProvider(event.currentTarget.value)}>
        <option value="">跟随 Codex 配置</option>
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
      <form class="provider-form" aria-labelledby="provider-form-title"
        onsubmit={(event) => { event.preventDefault(); void saveProvider(); }}>
        <h3 id="provider-form-title">{providerForm.original ? "编辑供应商" : "添加供应商"}</h3>
        {#if !providerForm.original}
          <fieldset class="provider-presets" disabled={savingProvider} aria-describedby="provider-preset-hint">
            <legend>供应商预设</legend>
            <div class="provider-choices">
              {#each providerPresets as preset (preset.id)}
                <div class="provider-choice">
                  <input id={"provider-preset-" + preset.id} name="provider-preset" type="radio" value={preset.id}
                    checked={providerForm.preset?.id === preset.id} onchange={() => chooseProviderPreset(preset)} />
                  <label for={"provider-preset-" + preset.id}>{preset.name}</label>
                </div>
              {/each}
              <div class="provider-choice">
                <input id="provider-preset-custom" name="provider-preset" type="radio" value="custom"
                  checked={providerForm.preset === null} onchange={() => chooseProviderPreset(null)} />
                <label for="provider-preset-custom">Custom</label>
              </div>
            </div>
            <p id="provider-preset-hint" class="provider-preset-hint muted" role="status">
              {providerForm.preset?.hint ?? "填写支持 OpenAI Responses API 的服务地址。"}
            </p>
          </fieldset>
        {/if}
        <div class="field">
          <label for="provider-name">名称</label>
          <input id="provider-name" name="provider-name" bind:value={providerForm.name} required />
        </div>
        <div class="field">
          <label for="provider-url">Base URL</label>
          <input id="provider-url" name="provider-url" type="url" bind:value={providerForm.baseUrl}
            required={!providerForm.original} placeholder="https://gateway.example/v1"
            autocapitalize="none" spellcheck="false" />
        </div>
        {#if editableKey(providerForm)}
          <div class="field">
            <label for="provider-key">API Key 环境变量名</label>
            <input id="provider-key" name="provider-key" bind:value={providerForm.envKey}
              placeholder="可留空" autocapitalize="none" spellcheck="false" />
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
        <input id="model" list="available-models" bind:value={prefs.model} placeholder="跟随 Codex 配置"
          spellcheck="false" oninput={() => { prefs.effort = ""; }} />
        <datalist id="available-models">
          {#each models as model}
            <option value={model.model}>{model.displayName}</option>
          {/each}
        </datalist>
      </div>
      <div class="field">
        <label for="effort">推理强度</label>
        <select id="effort" bind:value={prefs.effort}>
          <option value="">跟随 Codex 配置</option>
          {#if prefs.effort && !effortOptions.includes(prefs.effort)}
            <option value={prefs.effort}>{prefs.effort}</option>
          {/if}
          {#each effortOptions as effort}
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
    {#if catalogError}<p class="muted form-error">模型列表读取失败。可以手动输入模型 ID。{catalogError}</p>{/if}
  </section>
</dialog>

<dialog class="diff-dialog" bind:this={diffDialog} aria-labelledby="diff-title">
  <header class="dialog-header">
    <h1 id="diff-title">文件变更</h1>
    <form method="dialog"><button type="submit" class="quiet">关闭</button></form>
  </header>
  {#if selectedDiff}
    <ul class="diff-files" aria-label="变更文件">
      {#each diffFiles as file, index}
        <li>
          <button type="button" aria-pressed={selectedDiff === file} onclick={() => { diffIndex = index; }}>
            <code>{fileChangeLabel(file)}</code>
            <span class="diff-counts"><span class="diff-added">+{file.added}</span><span class="diff-removed">−{file.removed}</span></span>
          </button>
        </li>
      {/each}
    </ul>
    <DiffView diff={selectedDiff.diff} kind={selectedDiff.kind} />
  {/if}
</dialog>

{#if activeQuestion}
  {#key activeQuestion}
    <QuestionDialog questions={activeQuestion.questions} bind:open={questionOpen}
      sending={questionSending} error={questionError} onanswer={answerQuestion} />
  {/key}
{/if}
