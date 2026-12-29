# Official Pi integration and first-party extensions

**Design decision.** Reuse only official Pi packages, APIs and examples for the agent framework. dots.code owns the implementation, tests and releases of its built-in workflows. Community extensions stay outside the product dependency graph, including transitive workflow dependencies and copied implementations.

## Proposed host

The current application constructs an Agent from `@earendil-works/pi-agent-core`. Its local JavaScript plugin entry accepts tools and before/after tool hooks. A Pi coding-agent extension also needs command registration, lifecycle events, session entries and, in some cases, a terminal UI.

Evaluate embedding the [Pi coding-agent SDK](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/docs/sdk.md) alongside the existing Pi packages at their shared version. Use the SDK's resource loader, extension binding and session operations. Provide the selected model, approved tools, settings and session storage explicitly. Limit discovery to approved resources. Verify disabled built-in tools remain unavailable to model requests and programmatic calls.

| Owner | Responsibility |
| --- | --- |
| Pi | Agent loop, streaming, steering, follow-ups, session tree, compaction, extension lifecycle and resource loading |
| dots.code host | Project and Environment selection, provider credentials, grants, approvals, task receipts, remote clients and device control |
| First-party extensions | Workflow commands, policy, prompts, extension state and client-facing status |

Use one session writer and one continuation scheduler per active operation. Expose Pi events to clients through the host. A TUI-only extension declares that constraint. Web and headless clients must surface unsupported prompts or commands before starting dependent work.

## First-party extensions

| Extension | Owns | Host enforcement |
| --- | --- | --- |
| `dots-plan` | Plan mode, draft revisions, review and acceptance | Restrict planning to authorized reads, including nested calls. Plan acceptance preserves the existing permission ceiling. |
| `dots-goal` | Objective revisions, completion criteria, pause and resume, continuation decisions | Serialize turns, enforce limits and cancellation, and record usage and evidence. |
| `dots-subagents` | Delegation, worker lifecycle, result collection and Coordinator mode | Bind each child to an Environment, enforce inherited grants and track task outcomes. |

Each extension works independently. A goal can proceed in the main Session without subagents. Coordinator mode changes the main agent's delegation policy within `dots-subagents`. When planning is active, delegated work inherits its read-only ceiling and execution waits for plan approval. Only `dots-goal` decides whether the objective needs another autonomous turn. Child completion supplies evidence to that decision.

Evaluate the [official Pi SDK examples](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/examples/sdk/14-codemode-mcp.ts) for tool search, MCP and programmatic calls. Preserve existing isolation, cancellation, remote approvals and PTC storage when adopting official facilities.

## Packaging and trust

Use the [Pi package format](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/docs/packages.md) and [extension API](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/docs/extensions.md). Bundle the first-party extensions with dots.code. A clean installation must support the three workflows without fetching community packages. Pin reviewed versions and include licenses in distribution checks. Verify both npm and standalone builds load the same package assets without requiring a separate global Pi installation.

Keep user-installed packages distinct from bundled packages. Display the active source and version. Resolve duplicate commands explicitly before activation. Treat executable extensions as trusted host code. Inspect subprocess creation, direct filesystem access, credential discovery and automatic project loading before bundling. Tool grants govern host-mediated operations and cannot confine arbitrary in-process code.

Keep explicit user-installed plugins separate from built-in workflows. Preserve legacy `--plugin` loading. Disabling all user plugins must leave the built-in commands and their stored state usable.

## Adoption checks

1. Run an isolated SDK session with no file grants, then a snapshot-only session. Verify that unrelated project instructions, plugins, shell tools and personal Pi settings remain outside both sessions.
2. Load `dots-goal` with no user plugins. Start, pause, resume and clear a goal. Steer while a continuation is pending. Verify exactly one continuation and no work after cancellation.
3. Navigate the session tree, fork, restart and resume. Verify the selected history and extension state. No copied goal or child starts automatically.
4. Run `dots-subagents` under `dots-plan`. Test a child against a denied write, remote approval timeout and parent cancellation. Keep detached execution unavailable if the child cannot enforce those decisions.
5. Exercise a terminal prompt, Web reconnect and non-interactive run. Verify unsupported UI requirements are visible and the existing session remains readable if an extension is removed.

**Open decision.** Approve SDK dependencies and persistence migration after the isolated checks establish compatibility. Keep the existing storage authoritative until a reversible import and rollback have been demonstrated.
