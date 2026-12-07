# S4 / E1–E2 — development-site preview and feedback

Base: `ac1d044e067034292ae051f11ac2a2d52d911f92`, after H1 commit
`3ba473aa0`. E1 preview and E2 element/region feedback are independent modules.
E3 device/IDE control is not implemented or advertised as available.

Exclusive changes:

- `src/features/preview/` preview, feedback, capture and module API documentation
- `server/devwisp/features/preview/{__init__.py,service.py,router.py,rewrite.py,bridge.js}`
- `tests/features/preview/` client, bridge, feedback and real-browser fixtures
- `src/features/preview/BROWSER_ENVIRONMENT.md` (browser-environment investigation)

No edits to the shared app/router/authentication, composer, file panel, global
CSS/translations, package/lock files, version history or formal running service.
Use the existing FastAPI/httpx/websockets and root pnpm workspace dependencies.
The code is independently authored; no upstream source was copied. The design
reference in the requirements is Vibe Kanban preview proxy at
`85f224ca8c2b5789f9f0c3a0e0478407a143dad7` (Apache-2.0); this is not an imported
or vendored implementation.

## S0 integration

1. Instantiate one `PreviewService(owner_active=...)` for the application. The
   callback must check the **existing pairing authority** for the opaque owner
   ID, including revocation. Supply the real connection ID in the authorization
   adapter, never the pairing token. `revoke_owner` additionally releases grants
   on logout/revocation; open WebSockets recheck owner validity and expiration.
2. Mount `create_preview_router(service, authorize=...)`. The async authorizer
   returns `PreviewPrincipal(owner_id, connection_id)` only after validating the
   existing bearer credential. The service verifies the submitted connection.
   Control endpoints remain behind normal authentication.
3. Existing HTTP bearer middleware must exempt **only** the `/content/<grant>/`
   resource routes: these validate their own short-lived grant and owner on
   every request. Do not exempt the whole preview prefix or the control API.
   Forward WebSocket upgrades on the same resource route through the existing
   reverse proxy. Scope/redact resource grants in access logs; their addresses
   are limited credentials, not public share links.
4. Memoize `createPreviewClient({endpoint, token})` by actual connection/auth
   identity. `endpoint` is the selected instance origin, not the development
   service URL. Mount `PreviewPanel` with this client, `connected`, and the real
   `target: {connectionId, revision, label?}`. Increment/change `revision` when
   the target context changes. The panel retains separate address drafts,
   rejects late results and revokes them using their original client.
5. S3 can provide a discovered `initialAddress`; manual input works without
   discovery. Panel placement and the file browser trigger are S0/S3 work.
   `onClose` and `returnFocusTo` restore focus to the opening control.
   No S1 attachment or send path is used in this batch.

The source capability URL stays in a sandboxed frame with no
`allow-same-origin`, and the response also enforces CSP sandboxing when opened
in a separate tab. The pairing credential is never put in a resource URL,
page script, forwarded Authorization header or cookie. Upstream cookies and
origin-wide headers such as HSTS/Clear-Site-Data are not applied to the app.
The bridge validates the actual frame, opaque origin, session ID, token and
message shape. It supports document status, navigation and bounded selection
feedback; it does not grant chat sending, arbitrary file access or device control.

## API v1

`POST /api/v1/preview/sessions` (existing bearer auth):

```json
{
  "address": "http://localhost:3000/",
  "requestId": "stable-id-for-this-open-attempt",
  "connectionId": "actual-paired-instance",
  "targetRevision": "current-target-generation"
}
```

Response: `id`, `connectionId`, `targetRevision`, `address`, `resourcePath`,
`bridgeToken`, `expiresAt`, and capability flags. `elements` and `screenshot`
are separate: `elements` means the injected selection bridge is available in
principle, and still requires a handshake from the actual document. `screenshot`
is false for the server proxy: real screenshots require a client/host capture
bridge. The client validates the target and resource scope before framing.
Repeated identical request IDs return the same live session; a different
payload gets `409 request-conflict`. Unknown create responses are retried with
the original ID. A resolved failure keeps the address and allows a new attempt.

