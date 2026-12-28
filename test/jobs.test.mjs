import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createSession } from "../dist/packages/harness/index.js";
import { createJobs } from "../dist/packages/harness/jobs.js";
import { Store } from "../dist/packages/harness/store.js";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "dots-jobs-"));
  const store = new Store(root);
  const started = Promise.withResolvers();
  const server = createServer((request, response) => {
    request.resume();
    started.resolve(response);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const config = { model: "local", baseUrl: "http://127.0.0.1:" + server.address().port };
  const jobs = createJobs(store, () => createSession(root, [], config));
  t.after(async () => {
    await jobs.close();
    server.closeAllConnections();
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  const parent = new AbortController();
  const result = jobs.execute("Research", parent.signal);
  const response = await started.promise;
  const [{ id }] = await store.tasks();
  function reply(text = "answer") {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const choices = [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: "stop" }];
    response.end("data: " + JSON.stringify({ id: "reply", choices }) + "\n\ndata: [DONE]\n\n");
  }
  async function pause() {
    assert.ok(jobs.pause(id));
    assert.equal(jobs.pause(id), false);
    assert.equal((await store.task(id)).status, "running");
    reply();
    const deadline = Date.now() + 3000;
    while ((await store.task(id)).status !== "paused") {
      assert.ok(Date.now() < deadline, "Expected pause at the completed message");
      await delay(10);
    }
  }
  return { jobs, id, store, reply, result, pause, parent };
}

test("a worker pauses at a message boundary and resumes with the same answer", { timeout: 10000 }, async t => {
  const { jobs, id, store, pause, result } = await fixture(t);
  await pause();
  assert.ok(jobs.resume(id));
  assert.equal(jobs.resume(id), false);
  assert.equal((await result).status, "completed");
  assert.equal((await store.task(id)).result, "answer");
  assert.equal(jobs.cancel(id), false);
});

test("cancelling a paused task releases the worker without publishing its answer", { timeout: 10000 }, async t => {
  const { jobs, id, pause, result } = await fixture(t);
  await pause();
  assert.ok(jobs.cancel(id));
  assert.equal(jobs.resume(id), false);
  const task = await result;
  assert.equal(task.status, "cancelled");
  assert.equal(task.result, undefined);
});

test("shutdown releases paused jobs and rejects new work", { timeout: 10000 }, async t => {
  const { jobs, store, id, pause, result } = await fixture(t);
  await pause();
  await jobs.close();
  assert.equal((await store.task(id)).status, "cancelled");
  await result;
  await assert.rejects(jobs.execute("late"), /closed/);
});

test("parent cancellation interrupts an active stream", { timeout: 10000 }, async t => {
  const { parent, result } = await fixture(t);
  parent.abort();
  assert.equal((await result).status, "cancelled");
});

test("a stopped response without evidence cannot complete a task", { timeout: 10000 }, async t => {
  const { reply, result } = await fixture(t);
  reply("  ");
  assert.equal((await result).status, "failed");
});

test("reopening a store reconciles abandoned local jobs including paused workers", async t => {
  const root = await mkdtemp(join(tmpdir(), "dots-jobs-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new Store(root);
  for (const status of ["queued", "running", "paused"]) {
    const task = await store.createTask(status);
    assert.equal(task.ownerPid, process.pid);
    await writeFile(join(root, "state", "task-" + task.id + ".json"),
      JSON.stringify({ ...task, ownerPid: 2147483647, status }));
    const restored = await new Store(root).task(task.id);
    assert.equal(restored.status, status === "running" ? "failed" : "cancelled");
    assert.match(restored.result, /Outcome unknown/);
    await assert.rejects(store.updateTask(task.id, "completed", "late"), /Invalid transition/);
  }
});
