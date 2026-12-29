# Execution environments

An execution environment identifies where tools run and which files, processes, and devices they can reach. A session can start in the project's primary directory without a separate environment creation step.

The runtime tracks the execution host, working directory, directory mappings, Git checkouts, environment variables, shell processes, available tools and devices, and sandbox policy. Local, remote, container, and cloud execution can each use an existing checkout or an isolated Git worktree where supported.

## Proposed environment management

The runtime owns the catalog and session bindings. Each execution host reports its live identity, available tools, resource limits and process state. The runtime keeps conversation history and [task records](tasks.md) across host changes.

| Resource | Lifetime and identity |
| --- | --- |
| Provider | A configured execution backend with an authenticated endpoint, credential reference and supported operations |
| Template | A versioned recipe for new instances with image, CPU, memory, storage, network policy and idle timers |
| Instance | An Environment with a stable ID and a generation that changes on replacement |
| Session binding | A session-local name for an instance, expected generation, access ceiling and optional working directory and mounts |
| Mount | A named mapping from a project directory or volume to a target path, with read-only or writable access and a retention policy |

Template edits apply to future allocations. Persist credential references separately from tool arguments and transcript data. Display the effective recipe and any overrides before provisioning.

### Capabilities

An Environment is the unit users create, attach, select and inspect. Its provider declares supported capabilities. The runtime discovers their current availability and intersects supported operations with session policy and actor grants. A declaration conveys no authority. File systems, shells and graphical sessions are all optional.

| Example Environment | Declared capabilities |
| --- | --- |
| Local workstation | `files`, `shell`, `browser`, `desktop` |
| SSH build host | `files`, `shell` |
| Graphical sandbox | `files`, `shell`, `browser`, `desktop` |
| Hosted Chromium | `browser` |
| VNC session | `desktop` |

Each capability reports supported operations, constraints and readiness independently. For example, a desktop may support observation without input. Distinguish unsupported, unavailable and awaiting authorization in the environment panel. Show the actual execution endpoint when a capability uses a separate service.

Tabs, windows, mounts and processes are scoped handles within an Environment. A capability restart invalidates its stale handles and approvals while unrelated operations continue. Replacing the Environment invalidates all its handles.

### Execution backends

| Backend | Execution and isolation | Lifecycle authority |
| --- | --- | --- |
| Local | Existing checkout or worktree. Host shell runs as the signed-in user. | Attach and detach. The host stays running. |
| SSH | Remote account, verified host key, remote paths and tool discovery. | Disconnect independently of remote process lifetime. A changed host key requires user verification. |
| Virtual | Session-private memory filesystem and a declared command subset. No host programs, host mounts or network. | Discard on reset or runtime exit. Surface data loss on resume. |
| Container | Docker container or Kubernetes workload with explicit volumes, quotas and egress policy. | Manage only resources created for this instance. |
| Cloud | Managed sandbox with provider-reported persistence, limits, stop and resume semantics. | Advertise supported operations and data retention before allocation. |

An adapter for a standalone browser or desktop exposes an Environment with only the corresponding capability. Its lifecycle follows the [interactive capability rules](interactive-targets.md).

Reject provisioning when the backend cannot enforce a required restriction. A worktree separates checkout contents. Shell isolation requires an enforcing backend. Resolve paths on the destination host and enforce mount boundaries after resolving links. Treat privileged mounts, host sockets and broader network access as separate authorization decisions.

### Session routing

