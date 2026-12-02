from __future__ import annotations

import hashlib
import base64
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from devwisp.app import (
    WORKSPACE_FILE_PREVIEW_MAX_BYTES,
    WORKSPACE_FILE_PREVIEW_MAX_LINES,
    WORKSPACE_TREE_MAX_ENTRIES,
    WORKSPACE_TREE_MAX_PATH_LENGTH,
    MAX_IMAGE_BYTES,
    WorkspaceFileSaveRequest,
    create_app,
    workspace_base_for_cwd,
    workspace_directory_tree,
    workspace_file_preview,
    workspace_file_save,
    workspace_image_preview,
    workspace_download_path,
    codex_viewed_image_preview,
)


class WorkspaceFilePreviewTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.workspace = Path(self.temporary_directory.name).resolve()

    def tearDown(self) -> None:
        self.temporary_directory.cleanup()

    def test_reads_utf8_text_and_returns_a_workspace_relative_path(self) -> None:
        source = self.workspace / "src" / "main.py"
        source.parent.mkdir()
        original = "\ufeffprint('你好')\n".encode("utf-8")
        source.write_bytes(original)

        result = workspace_file_preview(self.workspace, "src/main.py")

        self.assertEqual(result, {
            "path": "src/main.py",
            "content": "print('你好')\n",
            "size": len(original),
            "revision": hashlib.sha256(original).hexdigest(),
            "hasBom": True,
        })

    def test_saves_text_preserving_utf8_bom_and_crlf_line_endings(self) -> None:
        source = self.workspace / "notes.txt"
        original = b"\xef\xbb\xbffirst\r\nsecond\r\n"
        source.write_bytes(original)
        preview = workspace_file_preview(self.workspace, "notes.txt")

        saved = workspace_file_save(self.workspace, "notes.txt", "first\nupdated\n", str(preview["revision"]))

        expected = b"\xef\xbb\xbffirst\r\nupdated\r\n"
        self.assertEqual(source.read_bytes(), expected)
        self.assertEqual(saved["content"], "first\r\nupdated\r\n")
        self.assertEqual(saved["size"], len(expected))
        self.assertEqual(saved["revision"], hashlib.sha256(expected).hexdigest())

    def test_rejects_stale_revisions_without_overwriting_newer_content(self) -> None:
        source = self.workspace / "notes.txt"
        source.write_text("original", encoding="utf-8")
        revision = workspace_file_preview(self.workspace, "notes.txt")["revision"]
        source.write_text("changed elsewhere", encoding="utf-8")

        with self.assertRaises(HTTPException) as conflict:
            workspace_file_save(self.workspace, "notes.txt", "my edit", str(revision))

        self.assertEqual(conflict.exception.status_code, 409)
        self.assertEqual(source.read_text(encoding="utf-8"), "changed elsewhere")

    def test_rejects_unsafe_or_unsupported_save_targets(self) -> None:
        source = self.workspace / "inside.txt"
        source.write_text("inside", encoding="utf-8")
        revision = workspace_file_preview(self.workspace, "inside.txt")["revision"]

        with self.assertRaises(HTTPException) as traversal:
            workspace_file_save(self.workspace, "../outside.txt", "changed", str(revision))
        self.assertEqual(traversal.exception.status_code, 400)

        with self.assertRaises(HTTPException) as nul:
            workspace_file_save(self.workspace, "inside.txt", "bad\x00text", str(revision))
        self.assertEqual(nul.exception.status_code, 415)

        with self.assertRaises(HTTPException) as too_large:
            workspace_file_save(self.workspace, "inside.txt", "x" * (WORKSPACE_FILE_PREVIEW_MAX_BYTES + 1), str(revision))
        self.assertEqual(too_large.exception.status_code, 413)

        with self.assertRaises(HTTPException) as too_many_lines:
            workspace_file_save(self.workspace, "inside.txt", "\n" * (WORKSPACE_FILE_PREVIEW_MAX_LINES + 1), str(revision))
        self.assertEqual(too_many_lines.exception.status_code, 413)

    def test_rejects_symlinks_that_resolve_outside_the_workspace_for_saving(self) -> None:
        with tempfile.TemporaryDirectory() as outside_directory:
            outside = Path(outside_directory) / "outside.txt"
            outside.write_text("outside", encoding="utf-8")
            link = self.workspace / "linked.txt"
            try:
                link.symlink_to(outside)
            except (OSError, NotImplementedError):
                self.skipTest("symbolic links are unavailable")

            with self.assertRaises(HTTPException) as rejected:
                workspace_file_save(self.workspace, "linked.txt", "changed", "0" * 64)

            self.assertEqual(rejected.exception.status_code, 403)
            self.assertEqual(outside.read_text(encoding="utf-8"), "outside")

    def test_previews_external_absolute_and_parent_paths_as_read_only(self) -> None:
        base = self.workspace / "project"
        base.mkdir()
        outside = self.workspace / "AGENTS.md"
        outside.write_text("Temporary preview fixture.\n", encoding="utf-8")
        for path in (str(outside), "../AGENTS.md"):
            with self.subTest(path=path):
                preview = workspace_file_preview(base, path)
                self.assertEqual(preview["path"], str(outside.resolve()))
                self.assertEqual(preview["content"], "Temporary preview fixture.\n")
                self.assertIs(preview["readOnly"], True)
                with self.assertRaises(HTTPException) as rejected:
                    workspace_file_save(base, path, "must not overwrite", str(preview["revision"]))
                self.assertEqual(rejected.exception.status_code, 400)
                with self.assertRaises(HTTPException):
                    workspace_download_path(base, path)
        self.assertEqual(outside.read_text(encoding="utf-8"), "Temporary preview fixture.\n")

    def test_absolute_internal_preview_keeps_the_existing_editable_relative_path(self) -> None:
        source = self.workspace / "inside.txt"
        source.write_text("before", encoding="utf-8")
        preview = workspace_file_preview(self.workspace, str(source))
        self.assertEqual(preview["path"], "inside.txt")
        self.assertNotIn("readOnly", preview)
        workspace_file_save(self.workspace, str(preview["path"]), "after", str(preview["revision"]))
        self.assertEqual(source.read_text(encoding="utf-8"), "after")

    def test_external_save_is_rejected_before_any_preview_read(self) -> None:
        for path in (str(self.workspace / "outside.txt"), "../outside.txt"):
            with self.subTest(path=path), patch("devwisp.app.workspace_file_preview") as preview:
                with self.assertRaises(HTTPException):
                    workspace_file_save(self.workspace, path, "bad write", "0" * 64)
                preview.assert_not_called()

    def test_reads_hidden_and_previously_ignored_paths(self) -> None:
        (self.workspace / ".env").write_text("secret", encoding="utf-8")
        ignored = self.workspace / "node_modules" / "package.json"
        ignored.parent.mkdir()
        ignored.write_text("{}", encoding="utf-8")

        self.assertEqual(workspace_file_preview(self.workspace, ".env")["content"], "secret")
        self.assertEqual(workspace_file_preview(self.workspace, "node_modules/package.json")["content"], "{}")

    def test_accepts_a_directory_outside_the_configured_project_parent(self) -> None:
        configured_workspace = self.workspace / "projects" / "current"
        configured_workspace.mkdir(parents=True)
        external_directory = self.workspace / "private" / "notes"
        external_directory.mkdir(parents=True)

        self.assertEqual(workspace_base_for_cwd(configured_workspace, str(external_directory)), external_directory.resolve())

    def test_directory_tree_includes_hidden_and_previously_ignored_entries(self) -> None:
        (self.workspace / ".env").write_text("secret", encoding="utf-8")
        (self.workspace / ".git").mkdir()
        (self.workspace / "node_modules").mkdir()
        (self.workspace / "dist").mkdir()

        tree = workspace_directory_tree(self.workspace)

        self.assertEqual({entry["name"] for entry in tree["entries"]}, {".env", ".git", "dist", "node_modules"})

    def test_directory_tree_paginates_without_losing_entries(self) -> None:
        for index in range(WORKSPACE_TREE_MAX_ENTRIES + 2):
            (self.workspace / f"file-{index:04}.txt").touch()

        first_page = workspace_directory_tree(self.workspace)
        second_page = workspace_directory_tree(self.workspace, offset=first_page["nextOffset"] or 0)

        self.assertEqual(len(first_page["entries"]), WORKSPACE_TREE_MAX_ENTRIES)
        self.assertTrue(first_page["truncated"])
        self.assertEqual(len(second_page["entries"]), 2)
        self.assertIsNone(second_page["nextOffset"])
        self.assertEqual(len(first_page["entries"]) + len(second_page["entries"]), WORKSPACE_TREE_MAX_ENTRIES + 2)

    def test_rejects_a_nonexistent_browser_directory(self) -> None:
        with self.assertRaises(HTTPException) as error:
            workspace_base_for_cwd(self.workspace, str(self.workspace / "missing"))

        self.assertEqual(error.exception.status_code, 404)

    def test_previews_external_symlink_targets_with_the_resolved_path(self) -> None:
        with tempfile.TemporaryDirectory() as outside_directory:
            outside = Path(outside_directory) / "outside.txt"
            outside.write_text("outside", encoding="utf-8")
            link = self.workspace / "linked.txt"
            try:
                link.symlink_to(outside)
            except (OSError, NotImplementedError):
                self.skipTest("symbolic links are unavailable")

            preview = workspace_file_preview(self.workspace, "linked.txt")
            self.assertEqual(preview["path"], str(outside.resolve()))
            self.assertIs(preview["readOnly"], True)

    def test_external_images_preview_without_loosening_codex_view_provenance(self) -> None:
        base = self.workspace / "project"
        base.mkdir()
        image = self.workspace / "outside.png"
        content = b"\x89PNG\r\n\x1a\nfixture-image"
        image.write_bytes(content)
        for path in (str(image), "../outside.png"):
            with self.subTest(path=path):
                preview = workspace_image_preview(base, path)
                self.assertEqual(preview["path"], str(image.resolve()))
                self.assertEqual(preview["data"], base64.b64encode(content).decode("ascii"))
                self.assertIs(preview["readOnly"], True)
                with self.assertRaises(HTTPException) as rejected:
                    codex_viewed_image_preview(base, path, {"turns": []})
                self.assertEqual(rejected.exception.status_code, 404)
        internal = base / "inside.png"
        internal.write_bytes(content)
        preview = workspace_image_preview(base, internal.name)
        self.assertEqual(preview["path"], internal.name)
        self.assertNotIn("readOnly", preview)

    def test_external_previews_keep_format_size_and_permission_checks(self) -> None:
        base = self.workspace / "project"
        base.mkdir()
        cases = [("binary.bin", b"bad\x00text", workspace_file_preview, 415),
                 ("non-utf8.txt", b"\xff\xfe", workspace_file_preview, 415),
                 ("huge.txt", b"x" * (WORKSPACE_FILE_PREVIEW_MAX_BYTES + 1), workspace_file_preview, 413),
                 ("lines.txt", b"\n" * (WORKSPACE_FILE_PREVIEW_MAX_LINES + 1), workspace_file_preview, 413),
                 ("bad.png", b"plain text", workspace_image_preview, 415),
                 ("huge.png", b"\x89PNG\r\n\x1a\n" + b"x" * MAX_IMAGE_BYTES, workspace_image_preview, 413)]
        for name, content, preview, status in cases:
            target = self.workspace / name
            target.write_bytes(content)
            with self.subTest(path=name), self.assertRaises(HTTPException) as rejected:
                preview(base, str(target))
            self.assertEqual(rejected.exception.status_code, status)
        for preview in (workspace_file_preview, workspace_image_preview):
            with self.subTest(preview=preview.__name__), self.assertRaises(HTTPException) as missing:
                preview(base, "../missing.txt")
            self.assertEqual(missing.exception.status_code, 404)
            with patch.object(Path, "open", side_effect=PermissionError), self.assertRaises(HTTPException) as denied:
                preview(base, str(self.workspace / "bad.png"))
            self.assertEqual(denied.exception.status_code, 403)
            for path in ("", "bad\x00path", "x" * (WORKSPACE_TREE_MAX_PATH_LENGTH + 1)):
                with self.subTest(path=path[:20]), self.assertRaises(HTTPException) as invalid:
                    preview(base, path)
                self.assertEqual(invalid.exception.status_code, 400)

    def test_rejects_binary_and_non_utf8_files(self) -> None:
        (self.workspace / "binary.dat").write_bytes(b"hello\x00world")
        (self.workspace / "encoded.txt").write_bytes(b"\xff\xfe")

        for path in ("binary.dat", "encoded.txt"):
            with self.subTest(path=path), self.assertRaises(HTTPException) as error:
                workspace_file_preview(self.workspace, path)
            self.assertEqual(error.exception.status_code, 415)

    def test_rejects_files_over_byte_or_line_limits(self) -> None:
        (self.workspace / "large.txt").write_bytes(b"x" * (WORKSPACE_FILE_PREVIEW_MAX_BYTES + 1))
        (self.workspace / "many-lines.txt").write_bytes(b"x\n" * (WORKSPACE_FILE_PREVIEW_MAX_LINES + 1))

        for path in ("large.txt", "many-lines.txt"):
            with self.subTest(path=path), self.assertRaises(HTTPException) as error:
                workspace_file_preview(self.workspace, path)
            self.assertEqual(error.exception.status_code, 413)


class WorkspaceFileSaveApiTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        root = Path(self.temporary_directory.name).resolve()
        image_directory = root / "temporary-images"
        image_directory.mkdir()
        with (
            patch.dict(os.environ, {"DEVWISP_AUTH_FILE": str(root / "auth.json")}),
            patch("devwisp.app.tempfile.mkdtemp", return_value=str(image_directory)),
        ):
            self.app = create_app(root)
        self.addCleanup(self.app.state.shared_state.close)
        self.addAsyncCleanup(self.app.state.claude_code.close)
        self.save_endpoint = next(
            route.endpoint
            for route in self.app.routes
            if getattr(route, "path", None) == "/api/v1/codex/workspace/file"
            and "POST" in getattr(route, "methods", set())
        )
        self.file_endpoint = next(route.endpoint for route in self.app.routes
                                  if getattr(route, "path", None) == "/api/v1/codex/workspace/file" and "GET" in getattr(route, "methods", set()))
        self.image_endpoint = next(route.endpoint for route in self.app.routes
                                   if getattr(route, "path", None) == "/api/v1/codex/workspace/image")

    async def test_preview_routes_keep_cwd_and_mark_external_files_read_only(self) -> None:
        root = Path(self.temporary_directory.name).resolve()
        base = root / "project"
        base.mkdir()
        outside = root / "AGENTS.md"
        outside.write_text("Temporary API fixture.", encoding="utf-8")
        image = root / "outside.png"
        image.write_bytes(b"\x89PNG\r\n\x1a\nfixture")
        for path in (str(outside), "../AGENTS.md"):
            preview = await self.file_endpoint(cwd=str(base), path=path)
            self.assertEqual(preview["path"], str(outside))
            self.assertIs(preview["readOnly"], True)
            with self.assertRaises(HTTPException) as rejected:
                await self.save_endpoint(WorkspaceFileSaveRequest(cwd=str(base), path=path,
                                                                content="must not write", revision=str(preview["revision"])))
            self.assertEqual(rejected.exception.status_code, 400)
        for path in (str(image), "../outside.png"):
            preview = await self.image_endpoint(cwd=str(base), path=path)
            self.assertEqual(preview["path"], str(image))
            self.assertIs(preview["readOnly"], True)
        self.assertEqual(outside.read_text(encoding="utf-8"), "Temporary API fixture.")

    async def test_workspace_save_route_writes_to_the_selected_workspace(self) -> None:
        source = Path(self.temporary_directory.name) / "project.txt"
        source.write_text("before", encoding="utf-8")
        revision = workspace_file_preview(Path(self.temporary_directory.name), "project.txt")["revision"]

        result = await self.save_endpoint(WorkspaceFileSaveRequest(
            path="project.txt",
            content="after",
            revision=str(revision),
        ))

        self.assertEqual(source.read_text(encoding="utf-8"), "after")
        self.assertEqual(result["content"], "after")


if __name__ == "__main__":
    unittest.main()
