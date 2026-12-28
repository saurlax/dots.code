# Execution environments

An execution environment identifies where tools run and which files, processes, and devices they can reach. A session can start in the project's primary directory without a separate environment creation step.

The runtime tracks the execution host, working directory, directory mappings, Git checkouts, environment variables, shell processes, available tools and devices, and sandbox policy. Local, remote, container, and cloud execution can each use an existing checkout or an isolated Git worktree where supported.

## Sharing and isolation

Sessions bound to the same environment can share files, terminals, and running services. The runtime checks each caller's grants before granting access to a shared resource. File isolation requires a separate checkout or another isolated file mapping.

Users can select an existing worktree or create one for a specific repository. In a multi-repository project, resolve each repository separately.

| Project directory | Session A | Session B |
| --- | --- | --- |
| Frontend | Main checkout | Feature worktree |
| Backend | Shared checkout | Shared checkout |
| Design | Shared folder | Shared folder |

Before execution, the client identifies isolated and shared paths and indicates which shared paths are writable. In this example, a backend edit from session B is visible to session A. A frontend edit in the feature worktree stays in that checkout.

## Lifetime

Closing a session preserves environments still in use. Before cleanup, check running tasks, processes, other references, and uncommitted changes. Report blockers and retain the affected resources until resolved.

If a bound worktree or host is unavailable, pause affected operations and surface the missing target. Resume after reconnection or an explicit target change. Never silently redirect writes to the primary checkout.
