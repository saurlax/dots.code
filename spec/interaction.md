# Text, Live, and Remote Control

Text and Live are interaction modes of the same [session](runtime/projects.md). Remote Control (RC) connects another client to that session in either mode. Both modes can use the same [device capabilities](runtime/permissions.md).

## Text

Text follows a turn-based loop of user input, streamed model output, tool execution, and feedback until the agent finishes or needs input. Messages can include media and [session references](runtime/session-references.md) selected by title or dragged into the Web composer.

| User action | Observable behavior |
| --- | --- |
| Steer | Deliver a correction at the next point where the running agent can accept input. |
| Queue a follow-up | Process queued messages in order after the current work finishes. |
| Ask a side question with `/btw` | Answer concurrently from a context snapshot. By default, keep the main task and its transcript unchanged. |

## Live

Live supports continuous speech, voice activity detection, interruptible playback, and tool use during a conversation. The agent can observe a screen or camera with permission, act on a device, observe the result, and respond to corrections while the user speaks. The user can also use voice alone.

A native real-time model can handle audio, visual input, and tool requests directly. A speech pipeline can combine streaming speech recognition, a language model, and streaming speech synthesis. Both paths use the same session history and execution controls. Dots can delegate long-running work while remaining available for conversation.

| Event | Effect |
| --- | --- |
| User speaks over a reply | Stop playback and listen. Running tasks retain their state. |
| User explicitly stops device actions | Block further input immediately after recognizing the stop request and attempt to cancel in-flight actions. |
| User cancels a task | Apply the [task cancellation rules](runtime/tasks.md) to that task. |
| User returns to Text | End Live capture and release temporary Live grants. Preserve confirmed messages, project, task references, execution records, and other valid grants. |

Switching modes keeps the session identity. By default, retain confirmed conversation content and necessary action results. Exclude raw audio and video from long-term memory.

## Remote Control

The proposed [browser and desktop controls](runtime/interactive-targets.md#live-viewing-and-takeover) expose independent viewing, takeover and return controls within each authorized Environment.

An authenticated client pairs with a runtime over a local network, a remote connection, or an optional relay. The runtime records the client's access scope and supports revocation. Authorized operations include viewing progress, inspecting changes, sending instructions, responding to approval requests, pausing or cancelling tasks, and receiving notifications.

Select the audio source, playback destination, and action target independently. A phone can supply the microphone and speaker while a computer executes tools. The client must identify the target before enabling control.

On disconnect, stop capture from the disconnected client and suspend any interaction that requires its live input. Independent tasks may continue while their runtime and grants remain available. On reconnect, refresh task state and pending approvals before accepting responses. An approval applies only to the pending operation it identifies.
