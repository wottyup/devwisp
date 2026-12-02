from __future__ import annotations

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from pydantic import TypeAdapter

from devwisp.project_addresses import AddressBookChange, AddressBookConflict, ProjectAddressBook

adapter = TypeAdapter(AddressBookChange)


class ProjectAddressBookTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "addresses.sqlite3"
        self.connection = sqlite3.connect(self.path, isolation_level=None)
        self.addCleanup(self.connection.close)
        self.book = ProjectAddressBook(self.connection)

    def apply(self, kind, **values):
        return self.book.apply(adapter.validate_python({"type": kind, **values}))

    def cell(self, value, expected="", column="development", row="first"):
        return self.apply("cell.update", rowId=row, columnId=column, value=value, expectedValue=expected)

    def test_cells_and_custom_columns_survive_reopening(self):
        self.apply("row.add", id="first")
        self.cell("Example", column="project")
        self.cell("http://localhost:3000\nhttps://example.org/path?q=测试")
        self.apply("column.add", id="production", name="生产地址")
        saved = self.cell("https://example.com", column="production")
        with sqlite3.connect(self.path, isolation_level=None) as reopened:
            self.assertEqual(ProjectAddressBook(reopened).read(), saved)
        self.assertIsNotNone(saved["updatedAt"])

    def test_lost_acknowledgements_do_not_duplicate_or_reapply_changes(self):
        first = self.apply("row.add", id="first")
        self.assertEqual(self.apply("row.add", id="first"), first)
        saved = self.cell("https://example.org")
        self.assertEqual(self.cell("https://example.org"), saved)
        renamed = self.apply("column.rename", columnId="project", name="项目", expectedName="项目名称")
        self.assertEqual(self.apply("column.rename", columnId="project", name="项目", expectedName="项目名称"), renamed)
        removed = self.apply("row.remove", rowId="first", expectedCells={"development": "https://example.org"})
        self.assertEqual(self.apply("row.remove", rowId="first", expectedCells={}), removed)

    def test_different_cells_merge_and_same_cell_conflicts_without_overwrite(self):
        self.apply("row.add", id="first")
        second = sqlite3.connect(self.path, isolation_level=None)
        self.addCleanup(second.close)
        other = ProjectAddressBook(second)
        self.cell("https://local.example")
        other.apply(adapter.validate_python({"type": "cell.update", "rowId": "first", "columnId": "notes", "value": "由另一台设备编辑", "expectedValue": ""}))
        with self.assertRaises(AddressBookConflict):
            other.apply(adapter.validate_python({"type": "cell.update", "rowId": "first", "columnId": "development", "value": "https://conflicting.example", "expectedValue": ""}))
        self.assertEqual(self.book.read()["rows"][0]["cells"], {"development": "https://local.example", "notes": "由另一台设备编辑"})
        self.cell("https://resolved.example", expected="https://local.example")

    def test_removal_checks_new_remote_data_and_rolls_back_cleanly(self):
        self.apply("row.add", id="first")
        self.cell("https://example.org")
        with self.assertRaises(AddressBookConflict):
            self.apply("row.remove", rowId="first", expectedCells={})
        with self.assertRaises(AddressBookConflict):
            self.apply("column.remove", columnId="development", expectedName="开发地址", expectedValues={})
        self.assertEqual(len(self.book.read()["rows"]), 1)
        result = self.apply("column.remove", columnId="development", expectedName="开发地址", expectedValues={"first": "https://example.org"})
        self.assertEqual(result["rows"][0]["cells"], {})
        self.assertEqual(self.apply("column.remove", columnId="development", expectedName="开发地址", expectedValues={}), result)

    def test_missing_entities_cannot_reappear_from_a_stale_cell_write(self):
        self.apply("row.add", id="first")
        self.apply("row.remove", rowId="first", expectedCells={})
        before = self.book.read()
        with self.assertRaises(AddressBookConflict):
            self.cell("stale value")
        self.assertEqual(self.book.read(), before)

    def test_last_column_is_retained_and_rows_have_no_fixed_count_cap(self):
        self.apply("column.remove", columnId="notes", expectedName="备注", expectedValues={})
        self.apply("column.remove", columnId="development", expectedName="开发地址", expectedValues={})
        before = self.book.read()
        with self.assertRaises(ValueError):
            self.apply("column.remove", columnId="project", expectedName="项目名称", expectedValues={})
        self.assertEqual(self.book.read(), before)
        for index in range(120):
            self.apply("row.add", id=f"row-{index}")
        self.assertEqual(len(self.book.read()["rows"]), 120)


class ProjectAddressApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        from devwisp.app import create_app

        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        with patch.dict(os.environ, {"DEVWISP_AUTH_FILE": str(root / "auth.json"), "DEVWISP_STATE_FILE": str(root / "shared.sqlite3")}):
            self.app = create_app(root)
        self.app.state.auth.accepts = lambda token: token == "test-project-addresses"
        self.addCleanup(self.app.state.shared_state.close)
        self.addAsyncCleanup(self.app.state.claude_code.close)
        self.addAsyncCleanup(self.app.state.deepseek.close)
        self.addAsyncCleanup(self.app.state.antigravity.close)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)
        self.headers = {"Authorization": "Bearer test-project-addresses"}

    async def test_pairing_is_required_for_reads_and_writes(self):
        for method, path, options in [("GET", "", {}), ("POST", "/changes", {"json": {"type": "row.add", "id": "unauthorized"}})]:
            response = await self.client.request(method, "/api/v1/project-addresses" + path, **options)
            self.assertEqual(response.status_code, 401)
        self.assertEqual(self.app.state.project_addresses.read()["rows"], [])

    async def test_actual_routes_persist_changes_validate_inputs_and_report_conflicts(self):
        async def post(change):
            return await self.client.post("/api/v1/project-addresses/changes", headers=self.headers, json=change)
        response = await self.client.get("/api/v1/project-addresses", headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual((await post({"type": "row.add", "id": "first"})).status_code, 200)
        change = {"type": "cell.update", "rowId": "first", "columnId": "development", "value": "https://example.org", "expectedValue": ""}
        saved = await post(change)
        self.assertEqual(saved.status_code, 200)
        self.assertEqual((await post({**change, "value": "different"})).status_code, 409)
        self.assertEqual((await post({"type": "row.add", "id": "../bad"})).status_code, 422)
        self.assertEqual((await post({**change, "value": {"bad": "type"}})).status_code, 422)
        self.assertEqual((await post({"type": "unknown"})).status_code, 422)
        final = await self.client.get("/api/v1/project-addresses", headers=self.headers)
        self.assertEqual(final.json(), saved.json())


if __name__ == "__main__":
    unittest.main()
