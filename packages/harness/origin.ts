import type { Agent, AgentTool } from "@earendil-works/pi-agent-core";

// Pi rebuilds its wrappers when extensions register tools. Resolve against the
// session's current registry before sharing host implementations with workers.
const resolvers = new WeakMap<Agent, () => AgentTool[]>();

export function bindTools(agent: Agent, resolve: () => AgentTool[]) {
  resolvers.set(agent, resolve);
}

export function originalTools(agent: Agent) {
  return resolvers.get(agent)?.() ?? agent.state.tools;
}
