from __future__ import annotations

import errno
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException, Request
from starlette.requests import ClientDisconnect

from devwisp.app import workspace_upload_file


def upload_request(chunks: list[bytes], length: str | None = None, *, disconnect: bool = False) -> Request:
    messages = iter([{"type": "http.request", "body": chunk, "more_body": True} for chunk in chunks])

    async def receive():
        return next(messages, {"type": "http.disconnect"} if disconnect else {"type": "http.request", "body": b"", "more_body": False})

    headers = [] if length is None else [(b"content-length", length.encode())]
    return Request({"type": "http", "method": "POST", "headers": headers}, receive)


class WorkspaceUploadTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.base = Path(self.temporary.name)

    def tearDown(self):
        self.temporary.cleanup()

    async def test_streams_chunks_without_requiring_a_content_length(self):
        (self.base / "nested").mkdir()
        result = await workspace_upload_file(self.base, "nested", "数据.zip", upload_request([b"first", b"second"]))
        self.assertEqual((self.base / "nested/数据.zip").read_bytes(), b"firstsecond")
        self.assertEqual(result["path"], "nested/数据.zip")
        self.assertEqual(result["size"], 11)

    async def test_accepts_a_declared_length_above_the_former_limit(self):
        # The browser integration test sends the full >512 MiB body. This
        # checks that the length header itself no longer causes rejection.
        await workspace_upload_file(self.base, "", "large.zip", upload_request([b"data"], str(513 * 1024 * 1024)))
        self.assertEqual((self.base / "large.zip").read_bytes(), b"data")

    async def test_still_supports_empty_files(self):
        result = await workspace_upload_file(self.base, "", "empty.txt", upload_request([], "0"))
        self.assertEqual(result["size"], 0)

    async def test_rejects_invalid_lengths_without_creating_files(self):
        for length in ["-1", "invalid"]:
            with self.subTest(length=length), self.assertRaises(HTTPException) as failure:
                await workspace_upload_file(self.base, "", "invalid.zip", upload_request([], length))
            self.assertEqual(failure.exception.status_code, 400)
            self.assertFalse((self.base / "invalid.zip").exists())

    async def test_does_not_overwrite_an_existing_file(self):
        target = self.base / "existing.zip"
        target.write_bytes(b"original")
        with self.assertRaises(HTTPException) as failure:
            await workspace_upload_file(self.base, "", target.name, upload_request([b"replacement"]))
        self.assertEqual(failure.exception.status_code, 409)
        self.assertEqual(target.read_bytes(), b"original")

    async def test_removes_incomplete_file_after_disconnect(self):
        with self.assertRaises(ClientDisconnect):
            await workspace_upload_file(self.base, "", "incomplete.zip", upload_request([b"partial"], disconnect=True))
        self.assertFalse((self.base / "incomplete.zip").exists())

    async def test_disk_full_and_quota_errors_are_explicit_and_remove_partial_files(self):
        original_open = Path.open
        for error_number in [errno.ENOSPC, errno.EDQUOT]:
            class FullDisk:
                def __init__(self, path, *args, **kwargs):
                    self.file = original_open(path, *args, **kwargs)
                def __enter__(self):
                    return self
                def __exit__(self, *_):
                    self.file.close()
                def write(self, _):
                    raise OSError(error_number, "Insufficient storage")

            with self.subTest(error_number=error_number), patch.object(Path, "open", lambda path, *args, **kwargs: FullDisk(path, *args, **kwargs)), self.assertRaises(HTTPException) as failure:
                await workspace_upload_file(self.base, "", "full.zip", upload_request([b"payload"]))
            self.assertEqual(failure.exception.status_code, 507)
            self.assertIn("磁盘空间不足", failure.exception.detail)
            self.assertFalse((self.base / "full.zip").exists())

    async def test_rejects_paths_outside_the_selected_workspace(self):
        with self.assertRaises(HTTPException):
            await workspace_upload_file(self.base, "..", "outside.zip", upload_request([b"payload"]))
        self.assertEqual(list(self.base.iterdir()), [])
