import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseEnv } from "node:util";
import { Writable } from "node:stream";
import { dots } from "../../packages/provider-dots/index.js";
import { official, providerId, router, selection, settings, type Settings } from "../../packages/harness/providers.js";

const directory = join(homedir(), ".dots");

async function read(name: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(join(directory, name), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    if (error instanceof SyntaxError) throw new Error("Invalid JSON in ~/.dots/" + name);
    throw error;
  }
}

async function save(name: string, data: object) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = join(directory, name + "." + randomUUID());
  try {
    await writeFile(temp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await rename(temp, join(directory, name));
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

async function credentials(): Promise<Record<string, string>> {
  const data = await read("auth.json");
  if (data === undefined) return {};
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      Object.values(data).some(value => typeof value !== "string" || !value.trim())) {
    throw new Error("Invalid credentials in ~/.dots/auth.json");
  }
  return data as Record<string, string>;
}

export function listModels(provider = "dots", filter = "") {
  if (provider === "dots") {
    for (const m of official.getModels()) console.log(m.name + "  " + m.id + "  " + m.baseUrl);
    return;
  }
  if (provider !== "openrouter") throw new Error("Use dots or openrouter.");
  const matches = router.getModels().filter(m =>
    (m.id + " " + m.name).toLowerCase().includes(filter.toLowerCase()));
  if (!matches.length) throw new Error("No matching models in Pi's OpenRouter catalog.");
  console.log(matches.map(m => m.id + "  " + m.name).join("\n"));
}

async function wizard() {
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const ask = async (label: string) => (await terminal.question(label + ": ")).trim();
    const choice = await ask("Provider: 1 Dots, 2 OpenRouter, 3 Custom [1]");
    if (!choice || choice === "1" || choice === "dots") return dots;
    if (choice === "2" || choice === "openrouter") {
      return selection("openrouter", await ask("OpenRouter model ID (see dots-code models openrouter)"));
    }
    if (choice === "3" || choice === "custom") {
      return selection("custom", await ask("Model ID"), await ask("API base URL"));
    }
    throw new Error("Unknown provider.");
  } finally {
    terminal.close();
  }
}

async function homeDotsKey() {
  try {
    const contents = await readFile(join(homedir(), ".env"), "utf8");
    return parseEnv(contents).DOTS_API_KEY?.trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("Cannot read Dots credentials from ~/.env.");
  }
}

export async function configure(input?: Settings) {
  const config = input ? settings(input) : await wizard();
  await save("config.json", config);
  console.log("Selected " + providerId(config.baseUrl) + " / " + config.model);
  return config;
}

async function login(config: Settings) {
  const keys = await credentials();
  process.stderr.write("API key for " + config.baseUrl + " (stored as plaintext in ~/.dots/auth.json): ");
  const terminal = createInterface({
    input: process.stdin, terminal: !!process.stdin.isTTY,
    output: new Writable({ write(_chunk, _encoding, done) { done(); } }),
  });
  let key = "";
  try {
    for await (const line of terminal) {
      key = line.trim();
      break;
    }
  } finally {
    terminal.close();
    process.stderr.write("\n");
  }
  if (!key) throw new Error("Empty key. Credentials unchanged.");
  keys[config.baseUrl] = key;
  await save("auth.json", keys);
  console.log("Saved credentials for " + config.baseUrl);
  return key;
}

export async function loadConfig(command: "login" | "chat" | "print") {
  const data = await read("config.json");
  const config = data === undefined ? dots : settings(data);
  if (command === "login") {
    await login(config);
    return;
  }
  let apiKey: string | undefined = (await credentials())[config.baseUrl];
  if (!apiKey && config.baseUrl === dots.baseUrl) apiKey = await homeDotsKey();
  if (!apiKey && command === "chat" && providerId(config.baseUrl) !== "custom") {
    apiKey = await login(config);
  }
  return { ...config, apiKey };
}
