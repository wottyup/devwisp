# Antigravity account quota in settings

## Requirement and classification

Expose the official account quota in Antigravity settings, so users can see
remaining allowance and reset times without entering terminal commands. This is
a New Feature / MINOR change: account quota was previously unavailable in the
web UI. Target release: `0.159.0-dev.1`.

## Implementation sequence

1. Verify the official CLI and its account quota endpoint. Read the local
   access token only on the server, query the same official account/quota
   endpoints, and let the native CLI manage login and token renewal. Use
   structured `/usage` as a fallback for native keyring-only credentials.
   Keep account quota separate from per-chat Token accounting.
2. Add a bounded, authenticated backend endpoint. Use closed stdin and isolated
   processes, verify a supported CLI and sign-in before querying, sanitize all
   output, stop timed-out children, coalesce concurrent refreshes and retain
   timestamped last-success data if refresh fails. Unknown values stay unknown.
3. Add a responsive quota section to existing Antigravity settings, following
   current typography and themes. Show model groups, remaining/used percentage,
   window and reset time, refresh/loading/error states, and data freshness.
4. Test parsing and subprocess failures, timeouts, cache/coalescing and API
   authentication. Verify desktop/mobile UI, then typecheck and build to a
   staging directory without replacing unrelated in-progress changes.
5. Record live-query evidence and limitations, update release records, commit
   only this feature, and integrate without overwriting other working changes.

## Research

- Official command: `agy --print /usage --output-format json`.
- Official reference: https://antigravity.google/docs/cli/commands/usage/
- Read CC Switch and Runner integrations as protocol references; use an
  independent implementation. Local CLI 1.5.16 rejects `/usage` at eligibility
  initialization even though ACP chat works. Its auth-only CDE check also
  returns signed-out for this valid Linux consumer login; do not use that gate.
- Live official `loadCodeAssist` returns an allowed/current standard tier, a
  paid Google AI Pro tier and a location-ineligible tier together. Do not treat
  the presence of any ineligible tier as a rejection of all account access.
  The subsequent official `retrieveUserQuotaSummary` returns HTTP 200 with
  real Gemini and Claude/GPT 5-hour/weekly buckets. The API result is authoritative.
- Use the CLI's installed version in an honest Dev Wisp/Antigravity client
  User-Agent, its consumer or GCP endpoint, and its resolved project. Never
  forward credentials across redirects or return/log raw provider output.
  If an access token expires, request a native connection refresh and retry
  once only after the saved token changes; do not implement custom OAuth flows.

## Validation

- Backend: 27 Antigravity/quota tests passed, covering percentage and reset-time
  parsing, authenticated API access, official-service errors, token-refresh
  retry, cached/stale results, account changes, concurrent refreshes, bounded
  subprocess output and timeout/cancellation cleanup.
- Frontend: TypeScript project checking and the production Vite build passed.
  Assets were written to a recovery staging directory, leaving live assets
  unchanged. The build retains the existing large-chunk warning.
- Browser: the Antigravity regression passed at 1280px and 390px, including
  login-terminal reuse, native models, startup errors and the quota panel.
  Verified known/zero/unknown allowance, reset-time absence, manual POST
  refresh, stale-data preservation, hiding the panel and no horizontal overflow
  or browser runtime errors. Screenshots were visually inspected.
- Live account: the new server module queried the installed CLI 1.5.16 login
  and received an official API success with the Google AI Pro plan, Gemini
  weekly/five-hour allowance and Claude/GPT weekly/five-hour allowance. No
  credentials or account email were included in the returned payload. Temporary
  journals, workspaces and subprocesses were cleaned after validation.
- Scope: account quota only; exact per-request token metering and multiple
  account management are not added. Activation requires loading the updated
  backend and frontend. No service restart or remote push is part of this
  validation.

## Quota bar color refinement

- Use a green fill for account quota bars across themes, keeping their neutral
  track and existing percentages. This is a minor visual Fix / PATCH adjustment;
  it does not require a separate release entry.
- Verify native progress rendering and build the updated stylesheet before
  publishing the scoped style change to the existing web assets.
- Validation: production build passed. A browser rendering check confirmed
  the green accent in all seven themes; the rendered native bar was visually
  inspected. Delivery updates only the three compiled progress-fill rules in
  the current stylesheet, preserving the active application's JavaScript.
