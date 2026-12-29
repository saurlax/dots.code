import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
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
import { openRuntime } from "../dist/apps/cli/runtime.js";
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
    const path = await reply(requests.length);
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
    res.write('data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3,"total_tokens":15}}\n\n');
    res.end("data: [DONE]\n\n");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const config = { model: "dots3-note-prev", baseUrl: "http://127.0.0.1:" + server.address().port + "/v1" };
  return { requests, config };
}

async function openTui(t, reply, withRuntime = false) {
  const { requests, config } = await mock(t, reply);
  const runtime = withRuntime ? await openRuntime({ read: ["package.json"] }, config) : undefined;
  const agent = runtime?.agent ?? await createSession(".", ["package.json"], config);
  let output = "";
  const terminal = {
    columns: 80, rows: 24, kittyProtocolActive: false,
    start(input) { this.input = input; },
    stop() { this.stopped = true; },
    hideCursor() {}, showCursor() {},
    write(data) { output += stripVTControlCharacters(data); },
  };
  const session = runTui(agent, terminal, runtime);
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
  return { agent, requests, terminal, session, type, displayed };
}

test("a plan submission reserves the turn before same-tick clear or follow-up input", { timeout: 10000 }, async t => {
  const { type, displayed, requests } = await openTui(t, () => false, true);
  type("/plan Inspect only\r/clear\r");
  await displayed("hello world");
  assert.equal(requests.length, 1);
  assert.match(JSON.stringify(requests[0].body.messages), /Plan mode is read-only/);
});

test("TUI blocks goals during planning and interrupts an active goal with Esc", { timeout: 10000 }, async t => {
  const started = Promise.withResolvers();
  const { type, displayed, requests } = await openTui(t, () => started.resolve(), true);
  type("/plan\r/goal Verify checkout\r");
  await displayed("Approve the plan");
  assert.equal(requests.length, 0);
  type("/plan off\r/goal Verify checkout\r");
  await started.promise;
  type("\x1b");
  await displayed("Cancelled");
  type("/goal status\r");
  await displayed("Goal paused");
  assert.equal(requests.length, 1);
});

test("TUI goal controls stay local while workers are busy and after a round limit", { timeout: 10000 }, async t => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { type, displayed, requests } = await openTui(t, async n => {
    if (n === 1) {
      started.resolve();
      await release.promise;
    }
    return false;
  }, true);
  type("/goal Check tests\r");
  await started.promise;
  type("/goal pause\r");
  await displayed("Goal paused");
  type("/goal clear\r");
  await displayed("Goal cleared");
  release.resolve();
  await displayed("hello world");
  type("/goal --rounds 1 Inspect files\r");
  await displayed("Round limit reached");
  assert.equal(requests.length, 2);
});

test("TUI pairs and revokes a browser without interrupting local chat", { timeout: 10000 }, async t => {
  const { type, displayed, requests } = await openTui(t, () => false);
  type("/remote-control\r");
  await displayed("Private pairing link");
  type("/remote-control off\r");
  await displayed("Remote access closed");
  assert.equal(requests.length, 0);
  type("continue locally\r");
  await displayed("hello world");
});

test("TUI completes commands, cancels a turn and streams the next turn with tools", { timeout: 10000 }, async t => {
  const started = Promise.withResolvers();
  const { agent, requests, terminal, session, type, displayed } = await openTui(t, n => {
    if (n === 1) return started.resolve();
    return n === 2 && "package.json";
  });
  type("/");
  await displayed("Show commands and shortcuts");
  type("help\r");
  await displayed("Enter send");
  type("wait\r");
  await started.promise;
  type("discard follow-up\r/steer discard correction\r");
  type("\x1b");
  await displayed("Cancelled");
  type("你好\ninspect\r");
  await displayed("hello world");
  assert.equal(requests.length, 3);
  assert.doesNotMatch(JSON.stringify(requests.slice(1)), /discard/);
  assert.match(JSON.stringify(requests[1].body.messages), /你好\\ninspect/);
  assert.equal(requests[2].body.messages.at(-1).role, "tool");
  type("/clear\r");
  assert.deepEqual(agent.state.messages.map(m => m.role), ["system"]);
  type("/exit\r");
  await session;
  assert.ok(terminal.stopped);
});

