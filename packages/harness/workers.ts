import type { Agent } from "@earendil-works/pi-agent-core";
import { createInitialSystemMessage, toToolDeclaration } from "@earendil-works/pi-ai";
import { createDelegation } from "../../extensions/dots-subagents/index.js";
import { createSideSession } from "./index.js";
import { createJobs } from "./jobs.js";
import type { Store } from "./store.js";

export function createSubagents(
  agent: Agent, store: Store, baseInstructions: string, sessionId?: string, projectId?: string,
) {
  const localIds = new Set<string>();
  const jobs = createJobs(store, async () => {
    // Retain authorized snapshot tools and hooks while isolating the parent's conversation and modes.
    const child = createSideSession(agent);
    const instructions = baseInstructions + "\nYou are a read-only research worker. Return findings with supporting evidence.";
    child.state.messages = [createInitialSystemMessage(instructions, child.state.tools.map(toToolDeclaration))!];
    return child;
  }, sessionId, projectId, task => localIds.add(task.id));

  const delegation = createDelegation(jobs.execute, () => sessionId
    ? store.tasks().then(tasks => tasks.filter(task => task.sessionId === sessionId))
    : Promise.all([...localIds].map(id => store.task(id))));
  return { ...jobs, ...delegation };
}
