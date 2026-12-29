# Plans, goals and assignments

**Proposal for review.** A user can start with [Dots](../runtime/tasks.md) or a project session. Both use the same task lifecycle. The default launch destination remains open.

Implement planning, goals and delegation in [first-party extensions](pi.md#first-party-extensions) named `dots-plan`, `dots-goal` and `dots-subagents`. Coordinator mode belongs to `dots-subagents`. Keep authorization, cancellation and verified task outcomes under host control.

## From request to completion

1. Enter plan mode with `/plan`. The agent inspects authorized inputs, asks questions and drafts a plan. During planning the host permits only operations classified as read-only under the [access proposal](access.md). Show intended changes, affected Environments, dependencies, verification and unresolved choices.
2. The user edits, rejects or accepts a plan revision. Record the accepted revision with the task. Return to review when a change expands scope, targets or externally visible effects. Execution still requires action grants.
3. Use `/goal <objective>` for autonomous continuation. Record success criteria, budget, deadline, owner and allowed Environments. A goal can start directly or reference an approved plan. An ordinary response ends a turn. A goal continues while it has an actionable next step, remaining budget and valid grants.
4. Before each continuation, compare the latest evidence with the criteria. Ask for missing decisions, wait for dependencies or pause when progress stalls. At the budget limit stop new dispatch, reconcile in-flight operations and show unmet criteria. Extending a budget requires a new user decision.
5. Publish a result with links to the relevant change, commands, observed outcomes and unresolved effects. Each criterion needs corresponding evidence. A failing check remains visible even if the user accepts a partial deliverable.

## Goal controls

A goal is a continuation policy for the current Session. `dots-goal` owns the objective, revision and continuation decisions. The host enforces task limits and records usage and evidence. Link delegated work through task IDs. A [session reference](../runtime/session-references.md), fork or rewind can carry a description of the objective without activating it.

For example, `/goal Reduce checkout p95 below 120 ms on the agreed benchmark, keep all correctness tests green and report both runs` creates two checks and a reporting requirement. A faster run with a failing test remains incomplete. If the benchmark is missing, report the missing input and retain any independently verified results.

| Action | Runtime effect |
| --- | --- |
| `/goal <objective>` | Show the objective, checks and limits. Create and schedule one task after resolving material ambiguity. Offer edit or explicit replacement when a goal already exists. |
| `/goal` | Inspect the active revision, status, owner, elapsed execution time, usage, remaining allowance, latest evidence and next step or blocker. |
| `/goal pause` | Stop scheduling continuations and request a safe pause for owned work. Show outstanding effects until settled. Let the user investigate in ordinary turns. |
| `/goal edit` | Pause continuation, preview the changed criteria and commit a new revision. Retain usage and revalidate evidence against the new criteria. |
| `/goal resume` | Recheck the revision, Environments, grants, limits, blockers and outstanding work. Schedule only when there is no active turn for the task. |
| `/goal clear` | Disable continuation and detach the current goal. Request a safe pause for ongoing work. Preserve history, files, usage and task receipts. Offer explicit task cancellation separately. |

### Continuation and stop conditions

At each turn boundary reconcile tool receipts and child results before evaluating the current objective. Apply pending user corrections before scheduling the next turn. Serialize continuation decisions per task and revision. Replaying a client request or reconnecting a second client must not start a second turn. A late result remains evidence for its original revision.

| Display reason | Authoritative task state | Next action |
| --- | --- | --- |
| Active | Queued or Running | Execute the next eligible step or observe existing work |
| User pause or repeated lack of progress | Paused | Show the last attempt and wait for resume or revised instructions |
| Missing input, permission or dependency | Waiting | Show the exact blocker, then recheck after it resolves |
| Provider usage limit | Waiting | Show the reset time when available. Retry within the configured retry policy and deadline |
| Task budget or deadline exhausted | Paused | Report remaining criteria. Require an explicit limit change before resuming |
| Verified | Completed | Present evidence for each criterion and stop |
| Failed or cancelled | Failed or Cancelled | Preserve the outcome. A new attempt gets a new task identity |

Treat provider quota and user-defined spend limits separately. Reserve budget for outstanding child work, account for model retries and summaries, and show estimates when final usage is pending. A hard spending cap requires enforceable bounds before dispatch. If the provider cannot supply them, show the limitation before activation.

Resuming a saved session shows the current task state. Only an explicitly detached task may continue without a connected owner. After a restart, reconcile in-flight operations before offering resume. If the goal is blocked, preserve the exact reason through restart and compaction.

These controls adapt [Codex goal workflows](https://developers.openai.com/cookbook/examples/codex/goals/readme) and [Codex goal status distinctions](https://github.com/openai/codex/blob/main/codex-rs/state/src/model/thread_goal.rs) to the dots.code task lifecycle.

## Personal follow-up

Dots handles short requests directly and can start or revisit project sessions for longer work. The personal conversation surfaces decisions, blockers and verified deliverables with links back to the working sessions. Group related tasks by objective across projects in this view. Each assignment keeps its own project, [Environment bindings](../runtime/environments.md#session-routing) and context boundary.

User-enabled schedules, external events and task reports can wake Dots when a runtime is available. Inspect recorded results before notifying the user. Suppress uneventful checks. A wakeup cannot answer a pending human approval. Disabling automatic follow-up leaves reports available for the next manual visit.

## Project coordination

Coordinator is an optional mode of the current Session's main agent. Enabling it preserves the conversation and defaults to delegating execution to subagents. The main agent decomposes work, reviews evidence, requests rework and answers the user. Disabling the mode restores normal dispatch for new requests and keeps existing assignments visible until settled. A goal may continue across mode changes under its current limits.

Workers report to their owning Coordinator. When Dots initiated the assignment, the Coordinator returns one consolidated result or decision request to Dots. Direct project work reports in the originating project session. Deduplicate reports by assignment and revision. A change of project requires a separate handoff with its own grants.

For example, Dots can ask a release Coordinator to verify a patch and an ordinary documentation session in another project to draft release notes. The Coordinator reviews the worker and verifier outputs. Dots checks both deliverables and presents the release decision to the user.

| Role | Inputs and authority | Return value |
| --- | --- | --- |
| Explorer | Selected question and read grants | Findings with source locations |
| Worker | Bounded change, allowed paths and execution grants | Patch or artifact, base revision, affected paths and test results |
| Verifier | Candidate revision, acceptance criteria and authorized checks | Independent verdict per criterion, command output references and gaps |
| Advisor | Explicitly selected context under [model routing](inference.md) | Recommendation and assumptions, with no dispatch authority |

Custom agents declare a role, instructions, required capabilities and output expectations. The parent allocates a portion of its remaining budget before dispatch. Concurrent children cannot each spend the same reservation. Reconcile usage and return unused reservations on settlement. Delegation depth and concurrency are bounded by the task policy.

Store assignments, accepted revisions, pending questions and deliverable references independently of model summaries. A deliverable records its producing task, source revision or content digest, location, retention and verification state. A library view checks current access before opening it. Mark expired or changed artifacts and invalidate verification tied to prior content.

## Background processes

Track commands under their owning task and Environment with a process handle, start time, deadline, output cursor and termination result. Offer bounded foreground waits and explicit background execution. A service can report readiness after a declared probe passes while its process remains running. A build requires an exit result and any requested artifacts.

Show the owner and survival policy before detaching. Session workers stop on runtime exit. Detached work requires a host that can persist its task and enforce its grants and deadline. Recover by consulting the original host and replaying acknowledged progress from the last cursor. Follow [environment recovery](../runtime/environments.md#proposed-lifecycle-and-recovery) when the host is missing.

Cancellation propagates to descendants and owned processes. Preserve shared services still referenced by another task. A scheduled trigger records one occurrence ID and reuses that ID on delivery retries. Revalidate grants at execution time. A blocked occurrence waits for a user decision.

## Review cases

- Pause and edit a goal while the verifier is running. A passing result for the old threshold cannot close the new revision without revalidation.
- Resume from two clients after a provider limit resets. Only one continuation starts. An exhausted task budget still requires a user decision.
- Clear a goal after an edit. The patch and receipt remain visible and no new autonomous turn starts.

- A worker fixes checkout in a worktree. The verifier tests that revision. A later edit invalidates the verdict before publication.
- Two children compete for the remaining goal budget. Reserve once, queue excess work and show the blocked assignment.
- A terminal exits during a detached build. Reopening the project locates the same job and output. An unreachable host leaves the outcome unresolved.

**Open decision.** Compare explicit detachment with a resident runtime for restart recovery, approval availability and idle resource use. Start with explicit detachment to preserve the current local workflow.

Design references — [OpenAI personal dot](https://developers.openai.com/training/walkthroughs/dots/get-started), [a13n Bot](https://a13n.dev/docs/a13n-harness-ui/bot/), [a13n Coordinator](https://a13n.dev/docs/a13n-harness-ui/webui/#coordinator) and [MiniMax Bunny](https://code.minimax.io/docs/bunny/overview).
