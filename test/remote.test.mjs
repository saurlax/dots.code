import assert from "node:assert/strict";
import { test } from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import { startRemote } from "../dist/apps/cli/remote.js";

async function start(t, { agent = new Agent({ streamFn: assert.fail, initialState: { systemPrompt: "private instructions" } }), submit } = {}) {
  const messages = [];
  const remote = await startRemote({
    agent,
    submit: submit ?? (text => { messages.push(text); }),
    cancel() { messages.push("cancel"); },
    onClose() { messages.push("closed"); },
  });
  t.after(remote.close);
  const { origin, hash } = new URL(remote.url);
  const ticket = hash.slice(1);
  const post = (path, key, body, source = origin) => fetch(origin + path, {
    method: "POST", body, headers: { Origin: source, Authorization: "Bearer " + key },
  });
  return { origin, ticket, post, messages, agent, remote };
}

test("RC pairs once, checks origin and scopes client controls to prompts and cancellation", async t => {
  const { origin, ticket, post, messages } = await start(t);
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const page = await fetch(origin);
  assert.ok(!(await page.text()).includes(ticket));
  assert.equal((await post("/pair", ticket, undefined, "https://untrusted.example")).status, 403);
  assert.equal((await post("/pair", "invalid")).status, 403);
  const paired = await post("/pair", ticket);
  assert.equal(paired.status, 200);
  const key = await paired.text();
  assert.equal((await post("/pair", ticket)).status, 403);
  assert.equal((await post("/events", ticket)).status, 403);
  assert.equal((await post("/send", key, "hello", "https://untrusted.example")).status, 403);
  assert.equal((await post("/send", key, " /exit ")).status, 400);
  assert.equal((await post("/send", key, "x".repeat(65537))).status, 413);
  assert.equal((await post("/send", key, "hello")).status, 202);
  assert.equal((await post("/send", key, "/steer change")).status, 202);
  assert.equal((await post("/cancel", key)).status, 202);
  assert.deepEqual(messages, ["hello", "/steer change", "cancel"]);
});

test("RC reports a host rejection instead of acknowledging an unsent message", async t => {
  const { ticket, post } = await start(t, { submit: text => !text.startsWith("/steer ") });
  const key = await (await post("/pair", ticket)).text();
  assert.equal((await post("/send", key, "/steer wait")).status, 409);
  assert.equal((await post("/send", key, "new task")).status, 202);
});

test("RC reconnects with recent edit previews and refreshes on compaction and clear", { timeout: 8000 }, async t => {
  let emit;
  const agent = {
    state: { model: { id: "local" }, messages: [], isStreaming: false },
    subscribe(callback) { emit = callback; return () => {}; },
  };
  const { ticket, post, remote } = await start(t, { agent });
  const key = await (await post("/pair", ticket)).text();
  const first = await post("/events", key);
  await first.body.cancel();
  for (let i = 0; i < 35; i++) {
    const toolCallId = "reused-call";
    emit({ type: "tool_execution_start", toolName: "write", toolCallId, args: { path: "app.ts", content: "value " + i } });
    emit({ type: "tool_execution_end", toolCallId, isError: i === 34 });
  }
  emit({ type: "agent_end" });
  const response = await post("/events", key);
  async function* snapshots() {
    let buffer = "";
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.type === "snapshot") yield event;
      }
    }
  }
  const events = snapshots();
  const { completed } = (await events.next()).value;
  assert.equal(completed.length, 32);
  assert.deepEqual(completed.at(-2), { id: "33", name: "write", status: "done", change: "app.ts\n+ value 33" });
  assert.deepEqual(completed.at(-1), { id: "34", name: "write", status: "failed" });
  agent.state.messages = [{ role: "user", content: "Summary" }];
  remote.refresh();
  const compacted = (await events.next()).value;
  assert.deepEqual(compacted.history, [{ role: "user", text: "Summary" }]);
  assert.deepEqual(compacted.completed, []);
  agent.state.messages = [];
  remote.refresh();
  const cleared = (await events.next()).value;
  assert.equal(cleared.reset, true);
  assert.deepEqual(cleared.history, []);
  await events.return();
});

