from __future__ import annotations

import asyncio
import base64
import binascii
import errno
import hashlib
import hmac
import json
import logging
import math
import os
import re
import secrets
import shutil
import stat
import tempfile
import threading
import time
import unicodedata
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect, status
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, Field, SecretStr, ValidationError, field_validator, model_validator
from watchfiles import awatch

from .browser_history_sync import BrowserHistorySync
from .history_download import HistoryDownloads
from .pairing_links import install_pairing_links
from .browser_payload import browser_event, browser_thread, browser_thread_summary
from .thread_activity import thread_activity
from .deepseek_harness import DeepSeekHarnessServer, HarnessWebToolsUnsupported, is_deepseek_thread_id
from .antigravity import AntigravityServer, is_antigravity_thread_id
from .claude_code import (
    ClaudeCodeError,
    ClaudeCodeServer,
    ClaudeThreadBusyError,
    ClaudeThreadNotFoundError,
    is_claude_thread_id,
)
from .permission_prompt import PermissionPromptBroker, PermissionPromptError, remove_legacy_permission_hook
from .state_migration import migrate_legacy_state_directory
from .codex_app_server import (
    ApprovalPolicy,
    CodexAppServer,
    CodexHandoffBusyError,
    CodexExternalTurnError,
    CodexNoActiveTurnError,
    CodexRuntimeError,
    CodexThreadBusyError,
    CodexThreadNotFoundError,
)
from .shared_state import QueueConflictError, SharedQueueService, SharedStateStore
from .features.workgroups.routes import router as workgroup_router
from .features.workgroups.service import Workgroups
from .features.agent_providers.service import AgentError, AgentProviders
from .features.agent_providers.routes import router as agent_provider_router
from .project_addresses import install_project_addresses
from .mcp_approvals import MCPApprovalError, MCPApprovalNotFoundError, MCPApprovalStore
from .ssh_mcp_settings import SshMcpSettingsError, SshMcpSettingsStore
from .native_engine_config import NativeEngineConfigError, NativeEngineConfigStore
from .native_engine_profiles import NativeEngineProfiles
from .native_engine_gateway import NativeEngineGateway
from .native_engine_connection import check_connection as check_native_connection
from .retired_features import remove_retired_ssh_state
from .workspace_search import search_workspace, replace_workspace, replace_workspace_all
from .workspace_search_stream import workspace_operation_stream
from .terminal import TMUX_CLEANUP_INTERVAL_SECONDS, TerminalSession, cleanup_tmux_sessions
from .terminal_handoff import TerminalHandoffBroker, TerminalHandoffError
from .translation import TranslationError, TranslationService
from .codex_proxy_usage import CodexProxyUsageError, fetch_usage as fetch_codex_proxy_usage
from .new_api_usage import NewAPIUsageError, fetch_usage as fetch_new_api_usage
from .local_usage import LocalUsageStore
from .codex_web_tools import CodexWebTools
from .web_tools import WebToolsService
from .web_tools_api import install_web_tools
from .web_tools_mcp import WebToolsBroker
from .web_tools_policy import WebToolsPolicy, enabled
from .web_tools_settings import WebToolsSettingsStore

logger = logging.getLogger(__name__)

PAIRING_MAX_FAILED_ATTEMPTS = 3
PAIRING_LOCKOUT_SECONDS = 60


def resolve_default_workspace(
    project_root: Path,
    *,
    configured: Path | None = None,
) -> Path:
    """Use the app repository's parent so sibling repositories are accessible."""
    if configured is not None:
        return configured.expanduser().resolve()
    root = project_root.expanduser().resolve()
    return root.parent


async def watch_codex_history(app_server: CodexAppServer) -> None:
    codex_home = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex")).expanduser().resolve()
    sessions = codex_home / "sessions"
    watch_root = codex_home if codex_home.is_dir() else sessions
    if not watch_root.is_dir():
        return

    def is_session_change(_change: object, changed_path: str) -> bool:
        path = Path(changed_path).resolve()
        if path == codex_home or path == sessions:
            return True
        try:
            relative = path.relative_to(codex_home)
        except ValueError:
            return False
        return relative.name in {
            "session_index.jsonl", "state_5.sqlite", "state_5.sqlite-wal",
            "thread_history_1.sqlite", "thread_history_1.sqlite-wal",
        } or relative.suffix == ".jsonl" or not relative.suffix

    try:
        async for changes in awatch(watch_root, watch_filter=is_session_change, debounce=500):
            if changes:
                await app_server.notify_threads_changed()
    except asyncio.CancelledError:
        raise
    except OSError:
        logger.exception("Could not watch Codex session history")


async def watch_claude_history(claude_code: ClaudeCodeServer) -> None:
    """Import Claude Code session changes as soon as local JSONL files change."""
    projects = claude_code._native_home / "projects"
    if not projects.is_dir():
        return

    def is_session_change(_change: object, changed_path: str) -> bool:
        path = Path(changed_path)
        return path.suffix == ".jsonl" and path.parent.parent == projects

    try:
        async for changes in awatch(projects, watch_filter=is_session_change, debounce=150):
            if changes:
                claude_code.schedule_native_refresh()
    except asyncio.CancelledError:
        raise
    except OSError:
        logger.exception("Could not watch Claude Code session history")


class PairRequest(BaseModel):
    code: str = Field(min_length=6, max_length=12)


class TranslationConfigRequest(BaseModel):
    name: str | None = None
    apiKey: str | None = None
    clearKey: bool | None = None
    region: str | None = None
    plan: str | None = None
    baseUrl: str | None = None
    model: str | None = None


class TranslationCreateProfileRequest(BaseModel):
    copyFrom: str | None = Field(default=None, max_length=100)


class TranslationMoveProfileRequest(TranslationConfigRequest):
    targetProvider: Literal["chat", "responses", "anthropic"]


class TranslationRequest(BaseModel):
    provider: Literal["google", "microsoft", "deepl", "codex", "claude", "chat", "anthropic", "responses"]
    profileId: str | None = Field(default=None, max_length=100)
    source: Literal["zh", "en"]
    target: Literal["zh", "en"]
    style: Literal["natural", "formal"] = "natural"
    text: str = Field(max_length=30_000)


class CodexProxyUsageRequest(BaseModel):
    baseUrl: str = Field(max_length=2048)
    apiKey: str = Field(max_length=2048)
    hours: int = Field(default=24, ge=1, le=744)


class NewAPIUsageRequest(BaseModel):
    baseUrl: str = Field(max_length=2048)
    accessToken: str = Field(max_length=2048)
    userId: str = Field(default="", max_length=18)
    startTimestamp: int = Field(gt=0)
    endTimestamp: int = Field(gt=0)


class NativeEngineConfigSaveRequest(BaseModel):
    baseUrl: str
    apiKey: str = ""
    authMode: Literal["bearer", "api_key"] = "bearer"
    expectedRevision: str = Field(pattern=r"^[0-9a-f]{64}$")


class NativeEngineModelMapping(BaseModel):
    displayName: str = Field(default="", max_length=80)
    model: str = Field(default="", max_length=256)


class NativeEngineProfileRequest(BaseModel):
    profileId: str | None = Field(default=None, max_length=100)
    name: str = Field(max_length=80)
    baseUrl: str = Field(max_length=2048)
    apiKey: str = ""
    protocol: Literal["responses", "anthropic", "chat"]
    authMode: Literal["bearer", "api_key"] = "bearer"
    model: str = Field(default="", max_length=256)
    models: dict[str, NativeEngineModelMapping] = Field(default_factory=dict, max_length=4)
    expectedRevision: str = Field(pattern=r"^[0-9a-f]{64}$")
    expectedNativeRevision: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    apply: bool = False


class NativeEngineProfileDeleteRequest(BaseModel):
    expectedRevision: str = Field(pattern=r"^[0-9a-f]{64}$")


class PairingStateError(RuntimeError):
    """The local trusted-device state could not be safely updated."""


def normalize_pairing_code(value: str) -> str:
    """Normalize codes copied from terminals and mobile keyboards."""
    normalized = unicodedata.normalize("NFKC", value).upper()
    return "".join(character for character in normalized if not character.isspace() and character not in "-_\u200b\ufeff")


IMAGE_EXTENSIONS = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
}
IMAGE_MEDIA_TYPES = {extension: media_type for media_type, extension in IMAGE_EXTENSIONS.items()}
MAX_IMAGES_PER_TURN = 8
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_TOTAL_IMAGE_BYTES = 24 * 1024 * 1024
MAX_STORED_IMAGE_BYTES = 2 * 1024 * 1024 * 1024
MESSAGE_IMAGE_RETENTION_SECONDS = 90 * 24 * 60 * 60
MESSAGE_IMAGE_CLEANUP_INTERVAL_SECONDS = 24 * 60 * 60
MAX_PDF_BYTES = 20 * 1024 * 1024
WORKSPACE_DOWNLOAD_TICKET_TTL_SECONDS = 60
MAX_WORKSPACE_DOWNLOAD_TICKETS = 128
MAX_STAGED_PDF_BYTES = 512 * 1024 * 1024
PDF_ATTACHMENT_TTL_SECONDS = 7 * 24 * 60 * 60
MAX_PDF_ATTACHMENTS_PER_TURN = 8
MAX_PDF_UPLOAD_RECEIPTS = 10_000
PDF_ATTACHMENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{24,64}$")
ORIGINAL_DOCUMENT_EXTENSIONS = {".pdf", ".xls", ".xlsx", ".xlsm"}
ORIGINAL_DOCUMENT_MEDIA_TYPES = {
    "application/pdf",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel.sheet.macroenabled.12",
    "application/octet-stream",
}


@dataclass
class StoredPdfAttachment:
    attachment_id: str
    name: str
    path: Path
    size: int
    last_accessed_at: float


class PdfUploadConflict(ValueError):
    """The same upload request ID was used with different contents."""


class PdfAttachmentStore:
    """Keeps original PDF and Excel files in a private, bounded directory."""

    def __init__(self, directory: Path) -> None:
        self.directory = directory
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.attachments: dict[str, StoredPdfAttachment] = {}
        self.upload_receipts: dict[str, tuple[str, str, bytes, float]] = {}
        self.instance_id = secrets.token_urlsafe(24)
        self._lock = threading.RLock()

    @staticmethod
    def safe_name(name: str) -> str:
        leaf = name.replace("\\", "/").rsplit("/", 1)[-1]
        normalized = "".join(character for character in leaf if character.isprintable()).strip().strip(".")
        if not normalized or len(normalized) > 255 or Path(normalized).suffix.lower() not in ORIGINAL_DOCUMENT_EXTENSIONS:
            raise ValueError("请附加有效的 PDF 或 Excel 文件。")
        return normalized

    def _prune_expired(self, now: float) -> None:
        expired = [
            attachment_id
            for attachment_id, attachment in self.attachments.items()
            if now - attachment.last_accessed_at >= PDF_ATTACHMENT_TTL_SECONDS
        ]
        for attachment_id in expired:
            attachment = self.attachments.pop(attachment_id)
            with suppress(FileNotFoundError):
                attachment.path.unlink()

    def save(self, name: str, content: bytes, request_id: str | None = None) -> StoredPdfAttachment:
        with self._lock:
            if request_id is None:
                return self._save(name, content)
            if not PDF_ATTACHMENT_ID_PATTERN.fullmatch(request_id):
                raise ValueError("上传请求编号无效。")
            now = time.time()
            self.upload_receipts = {
                key: value for key, value in self.upload_receipts.items()
                if now - value[3] < PDF_ATTACHMENT_TTL_SECONDS * 2
            }
            safe_name = self.safe_name(name)
            digest = hashlib.sha256(content).digest()
            previous = self.upload_receipts.get(request_id)
            if previous:
                if previous[1] != safe_name or not hmac.compare_digest(previous[2], digest):
                    raise PdfUploadConflict("同一上传请求的文件内容已变化。")
                attachment = self.get(previous[0])
                if attachment is None:
                    raise PdfUploadConflict("原上传附件已过期，请重新选择文件。")
                return attachment
            if len(self.upload_receipts) >= MAX_PDF_UPLOAD_RECEIPTS:
                raise OverflowError("附件上传记录已满，请稍后重试。")
            attachment = self._save(safe_name, content)
            self.upload_receipts[request_id] = (attachment.attachment_id, safe_name, digest, now)
            return attachment

    def _save(self, name: str, content: bytes) -> StoredPdfAttachment:
        now = time.time()
        self._prune_expired(now)
        safe_name = self.safe_name(name)
        if not content:
            raise ValueError("文件是空的。")
        if len(content) > MAX_PDF_BYTES:
            raise ValueError("单个原始文件不能超过 20 MB。")
        extension = Path(safe_name).suffix.lower()
        if extension == ".pdf" and b"%PDF-" not in content[:1024]:
            raise ValueError("文件内容不是有效的 PDF。")
        if extension in {".xlsx", ".xlsm"} and not content.startswith(b"PK"):
            raise ValueError("文件内容不是有效的 Excel 工作簿。")
        if extension == ".xls" and not content.startswith(bytes.fromhex("D0CF11E0A1B11AE1")):
            raise ValueError("文件内容不是有效的 Excel 工作簿。")
        current_size = sum(attachment.size for attachment in self.attachments.values())
        if current_size + len(content) > MAX_STAGED_PDF_BYTES:
            raise OverflowError("临时原始附件空间已满，请稍后重试。")

        attachment_id = secrets.token_urlsafe(24)
        path = self.directory / f"{attachment_id}{extension}"
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(descriptor, "wb") as output:
                output.write(content)
        except BaseException:
            with suppress(FileNotFoundError):
                path.unlink()
            raise
        attachment = StoredPdfAttachment(attachment_id, safe_name, path, len(content), now)
        self.attachments[attachment_id] = attachment
        return attachment

    def get(self, attachment_id: str) -> StoredPdfAttachment | None:
        with self._lock:
            return self._get(attachment_id)

    def _get(self, attachment_id: str) -> StoredPdfAttachment | None:
        now = time.time()
        self._prune_expired(now)
        if not PDF_ATTACHMENT_ID_PATTERN.fullmatch(attachment_id):
            return None
        attachment = self.attachments.get(attachment_id)
        if attachment is None:
            return None
        try:
            attachment.path.resolve().relative_to(self.directory.resolve())
            if not attachment.path.is_file() or attachment.path.stat().st_size != attachment.size:
                self.attachments.pop(attachment_id, None)
                return None
        except (OSError, ValueError):
            self.attachments.pop(attachment_id, None)
            return None
        attachment.last_accessed_at = now
        return attachment

    def upload_receipt(self, request_id: str) -> dict[str, Any]:
        if not PDF_ATTACHMENT_ID_PATTERN.fullmatch(request_id):
            raise ValueError("上传请求编号无效。")
        with self._lock:
            previous = self.upload_receipts.get(request_id)
            if previous is None:
                return {"state": "missing", "request_id": request_id, "server_instance": self.instance_id}
            attachment = self.get(previous[0])
            if attachment is None:
                return {"state": "expired", "request_id": request_id, "server_instance": self.instance_id}
            return {"state": "ready", "request_id": request_id, "server_instance": self.instance_id, "attachment_id": attachment.attachment_id,
                    "name": attachment.name, "size": attachment.size}


class ThreadStartRequest(BaseModel):
    engine: Literal["codex", "claude-code", "deepseek-harness", "antigravity"] = "codex"
    model: str | None = Field(default=None, max_length=200)
    approval_policy: ApprovalPolicy | None = None
    cwd: str | None = Field(default=None, max_length=4_096)
    request_id: str | None = Field(default=None, min_length=8, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")


class DeepSeekSettingsRequest(BaseModel):
    model: str = Field(default="deepseek-v4-flash", min_length=1, max_length=200)
    base_url: str = Field(default="https://api.deepseek.com", max_length=2048)
    api_key: str | None = Field(default=None, max_length=8192)
    clear_key: bool = False
    protocol: Literal['responses', 'anthropic', 'chat'] | None = None


class DeepSeekModelRequest(BaseModel):
    model_config = {"extra": "forbid"}
    model: str = Field(min_length=1, max_length=200)
    displayName: str = Field(default='', max_length=80)


class DeepSeekProfileRequest(BaseModel):
    model_config = {"extra": "forbid"}
    profileId: str | None = Field(default=None, max_length=128)
    expectedRevision: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=80)
    model: str = Field(min_length=1, max_length=200)
    models: list[DeepSeekModelRequest] | None = None
    baseUrl: str = Field(max_length=2048)
    apiKey: str = Field(default='', max_length=8192)
    clearKey: bool = False
    protocol: Literal['responses', 'anthropic', 'chat']
    apply: bool = True


class ThreadWorkspaceRequest(BaseModel):
    cwd: str = Field(min_length=1, max_length=4_096)


class ThreadSettingsUpdateRequest(BaseModel):
    approval_policy: ApprovalPolicy


class ThreadNameRequest(BaseModel):
    name: str = Field(min_length=1, max_length=256)


class TerminalHandoffRequest(BaseModel):
    enabled: bool


class SshMcpProfileRequest(BaseModel):
    model_config = {"extra": "forbid"}

    name: str = Field(min_length=1, max_length=64)
    displayName: str | None = Field(default=None, max_length=80)
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(default=22, ge=1, le=65535)
    user: str = Field(min_length=1, max_length=128)
    auth: Literal["agent", "key", "password"] = "agent"
    keyRef: str | None = Field(default=None, max_length=2_048)
    password: SecretStr | None = Field(default=None, exclude=True)
    group: Literal["prod", "staging", "dev"] = "prod"
    role: Literal["viewer", "operator", "admin"] = "viewer"
    readOnly: bool = True
    approvalPolicy: Literal["auto", "ask-all", "ask-destructive", "deny"] = "ask-all"
    trustedHostKey: str | None = Field(default=None, max_length=512)
    workdir: str | None = Field(default=None, max_length=2_048)

    @field_validator("name")
    @classmethod
    def validate_profile_name(cls, value: str) -> str:
        value = value.strip()
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", value):
            raise ValueError("服务器名称只能包含英文字母、数字、连字符和下划线。")
        return value

    @field_validator("host", "user")
    @classmethod
    def validate_host_and_user(cls, value: str) -> str:
        value = value.strip()
        if not value or any(character.isspace() or ord(character) < 32 for character in value):
            raise ValueError("主机地址和用户名不能包含空白字符。")
        return value

    @field_validator("displayName")
    @classmethod
    def normalize_display_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if any(unicodedata.category(character) == "Cc" for character in value):
            raise ValueError("服务器名称不能包含控制字符。")
        return value.strip() or None

    @field_validator("keyRef", "trustedHostKey", "workdir")
    @classmethod
    def normalize_optional_profile_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            return None
        if any(ord(character) < 32 for character in value):
            raise ValueError("配置字段不能包含控制字符。")
        return value


class SshMcpSettingsRequest(BaseModel):
    model_config = {"extra": "forbid"}

    profiles: list[SshMcpProfileRequest] = Field(default_factory=list, max_length=32)


class TurnImage(BaseModel):
    name: str = Field(default="image", min_length=1, max_length=255)
    media_type: Literal["image/png", "image/jpeg", "image/webp", "image/gif"]
    data: str = Field(min_length=4)


class AnswerImagesRequest(BaseModel):
    images: list[TurnImage] = Field(min_length=1, max_length=MAX_IMAGES_PER_TURN)


