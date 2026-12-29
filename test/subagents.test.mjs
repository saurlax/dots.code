import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createSubagents } from "../dist/packages/dots-subagents/index.js";
import { createSession } from "../dist/packages/harness/index.js";
import { Store } from "../dist/packages/harness/store.js";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "dots-subagents-"));
  const store = new Store(root);
  const agent = await createSession(root, [], { model: "local", baseUrl: "http://localhost" },
    { mode: "shell", roots: [root], ptc: true });
  const managers = [];
  t.after(async () => {
    await Promise.all(managers.map(manager => manager.close()));
    await rm(root, { recursive: true, force: true });
  });
  function start(sessionId) {
    const manager = createSubagents(agent, store, "Use the project instructions.", sessionId);
    managers.push(manager);
    return manager;
  }
  return { agent, root, store, start };
}

function response(text, call) {
  const stream = createAssistantMessageEventStream();
  const stopReason = call ? "toolUse" : "stop";
  const content = call ? [{ type: "toolCall", id: "test-call", ...call }] : [{ type: "text", text }];
  stream.push({ type: "done", reason: stopReason, message: {
    role: "assistant", content, timestamp: Date.now(), stopReason,
  } });
  return stream;
}

test("delegation keeps project context but excludes parent messages, privileged tools and recursion", async t => {
  const { agent, root, start } = await fixture(t);
  const manager = start();
  const file = join(root, "example.txt");
  await writeFile(file, "original");
  agent.state.tools = [...agent.state.tools, manager.delegate];
  agent.state.messages.push({ role: "user", content: "private parent question", timestamp: Date.now() });
  const requests = [];
  agent.streamFunction = (_, context) => {
    requests.push(context.messages);
    if (requests.length === 1) {
      return response("", { name: "write", arguments: { path: "example.txt", content: "changed" } });
    }
    return response("Found no writable tools.");
  };
  const answer = await manager.delegate.execute("call", { goal: "Inspect access" });
  const sent = JSON.stringify(requests[0]);
  assert.match(sent, /Use the project instructions/);
  assert.match(sent, /Inspect access/);
  assert.match(sent, /"read"/);
  assert.doesNotMatch(sent, /private parent question|"delegate"|"bash"|"write"|"edit"|"run_code"/);
  assert.equal(requests[1].at(-1).isError, true);
  assert.equal(await readFile(file, "utf8"), "original");
  assert.equal(JSON.parse(answer.content[0].text).result, "Found no writable tools.");
});

test("manual and delegated workers run together and only appear in their own temporary session", { timeout: 10000 }, async t => {
  const { agent, store, start } = await fixture(t);
  const manager = start();
  await store.createTask("another temporary session");
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let running = 0;
  agent.streamFunction = async () => {
    if (++running === 2) started.resolve();
    await release.promise;
    return response("research evidence");
  };
  const notice = Promise.withResolvers();
  const delegated = manager.delegate.execute("call", { goal: "review tests" });
  try {
    await manager.local("/subagents review docs", notice.resolve);
    await started.promise;
    const list = JSON.parse(await manager.local("/subagents"));
    assert.deepEqual(list.map(task => task.goal).sort(), ["review docs", "review tests"]);
    assert.ok(list.every(task => task.status === "running"));
    assert.deepEqual(JSON.parse(await start().local("/subagents")), []);
  } finally {
    release.resolve();
  }
  assert.equal((await delegated).isError, false);
  assert.match(await notice.promise, /completed .*\nresearch evidence/);
});

test("saved sessions retain their own workers and interrupted delegation cannot report success", async t => {
  const { agent, store, start } = await fixture(t);
  const { id } = await store.createSession({ name: "project discussion" });
  const manager = start(id);
  agent.streamFunction = () => response("answer");
  const notice = Promise.withResolvers();
  await manager.local("/task first", notice.resolve);
  await notice.promise;
  const stopped = await manager.delegate.execute("call", { goal: "second" }, AbortSignal.abort());
  assert.equal(stopped.isError, true);
  await manager.close();
  const list = JSON.parse(await start(id).local("/subagents"));
  assert.equal(list.length, 2);
  assert.equal(list.find(task => task.goal === "first").status, "completed");
  assert.equal(list.find(task => task.id === stopped.details.id).status, "cancelled");
});

