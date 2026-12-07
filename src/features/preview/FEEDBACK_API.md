# Page feedback API (E2 / R07)

This module adds element/region selection and real screenshot feedback to
`PreviewPanel`. It does not mount a main-page panel, create pairing authority,
send a chat message or implement browser/device automation. S0 supplies the
real host/connection context; S1 consumes the draft append command.

## Panel inputs

```tsx
<PreviewPanel
  target={actualPreviewTarget}
  client={authenticatedPreviewClient}
  connected={actualConnectedState}
  feedbackHost={sourcePaneDraftAdapter}
  captureBridge={optionalVerifiedCaptureBridge}
/>
```

`feedbackHost.captureDraft()` runs when the user starts selecting. It must
return a `FeedbackDraftBinding` for that source pane, not whichever composer is
focused when capture finishes:

```ts
interface FeedbackDraftBinding {
  scope: string
  identity: string
  connectionId: string
  context?: Readonly<Record<string, string>>
  validate(): boolean | Promise<boolean>
  append(command: PreviewFeedbackCommand): Promise<FeedbackReceipt>
}
```

`scope` and `identity` follow S1's existing captured-draft binding semantics.
S0 includes real workspace/thread/pane/draft IDs and revision in the captured
identity/context when available. Unknown fields must not be invented. The
module checks that `connectionId` matches the preview connection and snapshots
the target fields before asynchronous work starts.

`validate` accepts a still-valid inactive original draft and rejects deletion,
revision replacement or revoked access. `append` must atomically revalidate
that original target and append **image plus comment/context**, using S1's
existing attachment/draft paths. It must not use current focus or auto-send.
The module does not implement a second chat/translation/queue protocol.

## Append command and receipt

```ts
interface PreviewFeedbackCommand {
  requestId: string
  target: { scope: string; identity: string; connectionId: string;
            context?: Readonly<Record<string, string>> }
  source: {
    documentId: string
    requestId: string
    url: string
    kind: 'element' | 'region'
    rect: { x: number; y: number; width: number; height: number }
    viewport: { width: number; height: number; scrollX: number;
                scrollY: number; scale: number }
    text?: string
    selector?: string
  }
  comment: string
  image: File // actual, decoded PNG; nonempty, <= 8 MiB, <= 16M pixels
  capturedAt: number // client time, not an authoritative server timestamp
}
type FeedbackReceipt = {
  status: 'accepted' | 'unconfirmed' | 'rejected'
  reason?: string
}
```

The image is real screen pixels of the selected visible region, not a
DOM-generated picture. Element text is bounded to 1,500 characters and comment
to 3,500; selectors are bounded to 512. Source URLs name the original development
site, not a resource-grant URL. No source file/line is emitted without a reliable
mapping. Rectangles use frame viewport CSS pixels, with the selected document's
scroll/scale metadata. A partially visible element yields its visible portion.

Successful `accepted` means image **and** text/context are safely added to the
original draft; only then does the panel clear its local comment/snapshot.
`rejected`, invalid target and capture failure keep the available content.
`unconfirmed` or a thrown append call preserves the immutable command and
changes the action to “Check append result”. That action passes the **same
requestId, image and input snapshot** back to the same captured adapter.

The host must durably deduplicate/check this ID, not blindly append on each
call. It also owns recovery across page/process reloads: persist an accepted
command or its pending receipt before returning, using the existing draft/
receipt storage. The panel's unfinished selection/comment and screenshot retry
state are in memory; they are not claimed as cross-reload draft persistence.
Unknown results are never automatically retried or sent as messages.

## Capture bridge

```ts
interface PreviewCaptureBridge {
  availability(): { available: boolean; reason?: string }
  capture(request: {
    sessionId: string
    source: PreviewSelection
    clip: { x: number; y: number; width: number; height: number }
    signal: AbortSignal
    prepare(): Promise<void>
  }): Promise<File>
}
```

`clip` uses **top-page viewport CSS pixels**. The module measures the actual
iframe content box and rejects reported viewports/rectangles that could expand
capture into surrounding application UI. The whole clip must be visible. The
adapter awaits `prepare()` to hide selection chrome and validate the current
document/selection, captures the actual current page pixels, honors abort and
returns the cropped PNG. It must not navigate/re-render another copy of the
site and call that the user's current page. It must release any stream,
temporary resource or native capture handle on completion/failure/cancellation.

Without an injected bridge, `createCurrentTabCapture()` uses real browser
`getDisplayMedia` plus a per-attempt capture handle. Users must grant capture of
the **current tab**; other tabs, windows and screens are rejected. A canvas crops
the actual video frame; it does not draw DOM descriptions. Capture streams are
stopped after the attempt. The browser adapter requires a secure context and
the capture-handle APIs; nonsecure LAN HTTP explicitly reports that constraint
while E1 preview and element selection remain available. Pinch zoom is rejected
by this adapter; an actual host bridge may support it. CSS-transformed elements
use their measured visible geometry.

Native Android/desktop capture implementations belong in their independent
platform modules and must supply this contract through S0. A web fixture's
Playwright screenshot bridge is an explicit test host, not proof of native
Android, public LAN/tunnel or production integration.

## Selection protocol and lifetime

The existing opaque sandbox remains `allow-scripts allow-forms`; there is no
`allow-same-origin`. Messages must come from the exact iframe WindowProxy with
opaque Origin `null`, match preview session/token, and satisfy bounded schemas.
Controls additionally carry a selection request ID and fresh document ID.
Parent controls are accepted only from the actual parent and application origin.

Element mode intercepts pointer/click/activation events; Enter/Space selects
the focused element, and Escape cancels. Region mode handles mouse/touch pointer
drags. Cancelling restores ordinary page actions and keeps the comment. Neither
page selectors nor page-provided content execute in the parent.

New documents, SPA history changes, scroll/resize and changed selected-element
geometry/text invalidate a live selection. Pending capture is aborted and late
results are discarded. A completed PNG is an immutable historical snapshot;
draft retries keep its original source/target even if the user changes panes.
Changing a target never retargets an in-flight append to the new composer.

No screenshot bridge, blocked page injection/embedding, denied capture,
unavailable original draft and unknown receipt are distinct from success.
Document load alone never confirms that element control or screenshot capture
worked. Server `capabilities.elements` describes bridge injection support;
the panel still waits for the actual document handshake. Server
`capabilities.screenshot` stays false because capture is a separate host/client
capability.
