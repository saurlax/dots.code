# Dots Code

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

On first launch, choose a preset or type `custom`. Confirm the model ID and API base URL used by your server. OpenRouter prompts for a key before opening the chat. Use `/exit` to quit or Ctrl+C to cancel and exit.

For a local server that exposes `dots3-note-prev`, configure it once and run a single prompt.

```sh
pnpm start config --model dots3-note-prev --base-url http://127.0.0.1:8000/v1
pnpm start --read package.json -p "Which dependencies power the agent?"
```

## Configuration

Use `pnpm start` in the checkout or `dots-code` with the standalone CLI on your PATH.

| Command | Purpose |
| --- | --- |
| `dots-code --help` | Show commands and chat options |
| `dots-code help config` | Show options for configuring a server |
| `dots-code models` | List bundled presets offline |
| `dots-code config` | Select a preset or configure a custom Chat Completions endpoint |
| `dots-code login` | Enter or replace the key for the selected API root. Input is hidden. |

The presets cover [Dots3-Note Preview](https://huggingface.co/dots-studio/dots3-note-prev), [FP8](https://huggingface.co/dots-studio/dots3-note-prev-fp8), and [OpenRouter](https://openrouter.ai/dots-studio). Check your server's available IDs and support for streaming and structured tool calls. The self-hosted presets assume a running server at `http://127.0.0.1:8000/v1`.

The CLI saves your selection in `~/.dots/config.json`. Use HTTPS for remote servers. Loopback servers also accept HTTP.

```json
{
  "model": "dots-studio/dots3-note-prev",
  "baseUrl": "http://127.0.0.1:8000/v1"
}
```

For authenticated endpoints, run `dots-code login` after configuration. Keys are stored in plaintext in `~/.dots/auth.json`, indexed by the full API root including the path. Switching back to a configured endpoint reuses its saved key. Keep this file private.

## File access

Repeat `--read FILE` to share multiple files. The CLI snapshots each approved UTF-8 file under the current directory at startup, up to 64 KiB per file. The model receives the approved names and can request their contents throughout the session. Select files suitable for sharing with your provider. Without this flag, the model has no file tools.

Each prompt allows up to eight model requests. Editing, shell execution, and persistent session resume are planned.

## Development

Use pnpm to change dependencies and commit `pnpm-lock.yaml`. For development with [Bun](https://bun.com/get), put Bun 1.5.0 on your PATH and run `pnpm dev --help` after installing dependencies. This runs the TypeScript entry point directly. The Node.js build, tests and CLI work independently of Bun.

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start an interactive session from TypeScript with Bun |
| `pnpm build` | Type-check and compile TypeScript for Node.js |
| `pnpm test` | Build and run the suite with Node.js |
| `pnpm test:bun` | Build and run the same suite with Bun, exercising the TypeScript CLI |
| `pnpm start --version` | Print the CLI version |
| `pnpm build:bin` | Use Bun to build a standalone CLI for the current platform |

Both test commands use local mock servers. The standalone CLI runs without Node.js or Bun. Copy `dist/dots-code.exe` on Windows or `dist/dots-code` on macOS and Linux. It uses the same user configuration and ignores the working directory's `.env` and `bunfig.toml`.

## Technical references

- [CLI](apps/cli/main.ts) handles arguments, terminal input and streaming output.
- [Harness](packages/harness/index.ts) manages Pi sessions and [file tools](packages/harness/files.ts).
- [Provider](packages/provider-dots/index.ts) configures the Chat Completions adapter.
- [Pi](https://github.com/earendil-works/pi) and [Dots model card](https://huggingface.co/dots-studio/dots3-note-prev)
