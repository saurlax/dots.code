import { stripVTControlCharacters } from "node:util";
import type { Agent } from "@earendil-works/pi-agent-core";
import type { Usage } from "@earendil-works/pi-ai";
import {
  CombinedAutocompleteProvider, Container, Editor, getTerminalColorMode, Loader,
  Markdown, matchesKey, ProcessTerminal, rgbColor, Spacer, styleText, Text,
  truncateToWidth, TuiMainScreen, visibleWidth, type MarkdownTheme, type Terminal, type TextStyle,
} from "@earendil-works/pi-tui";
import { banner } from "./banner.js";
import { createSideSession } from "../../packages/harness/index.js";
import { requestError, type Runtime } from "./runtime.js";
import type { startRemote } from "./remote.js";

const builtins = [
  { name: "help", description: "Show commands and shortcuts" },
  { name: "model", description: "Show the current model and context limit" },
  { name: "steer", description: "Correct the running task with /steer <message>" },
  { name: "btw", description: "Ask a separate question with /btw <question>" },
  { name: "context", description: "Show the latest main request and context limit" },
  { name: "usage", description: "Show reported token usage including side questions" },
  { name: "goal", description: "Run /goal <objective> or use status, pause, edit, resume or clear" },
  { name: "plan", description: "Draft a read-only plan: /plan [objective], status, approve or off" },
  { name: "project", description: "List attached directories and access" },
  { name: "memory", description: "Show memories for this scope" },
  { name: "compact", description: "Replace conversation context with a summary" },
  { name: "coordinator", description: "Toggle read-only delegation with /coordinator [on|off|status]" },
  { name: "subagents", description: "List session workers or start read-only research with /subagents <question>" },
  { name: "tasks", description: "Show recorded research tasks" },
  { name: "task", description: "Start read-only research with /task <question>" },
  { name: "cancel", description: "Stop a local task with /cancel <id>" },
  { name: "pause", description: "Pause a local task with /pause <id>" },
  { name: "resume", description: "Continue a paused task with /resume <id>" },
  { name: "device", description: "Show device permission" },
  { name: "remote-control", description: "Pair a browser or use /remote-control off to revoke access" },
  { name: "clear", description: "Start a new conversation with the same files" },
  { name: "exit", description: "Close dots.code" },
];

const mode = getTerminalColorMode();
const paint = (style: TextStyle) => (text: string) => process.env.NO_COLOR ? text : styleText(text, style, mode);
const mint = paint({ fg: rgbColor(91, 199, 168) });
const muted = paint({ dim: true });
const strong = paint({ bold: true });
const warning = paint({ fg: rgbColor(240, 119, 103) });
const markdown: MarkdownTheme = {
  heading: text => strong(mint(text)), link: mint, linkUrl: muted, code: mint,
  codeBlock: text => text, codeBlockBorder: muted, quote: muted, quoteBorder: mint,
  hr: muted, listBullet: mint, bold: strong, italic: paint({ italic: true }),
  strikethrough: paint({ strikethrough: true }), underline: paint({ underline: true }),
  resolveLink: url => /^https?:\/\//i.test(url) ? url : undefined,
};

function clean(text: string) {
  // oxlint-disable-next-line no-control-regex -- Strip terminal controls while preserving tabs and newlines.
  return stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
}

