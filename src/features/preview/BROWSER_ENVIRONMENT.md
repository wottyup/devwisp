# S4 / E1 browser-environment comparison

Investigation date: 2026-12-04. Product baseline: `a20472ac8` in the original
`feature/s4-preview-remote` worktree. Only the S4 test entry, test fixture and
module documentation changed. H1 notification and E1 preview product source
remain unchanged. Classification: **Fix / PATCH** for test reproducibility;
no product version or release history change.

## Finding and scope

The installed headless-shell selected the inherited **environment proxy** for
hostname WebSockets despite the existing `--no-proxy-server` argument. Native
Chromium net-log shows `PROXY 127.0.0.1:10809`, a TCP connection to that address,
`CONNECT remote-preview.test:<fixture-port>`, a proxy `200 Connection established`,
then an empty response to the WebSocket upgrade (`ERR_EMPTY_RESPONSE`, -324).
The request did not reach the fixture's ASGI WebSocket handler or Vite.

The browser-only host mapping for `remote-preview.test` does not make that
synthetic hostname resolvable by a separate environment proxy. HTTP page,
CSS, images and fetch succeeding therefore did not prove that the WebSocket
used the same network route.

Removing proxy variables **only from the browser child environment** makes the
same shell select `DIRECT`, connect to the actual Uvicorn fixture port, receive
`101 Switching Protocols` and pass the unchanged real Vite HMR assertion.
Reintroducing `HTTPS_PROXY=http://127.0.0.1:10809` alone reproduces the failure.
The fixture and Node parent retain their original environment in the browser-only
isolation comparison. Changing the browser executable to full Chromium also
passes with the original inherited environment: that executable selects `DIRECT`.

This localizes the failure to this installed shell's environment-proxy selection
for the synthetic hostname. It is **not evidence that all preview-proxy
WebSockets are broken**, nor that `Origin: null` must be rejected. The shell's
top-page hostname echo also fails with a normal Origin, while its numeric
loopback echo succeeds from an opaque iframe with `Origin: null`. With the
environment isolated, both contexts and the actual preview HMR work.

The internal reason this shell selects the environment proxy despite the flag,
and the proxy service's internal reason for closing that tunnel, were not
established by auditing their source. Do not generalize this result to all
Chromium builds, public reverse proxies, or production deployments.

## Actual browsers and launch configuration

Both binaries came from the existing Playwright installation; no dependencies
or browsers were installed during this investigation.

| Property | Default shell in the original entry | Full Chromium |
| --- | --- | --- |
| Playwright | 1.64.1 | 1.64.1 |
| Actual executable | `/root/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell` | `/root/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome` |
| CDP product | `HeadlessChrome/156.0.8078.4` | `Chrome/156.0.8078.4` |
| CDP revision | `@f842f52ef39fd97b449eb27cff414bf05a98ddce` | same |
| JavaScript | `15.6.75` | `15.6.75` |
| UA browser version | `HeadlessChrome/156.0.8078.4` | `HeadlessChrome/156.0.0.0` |
| Node / platform | `v24.19.0` / Linux | same |

The original launches used the same process flags apart from executable and
temporary profile path. Their fixture-specific flags were:

```text
--headless
--no-sandbox
--host-resolver-rules=MAP remote-preview.test 127.0.0.1
--no-proxy-server
--user-data-dir=/tmp/playwright_chromiumdev_profile-<per-run suffix>
--remote-debugging-pipe
--no-startup-window
```

Playwright also supplied its default flags. Complete **actual argv**, not just
the requested launch options, are recorded for every run in
`runtime.json → environment.processes[].args` using Linux `/proc`. The initial
two full argv recordings are also preserved in
`artifacts/s4-preview/environment-review/launches.json`. The diagnostic runs
add `--log-net-log=<absolute output path>`. No web-security, origin isolation or
local-network security feature is disabled to obtain a pass.

`Browser.getBrowserCommandLine` failed for **both** binaries with
`--enable-automation not set`; that limitation is recorded rather than
guessing a command line or changing the automation flags. The runtime record
does not serialize the full child environment or proxy credentials: only proxy
variable names and the chosen isolation policy are included.

## Handshake comparisons

Every row below runs the same real Vite + Uvicorn fixture and original 18-check
suite. The diagnostic echo matrix is additional evidence, not a replacement
for preview HMR.

| Browser / proxy environment | Hostname WS (top / opaque iframe) | Numeric loopback WS (top / opaque iframe) | Actual preview HMR | Suite |
| --- | --- | --- | --- | --- |
| Shell / inherited | error / error | echo / echo | external environment proxy, no ASGI request or Vite upgrade | HMR timeout, failed |
| Full Chromium / inherited | echo / echo | echo / echo | DIRECT, HTTP 101, `vite-hmr`, update received | 18/18 |
| Shell / browser-only isolation | echo / echo | echo / echo | DIRECT, HTTP 101, `vite-hmr`, update received | 18/18 |
| Full Chromium / default isolation | not requested | not requested | DIRECT, HTTP 101, `vite-hmr`, update received | 18/18 |

For the real preview, the browser sends `Origin: null` and subprotocol
`vite-hmr`. Successful runs show: browser HTTP 101; fixture request + accept;
Vite upgrade + connection; Playwright `connected` and `update` messages; visible
heading changes to **updated through HMR** after writing `version.js`.
At the file edit the successful runs have one connected Vite client; failed
shell runs have zero. This was not resolved by adding a delay or waiting longer.

