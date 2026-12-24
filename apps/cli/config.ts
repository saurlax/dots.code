import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { models, settings, type Settings } from "../../packages/provider-dots/models.js";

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

export function listModels() {
  models.forEach(({ name, id, baseUrl }, i) => console.log(`${i + 1}. ${name}  ${id}  ${baseUrl}`));
}

async function wizard() {
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  try {
    listModels();
    const choice = (await terminal.question("Preset number or custom [1]: ")).trim() || "1";
    const preset = models[Number(choice) - 1];
    if (!preset && choice !== "custom") throw new Error("Unknown preset.");
    const ask = async (label: string, fallback = "") =>
      (await terminal.question(label + (fallback ? " [" + fallback + "]" : "") + ": ")).trim() || fallback;
    const model = await ask("Served model ID", preset?.id);
    const baseUrl = await ask("API base URL", preset?.baseUrl);
    return settings({ model, baseUrl });
  } finally {
    terminal.close();
  }
}

export async function configure(input?: Settings) {
  const config = input ? settings(input) : await wizard();
  await save("config.json", config);
  console.log("Saved ~/.dots/config.json. For authenticated servers, run dots-code login.");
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
  if (data === undefined && command !== "chat") throw new Error("Run dots-code config first.");
  const config = data === undefined ? await configure() : settings(data);
  if (command === "login") {
    await login(config);
    return;
  }
  let apiKey = (await credentials())[config.baseUrl];
  if (!apiKey && command === "chat" && new URL(config.baseUrl).origin === "https://openrouter.ai") {
    apiKey = await login(config);
  }
  return { ...config, apiKey };
}
