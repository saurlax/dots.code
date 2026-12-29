import type { Agent } from "@earendil-works/pi-agent-core";
import type { Store, Task } from "./store.js";

type Control = {
  cancel: AbortController;
  signal: AbortSignal;
  gate?: PromiseWithResolvers<void>;
};

const readable = new Set(["read_file", "read", "glob", "search"]);

export function createJobs(
  store: Store, createWorker: () => Promise<Agent>, sessionId?: string, projectId?: string,
  onCreated?: (task: Task) => void,
) {
  const stopped = new AbortController();
  const workers = new Map<string, Control>();
  const running = new Set<Promise<Task>>();

  async function research(goal: string, parent?: AbortSignal, queued?: Task) {
    const task = queued ?? await store.createTask(goal, sessionId, projectId);
    onCreated?.(task);
    const cancel = new AbortController();
    const signals = [stopped.signal, cancel.signal];
    if (parent) signals.push(parent);
    const signal = AbortSignal.any(signals);
    if (signal.aborted) return store.updateTask(task.id, "cancelled");

    const job: Control = { cancel, signal };
    workers.set(task.id, job);
    let child: Agent | undefined;
    const abort = () => {
      job.gate?.resolve();
      child?.abort();
    };
    signal.addEventListener("abort", abort, { once: true });
    let unsubscribe: (() => void) | undefined;
    try {
      const started = await store.updateTask(task.id, "running");
      if (started.status !== "running") return started;
      if (signal.aborted) return store.updateTask(task.id, "cancelled");
      try {
        child = await createWorker();
        if (child.state.tools.some(tool => !readable.has(tool.name))) throw new Error("Research requires read-only tools.");
        // Pi awaits listeners. Hold only complete messages and turn boundaries, never a partial stream.
        unsubscribe = child.subscribe(async event => {
          if (event.type !== "turn_start" && event.type !== "message_end" && event.type !== "turn_end") return;
          while (job.gate && !signal.aborted) {
            const gate = job.gate;
            await store.updateTask(task.id, "paused");
            await gate.promise;
            if (!signal.aborted) await store.updateTask(task.id, "running");
          }
        });
        if (!signal.aborted) await child.prompt(goal);
      } catch (error) {
        if (signal.aborted) return store.updateTask(task.id, "cancelled");
        await store.updateTask(task.id, "failed", "Research worker failed.");
        throw error;
      }
      const last = child.state.messages.at(-1);
      if (signal.aborted || (last?.role === "assistant" && last.stopReason === "aborted")) {
        return store.updateTask(task.id, "cancelled");
      }
      const result = last?.role === "assistant" && last.stopReason === "stop"
        ? last.content.map(part => part.type === "text" ? part.text : "").join("").trim() : "";
      if (!result) return store.updateTask(task.id, "failed", "Worker returned no complete answer.");
      return store.updateTask(task.id, "completed", result);
    } finally {
      unsubscribe?.();
      signal.removeEventListener("abort", abort);
      workers.delete(task.id);
    }
  }

  function execute(goal: string, parent?: AbortSignal, queued?: Task) {
    if (stopped.signal.aborted) return Promise.reject(new Error("Task manager closed."));
    const job = research(goal, parent, queued);
    running.add(job);
    return job.finally(() => running.delete(job));
  }

  function pause(id: string) {
    const job = workers.get(id);
    if (!job || job.signal.aborted || job.gate) return false;
    job.gate = Promise.withResolvers<void>();
    return true;
  }

  function resume(id: string) {
    const job = workers.get(id);
    if (!job?.gate || job.signal.aborted) return false;
    job.gate.resolve();
    job.gate = undefined;
    return true;
  }

  function cancel(id: string) {
    const job = workers.get(id);
    if (!job || job.signal.aborted) return false;
    job.cancel.abort();
    return true;
  }

  async function close() {
    stopped.abort();
    await Promise.allSettled(running);
  }

  return { execute, pause, resume, cancel, close };
}
