"""Authenticated, position-based reads of persisted group message images."""
import base64
import json
import sqlite3
import unittest
from unittest.mock import patch
from uuid import uuid4

import httpx
import test_workgroups as fixture
from api_fixture import request
from devwisp.features.workgroups.store import GroupStore


PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAXsAAAAASUVORK5CYII="
)


def image(data):
    return {"name": "image.png", "mediaType": "image/png", "data": base64.b64encode(data).decode("ascii")}


class WorkgroupImageTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = fixture.WorkgroupTests.asyncSetUp
    start_turn = fixture.WorkgroupTests.start_turn
    emit = fixture.WorkgroupTests.emit
    interrupt = fixture.WorkgroupTests.interrupt

    async def create_round(self, text, images):
        body = {"id": str(uuid4()), "revision": 1, "mode": "chat", "text": text, "images": images}
        with patch.object(self.service, "schedule"):
            code, result = await request(self.app, "POST", self.base + "/messages", body)
        self.assertEqual(code, 200, result)
        return body["id"]

    def url(self, run_id, index):
        return f"{self.base}/rounds/{run_id}/images/{index}"

    async def test_mixed_and_image_only_same_names_survive_refresh_and_restart(self):
        first, second = image(PNG), image(PNG + b"second")
        mixed = await self.create_round("文字与图片", [first, second])
        only = await self.create_round("", [second])
        for round_id, expected in ((mixed, [first, second]), (only, [second])):
            for index, content in enumerate(expected):
                code, value = await request(self.app, "GET", self.url(round_id, index))
                self.assertEqual((code, value), (200, content))
        _, page = await request(self.app, "GET", self.base)
        self.assertEqual(len(page["rounds"]), 2)
        self.assertNotIn(first["data"], json.dumps(page))
        self.assertEqual([a["name"] for a in page["rounds"][0]["attachments"]], ["image.png", "image.png"])
        await self.service.close()
        database_path = self.service.store.db.execute("PRAGMA database_list").fetchone()[2]
        with sqlite3.connect(database_path) as db:
            db.row_factory = sqlite3.Row
            self.assertEqual(GroupStore(db).image(self.group["id"], mixed, 1), second)
        self.service.store = GroupStore(self.service.store.db)
        await self.service.start()
        code, value = await request(self.app, "GET", self.url(mixed, 1))
        self.assertEqual((code, value), (200, second))

    async def test_queue_edit_replaces_images_at_the_same_index(self):
        old, replacement = image(PNG), image(PNG + b"replacement")
        round_id = await self.create_round("等待", [old])
        edit = {"revision": 1, "requestId": str(uuid4()), "text": "替换", "targetId": None,
                "settings": {}, "images": [replacement], "documents": []}
        with patch.object(self.service, "schedule"):
            code, result = await request(self.app, "PATCH", f"{self.base}/rounds/{round_id}/queued-message", edit)
        self.assertEqual(code, 200, result)
        self.assertEqual((await request(self.app, "GET", self.url(round_id, 0))), (200, replacement))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test") as client:
            response = await client.get(self.url(round_id, 0), headers={"Authorization": "Bearer fixture-token"})
        self.assertEqual(response.headers.get("cache-control"), "no-store")
        self.assertEqual(response.json(), replacement)

    async def test_invalid_index_wrong_group_auth_and_corrupt_data(self):
        round_id = await self.create_round("图片", [image(PNG)])
        for index in (-1, 1, 999):
            code, _ = await request(self.app, "GET", self.url(round_id, index))
            self.assertEqual(code, 404)
        code, _ = await request(self.app, "GET", self.url(round_id, "abc"))
        self.assertEqual(code, 422)
        code, _ = await request(self.app, "GET", self.url(str(uuid4()), 0))
        self.assertEqual(code, 404)
        wrong_group = self.url(round_id, 0).replace(self.group["id"], str(uuid4()))
        code, _ = await request(self.app, "GET", wrong_group)
        self.assertEqual(code, 404)
        code, _ = await request(self.app, "GET", self.url(round_id, 0), authorized=False)
        self.assertEqual(code, 401)
        for corrupt in ({"name": "image.png", "mediaType": "image/png", "data": "!!!="},
                        {"name": "image.png", "mediaType": "text/html", "data": "YQ=="},
                        {"name": "", "mediaType": "image/png", "data": "YQ=="}, None):
            self.service.store.db.execute("UPDATE workgroup_round_attachments SET data=? WHERE round_id=?",
                                          (json.dumps({"images": [corrupt]}), round_id))
            code, _ = await request(self.app, "GET", self.url(round_id, 0))
            self.assertEqual(code, 404)

    async def test_legacy_without_attachment_row(self):
        saved = image(PNG)
        round_id = await self.create_round("旧消息", [saved])
        db = self.service.store.db
        row = json.loads(db.execute("SELECT data FROM workgroup_rounds WHERE id=?", (round_id,)).fetchone()[0])
        row["attachments"] = {"images": [saved], "documents": []}
        db.execute("UPDATE workgroup_rounds SET data=? WHERE id=?", (json.dumps(row), round_id))
        db.execute("DELETE FROM workgroup_round_attachments WHERE round_id=?", (round_id,))
        self.assertEqual(await request(self.app, "GET", self.url(round_id, 0)), (200, saved))
        self.assertEqual(self.service.store.read(self.group["id"], round_id)["attachments"]["images"], [saved])
        row.pop("attachments")
        db.execute("UPDATE workgroup_rounds SET data=? WHERE id=?", (json.dumps(row), round_id))
        code, _ = await request(self.app, "GET", self.url(round_id, 0))
        self.assertEqual(code, 404)

    async def test_overview_returns_all_unfinished_rounds_only_for_its_group(self):
        other_id = str(uuid4())
        other_base = "/api/v1/workgroups/" + other_id
        code, other_group = await request(self.app, "PUT", other_base, {**self.config, "name": "另一个群"})
        self.assertEqual(code, 200, other_group)

        expected = {}
        for state in ("queued", "active", "blocked", "stopping", "complete", "stopped"):
            round_id = await self.create_round(state, [image(PNG)])
            run = self.service.store.read(self.group["id"], round_id)
            run["status"] = state
            self.service.store.save(run)
            expected[state] = round_id

        other_round = str(uuid4())
        with patch.object(self.service, "schedule"):
            code, response = await request(self.app, "POST", other_base + "/messages", {
                "id": other_round, "revision": 1, "mode": "chat", "text": "另一个群的任务", "images": [image(PNG)],
            })
        self.assertEqual(code, 200, response)
        code, view = await request(self.app, "GET", self.base + "/overview")
        self.assertEqual(code, 200, view)
        self.assertEqual({item["id"] for item in view["requirements"]},
                         {expected[state] for state in ("queued", "active", "blocked", "stopping")})
        self.assertTrue(all(item["groupId"] == self.group["id"] for item in view["requirements"]))
        code, view = await request(self.app, "GET", other_base + "/overview")
        self.assertEqual(code, 200, view)
        self.assertEqual([item["id"] for item in view["requirements"]], [other_round])
        self.assertEqual(view["requirements"][0]["groupId"], other_id)
        self.assertEqual((await request(self.app, "GET", f"{other_base}/rounds/{expected['active']}/images/0"))[0], 404)