test("RC reconnects with current public history and revokes an open stream", { timeout: 5000 }, async t => {
  const { post, ticket, agent, messages, remote } = await start(t);
  assert.equal(remote.connected(), false);
  const key = await (await post("/pair", ticket)).text();
  const connect = async () => {
    const response = await post("/events", key);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    const { value } = await reader.read();
    return { reader, snapshot: JSON.parse(value) };
  };
  const first = await connect();
  assert.equal(remote.connected(), true);
  assert.deepEqual(first.snapshot.history, []);
  assert.equal("live" in first.snapshot, false);
  assert.doesNotMatch(JSON.stringify(first.snapshot), /private instructions/);
  await first.reader.cancel();
  agent.state.messages.push({ role: "user", content: "continued locally", timestamp: Date.now() });
  const second = await connect();
  assert.equal("live" in second.snapshot, false);
  assert.deepEqual(second.snapshot.history, [{ role: "user", text: "continued locally" }]);
  assert.equal((await post("/revoke", key)).status, 204);
  assert.equal(JSON.parse((await second.reader.read()).value).type, "revoked");
  assert.equal((await second.reader.read()).done, true);
  remote.close();
  assert.equal(remote.connected(), false);
  await assert.rejects(post("/send", key, "after revocation"));
  assert.deepEqual(messages, ["closed"]);
});

test("RC closure invalidates an unused pairing link", async t => {
  const { post, ticket, messages, remote } = await start(t);
  remote.close();
  await assert.rejects(post("/pair", ticket));
  assert.equal(remote.connected(), false);
  assert.deepEqual(messages, ["closed"]);
});

test("RC approvals are single-use and bound to a live stream and active operation", { timeout: 8000 }, async t => {
  const { post, ticket, remote } = await start(t);
  const ask = signal => remote.requestApproval("edit", "Replace one line in index.ts", signal);
  assert.equal(await ask(), false);
  const key = await (await post("/pair", ticket)).text();
  const events = async function* () {
    const response = await post("/events", key);
    let buffer = "";
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop();
      for (const line of lines) yield JSON.parse(line);
    }
  };
  let stream = events();
  async function next(type) {
    const { value } = await stream.next();
    assert.equal(value.type, type);
    return value.id;
  }
  await next("snapshot");
  const first = ask();
  const id = await next("approval");
  assert.equal((await post("/approve/" + id, ticket)).status, 403);
  assert.equal((await post("/approve/" + id, key)).status, 204);
  assert.equal(await first, true);
  assert.equal(await next("resolved"), id);
  const second = ask();
  const another = await next("approval");
  assert.equal((await post("/approve/" + id, key)).status, 409);
  assert.equal((await post("/deny/" + another, key)).status, 204);
  assert.equal(await second, false);
  assert.equal(await next("resolved"), another);
  const stop = new AbortController();
  const cancelled = ask(stop.signal);
  const stale = await next("approval");
  stop.abort();
  assert.equal(await cancelled, false);
  assert.equal(await next("resolved"), stale);
  assert.equal((await post("/approve/" + stale, key)).status, 409);
  const dropped = ask();
  const oldId = await next("approval");
  await stream.return();
  stream = events();
  await next("snapshot");
  assert.equal(await dropped, false);
  assert.equal((await post("/approve/" + oldId, key)).status, 409);
  const revoked = ask();
  await next("approval");
  remote.close();
  assert.equal(await revoked, false);
  await stream.return();
});

test("RC rejects wildcard and unencrypted LAN listeners", async () => {
  const saved = { ...process.env };
  const options = { agent: new Agent({ streamFn: assert.fail }), submit() {}, cancel() {} };
  try {
    process.env.DOTS_RC_HOST = "0.0.0.0";
    await assert.rejects(startRemote(options), /private LAN/);
    process.env.DOTS_RC_HOST = "192.168.1.10";
    delete process.env.DOTS_RC_CERT;
    await assert.rejects(startRemote(options), /DOTS_RC_CERT/);
  } finally {
    for (const key of ["DOTS_RC_HOST", "DOTS_RC_CERT"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
