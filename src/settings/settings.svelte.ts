import { invoke } from "@tauri-apps/api/core";
import {
  errorMessage, type Model, type Page, type Provider, type Providers, type ThreadSession,
} from "../codex/client";
import type { Connection } from "../codex/connection.svelte";
import type { Workspace } from "../workspace/workspace.svelte";
import { providerPatch, type ProviderDraft } from "./provider-config";
import { effectiveSettings, resolveSetting, sessionSettingRows, type WorkspaceConfig, type WorkspacePaths } from "./workspace-config";

export class Settings {
  providers = $state<Provider[]>([]);
  models = $state<Model[]>([]);
  catalogError = $state("");
  configError = $state("");
  providerError = $state("");
  private defaultProviderId = $state("");
  private config = $state<WorkspaceConfig | null>(null);
  private configRequest = 0;

  constructor(
    private readonly connection: Connection,
    readonly workspace: Workspace,
    private readonly getSession: () => ThreadSession | null,
  ) {}

  private activeSession = $derived.by(() => this.getSession());
  private prefs = $derived.by(() => this.workspace.prefs);
  private providerSelection = $derived(resolveSetting(this.config, "model_provider", this.prefs.providerId, this.defaultProviderId));
  private providerId = $derived(this.providerSelection.value);
  selectedProvider = $derived(this.providers.find((provider) => provider.id === this.providerId));
  private catalogDefault = $derived(this.models.find((model) => model.isDefault));
  private modelSelection = $derived(resolveSetting(this.config, "model", this.prefs.model.trim(), this.catalogDefault?.model));
  private selectedModel = $derived(this.models.find((model) => model.model === this.modelSelection.value));
  effortOptions = $derived(
    this.selectedModel?.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort) ?? [],
  );
  workspaceSettings = $derived(effectiveSettings(this.prefs, this.config, {
    provider: this.providerSelection, model: this.modelSelection, providerName: this.selectedProvider?.name,
    defaultEffort: this.selectedModel?.defaultReasoningEffort,
  }));
  confirmedSettings = $derived.by(() => {
    if (!this.activeSession) return [];
    const { model, modelProvider } = this.activeSession;
    const defaultEffort = modelProvider === this.providerId
      ? this.models.find((entry) => entry.model === model)?.defaultReasoningEffort
      : undefined;
    return sessionSettingRows(this.activeSession, defaultEffort);
  });
  private activeProvider = $derived(this.activeSession?.modelProvider || this.providerId);
  activeModel = $derived(this.activeSession?.model || this.workspaceSettings.find(({ id }) => id === "model")?.value);
  activeProviderName = $derived(this.providers.find(({ id }) => id === this.activeProvider)?.name ?? this.activeProvider);

  reset() {
    this.providers = [];
    this.defaultProviderId = "";
    this.models = [];
    this.config = null;
    this.configError = "";
    this.catalogError = "";
    this.providerError = "";
  }

  async load() {
    await Promise.all([
      this.refreshProviders().catch((error) => { this.connection.failure = errorMessage(error); }),
      this.refreshWorkspaceConfig(),
    ]);
    await this.refreshModels();
  }

  async switchWorkspace() {
    this.config = null;
    this.models = [];
    await this.refreshWorkspaceConfig();
    await this.refreshModels();
  }

  async refresh() {
    const priorProvider = this.providerId;
    await this.refreshWorkspaceConfig();
    if (priorProvider !== this.providerId) await this.refreshModels();
  }

  private async refreshProviders() {
    const currentClient = this.connection.client;
    if (!currentClient) return;
    const response = await currentClient.request<Providers>("modelProvider/list");
    if (this.connection.client !== currentClient) return;
    this.providers = response.data;
    this.defaultProviderId = response.defaultProviderId;
  }

  private async refreshWorkspaceConfig() {
    const currentClient = this.connection.client;
    const cwd = this.workspace.path;
    const request = ++this.configRequest;
    this.configError = "";
    if (!this.connection.info || !currentClient || !cwd) return;
    const isCurrent = () => this.configRequest === request && this.workspace.path === cwd
      && this.connection.client === currentClient;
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
      if (!isCurrent()) return;
      const {
        model_provider, model, model_reasoning_effort, sandbox_mode, default_permissions,
        approval_policy, projects, windows, features,
      } = response.config;
      this.config = {
        paths,
        config: {
          model_provider, model, model_reasoning_effort, sandbox_mode, default_permissions,
          approval_policy, projects, windows, features,
        },
        origins: response.origins,
        approvalRequirements: constraints ? constraints.requirements?.allowedApprovalPolicies ?? null : undefined,
        sandboxRequirements: constraints ? constraints.requirements?.allowedSandboxModes ?? null : undefined,
        windowsSandboxRequirements: constraints ? constraints.requirements?.allowedWindowsSandboxImplementations ?? null : undefined,
      };
    } catch (error) {
      if (isCurrent()) this.configError = errorMessage(error);
    }
  }

  inheritConfig() {
    this.workspace.prefs = { ...this.workspace.prefs, providerId: "", model: "", effort: "", sandbox: "", approval: "" };
    void this.refreshModels();
  }

  private async refreshModels() {
    const connectionAtRequest = this.connection.client;
    const selectedId = this.providerId;
    this.models = [];
    this.catalogError = "";
    if (!this.connection.info || !connectionAtRequest) return;
    try {
      const result = await connectionAtRequest.request<Page<Model>>(
        "model/list", selectedId ? { modelProvider: selectedId, limit: 100 } : { limit: 100 },
      );
      if (this.connection.client === connectionAtRequest && this.providerId === selectedId) this.models = result.data;
    } catch (error) {
      if (this.connection.client === connectionAtRequest && this.providerId === selectedId) {
        this.catalogError = errorMessage(error);
      }
    }
  }

  selectProvider(id: string) {
    this.workspace.prefs.providerId = id;
    this.workspace.prefs.model = "";
    this.workspace.prefs.effort = "";
    void this.refreshModels();
  }

  async saveProvider(draft: ProviderDraft) {
    const client = this.connection.client;
    if (!client || !this.connection.info) throw new Error("请先重新连接 Codex。");
    const patch = providerPatch(draft);
    if (!patch) return;
    const { provider } = await client.request<{ provider: Provider }>(
      "modelProvider/config/write", { settings: patch },
    );
    if (client !== this.connection.client) return;
    this.providers = [...this.providers.filter(({ id }) => id !== provider.id), provider]
      .sort((left, right) => left.name.localeCompare(right.name));
    if (provider.id !== this.providerId) this.selectProvider(provider.id);
    else void this.refreshModels();
    await this.refreshWorkspaceConfig();
  }
}
