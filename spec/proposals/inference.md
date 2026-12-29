# Models, context and recovery

**Proposal for review.** The [harness](../harness.md#context-management) assembles model requests. Durable task state, approvals and tool receipts remain with the runtime.

## Model selection

Configure a primary model and optional roles for summarization, advice, vision and speech. Show the provider, endpoint identity, supported media, context window, tool support and pricing source. Use the primary model for summaries by default. Require consent before sending history to a different provider or adding an advisor. Record the actual model on each result.

Keep OpenAI-compatible chat endpoints and add adapters for OpenAI Responses, Anthropic Messages and native Gemini. Each adapter exposes supported features and maps tool IDs, streaming events, usage and stop reasons into the same turn record. Preserve provider-specific continuation state only within its originating account and endpoint. A key pool rotates only among credentials explicitly configured for the same account, endpoint and permitted workload.

## Request budget

1. Reserve output capacity, required instructions, current corrections, active tool pairs and the latest observation needed by the task. Estimate remaining space using the selected model.
2. Reuse stable instruction and tool prefixes where supported. Keep private cache entries scoped to the provider, account and project. Report measured cache usage separately from estimates.
3. Replace large tool results with excerpts and authorized references. When the configured threshold is crossed, summarize complete older turns into a checkpoint containing the facts required by the harness contract. Preserve command text, working directories, verification outcomes and reasons abandoned approaches failed.
4. Validate that the source revision is still current before committing a checkpoint. Keep newer turns verbatim. A failed or cancelled summary preserves the prior usable state. If required context alone exceeds the limit, show the largest contributors and request a narrower input.

Automatic checkpoints preserve the source history under its retention policy. The existing explicit `/compact` operation continues to disclose when saved history will be replaced. A context view shows the threshold, retained segments, media cost and summary model.

Apply attachment budgets by type, encoded bytes and model limits to images, PDFs, audio and video. Show proposed resizing, sampling or page selection. Preserve the original attachment for authorized reuse. A rejected oversized request can be rebuilt with smaller approved representations. Report omitted information to the user and model.

## Recovery rules

| Signal | Response |
| --- | --- |
| Temporary throttling | Honor provider retry timing within a shared attempt and elapsed-time budget. Show the next attempt and allow cancellation. |
| Stream interrupted | Retain partial text as incomplete. Resume only from a supported checkpoint or reconstruct the turn from committed receipts. |
| Incomplete tool arguments | Discard the incomplete call. Dispatch only a validated complete request. |
| Reasoning exhausts output | Allow a bounded continuation within the goal budget. Show the cause if it repeats. |
| Repeated action without progress | Compare operation, target, arguments and observed state. Pause after the configured limit and show the repeated steps. |

Apply [unknown-effect reconciliation](../runtime/tasks.md#lifecycle) before any repeated write. Count retries, advice and compression against the initiating budget. A changed observation or a scheduled polling interval distinguishes legitimate waiting from a stalled loop.

## Review cases

- A user corrects the goal while compression runs. The correction survives and the old summary cannot replace it.
- A stream drops immediately after a successful edit. The next turn receives its receipt and avoids repeating the edit.
- A text-only model receives a screenshot request. Offer accessible text or an authorized vision model and disclose the destination.

**Open decision.** Choose automatic thresholds and retry limits from long-session replays measuring retained decisions, task completion, latency and total usage. Enable cross-provider routing only by explicit selection.

Reference — [MiniMax Code context engineering](https://github.com/MiniMax-AI/minimax-code#core-capabilities).
