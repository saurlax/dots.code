import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Store } from "../dist/packages/harness/store.js";
import { deviceTools } from "../dist/packages/harness/device.js";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "dots-store-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, store: new Store(root) };
}

test("projects canonicalize roots, share directories and keep files on deletion", async t => {
  const { root, store } = await fixture(t);
  const app = join(root, "app");
  const docs = join(root, "docs");
  const src = join(app, "src");
  await mkdir(src, { recursive: true });
  await mkdir(docs);
  const empty = await store.createProject("Empty");
  assert.deepEqual(empty.roots, []);
  const first = await store.createProject("App", [app, docs, app]);
  await store.createProject("Shared", [app]);
  assert.deepEqual(first.roots, [await realpath(app), await realpath(docs)]);
  assert.equal((await store.matchingProjects(src)).length, 2);
  await store.updateProject("App", { roots: [docs, app], settings: { model: "example" } });
  assert.equal((await new Store(root).project(first.id)).roots[0], await realpath(docs));
  await assert.rejects(store.updateProject("App", { roots: [join(root, "missing")] }));
  assert.equal((await store.project("App")).settings.model, "example");
  await store.deleteProject("App");
  assert.equal((await store.matchingProjects(src)).length, 1);
  assert.equal(await realpath(docs), first.roots[1]);
});

test("project edits reject stale directory and settings snapshots", async t => {
  const { store, root } = await fixture(t);
  const other = new Store(root);
  const p = await store.createProject("Shared", [root]);
  await other.updateProject(p.id, { roots: [], settings: { model: "new" } }, p.updatedAt);
  await assert.rejects(store.updateProject(p.id, { roots: p.roots }, p.updatedAt), /changed elsewhere/);
  await assert.rejects(store.updateProject(p.id, { settings: { note: "old" } }, p.updatedAt), /changed elsewhere/);
  const current = await store.project(p.id);
  assert.deepEqual(current.roots, []);
  assert.deepEqual(current.settings, { model: "new" });
});

test("project deletion preserves attached sessions and memories", async t => {
  const { store } = await fixture(t);
  const project = await store.createProject("Linked");
  const session = await store.createSession({ projectId: project.id, name: "Keep" });
  const memory = await store.remember("Keep", project.id);
  await assert.rejects(store.deleteProject(project.id), /saved sessions/);
  await store.updateSession(session.id, { archived: true });
  await store.deleteSession(session.id);
  await assert.rejects(store.deleteProject(project.id), /memories/);
  await store.forget(memory.id, project.id);
  await store.deleteProject(project.id);
  assert.deepEqual(await store.projects(), []);
});

