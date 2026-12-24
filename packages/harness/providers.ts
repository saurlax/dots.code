import { createProvider, type Provider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { dots, dotsProvider } from "../provider-dots/index.js";

export const official = dotsProvider();
export const router = openrouterProvider();
export const providers = ["dots", "openrouter", "custom"] as const;
export type Settings = { model: string; baseUrl: string };

export function providerId(baseUrl: string) {
  if (baseUrl === dots.baseUrl) return "dots";
  if (baseUrl === router.baseUrl) return "openrouter";
  return "custom";
}

export function settings(input: unknown): Settings {
  if (!input || typeof input !== "object" || !("model" in input) || !("baseUrl" in input) ||
      // oxlint-disable-next-line no-control-regex -- Reject control characters in model IDs.
      typeof input.model !== "string" || !input.model.trim() || /[\x00-\x1f\x7f]/.test(input.model) ||
      typeof input.baseUrl !== "string" || !URL.canParse(input.baseUrl)) {
    throw new Error("Expected a model ID and base URL. Run dots-code config.");
  }
  const url = new URL(input.baseUrl);
  if (url.username || url.password || /[?#]/.test(url.href) ||
      !(url.protocol === "https:" || (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("Use an HTTPS base URL or loopback HTTP without credentials, query or fragment.");
  }
  const baseUrl = url.href.replace(/\/+$/, "");
  const model = input.model.trim();
  if (baseUrl === dots.baseUrl && model !== dots.model) throw new Error("Use " + dots.model + " for Dots.");
  if (baseUrl === router.baseUrl && !router.getModels().some(m => m.id === model)) {
    throw new Error("Unknown OpenRouter model. Run dots-code models openrouter.");
  }
  return { model, baseUrl };
}

export function selection(provider: string, model?: string, baseUrl?: string): Settings {
  if (provider === "dots" && !model && !baseUrl) return dots;
  if (provider === "openrouter" && model && !baseUrl) return settings({ model, baseUrl: router.baseUrl });
  if (provider === "custom" && model && baseUrl) {
    const config = settings({ model, baseUrl });
    if (providerId(config.baseUrl) !== "custom") throw new Error("Select the built-in provider for this URL.");
    return config;
  }
  throw new Error("Use dots alone, openrouter with --model, or custom with --model and --base-url.");
}

export function customProvider({ model, baseUrl }: Settings) {
  return createProvider<"openai-completions">({
    id: "custom", name: "Custom", baseUrl,
    auth: {
      apiKey: {
        name: "Custom API key",
        async resolve({ credential }) { return { auth: { apiKey: credential?.key || "local" } }; },
      },
    },
    models: [{
      id: model, name: model, provider: "custom", baseUrl,
      api: "openai-completions", reasoning: false, input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 32768, maxTokens: 4096,
      compat: { supportsStore: false, maxTokensField: "max_tokens" },
    }],
    api: openAICompletionsApi(),
  });
}

export type Connection = Settings & { apiKey?: string };

export function connect(config: Connection) {
  const selected = settings(config);
  const id = providerId(selected.baseUrl);
  if (id !== "custom" && !config.apiKey) throw new Error("Run dots-code login for " + id + ".");
  const provider: Provider = id === "dots" ? official : id === "openrouter" ? router : customProvider(selected);
  const model = provider.getModels().find(m => m.id === selected.model);
  if (!model) throw new Error("Model not found. Run dots-code config.");
  return { provider, model, apiKey: config.apiKey || "local" };
}
