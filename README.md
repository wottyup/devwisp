# DevWisp (Remote Development Workbench)

**English** | [简体中文](README.zh-CN.md)

<p align="center"><img src="public/devwisp-robot.svg" alt="DevWisp robot logo" width="96"></p>

<p align="center">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/web%20version-0.170.0--dev.1-orange?style=flat-square" alt="Web version 0.170.0-dev.1"></a>
  <a href="https://github.com/wottyup/devwisp/stargazers"><img src="https://img.shields.io/github/stars/wottyup/devwisp?style=flat-square" alt="GitHub stars"></a>
  <a href="https://github.com/wottyup/devwisp/forks"><img src="https://img.shields.io/github/forks/wottyup/devwisp?style=flat-square" alt="GitHub forks"></a>
  <a href="https://github.com/wottyup/devwisp/issues"><img src="https://img.shields.io/github/issues/wottyup/devwisp?style=flat-square" alt="Open issues"></a>
  <a href="https://github.com/wottyup/devwisp/commits/main"><img src="https://img.shields.io/github/last-commit/wottyup/devwisp?style=flat-square" alt="Latest commit"></a>
</p>
<p align="center">
  <a href="android/app/build.gradle"><img src="https://img.shields.io/badge/Android-8.0%2B%20%28API%2026%29-3DDC84?logo=android&amp;logoColor=white&amp;style=flat-square" alt="Android 8.0 and up"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/React-19-149ECA?logo=react&amp;logoColor=white&amp;style=flat-square" alt="React 19"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Vite-7-646CFF?logo=vite&amp;logoColor=white&amp;style=flat-square" alt="Vite 7"></a>
  <a href="server/requirements.txt"><img src="https://img.shields.io/badge/FastAPI-Python-009688?logo=fastapi&amp;logoColor=white&amp;style=flat-square" alt="FastAPI Python backend"></a>
  <a href="android/build.gradle"><img src="https://img.shields.io/badge/Kotlin-2.0.21-7F52FF?logo=kotlin&amp;logoColor=white&amp;style=flat-square" alt="Kotlin 2.0.21"></a>
</p>

Remotely view and control Codex and Claude Code running on your development computer from a mobile browser or native Android app. Supports session history, real-time message exchange, model selection, attachments, workspace files, and a terminal; the coding assistants run on the development computer.

## Project addresses

Open **Project addresses** beside Token usage and Settings at the bottom of the sidebar. The table opens in a floating window from the right; on desktop you can move and resize it, and its layout is remembered. Add rows and columns, rename columns, and edit cells; changes are saved automatically on the host and shared with paired devices.

## Workspace file browser

Use the list/grid controls at the top of the file browser to change the layout.
On desktop, choose **Open file browser in a window** to drag, resize or maximize
the browser; **Dock to right sidebar** restores the sidebar. Grid columns adapt
to the available width, and overflowing rows scroll. The layout preference and
window position/size are remembered locally. Opening a folder in grid view
navigates into it; **Up** returns to its parent. Search, file actions and unsaved
editor drafts remain available when docking or undocking. Mobile uses the
existing drawer with list/grid controls.

## Antigravity (Web Preview)

Use the official Antigravity CLI from Dev Wisp. Install the CLI and sign in through
**Settings → Antigravity → Open login terminal**, then select Antigravity for a
chat. The preview supports individual and concurrent chats, file changes,
approvals and interactive questions. Account quota is available in Settings;
Google account and regional eligibility still apply. Plugin management is not
yet supported for this mode.

See the [Antigravity guide](guides/antigravity.md) for setup, supported features
and troubleshooting.

## Prerequisites

- Codex CLI installed and logged in, invoked as `codex`
- Node.js 20.19+ and pnpm
- Python 3.10+
- Phone and computer on the same trusted LAN

## First-time Setup

Create a Python virtual environment in the project directory and install the server dependencies:

```bash
cd /code/devwisp
python3 -m venv .venv
. .venv/bin/activate
pip install -r server/requirements.txt
```

Frontend dependencies are managed by `/code/pnpm-workspace.yaml`. After running `pnpm install` once from the workspace root, use the start command below.

## Starting

For day-to-day remote use, run the following in a terminal on your computer: it builds the web frontend, then starts both the local Codex engine and the LAN page.