1. Start with the existing local directory by default. A project may nominate a template for a new workspace. Allocate it on first use after authorization. Concurrent requests for that binding share one allocation.
2. Select one default binding and a set of available bindings. Show each Environment, its capabilities, state and any shared writable paths.
3. Expose a single tool per operation with an optional environment selector limited to eligible bindings. Use the explicit Environment, then a user-selected default for the capability, then the session default. If the resolved Environment cannot perform the operation, show eligible choices and wait for selection. Never fall through on failure.
4. Resolve relative paths, repository instructions, tools and command working directories on the selected binding. Label results with the binding and actual target. A workspace MCP process stays on its launch host. Runtime plugins retain their declared host authority.
5. Pin the resolved instance, generation, capability, requested operation and any mount revision or interactive handle before approval. Recheck them and [permissions](permissions.md) at dispatch, including delegated and programmatic calls. A change invalidates pending approval. Changing the default affects future calls. Running jobs and open viewers retain their original Environment. A detached capability default requires explicit reselection or reset.

For example, set the workstation as the session default and select the build host for one shell call. Browser and desktop calls continue on the workstation. A user who routinely tests in hosted Chromium can set that Environment as the browser default.

Cross-host copy requires an explicit source, destination, source read grant and destination write grant. Show size and overwrite policy, stage the transfer, verify the content digest and publish only a complete result. Record both targets and the resulting artifact. Reconcile an interrupted publish against the destination before retrying.

### Management surfaces

Proposed CLI groups are `dots environment` for listing, inspecting, creating, starting, stopping and deleting instances, and `/environment` for attaching, selecting and detaching Environments, setting optional capability defaults and opening [interactive controls](interactive-targets.md). The Web environment panel exposes the same operations and reports active references, process IDs, logs, last activity, idle deadline and available CPU, memory, disk and network metrics. Mark stale samples with their collection time.

Existing sessions without a binding retain their original local path and worktree checks. Restore saved target references on resume and revalidate them before use. Branching copies references to durable resources. Each launch requires fresh tool grants. An explicit snapshot remains limited to the selected files.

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

### Proposed lifecycle and recovery

| Operation | Completion evidence | Failure handling |
| --- | --- | --- |
| Create or start | Provider identity, host readiness and verified mounts | Track the allocation request ID. Query the provider after a timeout before creating another instance. |
| Run or reconnect | The original host confirms the process ID, output cursor and exit status when available | Resume output after the last acknowledged cursor. Preserve unknown effects under the [task rules](tasks.md). |
| Stop | Host confirms execution has stopped and reports retained storage | Mark unreachable hosts unavailable. Keep their bindings and storage references. |
| Delete | Provider confirms removal of the exact generation | Keep a deletion record until reconciled. Retained volumes require an independent delete decision. |

Idle stop and idle deletion use separate opt-in timers for managed resources. Active runs, processes, viewers, interactive control and explicit holds suspend the idle clock. Before cleanup, lock out new dispatch, repeat the reference and dirty-state checks, and show blockers. An unavailable check blocks cleanup. Detach releases one binding after its active users finish or explicitly cancel.

When storage is lost, show the affected mounts and last verified checkpoint. Offer restoration or a fresh generation with explicit user approval. Verify restored content, invalidate old handles and require rebinding before dispatch. Previously accepted writes can still have unknown outcomes.

### Acceptance scenarios

- Attach a browser-only Environment without a working directory. Browser calls work with authorization. A shell call addressed to that Environment returns eligible alternatives without executing.
- Restart the browser while a build runs in the same Environment. Old tab actions fail and the build continues.
- Read locally, build over SSH and export a verified artifact to a container. Changing the default during the build preserves the remote process and its output history.
- Disconnect after a create or write request. Reconnect to the same generation and reconcile the request once. A replacement with the same name receives no queued work.
- Close one of two sessions sharing a service. The other retains access. A dirty checkout or unreachable host blocks automatic deletion.
- Resume an older local session with a missing worktree. Report its original path and pause file operations.

### Design references

[OpenVaala executors](https://github.com/VaalaCat/openvaala/blob/main/docs/configuration/executors.md) describe per-call selection and virtual workspaces. [a13n environments](https://a13n.dev/docs/a13n-service/environments/) separate templates, instances and mounts. [a13n monitoring](https://a13n.dev/docs/a13n-service/environment-monitoring/) describes instance metrics.
