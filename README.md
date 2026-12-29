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

[Documentation](https://saurlax.github.io/dots.code/docs/) · [Releases](https://github.com/saurlax/dots.code/releases)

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

## Bundled extensions

The CLI ships with three enabled extensions. Use `--disable-extension` once per extension to turn it off for one launch.

```sh
dots --disable-extension dots-goal --disable-extension dots-subagents
```

| Extension | Terminal commands |
| --- | --- |
| `dots-plan` | `/plan` |
| `dots-goal` | `/goal` |
| `dots-subagents` | `/coordinator`, `/subagents`, `/task`, `/pause`, `/resume`, `/cancel` |

Saved sessions retain disabled extension state until you clear the conversation. Resume an active plan with `dots-plan` enabled. Both `--bot` and `dots task` require `dots-subagents`.

Each directory under `extensions/` is a pnpm workspace with its own Pi package manifest. Run `pnpm --filter @saurlax/dots-plan test` to test one package. The bundled commands use Pi command registration and require the dots.code host for session state, permissions and worker execution.

## Plan mode

In the terminal, enter `/plan <objective>` to request a proposal or `/plan` to start read-only planning. The agent keeps trusted file inspection and read-only delegation when available. Shell, writes, programmatic calls, browser, device and external tools are unavailable during planning. Trusted local plugins still run with host privileges.

Use `/plan status` to review the current revision. Send feedback to request changes. A complete draft uses `<plan>...</plan>`. Use `/plan approve` to accept it, then send instructions to proceed under the original grants. Use `/plan off` to discard the plan. Saved sessions retain their plan. Clearing or branching starts without a plan.

## Goals

In the terminal, use `/goal Fix checkout and verify the failing test` to continue working for up to three rounds. Set a total limit with `/goal --rounds 5 <objective>` (1–20). Each round can include multiple model requests and tool calls under your current grants. Approve or leave plan mode before starting or resuming a goal.

Use `/goal` or `/goal status` to inspect progress and the model's reported evidence or blocker. Repeated answers, interrupted responses and new queued or steering input pause automatic continuation. Use `/goal pause` to finish the current request without starting another round, or Esc to interrupt it. Use `/goal edit <objective>` while idle, then `/goal resume` to continue. Editing preserves the rounds already used. Raise the total limit with `/goal resume --rounds 8`.

Use `/goal clear` to remove the objective while keeping the conversation and any changes. Saved sessions restore unfinished active goals paused. Clearing the conversation or branching starts without a goal.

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

## Pi packages

Install a trusted [Pi package](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/docs/packages.md) from a local directory, extension file, npm or Git. Installing an extension authorizes its code to run with your user privileges in future chats. Review the source first. Local paths stay linked to their original files.

```sh
dots install ./my-package
dots list
dots
dots remove ./my-package
```

For registry and Git sources, use `npm:package-name@version` or `git:github.com/owner/repository@ref`. Use the source shown by `dots list` to remove it. Restart the chat to pick up changes.

dots.code uses `~/.dots` as Pi's agent directory. Package registrations live in `~/.dots/settings.json`, with managed packages under `npm/` and `git/`. Third-party packages load only after explicit registration. Project and global Pi extensions stay separate. Existing `--plugin` files still use the dots.code hook interface.

Installed packages can provide tools, hooks, skills, prompt templates and terminal commands. Type `/` to browse commands. Run extension commands locally while idle and outside plan mode. The terminal supports text notifications. Pi-specific interactive widgets, theme switching and extension-private history across restarts are outside this integration. Plan mode limits the model's tools. Installed extension code retains host privileges.

## Dots and tasks

Start `dots --bot --access read` or enter `/coordinator on` in the terminal to have the main agent delegate independent research questions and review the results. Workers receive the question, project instructions and authorized read tools. The main agent keeps its existing grants. Use `/coordinator` to toggle, `/coordinator status` to inspect the mode or `/coordinator off` to stop automatic delegation. Saved sessions retain the mode. Clearing or branching starts with it off.

Use `/subagents <question>` or `/task <question>` to start read-only research in either mode. Submit multiple questions to run them concurrently. Use `/subagents` for this session's workers, `/tasks` for project tasks, and `/pause <id>`, `/resume <id>`, or `/cancel <id>` for local jobs. Switching modes leaves existing jobs running. Exiting the runtime stops its workers. Results remain available through `dots tasks <id>`.

For scripts, `dots exec "question"` prints a response. `dots --access read task "question"` records a read-only task and prints its JSON result.

Use `dots --project shop --access read background "Trace the checkout flow"` for a separate worker that survives terminal exit. Inspect the returned ID with `dots tasks <id>` or request cancellation with `dots cancel <id>`. Background workers accept read-only file access and use the saved model configuration.

## Web UI, Remote Control and Live

Run `dots web` to start the Web UI without a terminal chat. Open the private link printed in the terminal. Type a message to reveal the send arrow. Press Ctrl+C in the host terminal to stop the server.

From source, run `pnpm dev -- web`. The first launch builds the Next.js static export in `apps/web`. Run `pnpm build:web` to prepare the assets separately. Both the npm CLI and the standalone binary serve the bundled UI from the pairing server.

Run `dots remote-control` to start a terminal chat with browser pairing enabled. In an existing terminal chat, use `/remote-control` to issue a fresh link and `/remote-control off` to revoke access while continuing locally. Open the private, single-use link within two minutes. The browser can view the conversation, send instructions, and cancel work using the host session's active tool grants.

Use `dots --access write --rc-approve remote-control` to require browser approval for each proposed write. With `--rc-approve`, the browser reviews direct writes, shell commands, device actions, browser calls and external tool calls. Programmatic tool calls are restricted to reads. Disconnecting or waiting 60 seconds denies a pending action. Device actions still require local confirmation. You can enable browser notifications with **Alerts**.

Live is available only in the Web UI. With the message box empty, select the waveform (**Start Live**) and allow microphone access to speak. Speaking interrupts playback. Say “stop” to cancel the current request. Select **End Live** to stop voice input. Browser speech recognition may use an online service. Use a browser with Web Speech recognition and speech synthesis support.

The default listener uses loopback. To pair a phone on your private network, set `DOTS_RC_HOST` to the computer's private IPv4 address and set `DOTS_RC_CERT` and `DOTS_RC_KEY` to the PEM certificate and key paths. The phone must trust the certificate for that address. Pairing a phone leaves execution on the host.

## Switching models

Run `dots config` to choose Dots, OpenRouter or a custom OpenAI-compatible endpoint. Use `dots models openrouter` to find model IDs. If the new provider requires a key, run `dots login` after switching.

Settings live in `~/.dots/config.json`. Keys saved through `login` are stored in plaintext in `~/.dots/auth.json`, one per API base URL.

## Documentation site

Edit the MDX guides in `apps/docs/content/docs`. Run `pnpm dev:docs` for a local preview or `pnpm build:docs` to export the site to `apps/docs/out`. GitHub Actions checks documentation pull requests and publishes changes from `main` to [GitHub Pages](https://saurlax.github.io/dots.code/).