class TurnRequest(BaseModel):
    prompt: str = Field(default="")
    original_text: str | None = Field(default=None, max_length=30_000)
    translated_text: str | None = None
    direct: bool = False
    images: list[TurnImage] = Field(default_factory=list, max_length=MAX_IMAGES_PER_TURN)
    pdf_attachments: list[str] = Field(default_factory=list, max_length=MAX_PDF_ATTACHMENTS_PER_TURN)
    model: str | None = Field(default=None, max_length=200)
    effort: str | None = Field(default=None, max_length=50)
    approval_policy: ApprovalPolicy | None = None
    deepseek_agent_preset: Literal['standard', 'ptc', 'minimal', 'cordis', 'legacy'] | None = None
    deepseek_team_enabled: bool | None = Field(default=None, strict=True)
    deepseek_permission_mode: Literal['read-only', 'workspace-write', 'full-access-ask', 'danger-full-access', 'plan'] | None = None
    claude_model: str | None = Field(default=None, max_length=200)
    claude_effort: Literal["low", "medium", "high", "xhigh", "max"] | None = None
    claude_permission_mode: Literal["default", "manual", "acceptEdits", "auto", "bypassPermissions", "dontAsk", "plan"] = "default"
    request_id: str | None = Field(default=None, min_length=8, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    web_tools: WebToolsPolicy | None = None

    @field_validator('web_tools', mode='before')
    @classmethod
    def valid_web_tools(cls, value):
        if value is None:
            raise ValueError('网页工具策略必须包含 search 和 fetch 布尔值。')
        return value


class SteerRequest(BaseModel):
    prompt: str = Field(default="")
    original_text: str | None = Field(default=None, max_length=30_000)
    translated_text: str | None = None
    direct: bool = False
    images: list[TurnImage] = Field(default_factory=list, max_length=MAX_IMAGES_PER_TURN)
    pdf_attachments: list[str] = Field(default_factory=list, max_length=MAX_PDF_ATTACHMENTS_PER_TURN)
    model: str | None = Field(default=None, max_length=200)
    effort: str | None = Field(default=None, max_length=50)
    approval_policy: ApprovalPolicy | None = None
    deepseek_agent_preset: Literal['standard', 'ptc', 'minimal', 'cordis', 'legacy'] | None = None
    deepseek_team_enabled: bool | None = Field(default=None, strict=True)
    deepseek_permission_mode: Literal['read-only', 'workspace-write', 'full-access-ask', 'danger-full-access', 'plan'] | None = None
    claude_model: str | None = Field(default=None, max_length=200)
    claude_effort: Literal["low", "medium", "high", "xhigh", "max"] | None = None
    claude_permission_mode: Literal["default", "manual", "acceptEdits", "auto", "bypassPermissions", "dontAsk", "plan"] = "default"
    request_id: str | None = Field(default=None, min_length=8, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    web_tools: WebToolsPolicy | None = None

    @field_validator('web_tools', mode='before')
    @classmethod
    def valid_web_tools(cls, value):
        if value is None:
            raise ValueError('网页工具策略必须包含 search 和 fetch 布尔值。')
        return value


class QueuedImage(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    mediaType: Literal["image/png", "image/jpeg", "image/webp", "image/gif"]
    data: str = Field(min_length=4, max_length=12_000_000)


class QueuedDocument(BaseModel):
    name: str = Field(min_length=1, max_length=512)
    content: str
    sourceFileId: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{24,64}$")
    localId: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


class QueuedTranslationConfig(BaseModel):
    provider: Literal["google", "microsoft", "deepl", "codex", "claude", "chat", "anthropic", "responses"]
    profileId: str | None = Field(default=None, max_length=100)
    style: Literal["natural", "formal"] = "natural"


class QueuedMessageRequest(BaseModel):
    id: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    text: str
    originalText: str | None = Field(default=None, max_length=30_000)
    requestText: str
    images: list[QueuedImage] = Field(default_factory=list, max_length=MAX_IMAGES_PER_TURN)
    documents: list[QueuedDocument] = Field(default_factory=list, max_length=MAX_PDF_ATTACHMENTS_PER_TURN)
    createdAt: str = Field(min_length=1, max_length=128)
    scheduledAt: str | None = Field(default=None, max_length=64)
    model: str | None = Field(default=None, max_length=200)
    effort: str | None = Field(default=None, max_length=50)
    approvalPolicy: ApprovalPolicy | None = None
    deepseekAgentPreset: Literal['standard', 'ptc', 'minimal', 'cordis', 'legacy'] | None = None
    deepseekTeamEnabled: bool | None = Field(default=None, strict=True)
    deepseekPermissionMode: Literal['read-only', 'workspace-write', 'full-access-ask', 'danger-full-access', 'plan'] | None = None
    claudeModel: str | None = Field(default=None, max_length=200)
    claudeEffort: Literal["low", "medium", "high", "xhigh", "max"] | None = None
    claudePermissionMode: Literal["default", "manual", "acceptEdits", "auto", "bypassPermissions", "dontAsk", "plan"] | None = None
    sendAttempt: dict[str, Any] | None = None
    translation: QueuedTranslationConfig | None = None
    translationStatus: Literal["pending", "failed"] | None = None
    translationError: str | None = Field(default=None, max_length=1000)
    webTools: WebToolsPolicy | None = None


    @field_validator('webTools', mode='before')
    @classmethod
    def valid_web_tools(cls, value):
        if value is None:
            raise ValueError('网页工具策略必须包含 search 和 fetch 布尔值。')
        return value

    @field_validator("scheduledAt")
    @classmethod
    def validate_scheduled_at(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError as error:
            raise ValueError("定时发送时间格式无效。") from error
        if parsed.tzinfo is None or parsed <= datetime.now(timezone.utc):
            raise ValueError("定时发送时间必须是带时区的未来时间。")
        return parsed.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


class QueueMessageIdRequest(BaseModel):
    message_id: str = Field(min_length=8, max_length=128)
    owner_id: str | None = Field(default=None, min_length=8, max_length=128)


class PermissionDecisionRequest(BaseModel):
    allow: bool


class QueueMoveRequest(BaseModel):
    message_id: str = Field(min_length=8, max_length=128)
    adjacent_message_id: str = Field(min_length=8, max_length=128)
    direction: Literal["up", "down"]


class PinRequest(BaseModel):
    pinned: bool


class PinsInitializeRequest(BaseModel):
    thread_ids: list[str] = Field(default_factory=list, max_length=200)


async def read_limited_pdf_body(request: Request) -> bytes:
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > MAX_PDF_BYTES:
            raise OverflowError("单个 PDF 不能超过 20 MB。")
        chunks.append(chunk)
    return b"".join(chunks)


class ResumeRequest(BaseModel):
    request_id: str | None = Field(default=None, min_length=8, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    include_history: bool = True


class InterruptRequest(BaseModel):
    turn_id: str | None = Field(default=None, max_length=200)


class IdempotencyConflictError(RuntimeError):
    """A request ID was reused with a different payload."""


@dataclass
class IdempotentRequestEntry:
    fingerprint: str
    created_at: float
    task: asyncio.Task[dict[str, Any]]


class IdempotentRequestRegistry:
    """Share and briefly cache mutation results so mobile retries stay safe."""

    def __init__(self, ttl_seconds: float = 600, max_entries: int = 1_024) -> None:
        self.ttl_seconds = ttl_seconds
        self.max_entries = max_entries
        self._entries: dict[tuple[str, str, str], IdempotentRequestEntry] = {}
        self._lock = asyncio.Lock()

    def _prune_completed(self, now: float) -> None:
        expired = [
            key
            for key, entry in self._entries.items()
            if entry.task.done() and now - entry.created_at >= self.ttl_seconds
        ]
        for key in expired:
            self._entries.pop(key, None)
        if len(self._entries) < self.max_entries:
            return
        completed = sorted(
            (
                (entry.created_at, key)
                for key, entry in self._entries.items()
                if entry.task.done()
            ),
        )
        for _, key in completed:
            if len(self._entries) < self.max_entries:
                break
            self._entries.pop(key, None)

    async def _remove_failed(
        self,
        key: tuple[str, str, str],
        task: asyncio.Task[dict[str, Any]],
    ) -> None:
        async with self._lock:
            entry = self._entries.get(key)
            if entry is not None and entry.task is task:
                self._entries.pop(key, None)

    def _discard_failed_when_done(
        self,
        key: tuple[str, str, str],
        task: asyncio.Task[dict[str, Any]],
    ) -> None:
        if not task.cancelled() and task.exception() is None:
            return
        entry = self._entries.get(key)
        if entry is not None and entry.task is task:
            self._entries.pop(key, None)

    async def run(
        self,
        operation: str,
        resource_id: str,
        request_id: str,
        fingerprint: str,
        callback: Callable[[], Awaitable[dict[str, Any]]],
    ) -> dict[str, Any]:
        key = (operation, resource_id, request_id)
        async with self._lock:
            self._prune_completed(time.monotonic())
            entry = self._entries.get(key)
            if entry is not None:
                if not hmac.compare_digest(entry.fingerprint, fingerprint):
                    raise IdempotencyConflictError("请求编号已被另一条消息使用，请重新发送。")
                task = entry.task
            else:
                task = asyncio.create_task(callback())
                task.add_done_callback(
                    lambda completed, request_key=key: self._discard_failed_when_done(request_key, completed),
                )
                self._entries[key] = IdempotentRequestEntry(
                    fingerprint=fingerprint,
                    created_at=time.monotonic(),
                    task=task,
                )
        # Keep the mutation alive if the phone disconnects before the HTTP
        # response reaches it. A retry with the same ID will await this task.
        try:
            return await asyncio.shield(task)
        except asyncio.CancelledError:
            # The shared task keeps running. A retry can still join it and
            # receive the successful result after this requester disappears.
            raise
        except Exception:
            # Cache only successful mutations. A rejected operation must be
            # allowed to run again after its underlying state is repaired.
            await self._remove_failed(key, task)
            raise


def request_fingerprint(body: BaseModel) -> str:
    if hasattr(body, "model_dump"):
        payload = body.model_dump(mode="json", exclude={"request_id"})
    else:  # Pydantic 1 compatibility for older local environments.
        payload = body.dict(exclude={"request_id"})
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


WORKSPACE_TREE_MAX_ENTRIES = 400
WORKSPACE_TREE_MAX_PATH_LENGTH = 1_024
WORKSPACE_FILE_PREVIEW_MAX_BYTES = 1 * 1_024 * 1_024
WORKSPACE_FILE_PREVIEW_MAX_LINES = 20_000


class WorkspaceFileSaveRequest(BaseModel):
    cwd: str | None = Field(default=None, max_length=4_096)
    path: str = Field(min_length=1, max_length=WORKSPACE_TREE_MAX_PATH_LENGTH)
    content: str = Field(max_length=WORKSPACE_FILE_PREVIEW_MAX_BYTES)
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")


class WorkspaceSearchRequest(BaseModel):
    cwd: str | None = Field(default=None, max_length=4_096)
    query: str = Field(min_length=1, max_length=1_000)
    matchCase: bool = False


class WorkspaceReplaceFile(BaseModel):
    path: str = Field(min_length=1, max_length=WORKSPACE_TREE_MAX_PATH_LENGTH)
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")
    matchCount: int = Field(ge=1)


class WorkspaceReplaceRequest(WorkspaceSearchRequest):
    replacement: str = Field(max_length=WORKSPACE_FILE_PREVIEW_MAX_BYTES)
    allMatches: bool = False
    files: list[WorkspaceReplaceFile] = Field(default_factory=list)


class WorkspaceFileDownloadRequest(BaseModel):
    cwd: str | None = Field(default=None, max_length=4_096)
    path: str = Field(min_length=1, max_length=WORKSPACE_TREE_MAX_PATH_LENGTH)


class WorkspaceEntryCreateRequest(BaseModel):
    cwd: str | None = Field(default=None, max_length=4_096)
    path: str = Field(min_length=1, max_length=WORKSPACE_TREE_MAX_PATH_LENGTH)
    kind: Literal["file", "directory"]


class WorkspaceEntryRenameRequest(BaseModel):
    cwd: str | None = Field(default=None, max_length=4_096)
    path: str = Field(min_length=1, max_length=WORKSPACE_TREE_MAX_PATH_LENGTH)
    name: str = Field(min_length=1, max_length=255)


class WorkspaceEntriesDeleteRequest(BaseModel):
    cwd: str | None = Field(default=None, max_length=4_096)
    paths: list[str] = Field(min_length=1, max_length=100)


class WorkspaceEntriesPasteRequest(BaseModel):
    cwd: str | None = Field(default=None, max_length=4_096)
    paths: list[str] = Field(min_length=1, max_length=100)
    destination: str = Field(default="", max_length=WORKSPACE_TREE_MAX_PATH_LENGTH)
    mode: Literal["copy", "move"]


def workspace_base_for_cwd(workspace: Path, raw_cwd: str | None) -> Path:
    """Resolve a browser-selected or thread working directory on the server host."""
    try:
        configured = workspace.expanduser().resolve()
        candidate = Path(raw_cwd).expanduser() if raw_cwd else configured
        if not candidate.is_absolute():
            candidate = configured / candidate
        candidate = candidate.resolve()
    except (OSError, RuntimeError, ValueError) as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="目录路径无效") from error
    if not candidate.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="工作目录不存在")
    return candidate


def workspace_path(base: Path, relative_path: str) -> Path:
    if len(relative_path) > WORKSPACE_TREE_MAX_PATH_LENGTH:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="路径过长")
    if "\x00" in relative_path:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="路径无效")
    candidate = (base / relative_path).resolve()
    try:
        candidate.relative_to(base)
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="不能访问工作目录以外的路径") from error
    return candidate


def workspace_entry_name(name: str) -> str:
    if name != name.strip() or name in {"", ".", ".."}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="名称不能为空，且首尾不能包含空格")
    if any(character in '<>:"/\\|?*' or ord(character) < 32 for character in name):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="名称包含系统不支持的字符")
    if name.endswith((" ", ".")) or len(name.encode("utf-8")) > 255:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="名称过长或结尾无效")
    reserved = name.split(".", 1)[0].casefold()
    if reserved in {"con", "prn", "aux", "nul", *(f"com{index}" for index in range(1, 10)), *(f"lpt{index}" for index in range(1, 10))}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="该名称被系统保留")
    return name


def workspace_mutation_path(base: Path, relative_path: str, *, allow_root: bool = False, require_exists: bool = True) -> Path:
    if not relative_path:
        if allow_root:
            return base
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="不能操作工作区根目录")
    if len(relative_path) > WORKSPACE_TREE_MAX_PATH_LENGTH or "\x00" in relative_path:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="路径无效或过长")
    if relative_path.startswith(("/", "\\")) or (len(relative_path) > 1 and relative_path[1] == ":"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="请使用工作目录内的相对路径")
    parts = relative_path.replace("\\", "/").split("/")
    if any(part in {"", ".", ".."} for part in parts):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="路径无效")
    candidate = base.joinpath(*parts)
    try:
        candidate.parent.resolve().relative_to(base)
        candidate.resolve(strict=False).relative_to(base)
    except (OSError, RuntimeError, ValueError) as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="不能操作工作目录以外的路径") from error
    if candidate.is_symlink():
        raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="暂不支持修改符号链接")
    if require_exists and not candidate.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="文件或文件夹不存在")
    return candidate


def workspace_download_path(base: Path, relative_path: str) -> Path:
    candidate = workspace_mutation_path(base, relative_path)
    if not candidate.is_file():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="只能下载文件，不能下载文件夹")
    try:
        with candidate.open("rb"):
            pass
    except OSError as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无法读取该文件") from error
    return candidate


def workspace_entry_payload(base: Path, candidate: Path) -> dict[str, Any]:
    kind = workspace_entry_kind(candidate)
    if kind is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="文件或文件夹不存在")
    try:
        relative_path = candidate.relative_to(base).as_posix()
        size = candidate.stat().st_size if kind == "file" else None
    except (OSError, ValueError) as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无法读取文件信息") from error
    return {"name": candidate.name, "path": relative_path, "kind": kind, "size": size}


def workspace_source_paths(base: Path, paths: list[str]) -> list[Path]:
    unique: list[Path] = []
    seen: set[str] = set()
    for path in paths:
        candidate = workspace_mutation_path(base, path)
        key = os.path.normcase(str(candidate))
        if key in seen:
            continue
        seen.add(key)
        unique.append(candidate)
    unique.sort(key=lambda item: len(item.parts))
    selected: list[Path] = []
    for candidate in unique:
        if any(candidate.is_relative_to(parent) for parent in selected):
            continue
        selected.append(candidate)
    return selected


def workspace_create_entry(base: Path, relative_path: str, kind: Literal["file", "directory"]) -> dict[str, Any]:
    parts = relative_path.replace("\\", "/").split("/")
    if parts:
        workspace_entry_name(parts[-1])
    candidate = workspace_mutation_path(base, relative_path, require_exists=False)
    if candidate.exists() or candidate.is_symlink():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="同名文件或文件夹已存在")
    if not candidate.parent.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="上级文件夹不存在")
    try:
        if kind == "directory":
            candidate.mkdir()
        else:
            candidate.open("xb").close()
    except FileExistsError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="同名文件或文件夹已存在") from error
    except OSError as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无法创建，请检查工作区写入权限") from error
    return workspace_entry_payload(base, candidate)


def workspace_rename_entry(base: Path, relative_path: str, name: str) -> dict[str, Any]:
    source = workspace_mutation_path(base, relative_path)
    target = source.with_name(workspace_entry_name(name))
    if source == target:
        return {"oldPath": source.relative_to(base).as_posix(), "entry": workspace_entry_payload(base, source)}
    try:
        target.resolve(strict=False).relative_to(base)
    except (OSError, RuntimeError, ValueError) as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="不能移动到工作目录以外") from error
    if target.exists() or target.is_symlink():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="同名文件或文件夹已存在")
    try:
        source.rename(target)
    except FileExistsError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="同名文件或文件夹已存在") from error
    except OSError as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无法重命名，请检查工作区写入权限") from error
    return {"oldPath": relative_path.replace("\\", "/"), "entry": workspace_entry_payload(base, target)}


def workspace_delete_entries(base: Path, paths: list[str]) -> dict[str, Any]:
    sources = workspace_source_paths(base, paths)
    deleted = [source.relative_to(base).as_posix() for source in sources]
    for source in sorted(sources, key=lambda item: len(item.parts), reverse=True):
        try:
            if source.is_dir():
                shutil.rmtree(source)
            else:
                source.unlink()
        except FileNotFoundError:
            continue
        except OSError as error:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"无法删除 {source.name}，请检查工作区写入权限") from error
    return {"deleted": deleted}


def workspace_copy_entry(source: Path, target: Path) -> None:
    if source.is_dir():
        try:
            shutil.copytree(source, target, symlinks=True)
        except FileExistsError:
            raise
        except OSError:
            with suppress(OSError):
                if target.is_dir() and not target.is_symlink():
                    shutil.rmtree(target)
                elif target.exists() or target.is_symlink():
                    target.unlink()
            raise
        return

    created = False
    try:
        with source.open("rb") as source_file, target.open("xb") as target_file:
            created = True
            shutil.copyfileobj(source_file, target_file)
        shutil.copystat(source, target)
    except OSError:
        if created:
            with suppress(OSError):
                target.unlink()
        raise


