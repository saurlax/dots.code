import type { Model } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

import { settings, type Settings } from "./models.js";

export function dotsProvider(config: Settings & { apiKey?: string }) {
  const { model: id, baseUrl } = settings(config);
  const router = new URL(baseUrl).origin === "https://openrouter.ai";
  if (router && !config.apiKey) throw new Error("Run dots-code login to save your OpenRouter key.");
  const model: Model<"openai-completions"> = {
    id, name: id, provider: router ? "openrouter" : "dots",
    api: "openai-completions", baseUrl,
    reasoning: false, input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 32768, maxTokens: 4096,
    compat: { supportsStore: false, maxTokensField: "max_tokens" },
  };
  const api = openAICompletionsApi();
  return { model, api, key: config.apiKey || "local" };
}
