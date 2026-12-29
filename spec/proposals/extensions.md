# Project instructions and extensions

**Proposal for review.** Resolve workspace resources against the [selected Environment](../runtime/environments.md#session-routing). Keep discovery, sharing instructions with the model and executing code as separate decisions.

Use [the official Pi package format and SDK resource loader](pi.md#packaging-and-trust) for discovery, registration and lifecycle events. Map the following behaviors onto native extension hooks and host decisions. Keep the existing local JavaScript plugin contract available during transition.

## Project startup

1. Show the resolved root, trust status and applicable instruction files. Restrict discovery to authorized directories. Snapshot-only sessions retain their original inputs.
2. For trusted projects, read applicable `AGENTS.md` files from the root toward the target directory. More specific instructions refine broader project conventions. Display conflicts with explicit user instructions and preserve the user's decision. Keep other roots separate.
3. Index skill names, descriptions and locations from authorized project and user skill directories. Load the selected body and referenced resources on demand. Show qualified names on collisions. Preserve explicit `--skill` selections.
4. Offer `/init` to inspect build, test and repository conventions and propose an instruction file. Preview edits against the existing file and preserve user-authored sections. Writing follows [normal patch approval](access.md).

Scope trust to the resolved project and execution host. Recheck the target after symlink changes, worktree switches or host replacement. Show newly discovered executable integrations before enabling them.

## Tool sources

| Source | Discovery and lifecycle |
| --- | --- |
| MCP | Keep local stdio configuration. Add remote HTTP servers, connection status, login, reconnect, disable and revocation in `/mcp`. |
| Plugin | Inspect package identity, version, publisher, content digest, commands, skills, agents, hooks and requested host access before enabling in `/plugins`. |
| Reusable PTC script | Save reviewed source with its revision and declared inputs. Recheck each call against current grants. Keep session data scoped to the original session. |
| Web retrieval | Search returns ranked links and source metadata. Fetch returns bounded content with the final URL and truncation status under Environment egress policy. |

For remote MCP use [MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization). Scope credentials by server, account, project and authorized resource. Support login from a separate browser for remote terminals. Keep credentials out of prompts, exports and tool diagnostics. Disconnect affected transports on revocation.

Expose a searchable catalog with qualified tool names, source and purpose. Load full definitions on demand for large catalogs. Refresh on a source revision change and invalidate stale approvals. Distinguish unavailable servers from empty search results. Treat retrieved content as untrusted data.

Users can explicitly install optional plugins from a local path or registry. Built-in features depend only on [official Pi capabilities and first-party extensions](pi.md#first-party-extensions). Pin the enabled version and digest. Review expanded privileges on updates, keep the last usable version for rollback and remove registrations on disable. In-process JavaScript has host privileges. Explain this at enablement and require explicit trust before loading code.

Run lifecycle hooks in declared order at session start, before dispatch, after settlement and at session end. Revalidate modified arguments before approval. A failed mandatory precondition blocks dispatch. A post-action error preserves the original receipt and reports the hook failure separately.

## Review cases

- A project contains a new executable plugin and a skill with the same name as a user skill. Show both skill sources and leave the plugin disabled.
- A server changes a tool definition between approval and dispatch. Refresh the schema and request a new decision.
- A post-write hook fails. Show the completed write and failed hook without replaying the write.

**Open decision.** Start with explicit trust per project and review executable changes separately. Define registry signing, publisher identity and update policy before enabling unattended installation.

References — [MiniMax plugin packages](https://github.com/MiniMax-AI/minimax-code/blob/main/docs/plugins/package-format-v1.md) and [hooks](https://github.com/MiniMax-AI/minimax-code/blob/main/docs/hooks.md).
