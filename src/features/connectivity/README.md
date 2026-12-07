# S4 / H1 — online notification events

Baseline: `ac1d044e067034292ae051f11ac2a2d52d911f92`. Exclusive files: this module,
`src/lib/systemNotifications.ts`, and `tests/features/connectivity/notifications.test.mjs`.
No changes to the shared host, authentication, database, settings, Android entry,
dependency versions, release history or running service.

`NotificationEvent` binds `id`, `dedupeKey`, `occurredAt`, `kind` and `source`.
The connection and thread are required. Optional machine, run, request and turn
IDs stay absent when unknown. Example:

```ts
const receipt = await delivery.notify({
  id: 'request-42-waiting', dedupeKey: 'approval:42',
  kind: 'permission.required', occurredAt: Date.now(),
  title: 'Approval needed',
  source: { connectionId: 'paired-instance-7', threadId: 'thread-2', requestId: '42' },
}, { enabled: preferences.systemNotificationsEnabled })
```

Receipts distinguish `accepted` (only accepted by the platform), `suppressed`,
`failed` and `unknown`. They never claim confirmed OS delivery. Default content
is title only; a prepared summary needs explicit opt-in. Persistent receipts
contain only identity, time and disposition, expire after seven days and keep
at most 512 entries. Storage failure falls back to in-page deduplication.

`notify` uses the supplied Web Lock for cross-tab serialization when available.
The old synchronous `sendSystemNotification` signature remains compatible;
cross-tab serialization is available on the new asynchronous API. Android and
browser permissions, foreground suppression and rejected submissions remain
distinct. Browser permission is requested only through the existing explicit
permission action. No external notifications are sent by this module's tests.

S0 integration points:

- Feed source events from B/D/G, including their actual handled state. Call
  `markHandled(event)` for authoritative handled/withdrawn events to suppress
  retries and close a notification in the current page. This is not a new
  cross-device server database: missing remote handled events stay unknown.
- Supply the authoritative connection identity and validate it before opening
  a deep link. Legacy callers use their real endpoint origin, not a fabricated
  machine ID. Register requests, jobs and reminders without changing their
  success or approval semantics.
- Display `onlineNotificationCapabilities()` instead of assuming offline push,
  Android OS push or webhooks exist. Those channels are explicitly unconfigured.
- Native cross-device notification cancellation/push and H2/H3 are later batches.

Run: `node --test tests/features/connectivity/notifications.test.mjs`.
Suggested classification: Fix / PATCH for existing online notification reliability;
the new event adapter has no additional user task until integrated by S0.
Independently authored; no upstream source or new dependency copied.
