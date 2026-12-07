from __future__ import annotations

import os
import tempfile
import time
import unittest
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from starlette.requests import Request

from devwisp.app import (
    MAX_PDF_BYTES,
    PDF_ATTACHMENT_TTL_SECONDS,
    PdfAttachmentStore,
    QueuedMessageRequest,
    SteerRequest,
    TurnRequest,
    create_app,
)


class PdfAttachmentTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        workspace = root / "project"
        workspace.mkdir()
        image_directory = root / "private-temp"
        image_directory.mkdir()
        self.workspace = workspace
        with (
            patch.dict(os.environ, {"DEVWISP_AUTH_FILE": str(workspace / "auth.json")}),
            patch("devwisp.app.tempfile.mkdtemp", return_value=str(image_directory)),
        ):
            self.app = create_app(workspace)
        self.addCleanup(self.app.state.shared_state.close)
        self.addAsyncCleanup(self.app.state.claude_code.close)
        self.server = self.app.state.codex
        self.server.read_thread = AsyncMock(return_value={"cwd": str(workspace)})
        self.store: PdfAttachmentStore = self.app.state.pdf_attachments

    def endpoint(self, path: str):
        return next(route.endpoint for route in self.app.routes if getattr(route, "path", None) == path)

    def upload_request(self, content: bytes, name: str = "invoice.pdf", media_type: str = "application/pdf") -> Request:
        scope = {
            "type": "http",
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/api/v1/codex/pdf-attachments",
            "raw_path": b"/api/v1/codex/pdf-attachments",
            "query_string": f"name={name}".encode(),
            "root_path": "",
            "headers": [
                (b"content-type", media_type.encode()),
                (b"content-length", str(len(content)).encode()),
            ],
            "client": ("127.0.0.1", 12345),
            "server": ("127.0.0.1", 8000),
        }
        body_sent = False

        async def receive():
            nonlocal body_sent
            if body_sent:
                return {"type": "http.request", "body": b"", "more_body": False}
            body_sent = True
            return {"type": "http.request", "body": content, "more_body": False}

        return Request(scope, receive)

    async def test_upload_stores_unchanged_pdf_outside_the_project_workspace(self) -> None:
        original = b"%PDF-1.7\nDO_NOT_EXTRACT_THIS_TEXT\n%%EOF"
        upload = self.endpoint("/api/v1/codex/pdf-attachments")

        result = await upload(self.upload_request(original, "invoice%203522.pdf"))

        stored = self.store.get(result["attachment_id"])
        self.assertIsNotNone(stored)
        assert stored is not None
        self.assertEqual(stored.name, "invoice 3522.pdf")
        self.assertEqual(stored.path.read_bytes(), original)
        self.assertFalse(stored.path.is_relative_to(self.workspace))
        if os.name != "nt":
            self.assertEqual(stored.path.stat().st_mode & 0o777, 0o600)

    async def test_upload_request_receipt_allows_safe_retry_and_rejects_changed_content(self) -> None:
        request_id = "upload_" + "a" * 32
        original = b"%PDF-1.7\nORIGINAL\n%%EOF"
        upload = self.endpoint("/api/v1/codex/pdf-attachments")
        receipt = self.endpoint("/api/v1/codex/pdf-attachments/receipts/{request_id}")
        initial_receipt = await receipt(request_id)
        self.assertEqual(initial_receipt["state"], "missing")
        self.assertEqual(initial_receipt["server_instance"], self.store.instance_id)
        first = self.upload_request(original)
        first.scope["query_string"] += f"&request_id={request_id}".encode()
        result = await upload(first)
        retry = self.upload_request(original)
        retry.scope["query_string"] += f"&request_id={request_id}".encode()
        self.assertEqual(await upload(retry), result)
        self.assertEqual(result["request_id"], request_id)
        self.assertEqual(len(self.store.attachments), 1)
        self.assertEqual((await receipt(request_id))["attachment_id"], result["attachment_id"])
        self.assertEqual((await receipt(request_id))["server_instance"], initial_receipt["server_instance"])
        self.assertNotEqual(PdfAttachmentStore(self.store.directory).instance_id, initial_receipt["server_instance"])

        changed = self.upload_request(b"%PDF-1.7\nDIFFERENT\n%%EOF")
        changed.scope["query_string"] += f"&request_id={request_id}".encode()
        with self.assertRaises(HTTPException) as conflict:
            await upload(changed)
        self.assertEqual(conflict.exception.status_code, 409)
        self.assertEqual(len(self.store.attachments), 1)

    async def test_upload_receipt_rejects_invalid_identity_and_reports_expiry(self) -> None:
        receipt = self.endpoint("/api/v1/codex/pdf-attachments/receipts/{request_id}")
        with self.assertRaises(HTTPException) as invalid:
            await receipt("../invalid")
        self.assertEqual(invalid.exception.status_code, 422)
        request_id = "upload_" + "b" * 32
        attachment = self.store.save("invoice.pdf", b"%PDF-1.7\nPDF\n%%EOF", request_id)
        attachment.last_accessed_at = time.time() - PDF_ATTACHMENT_TTL_SECONDS - 1
        self.assertEqual((await receipt(request_id))["state"], "expired")
        with self.assertRaises(ValueError):
            self.store.save("invoice.pdf", b"%PDF-1.7\nPDF\n%%EOF", request_id)

    async def test_simultaneous_retries_share_one_saved_original(self) -> None:
        request_id = "upload_" + "c" * 32
        original = b"%PDF-1.7\nSIMULTANEOUS\n%%EOF"
        with ThreadPoolExecutor(max_workers=4) as pool:
            saved = list(pool.map(lambda _: self.store.save("invoice.pdf", original, request_id), range(4)))
        self.assertEqual(len({item.attachment_id for item in saved}), 1)
        self.assertEqual(len(self.store.attachments), 1)

    async def test_original_attachment_preview_is_bound_to_the_saved_private_file(self) -> None:
        attachment = self.store.save("invoice.pdf", b"%PDF-1.7\nORIGINAL\n%%EOF")
        content = self.endpoint("/api/v1/codex/pdf-attachments/{attachment_id}/content")
        response = await content(attachment.attachment_id)
        self.assertEqual(Path(response.path), attachment.path)
        self.assertEqual(response.media_type, "application/pdf")
        self.assertEqual(response.headers["x-content-type-options"], "nosniff")
        with self.assertRaises(HTTPException) as missing:
            await content("missing")
        self.assertEqual(missing.exception.status_code, 404)

    async def test_queue_retains_opaque_browser_attachment_identity(self) -> None:
        local_id = 'a' * 32
        message = QueuedMessageRequest.model_validate({
            "id": "queued-identity-001", "text": "test", "requestText": "test", "createdAt": "2026-12-04T00:00:00Z",
            "images": [{"name": "image.png", "mediaType": "image/png", "data": "AAAA"}],
            "documents": [{"name": "note.txt", "content": "text", "localId": local_id}],
        })
        self.assertEqual(message.model_dump(exclude_none=True)["documents"][0]["localId"], local_id)

    async def test_upload_rejects_non_pdf_and_invalid_pdf_signatures(self) -> None:
        upload = self.endpoint("/api/v1/codex/pdf-attachments")
        with self.assertRaises(HTTPException) as wrong_media:
            await upload(self.upload_request(b"not a pdf", media_type="text/plain"))
        self.assertEqual(wrong_media.exception.status_code, 415)

        with self.assertRaises(HTTPException) as invalid_pdf:
            await upload(self.upload_request(b"not a pdf"))
        self.assertEqual(invalid_pdf.exception.status_code, 422)

    async def test_upload_stores_original_excel_workbook(self) -> None:
        original = b"PK\x03\x04workbook-bytes"
        upload = self.endpoint("/api/v1/codex/pdf-attachments")

        result = await upload(self.upload_request(
            original,
            "mapping.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ))

        stored = self.store.get(result["attachment_id"])
        self.assertIsNotNone(stored)
        assert stored is not None
        self.assertEqual(stored.name, "mapping.xlsx")
        self.assertEqual(stored.path.suffix, ".xlsx")
        self.assertEqual(stored.path.read_bytes(), original)

    async def test_upload_rejects_oversized_pdf_before_reading_the_body(self) -> None:
        upload = self.endpoint("/api/v1/codex/pdf-attachments")
        request = self.upload_request(b"")
        request.scope["headers"] = [
            (b"content-type", b"application/pdf"),
            (b"content-length", str(MAX_PDF_BYTES + 1).encode()),
        ]

        with self.assertRaises(HTTPException) as oversized:
            await upload(request)
        self.assertEqual(oversized.exception.status_code, 413)

    async def test_turn_start_passes_a_local_original_file_reference_not_extracted_content(self) -> None:
        attachment = self.store.save("invoice.pdf", b"%PDF-1.7\nPRIVATE_PDF_TEXT\n%%EOF")
        self.server.start_turn = AsyncMock(return_value={"turn": {"id": "turn-one"}})
        start = self.endpoint("/api/v1/codex/threads/{thread_id}/turns")

        result = await start("thread-one", TurnRequest(
            prompt="请读取这个 PDF",
            pdf_attachments=[attachment.attachment_id],
            request_id="pdf-turn-request-001",
        ))

        prompt = self.server.start_turn.await_args.args[1]
        self.assertEqual(result, {"turn_id": "turn-one"})
        self.assertIn(str(attachment.path), prompt)
        self.assertIn("使用本机可用工具直接读取这个PDF原件", prompt)
        self.assertIn("临时读取副本路径", prompt)
        self.assertIn("不是用户文件的原始目录", prompt)
        self.assertIn(r"D:\111codex", prompt)
        self.assertIn("本会话此前的用户消息", prompt)
        self.assertIn("最近一次明确给出的绝对目录", prompt)
        self.assertIn("本条消息只说‘放回原路径’", prompt)
        self.assertIn("禁止写入上述临时附件目录", prompt)
        self.assertIn("CODEX_REMOTE_FILE_BEGIN", prompt)
        self.assertNotIn("PRIVATE_PDF_TEXT", prompt)

    async def test_immediate_steer_also_passes_the_original_pdf_path(self) -> None:
        attachment = self.store.save("invoice.pdf", b"%PDF-1.7\nPDF_BYTES\n%%EOF")
        self.server.steer_turn = AsyncMock(return_value={"turnId": "turn-one"})
        steer = self.endpoint("/api/v1/codex/threads/{thread_id}/steer")

        result = await steer("thread-one", SteerRequest(
            pdf_attachments=[attachment.attachment_id],
            request_id="pdf-steer-request-001",
        ))

        self.assertEqual(result, {"turn_id": "turn-one"})
        prompt = self.server.steer_turn.await_args.args[1]
        self.assertIn(str(attachment.path), prompt)
        self.assertNotIn("PDF_BYTES", prompt)

    async def test_expired_or_forged_attachment_ids_are_rejected(self) -> None:
        attachment = self.store.save("invoice.pdf", b"%PDF-1.7\nPDF_BYTES\n%%EOF")
        attachment.last_accessed_at = time.time() - PDF_ATTACHMENT_TTL_SECONDS - 1
        self.server.start_turn = AsyncMock(return_value={"turn": {"id": "turn-one"}})
        start = self.endpoint("/api/v1/codex/threads/{thread_id}/turns")

        with self.assertRaises(HTTPException) as expired:
            await start("thread-one", TurnRequest(pdf_attachments=[attachment.attachment_id]))
        self.assertEqual(expired.exception.status_code, 410)
        self.server.start_turn.assert_not_awaited()

        with self.assertRaises(HTTPException) as forged:
            await start("thread-one", TurnRequest(pdf_attachments=["../../etc/passwd" * 2]))
        self.assertEqual(forged.exception.status_code, 410)


if __name__ == "__main__":
    unittest.main()
