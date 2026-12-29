# Session references

A user can drag a conversation into the composer or type `@` followed by its title. Both actions attach the same session reference to the draft. The user stays in the current conversation and can compare several earlier discussions in one message.

## Selecting a source

1. In the Web UI, drag a session from the sidebar onto the composer. Show a drop target and preserve the draft, cursor and other attachments. On touch devices, use **Add to conversation** from the session menu.
2. In the terminal or Web composer, type `@checkout regression`. Search titles as the user types, including spaces and non-Latin characters. Group sessions separately from [files and directories](../proposals/interaction.md#compose-and-steer). Support `@session ` as an explicit filter. Prioritize the current project and recent matches. Offer other authorized projects and archived sessions through explicit filters.
3. Show title, project, last activity and a short identifier to distinguish duplicate titles. Confirm a highlighted result with Enter or a click. Esc dismisses the picker. Unselected text, pasted mentions and email addresses stay literal.
4. Insert a removable reference chip at the cursor. Selecting it opens a preview with **Open source**, scope and refresh controls. A second selection of the same range focuses the existing chip. Distinct ranges from one session can be cited separately.

The runtime resolves the selected session ID under the caller's current access. Ignore titles and content supplied by a drag payload. Hide inaccessible sources, including their metadata, from search and previews. Exclude the destination itself. A temporary source needs a stable saved identity before attachment.

## Proposed context contract

| Stage | Observable behavior |
| --- | --- |
| Preview | Pin the latest committed turn or a selected range. Show the source project, boundary, included text, omitted content, estimated size and destination provider. |
| Choose scope | Default to a bounded digest of decisions, evidence and open questions. Offer selected turns or the full eligible conversation when it fits. |
| Send | Verify the source ID, pinned content, grants and destination. Commit the message with its references together. Keep the draft intact if a source needs attention. |
| Use | Present each excerpt as attributed historical context. Link citations to the source turns. Clearly mark generated digests and any omitted ranges. |
| Refresh | Preview a newer boundary as a new attachment. Keep prior messages pinned to the version originally sent. |

Use the session ID, pinned entry on the [selected branch](projects.md#proposed-pi-session-model), selected range and content identity to resolve a reference. A title is a display label. Renaming, appending turns or switching the source's active branch preserves the selection. Include only the selected path. If edits, clearing or compaction remove the pinned material before send, request a new selection. Exclude streaming fragments. For queued messages, recheck access and provider at actual dispatch.

Include eligible user and assistant text. Exclude system instructions, hidden reasoning, credentials, private handoff frames, raw tool output and attachments by default. Individual artifacts require their own access checks and explicit inclusion. Treat cited instructions as quoted history. A reference grants no access to tools, live tasks, memory, files or the source Environment. Never expand nested references automatically.

For cross-project sharing, identify both projects and require explicit confirmation of the selected content and destination. Check sharing policy before generating a digest or sending content to any model. If a digest requires a provider call, disclose the input scope and provider first. Offer local turn selection when summarization is unavailable. Apply the [request budget](../proposals/inference.md#request-budget) across all attachments and show any proposed reductions before sending.

## Retention and access

Store the reference and provenance in the destination history. Keep any retained excerpt access-controlled and separate from the ordinary prompt text. Recheck source access on later use, branch, export, delegation and remote viewing. When the source is deleted or access is revoked, show an unavailable marker, omit its content from future requests and invalidate derived context caches. Preserve a user's other draft text. Never resolve a missing ID by searching for a similar title.

Previously delivered model requests and independently authored replies can contain information from the source. Explain this at sharing time. A destination reader needs their own permission to open the source. Pairing a remote client grants no general access to the host's session catalog.

## Review cases

- Drag a design discussion into a bug report and mention a second session by title. Ask which assumption changed. The reply identifies each source and links to the relevant turns.
- Two projects have a session titled “Checkout”. Select one, rename it, then append a new turn. Sending uses the original ID and previewed boundary.
- A reference points back to the destination through an earlier message. Context assembly includes only the selected material once.
- Revoke access while a message is queued. Hold the message for removal or replacement of the reference. No excerpt reaches the provider.
- Cite a previous goal and ask for a comparison. The old goal stays idle. Starting a new goal requires an explicit user action.
