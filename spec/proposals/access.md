# Approvals and isolation

**Proposal for review.** The [execution host](../runtime/permissions.md) enforces an authorization ceiling. A session mode determines how requests within that ceiling are handled. Existing launch grants and mandatory local confirmations remain in force.

## Decisions at dispatch

| Mode | Within the ceiling | Missing decision |
| --- | --- | --- |
| Ask | Run previously authorized actions. Present unfamiliar effects for review. | Wait for an authorized approver |
| Auto | Apply explicit rules for recognized operations, targets and limits | Ask for ambiguous effects or unavailable classification |
| Full | Run actions covered by the selected grants without optional prompts | Stop at a mandatory confirmation or policy restriction |

An explicit denial wins. A request beyond the ceiling requires the user to change the grant separately. In plan mode allow bounded inspection only. Shell, arbitrary code, unclassified external tools and browser input remain unavailable during planning. Apply the same check to nested PTC operations, retries and child agents.

Present actor, task, resolved Environment, capability, target, intended effect and expiry. Show the patch and base revision for file edits, command and working directory for processes, and destination plus data scope for transfers. Offer deny, approve once or a scoped rule when policy allows. Rules identify the actor, resource, operation and lifetime. Show inherited rules and their source in `/permission`.

Bind the decision to the exact request and resource revision. Consume a single-use approval atomically across TUI and Web. Expiry, disconnect of a required approver, revocation or changed arguments invalidate the pending decision. Record the reason and any effects already dispatched. Keep mandatory RC and local device approvals separate.

## Writable assignments

Default parallel writers to independent worktrees for each writable repository. Show shared secondary directories and keep them read-only unless explicitly authorized. Serialize conflicting writes to a shared checkout. Before applying a patch, compare its base and affected content with the destination. Present conflicts for resolution and preserve user edits.

Use an enforcing [Environment backend](../runtime/environments.md#execution-backends) for jobs requiring filesystem or network confinement. Report actual isolation, writable mounts, egress and host privileges before launch. A local shell inherits host privileges. If required isolation is unavailable, keep the job blocked.

For managed file deletion, offer a recoverable move when the backend supports it. Record the original path, content identity and recovery expiry. Require separate approval for irreversible removal. Restore to a free path or show the conflict. Arbitrary shell commands retain their own deletion semantics.

## Review cases

- A queued write is approved in the browser while the terminal denies it. Accept only the first valid decision and report the settled state to both clients.
- An approved patch becomes stale during verification. Recompute the diff and request a new decision.
- A plugin describes a shell command as a read. The host requires the actual shell grant. Trusted in-process plugins require a separate [installation decision](extensions.md).

**Open decision.** Start Auto with deterministic rules. Evaluate an optional classifier against missed high-impact actions, excessive prompts and data disclosure before enabling it.

Reference — [MiniMax Code permission modes](https://code.minimax.io/docs/cli/security).
