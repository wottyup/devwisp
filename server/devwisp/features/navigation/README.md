# Message index integration API

`MessageIndex(path)` owns a separate SQLite database. Supply a persistent module-specific path outside the shared application database. SQLite must support FTS5 with the trigram tokenizer (SQLite 3.34+); no package installation or shared schema migration is included. The module does not scan CLI files, load histories, create authentication, or register production routes by itself.

## Existing authorization and read routes

```python
index = MessageIndex(module_data_directory / "navigation.sqlite3")

async def authorize(request):
    # Use the application's existing authentication and canonical permissions.
    identity = await existing_authentication(request)
    return Access(identity.machine_id, tuple(identity.granted_project_paths))

app.include_router(create_router(index, authorize))
```

Only return `Access(machine_id, projects=None)` when existing authorization grants all projects on that machine. An empty tuple grants no projects. The machine is resolved by server authorization, never a query parameter. Canonical project paths and source visibility must come from the authoritative host. This example needs the application's real auth, lifecycle and connection binding; it is not a second login system.

`GET /api/v1/navigation/messages/search?q=中文&project=current&cwd=/project&limit=20` returns:

```json
{
  "hits": [{
    "source": {"machineId":"machine-a","sourceId":"codex","threadId":"thread-a","branchId":null,"kind":"native"},
    "messageId":"message-a","turnId":"turn-a","revision":"<sha256>","sourceRevision":"history-rev-a",
    "variant":"original","role":"assistant","cwd":"/project","title":"Conversation",
    "snippet":"…命中的中文正文…","stale":false
  }],
  "nextCursor":null,"indexRevision":7,
  "coverage":{"machineId":"machine-a","state":"complete","catalogComplete":true,"totalSources":1,"readySources":1}
}
```

Use `project=all` for all authorized projects on this machine. Optional `cursor` is HMAC authenticated and bound to the query, machine, project grant, scope and index revision; persist the module database to retain its signing key. Any visible index change invalidates existing cursors. Page size is 1–50. Queries are literal normalized substrings (NFKC/lowercase), 1–500 characters: three or more characters use FTS trigrams; shorter queries use a time-bounded `instr` scan. Search has a two-second budget and observes disconnect cancellation. Only compact context snippets are returned, never full result bodies.

`GET /api/v1/navigation/messages/locate?source_id=codex&thread_id=thread-a&message_id=message-a&revision=<sha256>&variant=original` returns the same source/message metadata without a snippet or body. Optional `branch_id` selects an exact branch. It validates the current content revision, ready source state, machine and project permission. The application still needs a bounded authoritative history read and exact-message reveal; this route does not download history or perform navigation.

Failures use FastAPI's `{"detail":"..."}` response. Existing auth provides 401/403. Missing or inaccessible sources return 404, e.g. `{"detail":"Message was deleted or is not accessible"}`. Changed content or a stale source returns 409, e.g. `{"detail":"The source changed; refresh before opening this message"}`. A changed cursor returns 409 rather than silently restarting pagination. Invalid input returns 400/422; cancellation is 499 and exhausted search budget is 504. None of these cases asserts that the history never existed.

## Authoritative index writers

`Source(machine_id, source_id, thread_id, branch_id=None)` must use real stable identities. `source_id` namespaces engine histories and individual imported archives so identical thread IDs cannot collide. Declare `kind='archive'` for read-only imports; indexing does not resume an engine or restore files. Delete/update signals for imports use the same writer API.

```python
source = Source(actual_machine, actual_engine_or_archive, stable_thread, stable_branch)
version = index.declare(source, cwd=canonical_project, title=title, kind="native")
token = index.begin(source, authoritative_history_revision,
                    expected_version=version, expected_count=known_message_count)
for page_number, canonical_page in authoritative_bounded_pages():
    messages = rendered_messages(canonical_page, translations=translations_for_page,
                                 ordinal_start=first_message_ordinal)
    index.append(token, page_number, messages)
version = index.finish(token, last_page=last_page_number)
```

`rendered_messages` consumes canonical `{id, turnId?, role, text}` messages after the owning history renderer's assistant merging, question formatting and attachment extraction. It does not duplicate the raw engine parser or invent fallback IDs. The host must verify actual stable IDs before indexing and supply translation text keyed by that same message ID. An authoritative empty history still appends page 0 with an empty list before finishing.

A `Message` contains `(message_id, turn_id, role, original, translation=None, ordinal=0)`. Its `revision()` is SHA-256 over the canonical dataclass values encoded as sorted compact JSON, preserving Unicode. The host history locator must derive this same revision from authoritative content, including translation and ordinal; the source's global history revision is a separate value. Do not mark an incompletely read or unstable page complete.

Snapshots publish atomically: active history remains explicitly stale while replacement pages stage; missing pages/counts cannot finish. Identical page replay is idempotent; changed replay or conflicting repeated message IDs returns `IndexConflict`. Limits are 128 messages per page, one million original+translation characters per message and two million characters per batch. Oversized data is rejected without truncation. Schedule pages outside browser startup and bound writer work; a search panel must not trigger an all-history download.

After a source becomes ready, call `delta(source, new_source_revision, expected_version=version, upserts=[...], deleted=[...])` for append/update/delete, and retain its returned version. Upserts replace both variants so a removed translation cannot remain searchable. A conflicting version or simultaneous snapshot requires refresh rather than blind retry.

Call `mark_stale(source)` immediately on an uncertain source change; this cancels staged pages and disables opening prior hits. Restart a snapshot using the version returned by `declare`. Call `remove(source)` on authoritative deletion/revoked source visibility; late snapshot pages cannot revive it. `declare` updates titles without discarding content; changing the canonical project or source kind cancels staged pages and removes active content until reindexed under the new scope.

Call `set_catalog_complete(machine_id, True)` only after enumerating the full authoritative source catalog, including empty histories, updates, deletions and supported archives. Incomplete discovery must keep it false. Coverage is `unconfigured` before a machine catalog exists; `partial` when discovery or sources are incomplete; `indexing` while pages stage; `complete` only when discovery is complete and all sources in scope are ready. Complete means known catalog coverage, not access to every possible native engine history.

Formal checks: `PYTHONPATH=server /path/to/existing/venv/bin/python -m unittest discover -s server/devwisp/features/navigation/tests -v`. The sibling `browser_app.py` is simulated test infrastructure, requires `S2_FIXTURE_DB`, and must never be mounted in the production application.
