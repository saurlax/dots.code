import assert from "node:assert/strict";
import { test } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createGoal, isGoalState } from "../dist/extensions/dots-goal/index.js";
import { createSession } from "../dist/packages/harness/index.js";

async function scripted(...answers) {
  const agent = await createSession(process.cwd(), [], { model: "local", baseUrl: "http://localhost" });
  agent.streamFunction = () => {
    const stream = createAssistantMessageEventStream();
    const text = answers.shift();
    assert.ok(text, "Unexpected continuation");
    stream.push({ type: "done", reason: "stop", message: {
      role: "assistant", content: [{ type: "text", text }], timestamp: Date.now(), stopReason: "stop",
    } });
    return stream;
  };
  return agent;
}

function run(goal, agent, command = "/goal Verify checkout") {
  const { prompt } = goal.command(command, false);
  assert.ok(prompt);
  return goal.run(agent, prompt, () => {});
}

test("goal waits for Pi to settle and records the final evidence", async () => {
  const goal = createGoal();
  const agent = await scripted("One check remains.", "Done.\nGOAL_COMPLETE: checkout suite passed.");
  await run(goal, agent);
  assert.deepEqual(goal.snapshot(), {
    objective: "Verify checkout", status: "completed", rounds: 2, limit: 3, revision: 1,
    detail: "checkout suite passed.",
  });
  assert.equal(goal.command("/goal resume", false).prompt, undefined);
  assert.equal(agent.state.messages.filter(m => m.role === "user").length, 2);
});

test("goal enforces a total round limit across edits and explicit resume", async () => {
  const goal = createGoal();
  const agent = await scripted("GOAL_COMPLETE: ", "GOAL_BLOCKED: missing benchmark");
  await run(goal, agent, "/goal --rounds 1 Verify checkout");
  assert.equal(goal.snapshot().status, "paused");
  assert.equal(goal.command("/goal edit Verify latency", false).prompt, undefined);
  assert.equal(goal.snapshot().revision, 2);
  assert.equal(goal.command("/goal resume", false).prompt, undefined);
  await run(goal, agent, "/goal resume --rounds 2");
  assert.equal(goal.snapshot().status, "blocked");
  assert.equal(goal.snapshot().detail, "missing benchmark");
  assert.equal(goal.snapshot().rounds, 2);
  assert.equal(goal.snapshot().objective, "Verify latency");
});

test("duplicate starts and stale completion cannot undo pause or clear", async () => {
  for (const action of ["pause", "clear"]) {
    const goal = createGoal();
    const agent = await scripted("GOAL_COMPLETE: stale evidence");
    const { prompt } = goal.command("/goal Check", false);
    agent.subscribe(event => {
      if (event.type === "agent_end") goal.command("/goal " + action, true);
    });
    await Promise.all([goal.run(agent, prompt, () => {}), goal.run(agent, prompt, () => {})]);
    assert.equal(goal.snapshot()?.status, action === "pause" ? "paused" : undefined);
    assert.equal(agent.state.messages.filter(m => m.role === "assistant").length, 1);
  }
});

test("queued or steered requests take priority over automatic continuation", async () => {
  for (const mode of ["followUp", "steer"]) {
    const goal = createGoal();
    const agent = await scripted("More work.", "GOAL_COMPLETE: unrelated reply");
    let first = true;
    agent.subscribe(event => {
      if (first && event.type === "message_end" && event.message.role === "assistant") {
        first = false;
        agent[mode]({ role: "user", content: "Check another issue.", timestamp: Date.now() });
      }
    });
    await run(goal, agent);
    assert.equal(goal.snapshot().status, "paused");
    assert.equal(goal.snapshot().rounds, 1);
    assert.equal(agent.state.messages.at(-1).content[0].text, "GOAL_COMPLETE: unrelated reply");
  }
});

test("saved active goals restore paused and repeated output stops continuation", async () => {
  const goal = createGoal();
  goal.command("/goal Verify checkout", false);
  const saved = goal.snapshot();
  assert.ok(isGoalState(saved));
  assert.equal(isGoalState({ ...saved, rounds: 4 }), false);
  assert.equal(isGoalState({ ...saved, limit: 1.5 }), false);
  assert.equal(isGoalState({ ...saved, status: "idle" }), false);
  const restored = createGoal(saved);
  assert.equal(restored.snapshot().status, "paused");
  assert.equal(saved.status, "active");
  await run(restored, await scripted("Checking.", "Checking."), "/goal resume");
  assert.equal(restored.snapshot().rounds, 2);
  assert.equal(restored.snapshot().status, "paused");
});

test("a custom goal sender runs once per round", async () => {
  const goal = createGoal();
  const agent = await scripted("More work.", "GOAL_COMPLETE: checks passed");
  const { prompt } = goal.command("/goal Verify checkout", false);
  const sent = [];
  await goal.run(agent, prompt, () => {}, async text => {
    sent.push(text);
    await agent.prompt(text);
  });
  assert.equal(sent.length, 2);
  assert.match(sent[1], /round 2\/3/);
  assert.equal(goal.snapshot().status, "completed");
});

test("a saved goal restores paused and saves its final evidence before close", async t => {
  const { execFile } = await import("node:child_process");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { promisify } = await import("node:util");
  const { Store } = await import("../dist/packages/harness/store.js");
  const home = await mkdtemp(join(tmpdir(), "dots-goal-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const db = new Store(join(home, ".dots"));
  const goal = createGoal();
  goal.command("/goal Verify checkout", false);
  const { id } = await db.createSession({ name: "review", goal: goal.snapshot() });
  const run = command => promisify(execFile)(process.execPath, ["--input-type=module", "--eval", `
    import { openRuntime } from "./dist/apps/cli/runtime.js";
    import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
    const runtime = await openRuntime({ resume: "${id}" }, { model: "local", baseUrl: "http://localhost" });
    console.log(runtime.goalStatus());
    ${command}
    await runtime.close();
  `], { env: { ...process.env, HOME: home, USERPROFILE: home } });
  const { stdout } = await run(`
    runtime.agent.streamFunction = () => {
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: "stop", message: {
        role: "assistant", content: [{ type: "text", text: "GOAL_COMPLETE: checkout passed" }],
        timestamp: Date.now(), stopReason: "stop",
      } });
      return stream;
    };
    const runCommand = await runtime.commands.dispatch("/goal resume", false, () => {});
    await runCommand();
  `);
  assert.match(stdout, /Goal paused/);
  const saved = await db.session(id);
  assert.equal(saved.goal.status, "completed");
  assert.equal(saved.goal.detail, "checkout passed");
  assert.equal(saved.goal.rounds, 1);
  assert.equal((await db.branchSession(id)).goal, undefined);
  await run("runtime.clear(); await runtime.persist();");
  assert.equal((await db.session(id)).goal, undefined);
});