def workspace_paste_entries(
    base: Path,
    paths: list[str],
    destination_path: str,
    mode: Literal["copy", "move"],
) -> dict[str, Any]:
    destination = workspace_mutation_path(base, destination_path, allow_root=True)
    if not destination.is_dir():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="粘贴目标不是文件夹")
    sources = workspace_source_paths(base, paths)
    plans: list[tuple[Path, Path]] = []
    unchanged: list[Path] = []
    destination_resolved = destination.resolve()
    for source in sources:
        source_resolved = source.resolve()
        if source.is_dir() and (destination_resolved == source_resolved or destination_resolved.is_relative_to(source_resolved)):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"不能把 {source.name} 粘贴到自身内部")
        target = destination / source.name
        if os.path.normcase(str(target)) == os.path.normcase(str(source)):
            if mode == "move":
                unchanged.append(source)
                continue
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"目标中已存在 {source.name}")
        if target.exists() or target.is_symlink():
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"目标中已存在 {source.name}")
        plans.append((source, target))

    completed: list[tuple[Path, Path]] = []
    failure_cause: OSError | None = None
    try:
        for source, target in plans:
            if mode == "copy":
                workspace_copy_entry(source, target)
            else:
                shutil.move(str(source), str(target))
            completed.append((source, target))
    except FileExistsError as error:
        failure_cause = error
        detail = "粘贴时发现同名文件或文件夹，未覆盖原内容"
        failure = HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)
    except OSError as error:
        failure_cause = error
        failure = HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="粘贴失败，请检查工作区写入权限")
    else:
        entries = [workspace_entry_payload(base, target) for _, target in completed]
        entries.extend(workspace_entry_payload(base, source) for source in unchanged)
        changed_paths = [source.relative_to(base).as_posix() for source, _ in completed]
        return {"mode": mode, "entries": entries, "changedPaths": changed_paths}

    for source, target in reversed(completed):
        with suppress(OSError):
            if mode == "move":
                if not source.exists() and target.exists():
                    shutil.move(str(target), str(source))
            elif target.is_dir() and not target.is_symlink():
                shutil.rmtree(target)
            else:
                target.unlink()
    raise failure from failure_cause


async def workspace_upload_file(base: Path, destination_path: str, name: str, request: Request) -> dict[str, Any]:
    destination = workspace_mutation_path(base, destination_path, allow_root=True)
    if not destination.is_dir():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="上传目标不是文件夹")
    filename = workspace_entry_name(name)
    relative_path = f"{destination_path}/{filename}" if destination_path else filename
    target = workspace_mutation_path(base, relative_path, require_exists=False)
    if target.exists() or target.is_symlink():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"目标中已存在 {filename}")

    declared_length = request.headers.get("content-length")
    if declared_length is not None:
        try:
            size = int(declared_length)
        except ValueError as error:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件大小无效") from error
        if size < 0:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件大小无效")

    created = False
    try:
        with target.open("xb") as output:
            created = True
            async for chunk in request.stream():
                await asyncio.to_thread(output.write, chunk)
    except BaseException as error:
        if created:
            with suppress(OSError):
                target.unlink()
        if isinstance(error, FileExistsError):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"目标中已存在 {filename}") from error
        if isinstance(error, OSError):
            if error.errno in {errno.ENOSPC, errno.EDQUOT}:
                raise HTTPException(status_code=status.HTTP_507_INSUFFICIENT_STORAGE, detail="服务器磁盘空间不足，文件上传失败") from error
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="上传失败，请检查工作区写入权限和剩余空间") from error
        raise
    return workspace_entry_payload(base, target)


def workspace_entry_kind(path: Path) -> str | None:
    try:
        if path.is_dir():
            return "directory"
        if path.is_file():
            return "file"
    except OSError:
        return None
    return None


def workspace_directory_tree(base: Path, relative_path: str = "", offset: int = 0) -> dict[str, Any]:
    directory = workspace_path(base, relative_path)
    if not directory.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="目录不存在")
    if offset < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="目录位置无效")
    entries: list[dict[str, Any]] = []
    try:
        children = sorted(directory.iterdir(), key=lambda item: (not item.is_dir(), item.name.casefold()))
    except OSError as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无法读取目录") from error
    page_end = min(offset + WORKSPACE_TREE_MAX_ENTRIES, len(children))
    for child in children[offset:page_end]:
        try:
            child_path = workspace_path(base, str(child.relative_to(base)))
            kind = workspace_entry_kind(child_path)
            if kind is None:
                continue
            stat = child_path.stat()
        except (OSError, ValueError, HTTPException):
            continue
        entries.append({
            "name": child.name,
            "path": child_path.relative_to(base).as_posix(),
            "kind": kind,
            "size": stat.st_size if kind == "file" else None,
        })
    next_offset = page_end if page_end < len(children) else None
    return {
        "cwd": str(base),
        "path": directory.relative_to(base).as_posix() if directory != base else "",
        "entries": entries,
        "truncated": next_offset is not None,
        "nextOffset": next_offset,
    }


def workspace_text_line_count(content: str) -> int:
    line_count = content.count("\n") + content.count("\r") - content.count("\r\n")
    if content and not content.endswith(("\n", "\r")):
        line_count += 1
    return line_count


def workspace_preview_path(base: Path, path: str) -> Path:
    """Resolve a read-only preview without changing the selected workspace."""
    if not path or len(path) > WORKSPACE_TREE_MAX_PATH_LENGTH or "\x00" in path:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件路径无效或过长")
    try:
        candidate = Path(path).expanduser()
        return (candidate if candidate.is_absolute() else base / candidate).resolve()
    except PermissionError as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无法读取该路径") from error
    except (OSError, RuntimeError, ValueError) as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件路径无效") from error


def workspace_file_preview(base: Path, relative_path: str) -> dict[str, str | int | bool]:
    candidate = workspace_preview_path(base, relative_path)
    in_workspace = candidate.is_relative_to(base)
    try:
        if not candidate.is_file():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="文件不存在")
        size = candidate.stat().st_size
        if size > WORKSPACE_FILE_PREVIEW_MAX_BYTES:
            raise HTTPException(status_code=413, detail="文件超过 1 MB，暂不支持预览")
        with candidate.open("rb") as file:
            content_bytes = file.read(WORKSPACE_FILE_PREVIEW_MAX_BYTES + 1)
    except HTTPException:
        raise
    except OSError as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无法读取该文件") from error
    if len(content_bytes) > WORKSPACE_FILE_PREVIEW_MAX_BYTES:
        raise HTTPException(status_code=413, detail="文件超过 1 MB，暂不支持预览")
    if b"\x00" in content_bytes:
        raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="二进制文件不支持预览")
    try:
        content = content_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="仅支持 UTF-8 文本文件预览") from error
    if workspace_text_line_count(content) > WORKSPACE_FILE_PREVIEW_MAX_LINES:
        raise HTTPException(status_code=413, detail="文件行数过多，暂不支持预览")
    return {
        "path": candidate.relative_to(base).as_posix() if in_workspace else str(candidate),
        **({"readOnly": True} if not in_workspace else {}),
        "content": content,
        "size": len(content_bytes),
        "revision": hashlib.sha256(content_bytes).hexdigest(),
        "hasBom": content_bytes.startswith(b"\xef\xbb\xbf"),
    }


def workspace_image_preview(base: Path, relative_path: str, managed_image_root: Path | None = None) -> dict[str, str | int | bool]:
    candidate = workspace_preview_path(base, relative_path)
    payload = _image_preview_payload(base, candidate, managed_image_root)
    if not candidate.is_relative_to(base):
        return {**payload, "path": str(candidate), "readOnly": True}
    return payload


IMAGE_VIEW_PATH_KEYS = {
    "path", "filepath", "file_path", "filename", "target_path", "source_path",
    "imagepath", "image_path", "imagefile", "image_file",
}


def codex_image_view_paths(thread: dict[str, Any]) -> set[str]:
    turns = thread.get("turns")
    if not isinstance(turns, list):
        return set()
    paths: set[str] = set()
    for turn in turns:
        items = turn.get("items") if isinstance(turn, dict) else None
        if not isinstance(items, list):
            continue
        for item in items:
            if not isinstance(item, dict):
                continue
            item_type = str(item.get("type", "")).replace("-", "").replace("_", "").lower()
            if item_type != "imageview":
                continue
            stack: list[tuple[dict[str, Any], int]] = [(item, 0)]
            while stack:
                value, depth = stack.pop()
                if depth > 4:
                    continue
                for key, entry in value.items():
                    if key.lower() in IMAGE_VIEW_PATH_KEYS and isinstance(entry, str) and entry.strip():
                        paths.add(entry.strip())
                    elif isinstance(entry, dict):
                        stack.append((entry, depth + 1))
                    elif isinstance(entry, list):
                        stack.extend((child, depth + 1) for child in entry if isinstance(child, dict))
    return paths


def codex_viewed_image_preview(
    base: Path,
    path: str,
    thread: dict[str, Any],
    managed_image_root: Path | None = None,
) -> dict[str, str | int]:
    if not path or len(path) > WORKSPACE_TREE_MAX_PATH_LENGTH:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="图片路径无效或过长")
    if path.strip() not in codex_image_view_paths(thread):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="这张图片不在此 Codex 会话的查看记录中")
    try:
        is_absolute = path.startswith(("/", "\\")) or (len(path) > 1 and path[1] == ":")
        candidate = Path(path).expanduser().resolve() if is_absolute else (base / path).resolve()
    except (OSError, RuntimeError, ValueError) as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="图片路径无效") from error
    return _image_preview_payload(base, candidate, managed_image_root)


def _image_preview_payload(base: Path, candidate: Path, managed_image_root: Path | None) -> dict[str, str | int]:
    if managed_image_root is not None and is_expired_managed_message_image(candidate, managed_image_root):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="图片已过期")
    try:
        if not candidate.is_file():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="图片不存在")
        size = candidate.stat().st_size
        if size > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="图片超过 8 MB，暂不支持预览")
        with candidate.open("rb") as file:
            content = file.read(MAX_IMAGE_BYTES + 1)
    except HTTPException:
        raise
    except OSError as error:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无法读取该图片") from error
    if len(content) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="图片超过 8 MB，暂不支持预览")
    media_type = detect_image_media_type(content)
    if media_type is None:
        raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="文件内容不是有效的受支持图片")
    return {
        "path": candidate.relative_to(base).as_posix() if candidate.is_relative_to(base) else candidate.name,
        "mediaType": media_type,
        "data": base64.b64encode(content).decode("ascii"),
        "size": len(content),
    }


def detect_image_media_type(content: bytes) -> str | None:
    """Identify preview image bytes independently of a possibly stale filename suffix."""
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    if content.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if content.startswith(b"BM"):
        return "image/bmp"
    if content.startswith((b"\x00\x00\x01\x00", b"\x00\x00\x02\x00")):
        return "image/x-icon"
    if len(content) >= 12 and content[4:8] == b"ftyp":
        brands = {content[index:index + 4] for index in range(8, min(len(content), 64), 4)}
        if brands & {b"avif", b"avis"}:
            return "image/avif"
        if brands & {b"heic", b"heix", b"hevc", b"hevx"}:
            return "image/heic"
        if brands & {b"mif1", b"msf1"}:
            return "image/heif"
    svg_header = content[:4096].decode("utf-8-sig", errors="ignore").lstrip()
    if re.match(r"(?:<\?xml[^?]*\?>\s*)?(?:(?:<!--[\s\S]*?-->|<!DOCTYPE\s+svg[^>]*>)\s*)*<svg(?:\s|>)", svg_header, re.IGNORECASE):
        return "image/svg+xml"
    return None


def workspace_file_content_bytes(current: dict[str, Any], content: str) -> bytes:
    normalized_content = content.replace("\r\n", "\n").replace("\r", "\n")
    if "\x00" in normalized_content:
        raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="文本内容不能包含二进制空字符")
    if workspace_text_line_count(normalized_content) > WORKSPACE_FILE_PREVIEW_MAX_LINES:
        raise HTTPException(status_code=413, detail="文件行数过多，最多支持 20,000 行")

    current_content = current["content"]
    line_ending = "\r\n" if isinstance(current_content, str) and "\r\n" in current_content else "\n"
    content_for_disk = normalized_content.replace("\n", line_ending) if line_ending != "\n" else normalized_content
    try:
        content_bytes = content_for_disk.encode("utf-8")
    except UnicodeEncodeError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="文件内容不是有效的 UTF-8 文本") from error
    if current.get("hasBom"):
        content_bytes = b"\xef\xbb\xbf" + content_bytes
    if len(content_bytes) > WORKSPACE_FILE_PREVIEW_MAX_BYTES:
        raise HTTPException(status_code=413, detail="文件超过 1 MiB，暂不支持保存")
    return content_bytes


def workspace_file_save(base: Path, relative_path: str, content: str, expected_revision: str) -> dict[str, str | int | bool]:
    # Preview is intentionally broader than editing. Validate the original
    # workspace-only save boundary before reading or comparing any content.
    if not relative_path or len(relative_path) > WORKSPACE_TREE_MAX_PATH_LENGTH or "\x00" in relative_path:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件路径无效或过长")
    if relative_path.startswith(("/", "\\")) or (len(relative_path) > 1 and relative_path[1] == ":"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="请使用工作目录内的相对路径")
    if any(part in {"", ".", ".."} for part in relative_path.replace("\\", "/").split("/")):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件路径无效")
    candidate = workspace_path(base, relative_path)
    current = workspace_file_preview(base, relative_path)
    current_revision = current["revision"]
    if not isinstance(current_revision, str) or not hmac.compare_digest(current_revision, expected_revision):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="文件已被其他操作修改，请重新读取后再保存")
    content_bytes = workspace_file_content_bytes(current, content)

    temporary_path: Path | None = None
    try:
        original_mode = stat.S_IMODE(candidate.stat().st_mode)
        with tempfile.NamedTemporaryFile(
            mode="wb",
            prefix=".devwisp-",
            suffix=".tmp",
            dir=candidate.parent,
            delete=False,
        ) as temporary_file:
            temporary_path = Path(temporary_file.name)
            temporary_file.write(content_bytes)
            temporary_file.flush()
            os.fsync(temporary_file.fileno())
        os.chmod(temporary_path, original_mode)
        os.replace(temporary_path, candidate)
        temporary_path = None
    except OSError as error:
        if temporary_path is not None:
            with suppress(OSError):
                temporary_path.unlink()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无法保存该文件，请检查工作区写入权限") from error

    return workspace_file_preview(base, relative_path)


def prepare_message_image_directory(state_directory: Path) -> Path:
    image_directory = state_directory / "message-images"
    try:
        if image_directory.is_symlink():
            raise OSError("聊天图片目录不能是符号链接")
        image_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        if os.name != "nt":
            os.chmod(image_directory, 0o700)
    except OSError as error:
        raise RuntimeError(f"无法准备聊天图片目录：{image_directory}：{error}") from error
    return image_directory.resolve()


def cleanup_expired_message_images(image_directory: Path, *, now: float | None = None) -> int:
    """Delete managed chat images whose creation time is more than 90 days old."""
    cutoff = (time.time() if now is None else now) - MESSAGE_IMAGE_RETENTION_SECONDS
    deleted = 0
    try:
        with os.scandir(image_directory) as entries:
            for entry in entries:
                if Path(entry.name).suffix.lower() not in IMAGE_MEDIA_TYPES:
                    continue
                try:
                    metadata = entry.stat(follow_symlinks=False)
                    if not stat.S_ISREG(metadata.st_mode) or metadata.st_mtime >= cutoff:
                        continue
                    (image_directory / entry.name).unlink()
                    deleted += 1
                except FileNotFoundError:
                    continue
                except OSError:
                    logger.warning("Could not remove expired chat image %s", entry.name, exc_info=True)
    except OSError as error:
        raise HTTPException(
            status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
            detail="无法清理过期聊天图片。",
        ) from error
    return deleted


def is_expired_managed_message_image(
    image_path: Path,
    image_directory: Path,
    *,
    now: float | None = None,
) -> bool:
    """Avoid serving expired images even before the periodic cleanup runs."""
    try:
        image_root = image_directory.resolve()
        resolved_path = image_path.resolve()
        if not resolved_path.is_relative_to(image_root):
            return False
        if resolved_path.suffix.lower() not in IMAGE_MEDIA_TYPES:
            return False
        cutoff = (time.time() if now is None else now) - MESSAGE_IMAGE_RETENTION_SECONDS
        return resolved_path.stat().st_mtime < cutoff
    except (OSError, RuntimeError, ValueError):
        return True


def stored_image_directory_size(image_directory: Path) -> int:
    total = 0
    try:
        with os.scandir(image_directory) as entries:
            for entry in entries:
                if Path(entry.name).suffix.lower() not in IMAGE_MEDIA_TYPES:
                    continue
                if not entry.is_file(follow_symlinks=False):
                    continue
                total += entry.stat(follow_symlinks=False).st_size
    except OSError as error:
        raise HTTPException(
            status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
            detail="无法检查聊天图片存储空间。",
        ) from error
    return total


def save_turn_images(
    images: list[TurnImage],
    image_directory: Path,
    *,
    max_storage_bytes: int | None = None,
    storage_lock: threading.Lock | None = None,
) -> list[Path]:
    paths: list[Path] = []
    total_size = 0
    try:
        decoded_images: list[tuple[TurnImage, bytes]] = []
        for image in images:
            try:
                encoded = image.data.encode("ascii")
                content = base64.b64decode(encoded, validate=True)
            except (UnicodeEncodeError, binascii.Error, ValueError) as error:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="图片数据格式无效") from error
            if not content or len(content) > MAX_IMAGE_BYTES:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="单张图片不能超过 8 MB")
            total_size += len(content)
            if total_size > MAX_TOTAL_IMAGE_BYTES:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="单条消息的图片总大小不能超过 24 MB")
            decoded_images.append((image, content))

        def write_images() -> None:
            for image, content in decoded_images:
                path = image_directory / f"{secrets.token_hex(16)}{IMAGE_EXTENSIONS[image.media_type]}"
                descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                try:
                    with os.fdopen(descriptor, "wb") as output:
                        output.write(content)
                except Exception:
                    with suppress(FileNotFoundError):
                        path.unlink()
                    raise
                paths.append(path)

        if storage_lock is None:
            if decoded_images:
                cleanup_expired_message_images(image_directory)
            if decoded_images and max_storage_bytes is not None and stored_image_directory_size(image_directory) + total_size > max_storage_bytes:
                raise HTTPException(
                    status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
                    detail="聊天图片存储空间已满，请先清理服务器数据后再上传。",
                )
            write_images()
        else:
            with storage_lock:
                if decoded_images:
                    cleanup_expired_message_images(image_directory)
                if decoded_images and max_storage_bytes is not None and stored_image_directory_size(image_directory) + total_size > max_storage_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
                        detail="聊天图片存储空间已满，请先清理服务器数据后再上传。",
                    )
                write_images()
        return paths
    except Exception:
        for path in paths:
            with suppress(FileNotFoundError):
                path.unlink()
        raise


def prompt_with_original_pdfs(
    prompt: str,
    attachment_ids: list[str],
    store: PdfAttachmentStore,
    *,
    path_overrides: dict[str, Path] | None = None,
) -> str:
    blocks: list[str] = []
    seen: set[str] = set()
    for attachment_id in attachment_ids:
        if attachment_id in seen:
            continue
        seen.add(attachment_id)
        attachment = store.get(attachment_id)
        if attachment is None:
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="PDF 临时附件已失效，请重新添加 PDF 后发送。",
            )
        encoded_name = quote(attachment.name, safe="")
        path = str((path_overrides or {}).get(attachment_id, attachment.path).resolve())
        kind = "PDF" if attachment.path.suffix.lower() == ".pdf" else "Excel 工作簿"
        blocks.append(
            f"[[CODEX_REMOTE_FILE_BEGIN id={attachment.attachment_id} name={encoded_name}]]\n"
            f'用户附加的原始{kind}文件名："{attachment.name}"\n'
            f"网页上传后生成的临时读取副本路径：`{path}`\n"
            "这个临时路径只用于读取附件，不是用户文件的原始目录，也不能作为输出目录或‘放回原路径’的目标。"
            "需要保存结果时，先检查当前消息以及本会话此前的用户消息，使用用户最近一次明确给出的绝对目录。"
            "例如用户此前或当前写了 `D:\\111codex`，即使本条消息只说‘放回原路径’，也应保存到 `D:\\111codex`。"
            "只有整段会话都没有明确目录时，才询问保存目录；禁止写入上述临时附件目录。"
            f"请使用本机可用工具直接读取这个{kind}原件，并根据实际读取到的内容回答；不要使用或假设网页端已经提取了完整内容。"
            "如果无法访问或解析这个文件，请明确说明，不要猜测内容。\n"
            f"[[CODEX_REMOTE_FILE_END id={attachment.attachment_id}]]"
        )
    if not blocks:
        return prompt
    combined = "\n\n".join(([prompt.strip()] if prompt.strip() else []) + blocks)
    return combined


