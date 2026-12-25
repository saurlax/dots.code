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

In a chat, press Enter to send, Ctrl+J for a new line, or Esc to stop a response. Type `/` to browse commands, including `/model`, `/clear` and `/exit`.

Use `-p` to ask a single question and `--read` to share a file.

```sh
dots --read package.json -p "Which dependencies power this project?"
```

File access is off by default. Repeat `--read` to share more files with your provider. dots.code takes a snapshot of each selected file at startup. Files must be UTF-8 text under the current directory, up to 64 KiB each.

## Switching models

Run `dots config` to choose Dots, OpenRouter or a custom OpenAI-compatible endpoint. Use `dots models openrouter` to find model IDs. If the new provider requires a key, run `dots login` after switching.

Settings live in `~/.dots/config.json`. Keys saved through `login` are stored in plaintext in `~/.dots/auth.json`, one per API base URL.
