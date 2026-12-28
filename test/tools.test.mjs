import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createSession, createSideSession } from "../dist/packages/harness/index.js";

async function program(agent, ...codes) {
  let issued = false;
  agent.streamFunction = () => {
    const stream = createAssistantMessageEventStream();
    const stopReason = issued ? "stop" : "toolUse";
    const content = issued ? [{ type: "text", text: "Done" }] :
      codes.map((code, i) => ({ type: "toolCall", id: i ? "ptc" + i : "ptc", name: "run_code", arguments: { code } }));
    issued = true;
    stream.push({ type: "done", reason: stopReason, message: {
      role: "assistant", content, stopReason, timestamp: Date.now(),
    } });
    return stream;
  };
  const start = agent.state.messages.length;
  await agent.prompt("Run a program");
  const result = agent.state.messages.slice(start).find(m => m.role === "toolResult");
  assert.ok(result, agent.state.errorMessage);
  return result;
}

async function project(t, mode, ptc = false, ptcReadOnly = false) {
  const base = await mkdtemp(join(tmpdir(), "dots-tools-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const roots = [join(base, "app"), join(base, "docs")];
  for (const dir of roots) await mkdir(dir);
  await writeFile(join(roots[0], "app.txt"), "old");
  await writeFile(join(roots[1], "notes.txt"), "new");
  const agent = await createSession(base, [], { model: "local", baseUrl: "http://localhost" }, { roots, mode, ptc, ptcReadOnly });
  const tools = new Map(agent.state.tools.map(tool => [tool.name, tool]));
  async function run(name, args, signal) {
    const result = await tools.get(name).execute("call", args, signal);
    return result.content[0].text;
  }
  return { base, roots, agent, run, tools };
}

test("project reads cover attached directories and reflect live edits", async t => {
  const { roots, run, tools } = await project(t, "read");
  assert.equal(tools.has("write"), false);
  assert.equal(tools.has("bash"), false);
  assert.equal(tools.has("run_code"), false);
  assert.equal(await run("read", { path: "app.txt" }), "old");
  await writeFile(join(roots[0], "app.txt"), "new");
  assert.equal(await run("read", { path: "app.txt" }), "new");
  assert.equal(await run("read", { path: join(roots[1], "notes.txt") }), "new");
  assert.deepEqual((await run("glob", { pattern: "**/*.txt" })).split("\n"), [join(roots[0], "app.txt"), join(roots[1], "notes.txt")]);
  assert.match(await run("search", { query: "new", pattern: "notes.txt" }), /notes.txt:1: new/);
});

test("project writes reject escape paths, credentials, hard links and directory junctions", async t => {
  const { roots, base, run, tools } = await project(t, "write");
  assert.equal(tools.has("bash"), false);
  const outside = join(base, "secret");
  await writeFile(outside, "secret");
  await link(outside, join(roots[0], "alias"));
  await symlink(base, join(roots[0], "escape"), "junction");
  const restricted = join(roots[0], ".dots", "store");
  await mkdir(restricted, { recursive: true });
  await assert.rejects(createSession(base, [], { model: "local", baseUrl: "http://localhost" },
    { roots: [restricted], mode: "write" }), /Restricted/);
  for (const path of ["../secret", outside, ".env", ".dots/auth.json", "escape/secret", "alias"]) {
    await assert.rejects(run("read", { path }), /outside|Restricted|links/);
    await assert.rejects(run("write", { path, content: "changed" }), /outside|Restricted|links/);
    await assert.rejects(run("edit", { path, oldText: "secret", newText: "changed" }), /outside|Restricted|links/);
  }
  assert.equal(await readFile(outside, "utf8"), "secret");
});

test("writes create files exclusively and edit a unique literal match", async t => {
  const { run } = await project(t, "write");
  const path = "next.txt";
  await run("write", { path, content: "two two" });
  await assert.rejects(run("write", { path, content: "overwrite" }), /EEXIST/);
  await assert.rejects(run("edit", { path, oldText: "two", newText: "three" }), /one match/);
  await assert.rejects(run("edit", { path, oldText: "two two", newText: "lost" }, AbortSignal.abort()), /abort/i);
  assert.equal(await run("read", { path }), "two two");
  await run("edit", { path, oldText: "two two", newText: "$&" });
  assert.equal(await run("read", { path }), "$&");
});

test("shell uses primary directory and side sessions retain only read access", async t => {
  const { run, agent, roots } = await project(t, "shell", true);
  assert.equal((await run("bash", { command: process.platform === "win32" ? "cd" : "pwd" })).trim(), roots[0]);
  const side = createSideSession(agent);
  assert.deepEqual(side.state.tools.map(t => t.name), ["read", "glob", "search"]);
  assert.doesNotMatch(JSON.stringify(side.state.messages), /"run_code"|"edit"|"bash"|"write"/);
});

test("programs batch tools, isolate guest globals and retain session data", async t => {
  const { run, agent } = await project(t, "read", true);
  const execute = async code => {
    const result = await program(agent, code);
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  assert.deepEqual(await execute(`
    const files = (await tools.glob({pattern:"*.txt"})).split("\\n");
    store("data", await Promise.all(files.map(path => tools.read({path}))));
    return [typeof process, typeof require, typeof fetch, typeof tools.write];
  `), Array(4).fill("undefined"));
  assert.deepEqual(await execute('return load("data")'), ["old", "new"]);
  agent.reset();
  assert.equal(await execute('return load("data")'), null);
  await assert.rejects(execute('return tools.read({path:"../other"})'), /outside/);
  await assert.rejects(execute("return tools.read({})"), /path/);
  await assert.rejects(execute("await new Promise(() => {})"), /Unresolved/);
  await assert.rejects(run("run_code", { code: "return 1" }, AbortSignal.abort()), /abort/i);
});

test("nested calls enforce hooks and retain partial results when a later write is denied", async t => {
  const { agent, run } = await project(t, "write", true);
  agent.beforeToolCall = ({ toolCall }) => {
    if (toolCall.name === "edit") return { block: true, reason: "Edits disabled" };
  };
  agent.afterToolCall = ({ toolCall }) => {
    if (toolCall.name === "read") return { content: [{ type: "text", text: "filtered" }] };
  };
  const result = await program(agent, `
    const text = await tools.read({path:"app.txt"});
    await tools.write({path:"copy.txt", content:text});
    await tools.edit({path:"app.txt", oldText:"old", newText:"changed"});
  `);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Edits disabled/);
  assert.deepEqual(result.nestedCalls.calls.map(c => [c.name, c.status]), [["read", "ok"], ["write", "ok"], ["edit", "error"]]);
  assert.equal(await run("read", { path: "app.txt" }), "old");
  assert.equal(await run("read", { path: "copy.txt" }), "filtered");
});

test("cancellation preserves the nested calls that already completed", async t => {
  const { agent, run } = await project(t, "write", true);
  agent.afterToolCall = ({ toolCall }) => {
    if (toolCall.name === "write") agent.abort();
  };
  const result = await program(agent, `
    await tools.write({path:"copy.txt", content:"before cancellation"});
    await tools.edit({path:"app.txt", oldText:"old", newText:"changed"});
  `);
  assert.equal(result.isError, true);
  assert.deepEqual(result.nestedCalls.calls.map(c => [c.name, c.status]), [["write", "ok"]]);
  assert.equal(await run("read", { path: "app.txt" }), "old");
  assert.equal(await run("read", { path: "copy.txt" }), "before cancellation");
});

test("read-only program grants exclude direct writes and host commands", async t => {
  const { agent, tools } = await project(t, "shell", true, true);
  assert.ok(tools.has("write") && tools.has("bash"));
  const result = await program(agent, "return Object.keys(tools).sort()");
  assert.deepEqual(JSON.parse(result.content[0].text), ["glob", "read", "search"]);
});

test("a busy guest leaves the host responsive to cancellation and subsequent programs", async t => {
  const { agent } = await project(t, "read", true);
  let interrupted = false;
  agent.afterToolCall = ({ toolCall }) => {
    if (toolCall.name === "read") {
      const timer = setTimeout(() => {
        interrupted = true;
        agent.abort();
      }, 100);
      t.after(() => clearTimeout(timer));
    }
  };
  const result = await program(agent, 'await tools.read({path:"app.txt"}); while (true) {}');
  assert.equal(interrupted, true);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /abort/i);
  assert.equal((await program(agent, "return 42")).content[0].text, "42");
});

test("program calls in one response commit storage in order", async t => {
  const { agent } = await project(t, "write", true);
  await program(agent, 'store("a",1)', 'store("b",2)');
  const result = await program(agent, 'return [load("a"),load("b")]');
  assert.deepEqual(JSON.parse(result.content[0].text), [1, 2]);
});

test("edits preserve the BOM and cancelled creation leaves no target", async t => {
  const { roots, run } = await project(t, "write");
  const path = join(roots[0], "bom.txt");
  await assert.rejects(run("write", { path, content: "partial" }, AbortSignal.abort()), /abort/i);
  await run("write", { path, content: "\uFEFFa" });
  await run("edit", { path, oldText: "a", newText: "b" });
  assert.equal(await readFile(path, "utf8"), "\uFEFFb");
});
