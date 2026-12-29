#!/usr/bin/env node
import http from "node:http";
import { createInterface } from "node:readline/promises";
import { stripVTControlCharacters } from "node:util";
import { Command, InvalidArgumentError, Option } from "commander";
import pkg from "../../package.json" with { type: "json" };
import { bundledNames } from "./extensions.js";
import { registerPackages } from "./packages.js";
import { registerProjects } from "./projects.js";
import { registerBackground } from "./background.js";
import { openRuntime, requestError, resolveRoots, type Options } from "./runtime.js";
import { configure, listModels, loadConfig } from "./config.js";
import { providers, selection } from "../../packages/harness/providers.js";
import { banner } from "./banner.js";

const program = new Command()
  .name("dots")
  .version(pkg.version, "-v, --version")
  .description("dots.code starts an interactive chat by default. Type /exit to quit.")
  .argument("[prompt...]", "ask a question and exit (use -p for a single command-like word)")
  .option("-p, --print <prompt>", "run a literal prompt and exit")
  .option("--project <name>", "select a project by name or id")
  .option("--save <name>", "persist this conversation locally")
  .option("--resume <id>", "resume a saved conversation for this prompt")
  .option("--worktree <path>", "use an existing worktree of the primary repository")
  .addOption(new Option("--access <mode>", "grant live file access or unrestricted host shell").choices(["read", "write", "shell"]))
  .option("--ptc", "enable sandboxed programmatic tool calling")
  .option("--rc-approve", "require paired browser approval for each write or external action")
  .option("--memory", "include saved memories for this scope")
  .option("--disable-extension <name>", "disable for this launch (repeatable): " + bundledNames.join(", "),
    (name: string, names: string[] = []) => {
      if (!bundledNames.includes(name)) throw new InvalidArgumentError("Expected " + bundledNames.join(", "));
      return [...names, name];
    })
  .option("--bot", "enable Dots and read-only delegation")
  .option("--mcp <file>", "launch trusted stdio servers from a JSON configuration")
  .option("--plugin <file>", "load trusted local JavaScript tools and hooks with host privileges")
  .option("--browser <origin>", "allow isolated browser actions on one HTTP(S) origin")
  .option("--skill <path>", "load an explicit SKILL.md file (repeatable)", (path: string, paths: string[] = []) => [...paths, path])
  .addOption(new Option("--device <mode>", "enable Windows device tools with local confirmation").choices(["observe", "control"]))
  .option("--read <file>", "share a UTF-8 workspace file up to 64 KiB (repeatable)",
    (file: string, files: string[] = []) => [...files, file])
  .helpCommand(true)
  .showHelpAfterError()
  .hook("preSubcommand", (parent, child) => {
    const { read, print } = parent.opts();
    if (read || print !== undefined) child.error("error: --read and --print apply only to prompts");
  })
  .action((words: string[], options: Options) => {
    const [word] = words;
    if (words.length === 1 && /^[a-z][a-z0-9_-]*$/i.test(word)) {
      const match = program.commands.find(cmd => word.startsWith(cmd.name()) || cmd.name().startsWith(word));
      const hint = match ? " Did you mean 'dots " + match.name() + "'?" : "";
      program.showHelpAfterError(false).error("error: unknown command '" + word + "'." + hint +
        " Use -p to send a literal prompt or --help to list commands.");
    }
    return chat(words, options);
  });

registerPackages(program);
registerProjects(program);
registerBackground(program);
program.command("resume <id>").description("Resume a saved session with fresh permissions")
  .action(async id => chat([], { ...program.opts(), resume: id }));
program.command("exec <prompt>").description("Run a single prompt")
  .action(async prompt => chat([prompt], program.opts()));
program.command("review").description("Send local Git changes for review across selected project directories")
  .action(async () => {
    const { reviewPrompt } = await import("../../packages/harness/review.js");
    const options = program.opts();
    const { roots } = await resolveRoots(options);
    if (options.access && options.access !== "read" || options.device || options.plugin || options.mcp || options.browser) {
      throw new Error("Review supports read-only project access.");
    }
    await chat([await reviewPrompt(roots)], { ...options, readOnlyTask: true });
  });
