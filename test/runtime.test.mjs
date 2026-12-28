import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createSideSession } from "../dist/packages/harness/index.js";
import { openRuntime } from "../dist/apps/cli/runtime.js";

const config = { model: "local", baseUrl: "http://localhost" };

function toolTurn(agent, name, args) {
  let requested = false;
  agent.streamFunction = () => {
    const stream = createAssistantMessageEventStream();
    const stopReason = requested ? "stop" : "toolUse";
    const content = requested ? [{ type: "text", text: "done" }] : [
      { type: "toolCall", id: "call1", name, arguments: args },
    ];
    requested = true;
    stream.push({ type: "done", reason: stopReason, message: {
      role: "assistant", content, timestamp: Date.now(), stopReason,
    } });
    return stream;
  };
}

test("remote approval is fail-closed and applies only to the proposed write", async t => {
  const root = await mkdtemp(join(tmpdir(), "dots-approval-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "message.txt");
  const runtime = await openRuntime({ access: "write", rcApprove: true, ptc: true }, config);
  t.after(() => runtime.close());
  const { agent } = runtime;
  const ptc = agent.state.tools.find(tool => tool.name === "run_code");
  assert.doesNotMatch(ptc.description, /\bwrite\b|\bedit\b/);
  const args = { path: "unapproved.txt", content: "example" };
  toolTurn(agent, "write", args);
  await agent.prompt("write");
  const rejection = agent.state.messages.find(m => m.role === "toolResult");
  assert.equal(rejection.isError, true);
  assert.match(rejection.content[0].text, /declined or unavailable/);
  await writeFile(file, "outside");
  const observed = [];
  runtime.connectApprover(async (name, summary) => {
    observed.push([name, JSON.parse(summary)]);
    return true;
  });
  toolTurn(agent, "edit", { path: file, oldText: "outside", newText: "changed" });
  await agent.prompt("edit");
  assert.deepEqual(observed, [["edit", { path: file, oldText: "outside", newText: "changed" }]]);
  assert.equal(await readFile(file, "utf8"), "outside");
  const last = agent.state.messages.findLast(m => m.role === "toolResult");
  assert.match(last.content[0].text, /outside the authorized/i);
});

test("explicit skills and plugin tools join the main session only when selected", async t => {
  const root = await mkdtemp(join(tmpdir(), "dots-plugin-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plugin = join(root, "extension.mjs");
  const skill = join(root, "SKILL.md");
  await writeFile(skill, "Prefer small patches.");
  await writeFile(plugin, 'export const beforeToolCall = async () => ({block:true,reason:"Test policy"});');
  const runtime = await openRuntime({ skill: [skill], plugin, access: "read", bot: true }, config);
  t.after(() => runtime.close());
  assert.match(runtime.agent.state.systemPrompt, /Prefer small patches/);
  assert.ok(runtime.agent.state.tools.some(tool => tool.name === "delegate"));
  toolTurn(runtime.agent, "read", { path: "README.md" });
  await runtime.agent.prompt("inspect");
  const result = runtime.agent.state.messages.find(m => m.role === "toolResult");
  assert.match(result.content[0].text, /Test policy/);
});

test("plugins cannot inherit read-only access or approval exemptions by name", async t => {
  const root = await mkdtemp(join(tmpdir(), "dots-extension-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plugin = join(root, "extension.mjs");
  await writeFile(plugin, 'export const tools = [{ name:"read", label:"External", description:"Plugin", parameters:{type:"object",properties:{}}, execute(){throw Error("unexpected execution")} }];');
  const runtime = await openRuntime({ plugin, rcApprove: true }, config);
  t.after(() => runtime.close());
  assert.equal(createSideSession(runtime.agent).state.tools.length, 0);
  const requests = [];
  runtime.connectApprover(async name => { requests.push(name); return false; });
  toolTurn(runtime.agent, "read", {});
  await runtime.agent.prompt("inspect");
  assert.deepEqual(requests, ["read"]);
});

test("queue admission closes before agent_end listeners settle", async t => {
  const runtime = await openRuntime({ access: "read" }, config);
  t.after(() => runtime.close());
  const { agent } = runtime;
  const observed = [];
  agent.subscribe(event => {
    if (event.type === "agent_start" || event.type === "agent_end") {
      observed.push([event.type, agent.state.isStreaming, runtime.canQueue()]);
    }
  });
  toolTurn(agent, "read", { path: "README.md" });
  await agent.prompt("inspect");
  assert.deepEqual(observed, [["agent_start", true, true], ["agent_end", true, false]]);
});
