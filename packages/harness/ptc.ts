import { originalTools } from "./origin.js";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { type Agent, type AgentTool, runToolCall } from "@earendil-works/pi-agent-core";
import type { NestedToolCallRecord, ToolCall } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";

const parameters = obj({ code: str() });
// Bun bundles the two executable entrypoints relative to their common root.
const entry = import.meta.url.endsWith("/ptc.ts") ? "./ptc-worker.ts"
  : import.meta.url.endsWith("/ptc.js") ? "./ptc-worker.js" : "./packages/harness/ptc-worker.js";

export function programTool(allowed: AgentTool<any>[], session: () => Agent): AgentTool<typeof parameters> & { reset(): void } {
  const tools = new Map(allowed.map(tool => [tool.name, tool]));
  let storage = "{}";
  return {
    name: "run_code", executionMode: "sequential", label: "Run program", parameters,
    reset() { storage = "{}"; },
    description: "Run an async JavaScript body in QuickJS. Return JSON. Use await tools.NAME(args) for text, " +
      "store(key, value) and load(key) for session data. Up to 32 calls. Tools: " + [...tools.keys()].join(", "),
    async execute(id, { code }, signal, update) {
      signal?.throwIfAborted();
      const deadline = Date.now() + 5000;
      const timeout = AbortSignal.timeout(5000);
      signal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const worker = new Worker(new URL(entry, import.meta.url), {
        workerData: { code, storage, names: [...tools.keys()], deadline }, env: {}, execArgv: [],
      });
      const agent = session();
      const calls: NestedToolCallRecord[] = [];
      let terminate = false;
      const assistantMessage = agent.state.messages.findLast(m => m.role === "assistant");
      try {
        while (true) {
          const [message] = await once(worker, "message", { signal });
          if (message.error !== undefined) throw new Error(message.error);
          if (message.text !== undefined) {
            storage = message.storage;
            return { content: [{ type: "text", text: message.text }], details: { calls }, terminate };
          }
          const { batch } = message;
          if (!Array.isArray(batch) || calls.length + batch.length > 32) throw new Error("Invalid or excessive tool calls.");
          async function invoke({ name, args }: { name: string; args: ToolCall["arguments"] }) {
            if (!assistantMessage) throw new Error("Missing assistant message for program tool call.");
            const call: NestedToolCallRecord = {
              id: id + "-" + (calls.length + 1), name, status: "unfinished", durationMs: 0,
              argumentsBytes: Buffer.byteLength(JSON.stringify(args ?? {})),
            };
            calls.push(call);
            update?.({ content: [{ type: "text", text: name }], details: { calls } });
            const originals = originalTools(agent);
            const active = agent.state.tools.filter((tool, i) => tools.get(tool.name) === originals[i]);
            const outcome = await runToolCall({ type: "toolCall", id: call.id, name, arguments: args }, {
              assistantMessage, tools: active, context: { messages: agent.state.messages, tools: active }, signal,
              beforeToolCall: agent.beforeToolCall, afterToolCall: agent.afterToolCall,
            });
            call.durationMs = outcome.durationMs ?? 0;
            if (!signal?.aborted || !outcome.isError) call.status = outcome.isError ? "error" : "ok";
            if (outcome.result.terminate) terminate = true;
            const text = outcome.result.content.map(c => c.type === "text" ? c.text : "").join("\n");
            return outcome.isError ? { error: text } : { value: text };
          }
          const replies = [];
          const readOnly = new Set(["read", "read_file", "glob", "search"]);
          for (let i = 0; i < batch.length;) {
            if (terminate) throw new Error("Tool requested termination.");
            signal?.throwIfAborted();
            if (Date.now() > deadline) throw new Error("Program timed out.");
            const start = i;
            while (i < batch.length && readOnly.has(batch[i].name)) i++;
            if (i === start) replies.push(await invoke(batch[i++]));
            else replies.push(...await Promise.all(batch.slice(start, i).map(invoke)));
          }
          if (terminate) throw new Error(replies.find(r => r.error)?.error ?? "Tool requested termination.");
          worker.postMessage(replies);
        }
      } catch (error) {
        if (!calls.length) throw error;
        const text = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text }], details: { calls }, isError: true, terminate };
      } finally {
        await worker.terminate();
      }
    },
  };
}
