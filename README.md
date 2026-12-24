<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.svg">
    <img src="assets/brand/logo.svg" width="510" alt="Dots Code">
  </picture>
</h1>

[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/en/download)
[![pnpm 11.25.0](https://img.shields.io/badge/pnpm-11.25.0-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/installation)
[![Bun 1.5.0](https://img.shields.io/badge/Bun-1.5.0-14151A?logo=bun&logoColor=white)](https://bun.com/get)
[![Pi 1.11.0](https://img.shields.io/badge/Pi-1.11.0-6750A4)](https://github.com/earendil-works/pi)

Dots Code is an unofficial, community-driven coding agent for Dots models. It is not affiliated with, endorsed by, or maintained by rednote or Dots Studio.

The CLI streams answers and lets the model inspect text files you select. It supports one-shot prompts and interactive conversations with in-memory history.

## Getting started

Use Node.js 24 or newer and pnpm 11.25.0. Run these commands from the checkout.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start models
pnpm start
```

The default model is Dots3-Note Preview on the [Dots API](https://dots.ai/platform/docs). Run `pnpm start login` to save a key or use an existing `DOTS_API_KEY` entry in `~/.env`. Use `/exit` to quit or Ctrl+C to cancel and exit.

```sh
pnpm start --read package.json -p "Which dependencies power the agent?"
```

## Interactive terminal

Run `pnpm start` after building, or `pnpm dev` with Bun. The terminal UI streams Markdown, shows file tool activity, and tracks token usage reported by the model.

Type `/` to browse commands. Use `/model` to inspect the current model and context limit, `/clear` to reset the conversation while keeping the selected files, and `/help` for shortcuts.

Press Enter to send, Ctrl+J to insert a newline, and ↑ to recall a prompt. If your terminal maps Ctrl+J to Enter, type `\` before Enter to insert a newline. Esc cancels the current response and keeps the session open.

One-shot prompts and `-p` stream plain text. Interactive sessions use a line prompt when `TERM=dumb` or output is redirected.

## Configuration

Run `pnpm start config` for interactive selection. The examples below select a model for future sessions. With Bun, replace `pnpm start` with `pnpm dev`. With a standalone installation, use `dots-code`.

### Dots Studio

```sh
pnpm start models
pnpm start config --provider dots
```

The Dots provider uses `dots3-note-prev` at `https://note3-prev-api.askdiandian.com/v1`. It sends the key in the Dots `api-key` header.

### OpenRouter

```sh
pnpm start models openrouter
pnpm start models openrouter openrouter/free
pnpm start config --provider openrouter --model openrouter/free
pnpm start login
```

Pi's built-in OpenRouter provider supplies the offline chat model catalog and protocol settings. Use the exact ID from the first column. [Live availability and pricing](https://openrouter.ai/models) can change independently of the bundled catalog.

### Custom endpoint

```sh
pnpm start config --provider custom --model local-model --base-url http://127.0.0.1:8000/v1
```

Supply the model ID and API root for an OpenAI-compatible Chat Completions server. Use HTTPS for remote servers. Loopback servers also accept HTTP. Run `pnpm start login` if the endpoint requires a key.

### Local files

The CLI stores the model ID and API root in `~/.dots/config.json`. Keys entered through `login` are saved in plaintext in `~/.dots/auth.json`, indexed by the full API root including the path. Switching back reuses the saved key.

Only the official Dots endpoint falls back to `DOTS_API_KEY` in `~/.env` when it has no saved key. The CLI reads that entry without importing the file into the process environment or copying the key to the credential store.

## File access

Repeat `--read FILE` to share multiple files. The CLI excludes `.env` and `.dots/auth.json` from sharing. It snapshots each approved UTF-8 file under the current directory at startup, up to 64 KiB per file. The model receives the approved names and can request their contents throughout the session. Select files suitable for sharing with your provider. Without this flag, the model has no file tools.

Each prompt allows up to eight model requests. Editing, shell execution, and persistent session resume are planned.

## Development

Use pnpm to change dependencies and commit `pnpm-lock.yaml`. For development with [Bun](https://bun.com/get), put Bun 1.5.0 on your PATH and run `pnpm dev --help` after installing dependencies. This runs the TypeScript entry point directly. The Node.js build, tests and CLI work independently of Bun.

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start an interactive session from TypeScript with Bun |
| `pnpm lint` | Check CLI, packages and tests with Oxlint, treating warnings as errors |
| `pnpm build` | Type-check and compile TypeScript for Node.js |
| `pnpm test` | Build and run the suite with Node.js |
| `pnpm test:bun` | Build and run the same suite with Bun, exercising the TypeScript CLI |
| `pnpm start --version` | Print the CLI version |
| `pnpm build:bin` | Use Bun to build a standalone CLI for the current platform |

Both test commands use local mock servers. The standalone CLI runs without Node.js or Bun. Copy `dist/dots-code.exe` on Windows or `dist/dots-code` on macOS and Linux. It uses the same user configuration and ignores the working directory's `.env` and `bunfig.toml`.

## CI and releases

[GitHub Actions](.github/workflows/ci.yml) runs Oxlint, the TypeScript build and both test suites on branch pushes, pull requests and published releases.

Publishing a GitHub release or pre-release runs the checks, then builds a standalone CLI for Linux and macOS (x64 and arm64) and Windows (x64). Each runner starts its binary with `--version` and `--help`. Once all builds pass, the workflow attaches the five binaries and `SHA256SUMS` to the release. Pushing a tag alone does not publish binaries.

Download the file for your platform from [Releases](https://github.com/saurlax/dots-code/releases). On Linux and macOS, run `chmod +x` on the downloaded file before starting it.

## Technical references

- [CLI](apps/cli/main.ts) handles arguments and one-shot output. The [interactive UI](apps/cli/tui.ts) uses Pi TUI.
- [Harness](packages/harness/index.ts) manages Pi sessions and [file tools](packages/harness/files.ts).
- [Provider selection](packages/harness/providers.ts) routes requests to the [Dots provider](packages/provider-dots/index.ts), Pi OpenRouter, or a custom server.
- [Pi](https://github.com/earendil-works/pi) and [Dots model card](https://huggingface.co/dots-studio/dots3-note-prev)
