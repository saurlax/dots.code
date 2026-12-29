import type { Agent, AgentTool } from "@earendil-works/pi-agent-core";
import { createInitialSystemMessage, toToolDeclaration } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import { createSideSession } from "../harness/index.js";
import { createJobs } from "../harness/jobs.js";
import type { Store } from "../harness/store.js";

const coordinator = "Coordinator mode is active. Delegate independent research questions by default, " +
  "calling delegate in parallel for unrelated questions. Workers have read-only access. " +
  "Inspect their evidence, resolve conflicts and report one answer. Handle any authorized changes yourself.";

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

  const parameters = obj({ goal: str() });
  const delegate: AgentTool<typeof parameters> = {
    name: "delegate", label: "Delegate", parameters, replay: "never",
    description: "Ask a separate read-only agent to research a self-contained question. Include all necessary context.",
    async execute(_, { goal }, signal) {
      const task = await jobs.execute(goal, signal);
      return {
        content: [{ type: "text", text: JSON.stringify(task) }],
        details: { id: task.id },
        isError: task.status !== "completed",
      };
    },
  };

  async function local(command: string, notify: (text: string) => void) {
    if (command === "/subagents") {
      const tasks = sessionId
        ? (await store.tasks()).filter(task => task.sessionId === sessionId)
        : await Promise.all([...localIds].map(id => store.task(id)));
      return JSON.stringify(tasks.map(({ id, status, goal }) => ({ id, status, goal })));
    }
    const match = /^\/(task|subagents)(?:\s+([\s\S]*))?$/.exec(command);
    if (!match) return;
    const goal = match[2]?.trim();
    if (!goal) return "Usage: /" + match[1] + " <question>";
    void jobs.execute(goal).then(
      task => notify(task.status + " " + task.id + "\n" + (task.result ?? "")),
      error => notify(error.message),
    );
    return "Started read-only research: " + goal;
  }

  return { ...jobs, delegate, coordinator, local };
}
