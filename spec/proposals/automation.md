# Automation and editor clients

**Proposal for review.** Use one runtime run record for the CLI, TypeScript and Python SDKs, and editor integrations. A run represents one submitted request in a session. It can create [tasks](../runtime/tasks.md) that outlive the caller.

## Headless execution

Preserve plain text for existing `dots exec` callers and the current JSON task result. Offer explicit machine-readable result and event modes. Keep diagnostics on stderr. Validate the requested output schema before starting work. Headless runs use the selected project, Environment, model and bounded grants. When approval is required, return a blocked result with a resumable reference where available.

| Conceptual record | Required information |
| --- | --- |
| Request | Caller request ID, session or new-session intent, input, selected Environment, limits, result format and optional schema |
| Event | Run ID, monotonic sequence, event kind, related task or operation ID and scoped payload |
| Final result | Run ID, outcome, validated value or diagnostic, usage, task references, verification evidence and unresolved effects |

Record acceptance before dispatch. Reusing a caller request ID within the same authenticated scope returns the existing run for identical inputs and rejects conflicting inputs. Declare the retention period for this guarantee. After expiry require reconciliation before resubmitting a potentially state-changing request.

Stream text deltas, operation status, approvals, usage and a final result. Clients deduplicate by run and sequence and reconnect after the last processed sequence. If history has expired, return a current snapshot and identify the gap. A terminal run result remains queryable when the response connection drops.

Emit success only after requested result validation. A bounded repair turn may reformat the recorded answer without tools. On failure expose a validation diagnostic, completed effects and a nonzero exit. Distinguish invalid input, blocked, execution failure, cancellation and invalid output in machine-readable results. A successful submission of detached work returns a task reference with its actual state.

## Headless review

Reuse [interactive review coverage](interaction.md#session-operations). Each finding identifies repository, path, line range where known, severity, impact and supporting evidence. Include excluded, truncated and unreadable inputs. Preserve filename-only handling for untracked content unless separately authorized. Report review execution and a caller-selected severity gate separately. A policy requiring complete coverage fails on missing input.

## SDK and editor behavior

Expose session creation, resume, submission, event iteration, cancellation and result lookup through TypeScript and Python clients. Support asynchronous clients in both languages and a blocking Python facade. Cancellation targets a specific run and reports outstanding effects. Closing a stream releases the subscription.

The editor adapter follows [Agent Client Protocol session setup](https://agentclientprotocol.com/protocol/v1/session-setup). Negotiate capabilities before offering session loading, client files or terminals. Confirm the relationship between editor working directory and execution Environment. Label unsaved editor content with its document version. Reject edits against stale versions and request a refresh. Route permission requests to authorized clients using the runtime operation ID.

## Review cases

- A CI client loses the response after submission. The same request ID recovers the original run and one build.
- A valid patch produces malformed final JSON. Repair only the answer and preserve the original edit receipt.
- A review has zero findings but skipped a required repository. The complete-coverage gate fails.
- An editor disconnects during approval. Reopening shows the current request state and rejects a reply to an expired operation.

**Open decision.** Freeze event names, schema dialect, exit codes and retention after running identical submit, cancel, reconnect and invalid-output fixtures across the CLI and both SDKs.

References — [MiniMax headless and CI](https://code.minimax.io/docs/cli/automation) and [editor integration](https://code.minimax.io/docs/cli/integrations).