`GET /sessions/{id}` checks ownership/liveness; `DELETE /sessions/{id}` revokes.
HTTP and WebSocket `/content/{grant}/{path}` stay on the current instance,
forwarding to the pinned upstream address, including the original query.
HTTP response errors for frame documents send a scoped error bridge message;
other requests receive `{code}` with the real HTTP error status. Examples:

- `401 unauthorized`, `409 target-changed`, `409 request-conflict`
- `400 invalid-address`, `host-not-allowed`, `port-not-allowed`
- `410 session-expired`, `429 session-limit`, `502 upstream-unavailable`
- `502 redirect-outside-session` for redirects to another service

Defaults: thirty-minute grant, eight sessions per owner / sixty-four total,
16 MiB request/response/frame size cap; expired grants are removed. Localhost,
127.0.0.1 and ::1 are allowed, with explicit unprivileged ports. DevWisp's own
18766/26546 ports are blocked. S0 must add any configured service ports to that
blocklist. Approved private-network hosts can be added explicitly by S0, not
by the submitted URL. DNS is resolved once and pinned; link-local, unspecified,
multicast and public addresses are rejected. Redirects cannot expand the grant.

## Verified behavior and boundaries

The browser suite uses a real local Vite 7 server and a separate authenticated
FastAPI fixture. Chromium maps `remote-preview.test` to its fixture host only
for that browser, then makes real HTTP/WebSocket requests (no mocked preview
responses in the normal path). It verifies module/CSS/image paths, fetch,
actual HMR updates, opaque sandbox storage isolation, full-page navigation,
back/forward/reload, target changes, lost receipts, and seven themes at 320/720px.
The retry/late-result tests deliberately intercept individual control responses.

- This is a module delivery, **not a mounted production UI**. S0 must verify
  the real application, pairing/revocation authority and public network proxy.
- Physical LAN/tunnel deployments, HTTPS certificates, native Android,
  Safari/Firefox and real AI engines have not been tested here.
- This path-based, opaque-origin preview does not provide site cookies,
  localStorage, service workers or a transparent origin for arbitrary apps.
  Sites relying on their own origin/storage, absolute History routing, strict
  CSP/SRI or blocked embedding require site configuration or a dedicated
  isolated preview origin in a later integration batch. Those restrictions are
  not bypassed by granting access to the main app's origin/storage.
- Ordinary imports/assets/fetch and tested Vite 7 HMR are supported. Rewriting
  is not a general JavaScript parser or universal framework proxy. Other HMR
  implementations, dynamic imports/workers and exotic HTML/URL generation
  require separate verification. A document-ready signal only means its
  document loaded, not that its application tests passed.
- Revocation is best effort on UI teardown; network loss keeps unknown results
  and stable retry IDs, while server expiration/owner checks bound the grant.

## Checks

```sh
node --test tests/features/connectivity/notifications.test.mjs tests/features/preview/client.test.mjs
PYTHONPATH=server /path/to/existing/python -m unittest discover -s tests/features/preview -p 'test_*.py' -v
DEVWISP_PYTHON=/path/to/existing/python \
DEVWISP_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
DEVWISP_CHROMIUM=/path/to/chrome node tests/features/preview/browser.mjs
node node_modules/typescript/bin/tsc --project tsconfig.app.json --incremental false --noEmit
```

Browser reports/screenshots live under the ignored `artifacts/s4-preview/`.
Fixtures use independent temporary ports/output folders and clean up servers,
browser processes and generated files in `finally`. Only the named persistent
test files are included; no repository-wide ignore rule is changed.

