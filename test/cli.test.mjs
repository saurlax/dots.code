import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { snapshotFiles } from "../dist/packages/harness/files.js";
import { createSession } from "../dist/packages/harness/index.js";
import { dotsProvider } from "../dist/packages/provider-dots/index.js";

const cli = process.versions.bun
  ? ["--no-env-file", "apps/cli/main.ts"]
  : ["dist/apps/cli/main.js"];
const run = promisify(execFile);

async function mock(t, reply) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ authorization: req.headers.authorization, url: req.url, body: JSON.parse(body) });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (delta, finish_reason = null) => {
      const choices = [{ index: 0, delta, finish_reason }];
      res.write("data: " + JSON.stringify({ id: "response", choices }) + "\n\n");
    };
    const path = reply(requests.length);
    send({ role: "assistant" });
    if (path) {
      send({ tool_calls: [{ index: 0, id: "call_" + requests.length, type: "function",
        function: { name: "read_file", arguments: JSON.stringify({ path }) } }] });
    } else {
      send({ content: "hello " });
      send({ content: "world" });
    }
    send({}, path ? "tool_calls" : "stop");
    res.end("data: [DONE]\n\n");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const config = { model: "dots3-note-prev", baseUrl: "http://127.0.0.1:" + server.address().port + "/v1" };
  return { requests, config };
}

test("CLI streams a response after a structured tool call", async t => {
  const { requests, config } = await mock(t, n => n === 1 && "package.json");
  const { invoke } = await profile(t);
  await invoke("config", "--model", config.model, "--base-url", config.baseUrl);
  const { stdout } = await invoke("--read", "package.json", "-p", "Inspect");
  assert.equal(stdout.trim(), "hello world");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "/v1/chat/completions");
  assert.equal(requests[0].body.stream, true);
  assert.equal(requests[0].body.model, config.model);
  const last = requests[1].body.messages.at(-1);
  assert.equal(last.role, "tool");
  assert.match(JSON.stringify(last.content), /dots-code/);
});

test("history survives a second prompt and file tools are opt-in", async t => {
  const { requests, config } = await mock(t, () => false);
  const agent = await createSession(".", [], config);
  assert.equal(agent.state.tools.length, 0);
  await agent.prompt("first");
  await agent.prompt("second");
  assert.equal(agent.state.errorMessage, undefined);
  assert.match(JSON.stringify(requests[1].body.messages), /hello world/);
});

test("tool loop stops after eight requests", async t => {
  const { requests, config } = await mock(t, () => "other.txt");
  const agent = await createSession(".", ["package.json"], config);
  await agent.prompt("loop");
  assert.equal(requests.length, 8);
  assert.match(JSON.stringify(requests[1].body.messages), /File unavailable/);
  assert.match(agent.state.errorMessage, /limit/);
});

test("snapshots reject traversal, linked directories and oversized files", async t => {
  const root = await mkdtemp(join(tmpdir(), "dots-code-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await symlink(process.cwd(), join(root, "link"), "junction");
  await assert.rejects(snapshotFiles(root, [".."]), /outside/);
  await assert.rejects(snapshotFiles(root, ["link/package.json"]), /outside/);
  await writeFile(join(root, "large"), Buffer.alloc(65537));
  await assert.rejects(snapshotFiles(root, ["large"]), /64 KiB/);
});

async function profile(t) {
  const home = await mkdtemp(join(tmpdir(), "dots-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = { HOME: home, USERPROFILE: home };
  function invoke(...args) {
    return run(process.execPath, [...cli, ...args], { env, timeout: 15000 });
  }
  return { home, invoke };
}

test("CLI generates scoped help and suggests corrections before reading config", async t => {
  const { invoke } = await profile(t);
  const { stdout } = await invoke("--help");
  for (const name of ["config", "models", "login", "--read", "--print"]) assert.ok(stdout.includes(name));
  assert.doesNotMatch(stdout, /--base-url/);
  const help = await invoke("config", "--help");
  assert.equal((await invoke("help", "config")).stdout, help.stdout);
  assert.match(help.stdout, /--base-url/);
  await assert.rejects(invoke("config", "--modle", "m"), error =>
    /Did you mean --model/.test(error.stderr) && /Usage: dots-code config/.test(error.stderr));
  await assert.rejects(invoke("config", "--model", "m"), /--base-url/);
  await assert.rejects(invoke("--read", "package.json", "models"), /only to prompts/);
  await assert.rejects(invoke("login", "unexpected"), error =>
    error.code === 1 && !error.stderr.includes("unexpected") && /stdin/.test(error.stderr));
});

test("model catalog works offline and configuration is required for prompts", async t => {
  const { invoke } = await profile(t);
  const { stdout } = await invoke("models");
  assert.match(stdout, /dots3-note-prev-fp8/);
  assert.match(stdout, /dots-studio\/dots-3-note-preview/);
  await assert.rejects(invoke("-p", "hello"), /config first/);
  await assert.rejects(invoke("config", "--model", "m", "--base-url", "http://example.org"), /HTTPS/);
  assert.throws(() => dotsProvider({ model: "m", baseUrl: "https://openrouter.ai/api/v1" }), /login/);
});

test("login isolates keys by API root, including paths on the same host", async t => {
  const { home, invoke } = await profile(t);
  const { requests, config } = await mock(t, () => false);
  const select = url => invoke("config", "--model", config.model, "--base-url", url);
  for (const [url, value] of [[config.baseUrl + "/", "first-test"], [config.baseUrl + "/other", "second-test"]]) {
    await select(url);
    const result = invoke("login");
    result.child.stdin.end(value + "\n");
    const { stdout, stderr } = await result;
    assert.ok(!(stdout + stderr).includes(value));
    await invoke("-p", "test");
  }
  await select(config.baseUrl);
  await invoke("-p", "again");
  assert.deepEqual(requests.map(r => r.authorization), ["Bearer first-test", "Bearer second-test", "Bearer first-test"]);
  assert.deepEqual(JSON.parse(await readFile(join(home, ".dots/config.json"), "utf8")), config);
  const auth = join(home, ".dots/auth.json");
  await assert.rejects(snapshotFiles(home, [auth]), /credentials/);
  await writeFile(auth, "{invalid-test-data");
  await assert.rejects(invoke("-p", "hello"), error =>
    error.stderr.includes("Invalid JSON") && !error.stderr.includes("invalid-test-data"));
  assert.equal(await readFile(auth, "utf8"), "{invalid-test-data");
});

test("abort ends an in-flight request", { timeout: 5000 }, async t => {
  let started;
  const pending = new Promise(resolve => { started = resolve; });
  const server = createServer(() => started());
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const agent = await createSession(".", [], {
    model: "dots3-note-prev",
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
  });
  const turn = agent.prompt("wait");
  await pending;
  agent.abort();
  await turn;
  assert.equal(agent.state.isStreaming, false);
  assert.equal(agent.state.messages.at(-1).stopReason, "aborted");
});
