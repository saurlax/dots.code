import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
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
