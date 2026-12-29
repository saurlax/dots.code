import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);

async function profile(t) {
  const home = await mkdtemp(join(tmpdir(), "dots-packages-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const project = join(home, "project");
  await mkdir(project);
  const agent = join(home, ".dots");
  const env = { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: join(home, ".pi", "agent") };
  const invoke = async source => {
    const script = `
      import { Command } from "commander";
      import { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";
      import { registerPackages, installedResources, packageDir } from "./dist/apps/cli/packages.js";
      process.chdir(${JSON.stringify(project)});
      const cli = new Command();
      registerPackages(cli);
      const command = (...args) => cli.parseAsync(args, { from: "user" });
      ${source}
    `;
    const args = process.versions.bun ? ["--no-env-file"] : ["--input-type=module"];
    return run(process.execPath, [...args, "-e", script], { env, windowsHide: true, timeout: 30000 });
  };
  return { project, agent, invoke, global: env.PI_CODING_AGENT_DIR };
}

test("package commands trust only explicitly registered packages and leave local sources intact", { timeout: 30000 }, async t => {
  const { project, global, agent, invoke } = await profile(t);
  const local = join(project, "my package");
  const file = join(local, "extension.js");
  await mkdir(local);
  await writeFile(join(local, "package.json"), JSON.stringify({ type: "module", pi: { extensions: ["./extension.js"] } }));
  await writeFile(file, "export default function(pi) { pi.registerCommand('sample', {handler() {}}); }");
  for (const dir of [global, join(project, ".pi")]) {
    await mkdir(join(dir, "extensions"), { recursive: true });
    await writeFile(join(dir, "settings.json"), JSON.stringify({ packages: ["./decoy.js"] }));
    await writeFile(join(dir, "extensions", "untrusted.js"), "throw Error('Unexpected discovery')");
  }
  const { stdout } = await invoke(`
    await command("install", ${JSON.stringify(local)});
    await command("list");
    const loader = new DefaultResourceLoader({
      cwd: process.cwd(), agentDir: packageDir(), settingsManager: SettingsManager.inMemory({}, { projectTrusted: false }),
      noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true,
      ...await installedResources(),
    });
    await loader.reload();
    const { extensions, errors } = loader.getExtensions();
    console.log(JSON.stringify([errors, extensions.map(e => [...e.commands.keys()])]));
    await command("remove", "./my package");
    await command("list");
  `);
  assert.match(stdout, /my package/);
  assert.match(stdout, /\[\[\],\[\["sample"\]\]\]/);
  assert.doesNotMatch(stdout, /decoy/);
  assert.match(stdout, /No packages installed/);
  assert.deepEqual(JSON.parse(await readFile(join(agent, "settings.json"), "utf8")).packages, []);
  assert.match(await readFile(file, "utf8"), /sample/);
});

test("missing packages stay missing and unregistered Git checkouts cannot be removed", { timeout: 30000 }, async t => {
  const { invoke, agent } = await profile(t);
  const git = join(agent, "git", "example.org", "team", "existing");
  await mkdir(git, { recursive: true });
  await writeFile(join(git, "README.md"), "keep");
  await writeFile(join(agent, "settings.json"), JSON.stringify({ packages: ["npm:absent", "git:example.org/team/missing"] }));
  const { stdout } = await invoke(`
    await command("list");
    console.log("Loaded", (await installedResources()).additionalExtensionPaths.length);
    for (const args of [["remove", "git:example.org/team/existing"], ["install", "npm:../other"], ["install", "git:example.org/team/existing@ref/../../other"]]) {
      try { await command(...args); } catch (error) { console.log(error.message); }
    }
  `);
  assert.match(stdout, /npm:absent \(missing\)/);
  assert.match(stdout, /git:example.org\/team\/missing \(missing\)/);
  assert.match(stdout, /Loaded 0/);
  assert.match(stdout, /Package not installed/);
  assert.equal(stdout.match(/Use npm:name/g)?.length, 2);
  assert.equal(await readFile(join(git, "README.md"), "utf8"), "keep");
});

test("the dots runtime loads explicit Pi tools and commands while preserving plan restrictions", { timeout: 30000 }, async t => {
  const { project, invoke } = await profile(t);
  await mkdir(join(project, ".pi"));
  await writeFile(join(project, ".pi", "APPEND_SYSTEM.md"), "Untrusted system prompt");
  await writeFile(join(project, "AGENTS.md"), "Untrusted instructions");
  await writeFile(join(project, "sample.ts"), `
    export default function(pi) {
      let registered = false;
      pi.on("before_agent_start", event => {
        if (registered || event.prompt !== "plan") return;
        registered = true;
        pi.registerTool({
          name: "plan_time_tool", label: "New", description: "Registered while planning",
          parameters: { type: "object", properties: {} },
          async execute() { return { content: [], details: {} }; }
        });
      });
      pi.registerCommand("sample", { handler(args, ctx) {
        pi.registerTool({
          name: "late_tool", label: "Late", description: "Late registration",
          parameters: { type: "object", properties: {} },
          async execute() { return { content: [], details: {} }; }
        });
        ctx.ui.notify("hello " + args);
      } });
      pi.registerTool({
        name: "sample_tool", label: "Sample", description: "Sample tool",
        parameters: { type: "object", properties: {} },
        async execute() { return { content: [{ type: "text", text: "extension result" }], details: {} }; }
      });
    }
  `);
  const { stdout } = await invoke(`
    import assert from "node:assert/strict";
    import { sep } from "node:path";
    import { createSideSession } from "./dist/packages/harness/index.js";
    import { openRuntime } from "./dist/apps/cli/runtime.js";
    import { createAssistantMessageEventStream, getCurrentTools } from "@earendil-works/pi-ai";
    await command("install", "./sample.ts");
    const review = await openRuntime({ readOnlyTask: true }, { model: "local", baseUrl: "http://localhost" });
    assert.deepEqual(review.extensionCommands, []);
    assert.ok(!review.agent.state.tools.some(t => t.name === "sample_tool"));
    await review.close();
    const runtime = await openRuntime({ access: "read", ptc: true, rcApprove: true }, { model: "local", baseUrl: "http://localhost" });
    const approvals = [];
    runtime.connectApprover(async name => { approvals.push(name); return true; });
    const active = () => runtime.agent.state.tools.map(tool => tool.name);
    assert.ok(runtime.extensionCommands.some(c => c.name === "sample"));
    await runtime.prompt("/sample world", true, console.log);
    assert.ok(active().includes("sample_tool"));
    assert.ok(!active().includes("bash"));
    assert.deepEqual(createSideSession(runtime.agent).state.tools.map(tool => tool.name).sort(), ["glob", "read", "search"]);
    await runtime.local("/plan");
    assert.deepEqual(active().sort(), ["glob","read","search"]);
    await runtime.local("/plan off");
    assert.ok(active().includes("sample_tool"));
    assert.ok(active().includes("late_tool"));
    let turn = 0;
    const declarations = [];
    runtime.agent.streamFunction = (model, context) => {
      declarations.push(getCurrentTools(context.messages).map(t => t.name).sort());
      assert.doesNotMatch(JSON.stringify(context.messages), /Untrusted system prompt|Untrusted instructions/);
      const payload = JSON.stringify(context.messages);
      assert.ok(!payload.includes(process.cwd().split(sep).join("/")));
      assert.ok(!payload.includes(JSON.stringify(JSON.stringify(process.cwd())).slice(1, -1)));
      const stream = createAssistantMessageEventStream();
      const stopReason = turn++ === 0 ? "toolUse" : "stop";
      const content = stopReason === "stop" ? [{ type: "text", text: "done" }] :
        [{ type: "toolCall", id: "call", name: "sample_tool", arguments: {} }];
      stream.push({ type: "done", reason: stopReason, message: {
        role: "assistant", content, timestamp: Date.now(), stopReason, model: model.id, provider: model.provider, api: model.api,
        usage: { input: 1, output: 1, totalTokens: 2, cacheRead: 0, cacheWrite: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      } });
      return stream;
    };
    await runtime.prompt("run sample");
    const result = runtime.agent.state.messages.find(m => m.role === "toolResult");
    assert.deepEqual(declarations[0], active().sort());
    assert.equal(result.content[0].text, "extension result");
    assert.deepEqual(approvals, ["sample_tool"]);
    await runtime.local("/plan");
    await runtime.prompt("plan");
    assert.deepEqual(declarations.at(-1), ["glob", "read", "search"]);
    await runtime.local("/plan off");
    await runtime.local("/coordinator on");
    await runtime.prompt("delegate");
    assert.ok(declarations.at(-1).includes("delegate"));
    assert.ok(declarations.at(-1).includes("late_tool"));
    assert.ok(declarations.at(-1).includes("plan_time_tool"));
    const count = declarations.length;
    const pending = runtime.prompt("cancel during preflight");
    runtime.abort();
    await pending;
    assert.equal(declarations.length, count);
    runtime.clear();
    await runtime.prompt("new context");
    assert.equal(declarations.length, count + 1);
    assert.ok(declarations.at(-1).includes("sample_tool"));
    assert.doesNotMatch(JSON.stringify(runtime.agent.state.messages), /run sample/);
    await runtime.close();
  `);
  assert.match(stdout, /hello world/);
});

test("Pi discovers the commands in each bundled extension manifest", { timeout: 30000 }, async t => {
  const { invoke } = await profile(t);
  const root = join(process.cwd(), "extensions");
  await invoke(`
    import assert from "node:assert/strict";
    import { join } from "node:path";
    const expected = {
      "dots-plan": ["plan"],
      "dots-goal": ["goal"],
      "dots-subagents": ["cancel", "coordinator", "pause", "resume", "subagents", "task"],
    };
    for (const name of Object.keys(expected)) await command("install", join(${JSON.stringify(root)}, name));
    const loader = new DefaultResourceLoader({
      cwd: process.cwd(), agentDir: packageDir(), settingsManager: SettingsManager.inMemory({}, { projectTrusted: false }),
      noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true,
      ...await installedResources(),
    });
    await loader.reload();
    const { extensions, errors } = loader.getExtensions();
    assert.deepEqual(errors, []);
    assert.equal(extensions.length, 3);
    for (const [name, commands] of Object.entries(expected)) {
      const entry = extensions.find(e => e.commands.has(commands[0]));
      assert.deepEqual([...entry.commands.keys()].sort(), commands, name);
    }
  `);
});

test("launch overrides preserve dormant state and enforce saved plan restrictions", { timeout: 30000 }, async t => {
  const { invoke } = await profile(t);
  await invoke(`
    import assert from "node:assert/strict";
    import { openRuntime } from "./dist/apps/cli/runtime.js";
    import { store } from "./dist/apps/cli/projects.js";
    const config = { model: "local", baseUrl: "http://localhost" };
    const goal = { objective: "Verify", revision: 1, status: "paused", rounds: 1, limit: 3, detail: "paused" };
    const { id } = await store.createSession({ name: "test", coordinator: true, goal });
    const options = { resume: id, disableExtension: ["dots-subagents", "dots-goal"] };
    await assert.rejects(openRuntime({ ...options, bot: true }, config), /requires dots-subagents/);
    const runtime = await openRuntime(options, config);
    assert.deepEqual(runtime.commands.list().map(c => c.name), ["plan"]);
    assert.equal(runtime.commands.disabled("/goal resume"), "dots-goal");
    assert.equal(runtime.goalStatus(), undefined);
    assert.equal(runtime.coordinating(), false);
    assert.ok(!runtime.agent.state.tools.some(t => t.name === "delegate"));
    await runtime.local("/plan");
    await runtime.close();
    const saved = await store.session(id);
    assert.deepEqual(saved.goal, goal);
    assert.equal(saved.coordinator, true);
    await assert.rejects(openRuntime({ resume: id, access: "write", disableExtension: ["dots-plan"] }, config), /active plan/);
    const restored = await openRuntime({ resume: id }, config);
    assert.equal(restored.planning(), true);
    assert.equal(restored.coordinating(), true);
    assert.match(restored.goalStatus(), /Verify/);
    await restored.close();
    const fresh = await openRuntime({ disableExtension: ["dots-plan"] }, config);
    assert.equal(fresh.commands.has("/plan"), false);
    assert.equal(fresh.commands.has("/goal"), true);
    await fresh.close();
  `);
});
