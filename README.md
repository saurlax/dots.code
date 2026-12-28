<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.svg">
    <img src="assets/brand/logo.svg" width="510" alt="dots.code">
  </picture>
</h1>

[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/en/download)
[![pnpm 11.25.0](https://img.shields.io/badge/pnpm-11.25.0-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/installation)
[![Bun 1.5.0](https://img.shields.io/badge/Bun-1.5.0-14151A?logo=bun&logoColor=white)](https://bun.com/get)
[![Pi 1.11.0](https://img.shields.io/badge/Pi-1.11.0-6750A4)](https://github.com/earendil-works/pi)

dots.code is a community-built terminal coding assistant for Dots models. Ask a quick question or start a conversation about files you choose to share. The project is independent of rednote and Dots Studio.

## Getting started

Install with Node.js 24+ and have your [Dots API key](https://dots.ai/platform/docs) ready.

```sh
npm install -g @saurlax/dots.code
dots login
dots
```

The default model is Dots3-Note Preview. Skip `login` if you already have `DOTS_API_KEY` in `~/.env`.

For standalone builds, see [Releases](https://github.com/saurlax/dots.code/releases). To run from source, use `pnpm install --frozen-lockfile` followed by `pnpm dev` with Bun or `pnpm build` and `pnpm start` with Node.js.

## Usage

In a chat, press Enter to send and Ctrl+J for a new line. Type `/` to browse commands, including `/model`, `/clear` and `/exit`.

While dots.code is working, press Enter to queue a follow-up. Use `/steer <message>` to correct the current task after the current response and its tool calls finish. Corrections take priority over queued follow-ups. Esc cancels active requests, including any side question, and discards pending messages.

Use `/btw <question>` to ask one side question at a time from a snapshot of the conversation. Its answer stays out of the main conversation. `/context` shows the model's context limit and latest reported main input size. `/usage` shows reported token totals for the main conversation and side questions since the last `/clear`.

Use `-p` to ask a single question and `--read` to share a file.

A single word such as `webui` is treated as a command name. Use `dots -p hello` or `dots exec hello` to send a single word to the model.

```sh
dots --read package.json -p "Which dependencies power this project?"
```

File access is off by default. Repeat `--read` to share more files with your provider. dots.code takes a snapshot of each selected file at startup. Files must be UTF-8 text under the primary directory, up to 64 KiB each.

## Projects and conversations

Create a project with any number of directories. The first directory is primary. Start a saved conversation, then use its ID to continue.

```sh
dots project create shop ./web ./api
dots project show shop
dots --project shop --access read --save onboarding
dots sessions
dots --access read resume <id>
dots sessions branch <id> experiment
dots sessions archive <id>
```

Use `dots project attach shop ./docs` to add a directory and `dots project primary shop ./api` to change the default. Use `dots project set shop instructions "Run focused tests"` for project instructions. In chat, `/project` shows the active roots. A session tied to a different primary path requires its original path to resume.

For Git projects, `dots project worktree shop ../experiment` creates a detached checkout of the primary repository at HEAD. Use `dots --project shop --worktree ../experiment --access write` to work there. **Secondary directories stay shared**, including writes. `dots --project shop review` sends bounded staged and unstaged changes and untracked filenames for review. Check the changes for private data first.

Use `dots --project shop memory add "Prefer small patches"` to save a project preference. Omit `--project` for personal memory. Include `--memory` when starting a conversation to share the selected scope with the provider. Use `dots memory --help` for editing and removal.

Saved transcripts, tool output, tasks, and memory live in plaintext under `~/.dots/state`. Resume sends saved history to the currently configured provider. Grant tools again for each launch. `/clear` clears the current conversation, including its saved history. `/compact` replaces it with a model summary. Branch first to keep a copy.

## Agent tools

| Option | Grant |
| --- | --- |
| `--access read` | Read, glob, and search live files in attached directories or the current directory |
| `--access write` | Also create files and replace unique text matches |
| `--access shell` | Also run unrestricted host shell commands with your user privileges, including outside the project |
| `--ptc` | Use the granted project tools from QuickJS programs with temporary session storage |
| `--skill path/to/SKILL.md` | Include the selected instructions. Repeat for multiple skills |
| `--mcp servers.json` | Start trusted local stdio servers and expose their tools |
| `--plugin extension.mjs` | Execute trusted local JavaScript with host privileges. Export Pi `tools`, `beforeToolCall`, or `afterToolCall` |
| `--browser http://localhost:5173` | Open, inspect, click, and fill static HTML on one origin in an isolated Edge or Chrome session |
| `--device observe` | Inspect Windows UI controls and, with an image-capable model, capture a selected window after local confirmation |
| `--device control` | Also invoke controls, enter text, click, scroll, and send navigation keys with local confirmation. Revoke with `/device off` |

Use `--access` separately from `--read`. Browser tools require a local Chrome or Edge installation and disable page scripts, downloads, and redirects. MCP configuration follows `{"mcpServers":{"example":{"command":"example-server","args":["--stdio"]}}}`. Only use trusted servers and plugins. They run independently of project file restrictions.

## Dots and tasks

Start `dots --bot --access read` to let Dots delegate research to read-only agents. Use `/task <question>` for independent background research, `/tasks` for progress, and `/pause <id>`, `/resume <id>`, or `/cancel <id>` for local jobs. Exiting the runtime stops its workers. Results remain available through `dots tasks <id>`.

For scripts, `dots exec "question"` prints a response. `dots --access read task "question"` records a read-only task and prints its JSON result.

Use `dots --project shop --access read background "Trace the checkout flow"` for a separate worker that survives terminal exit. Inspect the returned ID with `dots tasks <id>` or request cancellation with `dots cancel <id>`. Background workers accept read-only file access and use the saved model configuration.

## Switching models

Run `dots config` to choose Dots, OpenRouter or a custom OpenAI-compatible endpoint. Use `dots models openrouter` to find model IDs. If the new provider requires a key, run `dots login` after switching.

Settings live in `~/.dots/config.json`. Keys saved through `login` are stored in plaintext in `~/.dots/auth.json`, one per API base URL.