Top-page CDP sees the shell failure, but can miss full Chromium's out-of-process
iframe network events. Its absence is not an absent handshake. Native net-log,
Playwright frame events, fixture traces and Vite traces provide independent
evidence. `netlog-summary.json` extracts the actual proxy choice, TCP peer,
request Origin/protocol, HTTP response status and upgrade failure.

## Reproducible entry

Run from the S4 worktree. These are the existing executables/modules in the
investigated environment; use equivalent existing paths on another host.
This worktree initially had no `node_modules`. Validation reused the existing
workspace dependencies through a temporary symlink; no install was performed.
If this worktree still has no dependency path, create that same link first
(the command fails rather than replacing an existing path):

```sh
ln -s /mnt/data/code/devwisp/node_modules node_modules
```

After testing, use `unlink node_modules` **only if you created that link**.
The investigation removed its temporary link after all checks. Existing user
dependency paths must be retained.

```sh
export DEVWISP_PYTHON=/mnt/data/code/devwisp/.venv/bin/python
export DEVWISP_PLAYWRIGHT_MODULE=/mnt/data/code/node_modules/.pnpm/playwright@1.64.1/node_modules/playwright/index.mjs

# Stable acceptance: exact full Chromium executable, browser proxy isolation.
DEVWISP_CHROMIUM=/root/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome \
DEVWISP_BROWSER_PROXY_ENV=isolated \
DEVWISP_BROWSER_REPORT_DIR=artifacts/s4-preview/acceptance \
node tests/features/preview/browser.mjs
```

Without an executable override the entry explicitly selects
`channel: 'chromium'`, not Playwright's implicit headless-shell. There is no
catch-and-retry fallback. `DEVWISP_PREVIEW_BROWSER=headless-shell` selects the
shell, unless an explicit executable override takes precedence. Every run
records what actually launched, including version and argv.

```sh
# Reproduce the original failure with the original shell + environment proxy.
# Expected outcome in this environment: nonzero exit at the real HMR assertion.
env -u DEVWISP_CHROMIUM \
HTTPS_PROXY=http://127.0.0.1:10809 \
DEVWISP_PREVIEW_BROWSER=headless-shell \
DEVWISP_BROWSER_PROXY_ENV=inherit DEVWISP_PREVIEW_DIAGNOSTICS=1 \
DEVWISP_BROWSER_REPORT_DIR=artifacts/s4-preview/shell-inherited \
DEVWISP_BROWSER_NETLOG="$PWD/artifacts/s4-preview/shell-inherited-netlog.json" \
node tests/features/preview/browser.mjs

# Same shell and inherited parent variables; isolate only the browser child.
env -u DEVWISP_CHROMIUM \
DEVWISP_PREVIEW_BROWSER=headless-shell \
DEVWISP_BROWSER_PROXY_ENV=isolated DEVWISP_PREVIEW_DIAGNOSTICS=1 \
DEVWISP_BROWSER_REPORT_DIR=artifacts/s4-preview/shell-isolated \
DEVWISP_BROWSER_NETLOG="$PWD/artifacts/s4-preview/shell-isolated-netlog.json" \
node tests/features/preview/browser.mjs
```

The inherited failure requires the documented proxy environment. On a machine
without that proxy it need not fail. Isolation removes case-insensitive
HTTP_PROXY, HTTPS_PROXY, ALL_PROXY and NO_PROXY keys from the browser child
only; it does not change shell profiles, machine proxy settings, application
configuration or other services.

## Validation and retained evidence

The investigation reports remain in the ignored
`artifacts/s4-preview/environment-review/` directory:

- `shell-inherited-final/`: expected failing inherited-shell reproduction.
- `full-inherited-final/`: exact full executable, inherited environment.
- `shell-final/`: shell with browser-only isolation and echo matrix.
- `full-final/`: default full Chromium entry with browser-only isolation.
- `shell-uppercase/`: inherited uppercase `HTTPS_PROXY` alone reproduces failure.
- Corresponding native `*-netlog.json` files, per-run `runtime.json`,
  `browser-report.json` and final-run `netlog-summary.json`.

Required regression commands:

```sh
node --test tests/features/connectivity/notifications.test.mjs tests/features/preview/client.test.mjs
PYTHONPATH=server "$DEVWISP_PYTHON" -m unittest discover -s tests/features/preview -p 'test_*.py' -v
node node_modules/typescript/bin/tsc --project tsconfig.app.json --incremental false --noEmit
```

Final validation: **14/14 frontend, 12/12 backend, 18/18 browser checks** and
TypeScript passed. The isolated shell also passed all 18 browser checks. The
inherited-shell negative control remains a recorded failure, never counted as
an acceptance pass. Existing Starlette/httpx deprecation output did not fail the
backend tests and was not addressed by installing dependencies.

The HMR assertion, real network updates and
`sandbox="allow-scripts allow-forms"` remain unchanged. The diagnostic echo
endpoint exists only in the standalone test fixture when explicitly enabled.
No main-page mounting, real pairing/authentication, public route registration,
element selection, screenshot capability or device control was added. S0 still
owns real-application integration and public-network acceptance. No version
change, push, deployment or service restart was performed.