The browser entry explicitly selects full Chromium (`channel: 'chromium'`)
unless `DEVWISP_CHROMIUM` supplies an exact executable. It never retries a
failed shell run with another browser. Only the browser child environment has
HTTP/HTTPS/ALL/NO proxy variables removed by default; the caller, Python fixture
and running application are unchanged. This fixture needs its synthetic
`remote-preview.test` hostname to resolve inside the browser rather than through
an unrelated environment proxy. `--no-proxy-server` alone was insufficient for
the installed headless-shell's WebSockets.

Optional controls for the **same** 18-check entry:

- `DEVWISP_PREVIEW_BROWSER=headless-shell`: select Playwright's shell instead.
- `DEVWISP_BROWSER_PROXY_ENV=inherit`: retain proxy variables to reproduce the
  original environment-dependent shell failure.
- `DEVWISP_BROWSER_REPORT_DIR=...`: separate results for each run.
- `DEVWISP_PREVIEW_DIAGNOSTICS=1`: additionally probe real echo WebSockets using
  hostname/numeric loopback from top-page/opaque iframe contexts. These probes
  do not replace, mock or relax the real Vite HMR check.
- `DEVWISP_BROWSER_NETLOG=/absolute/path/to/netlog.json`: record native browser
  routing/handshakes and generate `netlog-summary.json` after browser shutdown.

Every run writes `runtime.json` with the actual executable and process arguments
on Linux, CDP browser/revision, Playwright version, proxy variable **names**,
WebSocket events, fixture accepts, Vite upgrades and HMR edit/client timing.
`browser-report.json` also records failures, avoiding a stale successful report
when reusing an output directory. Top-page CDP can miss out-of-process iframe
events; use the native net-log plus fixture/Vite/frame events to assess the
handshake. See [the recorded comparison and exact reproduction commands](BROWSER_ENVIRONMENT.md).

Module validation on 2026-12-04: H1 10 / E1 client 4 Node tests, E1 backend
12 tests and 18 Chromium checks passed. The backend checks include closing
already-open WebSockets on owner revocation/expiration and bounding both text
and binary request sizes. TypeScript and the app's in-memory production build
also passed. The browser fixture builds and loads the real preview component;
the normal app build does not yet include it because S0 has not mounted it.
These results cover the documented fixtures, not a production LAN/tunnel or
native-device acceptance run. No formal service was restarted or published.

Suggested release classification on S0 integration: New Feature / MINOR,
because users gain the ability to preview a running remote development site.
Global versions and user-visible changelog belong to S0.

## E2 feedback integration

`PreviewPanel` accepts optional `feedbackHost` and `captureBridge` props. Without
a feedback host the E1 UI is unchanged. With a host, element and region selection
uses the existing opaque iframe; page actions are intercepted while selecting.
Comments, a real cropped PNG and bounded page context are appended to the
original draft through the host adapter, never sent automatically. The default
browser capture uses real current-tab sharing in supported secure contexts;
HTTP hosts need a separately supplied real capture bridge. Missing capability,
denied permission, navigation, invalid draft and unknown append receipts remain
explicit, recoverable states. See [the feedback and capture API](FEEDBACK_API.md)
for target binding, idempotency, lifecycle and platform boundaries.

Run the original 18 browser checks plus E2 pixel/interaction checks with:

```sh
DEVWISP_PREVIEW_FEEDBACK_TESTS=1 node tests/features/preview/browser.mjs
node --test tests/features/preview/feedback.test.mjs
```

For the real Chromium current-tab capture path as well, add
`DEVWISP_PREVIEW_NATIVE_CAPTURE=1`. This test-only setting auto-selects the named
local fixture tab for display capture; it does not provide fake video frames or
change iframe/web-origin security. The native capture fixture uses a secure
loopback context. Video color-space conversion can alter RGB slightly, so its
pixel check uses bounded color tolerance; the lossless host capture path checks
exact RGBA and crop dimensions.

Keep the same existing Python/Playwright paths and browser-environment setup
described above. E2 browser fixtures use a real Uvicorn/Vite site and an explicit
QA host capture adapter that returns actual browser screenshot pixels; their
draft append receiver is a fixture, not a production S1/S0 integration.