```bash
cd /code
pnpm --filter devwisp start
```

The built assets support compression and caching, which is good for long sessions on a phone. Only use `pnpm --filter devwisp dev` when editing the frontend and you want hot reload; the dev server loads heavier debug assets.

When startup finishes, the terminal prints a pairing code needed to authorize a new browser. Open `http://<computer's LAN IP>:26546` on the phone. After pairing succeeds, that browser is recorded as a trusted device: you won't need to enter the code again even if the local service restarts; only a new browser, an incognito window, or clearing site data requires re-pairing. You can also visit `http://127.0.0.1:26546` locally on the computer.

The web version connects only to the DevWisp service at the URL currently open. To access another computer, just open that computer's web address and pair separately.

To keep it running in the background, install the systemd units from the repo:

```bash
sudo install -m 0644 /code/devwisp/deploy/devwisp.service /etc/systemd/system/devwisp.service
sudo install -m 0644 /code/devwisp/deploy/devwisp-tmux.service /etc/systemd/system/devwisp-tmux.service
sudo systemctl daemon-reload
sudo systemctl enable --now devwisp-tmux.service devwisp.service
```

These units build the web frontend at startup and serve the built assets. After updating an installed unit, run `systemctl daemon-reload`; an already-running service must be restarted after its chat tasks finish to load the new backend. The service also manages Codex child processes, so restarting interrupts any tasks still in progress.

View the resident service's pairing code and logs with:

```bash
journalctl -u devwisp.service -f
```

The web service forwards API and WebSocket requests to `127.0.0.1:18766` on the computer. The Codex App Server is reached only via local stdio; it opens no network port. The web connection between phone and computer uses LAN HTTP; use it only on trusted networks and allow the computer's firewall to accept connections on port 26546.

Both Windows and Linux are supported. On native Windows, create `.venv` in a PowerShell session in the project directory, then run `pnpm --filter devwisp start`, or double-click `start-devwisp.bat`; the launcher automatically uses `.venv\Scripts\python.exe`, the shared `F:\1code\node_modules` workspace dependencies, and supports `codex.cmd`/`codex.exe`. If Codex is not on PATH, set it explicitly:

```powershell
$env:DEVWISP_COMMAND = "C:\Users\<your username>\AppData\Roaming\npm\codex.cmd"
$env:DEVWISP_WORKSPACE = "C:\path\to\your\project"
pnpm --filter devwisp start
```

On Linux/macOS the chat terminal keeps sessions alive with tmux; on Linux run `sudo apt-get install tmux`, on macOS run `brew install tmux`. When using systemd, also install `devwisp-tmux.service` above so the tmux shell can reconnect after the Python service restarts. Sessions are cleaned up after a computer reboot, when the tmux service is stopped manually, when you type `exit`, when a session is idle for 30 minutes, or when there are more than 10 unattached sessions. Native Windows terminals keep temporary-shell behavior.

If an API works in your terminal but fails from the systemd service, check the service's proxy environment. Shell proxy settings are not inherited automatically. Set `HTTP_PROXY` and `HTTPS_PROXY` to your existing HTTP proxy in a service environment file or systemd drop-in, and set `NO_PROXY` to include localhost and the LAN addresses you use. For Node.js 24 runtimes using built-in fetch, also set `NODE_USE_ENV_PROXY=1`. Apply the environment with a service restart when other conversations are idle; keep TLS certificate verification enabled. A provider's country or region restriction can return HTTP 403 even when the API key is valid.

## SSH MCP Remote Servers

In the web UI, go to Settings → SSH MCP Servers and enter the server IP or hostname, port, username, and password; you can add multiple hosts. SSH passwords are stored on the computer running DevWisp, and the settings page never echoes saved passwords. After saving, new or reopened Codex conversations use the latest settings; running conversations are unaffected. SSH MCP currently connects only to Codex; Claude Code's command approval cannot yet be forwarded to the web UI.

The backend must be installed on the same host as the Codex it drives; a Linux backend cannot directly see a Codex process on a separate Windows host.

