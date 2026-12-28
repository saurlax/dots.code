import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { openBrowser } from "../dist/packages/harness/browser.js";

async function site(t, serve) {
  const server = createServer(serve);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return "http://127.0.0.1:" + server.address().port;
}

test("browser fills a form and blocks unrelated origins, redirects and internal URLs", { timeout: 30000 }, async t => {
  let unrelated = 0;
  const other = await site(t, (_, response) => { unrelated++; response.end("Wrong site"); });
  const origin = await site(t, (request, response) => {
    if (request.url === "/redirect") {
      response.writeHead(302, { location: other });
      return response.end();
    }
    if (request.url === "/download") {
      response.writeHead(200, { "content-disposition": "attachment; filename=file.txt" });
      return response.end("download");
    }
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    if (request.url === "/search?term=Dots") return response.end("<h1>Found Dots</h1>");
    response.end(`
      <h1>Find a project</h1><img src="${other}/asset">
      <form action="/search"><label>Project<input name="term"></label><button>Find</button></form>
      <a href="${other}">Other</a>
      <script>document.querySelector("h1").textContent = "Unexpected script"</script>
    `);
  });
  const { tools: [browser], close } = await openBrowser(origin);
  t.after(close);
  const act = async (action, args) => (await browser.execute("test", { action, ...args })).content[0].text;
  assert.match(await act("open"), /Find a project/);
  assert.match(await act("read"), /textbox "Project"/);
  for (const url of [other, "file:///tmp", "chrome://settings", "javascript:alert(1)", "data:text/html,example"]) {
    await assert.rejects(act("open", { url }), /authorized browser origin/);
  }
  await assert.rejects(act("click", { label: "Other" }), /authorized browser origin/);
  await act("fill", { label: "Project", text: "Dots" });
  assert.match(await act("click", { label: "Find" }), /Found Dots/);
  await assert.rejects(act("open", { url: "/redirect" }), /ERR_BLOCKED_BY_CLIENT/);
  await assert.rejects(act("open", { url: "/download" }), /ERR_BLOCKED_BY_CLIENT/);
  assert.equal(unrelated, 0);
});
