# DevWisp

**English** | [简体中文](README.zh-CN.md)

<p align="center"><img src="public/devwisp-robot.svg" alt="DevWisp robot logo" width="96"></p>

<p align="center">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/github/package-json/v/wottyup/devwisp?label=web%20version&amp;style=flat-square" alt="Web version"></a>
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

DevWisp is a remote development workbench that brings together AI coding tools including Codex, Claude Code, DeepSeek Harness and Antigravity. With a separately configured tunnel or private network, use a browser or the [native Android app](android/README.md) to connect from outside your home or office, manage and resume coding sessions, and use the computer's available development tools. Projects, development environments and task execution stay on your computer.

With a supported engine, you can authorize AI control of the built-in terminal to help run commands, diagnose problems and work on remote servers. SSH connections are managed on the host, so you do not need to put a login password in the conversation. Multiple sessions and windows let you work across modes in parallel, bringing code, files and server operations into a focused workspace.

[Website](https://d.wotty.org) · [Changes and versions](CHANGELOG.md) · [Issues](https://github.com/wottyup/devwisp/issues)

## Demos

Play each English recording below, or select **Open video** to view it separately.

| Multiple AI modes in parallel | Group mode |
| --- | --- |
| <video controls src="site/media/modes-en.mp4" width="440"><a href="https://d.wotty.org/demos/modes-en.mp4"><img src="site/media/modes-en.webp" alt="Codex, Claude Code, DeepSeek Harness and Antigravity developing a search feature in parallel" width="440"></a></video><br>[Open video](https://d.wotty.org/demos/modes-en.mp4)<br>Work across AI modes with up to ten concurrent chat windows. | <video controls src="site/media/group-en.mp4" width="440"><a href="https://d.wotty.org/demos/group-en.mp4"><img src="site/media/group-en.webp" alt="Group members developing in parallel and submitting their work for review" width="440"></a></video><br>[Open video](https://d.wotty.org/demos/group-en.mp4)<br>Assign work to group members and follow development, revisions and review. |

| Reuse an earlier plan | Chat translation |
| --- | --- |
| <video controls src="site/media/plan-en.mp4" width="440"><a href="https://d.wotty.org/demos/plan-en.mp4"><img src="site/media/plan-en.webp" alt="Referencing an earlier plan in a new Codex conversation" width="440"></a></video><br>[Open video](https://d.wotty.org/demos/plan-en.mp4)<br>Attach a previous conversation and continue its plan in a new chat. | <video controls src="site/media/translation-en.mp4" width="440"><a href="https://d.wotty.org/demos/translation-en.mp4"><img src="site/media/translation-en.webp" alt="Previewing an English translation before sending and reading the translated reply" width="440"></a></video><br>[Open video](https://d.wotty.org/demos/translation-en.mp4)<br>Preview translated drafts and read AI replies with the original text available. |

| Hand a terminal to AI | Continue on your phone |
| --- | --- |
| <video controls src="site/media/terminal-en.mp4" width="440"><a href="https://d.wotty.org/demos/terminal-en.mp4"><img src="site/media/terminal-en.webp" alt="Signing in over SSH and handing the connected terminal to AI" width="440"></a></video><br>[Open video](https://d.wotty.org/demos/terminal-en.mp4)<br>Sign in yourself, hand the terminal to AI and follow its commands. | <video controls src="site/media/android-en.mp4" width="220"><a href="https://d.wotty.org/demos/android-en.mp4"><img src="site/media/android-en.webp" alt="Opening the desktop Search logic conversation in the Android app" width="110"></a></video><br>[Open video](https://d.wotty.org/demos/android-en.mp4)<br>Open your desktop conversation, add a requirement and check the result in the Android preview browser. |

## What you can do

- Open and resume conversations, follow replies and tool activity, and work with multiple chats at once.
- Assign work in a group, with parallel execution, lead review and revisions; open native chats and groups side by side.
- Chat directly with a connected external Agent or add it as a group worker. Its declared capabilities and granted scope determine the available operations.
- Choose available models, thinking levels and permissions; respond to supported approvals and questions. Capabilities and attachments vary by engine and model.
- Preview English translations of Chinese drafts as you type and read translated AI replies in the web chat.
- Browse workspace files, preview and edit supported files inside the workspace, and preview supported external files read-only. Use the terminal and review file changes from the conversation.
- Queue or schedule messages, manage project addresses, and inspect reported token usage.

## Engines at a glance

Install and configure the engines you intend to use; they do not all have to be installed. The available models, permissions, tools and attachments depend on the engine, model and provider.

| Engine | Setup on the development computer | Notes |
| --- | --- | --- |
| Codex | Install and sign in to the Codex CLI. Make `codex` available on PATH or set `DEVWISP_COMMAND`. | Uses the local Codex configuration and session history. A session can be handed between DevWisp and the local CLI. |
| Claude Code | Install and sign in to the Claude Code CLI. | Use the model and permission options returned for that engine; supported permission requests appear in the chat. |
| DeepSeek Harness | Configure a provider, protocol, model ID and API key in **Settings → DeepSeek API**, then **Save and apply**. | Supports DeepSeek and compatible third-party APIs. This uses an API, not a DeepSeek website session. See the [guide](guides/deepseek.md). |
| Antigravity | Install the official CLI and sign in from **Settings → Antigravity → Open login terminal**. | Web preview; account and regional eligibility apply. In-turn steering, DevWisp SSH/terminal tools and plugin management are not integrated. See the [guide](guides/antigravity.md). |

For DeepSeek, the settings support OpenAI Responses, Anthropic Messages and OpenAI Chat Completions protocols. Enter the provider's base URL without an endpoint such as `/chat/completions`. **Test connection** makes real, potentially billable requests. Saved profiles can contain multiple models; applying a profile changes the provider for subsequent turns. Select an Agent before the first message of a new DeepSeek chat; changing it requires a new chat.

Antigravity's guide describes the official Linux CLI, login, quota display and preview limitations. Native tools and permissions still apply. API configuration does not imply that every provider or model offers the same search or tool capabilities.

## Chat and workspace features

### Conversations and messages

The sidebar lets you create or reopen a conversation and shows its engine and history. The desktop web app supports up to ten native chat or group windows with one shared composer at the bottom. Selecting a window changes the sending target while keeping drafts and attachments separate for each conversation. Check the target above the input before sending. Follow streaming replies, supported tool activity and file changes as they arrive. Model, thinking and permission controls appear when provided by the selected engine.

Use the composer to send a message, queue one while a reply is running, or schedule it for later. Queued text can be edited. Plan reviews, permissions and interactive questions are shown when the engine produces them; choices do not grant unrelated permissions. Whether a running turn accepts an immediate follow-up depends on the engine.

The web composer supports images, PDF and other document/source attachments. On desktop, paste an image into the input; the file picker is for documents and source files. On mobile, the picker also accepts images. Supported image types include PNG, JPEG, WebP and GIF. Documents are limited to eight per message and 20 MB per document; extracted content may be truncated, and actual model interpretation depends on the engine and provider. PDF and supported spreadsheets can be passed as original files; other document formats may be extracted as text. Check the composer notices and the relevant engine before relying on an attachment.

| Engine | Attachment handling in the web client |
| --- | --- |
| Codex | Images are sent with the turn; original PDF/Excel attachments are supplied as temporary local files for tools to read. |
| Claude Code | Images and original PDF/Excel attachments are staged for the local CLI to access. |
| DeepSeek Harness | Images are included in Harness content blocks; original PDF/Excel files are staged for tools to read. Image understanding depends on the selected model and provider. |
| Antigravity | Image support is checked against the CLI's reported capability; original files are staged for the session. The CLI and model determine what can be read. |

Temporary attachment paths are not the original file locations and are not intended as output folders. An engine may need suitable tools and permissions to read an original file.

### Group mode

Select `+` beside **Group chats** in the sidebar, name the group, add existing chats or create member sessions, choose their models and designate a lead. Use **Chat** for discussion or **Assign → Lead assigns** for development work. The group lead assigns and reviews the work, returning specific tasks for revision when needed.

Click a group name to open or select it. Its context menu contains **Open concurrently**, **Rename** and **Group settings**. Concurrent opening retains existing windows; use the `×` on a window tab to close it. The top-right exit-concurrency button has been removed. Closing a window does not stop its group tasks.

Open a message's progress card for its workflow and activity log, or select **View all tasks** for the overview. The top-right folder button opens, closes and reopens the group lead's working directory. See the [group mode guide](guides/group-mode.md) for details and help when completed work does not appear on the page.

### External Agents

Select `+` beside **Agent chat** in the sidebar, choose a connection and select **Start chat**. Send text and links, continue saved conversations, inspect execution records and download delivered files without creating a group. Connections can also be managed under **Group settings → Add members → External Agent** and added as group workers; the lead remains a native session.

A successful connection confirms reachability. Code, website and container operations depend on the Agent's implementation and authorization. See the [direct chat instructions](src/features/agent-chat/README.md), [integration guide](docs/EXTERNAL_AGENT_INTEGRATION.md) and [protocol specification](docs/外部Agent接入接口规范.md), currently in Chinese. These web entries do not imply corresponding native Android support.

### Chat translation

In the web app, open **Settings → Chat translation**, configure a translation provider and enable the feature. Chinese drafts show an English preview and are sent in English; English input is sent unchanged. Enable **Prefer translated chat messages** to display Chinese translations of AI replies, with controls to view the English original and copy the translation.

Providers include Google Cloud Translation, Microsoft Translator, DeepL, Codex, Claude Code and compatible APIs; multiple configurations can be saved. Draft previews can be delayed or reused, and reply translations appear after the reply is available. Response time depends on the selected provider.

### Files, terminal and remote access

The workspace browser has list and grid views, file search and a desktop floating-window option. Supported files inside the workspace can be previewed and edited. Supported paths outside the workspace can be previewed read-only; they are not opened for editing through that external preview. The chat can show file changes and links back to files.

Use the terminal for work on the host. On Linux/macOS, tmux can keep terminal sessions alive; native Windows uses temporary shells. Configure remote hosts under **Settings → SSH MCP Servers** where supported. DeepSeek's [guide](guides/deepseek.md) describes SSH MCP and handing a connected terminal to AI; Antigravity does not integrate DevWisp SSH/terminal tools. Permissions and approvals remain specific to the engine and operation.

### Usage, appearance and devices

Chat, today and total token counters show usage reported by engines. **Token usage → Project usage** provides filters and turn details for recorded usage. Missing or partial values remain unknown rather than being estimated, and provider billing totals are separate. Historical CLI usage is not backfilled.

Settings offers light, dark, warm, retro, pixel and custom themes, including custom colors and backgrounds. The web layout adapts to desktop and mobile screens. The [Android app](android/README.md) is a native client, not a WebView; its behavior and supported controls may differ from the web interface and depend on the connected computer's service version.

## First-time setup

You need Node.js 20.19+ in the 20.x line or 22.12+, pnpm, and Python 3.10 or newer. Devices can connect directly over a trusted LAN or through a separately configured remote connection.

Clone the repository into a pnpm workspace. For example, create a workspace directory and clone DevWisp into it:

```bash
mkdir code
cd code
git clone https://github.com/wottyup/devwisp.git
```

In the parent `code` directory, create `pnpm-workspace.yaml` with the following contents. If the file already exists, add `devwisp` to its existing `packages` list instead of replacing it.

```yaml
packages:
  - 'devwisp'
```

Install Node dependencies from that workspace root:

```bash
pnpm install
```

Create a Python virtual environment and install the backend dependencies from the `devwisp` project directory. On Linux/macOS:

```bash
cd devwisp
python3 -m venv .venv
.venv/bin/python -m pip install -r server/requirements.txt
```

On Windows, from PowerShell in the workspace root:

```powershell
cd devwisp
py -3 -m venv .venv
.venv\Scripts\python.exe -m pip install -r server/requirements.txt
```

## Start and pair

After installing Python dependencies you are in `devwisp`. Return to the parent workspace root (`code` in the example), then run:

```bash
cd ..
pnpm --filter devwisp start
```

This builds the frontend and starts the local service. Open [http://127.0.0.1:26546](http://127.0.0.1:26546) on the computer, or `http://<computer-LAN-IP>:26546` on a device on the same network. Enter the pairing code shown by the service. The browser remains trusted after pairing; a new browser, private session or cleared site data needs pairing again. The Android app uses the same computer address and pairing code; see its [instructions](android/README.md).

The default LAN connection uses HTTP: use it only on a trusted network and allow port 26546 through the computer's firewall if necessary. A device connects to the computer in the address it opens; another computer requires its own service and pairing.

## Remote access and development

To work from outside the LAN, configure your own tunneling or private-network service to reach the DevWisp frontend on port `26546` of the development computer. Use the address supplied by that service in the remote browser or Android app and pair with the code from your computer. The proxy must forward both HTTP requests and WebSocket connections. Tunneling and network setup are provided by your chosen service, not built into DevWisp.

[Kotier](https://github.com/wottyup/kotier) is one option for private networking, with Android and Windows clients based on EasyTier. After the access device and development computer join the same virtual network, open `http://<development-computer-virtual-IP>:26546` in a browser or enter it in the Android app, then pair using the DevWisp code. See the Kotier repository for installation and network setup.

For an externally reachable address, use HTTPS and appropriate access controls provided by your network service. If a proxy forwards a custom domain as the HTTP `Host` and Vite reports `Blocked request`, allow that exact hostname when starting DevWisp with `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` (hostname only, without scheme or port). If the proxy rewrites `Host` to an allowed local address, this setting is unnecessary. Do not allow arbitrary hosts.

## Everyday use

1. Start the service on your development computer and pair your browser or Android app.
2. Select an engine and create a chat. Confirm the workspace and, where offered, the model and permission mode.
3. Send a message or attach a supported file. Review any permission, question or plan shown by the engine before responding.
4. Open an existing chat from the sidebar or use multiple windows to follow separate conversations. Review changed files in the workspace browser.
5. Use **Settings** to configure engines, connections, appearance and optional translation. Use **Project addresses** for a shared address table and **Token usage** for reported usage.

For a Codex session shared with the local CLI, wait for the reply to finish and use **Return to machine** before continuing locally. When the local session is idle, use **Take over** to resume it in DevWisp.

## Android

Enter the computer's web address and the service's pairing code in the native app. It uses the computer's engine configurations; for example, DeepSeek API settings are configured on the computer rather than entered again on the phone. The app supports chat, files and engine-specific interactions, but its screens and capabilities are not identical to the browser. See the [Android instructions](android/README.md) for setup, builds, downloads and current limitations.

## Commands and configuration

Run these commands from the workspace root:

| Command | Purpose |
| --- | --- |
| `pnpm --filter devwisp start` | Build the frontend and run the local service for normal use. |
| `pnpm --filter devwisp dev` | Start the development server with frontend hot reload. |
| `pnpm --filter devwisp build` | Build the workbench at `/` and the product site at `/site/` into `devwisp/dist`. |
| `pnpm --filter devwisp site:dev` | Preview the product site on its own, without a running backend or device pairing. |
| `pnpm --filter devwisp site:build` | Build only the product site. Publish the contents of `devwisp/dist/site/` to a static host. |

The launcher normally finds the project's `.venv`. Set `DEVWISP_PYTHON` to an interpreter if needed. `DEVWISP_WORKSPACE` sets the default working directory, `DEVWISP_COMMAND` selects the Codex executable, and `DEVWISP_ANTIGRAVITY_COMMAND` selects the Antigravity CLI. `CODEX_HOME` controls the Codex data location; `DEVWISP_APP_SERVER_HOME` can select a separate Codex app-server runtime location.

For example, from the workspace root on Linux/macOS:

```bash
DEVWISP_WORKSPACE=/path/to/project pnpm --filter devwisp start
```

In PowerShell, set `$env:DEVWISP_WORKSPACE = 'C:\path\to\project'` before the same start command. The setting affects that shell session.

Linux users can adapt the provided [systemd service](deploy/devwisp.service) and [tmux service](deploy/devwisp-tmux.service) to their own user, paths and environment before installing them. Service logs are available with `journalctl -u devwisp.service -f`. A running service must be restarted to load backend changes, and restarting interrupts its managed processes: wait for active work to finish first.

After changing source or merging group work, rebuild the production frontend and ensure the service at your actual URL serves the new output. `pnpm --filter devwisp build` generates the output; `pnpm --filter devwisp start` builds and then starts the service, so stop the existing instance of that service first. Refreshing a page does not build code, and rebuilding the frontend does not restart the backend. Group acceptance and merge status do not confirm deployment; check the serving address and actual page behavior as part of delivery.

## Troubleshooting and limits

- **The phone cannot connect:** confirm the service is running, use the computer's LAN address rather than `127.0.0.1` on the phone, and check the trusted network and firewall port 26546.
- **Pairing is requested again:** a new browser, private window or cleared site data needs a new pairing. Signing out revokes the current device. Trusted-device token digests are stored on the host, normally in `~/.codex/devwisp` on Linux/macOS or `%LOCALAPPDATA%\DevWisp` on Windows; existing Windows installations may retain the legacy directory. `DEVWISP_AUTH_FILE` can override the authorization file.
- **A conversation fails to load after a disconnect:** restore the connection and retry or reopen the conversation. A service restart can interrupt active work; history and process state are separate, and a running shell or reply should not be assumed to survive.
- **A model is missing or a request fails:** check that its engine is installed and authenticated. For DeepSeek, verify the protocol, base URL, model ID and key, then apply the profile. A provider may impose availability or regional restrictions.
- **A service works in a terminal but not under systemd:** check the service environment and proxy settings; shell environment variables are not automatically inherited. Keep certificate verification enabled.
- **An attachment or tool is unavailable:** check the selected engine, model and provider. The web and Android clients and older host services may offer different controls.

## Guides and changes

- [Group mode guide](guides/group-mode.md) and [Chinese guide](guides/group-mode.zh-CN.md): setup, concurrent windows, renaming, review, files and deployment troubleshooting.
- [External Agent chats](src/features/agent-chat/README.md), [integration guide](docs/EXTERNAL_AGENT_INTEGRATION.md) and [protocol specification](docs/外部Agent接入接口规范.md), in Chinese: connections, authorization, tasks and delivery.
- [Workbench guide](docs/WORKBENCH_USER_GUIDE.md), in Chinese: drafts, image annotations, development tools, previews and search.
- [DeepSeek Harness guide](guides/deepseek.md) and [Chinese guide](guides/deepseek.zh-CN.md): providers, agents, permissions and troubleshooting.
- [Antigravity guide](guides/antigravity.md): official CLI setup, quota and preview limitations.
- [Android instructions](android/README.md): connection, native features and builds.
- [Changelog](CHANGELOG.md): version history and user-visible updates.
