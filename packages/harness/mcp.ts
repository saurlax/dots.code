import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { int, map, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import pkg from "../../package.json" with { type: "json" };

const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
type Server = { command: string; args?: string[] };
type ListedTool = { name: string; description?: string; inputSchema: { type: string } };
const maxText = 65536;

function bounded(text: string) {
  return text.length <= maxText ? text : text.slice(0, maxText - 12) + "\n[truncated]";
}

function discover(tools: AgentTool[]): AgentTool<any>[] {
  const catalog = tools.map(({ name, description, parameters }) => ({ name, description, parameters }));
  if (tools.length <= 16 && Buffer.byteLength(JSON.stringify(catalog)) <= 32768) return tools;
  const names = new Map(tools.map(tool => [tool.name, tool]));
  return [
    {
      name: "tool_search", label: "Search MCP tools",
      description: "Find MCP tools by name or description. Use an empty query to list all. Pass nextOffset as offset for more.",
      parameters: obj({ query: str(), offset: opt(int({ minimum: 0 })) }),
      async execute(_, { query, offset = 0 }) {
        const terms = query.toLowerCase().split(/\s+/);
        const matches = catalog.filter(item => {
          const text = (item.name + " " + item.description).toLowerCase();
          return terms.every((term: string) => text.includes(term));
        });
        const page = matches.slice(offset, offset + 5);
        const encode = () => JSON.stringify({ tools: page,
          nextOffset: offset + page.length < matches.length ? offset + page.length : undefined });
        while (page.length > 1 && encode().length > maxText) page.pop();
        let text = encode();
        if (text.length > maxText) text = JSON.stringify({
          tools: [], error: "Schema too large for discovery: " + page[0].name.slice(0, 256),
          nextOffset: offset + 1 < matches.length ? offset + 1 : undefined,
        });
        return { content: [{ type: "text", text }], details: { total: matches.length } };
      },
    },
    {
      name: "mcp_invoke", label: "Invoke MCP tool",
      description: "Call a tool returned by tool_search using its exact name and arguments matching its parameters.",
      parameters: obj({ name: str(), arguments: map(unknown()) }),
      async execute(id, { name, arguments: args }, signal, update) {
        const tool = names.get(name);
        if (!tool) throw new Error("Unknown MCP tool.");
        const params = validateToolArguments(tool, { id, name, type: "toolCall", arguments: args });
        return tool.execute(id, params, signal, update);
      },
    },
  ];
}

function connect(server: Server, cwd: string) {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "SystemRoot", "PATHEXT", "TMP", "TEMP", "TMPDIR", "LANG"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = spawn(server.command, server.args ?? [], {
    cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: child.stdout });
  let sequence = 0;
  let failure: Error | undefined;
  const pending = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void }>();
  function disconnect(error: Error) {
    failure ??= error;
    for (const request of pending.values()) request.reject(failure);
    pending.clear();
  }
  const exited = new Promise<void>(done => child.once("close", () => done()));
  child.on("error", disconnect);
  child.stdin.on("error", disconnect);
  child.stdout.on("error", disconnect);
  lines.on("close", () => disconnect(new Error("MCP server disconnected.")));
  function send(message: object) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  }
  lines.on("line", line => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return disconnect(new Error("Invalid MCP response."));
    }
    if (message?.jsonrpc !== "2.0") return disconnect(new Error("Expected JSON-RPC 2.0."));
    if (message.id === undefined) return;
    if (message.method) {
      send(message.method === "ping" ? { id: message.id, result: {} } :
        { id: message.id, error: { code: -32601, message: "Method not found" } });
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error("MCP request failed: " + message.error.message));
    else request.resolve(message.result);
  });
  async function request<T>(method: string, params: object, signal?: AbortSignal): Promise<T> {
    if (failure) throw failure;
    signal?.throwIfAborted();
    const id = ++sequence;
    const response = Promise.withResolvers<T>();
    pending.set(id, response);
    function cancel() {
      if (!pending.delete(id)) return;
      if (method !== "initialize") send({ method: "notifications/cancelled", params: { requestId: id } });
      response.reject(signal?.reason ?? new Error("MCP request timed out."));
    }
    const timeout = setTimeout(cancel, 30000);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      send({ id, method, params });
      return await response.promise;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      pending.delete(id);
    }
  }
  async function close() {
    disconnect(new Error("MCP connection closed."));
    child.stdin.end();
    const terminate = setTimeout(() => child.kill(), 500);
    const force = setTimeout(() => child.kill("SIGKILL"), 1500);
    await exited;
    clearTimeout(terminate);
    clearTimeout(force);
  }
  return { send, request, close };
}

export async function openMcp(path: string): Promise<{ tools: AgentTool[]; close: () => Promise<void> }> {
  const config = JSON.parse(await readFile(path, "utf8"));
  if (!config?.mcpServers || typeof config.mcpServers !== "object" || Array.isArray(config.mcpServers)) {
    throw new Error("Expected mcpServers in MCP configuration.");
  }
  const servers = Object.entries<Server>(config.mcpServers);
  for (const [name, server] of servers) {
    if (!/^[\w-]+$/.test(name) || typeof server?.command !== "string" || !server.command.trim() ||
        (server.args !== undefined && (!Array.isArray(server.args) || server.args.some(arg => typeof arg !== "string")))) {
      throw new Error("Invalid MCP server configuration.");
    }
  }
  const connections: ReturnType<typeof connect>[] = [];
  const tools: AgentTool[] = [];
  async function close() {
    await Promise.all(connections.splice(0).map(connection => connection.close()));
  }
  try {
    for (const [serverName, server] of servers) {
      const connection = connect(server, dirname(resolve(path)));
      connections.push(connection);
      const { request, send } = connection;
      const info = await request<{ protocolVersion: string; capabilities: { tools?: object } }>("initialize", {
        protocolVersion: versions[0], capabilities: {}, clientInfo: { name: "dots.code", version: pkg.version },
      });
      if (!versions.includes(info.protocolVersion)) throw new Error("Unsupported MCP protocol version.");
      send({ method: "notifications/initialized" });
      if (!info.capabilities.tools) continue;
      let cursor: string | undefined;
      const seen = new Set<string>();
      do {
        const page = await request<{ tools: ListedTool[]; nextCursor?: string }>("tools/list", { cursor });
        for (const tool of page.tools) {
          const name = "mcp__" + serverName + "__" + tool.name.replace(/[^\w-]/g, "_");
          if (name.length > 64 || tool.inputSchema?.type !== "object" || tools.some(t => t.name === name)) {
            throw new Error("Invalid or duplicate MCP tool: " + name);
          }
          tools.push({
            name, label: name, parameters: tool.inputSchema, description: tool.description ?? tool.name,
            async execute(_, args, signal) {
              const result = await request<{
                isError?: boolean; content: { type: string; text?: string }[]; structuredContent?: object;
              }>("tools/call", { name: tool.name, arguments: args }, signal);
              const text = bounded(result.content.filter(c => c.type === "text").map(c => c.text).join("\n") ||
                JSON.stringify(result.structuredContent ?? result.content));
              if (result.isError) throw new Error(text || "MCP tool failed.");
              return { content: [{ type: "text", text }], details: { name } };
            },
          });
        }
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) throw new Error("Repeated MCP cursor.");
        if (cursor) seen.add(cursor);
      } while (cursor);
    }
    return { tools: discover(tools), close };
  } catch (error) {
    await close();
    throw error;
  }
}
