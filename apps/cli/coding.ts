import type { Agent, AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { AgentSession, convertToLlm, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { connect, type Connection } from "../../packages/harness/providers.js";
import { bindTool } from "../../packages/harness/origin.js";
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
  const base = new Map(tools.map(tool => [tool.name, tool]));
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
    let enabled = new Set(session.getActiveToolNames().filter(name => base.has(name)));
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
    const extensionTools = session.getActiveToolNames().filter(name => !base.has(name));
    function configure(prompt: string, selected: AgentTool[]) {
      instructions = prompt;
      enabled = new Set(selected.map(tool => tool.name));
      session.setActiveToolsByName([...enabled, ...(planning() ? [] : extensionTools)]);
      for (const tool of agent.state.tools) {
        const original = base.get(tool.name);
        if (original) bindTool(tool, original);
      }
    }
    return {
      configure,
      commands: runner.getRegisteredCommands().map(c => ({ name: c.invocationName, description: c.description ?? "Pi extension" })),
      async prompt(text: string, expand: boolean, display?: (message: string) => void) {
        if (display) notify = display;
        await session.prompt(text, { expandPromptTemplates: expand });
      },
      reset(messages: AgentMessage[]) {
        manager.newSession();
        restore(messages);
      },
      abort: () => session.abort(),
      async close() {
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
