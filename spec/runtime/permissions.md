# Permissions and devices

The execution host checks the actor, requested action, target resource, and current grant at dispatch. Grants can cover one operation, a task, a session, a project, or a device. Users can configure persistent rules and revoke access.

Access categories include file reads and writes, command execution, network access, browser interaction, device observation and control, clipboard access, remote connections, and external service writes.

## Invariants

- Attaching a folder identifies a resource. The applicable grant determines access.
- Switching between Text and Live preserves the existing permission ceiling.
- Pairing an RC client grants only the approved client operations. Device control requires its own grant.
- A delegated agent's effective access is bounded by both the delegation and the current authorization of the delegating actor.
- Every tool call inside a program follows the same validation, approval, audit, and cancellation rules as a direct call.
- Revocation stops new actions under that grant. The runtime reports the outcome of actions already dispatched using the [task rules](tasks.md).

## Device capabilities

The [browser and desktop proposal](interactive-targets.md) applies these grants to Environment capabilities, target selection, streaming, exclusive input and human takeover.

Observation includes screenshots, continuous screen capture, window metadata, accessibility information, cursor position, clipboard reads, camera, and microphone. Control includes mouse actions, keyboard input, scrolling, window management, application launch, clipboard writes, browser controls, and platform automation.

Text can inspect and operate a device turn by turn. Live can combine continuous observation with spoken corrections. Capture and input control are separately authorized, and users can see which capabilities are active.

## User takeover

Only one actor at a time controls interactive input on a device. Other agents wait or request control. The user can reclaim the device through a stop control independent of model inference. Takeover blocks queued agent input and stops further dispatch until control is explicitly returned. Recheck the target and grants before resuming.
