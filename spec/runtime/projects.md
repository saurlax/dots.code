# Projects and sessions

A **Project** groups related directories, conversations, tasks, settings, and memory. A **Session** holds one continuing conversation. Users can start a session directly in a project or talk to Dots independently.

## Directories

A project has zero or more attached directories. A nonempty set has exactly one primary directory. A project can span multiple repositories, parts of a monorepo, and ordinary folders.

| Directory | Role | Example |
| --- | --- | --- |
| `app-web/` | Primary | Default shell location and Git target |
| `app-server/` | Attached | API implementation in a separate repository |
| `design/` | Attached | Shared design references |

The primary directory supplies the default working directory, relative path base, Git target, and starting point for project configuration discovery. Explicit targets select their own repository and applicable directory instructions. File access follows the grants for the resolved target.

The first attachment becomes primary. Removing the primary directory while others remain requires selecting a replacement. Changing the primary affects defaults for new sessions. Existing sessions retain their environment bindings subject to current access checks.

An empty project can organize chats, instructions, and tasks. Operations that need a directory require an explicit target until a directory is available.

The same directory may belong to several projects. Each project keeps its own settings and grants. Removing an attachment or deleting a project preserves the underlying files and Git repositories.

## Project settings

Project settings cover its name, icon, description, default model, agent configuration, instructions, skills, MCP servers, tools, permissions, startup scripts, and common commands. Dots checks access to each project separately when coordinating work across projects.

## Session lifecycle

1. Create an independent session or select a project. A session belongs to at most one project at a time.
2. From a CLI directory, offer matching projects. If several match, let the user choose before applying project-specific settings. A temporary session can start without registration and join a project later.
3. Bind the session to an [execution environment](environments.md) when it needs one. Several sessions can use the same environment.
4. Retain the session identity, messages, model and agent choices, interaction mode, task references, tool records, and compaction history across reconnects. Recheck live resources and grants on resume.
5. Users can rename, branch, archive, or delete a session. A branch starts a distinct conversation from the selected history point. Branching a conversation alone leaves the files shared.

Changing clients or interaction modes continues the conversation. Closing a conversation view leaves the lifecycle of [delegated tasks](tasks.md) under runtime control.

## Memory

| Scope | Contents |
| --- | --- |
| Personal | User preferences, habits, and long-term goals |
| Project | Architecture, decisions, conventions, and resources |
| Agent | Specialized knowledge and role configuration |
| Session | Conversation context and temporary state |
| Task | Progress, intermediate results, and verification evidence |

The runtime selects relevant memories for each request and preserves the source and scope of persistent entries. Project memory stays within its project unless sharing is authorized. Users can inspect, edit, and delete persistent memories. The authentication system owns credentials.
