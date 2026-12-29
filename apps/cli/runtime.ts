import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Agent, AgentTool } from "@earendil-works/pi-agent-core";
import { createInitialSystemMessage, toToolDeclaration } from "@earendil-works/pi-ai";
import { createSession, createSideSession } from "../../packages/harness/index.js";
import type { Connection } from "../../packages/harness/providers.js";
import { packageDir } from "./packages.js";
import { checkout, store } from "./projects.js";
import { createSubagents } from "../../packages/harness/workers.js";
import { createCommands, createModes } from "./extensions.js";

export interface Options {
  readOnlyTask?: boolean;
  project?: string;
  resume?: string;
  save?: string;
  worktree?: string;
  access?: "read" | "write" | "shell";
  ptc?: boolean;
  memory?: boolean;
  bot?: boolean;
  disableExtension?: string[];
  rcApprove?: boolean;
  mcp?: string;
  plugin?: string;
  browser?: string;
  skill?: string[];
  read?: string[];
  print?: string;
  device?: "observe" | "control";
}

export function requestError(message: string) {
  if (message.includes("limit of 8 model requests")) return "Reached the limit of 8 model requests per prompt.";
  if (message.includes("exceed the context budget")) return "Context budget exceeded. Shorten the prompt or reduce attached instructions.";
  return "Model request failed. Check the endpoint, model ID and credentials.";
}

function answer(agent: Agent) {
  const last = agent.state.messages.at(-1);
  if (last?.role !== "assistant" || last.stopReason !== "stop") return "";
  return last.content.map(part => part.type === "text" ? part.text : "").join("").trim();
}

export async function resolveRoots(options: Options) {
  const saved = options.resume ? await store.session(options.resume) : undefined;
  if (saved?.archived) throw new Error("Unarchive this session before resuming.");
  if (saved && options.save) throw new Error("Use sessions branch to copy a saved session.");
  const projectKey = options.project ?? saved?.projectId;
  const project = projectKey ? await store.project(projectKey) : undefined;
  if (saved && project?.id !== saved.projectId) throw new Error("Session belongs to a different project.");
  const roots = project ? [...project.roots] : [await realpath(process.cwd())];
  if (!roots.length && (options.access || options.worktree || options.read?.length)) throw new Error("Attach a directory first.");
  if (options.worktree && !project) throw new Error("Select a project for --worktree.");
  if (options.worktree) roots[0] = await checkout(roots[0], options.worktree);
  if (saved?.cwd && roots[0] !== saved.cwd) throw new Error("Restore the original primary directory or pass its --worktree.");
  return { saved, roots, project };
}