def prepare_claude_turn_files(
    prompt: str,
    images: list[TurnImage],
    attachment_ids: list[str],
    store: PdfAttachmentStore,
    temporary_root: Path,
) -> tuple[Path, str, list[Path], list[Path]]:
    """Stage this turn's attachments in a private directory visible only to its CLI process."""
    turn_directory = Path(tempfile.mkdtemp(prefix="claude-turn-", dir=temporary_root))
    try:
        if not images and not attachment_ids:
            return turn_directory, prompt, [], []
        image_paths = save_turn_images(images, turn_directory)
        attachment_paths: list[Path] = []
        path_overrides: dict[str, Path] = {}
        seen: set[str] = set()
        for attachment_id in attachment_ids:
            if attachment_id in seen:
                continue
            seen.add(attachment_id)
            attachment = store.get(attachment_id)
            if attachment is None:
                raise HTTPException(
                    status_code=status.HTTP_410_GONE,
                    detail="PDF 临时附件已失效，请重新添加 PDF 后发送。",
                )
            staged_path = turn_directory / f"attachment-{attachment_id}{attachment.path.suffix.lower()}"
            shutil.copyfile(attachment.path, staged_path)
            os.chmod(staged_path, 0o600)
            attachment_paths.append(staged_path)
            path_overrides[attachment_id] = staged_path
        staged_prompt = prompt_with_original_pdfs(
            prompt,
            attachment_ids,
            store,
            path_overrides=path_overrides,
        )
        return turn_directory, staged_prompt, image_paths, attachment_paths
    except Exception:
        shutil.rmtree(turn_directory, ignore_errors=True)
        raise


def enrich_thread_images(thread: dict[str, Any], image_directory: Path) -> dict[str, Any]:
    """Embed managed chat images so a refreshed thread can render them."""
    image_root = image_directory.resolve()
    system_temp_root = Path(tempfile.gettempdir()).resolve()
    turns = thread.get("turns")
    if not isinstance(turns, list):
        return thread
    for turn in turns:
        if not isinstance(turn, dict):
            continue
        items = turn.get("items")
        if not isinstance(items, list):
            continue
        for item in items:
            if not isinstance(item, dict) or item.get("type") != "userMessage":
                continue
            content = item.get("content")
            if not isinstance(content, list):
                continue
            for part in content:
                if not isinstance(part, dict) or part.get("type") not in {"localImage", "local_image"}:
                    continue
                raw_path = part.get("path")
                if not isinstance(raw_path, str) or not raw_path:
                    continue
                try:
                    image_path = Path(raw_path).expanduser().resolve()
                    in_remote_image_directory = image_path.is_relative_to(image_root)
                    is_codex_clipboard_image = (
                        image_path.parent == system_temp_root
                        and image_path.stem.startswith("codex-clipboard-")
                        and image_path.suffix.lower() in IMAGE_MEDIA_TYPES
                    )
                    if not in_remote_image_directory and not is_codex_clipboard_image:
                        continue
                    if in_remote_image_directory and is_expired_managed_message_image(image_path, image_root):
                        continue
                    if not image_path.is_file():
                        continue
                    if image_path.stat().st_size > MAX_IMAGE_BYTES:
                        continue
                    data = base64.b64encode(image_path.read_bytes()).decode("ascii")
                except (OSError, ValueError):
                    continue
                media_type = part.get("mediaType")
                if not isinstance(media_type, str) or media_type not in IMAGE_EXTENSIONS:
                    media_type = IMAGE_MEDIA_TYPES.get(image_path.suffix.lower())
                if media_type is None:
                    continue
                part["name"] = part.get("name") if isinstance(part.get("name"), str) else image_path.name
                part["mediaType"] = media_type
                part["data"] = data
    return thread


def enrich_user_message_item(item: dict[str, Any], image_directory: Path) -> dict[str, Any]:
    """Embed permitted local images in one live app-server user item."""
    item_type = item.get("type")
    if not isinstance(item_type, str) or item_type.replace("-", "").replace("_", "").lower() != "usermessage":
        return item
    wrapper = {"turns": [{"items": [{**item, "type": "userMessage"}]}]}
    enrich_thread_images(wrapper, image_directory)
    return wrapper["turns"][0]["items"][0]


def tail_thread_history(response: dict[str, Any], limit: int | None) -> dict[str, Any]:
    """Return a bounded first screen while retaining a full-history sync revision."""
    if limit is None:
        return response
    turns = response.get("turns")
    if not isinstance(turns, list):
        return response
    bounded_limit = max(1, min(limit, 100))
    if len(turns) <= bounded_limit:
        return response
    visible_turns = turns[-bounded_limit:]
    visible_ids = {turn.get("id") for turn in visible_turns if isinstance(turn, dict) and isinstance(turn.get("id"), str)}
    result = {**response, "turns": visible_turns, "historyPartial": True, "totalTurns": len(turns)}
    workspace_changes = response.get("devwispWorkspaceChanges")
    if not isinstance(workspace_changes, dict):
        workspace_changes = response.get("codexRemoteWorkspaceChanges")
    if isinstance(workspace_changes, dict):
        result["devwispWorkspaceChanges"] = {
            turn_id: changes for turn_id, changes in workspace_changes.items() if turn_id in visible_ids
        }
    return result


