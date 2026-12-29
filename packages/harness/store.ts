import { isGoalState, type GoalState } from "../../extensions/dots-goal/index.js";
import { isPlanState, type PlanState } from "../../extensions/dots-plan/index.js";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { AgentMessage } from "@earendil-works/pi-agent-core";

type Entry = { id: string; updatedAt: number };
export type Project = Entry & { name: string; roots: string[]; settings: Record<string, string> };
export type Session = Entry & {
  name: string;
  projectId?: string;
  cwd?: string;
  model?: string;
  mode?: "text" | "live";
  goal?: GoalState;
  plan?: PlanState;
  coordinator?: boolean;
  archived: boolean;
  messages: AgentMessage[];
};
export type Memory = Entry & { projectId?: string; text: string };
export type Task = Entry & {
  goal: string;
  projectId?: string;
  sessionId?: string;
  status: "queued" | "running" | "waiting" | "paused" | "completed" | "failed" | "cancelled";
  result?: string;
  background?: boolean;
  ownerPid?: number;
  cancelRequested?: boolean;
};
type Records = { project: Project; session: Session; task: Task; memory: Memory };
type SessionInput = Partial<Omit<Session, keyof Entry>> & { name: string };

const transitions: Record<Task["status"], Task["status"][]> = {
  queued: ["running", "cancelled"],
  running: ["waiting", "paused", "completed", "failed", "cancelled"],
  waiting: ["running", "failed", "cancelled"],
  paused: ["running", "cancelled"],
  failed: [], completed: [], cancelled: [],
};

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function activeBackground(task: Task) {
  return task.background && (task.status === "queued" || task.status === "running");
}

function expired(task: Task) {
  if (task.background) return activeBackground(task) && Date.now() - task.updatedAt > 30_000;
  return transitions[task.status].length > 0 && !!task.ownerPid && ownerGone(task.ownerPid);
}

function ownerGone(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

async function release(lock: string, marker?: string) {
  // Only unlink the observed owner's unique marker. A replacement lock is nonempty.
  try {
    if (marker) await unlink(join(lock, marker));
    await rmdir(lock);
  } catch (error) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes((error as NodeJS.ErrnoException).code!)) throw error;
  }
}

function required(text: string) {
  if (!text.trim()) throw new Error("Expected non-empty text.");
  return text.trim();
}

async function directory(path: string) {
  const canonical = await realpath(required(path));
  if (!(await stat(canonical)).isDirectory()) throw new Error("Expected a directory.");
  return canonical;
}