async function holdMainTask(t, expectedRequests) {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const last = Promise.withResolvers();
  const ui = await openTui(t, n => {
    if (n === 1) {
      started.resolve();
      return release.promise;
    }
    if (n === expectedRequests) last.resolve();
    return false;
  });
  ui.type("main task\r");
  await started.promise;
  async function resume() {
    release.resolve(false);
    await last.promise;
  }
  return { ...ui, resume };
}

function userPrompt({ body }) {
  const { role, content } = body.messages.at(-1);
  assert.equal(role, "user");
  return typeof content === "string" ? content : content.map(part => part.text).join("");
}

test("TUI steers before submitting queued follow-ups in order", { timeout: 10000 }, async t => {
  const { requests, type, resume } = await holdMainTask(t, 4);
  type("first follow-up\rsecond follow-up\r/steer correction\r");
  await resume();
  assert.deepEqual(requests.map(userPrompt), ["main task", "correction", "first follow-up", "second follow-up"]);
});

test("TUI answers a side question during a task without adding it to the main conversation", { timeout: 10000 }, async t => {
  const { requests, type, displayed, resume } = await holdMainTask(t, 3);
  type("/context\r");
  await displayed("Context limit");
  type("/usage\r");
  await displayed("Total tokens");
  assert.equal(requests.length, 1);
  type("/btw side question\r");
  await displayed("hello world");
  assert.equal(userPrompt(requests[1]), "side question");
  assert.match(JSON.stringify(requests[1].body.messages), /main task/);
  type("continue task\r");
  await resume();
  const messages = requests[2].body.messages;
  assert.doesNotMatch(JSON.stringify(messages), /side question/);
  assert.equal(messages.filter(m => m.role === "assistant").length, 1);
  assert.equal(userPrompt(requests[2]), "continue task");
});

