# Navigation host API

`ConversationSidebar.navigation` accepts a `NavigationHost` with the current connection, canonical workspace directory, visible threads, a stable `NavigationRegistry`, and an asynchronous `navigate(target, signal)` callback. `connectionId: null` means this host only; never invent a machine ID.

The default host searches the supplied list's titles and descriptions and opens existing app actions. A real file provider and a message-history locator must be supplied by the owning application. The callback must close covering panels, check the current connection and source existence, and validate a file's `cwd`, `revision`, `line` and `column` before opening it. Return `{status:'opened'}` or `{status:'cancelled'|'unsupported'|'stale'|'network-error'|'failed', message}`. Opening a result must not send a chat message or run a command.

Register contributions once per host and dispose them on unmount, connection or credential changes:

```ts
const dispose = registry.registerProvider(workspaceSearchProvider(
  (cwd, query, signal) => devwispClient.searchWorkspace(token, cwd, query, false, signal),
))
// Return dispose from the owning effect.
```

Commands use `registerCommand({id,label,keywords,available,run})`; providers use `registerProvider({id,search})`. Duplicate IDs are rejected. Availability is rechecked before running a command. Search results carry their connection and source versions; cancelled or superseded queries cannot replace current results. Providers must honor `AbortSignal` and report incomplete coverage. Unregistering a contribution does not execute it.

The panel opens with Ctrl+K / Cmd+K or its sidebar button. Up / Down selects, Enter opens, and Escape returns through the selected category and query before closing. IME confirmation never executes a result. The dialog stays in the theme host outside the sidebar's swipe region and gives existing approval dialogs priority.

Pure tests: `node --test src/features/navigation/navigation.test.mjs`. Browser tests: `node src/features/navigation/browser.test.mjs`; set `DEVWISP_PLAYWRIGHT_MODULE` to an existing Playwright module if it is not linked in this workspace. Fixtures are explicitly simulated and must not contact production APIs.

## Message search

The host supplies an actual `machineId` (and optional readable `machineLabel`) in `NavigationContext`. `connectionId` identifies the active connection; the two identities must not be inferred from a thread ID. `cwd` must be the server's canonical project directory. The panel offers current/all projects for messages; all-project search still stays within the authenticated machine and granted projects. Missing machine identity disables the provider rather than substituting localhost.

```ts
const messages = new MessageSearchClient({
  headers: () => existingAuthenticatedHeaders(),
  // Optional endpoint supplied by the existing connection transport.
  endpoint: '/api/v1/navigation/messages',
})
const dispose = registry.registerProvider(messageSearchProvider(messages))
const navigateMessage = messageNavigator(messages, {
  current: () => currentNavigationContext,
  loadAround: (target, signal) => existingBoundedHistoryLoader(target, signal),
  reveal: (target, window, signal) => openSourceAndRevealMessage(target, window, signal),
})
```

Dispatch message targets to `navigateMessage` from the existing navigation callback. Public route mounting, authenticated transport, index writers and the actual history loader/reveal adapter are application responsibilities. Registration alone does not index native histories or connect the main App. Dispose and recreate providers on connection or credential changes; context changes cancel outstanding queries.

`MessageNavigationTarget` carries `connectionId`, `machineId`, `sourceId`, `sourceKind`, `threadId`, nullable `branchId`, `messageId`, nullable `turnId`, content `revision`, `variant`, nullable canonical `cwd`, and `projectScope`. Source kind `archive` means read-only history, never native continuation or restored files. Original and translation hits retain the same source/message identity and content revision.

`loadAround` must perform a source-aware, bounded read by stable message/turn ID. Return `{machineId, sourceId, threadId, branchId, messages:[{id, revision}]}` with at most 100 messages. IDs and revisions must come from authoritative history and match the indexing contract; never copy the target revision onto an unverified message. `reveal` must honor cancellation before applying changes, close covering panels, open the exact source/branch, select the requested original/translation, and scroll to the matching message. It must preserve the previous view on a failed lookup. The module checks scope, exact message revision, and server location before and after history loading; source removal or content changes return `stale`.

The search client sends only query/scope/cursor and receives bounded snippets, coverage, and identities. It never reads history. Pages contain 20 hits; the panel retains at most 200 message results and then asks users to narrow the query. Load-more appends deduplicated hits and rejects concurrent duplicate requests. Cursors belong to one index revision and scope; HTTP 409 keeps the query, disables prior hits, and requires a new search. HTTP 401/403 and transport errors remain visible failures. `unconfigured`, `partial` and `indexing` coverage must not be interpreted as missing history.

Module checks:

```sh
node --test src/features/navigation/navigation.test.mjs src/features/navigation/messageSearch.test.mjs
DEVWISP_TEST_PYTHON=/path/to/existing/venv/bin/python node src/features/navigation/messageSearch.browser.mjs
```

The HTTP browser runner starts its own loopback fixture API and Vite proxy with disposable SQLite storage and dynamically allocated ports. Chromium visits a mapped `.test` hostname over non-secure HTTP, so `isSecureContext` is false. It exercises the actual module router/index with explicitly simulated history, including the bounded history/reveal adapter. It does not exercise the production App, native CLI, Android, or a physical LAN device. `DEVWISP_BROWSER_REPORT_DIR` optionally retains screenshots; otherwise all fixture data, cache, screenshots and processes are cleaned automatically.
