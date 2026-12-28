# dots.code product and architecture

**Status** — Target design. The [product README](../README.md) describes the shipping CLI.

dots.code is a local-first agent platform for programming, research, document work, and device control. **Dots** is the personal agent that coordinates work across projects. Users can talk to Dots or work directly with a project agent.

## Design map

| Question | Contract |
| --- | --- |
| Who coordinates the work and tracks completion? | [Dots and tasks](runtime/tasks.md) |
| Which files, instructions, and conversations belong together? | [Projects and sessions](runtime/projects.md) |
| Where do actions run? | [Execution environments](runtime/environments.md) |
| How do users communicate and connect remotely? | [Text, Live, and Remote Control](interaction.md) |
| What can an agent observe or change? | [Permissions and devices](runtime/permissions.md) |
| How does an agent use models and tools? | [Agent harness](harness.md) |

## Authority and client boundaries

The runtime owns session history, task state, environment references, and authorization decisions. A client presents state, submits requests, and can offer local capabilities such as a microphone. The execution host enforces access to its resources.

Terminal, desktop, web, mobile, messaging, and editor clients can expose different subsets of these operations. SDKs and headless clients follow the same execution rules.

## End-to-end behavior

1. A user attaches a frontend repository and a design folder to a project. They start a Text session and ask Dots to implement a page.
2. Dots delegates the change to a coding agent in a frontend worktree. The design folder remains shared.
3. The user connects a phone through RC, switches the session to Live, and selects the computer as the target device. The phone supplies audio.
4. With browser access, the agent opens the preview. The user asks for a layout adjustment while the coding task runs. Dots routes the correction to that task.
5. The user ends Live. Temporary Live grants expire. The coding task continues under its remaining grants and reports changes and verification results to the same session.

## CLI compatibility

Preserve interactive `dots`, multi-word positional prompts, `dots -p <prompt>`, repeatable `--read` snapshots, and the existing `login`, `config`, and `models` commands. A lone ASCII command identifier must resolve to a registered command or fail before provider selection. Use `-p` or `exec` for a literal single-word prompt. Opening a project must preserve the explicit file access limits of a snapshot-only invocation.

`dots web` starts a standalone Web UI. `dots remote-control` starts the TUI with browser pairing enabled. The TUI controls pairing through `/remote-control` and `/remote-control off`. Only the Web UI switches between Text and Live.

## Open decisions

- **Default agent.** Decide whether an interactive launch opens Dots or a project agent.
- **Runtime lifetime.** Choose when an embedded runtime suffices and when a resident process owns background tasks. Clients must explain what survives exit before detaching.
- **Model routing.** Decide how users select voice, vision, and execution models and how the client reports unavailable capabilities.
- **Device topology.** Define how a remote device advertises capabilities and how the user verifies the target before enabling cross-device input.
- **PTC defaults.** Compare task completion, request count, token use, latency, and script failures per model before enabling programmatic tool calling automatically.
