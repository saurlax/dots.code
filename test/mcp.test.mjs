import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openMcp } from "../dist/packages/harness/mcp.js";

const server = `
  const lines = require("node:readline").createInterface({input:process.stdin});
  let ready = false, cancelled;
  lines.on("line", line => {
    const {method, params, id} = JSON.parse(line);
    const send = result => console.log(JSON.stringify({jsonrpc:"2.0", id, result}));
    if (method === "initialize") {
      send({protocolVersion:params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:"example",version:"1"}});
    } else if (method === "notifications/initialized") ready = true;
    else if (method === "notifications/cancelled") cancelled = params.requestId;
    else if (method === "tools/list" && ready) {
      if (process.argv[1] === "large") return send({tools:Array.from({length:6}, (_, i) => ({
        name:"big" + i, description:"x".repeat(i ? 15000 : 70000), inputSchema:{type:"object"}
      }))});
      if (process.argv[1] === "many") return send({tools:Array.from({length:17}, (_, i) => ({
        name:i === 16 ? "echo" : "other" + i, inputSchema:{type:"object",required:["value"],properties:{value:{type:"string"}}}
      }))});
      const name = params.cursor ? "wait" : "echo";
      send({tools:[{name, inputSchema:{type:"object"}}],nextCursor:params.cursor ? undefined : "p2"});
    } else if (method === "tools/call" && params.name === "echo") {
      send({content:[{type:"text",text:JSON.stringify({
        value:params.arguments.value, leaked:!!process.env.DOTS_MCP_TEST, cancelled:!!cancelled
      })}],isError:!!params.arguments.fail});
    }
  });
`;

async function config(t, command, args) {
  const dir = await mkdtemp(join(tmpdir(), "dots-mcp-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "servers.json");
  await writeFile(file, JSON.stringify({ mcpServers: { local: { command, args } } }));
  return file;
}

test("MCP stdio initializes, paginates, isolates the environment and cancels a pending tool", async t => {
  const path = await config(t, process.execPath, ["-e", server]);
  process.env.DOTS_MCP_TEST = "marker";
  const client = await openMcp(path).finally(() => { delete process.env.DOTS_MCP_TEST; });
  try {
    assert.deepEqual(client.tools.map(t => t.name), ["mcp__local__echo", "mcp__local__wait"]);
    const [echo, wait] = client.tools;
    const controller = new AbortController();
    const pending = wait.execute("1", {}, controller.signal);
    controller.abort();
    await assert.rejects(pending, /abort/i);
    const response = await echo.execute("2", { value: "hello" });
    assert.deepEqual(JSON.parse(response.content[0].text), { value: "hello", leaked: false, cancelled: true });
    await assert.rejects(echo.execute("3", { fail: true }), /leaked/);
  } finally {
    await client.close();
  }
  await assert.rejects(client.tools[0].execute("4", {}), /closed/);
});

test("MCP reports invalid config and subprocess startup failure", async t => {
  await assert.rejects(openMcp(await config(t, "", [])), /Invalid MCP/);
  await assert.rejects(openMcp(await config(t, "dots-missing-server-executable", [])), /ENOENT|not found|disconnect/i);
});

test("large MCP catalogs support paged discovery, validated calls and bounded responses", async t => {
  const client = await openMcp(await config(t, process.execPath, ["-e", server, "many"]));
  try {
    const [search, invoke] = client.tools;
    assert.deepEqual(client.tools.map(t => t.name), ["tool_search", "mcp_invoke"]);
    const first = JSON.parse((await search.execute("1", { query: "" })).content[0].text);
    assert.equal(first.nextOffset, 5);
    const page = JSON.parse((await search.execute("2", { query: "Echo" })).content[0].text);
    assert.equal(page.tools.length, 1);
    const { name } = page.tools[0];
    await assert.rejects(invoke.execute("3", { name, arguments: {} }), /value/);
    await assert.rejects(invoke.execute("4", { name: "missing", arguments: {} }), /Unknown MCP/);
    const response = await invoke.execute("5", { name, arguments: { value: "a".repeat(70000) } });
    assert.equal(response.content[0].text.length, 65536);
    assert.match(response.content[0].text, /truncated/);
  } finally {
    await client.close();
  }
});

test("large schemas keep discovery pages parseable and advance the cursor", async t => {
  const client = await openMcp(await config(t, process.execPath, ["-e", server, "large"]));
  try {
    const page = async offset => JSON.parse((await client.tools[0].execute("1", { query: "", offset })).content[0].text);
    const skipped = await page(0);
    assert.match(skipped.error, /big0/);
    const first = await page(skipped.nextOffset);
    assert.equal(first.tools.length, 4);
    assert.equal((await page(first.nextOffset)).tools[0].name, "mcp__local__big5");
  } finally {
    await client.close();
  }
});
