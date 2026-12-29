import type { AgentTool } from "@earendil-works/pi-agent-core";

// Pi wraps registered tools. Preserve object identity for read-only workers and PTC.
const originals = new WeakMap<AgentTool, AgentTool>();

export function bindTool(wrapper: AgentTool, original: AgentTool) {
  originals.set(wrapper, original);
}

export function originalTool(tool: AgentTool) {
  return originals.get(tool) ?? tool;
}
