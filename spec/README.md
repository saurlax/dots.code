# dots.code product and architecture

**Status** — Target design. The [product README](../README.md) describes the shipping CLI.

dots.code is a local-first agent platform for programming, research, document work, and device control. **Dots** is the user's personal assistant across projects. Users can talk to Dots without choosing a project or work directly in a project session. A project session can optionally [coordinate workers](proposals/work.md#project-coordination).

## Design map

| Question | Contract |
| --- | --- |
| Who coordinates the work and tracks completion? | [Dots and tasks](runtime/tasks.md) |
| Which files, instructions, and conversations belong together? | [Projects and sessions](runtime/projects.md) |
| How can a message cite another conversation? | [Session references](runtime/session-references.md) |
| Where do actions run? | [Execution environments](runtime/environments.md) |
| How do users view and control an Environment’s browser or desktop? | [Browser and desktop capabilities](runtime/interactive-targets.md) |
| How do users communicate and connect remotely? | [Text, Live, and Remote Control](interaction.md) |
| What can an agent observe or change? | [Permissions and devices](runtime/permissions.md) |
| How does an agent use models and tools? | [Agent harness](harness.md) |
| Which capabilities come from official Pi packages and which does dots.code own? | [Pi integration and first-party extensions](proposals/pi.md) |

## Proposals for review

The [shared interaction model](runtime/interactive-targets.md#shared-interaction-model) and [browser execution strategy](runtime/interactive-targets.md#browser-execution) are design decisions. Start with the [Pi integration proposal](proposals/pi.md). The workflows below describe desired user outcomes, including ideas from [MiniMax Code](https://github.com/MiniMax-AI/minimax-code). Use official Pi capabilities and implement product workflows in first-party extensions. Storage choices and rollout remain open.

| Review order | Proposal | Decision to review |
| --- | --- | --- |
| 1 | [Plans, goals and assignments](proposals/work.md#goal-controls) | How should autonomous work pause, resume and prove completion? Which tasks survive exit? |
| 2 | [Approvals and isolation](proposals/access.md) | Which actions can run unattended? When does a worker need its own checkout? |
| 3 | [Interactive workflows](proposals/interaction.md) | Should rewind affect conversation history alone or also restore files? |
| 4 | [Models and context](proposals/inference.md) | Which models may receive context for compression or advice? |
| 5 | [Project instructions and extensions](proposals/extensions.md) | Which workspace resources load automatically after trust is granted? |
| 6 | [Automation and editors](proposals/automation.md) | Which event and result contracts should stabilize before SDK release? |

For an end-to-end review, follow a request to fix a failing checkout test through plan approval, an isolated worker, independent verification, and publication of the reviewed patch. Each proposal includes failure cases that can change the outcome.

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
- **Device trust.** Choose how to enroll and revoke remote host identities. Verify the [proposed binding flow](runtime/interactive-targets.md#discovery-and-binding) against host replacement and reconnection before enabling remote input.
- **PTC defaults.** Compare task completion, request count, token use, latency, and script failures per model before enabling programmatic tool calling automatically.
