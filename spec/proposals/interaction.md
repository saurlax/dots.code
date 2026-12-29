# Interactive workflows

**Proposal for review.** Expose the same [session operations](../runtime/projects.md#session-lifecycle) in terminal and Web clients. Present a command only when its prerequisites can be explained. Preserve [Text, Live and Remote Control](../interaction.md) semantics.

## Compose and steer

The same picker supports [session references](../runtime/session-references.md). Type `@` and a conversation title or drag a session into the Web composer. A selected reference stays attached to the draft until removed or sent.

Use `@` to search authorized files and directories in the selected Environment. Display the root and relative path for ambiguous names. A directory selection previews a bounded file list with ignored entries and estimated size. Resolve the selection again before sending and show changed or unavailable items. Snapshot-only launches offer the files already shared. Expanding access requires a separate grant.

Show media previews, destination model and [input limits](inference.md) before sending. Keep drafts and queued messages distinct from committed history. Enter continues to queue during a running turn. `/steer` takes priority at the next safe boundary. `/btw` uses a read-only snapshot and separate usage accounting. Esc retains existing cancellation behavior.

## Session operations

| Surface | Observable effect |
| --- | --- |
| Session picker | Search authorized sessions by project, title or text. Resume, rename, archive or export the chosen conversation. |
| `/tree` | Navigate the [current Session tree](../runtime/projects.md#proposed-pi-session-model) and continue from an earlier entry. |
| `/fork` and `/clone` | Start an independent Session at an earlier user input or copy the active branch. Show shared file bindings. |
| Rewind | Preview later effects before returning to a tree entry. Reuse tree navigation for conversation history. |
| `/review` | Show staged, unstaged and untracked coverage by repository, exclusions and truncation before sending a review request. |
| `/model` | Show current model and selectable alternatives. Apply a confirmed change at a turn boundary after checking history compatibility. |
| `/settings` | Inspect effective values, scope, overrides and changes that require restart. |
| Status line | Select visible project, Environment, model, context, usage, permissions and task indicators. Hide private paths in shared views. |

Rewind leaves files, running jobs and external effects intact. Link affected tasks and offer explicit cancellation. If a user requests file restoration, preview a separate inverse patch against current contents and apply the [write rules](access.md#writable-assignments). Changes outside recorded patches require manual reconciliation.

An export previews included messages, tool evidence and attachments. Omit credential material and private handoff frames. Report inaccessible artifacts. Notifications identify required approvals, blockers and completion with a link to current state. Keep quiet hours and channel preferences per user.

## Review cases

- Two attached roots contain the same file name. The selected root survives tab completion and the send preview.
- Rewind before a successful deployment. The new branch shows the deployment record and leaves the external state unchanged.
- Switch models during a running task. Finish the active turn on the original model and confirm any new provider disclosure before continuing.

**Open decision.** Keep history branching as the default rewind action. Consider automatic patch capture only after testing storage growth and recovery with concurrent user edits.

Reference — [MiniMax Code interactive commands](https://code.minimax.io/docs/cli/features).
