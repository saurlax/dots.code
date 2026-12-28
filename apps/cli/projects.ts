import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { Command } from "commander";
import { Store } from "../../packages/harness/store.js";

export const store = new Store();

function print(value: unknown) {
  console.log(JSON.stringify(value, null, 2));
}

function gitOptions() {
  return { env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))) };
}

export async function checkout(root: string, path: string) {
  const target = await realpath(path);
  const { stdout } = await promisify(execFile)("git", ["-C", root, "worktree", "list", "--porcelain", "-z"], gitOptions());
  for (const field of stdout.split("\0")) {
    if (field.startsWith("worktree ") && await realpath(field.slice(9)).catch(() => null) === target) return target;
  }
  throw new Error("Expected an existing worktree of the primary repository.");
}

export function registerProjects(program: Command) {
  const project = program.command("project").description("Manage projects and attached directories");
  project.command("list").action(async () => print(await store.projects()));
  project.command("match").description("Show projects containing the current directory")
    .action(async () => print(await store.matchingProjects(process.cwd())));
  project.command("show <project>").action(async id => print(await store.project(id)));
  project.command("create <name> [directories...]").action(async (name, roots) => print(await store.createProject(name, roots)));
  project.command("rename <project> <name>").action(async (id, name) => print(await store.updateProject(id, { name })));
  project.command("delete <project>").description("Remove the project registration and keep its files")
    .action(async id => { await store.deleteProject(id); });
  for (const operation of ["attach", "detach", "primary"]) {
    project.command(operation + " <project> <directory>").action(async (id, directory) => {
      const p = await store.project(id);
      const path = operation === "detach" ? resolve(directory) : await realpath(directory);
      const others = p.roots.filter(root => root !== path);
      if (operation !== "attach" && others.length === p.roots.length) throw new Error("Directory is not attached.");
      if (operation === "detach" && p.roots[0] === path && others.length) throw new Error("Choose another primary directory first.");
      const roots = operation === "attach" ? [...p.roots, path] : operation === "primary" ? [path, ...others] : others;
      print(await store.updateProject(p.id, { roots }, p.updatedAt));
    });
  }
  project.command("set <project> <key> <value>").description("Set a project preference")
    .action(async (id, key, value) => {
      const p = await store.project(id);
      print(await store.updateProject(p.id, { settings: { ...p.settings, [key]: value } }, p.updatedAt));
    });
  project.command("worktree <project> <directory>").description("Create a detached worktree at HEAD for the primary repository")
    .action(async (id, path) => {
      const [root] = (await store.project(id)).roots;
      if (!root) throw new Error("Attach a Git repository first.");
      const target = resolve(path);
      await promisify(execFile)("git", ["-C", root, "worktree", "add", "--detach", "--", target, "HEAD"], gitOptions());
      print({ worktree: target });
    });

  const sessions = program.command("sessions").description("Manage saved conversations");
  sessions.command("list", { isDefault: true }).action(async () => print((await store.sessions()).map(
    ({ id, name, archived, projectId, updatedAt }) => ({ id, name, archived, projectId, updatedAt }))));
  sessions.command("show <id>").action(async id => print(await store.session(id)));
  sessions.command("attach <id> <project>").description("Associate an independent conversation with a project")
    .action(async (id, key) => {
      const session = await store.session(id);
      if (session.projectId) throw new Error("This session already belongs to a project.");
      const p = await store.project(key);
      await store.updateSession(id, { projectId: p.id, cwd: p.roots[0] }, session.updatedAt);
    });
  sessions.command("rename <id> <name>").action(async (id, name) => { await store.updateSession(id, { name }); });
  sessions.command("branch <id> [name]").action(async (id, name) => print({ id: (await store.branchSession(id, name)).id }));
  for (const action of ["archive", "unarchive"]) {
    sessions.command(action + " <id>").action(async id => { await store.updateSession(id, { archived: action === "archive" }); });
  }
  sessions.command("delete <id>").action(async id => { await store.deleteSession(id); });

  const memory = program.command("memory").description("Manage personal or project memories");
  async function scope() {
    const id = program.opts().project;
    return id ? (await store.project(id)).id : undefined;
  }
  memory.command("list", { isDefault: true }).action(async () => print(await store.memories(await scope())));
  memory.command("add <text>").action(async text => print(await store.remember(text, await scope())));
  memory.command("edit <id> <text>").action(async (id, text) => { await store.editMemory(id, text, await scope()); });
  memory.command("forget <id>").action(async id => { await store.forget(id, await scope()); });
  program.command("tasks [id]").description("Show tasks or inspect a result")
    .action(async id => print(id ? await store.task(id) : await store.tasks()));
}
