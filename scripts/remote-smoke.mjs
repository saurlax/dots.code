import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { startRemote } from "../dist/apps/cli/remote.js";

test("Live speaks early, respects interruptions, and requires a gesture after reconnect", { timeout: 30000 }, async t => {
  const browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : "chrome", chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    window.spoken = [];
    window.alertsShown = [];
    window.Notification = class {
      static permission = "granted";
      constructor(_name, options) { window.alertsShown.push(options.body); }
    };
    window.SpeechRecognition = class {
      start() { window.input = this; }
      abort() { window.input = undefined; }
    };
    Object.defineProperty(window, "speechSynthesis", { value: {
      speak(phrase) { window.spoken.push(phrase.text); window.playing = true; },
      cancel() { window.playing = false; },
    } });
  });
  let emit;
  const state = { model: { id: "local" }, messages: [] };
  const cancelled = Promise.withResolvers();
  const remote = await startRemote({
    cancel: cancelled.resolve,
    agent: {
      state,
      subscribe(callback) { emit = callback; return () => {}; },
    },
    submit(text) {
      if (text.startsWith("/steer ")) return false;
      state.messages.push({ role: "user", content: text });
      emit({ type: "message_start", message: { role: "user", content: text } });
      emit({ type: "message_start", message: { role: "assistant", content: [] } });
    },
  });
  t.after(remote.close);
  const delta = text => emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } });
  const finish = () => emit({ type: "message_end", message: { role: "assistant", stopReason: "stop" } });
  await page.goto(remote.url);
  const live = page.getByRole("button", { name: "Start Live" });
  const ready = page.locator("#prompt:enabled");
  await ready.waitFor();
  assert.equal(await page.locator("header [role=status]").count(), 0);
  assert.equal(await page.locator(".toolbar").evaluate(el => getComputedStyle(el).display), "flex");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await live.waitFor();
  assert.equal(await page.locator("#send").count(), 0);
  await page.getByRole("button", { name: "Explore code" }).click();
  assert.match(await page.locator("#prompt").inputValue(), /project/);
  assert.equal(await live.count(), 0);
  await page.getByRole("button", { name: "Send", exact: true }).waitFor();
  await page.locator("#prompt").fill("/steer wait");
  await page.locator("#send").click();
  await page.getByText(/Message not accepted/).waitFor();
  assert.equal(await page.locator("#prompt").inputValue(), "/steer wait");
  await page.locator("#prompt").fill("   ");
  await live.click();
  await page.locator("#alerts").click();
  const decision = remote.requestApproval("edit", "Change <b>label</b> in index.ts");
  await page.getByText("Change <b>label</b> in index.ts", { exact: true }).waitFor();
  await page.getByText("Approve once", { exact: true }).click();
  assert.equal(await decision, true);
  await page.locator("#approvals section").waitFor({ state: "detached" });
  emit({ type: "agent_start" });
  await page.getByText("Working", { exact: true }).waitFor();
  emit({ type: "agent_end" });
  await page.getByText("Working", { exact: true }).waitFor({ state: "hidden" });
  assert.equal(await page.title(), "Agent run ended · dots.code");
  assert.deepEqual(await page.evaluate(() => window.alertsShown), ["Approval needed", "Agent run ended"]);
  const send = async text => {
    await page.locator("#prompt").fill(text);
    await page.locator("#send").click();
    await page.locator("#chat").getByText(text, { exact: true }).waitFor();
  };
  await send("First prompt");
  await page.getByRole("button", { name: "Session activity", exact: true }).click();
  await page.getByRole("heading", { name: "Tool trace" }).waitFor();
  await page.getByRole("heading", { name: "Session context" }).waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Search messages" }).click();
  await page.getByRole("searchbox").fill("first");
  await page.getByRole("button", { name: /First prompt/ }).click();
  await page.locator("#chat").getByText("First prompt").waitFor();
  delta("First sen");
  delta("tence. Unfinished");
  await page.getByText("First sentence. Unfinished").waitFor();
  assert.deepEqual(await page.evaluate(() => window.spoken), ["First sentence."]);
  await page.evaluate(() => window.input.onspeechstart());
  delta(" ending.");
  finish();
  await page.getByText("Unfinished ending.").waitFor();
  assert.equal(await page.evaluate(() => window.playing), false);
  assert.deepEqual(await page.evaluate(() => window.spoken), ["First sentence."]);
  await send("Second prompt");
  delta("你好。Next");
  finish();
  await page.getByText("你好。Next").waitFor();
  assert.deepEqual(await page.evaluate(() => window.spoken), ["First sentence.", "你好。", "Next"]);
  await page.evaluate(() => window.input.onresult({
    resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "停止操作" } }],
  }));
  await cancelled.promise;
  await page.getByRole("button", { name: "End Live" }).click();
  await live.waitFor();
  assert.equal(await page.evaluate(() => !!window.input), false);
  await live.click();
  emit({ type: "tool_execution_start", toolName: "write", toolCallId: "edit", args: { path: "app.ts", content: "new line" } });
  emit({ type: "tool_execution_end", toolCallId: "edit", isError: false });
  await page.getByText(/1 edit previews/).waitFor();
  // A replacement stream disconnects this tab. It must reconnect without restarting capture.
  await page.evaluate(async () => {
    const response = await fetch("/events", {
      method: "POST", headers: { Authorization: "Bearer " + sessionStorage.getItem("dots.rc") },
    });
    await response.body.cancel();
  });
  await page.getByText("Reconnecting…").waitFor();
  assert.equal(await page.evaluate(() => !!window.input), false);
  await ready.waitFor();
  assert.equal(await page.evaluate(() => !!window.input), false);
  await page.getByText(/1 edit previews/).waitFor();
  state.messages = [{ role: "user", content: "Prior conversation summary" }];
  remote.refresh();
  await page.locator("#chat").getByText("Prior conversation summary").waitFor();
  await page.getByText(/0 edit previews/).waitFor();
  assert.equal(await page.locator("#chat").getByText("First prompt").count(), 0);
  state.messages = [];
  remote.refresh();
  await page.locator("#chat").waitFor({ state: "detached" });
  await live.click();
  remote.close();
  await page.getByText("Disconnected", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => !!window.input), false);
});
