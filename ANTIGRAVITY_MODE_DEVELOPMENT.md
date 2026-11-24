# Antigravity mode

## Requirement and classification

Install the official Antigravity CLI on the local Linux host and add it as a
fourth Dev Wisp chat engine. This is a New Feature / MINOR release: users gain
access to a new native agent. Existing engine behavior and stored sessions must
remain compatible.

## Implementation sequence

1. Inspect the official installer and CLI documentation. Install the verified
   Linux binary, then check its version, supported protocols and login status.
2. Use the official ACP JSON-RPC interface where supported. Map native streaming,
   tool activity, permission requests, session persistence and cancellation to
   Dev Wisp's existing thread/event API. Report unavailable capabilities clearly.
3. Add engine selection, status, model discovery and setup guidance using the
   existing UI patterns. Do not invent models or silently substitute another CLI.
4. Test protocol framing, error handling, permissions, streaming and session
   recovery. Run frontend type checks and a production build in a staging path.
5. Record actual installation/authentication results and known limitations here.
   Commit only this feature locally, preserving existing unrelated work.

## Official references

- https://antigravity.google/download
- https://antigravity.google/cli/install.sh
- https://antigravity.google/docs/cli/acp/
- https://antigravity.google/docs/cli/headless/
- https://antigravity.google/docs/cli/reference/

## Validation and installation results

- Installed the official Linux x86_64 CLI 1.5.16 at `/usr/local/bin/agy`.
  The installer verified the downloaded archive's SHA-512 checksum. The
  executable initially could not start because the QEMU virtual CPU did not
  expose `pclmul`; the official musl build had the same requirement. After the
  user enabled PVE host CPU passthrough and fully restarted the VM, the guest
  exposed `pclmulqdq` and `agy --version` returned `1.5.16`.
- Added **Settings → Antigravity → Open login terminal**. The embedded terminal
  runs the documented `agy acp --login` once, accepts the code returned after
  browser authorization, and remains usable when hidden and shown again.
  **Check connection** refreshes authentication and account-provided models.
  Credentials remain in the official CLI's local store.
- TypeScript project checking and a staged Vite production build passed.
  The build reports the existing large-chunk advisory. The live frontend and
  running service have not been replaced or restarted by this change.
- Backend regression: 168 tests passed across ACP integration, shared queues,
  Claude startup, local usage and collaboration API behavior. The ACP tests
  use a deterministic subprocess peer, not a live model or Google account.
  Frontend unit regression: 22 tests passed. Browser checks passed at 1280px
  and 390px for mode selection, login terminal input, hiding/reopening without
  duplicate commands, login refresh, native model menus and CPU failure state.
- Post-restart live validation passed: the actual CLI completed ACP
  initialization, reported an authenticated session and exposed four model
  choices. A temporary-workspace turn requesting `OK` completed with exactly
  `OK`. Its temporary database/workspace and test processes were cleaned up.
  This validates basic model replies; native file edits, permission prompts
  and resume still have protocol-peer coverage rather than live coverage.
- Account quota is now available in **Settings → Antigravity → View quota**;
  see [Antigravity quota development](ANTIGRAVITY_QUOTA_DEVELOPMENT.md) for the
  official-service integration and live validation. The official CLI also
  documents `/usage` (alias `/quota`), but local CLI 1.5.16 rejects that path
  while its official quota API and ACP chat succeed. Account allowance does
  not provide exact Antigravity request-token usage. Reference:
  https://antigravity.google/docs/cli/commands/usage/
- Preview scope: individual and concurrent chats; native tool activity,
  one-operation web permissions, file changes, attachments, resume and stop.
  Existing native sessions retain their original working directory, as ACP
  requires; users can create a new chat to work in another directory. Groups,
  in-turn steering, Dev Wisp SSH/terminal MCP and plugin management are not
  integrated. Context-window usage is not recorded as exact billed tokens.
- Release classification: **New Feature / MINOR — 0.156.0-dev.1**, because a
  fourth native chat engine and its login workflow become available.