program.command("task <goal>").description("Run and record a read-only research task")
  .action(async goal => {
    const config = await loadConfig("print");
    if (!config) return;
    const { project, worktree, access, resume, disableExtension } = program.opts();
    const runtime = await openRuntime({ project, worktree, disableExtension, readOnlyTask: true, access: access && "read", resume }, config);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    process.once("SIGINT", cancel);
    process.once("SIGTERM", cancel);
    try {
      const task = await runtime.execute(goal, controller.signal);
      console.log(JSON.stringify(task));
      if (task.status !== "completed") process.exitCode = controller.signal.aborted ? 130 : 1;
    } finally {
      process.off("SIGINT", cancel);
      process.off("SIGTERM", cancel);
      await runtime.close();
    }
  });
program.command("web").description("Start the standalone Web UI and print a private pairing link")
  .action(async () => chat([], program.opts(), "web"));
program.command("remote-control").description("Start the terminal chat with browser pairing enabled")
  .action(async () => chat([], program.opts(), "remote-control"));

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

async function chat(words: string[], options: Options, remote?: "remote-control" | "web") {
  if (options.print !== undefined && words.length) program.error("error: supply one prompt");
  const prompt = options.print ?? (words.length ? words.join(" ") : undefined);
  if (prompt !== undefined && !prompt.trim()) program.error("error: empty prompt");
  if (!remote && prompt === undefined && !process.stdin.isTTY) program.help({ error: true });
  const interactive = remote !== "web" && prompt === undefined && process.stdout.isTTY && process.env.TERM !== "dumb";
  if (remote === "remote-control" && (!interactive || !process.stdin.isTTY)) {
    program.error("error: remote-control requires an interactive terminal. Use dots web for standalone access.");
  }
  if (!remote && prompt === undefined && !interactive && process.stdout.isTTY) {
    const { columns, rows } = process.stdout;
    const title = banner(columns, rows, process.env.TERM === "dumb");
    if (title) console.log(title + "\n");
  }
  const config = await loadConfig(interactive ? "chat" : "print");
  if (!config) return;
  if (!process.versions.bun && config.baseUrl.startsWith("https:") && typeof http.setGlobalProxyFromEnv === "function") {
    http.setGlobalProxyFromEnv();
  }
  const runtime = await openRuntime(options, config);
  const { agent } = runtime;
  if (interactive) {
    const { runTui } = await import("./tui.js");
    return runTui(agent, undefined, runtime, remote === "remote-control");
  }
  if (remote === "web") {
    const { startRemote } = await import("./remote.js");
    const cancel = () => { agent.clearAllQueues(); runtime.abort(); };
    const done = Promise.withResolvers<void>();
    let submitting = false;
    const server = await startRemote({
      agent, cancel, onClose: done.resolve,
      submit(text) {
        const steer = text.startsWith("/steer ");
        const content = steer ? text.slice(7) : text;
        if (!agent.state.isStreaming) {
          if (steer || submitting) return false;
          submitting = true;
          void runtime.prompt(content).catch(() => console.error("Remote prompt failed.")).finally(() => {
            agent.clearAllQueues();
            submitting = false;
          });
        } else {
          if (!runtime.canQueue()) return false;
          const message = { role: "user" as const, content, timestamp: Date.now() };
          if (steer) agent.steer(message);
          else agent.followUp(message);
        }
      },
    }).catch(async error => { await runtime.close(); throw error; });
    runtime.connectApprover(server.requestApproval);
    console.log(server.url);
    const close = () => server.close();
    process.once("SIGINT", close);
    process.once("SIGTERM", close);
    await done.promise;
    cancel();
    await runtime.close();
    return;
  }
  agent.subscribe(event => {
    if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
      process.stdout.write(stripVTControlCharacters(event.assistantMessageEvent.delta));
    }
  });
  const ask = async (text: string) => {
    await runtime.prompt(text, prompt === undefined);
    process.stdout.write("\n");
    if (agent.state.errorMessage && !process.exitCode) {
      throw new Error(requestError(agent.state.errorMessage));
    }
  };
  const cancel = () => {
    process.exitCode = 130;
    runtime.abort();
  };
  process.on("SIGINT", cancel);
  if (prompt !== undefined) return ask(prompt).finally(() => runtime.close());
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  terminal.on("SIGINT", () => { cancel(); terminal.close(); });
  try {
    while (!process.exitCode) {
      const line = (await terminal.question("dots> ")).trim();
      if (line === "/exit") break;
      if (line) await ask(line);
    }
  } finally {
    await runtime.close();
    terminal.close();
  }
}

program.parseAsync().catch(error => {
  console.error("dots:", error.message);
  process.exitCode = 1;
});