class PairingAuth:
    def __init__(self, state_path: Path | None = None) -> None:
        self.code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(8))
        configured_path = os.environ.get("DEVWISP_AUTH_FILE") or os.environ.get("CODE_REMOTE_AUTH_FILE")
        self.state_path = state_path or self._default_state_path()
        state_exists = self.state_path.is_file()
        self.token_hashes = self._load_token_hashes(self.state_path)
        if state_path is None and not configured_path and not state_exists:
            migrated_hashes: set[str] = set()
            for legacy_path in self._legacy_state_paths():
                if legacy_path.resolve() != self.state_path.resolve():
                    migrated_hashes.update(self._load_token_hashes(legacy_path))
            if migrated_hashes:
                self.token_hashes.update(migrated_hashes)
                self._save_token_hashes()
        self.failed_attempts = 0
        self.blocked_until = 0.0

    @staticmethod
    def _default_state_path() -> Path:
        configured_path = os.environ.get("DEVWISP_AUTH_FILE")
        if configured_path:
            return Path(configured_path).expanduser()
        if os.name == "nt":
            configured_home = os.environ.get("DEVWISP_HOME") or os.environ.get("CODE_REMOTE_HOME")
            if configured_home:
                remote_home = Path(configured_home).expanduser()
            else:
                local_app_data = os.environ.get("LOCALAPPDATA")
                legacy_home = Path(local_app_data) / "CodexRemote" if local_app_data else None
                new_home = Path(local_app_data) / "DevWisp" if local_app_data else None
                # Existing Windows installs keep their SQLite databases and
                # credentials in this directory. Reuse it instead of copying
                # live databases or silently starting with empty app state.
                if legacy_home and legacy_home.is_dir() and new_home and not new_home.exists():
                    remote_home = legacy_home
                else:
                    remote_home = new_home or Path.home() / ".devwisp"
            return remote_home / "trusted-devices.json"
        codex_home = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex")).expanduser()
        return codex_home / "devwisp" / "trusted-devices.json"

    @staticmethod
    def _legacy_state_paths() -> tuple[Path, ...]:
        project_root = Path(__file__).resolve().parents[2]
        codex_home = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex")).expanduser()
        paths = [
            project_root / ".codex-remote" / "trusted-devices-v2.json",
            project_root / ".codex-remote" / "trusted-devices.json",
            codex_home / "codex-remote" / "trusted-devices.json",
            Path.home() / ".codex-remote" / "trusted-devices.json",
        ]
        if os.name == "nt":
            legacy_home = os.environ.get("CODE_REMOTE_HOME")
            if legacy_home:
                paths.append(Path(legacy_home).expanduser() / "trusted-devices.json")
        local_app_data = os.environ.get("LOCALAPPDATA")
        if local_app_data:
            paths.append(Path(local_app_data) / "CodexRemote" / "trusted-devices.json")
        return tuple(dict.fromkeys(paths))

    @staticmethod
    def _token_hash(token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    @staticmethod
    def _load_token_hashes(state_path: Path) -> set[str]:
        try:
            raw_state = state_path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return set()
        except OSError as error:
            logger.warning("Could not read DevWisp trusted-device state: %s", error)
            return set()

        try:
            parsed_state = json.loads(raw_state)
        except json.JSONDecodeError:
            logger.warning("Ignoring malformed DevWisp trusted-device state")
            return set()
        if not isinstance(parsed_state, dict) or parsed_state.get("version") != 1:
            logger.warning("Ignoring unsupported DevWisp trusted-device state")
            return set()
        token_hashes = parsed_state.get("token_hashes")
        if not isinstance(token_hashes, list):
            return set()
        return {
            token_hash
            for token_hash in token_hashes
            if isinstance(token_hash, str)
            and len(token_hash) == 64
            and all(character in "0123456789abcdef" for character in token_hash)
        }

    def _save_token_hashes(self) -> None:
        try:
            self.state_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            if os.name == "nt":
                with self.state_path.open("w", encoding="utf-8") as state_file:
                    json.dump({"version": 1, "token_hashes": sorted(self.token_hashes)}, state_file)
                    state_file.write("\n")
                    state_file.flush()
                    os.fsync(state_file.fileno())
                os.chmod(self.state_path, 0o600)
                return
            descriptor, temporary_path = tempfile.mkstemp(
                prefix=f".{self.state_path.name}.", suffix=".tmp", dir=self.state_path.parent,
            )
            try:
                os.chmod(temporary_path, 0o600)
                with os.fdopen(descriptor, "w", encoding="utf-8") as state_file:
                    json.dump({"version": 1, "token_hashes": sorted(self.token_hashes)}, state_file)
                    state_file.write("\n")
                    state_file.flush()
                    os.fsync(state_file.fileno())
                os.replace(temporary_path, self.state_path)
                os.chmod(self.state_path, 0o600)
            except Exception:
                with suppress(FileNotFoundError):
                    os.unlink(temporary_path)
                raise
        except OSError as error:
            raise PairingStateError("无法安全保存受信任设备授权。") from error

    def pair(self, code: str) -> str | None:
        if time.monotonic() < self.blocked_until:
            return None
        if not hmac.compare_digest(normalize_pairing_code(code), self.code):
            self.failed_attempts += 1
            if self.failed_attempts >= PAIRING_MAX_FAILED_ATTEMPTS:
                self.failed_attempts = 0
                self.blocked_until = time.monotonic() + PAIRING_LOCKOUT_SECONDS
            return None
        self.failed_attempts = 0
        return self.issue_token()

    def issue_token(self) -> str:
        token = secrets.token_urlsafe(32)
        token_hash = self._token_hash(token)
        self.token_hashes.add(token_hash)
        try:
            self._save_token_hashes()
        except PairingStateError:
            self.token_hashes.discard(token_hash)
            raise
        return token

    def retry_after_seconds(self) -> int:
        return max(0, math.ceil(self.blocked_until - time.monotonic()))

    def accepts(self, token: str | None) -> bool:
        if not token:
            return False
        token_hash = self._token_hash(token)
        return any(hmac.compare_digest(token_hash, known_hash) for known_hash in self.token_hashes)

    def revoke(self, token: str) -> bool:
        token_hash = self._token_hash(token)
        if token_hash not in self.token_hashes:
            return False
        self.token_hashes.remove(token_hash)
        try:
            self._save_token_hashes()
        except PairingStateError:
            self.token_hashes.add(token_hash)
            raise
        return True


def create_app(
    workspace: Path | None = None, codex_command: str | None = None, *,
    native_gateway_url: str = "http://127.0.0.1:18766",
) -> FastAPI:
    project_root = Path(__file__).resolve().parents[2]
    configured_workspace = resolve_default_workspace(
        project_root,
        configured=workspace or (Path(os.environ["DEVWISP_WORKSPACE"]) if os.environ.get("DEVWISP_WORKSPACE") else None),
    )
    codex_executable = codex_command or os.environ.get("DEVWISP_COMMAND", "codex")
    claude_executable = os.environ.get("DEVWISP_CLAUDE_COMMAND", "claude")
    app_server = CodexAppServer(codex_executable, configured_workspace)
    migrate_legacy_state_directory(PairingAuth._default_state_path().parent)
    auth = PairingAuth()
    try:
        auth.state_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    except OSError as error:
        raise RuntimeError(f"无法准备 DevWisp 用户数据目录：{auth.state_path.parent}：{error}") from error
    state_path = Path(
        os.environ.get("DEVWISP_STATE_FILE")
        or os.environ.get("CODE_REMOTE_STATE_FILE")
        or str(auth.state_path.parent / "shared-state.sqlite3")
    ).expanduser()
    translation = TranslationService(auth.state_path.parent / "translation.json", codex_executable, claude_executable)
    mcp_approvals = MCPApprovalStore(auth.state_path.parent / "mcp-approvals.json")
    remove_retired_ssh_state(auth.state_path.parent, mcp_approvals)
    app_server.enable_mcp_approvals(mcp_approvals)
    ssh_mcp_settings = SshMcpSettingsStore(auth.state_path.parent)
    app_server.enable_ssh_mcp(ssh_mcp_settings)
    shared_state = SharedStateStore(state_path)
    claude_code = ClaudeCodeServer(
        claude_executable,
        configured_workspace,
        state_path.parent / "claude-code.sqlite3",
        app_server._emit,
    )
    deepseek = DeepSeekHarnessServer(configured_workspace, state_path.parent / "deepseek-harness.sqlite3", app_server._emit)
    antigravity = AntigravityServer(configured_workspace, state_path.parent / "antigravity.sqlite3", app_server._emit)
    local_usage = LocalUsageStore(state_path.parent / "chat-usage.sqlite3")
    web_tools_settings = WebToolsSettingsStore(auth.state_path.parent)
    web_tools = WebToolsService(web_tools_settings)
    async def record_web_tool_activity(event: dict[str, Any]) -> None:
        thread_id = event.get('threadId')
        if not isinstance(thread_id, str):
            return
        if is_claude_thread_id(thread_id):
            await claude_code.record_web_tool_activity(event)
        elif is_deepseek_thread_id(thread_id):
            await deepseek.record_web_tool_activity(event)
        elif is_antigravity_thread_id(thread_id):
            await antigravity.record_web_tool_activity(event)

    web_tools_broker = WebToolsBroker(web_tools, on_activity=record_web_tool_activity)
    app_server.web_tools = CodexWebTools(web_tools_broker, shared_state)
    claude_code.enable_web_tools(web_tools_broker)
    deepseek.enable_web_tools(web_tools_broker)
    antigravity.enable_web_tools(web_tools_broker)
    async def publish_local_usage(engine: str, thread_id: str) -> None:
        snapshot = await asyncio.to_thread(local_usage.query, engine=engine, thread_id=thread_id, limit=1)
        await app_server._emit({'type': 'notification', 'method': 'usage/local/updated', 'params': {
            'engine': engine, 'threadId': thread_id, 'revision': snapshot['revision'], 'totals': snapshot['totals'],
            'measuredAt': snapshot['measuredAt'], 'turn': next(iter(snapshot['turns']), None),
        }})

    local_usage.on_change = publish_local_usage
    app_server._usage_store = local_usage
    claude_code._usage_store = local_usage
    deepseek._usage_store = local_usage
    antigravity._usage_store = local_usage

    def local_engine(thread_id: str) -> ClaudeCodeServer:
        return antigravity if is_antigravity_thread_id(thread_id) else deepseek if is_deepseek_thread_id(thread_id) else claude_code

    def is_local_thread(thread_id: str) -> bool:
        return is_claude_thread_id(thread_id) or is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id)

    def validate_web_policy(thread_id: str, policy: WebToolsPolicy | dict | None, *,
                            preset: str | None = None, check_preset: bool = False) -> None:
        if enabled(policy) and thread_id.startswith('collaboration:'):
            raise HTTPException(status_code=422, detail='当前引擎暂不支持 DevWisp 共享网页工具。')
        if enabled(policy) and check_preset and is_deepseek_thread_id(thread_id):
            if reason := deepseek.web_tools_restriction(thread_id, preset):
                raise HTTPException(status_code=422, detail=reason)

    native_config = NativeEngineConfigStore(
        app_server._history_home / "config.toml",
        claude_code._native_home / "settings.json",
    )
    native_gateway = NativeEngineGateway(auth.state_path.parent, native_config, native_gateway_url)
    native_profiles = NativeEngineProfiles(auth.state_path.parent, native_config, native_gateway)
    native_connection_slots = asyncio.Semaphore(5)
    codex_config_reload_pending = False
    idempotent_requests = IdempotentRequestRegistry()
    image_directory = prepare_message_image_directory(auth.state_path.parent)
    image_storage_lock = threading.Lock()
    runtime_directory = Path(tempfile.mkdtemp(prefix="devwisp-runtime-", dir=auth.state_path.parent))
    pdf_attachments = PdfAttachmentStore(runtime_directory / "pdf-attachments")
    terminal_sessions: set[TerminalSession] = set()
    terminal_handoff = TerminalHandoffBroker(runtime_directory / "terminal.sock")
    app_server.enable_terminal_handoff(terminal_handoff)
    claude_code.enable_terminal_handoff(terminal_handoff)
    permission_broker = PermissionPromptBroker(runtime_directory / "permission.sock", app_server._emit)
    claude_code.enable_permission_prompt(permission_broker)
    antigravity.enable_permission_prompt(permission_broker)
    deepseek.enable_permission_prompt(permission_broker)
    deepseek.enable_terminal_handoff(terminal_handoff)
    deepseek.enable_ssh_mcp(ssh_mcp_settings)

    def claude_attachment_root(thread_id: str) -> Path:
        # Engine-prefixed IDs contain ':' on DeepSeek as well as Claude.
        # Never use an external ID directly as a Windows path component.
        session_id = hashlib.sha256(thread_id.encode("utf-8")).hexdigest()
        root = runtime_directory / "claude-attachments" / session_id
        root.mkdir(parents=True, exist_ok=True, mode=0o700)
        return root

    async def reap_tmux_terminal_sessions() -> None:
        while True:
            try:
                await terminal_handoff.refresh_enabled_sessions()
                protected_sessions = {
                    session.tmux_session_name
                    for session in terminal_sessions
                    if session.tmux_session_name is not None
                }
                protected_sessions.update(terminal_handoff.protected_session_names())
                await cleanup_tmux_sessions(protected_sessions)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Could not clean idle tmux terminal sessions")
            await asyncio.sleep(TMUX_CLEANUP_INTERVAL_SECONDS)

    async def reap_expired_message_images() -> None:
        while True:
            await asyncio.sleep(MESSAGE_IMAGE_CLEANUP_INTERVAL_SECONDS)
            try:
                deleted = await asyncio.to_thread(cleanup_expired_message_images, image_directory)
                if deleted:
                    logger.info("Removed %d expired chat image(s)", deleted)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Could not clean expired chat images")


    async def send_queued_turn(thread_id: str, payload: dict[str, Any], steer: bool) -> str | None:
        validate_web_policy(thread_id, payload.get('webTools'), preset=payload.get('deepseekAgentPreset'), check_preset=True)
        if thread_id.startswith('collaboration:'):
            raise CodexRuntimeError('群功能已移除，旧群消息不会发送。')
        images = [TurnImage(name=image["name"], media_type=image["mediaType"], data=image["data"]) for image in payload["images"]]
        pdf_ids = [document["sourceFileId"] for document in payload.get("documents", []) if document.get("sourceFileId")]
        if is_local_thread(thread_id):
            turn_directory, prompt, image_paths, attachment_paths = prepare_claude_turn_files(
                payload["requestText"], images, pdf_ids, pdf_attachments, claude_attachment_root(thread_id),
            )
            try:
                send_claude = local_engine(thread_id).steer_turn if steer else local_engine(thread_id).start_turn
                turn_id = await send_claude(
                    thread_id,
                    prompt,
                    display_prompt=payload["requestText"] or ("已附加图片" if images else "已附加文件"),
                    image_paths=image_paths,
                    attachment_paths=attachment_paths,
                    temporary_directory=turn_directory,
                    request_id=payload["id"],
                    web_tools=payload.get('webTools'),
                    model=payload.get("model") if is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id) else payload.get("claudeModel"),
                    effort=payload.get("effort") if is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id) else payload.get("claudeEffort"),
                    **({"deepseek_agent_preset": payload.get("deepseekAgentPreset"), "deepseek_team_enabled": payload.get("deepseekTeamEnabled"), "deepseek_permission_mode": payload.get("deepseekPermissionMode") or ({"never": "danger-full-access", "untrusted": "full-access-ask"}.get(payload.get("approvalPolicy"), "workspace-write"))} if is_deepseek_thread_id(thread_id) else {}),
                    permission_mode=("bypassPermissions" if payload.get("approvalPolicy") == "never" else "default") if is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id) else payload.get("claudePermissionMode"),
                )
            except Exception:
                if turn_directory is not None:
                    shutil.rmtree(turn_directory, ignore_errors=True)
                raise
            await app_server.notify_turn_delivery(thread_id, payload["id"], turn_id)
            return turn_id
        if steer:
            result = await deliver_codex_steer(thread_id, SteerRequest(
                prompt=payload["requestText"], images=images, pdf_attachments=pdf_ids, request_id=payload["id"],
                **({'web_tools': payload['webTools']} if 'webTools' in payload else {}),
            ))
        else:
            result = await deliver_codex_start(thread_id, TurnRequest(
                prompt=payload["requestText"], images=images, pdf_attachments=pdf_ids,
                model=payload.get("model"), effort=payload.get("effort"),
                approval_policy=payload.get("approvalPolicy"), request_id=payload["id"],
                **({'web_tools': payload['webTools']} if 'webTools' in payload else {}),
            ))
        return result.get("turn_id")

    shared_queue = SharedQueueService(shared_state, app_server, send_queued_turn, claude_code, translation.translate, deepseek=deepseek, antigravity=antigravity)
    workgroups = Workgroups(shared_queue)
    agent_database = shared_state.connection.execute("PRAGMA database_list").fetchone()[2]
    agent_providers = AgentProviders(shared_state.connection, (Path(agent_database).parent if agent_database else Path(workspace)) / "agent-credentials")
    workgroups.agent_providers = agent_providers
    workspace_download_tickets: dict[str, tuple[Path, str, float]] = {}

    def paused_thread_view(thread_id: str, thread: dict[str, Any]) -> dict[str, Any]:
        if is_local_thread(thread_id) or not shared_state.is_paused(thread_id):
            return thread
        status = thread.get("status")
        status_type = status.get("type") if isinstance(status, dict) else None
        active_statuses = {"active", "inProgress", "running", "started"}
        turns = thread.get("turns") if isinstance(thread.get("turns"), list) else []
        latest = turns[-1] if turns and isinstance(turns[-1], dict) else None
        latest_status = latest.get("status") if isinstance(latest, dict) else None
        if status_type not in active_statuses and latest_status not in active_statuses:
            return thread
        result = {**thread, "status": {"type": "interrupted"}}
        if latest_status in active_statuses:
            completed_at = latest.get("completedAt") or thread.get("updatedAt") or latest.get("startedAt")
            updated_latest = {**latest, "status": "interrupted"}
            if completed_at is not None:
                updated_latest["completedAt"] = completed_at
            result["turns"] = [*turns[:-1], updated_latest]
        return result

    async def thread_workspace_for_turn(thread_id: str) -> Path:
        bound_cwd = shared_state.thread_workspace(thread_id)
        if bound_cwd:
            try:
                return workspace_base_for_cwd(app_server.workspace, bound_cwd)
            except HTTPException as error:
                raise CodexRuntimeError(f"聊天绑定的工作目录不可用：{error.detail}") from error
        thread = await app_server.read_thread(thread_id, include_turns=False)
        try:
            return workspace_base_for_cwd(app_server.workspace, thread.get("cwd"))
        except HTTPException as error:
            raise CodexRuntimeError(f"聊天工作目录不可用：{error.detail}") from error

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        print(f"\nDevWisp 配对码：{auth.code}\n", flush=True)
        try:
            if remove_legacy_permission_hook(claude_code._native_home):
                logger.info("Removed DevWisp's obsolete global Claude permission hook")
        except PermissionPromptError:
            logger.exception("Could not remove the obsolete global Claude permission hook")
        await web_tools_broker.start()
        await terminal_handoff.start()
        await permission_broker.start()
        try:
            deleted = await asyncio.to_thread(cleanup_expired_message_images, image_directory)
            if deleted:
                logger.info("Removed %d expired chat image(s) at startup", deleted)
        except Exception:
            logger.exception("Could not clean expired chat images at startup")
        history_watcher = asyncio.create_task(watch_codex_history(app_server))
        claude_history_watcher = asyncio.create_task(watch_claude_history(claude_code))
        claude_code.schedule_native_refresh()
        image_reaper = asyncio.create_task(reap_expired_message_images())
        terminal_reaper = asyncio.create_task(reap_tmux_terminal_sessions())
        shared_queue.start()
        await workgroups.start()
        await agent_providers.start()
        await workbench.start(app_server)
        await watchdog_bridge.start()
        try:
            yield
        finally:
            await watchdog_bridge.close()
            image_reaper.cancel()
            with suppress(asyncio.CancelledError):
                await image_reaper
            terminal_reaper.cancel()
            with suppress(asyncio.CancelledError):
                await terminal_reaper
            await workbench.close()
            await workgroups.close()
            await agent_providers.close()
            await shared_queue.close()
            await antigravity.close()
            await deepseek.close()
            await claude_code.close()
            await web_tools_broker.close()
            for terminal_session in tuple(terminal_sessions):
                await terminal_session.close()
            history_watcher.cancel()
            with suppress(asyncio.CancelledError):
                await history_watcher
            claude_history_watcher.cancel()
            with suppress(asyncio.CancelledError):
                await claude_history_watcher
            await app_server.close()
            await terminal_handoff.close()
            await permission_broker.close()
            local_usage.close()
            shared_state.close()
            shutil.rmtree(runtime_directory, ignore_errors=True)

    try:
        application_version = json.loads((Path(__file__).resolve().parents[2] / 'package.json').read_text())['version']
    except (OSError, ValueError, KeyError):
        application_version = '0.161.0-dev.1'
    app = FastAPI(title="DevWisp", version=application_version, lifespan=lifespan)
    install_pairing_links(app, auth)

    @app.exception_handler(PairingStateError)
    async def pairing_state_error(_request: Request, error: PairingStateError):
        return JSONResponse({"detail": str(error)}, status_code=500)
    app.state.codex = app_server
    app.state.claude_code = claude_code
    app.state.deepseek = deepseek
    app.state.antigravity = antigravity
    app.state.local_usage = local_usage
    app.state.auth = auth
    app.state.idempotent_requests = idempotent_requests
    app.state.pdf_attachments = pdf_attachments
    app.state.message_image_directory = image_directory
    app.state.shared_state = shared_state
    app.state.project_addresses = install_project_addresses(app, shared_state.connection)
    app.state.shared_queue = shared_queue
    app.state.workgroups = workgroups
    app.include_router(workgroup_router(workgroups))
    app.state.agent_providers = agent_providers
    app.include_router(agent_provider_router(agent_providers))

    @app.exception_handler(AgentError)
    async def agent_error(_request: Request, error: AgentError):
        return JSONResponse({"error": {"code": error.code, "message": str(error), "retryable": error.retryable}},
                            status_code=error.status, headers={"Cache-Control": "no-store"})
    app.state.mcp_approvals = mcp_approvals
    app.state.ssh_mcp_settings = ssh_mcp_settings
    app.state.terminal_handoff = terminal_handoff
    app.state.permission_broker = permission_broker
    app.state.translation = translation
    app.state.native_config = native_config
    app.state.native_profiles = native_profiles
    app.state.native_gateway = native_gateway
    app.state.web_tools_settings = web_tools_settings
    app.state.web_tools = web_tools
    app.state.web_tools_broker = web_tools_broker
    install_web_tools(app, app.state.web_tools_settings, app.state.web_tools)
    browser_history_sync = BrowserHistorySync()
    history_downloads = HistoryDownloads()
    app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[],
        allow_origin_regex=r"^http://(127\.0\.0\.1|localhost):\d+$",
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        if request.url.path.startswith('/api/v1/pair'):
            return JSONResponse({"detail": "配对凭证无效，请重新扫码或输入配对码。"}, status_code=422)
        if request.url.path.startswith(("/api/v1/native-config/", "/api/v1/codex/usage/", "/api/v1/deepseek/", "/api/v1/web-tools/")):
            # Pydantic's default error body can echo the submitted API key.
            return JSONResponse({"detail": "配置字段无效或缺失，请检查填写内容后重试。"}, status_code=422)
        return await request_validation_exception_handler(request, error)

    @app.middleware("http")
    async def require_pairing(request: Request, call_next):
        ticket_download = request.method == "GET" and request.url.path.startswith("/api/v1/codex/workspace/download/")
        preview_resource = request.url.path.startswith("/api/v1/preview/content/") and request.method in {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"}
        if request.url.path.startswith("/api/v1/") and request.url.path not in {"/api/v1/pair", "/api/v1/pair/qr"} and not ticket_download and not preview_resource:
            authorization = request.headers.get("authorization", "")
            token = authorization.removeprefix("Bearer ").strip()
            if not auth.accepts(token):
                return JSONResponse({"detail": "需要配对码"}, status_code=status.HTTP_401_UNAUTHORIZED)
        if request.url.path.startswith('/api/v1/collaboration/'):
            return JSONResponse({'detail': '群功能已移除，原成员会话仍可单独使用。'}, status_code=410)
        retired = re.fullmatch(r'/api/v1/codex/(?:threads|queue|terminal/handoff)/(collaboration:[^/]+)(?:/.*)?', request.url.path)
        if retired:
            return JSONResponse({'detail': '群功能已移除，旧群消息不会发送。'}, status_code=410)
        response = await call_next(request)
        if request.url.path.startswith(("/api/v1/pair", "/api/v1/native-config/", "/api/v1/codex/usage/", "/api/v1/deepseek/", "/api/v1/web-tools/")):
            response.headers["Cache-Control"] = "private, no-store"
            response.headers["Pragma"] = "no-cache"
        return response

    async def run_idempotent_request(
        operation: str,
        resource_id: str,
        request_id: str | None,
        body: BaseModel,
        callback: Callable[[], Awaitable[dict[str, Any]]],
    ) -> dict[str, Any]:
        if request_id is None:
            return await callback()
        try:
            return await idempotent_requests.run(
                operation,
                resource_id,
                request_id,
                request_fingerprint(body),
                callback,
            )
        except IdempotencyConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ready"}

    @app.post("/native-api/{engine}/{connection_id}/v1/{endpoint:path}")
    async def native_api_gateway(engine: Literal["codex", "claude"], connection_id: str, endpoint: str, request: Request):
        return await native_gateway.handle(engine, connection_id, endpoint, request)

    async def apply_codex_config() -> dict[str, Any]:
        nonlocal codex_config_reload_pending
        try:
            result = await app_server.reload_config_if_idle()
        except CodexRuntimeError:
            codex_config_reload_pending = True
            return {"applyStatus": "failed", "reloadPending": True}
        codex_config_reload_pending = result == "busy"
        return {
            "applyStatus": "pending" if result == "busy" else result,
            "reloadPending": codex_config_reload_pending,
        }

    @app.get("/api/v1/native-config/{engine}")
    async def read_native_config(engine: Literal["codex", "claude"]) -> dict[str, Any]:
        try:
            result = await asyncio.to_thread(native_profiles.read, engine)
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error
        return {**result, "reloadPending": codex_config_reload_pending if engine == "codex" else False}

    @app.post("/api/v1/native-config/{engine}/profiles")
    async def save_native_profile(engine: Literal["codex", "claude"], body: NativeEngineProfileRequest) -> dict[str, Any]:
        nonlocal codex_config_reload_pending
        try:
            result = await asyncio.to_thread(
                native_profiles.save, engine, body.model_dump(), body.expectedRevision,
                apply=body.apply, expected_native=body.expectedNativeRevision,
            )
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=409 if error.conflict else 400, detail=str(error)) from error
        applied = result["applied"]
        if result.get("applyError"):
            apply_result = {"applyStatus": "failed"}
        elif not applied:
            apply_result = {"applyStatus": "saved"}
        elif engine == "claude":
            apply_result = {"applyStatus": "next_turn"}
        else:
            codex_config_reload_pending = codex_config_reload_pending or result["changed"]
            apply_result = await apply_codex_config() if codex_config_reload_pending else {"applyStatus": "unchanged"}
        pending = codex_config_reload_pending if engine == "codex" else False
        result["config"]["reloadPending"] = pending
        if applied:
            await app_server._emit({"type": "notification", "method": "nativeConfig/changed", "params": {"engine": engine, "model": result["config"]["model"]}})
        return {**result, **apply_result, "reloadPending": pending}

    @app.delete("/api/v1/native-config/{engine}/profiles/{profile_id}")
    async def delete_native_profile(engine: Literal["codex", "claude"], profile_id: str, body: NativeEngineProfileDeleteRequest) -> dict[str, Any]:
        try:
            result = await asyncio.to_thread(native_profiles.delete, engine, profile_id, body.expectedRevision)
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=409 if error.conflict else 400, detail=str(error)) from error
        return {**result, "reloadPending": codex_config_reload_pending if engine == "codex" else False}

    @app.post("/api/v1/native-config/{engine}/test")
    async def test_native_profile(engine: Literal["codex", "claude"], body: NativeEngineProfileRequest) -> dict[str, Any]:
        try:
            draft = await asyncio.to_thread(native_profiles.connection_draft, engine, body.model_dump(), body.expectedRevision)
            return await asyncio.wait_for(check_native_connection(draft, native_connection_slots), timeout=45)
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=409 if error.conflict else 400, detail=str(error)) from error
        except TimeoutError:
            raise HTTPException(status_code=504, detail="连通性测试超时，请稍后重试。") from None

    @app.get("/api/v1/claude/models")
    async def list_claude_models() -> list[dict[str, str]]:
        try:
            return await asyncio.to_thread(native_config.claude_model_options)
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error

    @app.post("/api/v1/native-config/{engine}")
    async def save_native_config(engine: Literal["codex", "claude"], body: NativeEngineConfigSaveRequest) -> dict[str, Any]:
        nonlocal codex_config_reload_pending
        try:
            result = await asyncio.to_thread(
                native_config.save, engine, body.baseUrl, body.apiKey, body.authMode, body.expectedRevision,
            )
        except NativeEngineConfigError as error:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT if error.conflict else status.HTTP_400_BAD_REQUEST,
                detail=str(error),
            ) from error
        if engine == "claude":
            return {**result, "applyStatus": "next_turn", "reloadPending": False}
        if result["changed"]:
            codex_config_reload_pending = True
        if not codex_config_reload_pending:
            return {**result, "applyStatus": "unchanged", "reloadPending": False}
        return {**result, **await apply_codex_config()}

    @app.post("/api/v1/native-config/codex/reload")
    async def reload_native_codex_config() -> dict[str, Any]:
        return await apply_codex_config()

    @app.get("/api/v1/codex/translation/config")
    async def translation_config() -> dict[str, Any]:
        return translation.public_settings()

    @app.post("/api/v1/codex/translation/config/{provider}")
    async def update_translation_config(provider: str, body: TranslationConfigRequest) -> dict[str, Any]:
        try:
            return translation.update(provider, body.model_dump(exclude_unset=True))
        except TranslationError as error:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error

    @app.post("/api/v1/codex/translation/config/{provider}/profiles")
    async def create_translation_profile(provider: str, body: TranslationCreateProfileRequest) -> dict[str, Any]:
        try:
            return translation.create_profile(provider, body.copyFrom)
        except TranslationError as error:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error

    @app.patch("/api/v1/codex/translation/config/{provider}/profiles/{profile_id}")
    async def update_translation_profile(provider: str, profile_id: str, body: TranslationConfigRequest) -> dict[str, Any]:
        try:
            return translation.update(provider, body.model_dump(exclude_unset=True), profile_id)
        except TranslationError as error:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error

    @app.post("/api/v1/codex/translation/config/{provider}/profiles/{profile_id}/move")
    async def move_translation_profile(provider: str, profile_id: str, body: TranslationMoveProfileRequest) -> dict[str, Any]:
        data = body.model_dump(exclude_unset=True)
        target_provider = data.pop("targetProvider")
        try:
            return translation.move_profile(provider, profile_id, target_provider, data)
        except TranslationError as error:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error

    @app.delete("/api/v1/codex/translation/config/{provider}/profiles/{profile_id}")
    async def delete_translation_profile(provider: str, profile_id: str) -> dict[str, Any]:
        try:
            return translation.delete_profile(provider, profile_id)
        except TranslationError as error:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error

    @app.post("/api/v1/codex/translation/config/{provider}/check")
    async def check_translation_connection(provider: str, body: TranslationConfigRequest) -> dict[str, Any]:
        try:
            return {"sample": await translation.check_connection(provider, body.model_dump(exclude_unset=True))}
        except TranslationError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error

    @app.post("/api/v1/codex/translation/config/{provider}/profiles/{profile_id}/check")
    async def check_translation_profile(provider: str, profile_id: str, body: TranslationConfigRequest) -> dict[str, Any]:
        try:
            return {"sample": await translation.check_connection(provider, body.model_dump(exclude_unset=True), profile_id)}
        except TranslationError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error

    @app.post("/api/v1/codex/translation")
    async def translate_text(body: TranslationRequest) -> dict[str, str]:
        try:
            return {"text": await translation.translate(body.provider, body.source, body.target, body.style, body.text, body.profileId)}
        except TranslationError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error

    @app.get("/api/v1/codex/permissions")
    async def pending_claude_permissions() -> JSONResponse:
        return JSONResponse(
            {"requests": permission_broker.pending_requests()},
            headers={"Cache-Control": "no-store"},
        )

    @app.post("/api/v1/codex/threads/{thread_id}/permission/{permission_id}")
    async def decide_permission(thread_id: str, permission_id: str, body: PermissionDecisionRequest) -> dict[str, bool]:
        try:
            await permission_broker.respond(permission_id, thread_id, body.allow)
        except PermissionPromptError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        return {"decided": True}

    @app.get("/api/v1/codex/usage/local")
    async def local_chat_usage(
        since: int = Query(default=0, ge=0, le=2**53 - 1),
        until: int | None = Query(default=None, ge=0, le=2**53 - 1),
        engine: Literal['', 'codex', 'claude-code', 'deepseek-harness', 'antigravity'] = '',
        model: str = Query(default='', max_length=300),
        thread_id: str = Query(default='', max_length=300),
        offset_minutes: int = Query(default=0, ge=-840, le=840),
        offset: int = Query(default=0, ge=0, le=10_000_000),
        limit: int = Query(default=30, ge=1, le=100),
    ) -> dict[str, Any]:
        if until is not None and until < since:
            raise HTTPException(status_code=422, detail='结束时间不能早于开始时间。')
        return await asyncio.to_thread(local_usage.query, since=since, until=until, engine=engine,
                                      model=model, thread_id=thread_id, offset_minutes=offset_minutes, offset=offset, limit=limit)

    @app.post("/api/v1/codex/usage/codex-proxy/{kind}")
    async def codex_proxy_usage(kind: Literal["summary", "history", "client-keys"], body: CodexProxyUsageRequest) -> dict[str, Any]:
        try:
            return await asyncio.to_thread(fetch_codex_proxy_usage, body.baseUrl, body.apiKey, kind, body.hours)
        except CodexProxyUsageError as error:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(error)) from error

    @app.post("/api/v1/codex/usage/new-api")
    async def new_api_usage(body: NewAPIUsageRequest) -> dict[str, Any]:
        try:
            return await asyncio.to_thread(fetch_new_api_usage, body.baseUrl, body.accessToken, body.startTimestamp, body.endTimestamp, body.userId)
        except NewAPIUsageError as error:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(error)) from error

    @app.post("/api/v1/pair")
    async def pair(request: PairRequest) -> dict[str, str]:
        try:
            token = auth.pair(request.code)
        except PairingStateError as error:
            raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(error)) from error
        if token is None:
            retry_after = auth.retry_after_seconds()
            if retry_after > 0:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="配对尝试次数已达上限，配对已暂停",
                    headers={"Retry-After": str(retry_after)},
                )
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="配对码错误")
        return {"token": token}

    @app.post("/api/v1/unpair")
    async def unpair(request: Request) -> dict[str, bool]:
        token = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
        try:
            auth.revoke(token)
        except PairingStateError as error:
            raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(error)) from error
        return {"unpaired": True}

    @app.get("/api/v1/codex/status")
    async def codex_status() -> dict[str, Any]:
        runtime_status = app_server.status()
        if not runtime_status["available"]:
            runtime_status["error"] = f"找不到 Codex CLI：{app_server.command}"
        return runtime_status

    @app.get("/api/v1/antigravity/status")
    async def antigravity_status() -> JSONResponse:
        return JSONResponse(await antigravity.check(), headers={"Cache-Control": "no-store"})

    @app.post("/api/v1/antigravity/check")
    async def antigravity_check() -> JSONResponse:
        return JSONResponse(await antigravity.check(force=True), headers={"Cache-Control": "no-store"})

    @app.get("/api/v1/antigravity/quota")
    async def antigravity_quota() -> JSONResponse:
        return JSONResponse(await antigravity.quota.get(), headers={"Cache-Control": "no-store"})

    @app.post("/api/v1/antigravity/quota/refresh")
    async def antigravity_quota_refresh() -> JSONResponse:
        return JSONResponse(await antigravity.quota.get(force=True), headers={"Cache-Control": "no-store"})

    @app.get("/api/v1/deepseek/status")
    async def deepseek_status() -> JSONResponse:
        return JSONResponse(deepseek.status(), headers={"Cache-Control": "no-store"})

    @app.post('/api/v1/deepseek/native/import')
    async def import_harness_native() -> dict[str, Any]:
        try:
            return await deepseek.import_native()
        except (ClaudeCodeError, OSError, TimeoutError):
            raise HTTPException(status_code=400, detail='原生会话发现失败，请检查 Harness 数据目录和 Node.js 版本。') from None

    @app.post('/api/v1/deepseek/native/publish-provider')
    async def publish_harness_provider() -> dict[str, Any]:
        try:
            return deepseek.publish_desktop_provider()
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=409 if error.conflict else 400, detail=str(error)) from None

    @app.get('/api/v1/deepseek/native/{thread_id}')
    async def harness_bridge_status(thread_id: str) -> dict[str, Any]:
        try:
            return deepseek.bridge_status(thread_id)
        except ClaudeCodeError as error:
            raise HTTPException(status_code=404, detail=str(error)) from None

    @app.post('/api/v1/deepseek/native/{thread_id}/publish')
    async def publish_harness_session(thread_id: str) -> dict[str, Any]:
        from .harness_desktop import register_session
        try:
            async with shared_queue.delivery_lock(thread_id):
                state = deepseek.bridge_status(thread_id)
                if not state['handedOff'] or state['running'] or not state['nativeExists'] or shared_state.queue(thread_id):
                    raise HTTPException(status_code=409, detail='请先完成发送、处理队列并交还会话，再发布到桌面。')
                return register_session(deepseek.home, state['sessionId'], state['workspace'])
        except (NativeEngineConfigError, ClaudeCodeError) as error:
            raise HTTPException(status_code=409, detail=str(error)) from None

    @app.post('/api/v1/deepseek/native/{thread_id}')
    async def harness_bridge_change(thread_id: str, body: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(body.get('handedOff'), bool):
            raise HTTPException(status_code=400, detail='请指定会话交还状态。')
        try:
            async with shared_queue.delivery_lock(thread_id):
                if shared_state.queue(thread_id):
                    raise HTTPException(status_code=409, detail='请先处理排队消息，再切换会话持有端。')
                return await deepseek.handoff_native(thread_id, body['handedOff'])
        except ClaudeCodeError as error:
            raise HTTPException(status_code=409, detail=str(error)) from None

    @app.get("/api/v1/deepseek/runtime")
    async def deepseek_runtime_status() -> dict[str, Any]:
        return deepseek.setup.status()

    @app.post("/api/v1/deepseek/runtime/{operation}")
    async def deepseek_runtime_operation(operation: str) -> dict[str, Any]:
        if operation not in {'install', 'check'}:
            raise HTTPException(status_code=400, detail='不支持的运行组件操作。')
        if operation == 'install' and deepseek._tasks:
            raise HTTPException(status_code=409, detail='DeepSeek 仍有任务运行，请等待结束后修复安装。')
        return deepseek.setup.start(operation)

    @app.put("/api/v1/deepseek/runtime")
    async def deepseek_runtime_save(body: dict[str, Any]) -> dict[str, Any]:
        executable = body.get('executable', '')
        if not isinstance(executable, str) or len(executable) > 4096:
            raise HTTPException(status_code=400, detail='程序路径无效。')
        try:
            return await deepseek.setup.save(executable)
        except (OSError, ValueError, TimeoutError) as error:
            raise HTTPException(status_code=400, detail=str(error) if isinstance(error, ValueError) else '运行组件检查失败，请检查程序路径与权限。') from None

    @app.put("/api/v1/deepseek/settings")
    async def save_deepseek_settings(body: DeepSeekSettingsRequest) -> JSONResponse:
        try:
            result = deepseek.save_settings(body.model, body.base_url, body.api_key, body.clear_key, body.protocol)
        except ClaudeCodeError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        except OSError as error:
            raise HTTPException(status_code=400, detail="DeepSeek 配置保存失败，请检查地址、模型和数据目录权限。") from error
        await app_server._emit({"type": "deepseek.config.changed"})
        return JSONResponse(result, headers={"Cache-Control": "no-store"})

    @app.get("/api/v1/deepseek/questions")
    async def deepseek_questions() -> dict[str, Any]:
        return {"requests": deepseek.questions.requests()}

    @app.get("/api/v1/questions")
    async def agent_questions() -> dict[str, Any]:
        return {"requests": deepseek.questions.requests() + antigravity.questions.requests()}

    @app.post("/api/v1/questions/{thread_id}/{question_id}")
    async def answer_agent_question(thread_id: str, question_id: str, body: dict[str, Any]) -> dict[str, bool]:
        try:
            if not (is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id)):
                raise ClaudeCodeError('该对话不支持此问题，请刷新后重试。')
            local_engine(thread_id).questions.respond(thread_id, question_id, body)
        except ClaudeCodeError as error:
            raise HTTPException(status_code=409, detail=str(error)) from None
        return {"answered": True}

    @app.post("/api/v1/deepseek/threads/{thread_id}/questions/{question_id}")
    async def answer_deepseek_question(thread_id: str, question_id: str, body: dict[str, Any]) -> dict[str, bool]:
        try:
            deepseek.questions.respond(thread_id, question_id, body)
        except ClaudeCodeError as error:
            raise HTTPException(status_code=409, detail=str(error)) from None
        return {"answered": True}

    @app.get("/api/v1/deepseek/profiles")
    async def deepseek_profiles() -> dict[str, Any]:
        try:
            return deepseek.profiles()
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=400, detail=str(error)) from None

    @app.post("/api/v1/deepseek/profiles")
    async def save_deepseek_profile(body: DeepSeekProfileRequest) -> dict[str, Any]:
        try:
            result = deepseek.save_profile(body.model_dump())
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=409 if error.conflict else 400, detail=str(error)) from None
        if result['applied']:
            await app_server._emit({"type": "deepseek.config.changed"})
        return result

    @app.delete("/api/v1/deepseek/profiles/{profile_id}")
    async def delete_deepseek_profile(profile_id: str, body: NativeEngineProfileDeleteRequest) -> dict[str, Any]:
        try:
            return deepseek.delete_profile(profile_id, body.expectedRevision)
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=409 if error.conflict else 400, detail=str(error)) from None

    @app.post("/api/v1/deepseek/test")
    async def test_deepseek_profile(body: DeepSeekProfileRequest) -> dict[str, Any]:
        try:
            draft = deepseek.connection_draft(body.model_dump())
            if deepseek.setup.status()['busy']:
                raise HTTPException(status_code=409, detail='运行组件正在安装或检查，请稍后测试。')
            try:
                await deepseek.setup.check()
            except (OSError, ValueError, TimeoutError):
                raise HTTPException(status_code=400, detail='Harness 启动检查未通过，请先在运行组件中安装或修复。') from None
            timeout = max(45, ((len(draft['models']) + 4) // 5) * 20 + 5)
            return await asyncio.wait_for(check_native_connection(draft, native_connection_slots), timeout=timeout)
        except NativeEngineConfigError as error:
            raise HTTPException(status_code=409 if error.conflict else 400, detail=str(error)) from None
        except TimeoutError:
            raise HTTPException(status_code=504, detail="连通性测试超时，请稍后重试。") from None

    @app.get("/api/v1/claude/status")
    async def claude_status() -> dict[str, Any]:
        return claude_code.status()

    @app.get("/api/v1/mcp/approvals")
    async def list_mcp_approvals() -> dict[str, Any]:
        try:
            return {"approvals": mcp_approvals.list()}
        except MCPApprovalError as error:
            raise HTTPException(status_code=500, detail=str(error)) from error

    @app.get("/api/v1/ssh-mcp/settings")
    async def get_ssh_mcp_settings() -> dict[str, Any]:
        try:
            return ssh_mcp_settings.status()
        except SshMcpSettingsError as error:
            raise HTTPException(status_code=500, detail=str(error)) from error

    @app.put("/api/v1/ssh-mcp/settings")
    async def save_ssh_mcp_settings(body: SshMcpSettingsRequest) -> dict[str, Any]:
        profiles = [profile.model_dump(exclude_none=True, exclude={"password"}) for profile in body.profiles]
        passwords = {
            profile.name: profile.password.get_secret_value()
            for profile in body.profiles
            if profile.password is not None and profile.password.get_secret_value()
        }
        if any("\x00" in password or len(password) > 4_096 for password in passwords.values()):
            raise HTTPException(status_code=422, detail="SSH 密码格式无效。")
        if any(profile["auth"] == "key" and not profile.get("keyRef") for profile in profiles):
            raise HTTPException(status_code=422, detail="使用私钥认证时，请填写 DevWisp 主机上的私钥文件路径。")
        try:
            return ssh_mcp_settings.save(profiles, passwords)
        except SshMcpSettingsError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error

    @app.delete("/api/v1/ssh-mcp/profiles/{profile_name}")
    async def remove_ssh_mcp_profile(profile_name: str) -> dict[str, Any]:
        try:
            return ssh_mcp_settings.remove(profile_name)
        except SshMcpSettingsError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error

    @app.delete("/api/v1/mcp/approvals/{grant_id}")
    async def revoke_mcp_approval(grant_id: str) -> dict[str, bool]:
        try:
            mcp_approvals.revoke(grant_id)
            return {"deleted": True}
        except MCPApprovalNotFoundError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except MCPApprovalError as error:
            raise HTTPException(status_code=500, detail=str(error)) from error

    @app.get("/api/v1/codex/workspace/tree")
    async def workspace_tree(cwd: str | None = None, path: str = "", offset: int = 0) -> dict[str, Any]:
        base = workspace_base_for_cwd(app_server.workspace, cwd)
        return workspace_directory_tree(base, path, offset)

    @app.get("/api/v1/codex/workspace/file")
    async def workspace_file(cwd: str | None = None, path: str = "") -> dict[str, str | int | bool]:
        base = workspace_base_for_cwd(app_server.workspace, cwd)
        return workspace_file_preview(base, path)

    @app.post("/api/v1/codex/workspace/search")
    async def search_workspace_files(body: WorkspaceSearchRequest, request: Request) -> Any:
        base = workspace_base_for_cwd(app_server.workspace, body.cwd)
        if "application/x-ndjson" in request.headers.get("accept", ""):
            return workspace_operation_stream(search_workspace, base, body.query, body.matchCase)
        return await asyncio.to_thread(search_workspace, base, body.query, body.matchCase)

    @app.post("/api/v1/codex/workspace/replace")
    async def replace_workspace_files(body: WorkspaceReplaceRequest, request: Request) -> Any:
        base = workspace_base_for_cwd(app_server.workspace, body.cwd)
        if body.allMatches:
            if body.files:
                raise HTTPException(400, "全部替换请求不能同时指定文件列表。")
            operation, arguments = replace_workspace_all, (base, body.query, body.replacement, body.matchCase)
            if "application/x-ndjson" in request.headers.get("accept", ""):
                return workspace_operation_stream(operation, *arguments)
            return await asyncio.to_thread(operation, *arguments)
        if not body.files:
            raise HTTPException(400, "请指定要替换的文件。")
        arguments = (base, body.query, body.replacement, body.matchCase, [entry.model_dump() for entry in body.files])
        if "application/x-ndjson" in request.headers.get("accept", ""):
            return workspace_operation_stream(replace_workspace, *arguments)
        return await asyncio.to_thread(replace_workspace, *arguments)

    @app.post("/api/v1/codex/workspace/download")
    async def prepare_workspace_download(body: WorkspaceFileDownloadRequest) -> dict[str, str]:
        base = workspace_base_for_cwd(app_server.workspace, body.cwd)
        workspace_download_path(base, body.path)
        now = time.monotonic()
        for ticket, (_, _, expires_at) in tuple(workspace_download_tickets.items()):
            if expires_at <= now:
                workspace_download_tickets.pop(ticket, None)
        while len(workspace_download_tickets) >= MAX_WORKSPACE_DOWNLOAD_TICKETS:
            workspace_download_tickets.pop(next(iter(workspace_download_tickets)))
        ticket = secrets.token_urlsafe(32)
        workspace_download_tickets[ticket] = (base, body.path, now + WORKSPACE_DOWNLOAD_TICKET_TTL_SECONDS)
        return {"url": f"/api/v1/codex/workspace/download/{ticket}"}

    @app.get("/api/v1/codex/workspace/download/{ticket}")
    async def download_workspace_file(ticket: str) -> FileResponse:
        entry = workspace_download_tickets.pop(ticket, None)
        if entry is None or entry[2] <= time.monotonic():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="下载链接已失效，请重新选择文件下载")
        base, relative_path, _ = entry
        candidate = workspace_download_path(base, relative_path)
        return FileResponse(
            candidate,
            filename=candidate.name,
            media_type="application/octet-stream",
            content_disposition_type="attachment",
            # Keep large files in their original form; GZipMiddleware skips responses with Content-Encoding.
            headers={
                "Cache-Control": "no-store",
                "Content-Encoding": "identity",
                "Referrer-Policy": "no-referrer",
                "X-Content-Type-Options": "nosniff",
            },
        )

    @app.get("/api/v1/codex/workspace/image")
    async def workspace_image(cwd: str | None = None, path: str = "") -> dict[str, str | int | bool]:
        base = workspace_base_for_cwd(app_server.workspace, cwd)
        return workspace_image_preview(base, path, image_directory)

    @app.get("/api/v1/codex/threads/{thread_id}/viewed-image")
    async def codex_viewed_image(thread_id: str, path: str = "") -> dict[str, str | int]:
        if is_local_thread(thread_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="找不到 Codex 会话")
        try:
            thread = await app_server.read_thread(thread_id)
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error
        is_absolute = path.startswith(("/", "\\")) or (len(path) > 1 and path[1] == ":")
        if is_absolute:
            base = app_server.workspace
        else:
            cwd = shared_state.thread_workspace(thread_id) or thread.get("cwd")
            base = workspace_base_for_cwd(app_server.workspace, cwd)
        return codex_viewed_image_preview(base, path, thread, image_directory)

    @app.post("/api/v1/codex/workspace/file")
    async def save_workspace_file(request: WorkspaceFileSaveRequest) -> dict[str, str | int | bool]:
        base = workspace_base_for_cwd(app_server.workspace, request.cwd)
        return workspace_file_save(base, request.path, request.content, request.revision)

    @app.post("/api/v1/codex/workspace/entries")
    async def create_workspace_entry(request: WorkspaceEntryCreateRequest) -> dict[str, Any]:
        base = workspace_base_for_cwd(app_server.workspace, request.cwd)
        return workspace_create_entry(base, request.path, request.kind)

    @app.patch("/api/v1/codex/workspace/entry")
    async def rename_workspace_entry(request: WorkspaceEntryRenameRequest) -> dict[str, Any]:
        base = workspace_base_for_cwd(app_server.workspace, request.cwd)
        return workspace_rename_entry(base, request.path, request.name)

    @app.post("/api/v1/codex/workspace/delete")
    async def delete_workspace_entries(request: WorkspaceEntriesDeleteRequest) -> dict[str, Any]:
        base = workspace_base_for_cwd(app_server.workspace, request.cwd)
        return workspace_delete_entries(base, request.paths)

    @app.post("/api/v1/codex/workspace/paste")
    async def paste_workspace_entries(request: WorkspaceEntriesPasteRequest) -> dict[str, Any]:
        base = workspace_base_for_cwd(app_server.workspace, request.cwd)
        return workspace_paste_entries(base, request.paths, request.destination, request.mode)

    @app.post("/api/v1/codex/workspace/upload")
    async def upload_workspace_entry(request: Request, cwd: str | None = None, destination: str = "", name: str = "") -> dict[str, Any]:
        base = workspace_base_for_cwd(app_server.workspace, cwd)
        return await workspace_upload_file(base, destination, name, request)

    async def collect_threads(*, require_complete=False) -> list[dict[str, Any]]:
        claude_code.schedule_native_refresh()
        claude_threads = [*claude_code.list_threads(), *deepseek.list_threads(), *antigravity.list_threads()]
        try:
            threads = await app_server.list_threads()
            workspaces = shared_state.thread_workspaces()
            result = []
            for thread in threads:
                thread_id = thread.get("id")
                if isinstance(thread_id, str):
                    thread = paused_thread_view(thread_id, thread)
                summary = browser_thread_summary(thread)
                if isinstance(thread_id, str):
                    summary["canInterrupt"] = app_server.can_interrupt_thread(thread_id)
                    revision = app_server.thread_history_revision(thread_id)
                    if revision is not None:
                        summary["historyRevision"] = revision
                    if thread_id in workspaces:
                        summary["cwd"] = workspaces[thread_id]
                result.append(summary)
            return [*result, *claude_threads]
        except CodexRuntimeError as error:
            if require_complete:
                raise
            logger.warning("Could not list Codex threads while returning Claude Code chats: %s", error)
            return claude_threads

    @app.get("/api/v1/codex/threads")
    async def list_threads() -> list[dict[str, Any]]:
        return await collect_threads()

    async def index_threads():
        return await collect_threads(require_complete=True)

    @app.get("/api/v1/codex/models")
    async def list_models() -> list[dict[str, Any]]:
        try:
            models = await app_server.list_models()
            try:
                config = await asyncio.to_thread(native_config.read, "codex")
            except NativeEngineConfigError:
                return models
            if config["enabled"] and config["model"]:
                model_id = config["model"]
                configured = next((model for model in models if model.get("model", model.get("id")) == model_id), None)
                selected = {**(configured or {
                    "id": model_id, "model": model_id, "displayName": model_id,
                    "supportedReasoningEfforts": [], "inputModalities": ["text"],
                }), "isDefault": True}
                return [selected, *[{**model, "isDefault": False} for model in models if model.get("model", model.get("id")) != model_id]]
            return models
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.post("/api/v1/codex/handoff")
    async def handoff_to_local_codex() -> dict[str, bool]:
        try:
            await app_server.handoff_to_local_codex()
            return {"handedOff": True}
        except CodexHandoffBusyError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.post("/api/v1/codex/reclaim")
    async def reclaim_for_remote() -> dict[str, Any]:
        try:
            return await app_server.reclaim_for_remote()
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.post("/api/v1/codex/threads", status_code=status.HTTP_201_CREATED)
    async def create_thread(body: ThreadStartRequest) -> dict[str, Any]:
        async def create() -> dict[str, Any]:
            cwd = workspace_base_for_cwd(app_server.workspace, body.cwd) if body.cwd else None
            if body.engine == "antigravity":
                return await antigravity.create_thread(cwd)
            if body.engine == "deepseek-harness":
                return await deepseek.create_thread(cwd)
            if body.engine == "claude-code":
                return await claude_code.create_thread(cwd)
            return await app_server.start_thread(
                body.model.strip() or None if body.model else None,
                body.approval_policy,
                cwd=cwd,
            )

        try:
            return await run_idempotent_request(
                "thread.start",
                "new",
                body.request_id,
                body,
                create,
            )
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error
        except ClaudeCodeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.get("/api/v1/codex/threads/{thread_id}")
    async def read_thread(
        thread_id: str,
        since: str | None = None,
        include_images: bool = True,
        tail_turns: int | None = None,
        turn_id: str | None = None,
        activity_only: bool = False,
    ) -> dict[str, Any]:
        if is_local_thread(thread_id):
            try:
                claude_code.schedule_native_refresh()
                thread = await local_engine(thread_id).read_thread(thread_id)
                if turn_id is not None or activity_only:
                    # Local engines share this event callback/cache with Codex;
                    # their plain history omits ordinary live tool operations.
                    thread = app_server._live_activity.overlay(thread)
                    return thread_activity(thread, turn_id)
                thread["continuationTurnId"] = shared_queue.continuation_turn_id(thread_id, thread)
                response = browser_history_sync.response(thread, since)
                return tail_thread_history(response, tail_turns if since is None else None)
            except ClaudeThreadNotFoundError as error:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
        try:
            # Capture before reading: a concurrent append must leave this
            # response stale, rather than claiming to contain the new data.
            revision = app_server.thread_history_revision(thread_id)
            raw_thread = await app_server.read_thread(thread_id, tail_turns=None if turn_id else tail_turns, compact=True,
                                                     **({"include_activity": True} if turn_id is not None or activity_only else {}))
            thread = paused_thread_view(thread_id, raw_thread)
            bound_cwd = shared_state.thread_workspace(thread_id)
            if bound_cwd:
                thread = {**thread, "cwd": bound_cwd}
            if turn_id is not None or activity_only:
                return thread_activity(thread, turn_id)
            thread = browser_thread(thread)
            thread["continuationTurnId"] = shared_queue.continuation_turn_id(thread_id, thread)
            thread["canInterrupt"] = app_server.can_interrupt_thread(thread_id)
            if revision is not None:
                thread.setdefault("historyRevision", revision)
            response = browser_history_sync.response(thread, since)
            response = tail_thread_history(response, tail_turns if since is None else None)
            return enrich_thread_images(response, image_directory) if include_images else response
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.get("/api/v1/codex/threads/{thread_id}/history-download")
    async def download_thread_history(
        thread_id: str,
        since: str | None = None,
        download_id: str | None = None,
        offset: int = 0,
    ) -> Response:
        headers = {"Cache-Control": "private, no-store"}
        if download_id is None:
            # Reuse the authenticated browser projection, including images and
            # incremental revisions; never expose raw native engine records.
            payload = await read_thread(thread_id, since=since)
            try:
                manifest = await history_downloads.create(thread_id, payload)
            except ValueError as error:
                raise HTTPException(status_code=413, detail=str(error)) from error
            return JSONResponse(manifest, headers=headers)
        try:
            body, total = history_downloads.chunk(thread_id, download_id, offset)
        except KeyError as error:
            raise HTTPException(status_code=410, detail="对话历史下载已过期，请重新读取。") from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        # These bytes are one part of a gzip file, not a complete HTTP gzip
        # representation. Prevent middleware/browser decompression per chunk.
        return Response(body, status_code=206, media_type="application/octet-stream", headers={
            **headers, "Content-Encoding": "identity",
            "Content-Range": f"bytes {offset}-{offset + len(body) - 1}/{total}",
        })

    @app.delete("/api/v1/codex/threads/{thread_id}")
    async def delete_thread(thread_id: str) -> dict[str, Any]:
        if not thread_id or len(thread_id) > 512:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="聊天编号无效。")
        try:
            await shared_queue.delete_thread(thread_id)
            await terminal_handoff.set_enabled(thread_id, False)
            await app_server._emit({"type": "remote.pins.changed", "threadId": thread_id, "pinned": False})
            return {"thread_id": thread_id, "deleted": True, "thread_ids": shared_state.pins()}
        except CodexThreadBusyError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        except CodexThreadNotFoundError as error:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error
        except ClaudeCodeError as error:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error

    @app.post("/api/v1/codex/threads/{thread_id}/workspace")
    async def bind_thread_workspace(thread_id: str, body: ThreadWorkspaceRequest) -> dict[str, str]:
        cwd = workspace_base_for_cwd(app_server.workspace, body.cwd)
        if is_local_thread(thread_id):
            try:
                result = await local_engine(thread_id).set_workspace(thread_id, cwd)
                shared_state.set_thread_workspace(thread_id, result["cwd"])
                return result
            except ClaudeCodeError as error:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
        try:
            await app_server.read_thread(thread_id, include_turns=False)
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
        shared_state.set_thread_workspace(thread_id, str(cwd))
        await app_server.notify_threads_changed()
        return {"thread_id": thread_id, "cwd": str(cwd)}

    @app.post("/api/v1/codex/threads/{thread_id}/name")
    async def rename_thread(thread_id: str, body: ThreadNameRequest) -> dict[str, str]:
        name = " ".join(body.name.split())
        if not name:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="会话名称不能为空。")
        if len(name) > 72:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="会话名称不能超过 72 个字符。")
        if any(unicodedata.category(character) == "Cc" for character in name):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="会话名称不能包含控制字符。")
        if is_local_thread(thread_id):
            try:
                return await local_engine(thread_id).rename_thread(thread_id, name)
            except ClaudeCodeError as error:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
        try:
            await app_server.set_thread_name(thread_id, name)
            return {"thread_id": thread_id, "name": name}
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.post("/api/v1/codex/threads/{thread_id}/settings")
    async def update_thread_settings(thread_id: str, body: ThreadSettingsUpdateRequest) -> dict[str, Any]:
        if is_local_thread(thread_id):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Claude Code 对话使用本机 Claude Code 的权限设置。")
        try:
            return await app_server.update_thread_approval_policy(thread_id, body.approval_policy)
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.get("/api/v1/codex/queue/scheduled-thread-ids")
    async def read_scheduled_thread_ids() -> dict[str, list[str]]:
        return {"thread_ids": shared_state.scheduled_thread_ids()}

    @app.get("/api/v1/codex/threads/{thread_id}/translated-inputs")
    async def read_translated_inputs(thread_id: str) -> dict[str, Any]:
        if not thread_id or len(thread_id) > 512:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="聊天编号无效。")
        return {"messages": shared_state.translated_user_messages(thread_id)}

    @app.get("/api/v1/codex/queue/{thread_id}")
    async def read_queued_messages(thread_id: str) -> dict[str, Any]:
        return {"queue": shared_state.queue(thread_id), "paused": shared_state.is_paused(thread_id)}

    @app.get("/api/v1/codex/queue/{thread_id}/delivery/{message_id}")
    async def read_message_delivery(thread_id: str, message_id: str) -> dict[str, Any]:
        if shared_state.was_delivered(thread_id, message_id):
            return {"state": "sent"}
        message = next((item for item in shared_state.queue(thread_id) if item["id"] == message_id), None)
        if message is None:
            return {"state": "missing"}
        # Recovery must stay small even when the queue contains large attachments.
        fields = ("id", "deliveryState", "sendAttempt", "editing", "blockedReason", "webTools")
        return {"state": "queued", "message": {key: message[key] for key in fields if key in message}}

    def queue_payload(thread_id: str, body: QueuedMessageRequest) -> dict:
        payload = body.model_dump(exclude_none=True)
        validate_web_policy(thread_id, payload.get('webTools'), preset=payload.get('deepseekAgentPreset'), check_preset=True)
        return payload

    @app.post("/api/v1/codex/queue/{thread_id}/submit")
    async def submit_message(thread_id: str, body: QueuedMessageRequest) -> dict[str, Any]:
        if not body.requestText.strip() and not body.images and not body.documents:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="消息不能为空。")
        try:
            sent = await shared_queue.submit(thread_id, queue_payload(thread_id, body))
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        return {"sent": sent, "queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/queue/{thread_id}/enqueue")
    async def enqueue_message(thread_id: str, body: QueuedMessageRequest) -> dict[str, Any]:
        if not body.requestText.strip() and not body.images and not body.documents:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="排队消息不能为空。")
        try:
            inserted = shared_state.enqueue(thread_id, queue_payload(thread_id, body))
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        if inserted:
            await shared_queue.changed(thread_id)
        return {"queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/queue/{thread_id}/enqueue-translating")
    async def enqueue_translating_message(thread_id: str, body: QueuedMessageRequest) -> dict[str, Any]:
        if body.translationStatus != "pending" or body.translation is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="后台翻译配置无效。")
        if not body.text.strip():
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="排队消息不能为空。")
        try:
            async with shared_queue.delivery_lock(thread_id):
                inserted = shared_state.enqueue_translating(thread_id, queue_payload(thread_id, body))
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        if inserted:
            await shared_queue.changed(thread_id)
        return {"queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/queue/{thread_id}/schedule")
    async def schedule_message(thread_id: str, body: QueuedMessageRequest) -> dict[str, Any]:
        if not body.scheduledAt:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="定时发送需要设置发送时间。")
        if not body.requestText.strip() and not body.images and not body.documents:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="排队消息不能为空。")
        try:
            inserted = shared_state.enqueue(thread_id, queue_payload(thread_id, body))
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        if inserted:
            await shared_queue.changed(thread_id)
        return {"queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/queue/{thread_id}/edit/begin")
    async def begin_queued_edit(thread_id: str, body: QueueMessageIdRequest) -> dict[str, Any]:
        try:
            shared_state.edit(thread_id, body.message_id, True, body.owner_id or "legacy")
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        await shared_queue.changed(thread_id)
        return {"queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/queue/{thread_id}/edit/end")
    async def end_queued_edit(thread_id: str, body: QueueMessageIdRequest) -> dict[str, Any]:
        try:
            shared_state.edit(thread_id, body.message_id, False, body.owner_id or "legacy")
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        await shared_queue.changed(thread_id)
        return {"queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/queue/{thread_id}/edit/renew")
    async def renew_queued_edit(thread_id: str, body: QueueMessageIdRequest) -> dict[str, bool]:
        try:
            shared_state.renew_edit(thread_id, body.message_id, body.owner_id or "legacy")
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        return {"renewed": True}

    @app.post("/api/v1/codex/queue/{thread_id}/edit/update")
    async def update_queued_message(thread_id: str, body: QueuedMessageRequest) -> dict[str, Any]:
        if not body.requestText.strip() and not body.images and not body.documents:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="排队消息不能为空。")
        try:
            shared_state.update(thread_id, body.id, queue_payload(thread_id, body))
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        await shared_queue.changed(thread_id)
        return {"queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/queue/{thread_id}/remove")
    async def remove_queued_message(thread_id: str, body: QueueMessageIdRequest) -> dict[str, Any]:
        try:
            shared_state.remove(thread_id, body.message_id)
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        await shared_queue.changed(thread_id)
        return {"queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/queue/{thread_id}/move")
    async def move_queued_message(thread_id: str, body: QueueMoveRequest) -> dict[str, Any]:
        try:
            queue = await shared_queue.move(thread_id, body.message_id, body.adjacent_message_id, body.direction)
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        return {"queue": queue}

    @app.post("/api/v1/codex/queue/{thread_id}/send-now")
    async def send_queued_message_now(thread_id: str, body: QueueMessageIdRequest) -> dict[str, Any]:
        try:
            sent = await shared_queue.send_now(thread_id, body.message_id)
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error
        return {"sent": sent, "queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/queue/{thread_id}/translation/retry")
    async def retry_queued_translation(thread_id: str, body: QueueMessageIdRequest) -> dict[str, Any]:
        try:
            queue = await shared_queue.retry_translation(thread_id, body.message_id)
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        return {"queue": queue}

    @app.post("/api/v1/codex/queue/{thread_id}/start-if-idle")
    async def start_queued_message_if_idle(thread_id: str, body: QueueMessageIdRequest) -> dict[str, Any]:
        try:
            # An explicit user click may prioritize any queued item. Automatic
            # queue advancement remains FIFO in SharedQueueService.advance().
            sent = await shared_queue.send_now(thread_id, body.message_id, allow_steer=False)
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error
        return {"sent": sent, "queue": shared_state.queue(thread_id)}

    @app.get("/api/v1/codex/pins")
    async def read_pins() -> dict[str, list[str]]:
        return {"thread_ids": shared_state.pins()}

    @app.post("/api/v1/codex/pins/initialize")
    async def initialize_pins(body: PinsInitializeRequest) -> dict[str, list[str]]:
        ids = [item for item in body.thread_ids if item and len(item) <= 512]
        previous = shared_state.pins()
        pins = shared_state.initialize_pins(ids)
        if pins != previous:
            await app_server._emit({"type": "remote.pins.changed"})
        return {"thread_ids": pins}

    @app.post("/api/v1/codex/threads/{thread_id}/pin")
    async def set_thread_pin(thread_id: str, body: PinRequest) -> dict[str, list[str]]:
        if len(thread_id) > 512:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="对话编号过长。")
        shared_state.set_pin(thread_id, body.pinned)
        await app_server._emit({"type": "remote.pins.changed", "threadId": thread_id, "pinned": body.pinned})
        return {"thread_ids": shared_state.pins()}

    @app.post("/api/v1/codex/pdf-attachments")
    async def upload_pdf_attachment(request: Request) -> dict[str, Any]:
        media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        if media_type not in ORIGINAL_DOCUMENT_MEDIA_TYPES:
            raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="只支持上传 PDF 或 Excel 原件。")
        name = request.query_params.get("name", "")
        request_id = request.query_params.get("request_id")
        if request_id is not None and not PDF_ATTACHMENT_ID_PATTERN.fullmatch(request_id):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="上传请求编号无效。")
        try:
            PdfAttachmentStore.safe_name(name)
        except ValueError as error:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from error
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > MAX_PDF_BYTES:
                    raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="单个 PDF 不能超过 20 MB。")
            except ValueError:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PDF 上传长度无效。")
        try:
            content = await read_limited_pdf_body(request)
            attachment = pdf_attachments.save(name, content, request_id)
        except OverflowError as error:
            raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=str(error)) from error
        except PdfUploadConflict as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from error
        return {"attachment_id": attachment.attachment_id, "name": attachment.name, "size": attachment.size,
                **({"request_id": request_id} if request_id is not None else {})}

    @app.get("/api/v1/codex/pdf-attachments/receipts/{request_id}")
    async def pdf_attachment_receipt(request_id: str) -> dict[str, Any]:
        try:
            return pdf_attachments.upload_receipt(request_id)
        except ValueError as error:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from error

    @app.get("/api/v1/codex/pdf-attachments/{attachment_id}/content")
    async def pdf_attachment_content(attachment_id: str) -> FileResponse:
        attachment = pdf_attachments.get(attachment_id)
        if attachment is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="原始附件已失效或不存在。")
        media_type = "application/pdf" if attachment.path.suffix.lower() == ".pdf" else "application/octet-stream"
        return FileResponse(attachment.path, media_type=media_type, filename=attachment.name,
                            content_disposition_type="inline" if media_type == "application/pdf" else "attachment",
                            headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})

    @app.post("/api/v1/codex/answer-images")
    async def upload_answer_images(body: AnswerImagesRequest) -> dict[str, Any]:
        paths = await asyncio.to_thread(
            save_turn_images, body.images, image_directory,
            max_storage_bytes=MAX_STORED_IMAGE_BYTES, storage_lock=image_storage_lock,
        )
        return {"images": [{"name": image.name, "path": str(path.resolve())}
                           for image, path in zip(body.images, paths)]}

    @app.post("/api/v1/codex/threads/{thread_id}/resume")
    async def resume_thread(thread_id: str, body: ResumeRequest | None = None) -> dict[str, Any]:
        if is_local_thread(thread_id):
            try:
                thread = await local_engine(thread_id).read_thread(thread_id)
                if body is not None and not body.include_history:
                    return {key: value for key, value in thread.items() if key != "turns"}
                return thread
            except ClaudeThreadNotFoundError as error:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error

        async def resume() -> dict[str, Any]:
            bound_cwd = shared_state.thread_workspace(thread_id)
            cwd = workspace_base_for_cwd(app_server.workspace, bound_cwd) if bound_cwd else None
            thread = await app_server.resume_thread(thread_id, cwd=cwd)
            if cwd is not None:
                thread = {**thread, "cwd": str(cwd)}
            # Sending needs the resume acknowledgement, not another copy of
            # the entire history. Keep legacy clients' full response intact.
            if body is not None and not body.include_history:
                return {key: value for key, value in thread.items() if key != "turns"}
            return thread

        try:
            if body is None:
                return await resume()
            return await run_idempotent_request(
                "thread.resume",
                thread_id,
                body.request_id,
                body,
                resume,
            )
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    def remember_direct_translation(thread_id: str, body: TurnRequest | SteerRequest, turn_id: str | None) -> None:
        if not body.original_text or not body.translated_text or not isinstance(turn_id, str):
            return
        try:
            shared_state.record_translated_user_message(
                thread_id, body.request_id, turn_id, body.translated_text, body.original_text,
            )
        except Exception:
            # The upstream already accepted the message: a metadata failure
            # must not turn a successful send into a duplicate retry.
            logger.exception("Failed to store translated message metadata")

    # Callers own the delivery lock: HTTP endpoints acquire it below, while
    # the shared queue already holds it for claim/send/receipt. Calling the
    # HTTP endpoints from the queue would recursively acquire that same lock.
    async def deliver_codex_start(thread_id: str, body: TurnRequest) -> dict[str, Any]:
        image_paths = save_turn_images(
            body.images, image_directory,
            max_storage_bytes=MAX_STORED_IMAGE_BYTES,
            storage_lock=image_storage_lock,
        )
        try:
            turn_prompt = prompt_with_original_pdfs(body.prompt.strip(), body.pdf_attachments, pdf_attachments)
            cwd = await thread_workspace_for_turn(thread_id)
            result = await app_server.start_turn(
                thread_id,
                turn_prompt,
                image_paths,
                body.model.strip() or None if body.model else None,
                body.effort.strip() or None if body.effort else None,
                body.approval_policy,
                cwd,
                **({'web_tools': body.web_tools.model_dump(), 'request_id': body.request_id} if body.web_tools else {}),
            )
            turn = result.get("turn", {})
            turn_id = turn.get("id") if isinstance(turn, dict) else None
            remember_direct_translation(thread_id, body, turn_id)
            await app_server.notify_turn_delivery(thread_id, body.request_id, turn_id)
            return {"turn_id": turn_id}
        except Exception:
            for path in image_paths:
                with suppress(FileNotFoundError):
                    path.unlink()
            raise

    async def deliver_codex_steer(thread_id: str, body: SteerRequest) -> dict[str, Any]:
        image_paths = save_turn_images(
            body.images, image_directory,
            max_storage_bytes=MAX_STORED_IMAGE_BYTES,
            storage_lock=image_storage_lock,
        )
        try:
            turn_prompt = prompt_with_original_pdfs(body.prompt.strip(), body.pdf_attachments, pdf_attachments)
            result = await app_server.steer_turn(
                thread_id, turn_prompt, image_paths,
                **({'web_tools': body.web_tools.model_dump()} if body.web_tools else {}),
            )
            turn_id = result.get("turnId")
            if not isinstance(turn_id, str):
                turn = result.get("turn")
                turn_id = turn.get("id") if isinstance(turn, dict) and isinstance(turn.get("id"), str) else None
            remember_direct_translation(thread_id, body, turn_id)
            await app_server.notify_turn_delivery(thread_id, body.request_id, turn_id)
            return {"turn_id": turn_id}
        except Exception:
            for path in image_paths:
                with suppress(FileNotFoundError):
                    path.unlink()
            raise

    async def run_direct_delivery(
        thread_id: str, direct: bool, callback: Callable[[], Awaitable[dict[str, Any]]], *, ensure_idle: bool = False,
    ) -> dict[str, Any]:
        async with shared_queue.delivery_lock(thread_id):
            if direct and ensure_idle and await shared_queue._active_turn_id(thread_id):
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="回复已经开始，请重新发送。")
            return await callback()

    @app.post("/api/v1/codex/threads/{thread_id}/turns")
    async def start_turn(thread_id: str, body: TurnRequest) -> dict[str, Any]:
        validate_web_policy(thread_id, body.web_tools, preset=body.deepseek_agent_preset, check_preset=True)
        prompt = body.prompt.strip()
        if not prompt and not body.images and not body.pdf_attachments:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="请填写消息或附加图片")

        if is_local_thread(thread_id):
            async def start_claude_turn() -> dict[str, Any]:
                turn_directory, turn_prompt, image_paths, attachment_paths = prepare_claude_turn_files(
                    prompt, body.images, body.pdf_attachments, pdf_attachments, claude_attachment_root(thread_id),
                )
                try:
                    turn_id = await local_engine(thread_id).start_turn(
                        thread_id,
                        turn_prompt,
                        display_prompt=prompt or ("已附加图片" if body.images else "已附加文件"),
                        image_paths=image_paths,
                        attachment_paths=attachment_paths,
                        temporary_directory=turn_directory,
                        request_id=body.request_id,
                        web_tools=body.web_tools.model_dump() if body.web_tools else None,
                        model=body.model if is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id) else body.claude_model,
                        effort=body.effort if is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id) else body.claude_effort,
                        **({"deepseek_agent_preset": body.deepseek_agent_preset, "deepseek_team_enabled": body.deepseek_team_enabled, "deepseek_permission_mode": body.deepseek_permission_mode or ({"never": "danger-full-access", "untrusted": "full-access-ask"}.get(body.approval_policy, "workspace-write"))} if is_deepseek_thread_id(thread_id) else {}),
                        permission_mode=("bypassPermissions" if getattr(body, "approval_policy", None) == "never" else "default") if is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id) else body.claude_permission_mode,
                    )
                except Exception:
                    if turn_directory is not None:
                        shutil.rmtree(turn_directory, ignore_errors=True)
                    raise
                remember_direct_translation(thread_id, body, turn_id)
                await app_server.notify_turn_delivery(thread_id, body.request_id, turn_id)
                return {"turn_id": turn_id}

            try:
                return await run_idempotent_request(
                    "turn.start", thread_id, body.request_id, body,
                    lambda: run_direct_delivery(thread_id, body.direct, start_claude_turn, ensure_idle=True),
                )
            except ClaudeThreadBusyError as error:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
            except ClaudeThreadNotFoundError as error:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
            except HarnessWebToolsUnsupported as error:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from error
            except ClaudeCodeError as error:
                raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

        async def start() -> dict[str, Any]:
            return await deliver_codex_start(thread_id, body)

        try:
            return await run_idempotent_request(
                "turn.start",
                thread_id,
                body.request_id,
                body,
                lambda: run_direct_delivery(thread_id, body.direct, start, ensure_idle=True),
            )
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.post("/api/v1/codex/threads/{thread_id}/interrupt")
    async def interrupt_turn(thread_id: str, body: InterruptRequest | None = None) -> dict[str, bool]:
        try:
            result = await shared_queue.pause_thread(thread_id, body.turn_id if body else None)
            return {"interrupted": result.interrupted, "stale": result.stale}
        except ClaudeThreadNotFoundError as error:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
        except CodexExternalTurnError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.post("/api/v1/codex/threads/{thread_id}/continue")
    async def continue_interrupted_turn(thread_id: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        interrupted_turn_id = body.get("interrupted_turn_id") if body else None
        if interrupted_turn_id is not None and (not isinstance(interrupted_turn_id, str) or not interrupted_turn_id.strip() or len(interrupted_turn_id) > 512):
            raise HTTPException(status_code=422, detail="中断回复编号无效。")
        payload = None
        if body is not None and 'webTools' in body:
            try:
                policy = WebToolsPolicy.model_validate(body['webTools'])
            except ValidationError as error:
                raise HTTPException(status_code=422, detail='网页工具策略无效。') from error
            validate_web_policy(thread_id, policy, preset=body.get('deepseekAgentPreset'), check_preset=True)
            payload = {'webTools': policy.model_dump()}
        if is_local_thread(thread_id):
            try:
                payload = QueuedMessageRequest.model_validate(body).model_dump(exclude_none=True)
            except ValidationError as error:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=error.errors(include_context=False)) from error
        try:
            turn_id = await shared_queue.continue_paused(thread_id, payload, interrupted_turn_id=interrupted_turn_id)
        except QueueConflictError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        except (CodexRuntimeError, ClaudeCodeError) as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error
        return {"continued": True, "turn_id": turn_id, "queue": shared_state.queue(thread_id)}

    @app.post("/api/v1/codex/threads/{thread_id}/stop")
    async def stop_interrupted_turn(thread_id: str) -> dict[str, bool]:
        try:
            await shared_queue.stop_thread(thread_id)
        except ClaudeThreadNotFoundError as error:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
        except (CodexRuntimeError, ClaudeCodeError) as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error
        return {"stopped": True}

    @app.post("/api/v1/codex/threads/{thread_id}/steer")
    async def steer_turn(thread_id: str, body: SteerRequest) -> dict[str, str | None]:
        validate_web_policy(thread_id, body.web_tools)
        prompt = body.prompt.strip()
        if not prompt and not body.images and not body.pdf_attachments:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="请填写消息或附加图片")

        async def steer() -> dict[str, Any]:
            if is_local_thread(thread_id):
                turn_directory, turn_prompt, image_paths, attachment_paths = prepare_claude_turn_files(
                    prompt, body.images, body.pdf_attachments, pdf_attachments, claude_attachment_root(thread_id),
                )
                try:
                    turn_id = await local_engine(thread_id).steer_turn(
                        thread_id,
                        turn_prompt,
                        display_prompt=prompt or ("已附加图片" if body.images else "已附加文件"),
                        image_paths=image_paths,
                        attachment_paths=attachment_paths,
                        temporary_directory=turn_directory,
                        request_id=body.request_id,
                        web_tools=body.web_tools.model_dump() if body.web_tools else None,
                        model=body.model if is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id) else body.claude_model,
                        effort=body.effort if is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id) else body.claude_effort,
                        **({"deepseek_agent_preset": body.deepseek_agent_preset, "deepseek_team_enabled": body.deepseek_team_enabled, "deepseek_permission_mode": body.deepseek_permission_mode or ({"never": "danger-full-access", "untrusted": "full-access-ask"}.get(body.approval_policy, "workspace-write"))} if is_deepseek_thread_id(thread_id) else {}),
                        permission_mode=("bypassPermissions" if getattr(body, "approval_policy", None) == "never" else "default") if is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id) else body.claude_permission_mode,
                    )
                    remember_direct_translation(thread_id, body, turn_id)
                    await app_server.notify_turn_delivery(thread_id, body.request_id, turn_id)
                    return {"turn_id": turn_id}
                except Exception:
                    if turn_directory is not None:
                        shutil.rmtree(turn_directory, ignore_errors=True)
                    raise

            return await deliver_codex_steer(thread_id, body)

        try:
            return await run_idempotent_request(
                "turn.steer",
                thread_id,
                body.request_id,
                body,
                lambda: run_direct_delivery(thread_id, body.direct, steer),
            )
        except (CodexNoActiveTurnError, CodexThreadBusyError) as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        except CodexRuntimeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error
        except ClaudeThreadBusyError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
        except ClaudeThreadNotFoundError as error:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
        except HarnessWebToolsUnsupported as error:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from error
        except ClaudeCodeError as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from error

    @app.websocket("/api/v1/codex/ws")
    async def codex_websocket(websocket: WebSocket) -> None:
        await websocket.accept()
        try:
            hello = await asyncio.wait_for(websocket.receive_json(), timeout=8)
        except WebSocketDisconnect:
            return
        except (TimeoutError, ValueError):
            with suppress(WebSocketDisconnect):
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="client hello required")
            return
        if (
            not isinstance(hello, dict)
            or hello.get("type") != "codex.client.hello"
            or hello.get("protocol_version") != 1
            or not auth.accepts(hello.get("token"))
        ):
            with suppress(WebSocketDisconnect):
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="invalid pairing token or protocol")
            return

        filter_thread = "thread_id" in hello
        subscribed_thread_id = hello.get("thread_id") if isinstance(hello.get("thread_id"), str) else None
        speed_thread_ids: set[str] = set()
        queue = await app_server.subscribe()
        for params in permission_broker.pending_requests():
            queue.put_nowait({"type": "claude/permission/request", "params": params})
        for params in deepseek.questions.requests():
            queue.put_nowait({"type": "deepseek/question/request", "params": params})
        for params in antigravity.questions.requests():
            queue.put_nowait({"type": "agent/question/request", "params": params})
        send_lock = asyncio.Lock()
        tasks: list[asyncio.Task[None]] = []

        async def send_event(event: dict[str, Any]) -> None:
            async with send_lock:
                await websocket.send_json(event)

        async def send_events() -> None:
            last_history_version: tuple[str, str] | None = None
            while True:
                event = browser_event(await queue.get(), thread_id=subscribed_thread_id, filter_thread=filter_thread,
                                      speed_thread_ids=speed_thread_ids)
                if event is None:
                    continue
                if event.get("type") == "threads.changed" and subscribed_thread_id:
                    revision = app_server.thread_history_revision(subscribed_thread_id)
                    version = (subscribed_thread_id, revision) if revision is not None else None
                    if version is not None and version != last_history_version:
                        last_history_version = version
                        await send_event({"type": "thread.history.changed", "threadId": subscribed_thread_id,
                                          "revision": revision})
                if event.get("method") in {"item/started", "item/completed"}:
                    params = event.get("params")
                    item = params.get("item") if isinstance(params, dict) else None
                    if isinstance(item, dict):
                        event = {
                            **event,
                            "params": {
                                **params,
                                "item": enrich_user_message_item(item, image_directory),
                            },
                        }
                await send_event(event)

        async def receive_events() -> None:
            nonlocal subscribed_thread_id, filter_thread, speed_thread_ids
            while True:
                payload = await websocket.receive_json()
                if isinstance(payload, dict) and payload.get("type") == "ping":
                    ping_id = payload.get("id")
                    if isinstance(ping_id, str) and 0 < len(ping_id) <= 64:
                        await send_event({"type": "pong", "id": ping_id})
                    continue
                if isinstance(payload, dict) and payload.get("type") == "thread.subscribe":
                    requested_thread_id = payload.get("thread_id")
                    if requested_thread_id is None or (isinstance(requested_thread_id, str) and len(requested_thread_id) <= 512):
                        subscribed_thread_id = requested_thread_id
                        filter_thread = True
                    continue
                if isinstance(payload, dict) and payload.get('type') == 'usage.speed.subscribe':
                    threads = payload.get('thread_ids')
                    if isinstance(threads, list) and len(threads) <= 256 and all(
                            isinstance(thread, str) and 0 < len(thread) <= 512 for thread in threads):
                        speed_thread_ids = set(threads)
                    continue
                if not isinstance(payload, dict) or payload.get("type") != "approval.response":
                    with suppress(WebSocketDisconnect):
                        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="unsupported client message")
                    return
                request_id = payload.get("request_id")
                response = payload.get("response", payload.get("decision"))
                remember = payload.get("remember")
                if not isinstance(request_id, (str, int)) or isinstance(request_id, bool):
                    continue
                if not isinstance(response, (str, dict)):
                    continue
                if remember is not None and not isinstance(remember, str):
                    await send_event({"type": "error", "message": "授权范围无效。"})
                    continue
                try:
                    await app_server.answer_server_request(request_id, response, remember=remember)
                except CodexRuntimeError as error:
                    await send_event({"type": "error", "message": str(error)})

        try:
            try:
                runtime_status = await app_server.connect()
            except CodexRuntimeError as error:
                runtime_status = app_server.status()
                runtime_status["error"] = str(error)
            await send_event({"type": "connection", **runtime_status, "threadSubscriptions": True, "heartbeats": True,
                              "outputSpeedSubscriptions": True})
            tasks = [asyncio.create_task(send_events()), asyncio.create_task(receive_events())]
            # A failed writer must also release its reader and subscription.
            # Otherwise a dead browser can keep accumulating queued events.
            done, _pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                await task
        except (WebSocketDisconnect, OSError, RuntimeError, ValueError):
            pass
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            app_server.unsubscribe(queue)
            with suppress(WebSocketDisconnect, RuntimeError, OSError):
                await websocket.close()

    @app.get("/api/v1/codex/terminal/handoff/{thread_id}")
    async def read_terminal_handoff(thread_id: str) -> dict[str, Any]:
        if not thread_id or len(thread_id) > 512:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="聊天编号无效。")
        return await terminal_handoff.status(thread_id)

    @app.post("/api/v1/codex/terminal/handoff/{thread_id}")
    async def set_terminal_handoff(thread_id: str, body: TerminalHandoffRequest) -> dict[str, Any]:
        try:
            return await terminal_handoff.set_enabled(thread_id, body.enabled)
        except TerminalHandoffError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error

    @app.websocket("/api/v1/codex/terminal")
    async def terminal_websocket(websocket: WebSocket) -> None:
        await websocket.accept()
        try:
            hello = await asyncio.wait_for(websocket.receive_json(), timeout=8)
        except WebSocketDisconnect:
            return
        except (TimeoutError, ValueError):
            with suppress(WebSocketDisconnect):
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="terminal hello required")
            return
        if (
            not isinstance(hello, dict)
            or hello.get("type") != "terminal.connect"
            or not isinstance(hello.get("token"), str)
            or not auth.accepts(hello.get("token"))
        ):
            with suppress(WebSocketDisconnect):
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="invalid pairing token or protocol")
            return

        thread_id = hello.get("threadId")
        if thread_id is not None and (
            not isinstance(thread_id, str)
            or not thread_id
            or len(thread_id) > 512
        ):
            await websocket.send_json({"type": "error", "message": "终端聊天标识无效。"})
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        raw_cwd = hello.get("cwd")
        if raw_cwd is not None and not isinstance(raw_cwd, str):
            await websocket.send_json({"type": "error", "message": "终端工作目录无效。"})
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
        try:
            cwd = workspace_base_for_cwd(app_server.workspace, raw_cwd)
            terminal_session = await TerminalSession.create(
                cwd,
                hello.get("columns", 100),
                hello.get("rows", 30),
                thread_id=thread_id,
                compact_prompt=hello.get("compactPrompt") is True,
            )
        except HTTPException as error:
            await websocket.send_json({"type": "error", "message": str(error.detail)})
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
        except Exception as error:
            logger.exception("Could not start local terminal (%s)", type(error).__name__)
            with suppress(WebSocketDisconnect, RuntimeError):
                await websocket.send_json({"type": "error", "message": str(error) or f"无法启动本机终端（{type(error).__name__}）。"})
                await websocket.close(code=status.WS_1011_INTERNAL_ERROR)
            return

        terminal_sessions.add(terminal_session)
        if thread_id:
            terminal_handoff.attach_terminal(
                thread_id,
                terminal_session,
                preserve_active_handoff=hello.get("clientType") == "android-app",
            )
        send_lock = asyncio.Lock()

        async def send_json(payload: dict[str, Any]) -> None:
            async with send_lock:
                await websocket.send_json(payload)

        async def send_output() -> None:
            await send_json({
                "type": "ready",
                "cwd": str(cwd),
                "shell": terminal_session.shell_name,
                "persistent": terminal_session.persistent,
                "handoffAvailable": terminal_session.handoff_available,
            })
            while True:
                output = await terminal_session.read()
                if not output:
                    break
                async with send_lock:
                    await websocket.send_bytes(output)
            await send_json({"type": "exit"})

        async def receive_input() -> None:
            while True:
                message = await websocket.receive()
                if message.get("type") == "websocket.disconnect":
                    return
                text = message.get("text")
                if not isinstance(text, str):
                    continue
                try:
                    payload = json.loads(text)
                except ValueError:
                    continue
                if not isinstance(payload, dict):
                    continue
                if payload.get("type") == "input" and isinstance(payload.get("data"), str):
                    if thread_id:
                        await terminal_handoff.write_manual_input(
                            thread_id, payload["data"], terminal_session.write, source_terminal=terminal_session,
                        )
                    else:
                        await terminal_session.write(payload["data"])
                elif payload.get("type") == "resize":
                    await terminal_session.resize(payload.get("columns"), payload.get("rows"))
                elif payload.get("type") == "close":
                    return

        output_task = asyncio.create_task(send_output())
        input_task = asyncio.create_task(receive_input())
        tasks = (output_task, input_task)
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            # Release the Windows PTY reader before awaiting the output task.
            if thread_id:
                terminal_handoff.detach_terminal(thread_id, terminal_session)
            terminal_sessions.discard(terminal_session)
            await terminal_session.close()
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            for task in tasks:
                with suppress(Exception, asyncio.CancelledError):
                    task.result()
            with suppress(Exception):
                await websocket.close(code=status.WS_1000_NORMAL_CLOSURE)

    from .workbench import WorkbenchService
    workbench = WorkbenchService(state_path.parent / "workbench", auth, configured_workspace, read_thread, index_threads, shared_state.translated_user_messages)
    workbench.mount(app)
    app.state.workbench = workbench
    from .features.watchdog.bridge import Bridge as WatchdogBridge
    watchdog_directory = Path(os.environ.get("DEVWISP_WATCHDOG_DIR") or state_path.parent / "watchdog").expanduser()
    watchdog_bridge = WatchdogBridge(watchdog_directory, workgroups, shared_queue, workbench.execution)
    app.state.watchdog = watchdog_bridge
    app.include_router(watchdog_bridge.router())
    return app
