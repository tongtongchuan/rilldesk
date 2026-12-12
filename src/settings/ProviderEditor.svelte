<script lang="ts">
  import { errorMessage, type JsonObject, type Provider } from "../codex/client";
  import { providerPresets, type ProviderPreset } from "./provider-presets";
  import type { Settings } from "./settings.svelte";

  let { settings, connected }: { settings: Settings; connected: boolean } = $props();

  type ProviderForm = {
    original?: Provider;
    preset: ProviderPreset | null;
    name: string;
    baseUrl: string;
    envKey: string;
  };

  let providerForm = $state<ProviderForm | null>(null);
  let savingProvider = $state(false);
  const selectedProvider = $derived(settings.selectedProvider);

  function editProvider(provider?: Provider) {
    settings.providerError = "";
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
    settings.providerError = "";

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
    if (!connected || !providerForm || savingProvider) return;
    const form = providerForm;
    const original = form.original;
    const name = form.name.trim();
    const baseUrl = form.baseUrl.trim();
    const envKey = form.envKey.trim();
    if (!name || (!original && !baseUrl)) {
      settings.providerError = "请输入名称和 Base URL。";
      return;
    }

    savingProvider = true;
    settings.providerError = "";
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
        await settings.saveProvider(patch);
      }
      providerForm = null;
    } catch (error) {
      settings.providerError = errorMessage(error);
    } finally {
      savingProvider = false;
    }
  }
</script>

<label for="provider">模型供应商</label>
<div class="input-row">
  <select id="provider" value={settings.workspace.prefs.providerId} disabled={!connected}
    onchange={(event) => settings.selectProvider(event.currentTarget.value)}>
    <option value="">跟随 Codex 配置</option>
    {#if settings.workspace.prefs.providerId && !selectedProvider}
      <option value={settings.workspace.prefs.providerId}>{settings.workspace.prefs.providerId}</option>
    {/if}
    {#each settings.providers as provider (provider.id)}
      <option value={provider.id}>{provider.name}</option>
    {/each}
  </select>
  <button type="button" class="secondary" disabled={!connected || savingProvider} onclick={() => editProvider()}>添加</button>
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
    {#if settings.providerError}<p class="form-error" role="alert">{settings.providerError}</p>{/if}
    <div class="action-row">
      <button type="button" class="quiet" disabled={savingProvider} onclick={() => providerForm = null}>取消</button>
      <button type="submit" class="primary" disabled={savingProvider}>保存到 Codex 配置</button>
    </div>
  </form>
{/if}
