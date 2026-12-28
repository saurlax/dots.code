import assert from "node:assert/strict";
import { test } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createSession } from "../dist/packages/harness/index.js";

async function session() {
  const agent = await createSession(".", [], { model: "local", baseUrl: "http://localhost" });
  agent.state.model = { ...agent.state.model, contextWindow: 1024 };
  return agent;
}

const goal = { role: "user", content: "Fix the tests.", timestamp: 1 };
const call = { role: "assistant", content: [{ type: "toolCall", name: "read", id: "file1", arguments: {} }],
  stopReason: "toolUse", timestamp: 2 };
const result = { role: "toolResult", toolCallId: "file1", toolName: "read", isError: false, timestamp: 3,
  content: [{ type: "text", text: "start" + "x".repeat(5000) + "end" }] };

test("provider sees a bounded result with its reference, session retains full content", async () => {
  const agent = await session();
  agent.state.messages.push(goal, call, result);
  const original = structuredClone(agent.state.messages);
  const requests = [];
  agent.streamFunction = (_, context) => {
    requests.push(context.messages);
    const stream = createAssistantMessageEventStream();
    stream.push({ type: "done", reason: "stop", message: {
      role: "assistant", content: [{ type: "text", text: "OK" }], stopReason: "stop", timestamp: 5,
    } });
    return stream;
  };
  await agent.prompt("Continue");
  assert.equal(agent.state.errorMessage, undefined);
  assert.equal(requests.length, 1);
  const [system, input, assistant, output, latest] = requests[0];
  assert.equal(system.role, "system");
  assert.deepEqual(input, goal);
  assert.equal(assistant.content[0].id, output.toolCallId);
  assert.match(output.content[0].text, /^start.*file1.*end$/s);
  assert.ok(output.content[0].text.length < 250);
  assert.equal(latest.content[0].text, "Continue");
  assert.deepEqual(agent.state.messages.slice(0, original.length), original);
});

test("oversized prior turns leave as a unit, retaining the goal and latest tool batch", async () => {
  const agent = await session();
  const prior = { ...call, content: [{ ...call.content[0], id: "older", arguments: { text: "x".repeat(6000) } }] };
  const latest = { ...goal, content: "Continue" };
  const history = [...agent.state.messages, goal, prior, { ...result, toolCallId: "older" }, latest, call, result];
  const view = await agent.transformContext(history);
  assert.deepEqual(view.map(m => m.role), ["system", "user", "user", "assistant", "toolResult"]);
  assert.equal(view[1].content, goal.content);
  assert.equal(view[2].content, latest.content);
  assert.equal(view[3].content[0].id, view[4].toolCallId);
  assert.equal(await agent.transformContext(view), view);
});

test("compaction keeps corrections and the latest image with its call", async () => {
  const agent = await session();
  agent.state.model.contextWindow = 5000;
  const correction = { ...goal, content: "Stop editing A. Change B." };
  const old = { ...call, content: [{ type: "text", text: "x".repeat(30000) }] };
  const image = { ...result, content: [{ type: "image", data: "AAAA", mimeType: "image/png" }] };
  const history = [goal, correction, old, { ...goal, content: "Continue" }, call, image];
  assert.deepEqual(await agent.transformContext(history), history.filter(m => m !== old));
});