Trusted-device token digests are stored in the user data directory; raw tokens and pairing codes are never written to that file. Windows defaults to `%LOCALAPPDATA%\DevWisp`, keeping app data out of the project or restricted Codex run directories; Linux/macOS default to `~/.codex/devwisp`. Signing out in the web UI revokes the current device; if a device is lost, stop the service, delete the authorization files in that directory, and start it again to re-pair all devices. Locations can be overridden with `DEVWISP_HOME` or `DEVWISP_AUTH_FILE`.

## Working Directory and Session History

New conversations default to the directory above the app repo as the working directory (for example, if the app lives at `/code/devwisp`, the default working directory is `/code`), so newly cloned projects sit alongside `devwisp` rather than inside the app repo. You can override this with an environment variable or a start argument:

```bash
DEVWISP_WORKSPACE=/path/to/your/project pnpm --filter devwisp engine:dev
```

The history list reads the 100 most recent non-archived Codex sessions on the machine, including ones created in other working directories; after opening a session, its working directory is shown below the title. The backend watches the Codex session files and pushes updates to the sidebar over WebSocket, so no page refresh is needed.

The local Codex App Server uses the user-level `CODEX_HOME` directly by default, so the web UI and desktop Codex read and write the same configuration, models, and session history. Like Hapi, on Windows it prefers the Codex CLI actually resolved from PATH and starts the app-server directly, connecting through a random port that listens only on `127.0.0.1` plus a capability token; it no longer depends on a shared daemon/control socket requiring extra privileges. A code-installed Codex resolves from the `.cmd` shim to the `codex.js` in the same installation and is started by Node. Conversations created or resumed in the web UI are written to the user's existing history by the Codex app-server. You can set `DEVWISP_APP_SERVER_HOME` explicitly to pin a separate data directory.

## Handing Sessions Back and Forth Between the Web UI and Local Codex

A session to which the web UI has sent messages is held for writing by the web-specific App Server. To continue that session in the local Codex, first wait for the web reply to finish, then click "Return to machine" at the top-right of the chat page and confirm. This only closes the web-specific Codex child process; it does not restart the dev service, SSH sessions, or browser pairing, and the web UI will not automatically reclaim the session.

To continue in the web UI again, make sure the local Codex has finished the session's tasks, then click "Take over" at the top-right. If the machine still holds the session, the web UI clearly warns that the session is being used by another Codex instance.

## Building

```bash
cd /code
pnpm --filter devwisp build
```

Build output goes to `devwisp/dist`. `pnpm start` builds automatically and serves the page via Vite preview, with `scripts/dev.mjs --production` starting the Python engine at the same time; under systemd, `devwisp.service` manages it continuously in the background.


### Local DeepSeek Harness

Install the server dependencies from the [first-time setup](#first-time-setup),
then add your provider, models and API key under **Settings → DeepSeek API**.
Click **Save and apply** and create a **DeepSeek Harness** conversation.
Official and compatible third-party APIs are supported, with multiple provider
profiles and models.

See the [DeepSeek guide](guides/deepseek.md) for setup, agents, permissions and
troubleshooting.

### Chat token usage

The web composer displays compact **Chat tokens**, **Today** and **Total tokens** counters beneath the input. **Today** covers all conversations and engines, grouped by turn start date in the current device’s time zone, and rolls over at local midnight. The chat counter follows the selected conversation; all three counters update through the existing paired chat connection as soon as an engine returns usage. Hover over or tap a counter to view model usage and reporting coverage for its scope. The project dashboard also refreshes on usage events. Initial loads, reconnects and returning to the page recover the latest saved counts; a 30-second fallback supports older connections. If an engine reports usage only at request completion, counters update then rather than estimating consumption from generated text.

Open **Token usage → Project usage** to see usage returned by Codex, Claude Code and DeepSeek Harness for chats started through Dev Wisp, including third-party API providers. Filter by date, engine or model, view daily trends and open individual turns. Counters are stored locally in `chat-usage.sqlite3` alongside shared state and survive service restarts; no prompts, replies or API keys are stored in the ledger.

Recording starts after the updated backend is loaded. Historical CLI sessions are not imported. Unreported counters appear as **—**, and partial or missing usage is identified explicitly. Cache tokens are included in input and reasoning tokens in output, so neither is added twice. The existing provider dashboards remain available under **Platform usage**; their billing totals are separate.
