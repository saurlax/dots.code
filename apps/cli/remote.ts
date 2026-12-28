import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { isIPv4 } from "node:net";
import type { Agent, AgentMessage } from "@earendil-works/pi-agent-core";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

interface RemoteOptions {
  agent: Agent;
  submit: (text: string) => boolean | void;
  cancel: () => void;
  onClose?: () => void;
}

const secret = () => randomBytes(32).toString("base64url");
const maxInput = 64 * 1024;

function preview(name: string, args: Record<string, unknown>) {
  if ((name !== "edit" && name !== "write") || typeof args.path !== "string") return;
  const before = name === "edit" ? args.oldText : "";
  const after = name === "edit" ? args.newText : args.content;
  if (typeof before !== "string" || typeof after !== "string") return;
  const clip = (s: string) => s.length > 2048 ? s.slice(0, 2048) + "…" : s;
  return clip(args.path) + "\n" + (before ? "- " + clip(before).replaceAll("\n", "\n- ") + "\n" : "")
    + "+ " + clip(after).replaceAll("\n", "\n+ ");
}

function visible(message: AgentMessage) {
  if (message.role !== "user" && message.role !== "assistant") return;
  const text = typeof message.content === "string" ? message.content
    : message.content.map(part => part.type === "text" ? part.text : "").join("");
  return { role: message.role, text };
}