test("TUI distinguishes latest main input from cumulative usage including side questions", { timeout: 10000 }, async t => {
  const { type, displayed } = await openTui(t, () => false);
  type("main\r");
  await displayed("15 tokens");
  type("/btw side\r");
  await displayed("30 tokens");
  type("/context\r/usage\r");
  await displayed("Last input: 12 tokens");
  type("/usage\r");
  await displayed("Total tokens reported: 30");
  type("/clear\r/usage\r");
  await displayed("Total tokens reported: unavailable");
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

test("CLI projects bind sessions, memory and independent read-only tasks", { timeout: 30000 }, async t => {
  const { invoke, home } = await profile(t);
  const { requests, config } = await mock(t, () => false);
  await invoke("config", "--model", config.model, "--base-url", config.baseUrl);
  const json = async (...args) => JSON.parse((await invoke(...args)).stdout);
  const project = await json("project", "create", "example", process.cwd(), home);
  assert.equal(project.roots.length, 2);
  const scope = ["--project", project.id];
  const memory = await json(...scope, "memory", "add", "Prefer small patches");
  await assert.rejects(invoke("memory", "forget", memory.id), /scope/);
  await invoke(...scope, "--memory", "--save", "first", "--access", "read", "--ptc", "-p", "alpha");
  const [saved] = await json("sessions");
  assert.equal(saved.projectId, project.id);
  assert.match(JSON.stringify(requests[0].body.messages), /Prefer small patches/);
  assert.ok(requests[0].body.tools.some(tool => tool.function.name === "run_code"));
  await invoke("--resume", saved.id, "-p", "beta");
  assert.match(JSON.stringify(requests[1].body.messages), /alpha/);
  assert.doesNotMatch(JSON.stringify(requests[1].body.messages), /Prefer small patches/);
  assert.equal(requests[1].body.tools?.length ?? 0, 0);
  const copy = await json("sessions", "branch", saved.id);
  assert.notEqual(copy.id, saved.id);
  await invoke("sessions", "archive", copy.id);
  await assert.rejects(invoke("--resume", copy.id, "-p", "denied"), /Unarchive/);
  const task = await json(...scope, "--access", "write", "task", "research");
  assert.equal(task.status, "completed");
  assert.equal(task.result, "hello world");
  assert.deepEqual(requests[2].body.tools.map(tool => tool.function.name), ["read", "glob", "search"]);
  assert.equal((await json("tasks", task.id)).projectId, project.id);
});

test("worktree changes only the primary repository and resume requires the same checkout", { timeout: 30000 }, async t => {
  const { invoke, home } = await profile(t);
  const { requests, config } = await mock(t, () => false);
  const repo = join(home, "main");
  const other = join(home, "feature");
  await run("git", ["init", "-q", repo]);
  await run("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com",
    "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "initial"]);
  await invoke("config", "--model", config.model, "--base-url", config.baseUrl);
  await invoke("project", "create", "demo", repo, process.cwd());
  await run(process.execPath, [...cli, "project", "worktree", "demo", other], {
    env: { HOME: home, USERPROFILE: home, GIT_DIR: join(home, "missing.git") }, timeout: 15000,
  });
  await invoke("--project", "demo", "--worktree", other, "--access", "read", "--save", "feature", "-p", "check");
  const [saved] = JSON.parse((await invoke("sessions")).stdout);
  const tool = requests[0].body.tools.find(t => t.function.name === "read");
  assert.ok(tool.function.description.includes(JSON.stringify([other, process.cwd()])));
  await assert.rejects(invoke("--resume", saved.id, "-p", "wrong checkout"), /original primary/);
  assert.equal(requests.length, 1);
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

test("a queued follow-up gets its own eight-request budget", async t => {
  const { requests, config } = await mock(t, n => n !== 8 && "other.txt");
  const agent = await createSession(".", ["package.json"], config);
  const turn = agent.prompt("first");
  agent.followUp({ role: "user", content: "second", timestamp: Date.now() });
  await turn;
  assert.equal(requests.length, 16);
  assert.equal(userPrompt(requests[8]), "second");
  assert.match(agent.state.errorMessage, /limit of 8 model requests/);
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

test("dots web starts a standalone UI and exits on browser disconnect", { timeout: 15000 }, async t => {
  const { home, invoke } = await profile(t);
  await invoke("config", "--model", "local", "--base-url", "http://localhost:1234");
  const received = Promise.withResolvers();
  const release = Promise.withResolvers();
  const gate = createServer(async (_, response) => {
    received.resolve();
    await release.promise;
    response.end();
  });
  await new Promise(resolve => gate.listen(0, "127.0.0.1", resolve));
  t.after(() => { release.resolve(); gate.closeAllConnections(); gate.close(); });
  const extension = join(home, "delay.mjs");
  await writeFile(extension, `export default pi => {
    pi.on("input", async () => {
      await fetch("http://127.0.0.1:${gate.address().port}");
      return { action: "handled" };
    });
  };`);
  await writeFile(join(home, ".dots/settings.json"), JSON.stringify({ packages: [extension] }));
  const child = spawn(process.execPath, [...cli, "web"], {
    // Bun's source entry runs the web asset builder with Node from the toolchain PATH.
    env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = once(child, "exit");
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const lines = createInterface({ input: child.stdout });
  const first = await lines[Symbol.asyncIterator]().next();
  assert.ok(!first.done && first.value.startsWith("http://127.0.0.1:"));
  const { origin, hash } = new URL(first.value);
  const page = await fetch(origin);
  assert.match(await page.text(), /id="live"/);
  const post = (route, key, body) => fetch(origin + route, {
    method: "POST", body, headers: { Origin: origin, Authorization: "Bearer " + key },
  });
  const paired = await post("/pair", hash.slice(1));
  assert.equal(paired.status, 200);
  const key = await paired.text();
  assert.equal((await post("/send", key, "first")).status, 202);
  await received.promise;
  assert.equal((await post("/send", key, "second")).status, 409);
  release.resolve();
  assert.equal((await post("/revoke", key)).status, 204);
  assert.equal((await exited)[0], 0);
});

test("CLI generates scoped help and suggests corrections before reading config", async t => {
  const { invoke } = await profile(t);
  await assert.rejects(invoke("webui"), error =>
    error.code === 1 && /unknown command 'webui'.*dots web/.test(error.stderr) && !/login/.test(error.stderr));
  await assert.rejects(invoke("bogus-command"), /unknown command/);
  const { stdout } = await invoke("--help");
  assert.match(stdout, /\bremote-control\b/);
  assert.doesNotMatch(stdout, /^  (rc|live)\s/m);
  await assert.rejects(invoke("remote-control"), /requires an interactive terminal.*dots web/);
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
