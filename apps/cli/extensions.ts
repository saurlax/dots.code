import type { Agent } from "@earendil-works/pi-agent-core";
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { Session } from "../../packages/harness/store.js";
import * as plan from "../../extensions/dots-plan/index.js";
import * as goal from "../../extensions/dots-goal/index.js";
import * as subagents from "../../extensions/dots-subagents/index.js";

const bundled = { "dots-plan": plan, "dots-goal": goal, "dots-subagents": subagents };
export const bundledNames = Object.keys(bundled);

export function createModes(disabled: Set<string>, saved?: Session) {
  return {
    goal: disabled.has("dots-goal") ? undefined : goal.createGoal(saved?.goal),
    plan: disabled.has("dots-plan") ? undefined : plan.createPlan(saved?.plan),
  };
}

type Notify = (message: string) => void;
type Run = (prompt: string, notify: Notify) => Promise<void>;
type Context = Pick<ExtensionCommandContext, "isIdle"> & {
  ui: Pick<ExtensionCommandContext["ui"], "notify">;
};
type Command<T> = {
  description: string;
  handler(args: string, ctx: Context & { dots: T & { submit(prompt: string): void } }): Promise<void>;
};

// Bundled factories only need Pi command registration. Keep their host services
// session-local and separate from installed extensions and their command contexts.
export function createCommands(agent: Agent, disabled: Set<string>) {
  const unavailable = new Map<string, string>();
  for (const [id, extension] of Object.entries(bundled)) {
    if (disabled.has(id)) for (const command of extension.commands) unavailable.set(command.name, id);
  }
  const entries = new Map<string, Command<unknown> & { run?: Run }>();
  function load<T>(factory: (pi: { registerCommand(name: string, command: Command<T>): void }) => void, services: T, run?: Run) {
    factory({
      registerCommand(name, command) {
        if (entries.has(name)) throw new Error("Duplicate extension command: " + name);
        entries.set(name, {
          description: command.description, run,
          handler: (args, ctx) => command.handler(args, { ...ctx, dots: { ...services, ...ctx.dots } }),
        });
      },
    });
  }
  const nameOf = (text: string) => text.split(/\s/, 1)[0].slice(1);
  return {
    loadGoal: (services: { goal: ReturnType<typeof goal.createGoal>; planning(): boolean; persist(): Promise<void> }, run: Run) =>
      load(goal.default, services, run),
    loadPlan: (services: { plan: ReturnType<typeof plan.createPlan>; configure(): void; persist(): Promise<void> }, run: Run) =>
      load(plan.default, services, run),
    loadWorkers: (services: subagents.Services) =>
      load(subagents.default, services),
    list: () => Array.from(entries, ([name, { description }]) => ({ name, description })),
    disabled: (text: string) => text.startsWith("/") && unavailable.get(nameOf(text)),
    has: (text: string) => text.startsWith("/") && entries.has(nameOf(text)),
    dispatch(text: string, busy: boolean, notify: Notify) {
      const name = nameOf(text);
      const command = entries.get(name);
      if (!command) throw new Error("Unknown extension command: " + name);
      let prompt: string | undefined;
      const done = command.handler(text.slice(name.length + 1).trim(), {
        ui: { notify }, isIdle: () => !busy && !agent.state.isStreaming,
        dots: { submit(value) { prompt = value; } },
      });
      const { run } = command;
      const input = prompt;
      // Bundled handlers submit synchronously so the TUI reserves the turn before yielding.
      if (run && input) return () => Promise.all([done, run(input, notify)]).then(() => {});
      return done;
    },
  };
}
