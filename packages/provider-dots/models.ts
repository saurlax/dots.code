export const models = [
  { name: "Dots3-Note Preview", id: "dots-studio/dots3-note-prev", baseUrl: "http://127.0.0.1:8000/v1" },
  { name: "Dots3-Note Preview FP8", id: "dots-studio/dots3-note-prev-fp8", baseUrl: "http://127.0.0.1:8000/v1" },
  { name: "Dots3-Note Preview (OpenRouter)", id: "dots-studio/dots-3-note-preview", baseUrl: "https://openrouter.ai/api/v1" },
];

export type Settings = { model: string; baseUrl: string };

export function settings(input: unknown): Settings {
  if (!input || typeof input !== "object" || !("model" in input) || !("baseUrl" in input) ||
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
  return { model: input.model.trim(), baseUrl: url.href.replace(/\/+$/, "") };
}