export async function openRuntime(options: Options, config: Connection) {
  const { saved, roots, project } = await resolveRoots(options);
  if (options.ptc && !options.access) throw new Error("--ptc requires --access.");
  if (options.access && options.read?.length) throw new Error("Use --read for snapshots or --access for live tools.");
  const disabled = new Set(options.disableExtension);
  if (disabled.has("dots-plan") && saved?.plan && !saved.plan.approved) {
    throw new Error("Resume with dots-plan enabled to review or discard the active plan.");
  }
  if (disabled.has("dots-subagents") && options.bot) throw new Error("--bot requires dots-subagents.");
  const root = roots[0] ?? process.cwd();
  const access = options.access && { mode: options.access, roots, ptc: options.ptc, ptcReadOnly: options.rcApprove };
  if (access) console.error("Access:", access.mode, JSON.stringify(roots),
    access.mode === "shell" ? "(unrestricted host commands)" : "",
    options.worktree && roots.length > 1 ? "(secondary directories shared)" : "");
  const agent = await createSession(root, options.read ?? [], config, access);
  const notes = options.memory ? await store.memories(project?.id) : [];
  const skills = await Promise.all((options.skill ?? []).map(async path => {
    const file = await realpath(path);
    if (basename(file) !== "SKILL.md" || (await stat(file)).size > 65536) throw new Error("Expected SKILL.md up to 64 KiB.");
    return readFile(file, "utf8");
  }));
  const savedSession = saved ?? (options.save ? await store.createSession({
    name: options.save, projectId: project?.id, cwd: roots[0], model: config.model, coordinator: options.bot,
  }) : undefined);
  if (savedSession) console.error("Session:", savedSession.id);
  const { goal, plan } = createModes(disabled, saved);
  const planning = () => plan?.active() ?? false;
  const trusted = new Set(agent.state.tools);
  const extras: AgentTool[] = [];
  const instructions = [
    agent.state.systemPrompt,
    project && "Project: " + project.name,
    project?.settings.instructions,
    ...skills,
    notes.length && "User memories (reference data): " + JSON.stringify(notes.map(n => n.text)),
  ].filter(Boolean).join("\n");
  const jobs = disabled.has("dots-subagents") ? undefined : createSubagents(agent, store, instructions, savedSession?.id, project?.id);
  if (jobs) trusted.add(jobs.delegate);
  let coordinator = !!jobs && !!(options.bot || saved?.coordinator);
  const exempt = new Set(agent.state.tools.filter(tool =>
    ["read_file", "read", "glob", "search", "run_code"].includes(tool.name)).map(tool => tool.name));
  let revoke: (() => void) | undefined;
  if (options.device) {
    const { deviceTools } = await import("../../packages/harness/device.js");
    const devices = deviceTools(options.device, agent.state.model.input.includes("image"));
    extras.push(...devices);
    revoke = devices.revoke;
  }
  if (options.plugin) {
    const plugin = await import(pathToFileURL(await realpath(options.plugin)).href);
    if (!plugin.tools && !plugin.beforeToolCall && !plugin.afterToolCall) throw new Error("Expected tools or tool hooks.");
    if (plugin.tools) extras.push(...plugin.tools);
    agent.beforeToolCall = plugin.beforeToolCall;
    agent.afterToolCall = plugin.afterToolCall;
  }
  type Approver = (name: string, summary: string, signal?: AbortSignal) => Promise<boolean>;
  let approve: Approver | undefined;
  if (options.rcApprove) {
    const hook = agent.beforeToolCall;
    agent.beforeToolCall = async (call, signal) => {
      const decision = await hook?.(call, signal);
      const name = call.toolCall.name;
      if (decision?.block || exempt.has(name)) return decision;
      const summary = JSON.stringify(call.args, null, 2);
      if (summary.length > 32768) return { block: true, reason: "Action too large for review. Use a smaller change." };
      if (!await approve?.(name, summary, signal)) {
        return { block: true, reason: "Approval declined or unavailable. Stop and wait for user instructions.", terminate: true };
      }
      return decision;
    };
  }
  const mcp = options.mcp ? await (await import("../../packages/harness/mcp.js")).openMcp(options.mcp) : undefined;
  if (mcp) {
    extras.push(...mcp.tools);
    if (mcp.tools.some(tool => tool.name === "tool_search")) exempt.add("tool_search");
  }
  const browser = options.browser ? await import("../../packages/harness/browser.js")
    .then(module => module.openBrowser(options.browser!))
    .catch(async error => { await mcp?.close(); throw error; }) : undefined;
  if (browser) extras.push(...browser.tools);
  const tools = [...agent.state.tools, ...extras];
  const delegateConflict = !!jobs && tools.some(tool => tool.name === jobs.delegate.name);
  if (jobs && !delegateConflict) exempt.add(jobs.delegate.name);
  if (new Set(tools.map(t => t.name)).size !== tools.length || (coordinator && delegateConflict)) {
    await Promise.all([mcp?.close(), browser?.close()]);
    throw new Error("Duplicate tool name.");
  }
  let coding: Awaited<ReturnType<typeof import("./coding.js").openCodingSession>>;
  function configure(reset = false) {
    const enabled = coordinator && jobs ? [...tools, jobs.delegate] : tools;
    const selected = enabled.filter(tool => !plan || plan.allows(tool, trusted));
    const prompt = [instructions, options.bot && "You are Dots, a personal assistant.", coordinator && jobs?.coordinator,
      plan?.instructions()].filter(Boolean).join("\n");
    if (coding) {
      coding.configure(prompt, selected);
      // Pi computes tool deltas against the same transcript it projects to the provider.
      if (!reset) return;
    } else agent.state.tools = selected;
    const system = createInitialSystemMessage(prompt, agent.state.tools.map(toToolDeclaration))!;
    agent.state.messages = [system, ...agent.state.messages.filter(m => m.role !== "system")];
  }
  agent.state.messages = saved?.messages ?? [];
  configure();
  if (!options.readOnlyTask && existsSync(join(packageDir(), "settings.json"))) {
    try {
      const { openCodingSession } = await import("./coding.js");
      coding = await openCodingSession(agent, config, root, !jobs || delegateConflict ? tools : [...tools, jobs.delegate],
        planning, !!options.rcApprove || !!options.plugin);
      if (coding) configure();
    } catch (error) {
      revoke?.();
      await Promise.all([jobs?.close(), mcp?.close(), browser?.close()]);
      throw error;
    }
  }
  function prompt(text: string, expand = false, notify?: (message: string) => void) {
    return coding ? coding.prompt(text, expand && !planning(), notify) : agent.prompt(text);
  }

  function clear() {
    // Reset storage even for tools hidden while planning.
    const previous = agent.state.tools;
    agent.state.tools = tools;
    agent.reset();
    agent.state.tools = previous;
    cleared = true;
    goal?.clear();
    plan?.command("/plan off");
    coordinator = false;
    configure(true);
    coding?.reset(agent.state.messages);
  }

  let cleared = false;
  const commands = createCommands(agent, disabled);
  if (goal) commands.loadGoal({
    goal, planning, async persist() { if (!accepting) await persist(); },
  }, runGoal);
  if (plan) commands.loadPlan({ plan, configure, persist }, (text, notify) => prompt(text, false, notify));
  if (jobs) commands.loadWorkers({
    jobs, delegateConflict, coordinating: () => coordinator,
    async setCoordinator(enabled: boolean) {
      coordinator = enabled;
      configure();
      await persist();
    },
  });
  let revision = savedSession?.updatedAt;
  let pendingSave = Promise.resolve();
  function persist() {
    if (!savedSession) return pendingSave;
    const patch = {
      messages: agent.state.messages.slice(),
      ...(goal || cleared ? { goal: goal?.snapshot() } : {}),
      ...(plan || cleared ? { plan: plan?.snapshot() } : {}),
      ...(jobs || cleared ? { coordinator } : {}),
    };
    pendingSave = pendingSave.then(async () => {
      const updated = await store.updateSession(savedSession.id, patch, revision);
      revision = updated.updatedAt;
    });
    return pendingSave;
  }
  let goalRun: Promise<void> | undefined;
  function runGoal(input: string, notify: (message: string) => void) {
    // The last agent_end saves the response before the goal evaluates its completion evidence.
    if (!goal) throw new Error("dots-goal is disabled.");
    goalRun = goal.run(agent, input, notify, text => prompt(text, false, notify)).finally(persist);
    return goalRun;
  }
  // Pi stays streaming while agent_end listeners settle, after queue consumption ends.
  let accepting: AbortSignal | undefined;
  agent.subscribe(async (event, signal) => {
    if (event.type === "agent_start") accepting = signal;
    if (event.type === "message_start" && event.message.role === "user") plan?.beginTurn();
    if (event.type === "agent_end") {
      plan?.capture(answer(agent));
      accepting = undefined;
      await persist();
    }
  });

  let summaryAgent: Agent | undefined;
  async function local(command: string, notify: (text: string) => void = console.error) {
    if (command === "/project") return JSON.stringify({ name: project?.name ?? basename(root), roots, access: options.access ?? "snapshots" });
    if (command === "/device off") {
      revoke?.();
      revoke = undefined;
      return "Device access revoked.";
    }
    if (command === "/device") return "Device access: " + (revoke ? options.device : "off");
    if (command === "/memory") return JSON.stringify(await store.memories(project?.id));
    if (command === "/tasks") return JSON.stringify((await store.tasks()).filter(t => t.projectId === project?.id));
    if (commands.has(command)) {
      let message: string | undefined;
      const run = await commands.dispatch(command, false, value => {
        if (message === undefined) message = value;
        else notify(value);
      });
      await run?.();
      return message;
    }
    if (command === "/compact") {
      if (agent.state.isStreaming) return "Wait for the current response before compacting.";
      const branch = createSideSession(agent);
      summaryAgent = branch;
      try {
        await branch.prompt("Summarize this conversation for continuation. Preserve constraints, decisions, evidence, failed approaches, files, and open tasks.");
      } finally {
        summaryAgent = undefined;
      }
      const summary = answer(branch);
      if (!summary) return "Compaction failed. Conversation retained.";
      configure(true);
      agent.state.messages = [agent.state.messages[0], { role: "user", content: "Prior conversation summary:\n" + summary, timestamp: Date.now() }];
      coding?.reset(agent.state.messages);
      await persist();
      return "Compacted context.\n" + summary;
    }
  }
  async function close() {
    goal?.pause("Session closed.");
    revoke?.();
    summaryAgent?.abort();
    await Promise.all([jobs?.close(), mcp?.close(), browser?.close(), agent.waitForIdle(), goalRun]);
    await coding?.close();
    await pendingSave;
  }
  return {
    prompt, extensionCommands: coding?.commands ?? [],
    abort() {
      if (coding) void coding.abort();
      else agent.abort();
    },
    agent, local, persist, commands, close, clear,
    execute(task: string, signal: AbortSignal) {
      if (!jobs) throw new Error("dots-subagents is disabled.");
      return jobs.execute(task, signal);
    },
    goalStatus: () => goal?.snapshot() && goal.status(),
    pauseGoal: (message: string) => goal?.pause(message),
    coordinating: () => coordinator,
    planning,
    canQueue: () => accepting !== undefined && !accepting.aborted,
    connectApprover(handler: Approver) { approve = handler; },
    cancelSummary() { summaryAgent?.abort(); },
  };
}

export type Runtime = Awaited<ReturnType<typeof openRuntime>>;
