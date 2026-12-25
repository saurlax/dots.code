import { stripVTControlCharacters } from "node:util";
import type { Agent } from "@earendil-works/pi-agent-core";
import {
  CombinedAutocompleteProvider, Container, Editor, getTerminalColorMode, Loader,
  Markdown, matchesKey, ProcessTerminal, rgbColor, Spacer, styleText, Text,
  truncateToWidth, TuiMainScreen, visibleWidth, type MarkdownTheme, type Terminal, type TextStyle,
} from "@earendil-works/pi-tui";
import { banner } from "./banner.js";

const commands = [
  { name: "help", description: "Show commands and shortcuts" },
  { name: "model", description: "Show the current model and context limit" },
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

export async function runTui(agent: Agent, terminal: Terminal = new ProcessTerminal()) {
  const ui = new TuiMainScreen(terminal, true);
  const history = new Container();
  const activity = new Container();
  const editor = new Editor(ui, {
    borderColor: mint,
    selectList: { selectedPrefix: mint, selectedText: strong, description: muted, scrollInfo: muted, noMatch: muted },
  }, { paddingX: 1 });
  // Limit completion to commands. File access stays explicit through --read.
  const completion = new CombinedAutocompleteProvider(commands, process.cwd());
  editor.setAutocompleteProvider({
    triggerCharacters: ["/"],
    getSuggestions: (lines, row, col, options) => /^\/\w*$/.test(lines[row].slice(0, col))
      ? completion.getSuggestions(lines, row, col, { ...options, force: false })
      : Promise.resolve(null),
    applyCompletion: completion.applyCompletion.bind(completion),
  });

  const { model } = agent.state;
  const name = clean(model.provider + " / " + model.id);
  let tokens = 0;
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
      const hint = busy ? "Esc cancel" : "/help  ·  Ctrl+J newline";
      const usage = tokens ? "  ·  " + tokens.toLocaleString("en-US") + " tokens" : "";
      const label = name + usage;
      const gap = width - visibleWidth(label) - visibleWidth(hint) - 2;
      return [muted(truncateToWidth(" " + label + (gap > 1 ? " ".repeat(gap) + hint : ""), width))];
    },
  });
  ui.setFocus(editor);

  function note(text: string) {
    history.addChild(new Text(text, 1, 0));
  }

  const loader = new Loader(ui, mint, muted, "Thinking");
  const tools = new Map<string, Text>();
  let answer: Markdown | undefined;
  let response = "";
  const unsubscribe = agent.subscribe(event => {
    if (closing) return;
    if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
      if (!answer) {
        note(mint("dots.code"));
        answer = new Markdown("", 1, 0, markdown, undefined, { transform: clean });
        history.addChild(answer);
        loader.setMessage("Responding");
      }
      response += event.assistantMessageEvent.delta;
      answer.setText(response);
    } else if (event.type === "message_end" && event.message.role === "assistant") {
      tokens += event.message.usage.totalTokens;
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

  async function submit(text: string) {
    if (!text || busy || closing) return;
    editor.addToHistory(text);
    if (text === "/exit") return done.resolve();
    if (text === "/clear") {
      history.clear();
      agent.reset();
      tokens = 0;
    } else if (text === "/help") {
      note(commands.map(c => mint("/" + c.name) + "  " + c.description).join("\n"));
      note(muted("Enter send · Ctrl+J newline · ↑ history · Esc cancel · Ctrl+C exit"));
    } else if (text === "/model") {
      note(strong(name) + "  ·  " + model.contextWindow.toLocaleString("en-US") + " token context");
    } else {
      note(strong("You") + "  " + clean(text));
      history.addChild(new Spacer(1));
      busy = editor.disableSubmit = true;
      cancelled = false;
      activity.addChild(loader);
      loader.setMessage("Thinking");
      loader.start();
      ui.requestRender();
      try {
        await agent.prompt(text);
        if (cancelled) note(muted("Cancelled"));
        else if (agent.state.errorMessage) {
          note(warning(agent.state.errorMessage.includes("limit of 8 model requests")
            ? "Reached the limit of 8 model requests per prompt."
            : "Request failed. Check the endpoint, model ID and credentials."));
        }
      } finally {
        loader.stop();
        activity.clear();
        tools.clear();
        answer = undefined;
        response = "";
        busy = editor.disableSubmit = false;
      }
    }
    history.addChild(new Spacer(1));
    ui.requestRender();
  }

  function exit() {
    closing = true;
    if (busy) agent.abort();
    done.resolve();
  }

  editor.onSubmit = text => { void submit(text).catch(done.reject); };
  ui.addInputListener(data => {
    if (matchesKey(data, "ctrl+c") || (matchesKey(data, "ctrl+d") && !editor.getText())) {
      exit();
    } else if (busy && matchesKey(data, "escape")) {
      cancelled = true;
      agent.abort();
    } else return;
    return { consume: true };
  });

  process.once("SIGINT", exit);
  process.once("SIGTERM", exit);
  try {
    ui.start();
    await done.promise;
  } finally {
    closing = true;
    loader.stop();
    unsubscribe();
    process.off("SIGINT", exit);
    process.off("SIGTERM", exit);
    ui.stop();
  }
}
