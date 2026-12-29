# Agent harness

The harness coordinates inference, context, tool discovery, execution, and feedback. It supports Dots models and alternative providers. The execution environment, model capabilities, and current grants determine which operations are available.

## Tools and extensions

Reuse official Pi capabilities for the agent framework. dots.code maintains [first-party extensions](proposals/pi.md#first-party-extensions) for planning, goals and subagents. The host enforces grants and cancellation across all workflows.

Core capabilities include file search and editing, shell and background processes, web retrieval, browser automation, device control, agent coordination, user questions, and approval requests. Skills supply procedures. MCP servers and plugins contribute tools. Hooks can participate in the execution lifecycle.

Keep frequently used tools available within the context budget. Defer other definitions to tool search and load matching signatures when needed. Tool discovery follows the selected [Environment capabilities](runtime/environments.md#capabilities). Discovery grants no execution rights.

## Programmatic tool calling (PTC)

An agent can submit a program that calls tools sequentially or concurrently, branches on results, filters data, and returns a compact structured result. For example, a program can search for source files, read authorized matches concurrently, and return just the paths containing a symbol.

Programs run in isolation. External resources are reachable only through runtime tools subject to the [permission rules](runtime/permissions.md). A reusable script carries no authority from an earlier invocation.

Temporary session storage lets programs exchange intermediate results through operations such as `store` and `load`. Keep those results scoped to the session. When a program stops after partial execution, preserve the status of individual dispatched actions so recovery can distinguish completed, failed, and unresolved effects.

## Context management

The harness budgets model input across instructions, tool definitions, messages, tool results, and media. Keep prompt prefixes stable where possible, reuse existing results, and replace oversized outputs with bounded excerpts and references.

Automatic and user-requested compaction preserve goals, constraints, confirmed decisions, completed and pending work, verified commands, failed approaches, artifact references, and current execution state. The runtime remains authoritative for task and permission state after compaction.

Users can inspect context occupancy, token usage, cache metrics, and estimated cost where provider data permits. Identify estimates and distinguish unavailable measurements from zero.
