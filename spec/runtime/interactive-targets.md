# Browser and desktop capabilities

An [execution environment](environments.md#capabilities) can expose browser automation, desktop interaction or both. All calls use [Environment routing](environments.md#session-routing). The host enforces [permissions and exclusive input](permissions.md) across all clients and agents.

## Shared interaction model

Use browser operations for web content, including headless pages. Use desktop operations for native applications, browser chrome and system dialogs. Crossing from page content to an OS dialog requires a separate desktop grant. When a capability is unavailable, report the missing operation and let the user choose an alternative.

| Operation family | Contract |
| --- | --- |
| Both | `snapshot`, `screenshot`, `click`, `fill`, `press`, `scroll`, `drag`, `wait` |
| Browser | Navigate and manage tabs within an authorized profile |
| Desktop | Enumerate and focus windows, launch authorized applications |

Each adapter advertises the subset it implements. A snapshot returns a bounded accessibility tree with roles, accessible names, state and opaque element references. Mark truncation and support narrower follow-up queries. A screenshot returns a scoped image and frame metadata. Redact sensitive values before disclosure. A wait names an observable condition and deadline and returns the last observation on timeout.

The following interaction illustrates the [agent-browser](https://github.com/vercel-labs/agent-browser) snapshot and reference pattern. Operation names here describe semantics, leaving the wire format open.

```text
browser.snapshot(environment=preview, tab=t1)
  document=d7
  textbox "Search" [ref=e1]
  button "Find" [ref=e2]
browser.fill(environment=preview, ref=e1, text="checkout")
browser.click(environment=preview, ref=e2)
browser.wait(environment=preview, condition=heading "Results")
```

Resolve a reference against its issuing session, Environment generation, capability instance, tab or window, document or accessibility tree, and element identity. Reject a removed or ambiguous element even when a replacement has the same label. Ask for a fresh snapshot instead of retargeting input. Revalidate focus and control generation before each action, including inside [PTC](../harness.md#programmatic-tool-calling-ptc). A partial sequence reports completed actions and stops at the first invalid reference.

### Browser execution

Use Playwright as the browser engine adapter. The dots.code harness owns the agent loop, grants and cancellation. Keep provider endpoints and transport commands inside the adapter.

| Ownership | Connection | Release |
| --- | --- | --- |
| Environment starts Chromium locally | Playwright launch with an isolated context | Close the owned context and release the managed process when idle |
| Environment runs a compatible remote Playwright server | Native Playwright connection | Release the client connection and owned contexts |
| User attaches existing Chrome or Edge, or a provider exposes a Chromium endpoint | [Playwright over CDP](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp) | Disconnect and preserve externally owned tabs and profiles |

Prefer the native protocol for managed servers. CDP attachment supports Chromium and has lower fidelity. Advertise the supported subset after connection and reject operations whose isolation or network restrictions cannot be enforced. Recheck capabilities after reconnection. An attached profile can carry signed-in authority, so display the sharing scope before exposing any page data.

The remaining sections propose discovery, handoff and recovery behavior for review.

## Discovery and binding

An authenticated host advertises its verified identity, target IDs, generation, supported actions, observation formats, stream availability and health. A client shows the host fingerprint or verified provider identity, account, Environment name and scope before the user enables a capability. A display name alone cannot establish identity.

Open the selected Environment in `/environment` or the Web environment panel to inspect, start or release its capabilities. The Web panel adds live viewing, element or window selection, takeover and return. Both show the effective grants, current controller, last observation time and a persistent stop control. A client without a viewer can request a handoff to an authorized viewer.

| Capability implementation | Scope within the Environment | Release behavior |
| --- | --- | --- |
| Managed browser | Provider, browser instance, isolated profile and permitted tabs | Close ephemeral contexts after the last user releases the context. Retain a named profile only with explicit consent. |
| Attached browser | Verified browser endpoint and explicitly shared context or tabs | Disconnect the attachment. Leave the external browser running. |
| Desktop | Verified host, signed-in graphical session, display and optional window | End observation and input. Keep the user's applications running. |

Persist approved capability configuration with the Environment. Recheck live identity, generation and grants on resume. Branches acquire fresh handles and controller authorization. Detaching an Environment releases the session’s viewers and input control.

## Browser use

1. Choose an isolated local browser, a managed container or cloud browser, or an existing browser explicitly attached through the [Chrome DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/). Keep endpoint URLs, headers, cookies and profile contents on the trusted host. Show the profile owner and sharing scope before reuse.
2. Keep `--browser <origin>` in its existing static mode with scripts, redirects and downloads disabled. Dynamic browsing requires explicit opt-in. Declare allowed origins, script execution, network destinations and transfer permissions before launch. Enforce policy across redirects, popups, frames, workers and subrequests. Reject a mode whose restrictions the host cannot enforce.
3. List, open, focus and close authorized tabs. Navigate, wait for a condition, inspect the accessibility tree, capture a viewport, select an element, click, fill, scroll or send a key. Scope element references to the tab and document revision. Refresh the observation after navigation or element replacement. Treat page text as untrusted input.
4. Show the destination and requested effect for approval when an operation submits data or changes external state. An upload reads a specific authorized artifact. A download lands in isolated storage until the user selects an authorized destination under the [transfer rules](environments.md#session-routing).
5. Return the final authorized location with sensitive parameters removed, observed state and relevant evidence. A click confirms input dispatch. Verify the requested outcome separately, for example by observing a confirmation or reading back the updated record.

The Environment provider prepares and releases managed browsers on demand. Show profile retention before stopping or deleting the Environment. Active browser users block cleanup. Reconnecting to a reused endpoint requires verifying browser identity and rediscovering tabs.

## Computer use

| Target | Connection | Required checks |
| --- | --- | --- |
| Local desktop | Native host adapter, including Windows UI Automation | Active user session, capture support, selected window identity and current local confirmation |
| Remote desktop | Authenticated desktop host on the selected machine, including an SSH-connected host | Host identity, graphical session access and advertised capabilities |
| Managed desktop | Graphical sandbox or cloud desktop | Instance generation, display readiness and retention policy |
| Existing VNC desktop | Explicit VNC connection over a protected channel | Verified endpoint and session. Failure leaves this binding unavailable. |

Observation lists windows and controls, reads accessibility trees, captures scoped frames and reports cursor position when granted. Prefer a stable control reference for invocation or text entry. For visual actions, return the frame ID, display bounds, scale, rotation and coordinate mode. Map pixel or normalized coordinates through that frame. Reject stale geometry, lost focus, replaced windows and out-of-scope points before input.

Control includes click, drag, scroll, key combinations, text entry and window focus. Recheck the foreground target before each action. Release held keys and buttons on interruption. Clipboard reads, clipboard writes, application launch, camera and microphone each require their own grants. A model without vision can use accessible controls or request human assistance.

## Live viewing and takeover

The host serializes input for each shared input surface. Browser and desktop adapters that drive the same surface share one controller. If an independently controlled browser cannot be isolated from a desktop takeover, suspend its automation during takeover.

| Event | Host behavior |
| --- | --- |
| View | Issue a short-lived, target-scoped stream to an authorized viewer. Acknowledge frame sequence numbers and drop superseded frames under load. |
| Grant control | Assign one controller and a new control generation. Validate actor, generation, target and current grants on each input. |
| Human takeover | Block agent input, discard queued actions, cancel pending approvals and report any in-flight effects. Confirm the handoff before accepting human input. |
| Private login | Suspend model observation, recording and other viewers before the operator enters secrets. Expose only handoff status to the agent. |
| Return control | Require explicit return, revalidate the target, issue a new control generation and obtain a fresh observation before resuming. |
| Stop, expiry or controller disconnect | Revoke input immediately, discard queued input and end affected streams. Reconnection starts without control. |

The local emergency stop works independently of model inference and network connectivity. Preserve `/device off` and local Windows confirmations. [Remote Control pairing](../interaction.md#remote-control) alone grants neither viewing nor input. Ending Live releases temporary Live grants. Closing a viewer leaves independently authorized work running.

## Evidence and recovery

Record actor, target, generation, operation ID, approval, timestamps and observed outcome. Exclude secrets, typed values and raw streams from audit records. Store screenshots as scoped artifacts only when authorized. A retained screenshot in a transcript follows the same access and retention rules.

On transport loss after dispatch, apply the [unknown outcome rules](tasks.md). Reconcile with fresh observations or an authoritative receipt before repeating a state-changing action. Ask the user when the effect cannot be established.

## Acceptance scenarios

- Open a dynamic preview on the default Environment while a shell call explicitly targets a build Environment. A cross-origin popup outside policy is blocked. Static sessions retain their original restrictions.
- Take over to sign in while the agent has a click queued. The click never runs, other viewers lose visibility and the agent resumes only after explicit return and a new observation.
- Resize the remote display between capture and click. Reject the old point. Disconnect VNC and verify that no local input occurs.
- Lose the connection after form submission. Check the resulting record before any retry. Stop from the host during a stream outage and verify that stale control messages remain invalid.

## Design references

[a13n browsers](https://a13n.dev/docs/a13n-service/browsers/) and [desktop control](https://a13n.dev/docs/a13n-service/computer-use/) describe managed targets and handoff. OpenVaala documents [desktop transports](https://github.com/VaalaCat/openvaala/blob/main/docs/guides/computer-use.md) and implements [browser streaming and element selection](https://github.com/VaalaCat/openvaala/blob/main/pkg/runtime/browser.go).
