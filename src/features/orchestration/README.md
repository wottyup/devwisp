# Capability and request-state API

`engineCapability(engine, operation)` describes source-level adapter support. `basis:'source'` and `version:null` do not prove that a connected CLI or provider supports an operation. `runtimeCapability(engine, operation, probe)` requires matching engine, operation and runtime evidence; absent evidence is unknown. Provider token accounting does not establish plan quota. Unsupported fork / rollback describes the current DevWisp adapter, not the upstream CLI.

`RequestAttempt` is scoped to one live request. Its phases are `pending`, `submitting`, `unknown` and `failed`; it is not a task execution result or a durable approval history. It prevents concurrent submissions and rejects outcomes from superseded attempts. Only the authoritative request list removes a resolved card.

`GlobalRequests` reuses native forms, IDs and response functions. Filtering hides forms without unmounting them. A WebSocket write that lacks a resolution after eight seconds becomes unknown; HTTP transport failure may also leave an unknown result. The original answer remains available. Users must check the source and explicitly unlock a retry; no automatic replay occurs. Numeric and string IDs remain distinct. Displayed time is first observed locally, not the server creation time.

Tests: `node --test src/features/orchestration/orchestration.test.mjs`; the navigation browser fixture also exercises request-state and retained-answer behavior.
