import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { Store } from "../dist/packages/harness/store.js";

const run = promisify(execFile);
const cli = process.versions.bun ? ["--no-env-file", "apps/cli/main.ts"] : ["dist/apps/cli/main.js"];

async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), "dots-background-"));
  const dir = join(home, ".dots");
  await mkdir(dir);
  const store = new Store(dir);
  const pending = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    pending.resolve({ body: JSON.parse(data), res });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(home, { recursive: true, force: true });
  });
  const config = { model: "local", baseUrl: "http://127.0.0.1:" + server.address().port };
  await writeFile(join(dir, "config.json"), JSON.stringify(config));
  const env = { USERPROFILE: home, HOME: home };
  async function invoke(...args) {
    const { stdout } = await run(process.execPath, [...cli, ...args], { env, timeout: 10000 });
    return JSON.parse(stdout);
  }
  async function waitFor(id, status) {
    const deadline = Date.now() + 6000;
    while ((await store.task(id)).status !== status) {
      assert.ok(Date.now() < deadline, "Expected background task to become " + status);
      await delay(20);
    }
  }
  return { dir, store, invoke, waitFor, started: pending.promise };
}

test("detached research outlives the launching CLI and publishes a read-only result", { timeout: 20000 }, async t => {
  const { started, waitFor, invoke } = await setup(t);
  const { id } = await invoke("--access", "read", "background", "inspect");
  const { body, res } = await started;
  assert.deepEqual(body.tools.map(tool => tool.function.name), ["read", "glob", "search"]);
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end('data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"done"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  await waitFor(id, "completed");
  assert.equal((await invoke("tasks", id)).result, "done");
});

test("background work defaults to no files, rejects elevated access and accepts cancellation", { timeout: 20000 }, async t => {
  const { started, waitFor, invoke } = await setup(t);
  await assert.rejects(invoke("--access", "shell", "background", "run"), /accepts only/);
  const { id } = await invoke("background", "wait");
  const { body } = await started;
  assert.equal(body.tools?.length ?? 0, 0);
  assert.ok((await invoke("cancel", id)).cancelRequested);
  await waitFor(id, "cancelled");
});

test("expired worker leases surface an unknown outcome instead of repeating a request", async t => {
  const { dir, store } = await setup(t);
  const job = await store.createTask("example", undefined, undefined, true);
  await store.updateTask(job.id, "running");
  const path = join(dir, "state", "task-" + job.id + ".json");
  const data = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify({ ...data, updatedAt: Date.now() - 31000 }));
  assert.equal((await store.tasks())[0].status, "failed");
  assert.match((await store.task(job.id)).result, /Outcome unknown/);
  await assert.rejects(store.updateTask(job.id, "completed", "late"), /Invalid transition/);
});
