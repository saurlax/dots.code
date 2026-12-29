import type { ExtensionCommandContext, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { AgentTool } from "@earendil-works/pi-agent-core";

export interface PlanState {
  objective: string;
  revision: number;
  draft?: string;
  approved: boolean;
}

export function isPlanState(value: unknown): value is PlanState {
  if (!value || typeof value !== "object") return false;
  const { objective, revision, draft, approved } = value as Partial<PlanState>;
  return typeof objective === "string" && typeof approved === "boolean" &&
    typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0 &&
    (draft === undefined ? !approved : typeof draft === "string" && !!draft.trim() && revision > 0);
}

const inspection = new Set(["read_file", "read", "glob", "search", "delegate"]);

export function createPlan(saved?: PlanState) {
  let state = saved;
  const active = () => !!state && !state.approved;

  function status() {
    if (!state) return "Plan mode off.";
    const heading = state.approved ? "Approved plan" : "Plan mode on (read-only)";
    const objective = state.objective ? "\nObjective: " + state.objective : "";
    if (!state.draft) return heading + objective + "\nSend a request to draft a plan.";
    return heading + objective + "\nRevision " + state.revision + "\n" + state.draft +
      (state.approved ? "" : "\nUse /plan approve to accept or send feedback to revise.");
  }

  function command(text: string): { message: string; prompt?: string } {
    const arg = text.slice("/plan".length).trim();
    if (arg === "status" || (!arg && active())) return { message: status() };
    if (arg === "off") {
      state = undefined;
      return { message: "Plan mode off. Existing tool grants apply." };
    }
    if (arg === "approve") {
      if (!state?.draft) return { message: "No draft to approve. Ask for a plan first." };
      if (state.approved) return { message: status() };
      state = { ...state, approved: true };
      return { message: "Approved plan revision " + state.revision + ". Existing tool grants apply. Send a request to proceed." };
    }
    state = { objective: arg, revision: 0, approved: false };
    if (arg) return { message: "Plan mode on (read-only).", prompt: arg };
    return { message: status() };
  }

  return {
    command, active,
    snapshot: () => state,
    instructions() {
      if (!state || state.approved) return "";
      return "Plan mode is read-only. Inspect the relevant evidence, ask questions if needed, and wait for approval before implementation. " +
        "For a complete proposal, wrap the entire response in <plan>...</plan>. Include intended changes, affected files, risks and verification steps. " +
        "Keep questions outside plan tags." + (state.objective ? "\nPlanning objective: " + JSON.stringify(state.objective) : "");
    },
    allows(tool: AgentTool, trusted: ReadonlySet<AgentTool>) {
      return !active() || (trusted.has(tool) && inspection.has(tool.name));
    },
    beginTurn() {
      // Feedback invalidates the previous draft even when the revision is interrupted.
      if (state?.draft && !state.approved) state = { ...state, draft: undefined };
    },
    capture(text: string) {
      if (!state || state.approved) return;
      const draft = /^<plan>([\s\S]*)<\/plan>$/.exec(text.trim())?.[1].trim();
      if (draft && !/<\/?plan>/.test(draft)) state = { ...state, revision: state.revision + 1, draft };
    },
  };
}

export const commands = [
  { name: "plan", description: "Draft a read-only plan: /plan [objective], status, approve or off" },
] as const;

type Context = Pick<ExtensionCommandContext, "isIdle"> & {
  ui: Pick<ExtensionCommandContext["ui"], "notify">;
  dots?: {
    plan: ReturnType<typeof createPlan>;
    configure(): void;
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
      if (!ctx.isIdle()) return ui.notify("Wait for the current response before changing plans.");
      const result = dots.plan.command("/plan " + args);
      dots.configure();
      ui.notify(result.message);
      if (result.prompt) dots.submit(result.prompt);
      else await dots.persist();
    },
  });
}

export default register satisfies ExtensionFactory;
