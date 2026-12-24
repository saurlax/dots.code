#!/usr/bin/env node
import http from "node:http";
import { createInterface } from "node:readline/promises";
import { stripVTControlCharacters } from "node:util";
import { Command, Option } from "commander";
import pkg from "../../package.json" with { type: "json" };
import { createSession } from "../../packages/harness/index.js";
import { configure, listModels, loadConfig } from "./config.js";
import { providers, selection } from "../../packages/harness/providers.js";
import { banner } from "./banner.js";

const program = new Command()
  .name("dots-code")
  .version(pkg.version, "-v, --version")
  .description("Dots Code starts an interactive chat by default. Type /exit to quit.")
  .argument("[prompt...]", "run one task and exit")
  .option("-p, --print <prompt>", "run a literal prompt and exit")
  .option("--read <file>", "share a UTF-8 workspace file up to 64 KiB (repeatable)",
    (file: string, files: string[] = []) => [...files, file])
  .helpCommand(true)
  .showHelpAfterError()
  .hook("preSubcommand", (parent, child) => {
    const { read, print } = parent.opts();
    if (read || print !== undefined) child.error("error: --read and --print apply only to prompts");
  })
  .action(chat);

program.command("models")
  .description("list Dots or search Pi's bundled OpenRouter catalog")
  .argument("[provider]", "dots or openrouter", "dots")
  .argument("[filter]", "match OpenRouter IDs or names", "")
  .action(listModels);

program.command("config")
  .description("select a provider and model in ~/.dots/config.json")
  .addOption(new Option("--provider <name>", "provider").choices(providers))
  .option("--model <id>", "OpenRouter or custom model ID")
  .option("--base-url <url>", "custom Chat Completions API root including the version path")
  .action(async ({ provider, model, baseUrl }, command: Command) => {
    if (provider === undefined && model === undefined && baseUrl === undefined) {
      if (!process.stdin.isTTY) command.help({ error: true });
      await configure();
    } else if (provider) {
      await configure(selection(provider, model, baseUrl));
    } else {
      if (!model || !baseUrl) command.error("error: supply --model and --base-url together");
      await configure({ model, baseUrl });
    }
  });

program.command("login")
  .description("save a key for the selected API root in ~/.dots/auth.json (plaintext)")
  // Commander includes excess arguments in errors. Never echo a pasted key.
  .configureOutput({
    outputError: (_, write) => write("error: enter the API key through stdin, not as an argument\n"),
  })
  .action(async () => { await loadConfig("login"); });

async function chat(words: string[], options: { print?: string; read?: string[] }) {
  if (options.print !== undefined && words.length) program.error("error: supply one prompt");
  const prompt = options.print ?? (words.length ? words.join(" ") : undefined);
  if (prompt !== undefined && !prompt.trim()) program.error("error: empty prompt");
  if (prompt === undefined && !process.stdin.isTTY) program.help({ error: true });
  const interactive = prompt === undefined && process.stdout.isTTY && process.env.TERM !== "dumb";
  if (prompt === undefined && !interactive && process.stdout.isTTY) {
    const { columns, rows } = process.stdout;
    const title = banner(columns, rows, process.env.TERM === "dumb");
    if (title) console.log(title + "\n");
  }
  const config = await loadConfig(prompt === undefined ? "chat" : "print");
  if (!config) return;
  if (!process.versions.bun && config.baseUrl.startsWith("https:") && typeof http.setGlobalProxyFromEnv === "function") {
    http.setGlobalProxyFromEnv();
  }
  const agent = await createSession(process.cwd(), options.read ?? [], config);
  if (interactive) {
    const { runTui } = await import("./tui.js");
    return runTui(agent);
  }
  agent.subscribe(event => {
    if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
      process.stdout.write(stripVTControlCharacters(event.assistantMessageEvent.delta));
    }
  });
  const ask = async (text: string) => {
    await agent.prompt(text);
    process.stdout.write("\n");
    if (agent.state.errorMessage && !process.exitCode) {
      if (agent.state.errorMessage.includes("limit of 8 model requests")) {
        throw new Error("Reached the limit of 8 model requests per prompt.");
      }
      throw new Error("Model request failed. Check the endpoint, model ID and credentials.");
    }
  };
  const cancel = () => {
    process.exitCode = 130;
    agent.abort();
  };
  process.on("SIGINT", cancel);
  if (prompt !== undefined) return ask(prompt);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  terminal.on("SIGINT", () => { cancel(); terminal.close(); });
  try {
    while (!process.exitCode) {
      const line = (await terminal.question("dots> ")).trim();
      if (line === "/exit") break;
      if (line) await ask(line);
    }
  } finally {
    terminal.close();
  }
}

program.parseAsync().catch(error => {
  console.error("dots-code:", error.message);
  process.exitCode = 1;
});