function serialize(key: string, value: unknown) {
  if (/^(?:.*[_-])?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|secret|token)$/i.test(key)) {
    return undefined;
  }
  if (typeof value !== "string") return value;
  return value
    .replace(/\bBearer\s+[^\s"']+/gi, "Bearer [redacted]")
    .replace(/(\b[\w-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[redacted]");
}

export class Store {
  private readonly dir: string;

  constructor(configDir = join(homedir(), ".dots")) {
    this.dir = join(configDir, "state");
  }

  private file(kind: keyof Records, id: string) {
    if (!uuid.test(id)) throw new Error("Invalid " + kind + " ID.");
    return join(this.dir, kind + "-" + id + ".json");
  }

  // Serialize read-modify-write operations across CLI processes. Never retry a published change.
  private async mutate<T>(run: () => Promise<T>): Promise<T> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.dir)).isDirectory()) throw new Error("Expected a local state directory.");
    const lock = join(this.dir, "write.lock");
    const marker = process.pid + "-" + randomUUID();
    // Publish a nonempty directory atomically so an interrupted setup never owns the lock.
    let held = lock + "." + marker;
    await mkdir(held, { mode: 0o700 });
    try {
      await writeFile(join(held, marker), "", { flag: "wx", mode: 0o600 });
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(held, lock);
          held = lock;
          break;
        } catch (error) {
          if (!["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code!)) throw error;
          if (attempt >= 100) throw new Error("State locked. Check the owner PID in " + lock);
          let owners: string[];
          try {
            if (!(await lstat(lock)).isDirectory()) throw new Error("Invalid state lock.");
            owners = await readdir(lock);
          } catch (cause) {
            if ((cause as NodeJS.ErrnoException).code === "ENOENT") continue;
            throw cause;
          }
          const [owner] = owners;
          if (owners.length > 1 || (owner && !uuid.test(owner.slice(owner.indexOf("-") + 1)))) {
            throw new Error("Invalid state lock owner.");
          }
          if (!owner || ownerGone(Number(owner.split("-")[0]))) {
            try {
              await release(lock, owner);
            } catch (cause) {
              // On Windows another reaper may still have the removed marker open.
              if (process.platform !== "win32" || (cause as NodeJS.ErrnoException).code !== "EPERM") throw cause;
              await delay(20);
            }
          } else await delay(20);
        }
      }
      return await run();
    } finally {
      await release(held, marker);
    }
  }

  private async save<K extends keyof Records>(kind: K, record: Records[K]): Promise<Records[K]> {
    const target = this.file(kind, record.id);
    const temp = target + "." + randomUUID();
    const saved = { ...record, updatedAt: Math.max(Date.now(), record.updatedAt + 1) };
    const data = JSON.stringify(saved, function (key, value) {
      if (this === saved && (key === "cwd" || key === "name")) return value;
      if ("roots" in saved && this === saved.roots) return value;
      return serialize(key, value);
    });
    await writeFile(temp, data, { flag: "wx", mode: 0o600 });
    try {
      await rename(temp, target);
    } catch (error) {
      await unlink(temp);
      throw error;
    }
    return JSON.parse(data);
  }

  private async get<K extends keyof Records>(kind: K, id: string): Promise<Records[K]> {
    const path = this.file(kind, id);
    if (!(await lstat(path)).isFile()) throw new Error("Expected a regular " + kind + " file.");
    const data = JSON.parse(await readFile(path, "utf8"));
    if (data?.id !== id || !Number.isFinite(data.updatedAt)) throw new Error("Invalid " + kind + " record.");
    if (kind === "session") {
      if (data.coordinator !== undefined && typeof data.coordinator !== "boolean") throw new Error("Invalid coordinator mode.");
      if (data.goal !== undefined && !isGoalState(data.goal)) throw new Error("Invalid session goal.");
      if (data.plan !== undefined && !isPlanState(data.plan)) throw new Error("Invalid session plan.");
      data.messages = data.messages.filter((m: AgentMessage) => m.role !== "system");
    }
    return data;
  }

  private async list<K extends keyof Records>(kind: K): Promise<Records[K][]> {
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const items: Records[K][] = [];
    for (const name of files) {
      if (!name.startsWith(kind + "-") || !name.endsWith(".json")) continue;
      try {
        items.push(await this.get(kind, name.slice(kind.length + 1, -5)));
      } catch (error) {
        // A concurrent delete can remove a record between readdir and get.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  projects() { return this.list("project"); }

  async project(key: string) {
    if (uuid.test(key)) return this.get("project", key);
    const found = (await this.projects()).find(p => p.name === key);
    if (!found) throw new Error("Project not found.");
    return found;
  }

  async matchingProjects(cwd: string) {
    const path = await directory(cwd);
    return (await this.projects()).filter(p => p.roots.some(root => {
      const name = relative(root, path);
      return !isAbsolute(name) && name.split(sep)[0] !== "..";
    }));
  }

  private async saveProject(project: Project) {
    project.name = required(project.name);
    if (uuid.test(project.name)) throw new Error("Project names cannot be IDs.");
    if ((await this.projects()).some(p => p.id !== project.id && p.name === project.name)) {
      throw new Error("Project name already exists.");
    }
    project.roots = [...new Set(await Promise.all(project.roots.map(directory)))];
    return this.save("project", project);
  }

  createProject(name: string, roots: string[] = []) {
    return this.mutate(() => this.saveProject({ id: randomUUID(), updatedAt: 0, name, roots, settings: {} }));
  }

  updateProject(key: string, patch: Partial<Omit<Project, keyof Entry>>, expectedUpdatedAt?: number) {
    return this.mutate(async () => {
      const current = await this.project(key);
      if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
        throw new Error("Project changed elsewhere. Reload before editing.");
      }
      return this.saveProject({ ...current, ...patch, id: current.id });
    });
  }

  deleteProject(key: string) {
    return this.mutate(async () => {
      const { id } = await this.project(key);
      if ((await this.sessions()).some(session => session.projectId === id) || (await this.memories(id)).length) {
        throw new Error("Project has saved sessions or memories. Remove them before deleting it.");
      }
      if ((await this.list("task")).some(t => t.projectId === id && transitions[t.status].length && !expired(t))) {
        throw new Error("Project has active tasks.");
      }
      await unlink(this.file("project", id));
    });
  }

  sessions() { return this.list("session"); }
  session(id: string) { return this.get("session", id); }

  private async saveSession(id: string, input: SessionInput, updatedAt = 0) {
    const { name, projectId, cwd, mode, model, archived = false, messages = [] } = input;
    if (projectId) await this.get("project", projectId);
    const transcript = messages.filter(m => m.role !== "system").map(message => {
      if (message.role === "toolResult") return { ...message, details: undefined };
      if (message.role === "assistant") return { ...message, diagnostics: undefined, errorMessage: undefined };
      return message;
    });
    return this.save("session", { id, updatedAt, name: required(name), projectId, cwd, mode, model,
      goal: input.goal, plan: input.plan, coordinator: input.coordinator, archived, messages: transcript });
  }

  createSession(input: SessionInput) {
    return this.mutate(() => this.saveSession(randomUUID(), input));
  }

  updateSession(id: string, patch: Partial<SessionInput>, expectedUpdatedAt?: number) {
    return this.mutate(async () => {
      const current = await this.session(id);
      if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
        throw new Error("Session changed elsewhere. Reload or save a separate session.");
      }
      return this.saveSession(id, { ...current, ...patch }, current.updatedAt);
    });
  }

  branchSession(id: string, name?: string, at?: number) {
    return this.mutate(async () => {
      const source = await this.session(id);
      const end = at ?? source.messages.length;
      if (!Number.isInteger(end) || end < 0 || end > source.messages.length || source.messages[end]?.role === "toolResult") {
        throw new Error("Branch at a complete message boundary.");
      }
      return this.saveSession(randomUUID(), { ...source, name: name ?? source.name + " (branch)",
        goal: undefined, plan: undefined, coordinator: undefined, archived: false, messages: source.messages.slice(0, end) });
    });
  }

  deleteSession(id: string) { return this.mutate(() => unlink(this.file("session", id))); }

  private async reconcile(task: Task) {
    if (!expired(task)) return task;
    return this.mutate(async () => {
      const current = await this.get("task", task.id);
      if (!expired(current)) return current;
      const status = !current.background && (current.status === "queued" || current.status === "paused")
        ? "cancelled" : "failed";
      return this.save("task", { ...current, status,
        result: (current.background ? "Background" : "Local") + " worker lost. Outcome unknown." });
    });
  }

  async tasks() {
    const tasks = await this.list("task");
    for (const [index, task] of tasks.entries()) tasks[index] = await this.reconcile(task);
    return tasks;
  }

  async task(id: string) { return this.reconcile(await this.get("task", id)); }

  cancelBackground(id: string) {
    return this.mutate(async () => {
      const task = await this.get("task", id);
      if (!activeBackground(task) || expired(task)) throw new Error("No active background task.");
      return this.save("task", { ...task, cancelRequested: true });
    });
  }

  async pollBackground(id: string) {
    const task = await this.task(id);
    if (!activeBackground(task) || task.cancelRequested) return false;
    if (Date.now() - task.updatedAt < 5000) return true;
    return this.mutate(async () => {
      const current = await this.get("task", id);
      if (!activeBackground(current) || current.cancelRequested || expired(current)) return false;
      await this.save("task", current);
      return true;
    });
  }

  createTask(goal: string, sessionId?: string, projectId?: string, background?: boolean) {
    return this.mutate(async () => {
      if (sessionId) {
        const session = await this.session(sessionId);
        projectId ??= session.projectId;
      }
      if (projectId) await this.get("project", projectId);
      return this.save("task", { id: randomUUID(), updatedAt: 0, goal: required(goal), sessionId, projectId,
        status: "queued", background, ownerPid: background ? undefined : process.pid });
    });
  }

  updateTask(id: string, status: Task["status"], result?: string) {
    return this.mutate(async () => {
      const task = await this.get("task", id);
      if (expired(task)) throw new Error("Task owner no longer active.");
      if (activeBackground(task) && task.cancelRequested) {
        return this.save("task", { ...task, status: "cancelled" });
      }
      if (!transitions[task.status].includes(status)) throw new Error("Invalid transition from " + task.status + " to " + status);
      return this.save("task", { ...task, status, result });
    });
  }

  async memories(projectId?: string) {
    return (await this.list("memory")).filter(m => m.projectId === projectId);
  }

  remember(text: string, projectId?: string) {
    return this.mutate(async () => {
      if (projectId) await this.get("project", projectId);
      return this.save("memory", { id: randomUUID(), updatedAt: 0, text: required(text), projectId });
    });
  }

  private async scopedMemory(id: string, projectId?: string) {
    const entry = await this.get("memory", id);
    if (entry.projectId !== projectId) throw new Error("Memory belongs to a different scope.");
    return entry;
  }

  editMemory(id: string, text: string, projectId?: string) {
    return this.mutate(async () => this.save("memory", { ...await this.scopedMemory(id, projectId), text: required(text) }));
  }

  forget(id: string, projectId?: string) {
    return this.mutate(async () => {
      await this.scopedMemory(id, projectId);
      await unlink(this.file("memory", id));
    });
  }
}
