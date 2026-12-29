import type { ExtensionCommandContext, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, str } from "@earendil-works/pi-schema";

type Task = { id: string; status: string; goal: string; result?: string };

const coordinator = "Coordinator mode is active. Delegate independent research questions by default, " +
  "calling delegate in parallel for unrelated questions. Workers have read-only access. " +
  "Inspect their evidence, resolve conflicts and report one answer. Handle any authorized changes yourself.";

export function createDelegation(
  execute: (goal: string, signal?: AbortSignal) => Promise<Task>, list: () => Promise<Task[]>,
) {
  const parameters = obj({ goal: str() });
  const delegate: AgentTool<typeof parameters> = {
    name: "delegate", label: "Delegate", parameters, replay: "never",
    description: "Ask a separate read-only agent to research a self-contained question. Include all necessary context.",
    async execute(_, { goal }, signal) {
      const task = await execute(goal, signal);
      return {
        content: [{ type: "text", text: JSON.stringify(task) }],
        details: { id: task.id },
        isError: task.status !== "completed",
      };
    },
  };

  async function local(command: string, notify: (text: string) => void) {
    if (command === "/subagents") {
      const tasks = await list();
      return JSON.stringify(tasks.map(({ id, status, goal }) => ({ id, status, goal })));
    }
    const match = /^\/(task|subagents)(?:\s+([\s\S]*))?$/.exec(command);
    if (!match) return;
    const goal = match[2]?.trim();
    if (!goal) return "Usage: /" + match[1] + " <question>";
    void execute(goal).then(
      task => notify(task.status + " " + task.id + "\n" + (task.result ?? "")),
      error => notify(error.message),
    );
    return "Started read-only research: " + goal;
  }

  return { delegate, coordinator, local };
}

export const commands = [
  { name: "coordinator", description: "Toggle read-only delegation with /coordinator [on|off|status]" },
  { name: "subagents", description: "List session workers or start read-only research with /subagents <question>" },
  { name: "task", description: "Start read-only research with /task <question>" },
  { name: "cancel", description: "Stop a local task with /cancel <id>" },
  { name: "pause", description: "Pause a local task with /pause <id>" },
  { name: "resume", description: "Continue a paused task with /resume <id>" },
] as const;

export type Services = {
  jobs: ReturnType<typeof createDelegation> & Record<"cancel" | "pause" | "resume", (id: string) => boolean>;
  coordinating(): boolean;
  setCoordinator(enabled: boolean): Promise<void>;
  delegateConflict: boolean;
};

type Context = Pick<ExtensionCommandContext, "isIdle"> & {
  ui: Pick<ExtensionCommandContext["ui"], "notify">;
  dots?: Services;
};

type Command = { description: string; handler(args: string, ctx: Context): Promise<void> };

function register(pi: { registerCommand(name: string, command: Command): void }) {
  for (const { name, description } of commands) {
    pi.registerCommand(name, {
      description,
      async handler(args, ctx) {
        const { dots, ui } = ctx;
        if (!dots) return ui.notify("This extension requires the dots.code host.", "error");
        if (name === "coordinator") {
          if (!["", "status", "on", "off"].includes(args)) return ui.notify("Usage: /coordinator [on|off|status]");
          const current = dots.coordinating();
          const next = args === "status" ? current : args ? args === "on" : !current;
          if (next !== current) {
            if (!ctx.isIdle()) return ui.notify("Wait for the current response before switching coordinator mode.");
            if (next && dots.delegateConflict) return ui.notify("A tool named delegate is already registered.");
            await dots.setCoordinator(next);
          }
          return ui.notify(next ? "Coordinator mode on (read-only workers)." : "Coordinator mode off.");
        }
        if (name === "task" || name === "subagents") {
          const result = await dots.jobs.local("/" + name + (args ? " " + args : ""), message => ui.notify(message));
          return ui.notify(result!);
        }
        const ok = dots.jobs[name](args);
        ui.notify(ok ? "Task " + name + " requested." : "No matching task in the required state.");
      },
    });
  }
}

export default register satisfies ExtensionFactory;
