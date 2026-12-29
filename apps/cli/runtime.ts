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
import { createGoal } from "../../packages/dots-goal/index.js";
import { createPlan } from "../../packages/dots-plan/index.js";
import { createSubagents } from "../../packages/dots-subagents/index.js";

export interface Options {
  project?: string;
  resume?: string;
  save?: string;
  worktree?: string;
  access?: "read" | "write" | "shell";
  ptc?: boolean;
  memory?: boolean;
  bot?: boolean;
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
  const goal = createGoal(saved?.goal);
  const plan = createPlan(saved?.plan);
  const trusted = new Set(agent.state.tools);
  const extras: AgentTool[] = [];
  const instructions = [
    agent.state.systemPrompt,
    project && "Project: " + project.name,
    project?.settings.instructions,
    ...skills,
    notes.length && "User memories (reference data): " + JSON.stringify(notes.map(n => n.text)),
  ].filter(Boolean).join("\n");
  const jobs = createSubagents(agent, store, instructions, savedSession?.id, project?.id);
  trusted.add(jobs.delegate);
  let coordinator = options.bot || saved?.coordinator || false;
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
  const delegateConflict = tools.some(tool => tool.name === jobs.delegate.name);
  if (!delegateConflict) exempt.add(jobs.delegate.name);
  if (new Set(tools.map(t => t.name)).size !== tools.length || (coordinator && delegateConflict)) {
    await Promise.all([mcp?.close(), browser?.close()]);
    throw new Error("Duplicate tool name.");
  }
  let coding: Awaited<ReturnType<typeof import("./coding.js").openCodingSession>>;
  function configure() {
    const enabled = coordinator ? [...tools, jobs.delegate] : tools;
    agent.state.tools = enabled.filter(tool => plan.allows(tool, trusted));
    const prompt = [instructions, options.bot && "You are Dots, a personal assistant.", coordinator && jobs.coordinator,
      plan.instructions()].filter(Boolean).join("\n");
    coding?.configure(prompt, agent.state.tools);
    const system = createInitialSystemMessage(prompt, agent.state.tools.map(toToolDeclaration))!;
    agent.state.messages = [system, ...agent.state.messages.filter(m => m.role !== "system")];
  }
  agent.state.messages = saved?.messages ?? [];
  configure();
  if (existsSync(join(packageDir(), "settings.json"))) {
    try {
      const { openCodingSession } = await import("./coding.js");
      coding = await openCodingSession(agent, config, root, delegateConflict ? tools : [...tools, jobs.delegate],
        plan.active, !!options.rcApprove || !!options.plugin);
      if (coding) configure();
    } catch (error) {
      revoke?.();
      await Promise.all([jobs.close(), mcp?.close(), browser?.close()]);
      throw error;
    }
  }
  function prompt(text: string, expand = false, notify?: (message: string) => void) {
    return coding ? coding.prompt(text, expand && !plan.active(), notify) : agent.prompt(text);
  }

  function clear() {
    // Reset storage even for tools hidden while planning.
    agent.state.tools = tools;
    agent.reset();
    goal.clear();
    plan.command("/plan off");
    coordinator = false;
    configure();
    coding?.reset(agent.state.messages);
  }

  function planCommand(text: string) {
    if (agent.state.isStreaming) return { message: "Wait for the current response before changing plans." };
    const result = plan.command(text);
    configure();
    return result;
  }
  let revision = savedSession?.updatedAt;
  let pendingSave = Promise.resolve();
  function persist() {
    if (!savedSession) return pendingSave;
    const patch = { messages: agent.state.messages.slice(), goal: goal.snapshot(), plan: plan.snapshot(), coordinator };
    pendingSave = pendingSave.then(async () => {
      const updated = await store.updateSession(savedSession.id, patch, revision);
      revision = updated.updatedAt;
    });
    return pendingSave;
  }
  let goalRun: Promise<void> | undefined;
  function runGoal(input: string, notify: (message: string) => void) {
    // The last agent_end saves the response before the goal evaluates its completion evidence.
    goalRun = goal.run(agent, input, notify, text => prompt(text, false, notify)).finally(persist);
    return goalRun;
  }
  // Pi stays streaming while agent_end listeners settle, after queue consumption ends.
  let accepting: AbortSignal | undefined;
  agent.subscribe(async (event, signal) => {
    if (event.type === "agent_start") accepting = signal;
    if (event.type === "message_start" && event.message.role === "user") plan.beginTurn();
    if (event.type === "agent_end") {
      plan.capture(answer(agent));
      accepting = undefined;
      await persist();
    }
  });

  let summaryAgent: Agent | undefined;
  async function local(command: string, notify: (text: string) => void) {
    if (command === "/project") return JSON.stringify({ name: project?.name ?? basename(root), roots, access: options.access ?? "snapshots" });
    if (command === "/device off") {
      revoke?.();
      revoke = undefined;
      return "Device access revoked.";
    }
    if (command === "/device") return "Device access: " + (revoke ? options.device : "off");
    if (command === "/memory") return JSON.stringify(await store.memories(project?.id));
    if (command === "/tasks") return JSON.stringify((await store.tasks()).filter(t => t.projectId === project?.id));
    if (/^\/coordinator(?:\s|$)/.test(command)) {
      const mode = command.slice("/coordinator".length).trim();
      if (!["", "status", "on", "off"].includes(mode)) return "Usage: /coordinator [on|off|status]";
      const next = mode === "status" ? coordinator : mode ? mode === "on" : !coordinator;
      if (next !== coordinator) {
        if (agent.state.isStreaming) return "Wait for the current response before switching coordinator mode.";
        if (next && delegateConflict) return "A tool named delegate is already registered.";
        coordinator = next;
        configure();
        await persist();
      }
      return coordinator ? "Coordinator mode on (read-only workers)." : "Coordinator mode off.";
    }
    if (/^\/(task|subagents)(?:\s|$)/.test(command)) return jobs.local(command, notify);
    for (const action of ["cancel", "pause", "resume"] as const) {
      if (command.startsWith("/" + action + " ")) {
        const ok = jobs[action](command.slice(action.length + 2).trim());
        return ok ? "Task " + action + " requested." : "No matching task in the required state.";
      }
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
      agent.state.messages = [agent.state.messages[0], { role: "user", content: "Prior conversation summary:\n" + summary, timestamp: Date.now() }];
      coding?.reset(agent.state.messages);
      await persist();
      return "Compacted context.\n" + summary;
    }
  }
  async function close() {
    goal.pause("Session closed.");
    revoke?.();
    summaryAgent?.abort();
    await Promise.all([jobs.close(), mcp?.close(), browser?.close(), agent.waitForIdle(), goalRun]);
    await coding?.close();
    await pendingSave;
  }
  return {
    prompt, extensionCommands: coding?.commands ?? [],
    abort() {
      if (coding) void coding.abort();
      else agent.abort();
    },
    agent, local, persist, execute: jobs.execute, close, clear, planCommand,
    goalCommand: (text: string, busy: boolean) => goal.command(text, busy || agent.state.isStreaming, plan.active()),
    goalStatus: () => goal.snapshot() && goal.status(),
    pauseGoal: goal.pause, runGoal,
    coordinating: () => coordinator,
    planning: plan.active,
    canQueue: () => accepting !== undefined && !accepting.aborted,
    connectApprover(handler: Approver) { approve = handler; },
    cancelSummary() { summaryAgent?.abort(); },
  };
}

export type Runtime = Awaited<ReturnType<typeof openRuntime>>;
