import type { ExtensionCommandContext, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { Agent } from "@earendil-works/pi-agent-core";

export interface GoalState {
  objective: string;
  revision: number;
  status: "active" | "paused" | "blocked" | "completed";
  rounds: number;
  limit: number;
  detail: string;
}

const maxRounds = 20;
const usage = "Usage: /goal [--rounds 1-20] <objective> | status | pause | edit <objective> | resume [--rounds N] | clear";

export function isGoalState(value: unknown): value is GoalState {
  if (!value || typeof value !== "object") return false;
  const g = value as Partial<GoalState>;
  return typeof g.objective === "string" && !!g.objective.trim() && typeof g.detail === "string" &&
    (g.status === "active" || g.status === "paused" || g.status === "blocked" || g.status === "completed") &&
    typeof g.revision === "number" && Number.isSafeInteger(g.revision) && g.revision >= 1 &&
    typeof g.limit === "number" && Number.isInteger(g.limit) && g.limit >= 1 && g.limit <= maxRounds &&
    typeof g.rounds === "number" && Number.isInteger(g.rounds) && g.rounds >= 0 && g.rounds <= g.limit;
}

function instruction(goal: GoalState) {
  return "Goal (revision " + goal.revision + ", round " + (goal.rounds + 1) + "/" + goal.limit + "): " + goal.objective +
    "\nContinue from the existing evidence. Respect permissions and do not repeat completed actions. " +
    "End with GOAL_COMPLETE: <specific evidence> only when every requirement is met, " +
    "or GOAL_BLOCKED: <reason> if input, permission or an external dependency is needed. " +
    "Otherwise summarize progress and the next step.";
}

export function createGoal(saved?: GoalState) {
  let goal = saved && { ...saved };
  let running = false;
  pause("Restored session. Use /goal resume to continue.");

  function status() {
    if (!goal) return "No goal. Use /goal <objective>.";
    return "Goal " + goal.status + " (revision " + goal.revision + ", " + goal.rounds + "/" + goal.limit +
      " rounds): " + goal.objective + (goal.detail ? "\n" + goal.detail : "");
  }

  function pause(reason = "Paused by user.") {
    if (goal?.status === "active") {
      goal.status = "paused";
      goal.detail = reason;
    }
  }

  function clear() {
    goal = undefined;
  }

  function command(text: string, busy: boolean, planning = false): { message: string; prompt?: string } {
    const args = text.slice("/goal".length).trim();
    if (!args || args === "status") return { message: status() };
    if (args === "clear") {
      clear();
      return { message: "Goal cleared." };
    }
    if (args === "pause") {
      pause();
      return { message: status() };
    }
    if (busy || running || goal?.status === "active") return { message: "Wait for the current request to finish." };

    if (/^edit(?:\s|$)/.test(args)) {
      const objective = args.slice(4).trim();
      if (!objective || !goal) return { message: goal ? usage : status() };
      goal = { ...goal, objective, revision: goal.revision + 1, status: "paused", detail: "Edited. Use /goal resume." };
      return { message: status() };
    }

    if (planning) return { message: "Approve the plan or use /plan off before starting or resuming a goal." };
    const resume = /^resume(?:\s|$)/.test(args);
    const rest = resume ? args.slice(6).trim() : args;
    const option = /^--rounds\s+(\d+)(?:\s|$)/.exec(rest);
    const limit = option ? Number(option[1]) : undefined;
    const objective = rest.slice(option?.[0].length ?? 0).trim();
    if ((limit !== undefined && (limit < 1 || limit > maxRounds)) || objective.startsWith("--") ||
        (resume ? objective : !objective)) return { message: usage };

    if (resume) {
      if (!goal || goal.status === "completed") return { message: status() };
      if ((limit ?? goal.limit) <= goal.rounds) {
        return { message: goal.rounds === maxRounds ? "Round limit reached. Clear the goal to start again." :
          "Set a higher total limit with /goal resume --rounds N." };
      }
      goal = { ...goal, limit: limit ?? goal.limit, status: "active", detail: "" };
    } else {
      if (goal) return { message: "Use /goal edit <objective> or /goal clear before replacing this goal." };
      goal = { objective, revision: 1, status: "active", rounds: 0, limit: limit ?? 3, detail: "" };
    }
    return { message: status(), prompt: instruction(goal) };
  }

  async function run(
    agent: Agent, prompt: string, notify: (message: string) => void,
    send: (prompt: string) => Promise<void> = text => agent.prompt(text),
  ) {
    const current = goal;
    if (!current || current.status !== "active" || running || prompt !== instruction(current)) return;
    running = true;
    let previous: string | undefined;
    try {
      while (goal === current && current.status === "active") {
        const start = agent.state.messages.length;
        current.rounds++;
        // Pi drains steering and follow-ups before prompt resolves, including awaited agent_end listeners.
        await send(prompt);
        if (goal !== current || current.status !== "active") return;
        const messages = agent.state.messages.slice(start);
        const last = messages.at(-1);
        if (agent.hasQueuedMessages() || messages.filter(m => m.role === "user").length !== 1) {
          pause("New user input. Review it before resuming.");
          break;
        }
        if (last?.role !== "assistant" || last.stopReason !== "stop") {
          pause("Interrupted or incomplete response.");
          break;
        }
        const text = last.content.map(part => part.type === "text" ? part.text : "").join("").trim();
        const marker = /^GOAL_(COMPLETE|BLOCKED):[ \t]*(\S.*)$/.exec(text.split("\n").at(-1)!);
        if (marker && !/^<.*>$/.test(marker[2])) {
          current.status = marker[1] === "COMPLETE" ? "completed" : "blocked";
          current.detail = marker[2];
          break;
        }
        if (!text || text === previous) {
          pause("No new progress reported.");
          break;
        }
        if (current.rounds >= current.limit) {
          pause("Round limit reached.");
          break;
        }
        previous = text;
        prompt = instruction(current);
      }
      notify(status());
    } finally {
      pause("Goal interrupted.");
      running = false;
    }
  }

  return { command, run, pause, clear, status, snapshot: () => goal && { ...goal } };
}

export const commands = [
  { name: "goal", description: "Run /goal <objective> or use status, pause, edit, resume or clear" },
] as const;

type Context = Pick<ExtensionCommandContext, "isIdle"> & {
  ui: Pick<ExtensionCommandContext["ui"], "notify">;
  dots?: {
    goal: ReturnType<typeof createGoal>;
    planning(): boolean;
    persist(): Promise<void>;
    submit(prompt: string): void;
  };
};

type Command = { description: string; handler(args: string, ctx: Context): Promise<void> };

function register(pi: { registerCommand(name: string, command: Command): void }) {
  const [{ name, description }] = commands;
  pi.registerCommand(name, {
    description,
    async handler(args, ctx) {
      const { dots, ui } = ctx;
      if (!dots) return ui.notify("This extension requires the dots.code host.", "error");
      const result = dots.goal.command("/goal " + args, !ctx.isIdle(), dots.planning());
      ui.notify(result.message);
      if (result.prompt) dots.submit(result.prompt);
      else await dots.persist();
    },
  });
}

export default register satisfies ExtensionFactory;