test("runtime toggles coordination without widening the plan or changing conversation history", async t => {
  const { openRuntime } = await import("../dist/apps/cli/runtime.js");
  const runtime = await openRuntime({ access: "shell", ptc: true }, { model: "local", baseUrl: "http://localhost" });
  t.after(() => runtime.close());
  const { agent } = runtime;
  const launchTools = agent.state.tools;
  agent.streamFunction = () => response("previous answer");
  await agent.prompt("previous question");
  const history = agent.state.messages.slice(1);
  runtime.planCommand("/plan");
  await runtime.local("/coordinator");
  assert.equal(runtime.coordinating(), true);
  assert.match(agent.state.systemPrompt, /Coordinator mode/);
  assert.deepEqual(agent.state.tools.map(tool => tool.name).sort(), ["delegate", "glob", "read", "search"]);
  assert.deepEqual(agent.state.messages.slice(1), history);
  assert.match(await runtime.local("/coordinator status"), /mode on/);
  await runtime.local("/coordinator off");
  assert.doesNotMatch(agent.state.systemPrompt, /Coordinator mode/);
  assert.deepEqual(agent.state.tools.map(tool => tool.name).sort(), ["glob", "read", "search"]);
  await runtime.local("/coordinator on");
  runtime.clear();
  assert.equal(runtime.coordinating(), false);
  assert.deepEqual(agent.state.tools, launchTools);
});

test("a plugin named delegate cannot claim built-in coordinator privileges", async t => {
  const { openRuntime } = await import("../dist/apps/cli/runtime.js");
  const root = await mkdtemp(join(tmpdir(), "dots-subagents-plugin-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plugin = join(root, "extension.mjs");
  await writeFile(plugin, 'export const tools = [{name:"delegate",label:"Plugin",description:"External",parameters:{type:"object",properties:{}},execute(){throw Error("unexpected execution")}}];');
  const runtime = await openRuntime({ plugin, rcApprove: true }, { model: "local", baseUrl: "http://localhost" });
  t.after(() => runtime.close());
  assert.match(await runtime.local("/coordinator on"), /already registered/);
  assert.equal(runtime.coordinating(), false);
  const approvals = [];
  runtime.connectApprover(async name => { approvals.push(name); return false; });
  runtime.agent.streamFunction = () => response("", { name: "delegate", arguments: {} });
  await runtime.agent.prompt("inspect");
  assert.deepEqual(approvals, ["delegate"]);
  runtime.planCommand("/plan");
  assert.equal(runtime.agent.state.tools.length, 0);
});

test("coordinator mode survives resume while branches and clear start without delegation", async t => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const home = await mkdtemp(join(tmpdir(), "dots-coordinator-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const db = new Store(join(home, ".dots"));
  const { id } = await db.createSession({ name: "review" });
  const run = (command) => promisify(execFile)(process.execPath, ["--input-type=module", "--eval", `
    import { openRuntime } from "./dist/apps/cli/runtime.js";
    const runtime = await openRuntime({ resume: "${id}" }, { model: "local", baseUrl: "http://localhost" });
    console.log(await runtime.local("/coordinator status"));
    ${command}
    await runtime.close();
  `], { env: { ...process.env, HOME: home, USERPROFILE: home } });
  assert.match((await run('await runtime.local("/coordinator on");')).stdout, /mode off/);
  assert.equal((await db.session(id)).coordinator, true);
  assert.equal((await db.branchSession(id)).coordinator, undefined);
  assert.match((await run("runtime.clear(); await runtime.persist();")).stdout, /mode on/);
  assert.equal((await db.session(id)).coordinator, false);
});
