import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify, stripVTControlCharacters } from "node:util";
import { snapshotFiles } from "../dist/packages/harness/files.js";
import { createSession } from "../dist/packages/harness/index.js";
import { createModels } from "@earendil-works/pi-ai";
import { connect, selection, router } from "../dist/packages/harness/providers.js";
import { dots, dotsProvider } from "../dist/packages/provider-dots/index.js";
import { banner } from "../dist/apps/cli/banner.js";
import { runTui } from "../dist/apps/cli/tui.js";

const cli = process.versions.bun
  ? ["--no-env-file", "apps/cli/main.ts"]
  : ["dist/apps/cli/main.js"];
const run = promisify(execFile);

test("startup art fits the terminal and matches the published text versions", async () => {
  for (const [name, plain] of [["terminal", false], ["ascii", true]]) {
    const art = await readFile("assets/brand/" + name + ".txt", "utf8");
    assert.equal(banner(80, 24, plain), art.trimEnd().replaceAll("\r\n", "\n"));
  }
  assert.equal(banner(48, 24, false), " ▄  ▄\n  ██    dots.code\n ▀  ▀");
  assert.match(banner(90, 24, true), /^[ -~\n]+$/);
  for (const columns of [8, 10, 17, 18, 40, 79, 80]) {
    for (const line of banner(columns, 24, false).split("\n")) assert.ok(line.length < columns);
  }
});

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
    if (path === undefined) return; // Hold the connection open for cancellation.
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
  t.after(() => { server.closeAllConnections(); server.close(); });
  const config = { model: "dots3-note-prev", baseUrl: "http://127.0.0.1:" + server.address().port + "/v1" };
  return { requests, config };
}

test("TUI completes commands, cancels a turn and streams the next turn with tools", { timeout: 10000 }, async t => {
  const started = Promise.withResolvers();
  const { requests, config } = await mock(t, n => {
    if (n === 1) return started.resolve();
    return n === 2 && "package.json";
  });
  const agent = await createSession(".", ["package.json"], config);
  let output = "";
  const terminal = {
    columns: 80, rows: 24, kittyProtocolActive: false,
    start(input) { this.input = input; },
    stop() { this.stopped = true; },
    hideCursor() {}, showCursor() {},
    write(data) { output += stripVTControlCharacters(data); },
  };
  const session = runTui(agent, terminal);
  t.after(async () => {
    if (!terminal.stopped) terminal.input("\x03");
    await session;
  });
  const type = text => { for (const key of text) terminal.input(key); };
  async function displayed(text) {
    const deadline = Date.now() + 3000;
    while (!output.includes(text)) {
      assert.ok(Date.now() < deadline, "Missing display text: " + text);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    output = "";
  }
  await displayed(config.model);
  type("/");
  await displayed("Show commands and shortcuts");
  type("help\r");
  await displayed("Enter send");
  type("wait\r");
  await started.promise;
  type("\x1b");
  await displayed("Cancelled");
  type("你好\ninspect\r");
  await displayed("hello world");
  assert.equal(requests.length, 3);
  assert.match(JSON.stringify(requests[1].body.messages), /你好\\ninspect/);
  assert.equal(requests[2].body.messages.at(-1).role, "tool");
  type("/clear\r");
  assert.deepEqual(agent.state.messages.map(m => m.role), ["system"]);
  type("/exit\r");
  await session;
  assert.ok(terminal.stopped);
});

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
  assert.match(JSON.stringify(last.content), /@saurlax\/dots\.code/);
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
    /Did you mean --model/.test(error.stderr) && /Usage: dots config/.test(error.stderr));
  await assert.rejects(invoke("config", "--model", "m"), /--base-url/);
  await assert.rejects(invoke("--read", "package.json", "models"), /only to prompts/);
  await assert.rejects(invoke("login", "unexpected"), error =>
    error.code === 1 && !error.stderr.includes("unexpected") && /stdin/.test(error.stderr));
});

test("Dots is the default and the CLI can switch providers without stale presets", async t => {
  const { home, invoke } = await profile(t);
  const { stdout } = await invoke("models");
  assert.match(stdout, /dots3-note-prev/);
  assert.equal(stdout.trim().split("\n").length, 1);
  await assert.rejects(invoke("-p", "hello"), /login/);
  await assert.rejects(invoke("config", "--model", "m", "--base-url", "http://example.org"), /HTTPS/);
  assert.match((await invoke("models", "openrouter", "openrouter/free")).stdout, /openrouter\/free/);
  await invoke("config", "--provider", "openrouter", "--model", "openrouter/free");
  const saved = async () => JSON.parse(await readFile(join(home, ".dots/config.json"), "utf8"));
  assert.deepEqual(await saved(), { model: "openrouter/free", baseUrl: router.baseUrl });
  await writeFile(join(home, ".env"), "DOTS_API_KEY=home-test\n");
  await assert.rejects(snapshotFiles(home, [".env"]), /credentials/);
  await assert.rejects(invoke("-p", "hello"), /login for openrouter/);
  await assert.rejects(invoke("config", "--provider", "openrouter", "--model", "missing/id"), /Unknown OpenRouter/);
  assert.equal((await saved()).model, "openrouter/free");
  await invoke("config", "--provider", "dots");
  assert.deepEqual(await saved(), dots);
});

test("Pi can register Dots alongside OpenRouter and send provider-specific headers", async () => {
  const registry = createModels();
  registry.setProvider(dotsProvider());
  registry.setProvider(router);
  for (const config of [dots, selection("openrouter", "openrouter/free")]) {
    const { provider, model, apiKey } = connect({ ...config, apiKey: "test-only" });
    assert.equal(registry.getModel(provider.id, config.model).api, model.api);
    let request;
    const stream = provider.streamSimple(model, {
      messages: [{ role: "user", content: "test", timestamp: 1 }],
    }, {
      apiKey,
      fetch: async (url, init) => {
        request = new Request(url, init);
        const choices = [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: "stop" }];
        return new Response("data: " + JSON.stringify({ choices }) + "\n\ndata: [DONE]\n\n",
          { headers: { "content-type": "text/event-stream" } });
      },
    });
    assert.equal((await stream.result()).stopReason, "stop");
    assert.equal(request.url, config.baseUrl + "/chat/completions");
    assert.equal(request.headers.get("api-key"), config === dots ? "test-only" : null);
    assert.equal(request.headers.get("authorization"), config === dots ? null : "Bearer test-only");
    if (config === dots) assert.equal(request.redirect, "error");
  }
});

test("login isolates keys by API root, including paths on the same host", async t => {
  const { home, invoke } = await profile(t);
  const { requests, config } = await mock(t, () => false);
  await writeFile(join(home, ".env"), "DOTS_API_KEY=home-test\n");
  const select = url => invoke("config", "--provider", "custom", "--model", config.model, "--base-url", url);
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
