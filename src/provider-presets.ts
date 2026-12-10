export const providerPresets = [
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    envKey: "OPENROUTER_API_KEY",
    hint: "模型 ID 使用 OpenRouter 的完整标识，格式为 供应商/模型。",
  },
  {
    id: "ollama",
    name: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    envKey: "",
    hint: "启动本地 Ollama 服务，模型 ID 使用 ollama list 显示的名称。",
  },
  {
    id: "lm-studio",
    name: "LM Studio",
    baseUrl: "http://localhost:1234/v1",
    envKey: "",
    hint: "在 LM Studio 中启动本地 API 服务，模型 ID 使用服务里的名称。",
  },
] as const;

export type ProviderPreset = typeof providerPresets[number];
