import type { Agent, AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { AgentSession, convertToLlm, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { connect, type Connection } from "../../packages/harness/providers.js";
import { bindTools } from "../../packages/harness/origin.js";
import { installedResources, packageDir } from "./packages.js";

export async function openCodingSession(
  agent: Agent, config: Connection, cwd: string, tools: AgentTool[],
  planning: () => boolean, restricted: boolean,
) {
  const resources = await installedResources();
  if (!Object.values(resources).some(paths => paths.length)) return;
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: false }, retry: { enabled: false },
  }, { projectTrusted: false });
  let instructions = agent.state.systemPrompt;
  let suspended: Set<string> | undefined;
  const base = new Map(tools.map(tool => [tool.name, tool]));
  let enabled = new Set(agent.state.tools.map(tool => tool.name));
  class SessionResources extends DefaultResourceLoader {
    override getSystemPrompt() { return instructions; }
  }
  const loader = new SessionResources({
    cwd, agentDir: packageDir(), settingsManager, ...resources,
    noContextFiles: true, noExtensions: true, noPromptTemplates: true, noSkills: true, noThemes: true,
    systemPrompt: instructions, appendSystemPrompt: [],
    extensionFactories: [pi => {
      pi.on("before_agent_start", event => {
        // The host grants file tools explicitly. Keep local absolute paths out of the default prompt.
        event.systemPromptOptions.cwd = ".";
        // Installed hooks run first and may add tools while preparing a plan.
        if (suspended) {
          for (const name of pi.getActiveTools()) if (!base.has(name)) suspended.add(name);
          pi.setActiveTools([...enabled]);
          event.systemPromptOptions.selectedTools = [...enabled];
        }
      });
      pi.on("tool_call", event => {
        if (event.parentToolCallId && (restricted || planning())) {
          return { block: true, reason: "Nested extension calls require unrestricted direct dispatch." };
        }
      });
    }],
  });
  await loader.reload();
  if (loader.getExtensions().errors.length) throw new Error("Failed to load an installed extension. Check dots list.");
  const manager = SessionManager.inMemory(cwd);
  function restore(messages: AgentMessage[]) {
    for (const message of convertToLlm(messages)) {
      // Pi updates the preamble by section. A plain system message would survive later mode changes.
      manager.appendMessage(message.role === "system" && typeof message.content === "string" && message.content
        ? { ...message, content: "", sections: { preamble: message.content } }
        : message);
    }
    agent.state.messages = manager.buildSessionContext().messages;
  }
  restore(agent.state.messages);
  const { provider, model, apiKey } = connect(config);
  const models = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false, allowModelNetwork: false,
  });
  const hostBefore = agent.beforeToolCall;
  const hostAfter = agent.afterToolCall;
  let instance: AgentSession | undefined;
  try {
    models.registerNativeProvider(provider);
    await models.setRuntimeApiKey(model.provider, apiKey);
    agent.convertToLlm = convertToLlm;
    const session = new AgentSession({
      agent, cwd, sessionManager: manager, modelRuntime: models, settingsManager,
      resourceLoader: loader, baseToolsOverride: Object.fromEntries(base),
      initialActiveToolNames: agent.state.tools.map(tool => tool.name),
    });
    instance = session;
    const runner = session.extensionRunner;
    const before = agent.beforeToolCall;
    const after = agent.afterToolCall;
    function checkNames() {
      if (runner.getAllRegisteredTools().some(({ definition }) => base.has(definition.name))) {
        throw new Error("An installed extension conflicts with a dots.code tool.");
      }
    }
    agent.beforeToolCall = async (call, signal) => {
      checkNames();
      const name = call.toolCall.name;
      if ((base.has(name) || planning()) && !enabled.has(name)) {
        return { block: true, reason: "Tool disabled in this mode." };
      }
      const decision = await before?.(call, signal);
      if (decision?.block) return decision;
      return await hostBefore?.(call, signal) ?? decision;
    };
    agent.afterToolCall = async (call, signal) => {
      const changes = await after?.(call, signal);
      if (!hostAfter) return changes;
      const custom = await hostAfter({ ...call, result: { ...call.result, ...changes } }, signal);
      return { ...changes, ...custom };
    };
    let notify = (message: string) => console.error(message);

    await session.bindExtensions({
      uiContext: { ...runner.getUIContext(), notify: message => notify(message) },
      mode: "print", onError: error => notify("Extension failed during " + error.event),
    });
    checkNames();
    bindTools(agent, () => {
      checkNames();
      return agent.state.tools.map(tool => base.get(tool.name) ?? tool);
    });
    function configure(prompt: string, selected: AgentTool[]) {
      instructions = prompt;
      enabled = new Set(selected.map(tool => tool.name));
      const extensionTools = suspended ?? new Set<string>();
      for (const name of session.getActiveToolNames()) if (!base.has(name)) extensionTools.add(name);
      suspended = planning() ? extensionTools : undefined;
      session.setActiveToolsByName([...enabled, ...(suspended ? [] : extensionTools)]);
    }

    // An abort can arrive while Pi is still resolving input hooks or credentials,
    // before an agent run and its AbortSignal exist.
    let pending: Promise<void> | undefined;
    let cancelled = false;
    const prepare = agent.prepareRequest;
    agent.prepareRequest = (request, signal) => {
      if (cancelled) agent.abort();
      signal?.throwIfAborted();
      return prepare?.(request, signal);
    };
    function abort() {
      if (pending) cancelled = true;
      return session.abort();
    }
    return {
      configure,
      commands: runner.getRegisteredCommands().map(c => ({ name: c.invocationName, description: c.description ?? "Pi extension" })),
      async prompt(text: string, expand: boolean, display?: (message: string) => void) {
        if (display) notify = display;
        if (pending) throw new Error("A prompt is already in progress.");
        cancelled = false;
        pending = session.prompt(text, { expandPromptTemplates: expand });
        try {
          await pending;
        } finally {
          pending = undefined;
          cancelled = false;
        }
      },
      reset(messages: AgentMessage[]) {
        manager.newSession();
        restore(messages);
      },
      abort,
      async close() {
        if (pending) await Promise.allSettled([abort(), pending]);
        await session.waitForIdle();
        try {
          await runner.emit({ type: "session_shutdown", reason: "quit" });
        } finally {
          session.dispose();
          await models.dispose();
        }
      },
    };
  } catch (error) {
    instance?.dispose();
    await models.dispose();
    throw error;
  }
}
