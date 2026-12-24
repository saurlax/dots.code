import { createProvider, type StreamOptions } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

export const dots = {
  model: "dots3-note-prev",
  baseUrl: "https://note3-prev-api.askdiandian.com/v1",
};

// Pi's OpenAI transport adds Bearer auth. Dots requires api-key instead.
function dotsOptions<T extends StreamOptions>(options?: T) {
  const key = options?.apiKey;
  if (!key) throw new Error("Missing Dots API key.");
  const send = options?.fetch ?? fetch;
  const request: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== dots.baseUrl + "/chat/completions") throw new Error("Unexpected Dots endpoint.");
    const headers = new Headers(init?.headers);
    headers.delete("authorization");
    headers.set("api-key", key);
    return send(input, { ...init, headers, redirect: "error" });
  };
  return { ...options, apiKey: "unused", fetch: request };
}

export function dotsProvider() {
  const api = openAICompletionsApi();
  return createProvider<"openai-completions">({
    id: "dots",
    name: "Dots Studio",
    baseUrl: dots.baseUrl,
    auth: {
      apiKey: {
        name: "Dots API key",
        async resolve({ credential }) {
          return credential?.key ? { auth: { apiKey: credential.key } } : undefined;
        },
      },
    },
    models: [{
      id: dots.model, name: "Dots3-Note Preview", provider: "dots",
      baseUrl: dots.baseUrl, api: "openai-completions", reasoning: true, input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 524288, maxTokens: 4096,
      compat: {
        supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false,
        supportsStrictMode: false, maxTokensField: "max_tokens",
      },
    }],
    api: {
      stream: (model, context, options) => api.stream(model, context, dotsOptions(options)),
      streamSimple: (model, context, options) => api.streamSimple(model, context, dotsOptions(options)),
    },
  });
}
