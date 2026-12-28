import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { realpath } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import type { Command } from "commander";
import { createSession } from "../../packages/harness/index.js";
import { createJobs } from "../../packages/harness/jobs.js";
import { connect, type Settings } from "../../packages/harness/providers.js";
import { loadConfig } from "./config.js";
import { store } from "./projects.js";
import { resolveRoots, type Options } from "./runtime.js";

function profile(config: Settings) {
  return createHash("sha256").update(JSON.stringify([config.model, config.baseUrl])).digest("hex");
}

function entry() {
  if (!process.versions.bun) return [process.argv[1]];
  // A compiled Bun program's argv[1] points into its virtual filesystem.
  return /[\\/](?:~BUN|\$bunfs)[\\/]/i.test(process.argv[1]) ? [] : ["--no-env-file", process.argv[1]];
}

async function launch(goal: string, options: Options) {
  if (options.access && options.access !== "read" ||
      Object.keys(options).some(key => !["project", "worktree", "access"].includes(key))) {
    throw new Error("Background research accepts only --project, --worktree and --access read.");
  }
  const config = await loadConfig("print");
  if (!config) throw new Error("No provider configuration.");
  connect(config);
  const { roots, project } = await resolveRoots(options);
  const allowed = options.access === "read" ? roots : [];
  const task = await store.createTask(goal, undefined, project?.id, true);
  // No goal, provider credentials, or parent access flags on the child command line.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:HOME|USERPROFILE|PATH|SystemRoot|TEMP|TMP|TMPDIR|LANG|LOCALAPPDATA|APPDATA|NODE_EXTRA_CA_CERTS)$/i.test(name)));
  env.DOTS_BACKGROUND = JSON.stringify({ id: task.id, roots: allowed, profile: profile(config) });
  try {
    const child = spawn(process.execPath, [...entry(), "__research", task.id], {
      env, detached: true, stdio: "ignore", windowsHide: true,
    });
    await once(child, "spawn");
    child.unref();
  } catch (error) {
    await store.updateTask(task.id, "cancelled", "Could not launch the worker.");
    throw error;
  }
  console.log(JSON.stringify({ id: task.id, status: task.status, readOnlyRoots: allowed }));
}

async function worker(id: string) {
  const handoff = JSON.parse(process.env.DOTS_BACKGROUND ?? "null");
  delete process.env.DOTS_BACKGROUND;
  if (handoff?.id !== id || !Array.isArray(handoff.roots)) throw new Error("Missing background launch context.");
  const task = await store.task(id);
  if (!task.background || task.status !== "queued") throw new Error("Task is not queued for background work.");
  const roots: string[] = handoff.roots;
  const jobs = createJobs(store, async () => {
    const config = await loadConfig("print");
    if (!config || profile(config) !== handoff.profile) throw new Error("Background model configuration changed.");
    for (const path of roots) {
      if (await realpath(path) !== path) throw new Error("Background directory changed.");
    }
    return createSession(roots[0] ?? process.cwd(), [], config, roots.length ? { roots, mode: "read" } : undefined);
  });
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once("SIGTERM", cancel);
  process.once("SIGINT", cancel);
  async function monitor() {
    while (!stop.signal.aborted) {
      await delay(300);
      if (!stop.signal.aborted && !await store.pollBackground(id)) cancel();
    }
  }
  try {
    await Promise.all([jobs.execute(task.goal, stop.signal, task).finally(cancel), monitor()]);
  } finally {
    process.off("SIGTERM", cancel);
    process.off("SIGINT", cancel);
    await jobs.close();
  }
}

export function registerBackground(program: Command) {
  program.command("background <goal>").description("Start detached research with no files unless --access read is set")
    .action(goal => launch(goal, program.opts()));
  program.command("cancel <id>").description("Request cancellation of a background task")
    .action(async id => {
      const task = await store.cancelBackground(id);
      console.log(JSON.stringify({ id: task.id, cancelRequested: task.cancelRequested }));
    });
  program.command("__research <id>", { hidden: true }).action(worker);
}