export async function runTui(agent: Agent, terminal: Terminal = new ProcessTerminal(), runtime?: Runtime, pairBrowser = false) {
  let remote: Awaited<ReturnType<typeof startRemote>> | undefined;
  let connection = 0;
  let compacting = false;
  const ui = new TuiMainScreen(terminal, true);
  const history = new Container();
  const activity = new Container();
  const editor = new Editor(ui, {
    borderColor: mint,
    selectList: { selectedPrefix: mint, selectedText: strong, description: muted, scrollInfo: muted, noMatch: muted },
  }, { paddingX: 1 });
  // Limit completion to commands. File access stays explicit through --read.
  const extensions = (runtime?.extensionCommands ?? []).filter(c => !builtins.some(b => b.name === c.name));
  const commands = [...builtins, ...extensions];
  const completion = new CombinedAutocompleteProvider(commands, process.cwd());
  editor.setAutocompleteProvider({
    triggerCharacters: ["/"],
    getSuggestions: (lines, row, col, options) => /^\/[\w-]*$/.test(lines[row].slice(0, col))
      ? completion.getSuggestions(lines, row, col, { ...options, force: false })
      : Promise.resolve(null),
    applyCompletion: completion.applyCompletion.bind(completion),
  });

  const { model } = agent.state;
  const name = clean(model.provider + " / " + model.id);
  const format = (value: number) => value.toLocaleString("en-US");
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: 0 };
  function record(usage: Usage) {
    totals.input += usage.input;
    totals.output += usage.output;
    totals.cacheRead += usage.cacheRead;
    totals.cacheWrite += usage.cacheWrite;
    totals.totalTokens += usage.totalTokens;
    totals.cost += usage.cost.total;
  }
  let lastInput: number | undefined;
  let side: Agent | undefined;
  let pending = 0;
  let busy = false;
  let cancelled = false;
  let closing = false;
  const done = Promise.withResolvers<void>();

  ui.addChild({
    invalidate() {},
    render(width) {
      const logo = banner(width, terminal.rows, false);
      if (!logo) return [];
      const markWidth = logo === "dots.code" ? 0 : logo.includes("dots.code") ? 6 : 12;
      const lines = logo.split("\n").map(line => " " + mint(line.slice(0, markWidth)) + strong(line.slice(markWidth)));
      return ["", ...lines, ""];
    },
  });
  ui.addChild(history);
  ui.addChild(activity);
  ui.addChild(editor);
  ui.addChild({
    invalidate() {},
    render(width) {
      const hint = busy ? "Enter queue · /steer · Esc cancel" : side ? "Esc cancel" : "/help  ·  Ctrl+J newline";
      const usage = totals.totalTokens ? "  ·  " + format(totals.totalTokens) + " tokens" : "";
      const label = (pending ? pending + " pending · " : "") + (side ? "BTW · " : "") + name + usage;
      const gap = width - visibleWidth(label) - visibleWidth(hint) - 2;
      return [muted(truncateToWidth(" " + label + (gap > 1 ? " ".repeat(gap) + hint : ""), width))];
    },
  });
  ui.setFocus(editor);

  function note(text: string) {
    history.addChild(new Text(text, 1, 0));
  }

  function notify(text: string) {
    if (closing) return;
    note(clean(text));
    ui.requestRender();
  }

  for (const message of agent.state.messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const content = typeof message.content === "string" ? message.content :
      message.content.map(part => part.type === "text" ? part.text : "").join("");
    if (content) note(strong(message.role === "user" ? "You" : "dots.code") + "  " + clean(content));
  }

  const restoredGoal = runtime?.goalStatus();
  if (restoredGoal) notify(restoredGoal);
  if (runtime?.coordinating()) notify("Coordinator mode on (read-only workers). Use /subagents to view progress.");
  if (runtime?.planning()) notify("Plan mode on (read-only). Use /plan status to review.");
  const loader = new Loader(ui, mint, muted, "Thinking");
  const tools = new Map<string, Text>();
  let answer: Markdown | undefined;
  let response = "";
  const unsubscribe = agent.subscribe(event => {
    if (closing) return;
    if (event.type === "message_start" && event.message.role === "user") {
      const content = event.message.content;
      const text = typeof content === "string" ? content : content.map(c => c.type === "text" ? c.text : "").join("");
      if (pending) pending--;
      note(strong("You") + "  " + clean(text));
      history.addChild(new Spacer(1));
      loader.setMessage("Thinking");
    } else if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
      if (!answer) {
        note(mint("dots.code"));
        answer = new Markdown("", 1, 0, markdown, undefined, { transform: clean });
        history.addChild(answer);
        loader.setMessage("Responding");
      }
      response += event.assistantMessageEvent.delta;
      answer.setText(response);
    } else if (event.type === "message_end" && event.message.role === "assistant") {
      const usage = event.message.usage;
      record(usage);
      lastInput = usage.input + usage.cacheRead + usage.cacheWrite || undefined;
      answer = undefined;
      response = "";
    } else if (event.type === "tool_execution_start") {
      const path = typeof event.args?.path === "string" ? " " + clean(event.args.path) : "";
      const line = new Text(muted("→ " + clean(event.toolName) + path), 1, 0);
      tools.set(event.toolCallId, line);
      history.addChild(line);
      loader.setMessage("Running " + clean(event.toolName));
    } else if (event.type === "tool_execution_end") {
      const path = event.result?.details?.path;
      const label = clean(event.toolName) + (typeof path === "string" ? " " + clean(path) : "");
      tools.get(event.toolCallId)?.setText(event.isError ? warning("× " + label) : mint("✓ ") + muted(label));
      tools.delete(event.toolCallId);
      loader.setMessage("Thinking");
    } else return;
    ui.requestRender();
  });

  async function askSide(question: string) {
    const branch = createSideSession(agent);
    side = branch;
    note(mint("BTW") + "  " + clean(question));
    const reply = new Markdown("", 1, 0, markdown, undefined, { transform: clean });
    history.addChild(reply);
    let body = "";
    const unsubscribeSide = branch.subscribe(event => {
      if (closing) return;
      if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
        body += event.assistantMessageEvent.delta;
        reply.setText(body);
      } else if (event.type === "message_end" && event.message.role === "assistant") {
        record(event.message.usage);
      }
      ui.requestRender();
    });
    try {
      reply.setText("Thinking…");
      ui.requestRender();
      await branch.prompt(question);
      const last = branch.state.messages.at(-1);
      if (last?.role === "assistant" && last.stopReason === "aborted") reply.setText("Cancelled");
      else if (branch.state.errorMessage || !body) reply.setText("Side question failed.");
    } finally {
      unsubscribeSide();
      side = undefined;
      if (!closing) ui.requestRender();
    }
  }

  async function submit(text: string, fromRemote = false) {
    if (!text || closing) return;
    if (fromRemote && text.startsWith("/") && !text.startsWith("/steer ")) return;
    editor.addToHistory(text);
    const steer = /^\/steer(?:\s|$)/.test(text);
    if (text === "/exit") return exit();
    if (compacting && text !== "/device off" && text !== "/remote-control off") return notify("Compacting. Send again when ready.");
    const extensionCommand = text.startsWith("/") && extensions.some(c => c.name === text.split(" ", 1)[0].slice(1));
    if (extensionCommand && (busy || runtime?.planning())) {
      return notify("Extension commands require an idle session outside plan mode.");
    }
    let goalPrompt: string | undefined;
    if (runtime && /^\/goal(?:\s|$)/.test(text)) {
      const result = runtime.goalCommand(text, busy);
      notify(result.message);
      if (!result.prompt) {
        if (!runtime.canQueue()) await runtime.persist();
        return;
      }
      goalPrompt = result.prompt;
    }
    let prompt: string | undefined;
    if (runtime && /^\/plan(?:\s|$)/.test(text)) {
      if (busy) return notify("Wait for the current response before changing plans.");
      const result = runtime.planCommand(text);
      notify(result.message);
      if (!result.prompt) {
        await runtime.persist();
        return;
      }
      prompt = result.prompt;
    }
    if (text === "/remote-control off") {
      connection++;
      remote?.close();
      remote = undefined;
      return notify("Remote access closed.");
    }
    if (text === "/remote-control") {
      const id = ++connection;
      remote?.close();
      remote = undefined;
      const { startRemote } = await import("./remote.js");
      if (closing || connection !== id) return;
      const server = await startRemote({
        agent, cancel,
        submit(input) {
          if (closing || compacting || (busy && (cancelled || runtime?.canQueue() === false)) || (!busy && input.startsWith("/steer "))) return false;
          void submit(input, true).catch(done.reject);
        },
        onClose: () => { if (connection === id) remote = undefined; },
      });
      if (closing || connection !== id) return server.close();
      remote = server;
      runtime?.connectApprover(server.requestApproval);
      return notify("Private pairing link (expires in 2 minutes)\n" + remote.url);
    }
    if (runtime && /^\/(project|device|memory|tasks|task|coordinator|subagents|pause|resume|cancel|compact)(?: |$)/.test(text)) {
      if (text === "/compact") {
        compacting = true;
        notify("Compacting · Esc cancel");
      }
      try {
        const previous = agent.state.messages;
        notify(await runtime.local(text, notify) ?? "See /help for command usage.");
        if (text === "/compact" && previous !== agent.state.messages) remote?.refresh();
      } finally {
        if (text === "/compact") compacting = false;
      }
      return;
    }
    if (/^\/btw(?:\s|$)/.test(text)) {
      const question = text.slice(4).trim();
      if (side) note(muted("A side question is already running."));
      else if (!question) note(muted("Usage: /btw <question>"));
      else return askSide(question);
    } else if (text === "/context") {
      note("Context limit: " + format(model.contextWindow) + " · Last input: " +
        (lastInput ? format(lastInput) + " tokens" : "unavailable"));
    } else if (text === "/usage") {
      note("Total tokens reported: " + (totals.totalTokens ? format(totals.totalTokens) : "unavailable"));
      if (totals.totalTokens) {
        note("Input " + format(totals.input) + " · Output " + format(totals.output) +
          " · Cache read " + format(totals.cacheRead) + " · Cache write " + format(totals.cacheWrite));
        note("Estimated cost: " + (totals.cost ? "$" + totals.cost.toFixed(6) : "unavailable"));
      }
    } else if (text === "/clear" && (busy || side)) {
      note(muted("Cancel running requests before clearing."));
    } else if (text === "/clear") {
      history.clear();
      if (runtime) runtime.clear();
      else agent.reset();
      remote?.refresh();
      if (runtime) await runtime.persist();
      for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] = 0;
      lastInput = undefined;
    } else if (text === "/help") {
      note(commands.map(c => mint("/" + c.name) + "  " + c.description).join("\n"));
      note(muted("Enter send · Ctrl+J newline · ↑ history · Esc cancel · Ctrl+C exit"));
      note(muted("While running: Enter queue · /steer correct · Esc cancel all and discard pending messages"));
    } else if (text === "/model") {
      note(strong(name) + "  ·  " + model.contextWindow.toLocaleString("en-US") + " token context");
    } else if (busy || steer) {
      const content = steer ? text.slice(6).trim() : text;
      if (!busy || !content) note(muted("Use /steer <message> while a task is running."));
      else if (cancelled || runtime?.canQueue() === false) note(muted("Finishing. Send again when idle."));
      else {
        const message = { role: "user" as const, content, timestamp: Date.now() };
        if (steer) agent.steer(message);
        else agent.followUp(message);
        pending++;
        ui.requestRender();
        return;
      }
    } else {
      busy = true;
      pending = 1;
      cancelled = false;
      activity.addChild(loader);
      loader.setMessage("Thinking");
      loader.start();
      ui.requestRender();
      try {
        if (runtime && goalPrompt) await runtime.runGoal(goalPrompt, notify);
        else if (runtime) {
          if (extensionCommand) pending = 0;
          await runtime.prompt(prompt ?? text, !fromRemote && !prompt, notify);
        } else await agent.prompt(prompt ?? text);
        if (cancelled) note(muted("Cancelled"));
        else if (agent.state.errorMessage) {
          note(warning(requestError(agent.state.errorMessage)));
        }
      } finally {
        loader.stop();
        activity.clear();
        tools.clear();
        answer = undefined;
        response = "";
        if (pending && !cancelled) note(warning("Unsent messages discarded: " + pending));
        agent.clearAllQueues();
        pending = 0;
        busy = false;
      }
    }
    history.addChild(new Spacer(1));
    ui.requestRender();
  }

  function cancel() {
    cancelled = true;
    pending = 0;
    agent.clearAllQueues();
    if (busy) {
      runtime?.pauseGoal("Cancelled. Use /goal resume to continue.");
      if (runtime) runtime.abort();
      else agent.abort();
    }
    side?.abort();
    runtime?.cancelSummary();
  }

  function exit() {
    closing = true;
    cancel();
    done.resolve();
  }

  editor.onSubmit = text => { void submit(text).catch(done.reject); };
  ui.addInputListener(data => {
    if (matchesKey(data, "ctrl+c") || (matchesKey(data, "ctrl+d") && !editor.getText())) {
      exit();
    } else if ((busy || side || compacting) && matchesKey(data, "escape")) {
      cancel();
    } else return;
    return { consume: true };
  });

  process.once("SIGINT", exit);
  process.once("SIGTERM", exit);
  try {
    ui.start();
    if (pairBrowser) await submit("/remote-control");
    await done.promise;
  } finally {
    closing = true;
    remote?.close();
    loader.stop();
    unsubscribe();
    process.off("SIGINT", exit);
    process.off("SIGTERM", exit);
    ui.stop();
    await runtime?.close();
  }
}
