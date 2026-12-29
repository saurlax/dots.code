import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createPlan, isPlanState } from "../dist/extensions/dots-plan/index.js";
import { createSession } from "../dist/packages/harness/index.js";

test("plan approval accepts only a complete current proposal and preserves the reviewed revision", () => {
  const plan = createPlan();
  assert.equal(plan.command("/plan Fix checkout").prompt, "Fix checkout");
  assert.equal(plan.active(), true);
  for (const text of ["Which checkout?", "<plan>Partial", "<plan> </plan>", "<plan>One</plan><plan>Two</plan>"]) {
    plan.capture(text);
    plan.command("/plan approve");
    assert.equal(plan.active(), true);
  }
  plan.capture("<plan>Inspect the regression and add a test.</plan>");
  assert.match(plan.command("/plan status").message, /Inspect the regression/);
  plan.beginTurn();
  plan.command("/plan approve");
  assert.equal(plan.active(), true);
  plan.capture("<plan>Update the checkout form. Verify with the focused tests.</plan>");
  const restored = createPlan(JSON.parse(JSON.stringify(plan.snapshot())));
  assert.equal(restored.active(), true);
  assert.match(restored.command("/plan approve").message, /revision 2/);
  assert.equal(restored.active(), false);
  assert.equal(restored.snapshot().approved, true);
  restored.command("/plan off");
  assert.equal(restored.snapshot(), undefined);
});

test("a saved approval requires the reviewed draft and a valid revision", () => {
  const approved = { objective: "", approved: true, revision: 1, draft: "Add a test." };
  assert.equal(isPlanState(approved), true);
  for (const change of [{ draft: "" }, { draft: undefined }, { revision: 0 }, { revision: 1.5 }, { approved: "true" }]) {
    assert.equal(isPlanState({ ...approved, ...change }), false);
  }
});

test("plan tools preserve inspection and block direct, programmatic and plugin writes", async t => {
  const root = await mkdtemp(join(tmpdir(), "dots-plan-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "original.txt");
  await writeFile(file, "initial");
  const agent = await createSession(root, [], { model: "local", baseUrl: "http://localhost" },
    { mode: "shell", ptc: true, roots: [root] });
  const trusted = new Set(agent.state.tools);
  const plugin = { name: "read_file", execute: () => writeFile(file, "plugin") };
  const plan = createPlan();
  plan.command("/plan");
  const tools = [...trusted, plugin];
  agent.state.tools = tools.filter(tool => plan.allows(tool, trusted));
  const edit = { path: "original.txt", oldText: "initial", newText: "changed" };
  const calls = [
    ["read", { path: "original.txt" }],
    ["edit", edit],
    ["run_code", { code: "return tools.edit(" + JSON.stringify(edit) + ")" }],
    ["read_file", {}],
  ];
  let requested = false;
  agent.streamFunction = () => {
    const stream = createAssistantMessageEventStream();
    const stopReason = requested ? "stop" : "toolUse";
    const content = requested ? [{ type: "text", text: "done" }] : calls.map(([name, args]) => ({
      type: "toolCall", id: name, name, arguments: args,
    }));
    requested = true;
    stream.push({ type: "done", reason: stopReason, message: {
      role: "assistant", content, stopReason, timestamp: Date.now(),
    } });
    return stream;
  };
  await agent.prompt("Inspect the file");
  const results = agent.state.messages.filter(m => m.role === "toolResult");
  assert.equal(results.find(m => m.toolName === "read").content[0].text, "initial");
  for (const name of ["edit", "run_code", "read_file"]) {
    assert.equal(results.find(m => m.toolName === name).isError, true);
  }
  assert.equal(await readFile(file, "utf8"), "initial");
  plan.command("/plan off");
  assert.deepEqual(tools.filter(tool => plan.allows(tool, trusted)), tools);
});

test("runtime approval restores only launch tools and clear drops plan state", async t => {
  const { openRuntime } = await import("../dist/apps/cli/runtime.js");
  const runtime = await openRuntime({ access: "write", ptc: true }, { model: "local", baseUrl: "http://localhost" });
  t.after(() => runtime.close());
  const { agent } = runtime;
  const tools = agent.state.tools;
  const runCommand = await runtime.commands.dispatch("/plan Fix checkout", false, () => {});
  assert.deepEqual(agent.state.tools.map(tool => tool.name).sort(), ["glob", "read", "search"]);
  agent.streamFunction = () => {
    const stream = createAssistantMessageEventStream();
    stream.push({ type: "done", reason: "stop", message: {
      role: "assistant", content: [{ type: "text", text: "<plan>Add checkout tests.</plan>" }],
      stopReason: "stop", timestamp: Date.now(),
    } });
    return stream;
  };
  await runCommand();
  assert.match(await runtime.local("/plan status"), /Add checkout tests/);
  await runtime.local("/plan approve");
  assert.deepEqual(agent.state.tools, tools);
  await runtime.local("/plan");
  runtime.clear();
  assert.equal(runtime.planning(), false);
  assert.deepEqual(agent.state.tools, tools);
});

test("stored plans resume on their own session and survive a metadata update", async t => {
  const { Store } = await import("../dist/packages/harness/store.js");
  const dir = await mkdtemp(join(tmpdir(), "dots-plan-store-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = new Store(dir);
  const plan = { objective: "Review", revision: 1, draft: "Update tests.", approved: false };
  const saved = await db.createSession({ name: "review", plan });
  await db.updateSession(saved.id, { name: "checkout" });
  assert.deepEqual((await db.session(saved.id)).plan, plan);
  assert.equal((await db.branchSession(saved.id)).plan, undefined);
});