export async function startRemote({ agent, submit, cancel, onClose }: RemoteOptions) {
  if (import.meta.url.endsWith("/remote.ts")) {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    await promisify(execFile)("node", [fileURLToPath(new URL("../../scripts/build-web.mjs", import.meta.url))]);
  }
  const { default: bundle } = await import("./web-assets.json", { with: { type: "json" } });
  const assets = new Map(Object.entries(bundle.files));
  const host = process.env.DOTS_RC_HOST || "127.0.0.1";
  const secure = host !== "127.0.0.1";
  if (secure && !(isIPv4(host) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host))) {
    throw new Error("DOTS_RC_HOST must be 127.0.0.1 or a private LAN IPv4 address.");
  }
  const { DOTS_RC_CERT: cert, DOTS_RC_KEY: key } = process.env;
  if (secure && (!cert || !key)) throw new Error("LAN access requires DOTS_RC_CERT and DOTS_RC_KEY.");
  const server = secure
    ? createSecureServer({ cert: await readFile(cert!), key: await readFile(key!) })
    : createServer();
  let closed = false;
  let paired = false;
  const ticket = secret();
  const access = secret();
  let sequence = 0;
  const tools = new Map<string, { id: string; name: string; change?: string }>();
  const completed: { id: string; name: string; status: "failed" | "done"; change?: string }[] = [];
  const approvals = new Map<string, (granted: boolean) => void>();
  let stream: ServerResponse | undefined;
  const connected = () => !closed && !!stream && !stream.destroyed && !stream.writableEnded;

  function send(event: object) {
    if (!stream || stream.destroyed) return;
    if (stream.writableLength > 1024 * 1024) return stream.destroy();
    stream.write(JSON.stringify(event) + "\n");
  }

  function denyPending() {
    for (const finish of approvals.values()) finish(false);
  }

  function requestApproval(name: string, summary: string, signal?: AbortSignal): Promise<boolean> {
    if (!connected() || signal?.aborted || !summary.trim() || summary.length > maxInput) return Promise.resolve(false);
    const id = randomUUID();
    return new Promise(resolve => {
      const abort = () => finish(false);
      const timer = setTimeout(abort, 60_000);
      function finish(granted: boolean) {
        if (!approvals.delete(id)) return;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        resolve(granted && connected() && !signal?.aborted);
        if (connected()) send({ type: "resolved", id });
      }
      approvals.set(id, finish);
      signal?.addEventListener("abort", abort, { once: true });
      send({ type: "approval", name, summary, id });
    });
  }

  function snapshot(reset = false) {
    const history = [];
    let remaining = 128 * 1024;
    for (let i = agent.state.messages.length - 1; i >= 0 && history.length < 100 && remaining > 0; i--) {
      const entry = visible(agent.state.messages[i]);
      if (entry?.text) {
        history.unshift({ ...entry, text: entry.text.slice(-remaining) });
        remaining -= entry.text.length;
      }
    }
    const current = agent.state.streamingMessage;
    send({ type: "snapshot", model: agent.state.model.id, history, busy: agent.state.isStreaming,
      current: current && visible(current), tools: Array.from(tools.values(), t => [t.id, t.name]), completed, reset, host });
  }

  function refresh() {
    tools.clear();
    completed.length = 0;
    if (connected()) snapshot(true);
  }

  const unsubscribe = agent.subscribe(event => {
    switch (event.type) {
      case "agent_start": send({ type: "busy", value: true }); break;
      case "message_start": {
        const entry = visible(event.message);
        if (entry) send({ type: "start", ...entry });
        break;
      }
      case "message_update":
        if (event.assistantMessageEvent.type === "text_delta") {
          send({ type: "delta", text: event.assistantMessageEvent.delta });
        }
        break;
      case "message_end":
        if (event.message.role === "assistant") send({ type: "finish", reason: event.message.stopReason });
        break;
      case "tool_execution_start": {
        // Providers can reuse a tool call ID in later turns.
        const id = String(sequence++);
        tools.set(event.toolCallId, { id, name: event.toolName, change: preview(event.toolName, event.args) });
        send({ type: "tool", id, name: event.toolName });
        break;
      }
      case "tool_execution_end": {
        const tool = tools.get(event.toolCallId);
        if (!tool) break;
        tools.delete(event.toolCallId);
        const { id, name } = tool;
        const change = event.isError ? undefined : tool.change;
        completed.push({ id, name, status: event.isError ? "failed" : "done", change });
        if (completed.length > 32) completed.shift();
        send({ type: "result", id, failed: event.isError, change });
        break;
      }
      case "agent_end":
        denyPending();
        tools.clear();
        send({ type: "busy", value: false });
        break;
    }
  });

  let timer: NodeJS.Timeout;
  function close() {
    if (closed) return;
    closed = true;
    denyPending();
    clearTimeout(timer);
    unsubscribe();
    send({ type: "revoked" });
    stream?.end();
    server.close();
    server.closeIdleConnections();
    onClose?.();
  }

  let origin: string;
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const end = (status: number, body = "", mime = "text/plain") => {
      res.writeHead(status, { "Content-Type": mime + "; charset=utf-8" });
      res.end(body);
    };
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (closed || req.headers.host !== origin.split("//")[1]) return end(403);
    if (req.method === "GET") {
      const path = req.url?.split("?")[0] ?? "";
      const asset = assets.get(path);
      if (!asset) return end(404);
      const mime = path === "/" ? "text/html" : path.endsWith(".svg") ? "image/svg+xml" : path.endsWith(".css") ? "text/css" : "text/javascript";
      const compressed = Buffer.from(asset, "base64");
      res.setHeader("Content-Type", mime + "; charset=utf-8");
      if (/\bgzip\b/.test(req.headers["accept-encoding"] ?? "")) {
        res.setHeader("Content-Encoding", "gzip");
        res.end(compressed);
      } else res.end(gunzipSync(compressed));
      return;
    }
    if (req.method !== "POST" || req.headers.origin !== origin) return end(403);
    const auth = req.headers.authorization;
    if (req.url === "/pair") {
      if (paired || auth !== "Bearer " + ticket) return end(403);
      paired = true;
      clearTimeout(timer);
      return end(200, access);
    }
    if (!paired || auth !== "Bearer " + access) return end(403);
    const decision = /^\/(approve|deny)\/([a-f0-9-]+)$/.exec(req.url ?? "");
    if (decision) {
      const finish = approvals.get(decision[2]);
      if (!connected() || !finish) return end(409);
      finish(decision[1] === "approve");
      return end(204);
    }
    switch (req.url) {
      case "/events": {
        denyPending();
        stream?.end();
        stream = res;
        const heartbeat = setInterval(() => send({ type: "ping" }), 5000);
        res.on("close", () => {
          clearInterval(heartbeat);
          if (stream === res) {
            stream = undefined;
            denyPending();
          }
        });
        res.writeHead(200, { "Content-Type": "application/x-ndjson" });
        snapshot();
        return;
      }
      case "/send": {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > maxInput) return end(413);
          chunks.push(chunk);
        }
        const text = Buffer.concat(chunks).toString("utf8").trim();
        if (closed || req.aborted) return end(403);
        if (!text || (text.startsWith("/") && !/^\/steer +\S/.test(text))) return end(400);
        return end(submit(text) === false ? 409 : 202);
      }
      case "/cancel": denyPending(); cancel(); return end(202);
      case "/revoke": end(204); close(); return;
      default: end(404);
    }
  }
  server.on("request", (req, res) => {
    void handle(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => {
      server.off("error", reject);
      resolve();
    });
  }).catch(error => { unsubscribe(); throw error; });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing RC address.");
  origin = (secure ? "https://" : "http://") + host + ":" + address.port;
  timer = setTimeout(close, 120000);
  return {
    url: origin + "/#" + ticket,
    connected,
    refresh,
    requestApproval,
    close,
  };
}
