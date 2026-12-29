# Dots and tasks

Dots maintains a continuing personal identity, preferences, and working memory across sessions. It answers directly, coordinates projects, and reviews delegated results. Users can inspect an individual task or work directly with its agent.

Dots has a personal conversation independent of the selected project. Opening a project changes the user's view while preserving that conversation. Dots can follow up on authorized work across projects and bring decisions and results back to the user. Each handoff identifies its destination project and session. Access is checked separately for each project.

The optional [Coordinator mode](../proposals/work.md#project-coordination) handles worker assignments inside a single project. A user can start a project session directly, and Dots can delegate to an ordinary session with this mode off.

## Delegation

Dots can handle a short question or an interactive device operation directly. For longer jobs it can delegate implementation, exploration, review, or verification to specialized or user-defined agents. Each assignment carries a goal, completion criteria, context, resource budget, and bounded permissions.

A task can originate from a user, Dots, another agent, or an automation. It can reference an owning project, initiating session, executing agent, environment, subtasks, and deliverables. The runtime tracks the task independently of the initiating client.

## Lifecycle

| State | Meaning | Allowed next states |
| --- | --- | --- |
| Queued | Awaiting dispatch | Running, Cancelled |
| Running | Executing work | Waiting, Paused, Completed, Failed, Cancelled |
| Waiting | Needs input, approval, or an external condition | Running, Failed, Cancelled |
| Paused | Execution suspended | Running, Cancelled |
| Completed | Completion criteria met | Terminal |
| Failed | Execution ended without meeting the criteria | Terminal |
| Cancelled | Further work stopped at the user's request | Terminal |

A pause request takes effect at a safe execution boundary. Resume checks the target environment and grants again. Dots records delivered results and verification evidence before reporting completion. Accepting a request or dispatching a tool alone cannot establish completion.

Cancellation blocks new work and requests cancellation of running actions. Report any effects that already occurred. If an operation failed before dispatch, it can be submitted again once the cause is resolved. If dispatch may have succeeded, record the outcome as unknown and reconcile with the target before retrying. A cancelled task can still have an unresolved external effect.

## Notifications

Dots can report blockers, approval requests, failures, completed work, scheduled events, and subscribed changes. Users choose channels, event types, and quiet hours. Notification delivery and task completion are tracked independently.
