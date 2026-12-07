import asyncio
from pathlib import Path
import tempfile
import threading
import unittest

from fastapi import FastAPI, HTTPException
import httpx

from devwisp.features.navigation.history import rendered_messages
from devwisp.features.navigation.index import Access, IndexConflict, Message, MessageIndex, QueryCancelled, QueryTimeout, Source, SourceUnavailable
from devwisp.features.navigation.routes import create_router


class SearchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="s2-message-index-")
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "navigation.sqlite3"
        self.index = MessageIndex(self.path)
        self.source = Source("machine-a", "codex", "same-thread")
        self.access = Access("machine-a")

    def seed(self, source=None, messages=None, cwd="/project", kind="native"):
        source = source or self.source
        messages = messages if messages is not None else [Message("m1", "t1", "assistant", "修复中文搜索 src/a.ts exact phrase", "translated result", 1)]
        version = self.index.declare(source, cwd=cwd, title="Title", kind=kind)
        token = self.index.begin(source, "source-rev-1", expected_version=version, expected_count=len(messages))
        for page in range(max(1, (len(messages) + 127) // 128)):
            self.index.append(token, page, messages[page * 128:(page + 1) * 128])
        version = self.index.finish(token, last_page=max(0, (len(messages) - 1) // 128))
        self.index.set_catalog_complete(source.machine_id, True)
        return version

    def search(self, query, **kwargs):
        return self.index.search(self.access, query, cwd="/project", **kwargs)

    def test_substring_phrase_unicode_and_literal_query(self):
        self.seed(messages=[Message("m", "t", "user", '修复中文搜索 ＡＰＩ.ts exact phrase 100%_ "quote"')])
        for query in ("中文搜", "中", "中文", "api.ts", "exact phrase", "100%_", '"quote"'):
            self.assertEqual(len(self.search(query)["hits"]), 1, query)
        self.assertEqual(self.search("missing")["hits"], [])
        self.assertEqual(self.search("中文")["coverage"]["state"], "complete")

    def test_identities_isolate_machines_sources_branches_and_projects(self):
        self.seed()
        for source, cwd in ((Source("machine-b", "codex", "same-thread"), "/project"), (Source("machine-a", "archive:one", "same-thread"), "/other"), (Source("machine-a", "codex", "same-thread", "branch"), "/project")):
            self.seed(source, cwd=cwd, kind="archive" if "archive" in source.source_id else "native")
        self.assertEqual(len(self.search("中文")["hits"]), 2)
        self.assertEqual(len(self.search("中文", project="all")["hits"]), 3)
        denied = self.index.search(Access("machine-a", ("/other",)), "中文", project="all")
        self.assertEqual(len(denied["hits"]), 1)
        self.assertEqual(denied["hits"][0]["source"]["kind"], "archive")
        self.assertEqual(self.index.search(Access("machine-a", ()), "中文", project="all")["hits"], [])

    def test_atomic_snapshot_replays_and_missing_pages(self):
        self.index.declare(self.source, cwd="/project", title="Title")
        token = self.index.begin(self.source, "revision", expected_version=0, expected_count=2)
        messages = [Message("one", "t", "user", "first needle")]
        self.index.append(token, 0, messages)
        self.index.append(token, 0, messages)
        self.assertEqual(self.search("needle")["hits"], [])
        self.assertEqual(self.search("needle")["coverage"]["state"], "indexing")
        with self.assertRaises(IndexConflict):
            self.index.append(token, 0, [Message("one", "t", "user", "changed")])
        with self.assertRaises(IndexConflict):
            self.index.finish(token, last_page=1)
        self.index.append(token, 1, [Message("two", "t", "assistant", "second needle")])
        self.index.finish(token, last_page=1)
        self.assertEqual(len(self.search("needle")["hits"]), 2)

    def test_updates_deletes_translation_and_refresh_survive_restart(self):
        version = self.seed()
        original = self.search("中文")["hits"][0]
        translated = self.search("translated")["hits"][0]
        self.assertEqual(original["messageId"], translated["messageId"])
        self.assertEqual(original["revision"], translated["revision"])
        self.assertEqual(translated["variant"], "translation")
        version = self.index.delta(self.source, "new-revision", expected_version=version, upserts=[Message("m1", "t1", "assistant", "replacement text")])
        self.assertFalse(self.search("translated")["hits"])
        self.assertFalse(self.search("中文")["hits"])
        self.assertEqual(len(MessageIndex(self.path).search(self.access, "replacement", cwd="/project")["hits"]), 1)
        with self.assertRaises(IndexConflict):
            self.index.locate(self.access, self.source, "m1", original["revision"])
        self.index.delta(self.source, "deleted", expected_version=version, deleted=["m1"])
        with self.assertRaises(SourceUnavailable):
            self.index.locate(self.access, self.source, "m1", original["revision"])

    def test_cursor_is_stable_scoped_authenticated_and_expires_on_changes(self):
        version = self.seed(messages=[Message(f"m{i}", "t", "user", f"needle {i}", ordinal=i) for i in range(31)])
        first = self.search("needle", limit=10)
        second = self.search("needle", limit=10, cursor=first["nextCursor"])
        self.assertFalse({hit["messageId"] for hit in first["hits"]} & {hit["messageId"] for hit in second["hits"]})
        with self.assertRaises(ValueError):
            self.search("needle", cursor=first["nextCursor"][:-1] + "!")
        with self.assertRaises(IndexConflict):
            self.search("different", cursor=first["nextCursor"])
        with self.assertRaises(IndexConflict):
            self.index.search(Access("machine-b"), "needle", cwd="/project", cursor=first["nextCursor"])
        self.index.delta(self.source, "new", expected_version=version, deleted=["m0"])
        with self.assertRaises(IndexConflict):
            self.search("needle", cursor=first["nextCursor"])

    def test_source_deleted_or_invalidated_does_not_revive_from_late_pages(self):
        version = self.seed()
        token = self.index.begin(self.source, "next", expected_version=version)
        self.index.mark_stale(self.source)
        self.assertTrue(self.search("中文")["hits"][0]["stale"])
        with self.assertRaises(IndexConflict):
            self.index.append(token, 0, [Message("late", "t", "user", "late result")])
        self.index.remove(self.source)
        self.assertFalse(self.search("中文")["hits"])
        with self.assertRaises(IndexConflict):
            self.index.finish(token, last_page=0)

    def test_query_cancellation_budget_bounds_and_compact_snippets(self):
        self.seed(messages=[Message("long", "turn", "assistant", "x" * 300_000 + "unique needle" + "y" * 300_000)])
        page = self.search("unique needle")
        self.assertLess(len(str(page)), 2000)
        self.assertIn("unique needle", page["hits"][0]["snippet"])
        cancel = threading.Event(); cancel.set()
        with self.assertRaises(QueryCancelled):
            self.search("needle", cancelled=cancel)
        with self.assertRaises(QueryTimeout):
            self.search("needle", timeout=-1)
        with self.assertRaises(ValueError):
            self.search("needle", limit=51)

    def test_partial_catalog_does_not_claim_missing_history(self):
        page = self.search("unknown")
        self.assertEqual(page["coverage"]["state"], "unconfigured")
        self.index.declare(self.source, cwd="/project", title="Pending")
        self.assertEqual(self.search("unknown")["coverage"]["state"], "partial")
        self.seed()
        self.index.set_catalog_complete("machine-a", False)
        self.assertEqual(self.search("unknown")["coverage"]["state"], "partial")

    def test_history_adapter_preserves_canonical_rendered_text_and_identity(self):
        page = [{"id": "user", "turnId": "real-turn", "role": "user", "text": "question"}, {"id": "a1", "turnId": "real-turn", "role": "assistant", "text": "first\n\nsecond"}]
        result = rendered_messages(page, translations={"a1": "translated"})
        self.assertEqual([message.message_id for message in result], ["user", "a1"])
        self.assertEqual(result[1].original, "first\n\nsecond")
        self.assertEqual(result[1].translation, "translated")
        with self.assertRaises(ValueError):
            rendered_messages([{"role": "assistant", "text": "no stable identity"}])
        with self.assertRaises(ValueError):
            rendered_messages([page[0]] * 129)

    def test_metadata_scope_changes_invalidate_staged_and_active_content(self):
        version = self.seed()
        token = self.index.begin(self.source, "next", expected_version=version)
        version = self.index.declare(self.source, cwd="/moved", title="Moved")
        self.assertFalse(self.index.search(self.access, "中文", project="all")["hits"])
        self.assertEqual(self.index.search(self.access, "中文", project="all")["coverage"]["state"], "partial")
        with self.assertRaises(IndexConflict):
            self.index.append(token, 0, [Message("old", "t", "user", "old result")])
        token = self.index.begin(self.source, "new-project", expected_version=version)
        self.index.append(token, 0, [Message("new", "t", "user", "new text")])
        self.index.finish(token, last_page=0)
        self.index.declare(self.source, cwd="/moved", title="Renamed")
        self.assertEqual(len(self.index.search(self.access, "new text", project="all")["hits"]), 1)


class RouteTests(unittest.IsolatedAsyncioTestCase):
    async def test_existing_authorization_limits_search_and_location(self):
        with tempfile.TemporaryDirectory() as name:
            index = MessageIndex(Path(name) / "index.sqlite3")
            source = Source("actual-machine", "codex", "thread")
            index.declare(source, cwd="/allowed", title="Thread")
            token = index.begin(source, "r", expected_version=0)
            index.append(token, 0, [Message("m", "t", "user", "search needle")]); index.finish(token, last_page=0)
            async def authorize(request):
                if request.headers.get("authorization") != "Bearer fixture":
                    raise HTTPException(401, "Unauthorized")
                return Access("actual-machine", ("/allowed",))
            app = FastAPI(); app.include_router(create_router(index, authorize))
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
                self.assertEqual((await client.get("/api/v1/navigation/messages/search", params={"q": "needle", "cwd": "/allowed"})).status_code, 401)
                response = await client.get("/api/v1/navigation/messages/search", params={"q": "needle", "cwd": "/allowed"}, headers={"authorization": "Bearer fixture"})
                self.assertEqual(response.status_code, 200)
                hit = response.json()["hits"][0]
                self.assertEqual(hit["source"]["machineId"], "actual-machine")
                result = await client.get("/api/v1/navigation/messages/locate", params={"source_id": "codex", "thread_id": "thread", "message_id": "m", "revision": hit["revision"]}, headers={"authorization": "Bearer fixture"})
                self.assertEqual(result.status_code, 200)
                self.assertNotIn("body", result.json())


if __name__ == "__main__":
    unittest.main()