test("two writers recover an abandoned lock without losing serialization", async t => {
  const { store, root } = await fixture(t);
  const lock = join(root, "state", "write.lock");
  await mkdir(lock, { recursive: true });
  await writeFile(join(lock, "2147483647-00000000-0000-0000-0000-000000000000"), "");
  const results = await Promise.allSettled([store.createProject("One"), new Store(root).createProject("One")]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.match(results.find(result => result.status === "rejected").reason.message, /already exists/);
  assert.equal((await readdir(join(root, "state"))).some(name => name.startsWith("write.lock")), false);
});

test("saving a session strips grants and provider data and preserves independent branches", async t => {
  const { root, store } = await fixture(t);
  const messages = [
    { role: "system", content: "original access", timestamp: 1 },
    { role: "user", content: "question", timestamp: 2 },
    { role: "user", content: "DOTS_API_KEY=example-credential", timestamp: 3 },
  ];
  const saved = await store.createSession({ name: "Main", messages, apiKey: "example-credential" });
  const file = join(root, "state", "session-" + saved.id + ".json");
  assert.doesNotMatch(await readFile(file, "utf8"), /original access|example-credential/);
  const branch = await store.branchSession(saved.id, "Branch", 1);
  assert.deepEqual(branch.messages, [messages[1]]);
  await Promise.all([store.updateSession(saved.id, { archived: true }),
    new Store(root).updateSession(saved.id, { name: "Saved" })]);
  const restored = await store.session(saved.id);
  assert.equal(restored.archived, true);
  assert.equal(restored.name, "Saved");
  await store.deleteSession(saved.id);
  assert.deepEqual(await store.sessions(), [branch]);
  await assert.rejects(store.session("../auth"), /Invalid session ID/);
  await assert.rejects(store.deleteSession("../auth"), /Invalid session ID/);
});

test("task transitions reject stale completions and memories stay scoped", async t => {
  const { root, store } = await fixture(t);
  const project = await store.createProject("Demo");
  const other = new Store(join(root, "elsewhere"));
  await store.remember("personal");
  const entry = await store.remember("specific", project.id);
  assert.deepEqual((await store.memories()).map(m => m.text), ["personal"]);
  assert.deepEqual(await other.memories(), []);
  await assert.rejects(store.editMemory(entry.id, "wrong"), /scope/);
  await assert.rejects(store.forget(entry.id, "other"), /scope/);
  await store.editMemory(entry.id, "updated", project.id);
  assert.equal((await store.memories(project.id))[0].text, "updated");
  await store.forget(entry.id, project.id);
  assert.deepEqual(await store.memories(project.id), []);
  const session = await store.createSession({ name: "Example", projectId: project.id });
  const task = await store.createTask("Inspect", session.id);
  assert.equal(task.projectId, project.id);
  await assert.rejects(store.updateTask(task.id, "completed"), /Invalid transition/);
  await store.updateTask(task.id, "running");
  await store.updateTask(task.id, "waiting");
  await store.updateTask(task.id, "cancelled", "Stopped");
  await assert.rejects(store.updateTask(task.id, "completed", "Late"), /Invalid transition/);
  assert.equal((await new Store(root).task(task.id)).result, "Stopped");
});

test("concurrent resumptions cannot overwrite a newer transcript", async t => {
  const { root, store } = await fixture(t);
  const original = await store.createSession({ name: "Shared" });
  const outcomes = await Promise.allSettled(["first", "second"].map(content =>
    new Store(root).updateSession(original.id, {
      messages: [{ role: "user", content, timestamp: 1 }],
    }, original.updatedAt)));
  const saved = outcomes.filter(r => r.status === "fulfilled");
  assert.equal(saved.length, 1);
  assert.match(outcomes.find(r => r.status === "rejected").reason.message, /changed elsewhere/);
  assert.ok(saved[0].value.updatedAt > original.updatedAt);
  assert.deepEqual(await store.session(original.id), saved[0].value);
});

test("invalid session data surfaces without overwriting the file", async t => {
  const { root, store } = await fixture(t);
  const session = await store.createSession({ name: "Test" });
  const file = join(root, "state", "session-" + session.id + ".json");
  await writeFile(file, "{");
  await assert.rejects(store.updateSession(session.id, { name: "New" }), SyntaxError);
  assert.equal(await readFile(file, "utf8"), "{");
});

test("device tools reject unauthorized requests before any host action", async () => {
  if (process.platform !== "win32") {
    assert.throws(() => deviceTools("observe"), /requires Windows/);
    return;
  }
  const read = deviceTools("observe");
  for (const action of ["invoke", "set", "key", "click", "scroll"]) {
    await assert.rejects(read[0].execute("a", { action }), /observation-only/);
  }
  await assert.rejects(read[0].execute("a", { action: "screenshot" }), /Select a window/);
  await assert.rejects(deviceTools("observe", false)[0].execute("a", { action: "screenshot" }), /unavailable/);
  const control = deviceTools("control");
  await assert.rejects(control[0].execute("b", { action: "set" }), /Select a window/);
  await assert.rejects(control[0].execute("b", { action: "click", window: "bad", x: 3, y: -4 }), /coordinates/);
  await assert.rejects(control[0].execute("b", { action: "scroll", window: "bad", x: 0, y: 1, delta: 8 }), /wheel/);
  await assert.rejects(control[0].execute("b", { action: "key", window: "bad", key: "Enter" }), /navigation/);
  control.revoke();
  await assert.rejects(control[0].execute("c", { action: "windows" }), { name: "AbortError" });
  await assert.rejects(control[0].execute("c", { action: "key", window: "bad", key: "ArrowLeft" }), { name: "AbortError" });
});

test("project identity survives redaction and active tasks hold the project", async t => {
  const { root, store } = await fixture(t);
  const dir = join(root, "Bearer test");
  await mkdir(dir);
  const project = await store.createProject("Bearer test", [dir]);
  assert.equal(project.name, "Bearer test");
  assert.deepEqual(project.roots, [await realpath(dir)]);
  const task = await store.createTask("Review", undefined, project.id);
  await assert.rejects(store.deleteProject(project.id), /active tasks/);
  await store.updateTask(task.id, "cancelled");
  await store.deleteProject(project.id);
});
