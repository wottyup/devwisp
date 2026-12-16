from __future__ import annotations

import asyncio
import logging
import hashlib
import ipaddress
import json
import os
import re
import socket
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from contextlib import contextmanager
from urllib.parse import quote, urlsplit
from uuid import uuid4

import httpx
from pydantic import ValidationError

from .protocol import EventPage, Manifest, TaskSnapshot

PROTOCOL = "devwisp.external-agent.http"
TERMINAL = {"succeeded", "failed", "cancelled", "interrupted"}
STATES = TERMINAL | {"queued", "running", "waiting_input", "cancelling"}
logger = logging.getLogger(__name__)


def now():
    return datetime.now(timezone.utc).isoformat()


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def fingerprint(value):
    return hashlib.sha256(encode(value).encode()).hexdigest()


class AgentError(Exception):
    def __init__(self, status, code, message, *, retryable=False, retry_after=None):
        super().__init__(message)
        self.status, self.code, self.retryable = status, code, retryable
        self.retry_after = retry_after


class AgentProviders:
    """No model code or tools run here. All business execution belongs to the Agent."""

    def __init__(self, db: sqlite3.Connection, directory: Path, transport=None):
        self.db, self.directory, self.transport = db, Path(directory), transport
        self.locks: dict[str, asyncio.Lock] = {}
        self.worker = None
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS external_agent_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS agent_providers (
                id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS external_agent_tasks (
                id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
                data TEXT NOT NULL, state TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS external_agent_events (
                task_id TEXT NOT NULL, event_id TEXT NOT NULL, sequence INTEGER NOT NULL, data TEXT NOT NULL,
                PRIMARY KEY(task_id,event_id), UNIQUE(task_id,sequence)
            );
        """)

    def instance_id(self):
        self.db.execute("INSERT OR IGNORE INTO external_agent_metadata VALUES ('instanceId',?)", (str(uuid4()),))
        return self.db.execute("SELECT value FROM external_agent_metadata WHERE key='instanceId'").fetchone()[0]

    @contextmanager
    def transaction(self):
        # SharedState uses isolation_level=None, so `with db` alone is not atomic.
        nested = self.db.in_transaction
        name = "agent_" + uuid4().hex
        self.db.execute("SAVEPOINT " + name if nested else "BEGIN IMMEDIATE")
        try:
            yield
            self.db.execute("RELEASE " + name) if nested else self.db.commit()
        except BaseException:
            if nested:
                self.db.execute("ROLLBACK TO " + name)
                self.db.execute("RELEASE " + name)
            else:
                self.db.rollback()
            raise

    def lock(self, task_id):
        return self.locks.setdefault(task_id, asyncio.Lock())

    async def start(self):
        if self.worker is None:
            self.worker = asyncio.create_task(self._poll())

    async def close(self):
        if self.worker:
            self.worker.cancel()
            await asyncio.gather(self.worker, return_exceptions=True)
            self.worker = None

    async def _poll(self):
        semaphore = asyncio.Semaphore(4)

        async def refresh(task_id):
            async with semaphore:
                try:
                    await self.sync(task_id)
                except AgentError:
                    pass
                except Exception:
                    logger.exception("External Agent task synchronization failed: %s", task_id)

        while True:
            ids = [row[0] for row in self.db.execute(
                "SELECT id FROM external_agent_tasks WHERE state NOT IN ('succeeded','failed','cancelled','interrupted') OR json_extract(data,'$.eventsPending')=1")]
            await asyncio.gather(*(refresh(task_id) for task_id in ids))
            await asyncio.sleep(2)

    def provider(self, provider_id, *, private=False):
        row = self.db.execute("SELECT data FROM agent_providers WHERE id=?", (provider_id,)).fetchone()
        if not row:
            raise AgentError(404, "provider_missing", "找不到该 Agent 连接。")
        data = json.loads(row[0])
        if not private:
            data.pop("credentialFile", None)
        return data

    def providers(self):
        return [self.provider(row[0]) for row in self.db.execute("SELECT id FROM agent_providers ORDER BY rowid")]

    @staticmethod
    def endpoint(value):
        try:
            url = urlsplit(value)
            port = url.port or (443 if url.scheme == "https" else 80)
            if (url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password
                    or url.query or url.fragment or not 1 <= port <= 65535
                    or any(c in value for c in "\r\n\\") or "%" in url.netloc):
                raise ValueError()
        except ValueError:
            raise AgentError(422, "invalid_endpoint", "请填写不含凭据和查询参数的 HTTP 或 HTTPS 地址。")
        return value.rstrip("/")

    def save_provider(self, body, provider_id=None):
        previous = self.provider(provider_id, private=True) if provider_id else None
        if previous and body.get("revision") != previous["revision"]:
            raise AgentError(409, "revision_conflict", "连接已变化，请刷新后重试。")
        data = {**(previous or {}), **{k: v for k, v in body.items() if k not in {"token", "revision"}}}
        data["endpoint"] = self.endpoint(data["endpoint"])
        data.setdefault("protocol", PROTOCOL)
        data.setdefault("protocolVersion", "1.0")
        if data["protocol"] != PROTOCOL or data["protocolVersion"] != "1.0":
            raise AgentError(422, "unsupported_protocol", "当前支持 devwisp.external-agent.http 1.0。")
        data.setdefault("enabled", True)
        data.setdefault("allowedCapabilities", [])
        data.setdefault("resourceScope", {})
        data["providerId"] = provider_id or str(uuid4())
        data["revision"] = previous["revision"] + 1 if previous else 1
        changed_endpoint = previous and previous["endpoint"] != data["endpoint"]
        if not previous or changed_endpoint or body.get("token") is not None:
            if not body.get("token"):
                raise AgentError(422, "credential_required", "请为该地址设置独立的 Agent 访问令牌。")
            if any(c in body["token"] for c in "\r\n"):
                raise AgentError(422, "invalid_credential", "访问令牌不能包含换行。")
            self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            os.chmod(self.directory, 0o700)
            secret = self.directory / (str(uuid4()) + ".secret")
            descriptor = os.open(secret, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, "w") as stream:
                stream.write(body["token"])
            data["credentialFile"] = secret.name
            data["credentialRef"] = "secret:" + secret.stem
        # Endpoint and credentials are immutable within a connection revision.
        if changed_endpoint or body.get("token") is not None:
            data.pop("manifest", None)
            data.pop("probe", None)
        with self.transaction():
            if previous:
                changed = self.db.execute("UPDATE agent_providers SET revision=?,data=? WHERE id=? AND revision=?",
                    (data["revision"], encode(data), data["providerId"], previous["revision"])).rowcount
                if changed != 1:
                    raise AgentError(409, "revision_conflict", "连接已变化，请刷新后重试。")
            else:
                self.db.execute("INSERT INTO agent_providers VALUES (?,?,?)", (data["providerId"], data["revision"], encode(data)))
        return self.provider(data["providerId"])

    async def request(self, connection, method, path, body=None, *, binary=False):
        """Pin DNS per request to prevent a registered hostname rebinding to metadata."""
        endpoint = self.endpoint(connection["endpoint"])
        url = urlsplit(endpoint)
        host, port = url.hostname.encode("idna").decode("ascii"), url.port or (443 if url.scheme == "https" else 80)
        if self.transport is None:
            try:
                addresses = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
                ips = [ipaddress.ip_address(entry[4][0]) for entry in addresses]
            except (OSError, ValueError):
                raise AgentError(503, "agent_unavailable", "无法解析 Agent 地址。", retryable=True)
            if not ips or any(ip.is_link_local or ip.is_multicast or ip.is_unspecified or ip.is_reserved for ip in ips):
                raise AgentError(403, "endpoint_denied", "Agent 地址不能指向元数据、保留或广播地址。")
            if url.scheme == "http" and any(ip.is_global for ip in ips):
                raise AgentError(403, "https_required", "公网 Agent 连接需要使用 HTTPS。")
            ip = str(ips[0])
            netloc = ("[" + ip + "]" if ":" in ip else ip) + ":" + str(port)
            target = url._replace(netloc=netloc).geturl() + path
        else:
            target = endpoint + path
        try:
            token = (self.directory / connection["credentialFile"]).read_text()
        except OSError:
            raise AgentError(503, "credential_unavailable", "Agent 凭据不可用，请重新设置。")
        authority = ("[" + host + "]" if ":" in host else host) + (":" + str(url.port) if url.port else "")
        headers = {"Authorization": "Bearer " + token, "Host": authority, "Accept-Encoding": "identity"}
        try:
            async with httpx.AsyncClient(transport=self.transport, timeout=20, follow_redirects=False, trust_env=False) as client:
                async with client.stream(method, target, json=body, headers=headers,
                                         extensions={"sni_hostname": host}) as response:
                    chunks, size = [], 0
                    limit = 64 * 1024 * 1024 if binary else 1024 * 1024
                    async for chunk in response.aiter_bytes():
                        size += len(chunk)
                        if size > limit:
                            raise AgentError(502, "response_too_large", "Agent 响应超过大小限制。")
                        chunks.append(chunk)
                    content = b"".join(chunks)
                    if not 200 <= response.status_code < 300:
                        try:
                            code = json.loads(content).get("error", {}).get("code", "agent_error")
                        except (ValueError, AttributeError):
                            code = "agent_error"
                        if not isinstance(code, str) or not re.fullmatch(r"[a-z_]{1,80}", code):
                            code = "agent_error"
                        retry_after = response.headers.get("retry-after", "")
                        retry_after = max(1, min(3600, int(retry_after))) if retry_after.isdigit() else None
                        raise AgentError(response.status_code, code, f"Agent 请求未成功（{response.status_code}，{code}）。",
                                         retryable=response.status_code in {429, 502, 503, 504}, retry_after=retry_after)
                    if binary:
                        return content
                    def invalid_constant(_value):
                        raise ValueError("Non-finite JSON number")
                    value = json.loads(content, parse_constant=invalid_constant)
                    if not isinstance(value, dict):
                        raise ValueError()
                    return self.redact(value, token)
        except (httpx.HTTPError, OSError):
            raise AgentError(503, "agent_unavailable", "暂时无法连接 Agent，原任务记录已保留。", retryable=True)
        except (ValueError, RecursionError):
            raise AgentError(502, "invalid_response", "Agent 返回了无效的协议数据。")

    @staticmethod
    def redact(value, token):
        if isinstance(value, str):
            return value.replace(token, "[redacted]") if token else value
        if isinstance(value, list):
            return [AgentProviders.redact(v, token) for v in value]
        if isinstance(value, dict):
            return {k: AgentProviders.redact(v, token) for k, v in value.items()}
        return value

    async def probe(self, provider_id):
        connection = self.provider(provider_id, private=True)
        try:
            manifest = await self.request(connection, "GET", "/manifest")
            try:
                Manifest.model_validate(manifest)
            except ValidationError:
                raise AgentError(422, "unsupported_protocol", "Agent 能力清单不符合 1.0 协议。")
            features = manifest.get("features", {})
            if (manifest.get("protocol") != PROTOCOL or manifest.get("protocolVersion") != "1.0"
                    or not isinstance(manifest.get("agentId"), str) or not manifest["agentId"]
                    or not isinstance(features, dict)
                    or not all(features.get(k) is True for k in ("durableTasks", "events", "cancel"))
                    or type(manifest.get("maxConcurrentTasks")) is not int or not 1 <= manifest["maxConcurrentTasks"] <= 128
                    or not isinstance(manifest.get("capabilities"), list)
                    or not all(isinstance(cap, str) for cap in manifest["capabilities"])):
                raise AgentError(422, "unsupported_protocol", "Agent 需要支持 1.0 协议、持久任务、事件和实际取消。")
            connection.update(manifest=manifest, probe={"status": "ready", "checkedAt": now()})
        except AgentError as error:
            connection["probe"] = {"status": "error", "checkedAt": now(), "code": error.code, "message": str(error)}
            self.db.execute("UPDATE agent_providers SET data=? WHERE id=? AND revision=?",
                            (encode(connection), provider_id, connection["revision"]))
            raise
        self.db.execute("UPDATE agent_providers SET data=? WHERE id=? AND revision=?",
                        (encode(connection), provider_id, connection["revision"]))
        return self.provider(provider_id)

    def task(self, task_id, *, private=False):
        row = self.db.execute("SELECT data FROM external_agent_tasks WHERE id=?", (task_id,)).fetchone()
        if not row:
            raise AgentError(404, "task_missing", "找不到该外部任务。")
        data = json.loads(row[0])
        if not private:
            for key in ("connection", "request", "fingerprint"):
                data.pop(key, None)
        return data

    def save_task(self, data):
        self.db.execute("INSERT OR REPLACE INTO external_agent_tasks VALUES (?,?,?,?,?)",
                        (data["taskId"], data["providerId"], data["fingerprint"], encode(data),
                         data.get("snapshot", {}).get("state", "unknown")))

    def prepare(self, provider_id, task_id, payload):
        with self.transaction():
            return self._prepare(provider_id, task_id, payload)

    def _prepare(self, provider_id, task_id, payload):
        digest = fingerprint(payload)
        existing = self.db.execute("SELECT provider_id,fingerprint FROM external_agent_tasks WHERE id=?", (task_id,)).fetchone()
        if existing:
            if tuple(existing) != (provider_id, digest):
                raise AgentError(409, "idempotency_conflict", "同一任务编号不能重复用于不同任务。")
            return self.task(task_id)
        connection = self.provider(provider_id, private=True)
        if not connection["enabled"]:
            raise AgentError(409, "provider_disabled", "该 Agent 连接已禁用。")
        manifest = connection.get("manifest", {})
        if connection.get("probe", {}).get("status") != "ready":
            raise AgentError(409, "probe_required", "请先探测并确认 Agent 能力。")
        allowed = set(connection["allowedCapabilities"]) & set(manifest.get("capabilities", []))
        requested = set(payload.get("requiredCapabilities", [])) | set(payload.get("scope", {}).get("operations", []))
        if not requested or not requested <= allowed:
            raise AgentError(403, "scope_denied", "任务能力超出连接授权范围。")
        target = payload.get("target", {})
        scope = connection.get("resourceScope", {})
        for name, field in (("machineIds", "machineId"), ("projects", "projectId"), ("resourceIds", None)):
            selected = target.get(field) if field else target.get("resourceIds", [])
            selected = selected if isinstance(selected, list) else ([selected] if selected else [])
            permitted = scope.get(name, [])
            if selected and permitted != "*" and not set(selected) <= set(permitted):
                raise AgentError(403, "scope_denied", "任务目标超出连接授权范围。")
            if permitted != "*" and not selected and (permitted or name == "resourceIds"):
                raise AgentError(403, "scope_denied", "请明确指定该连接授权范围内的任务目标。")
        if any(cap.startswith("container.") for cap in requested) and scope.get("containers") != "*":
            if not target.get("resourceIds") or not set(target["resourceIds"]) <= set(scope.get("containers", [])):
                raise AgentError(403, "scope_denied", "容器操作必须指定已授权的容器资源 ID。")
        if payload.get("scope", {}).get("writePaths"):
            raise AgentError(422, "unsupported_capability", "当前外部接入支持结构化业务交付，代码写入需先接入文件范围验收。")
        if any(cap.startswith("project.") for cap in requested):
            raise AgentError(422, "unsupported_capability", "项目代码交付尚未接入文件范围验收。")
        if payload.get("inputs") and not manifest.get("features", {}).get("inlineInputs"):
            raise AgentError(422, "unsupported_capability", "该 Agent 不支持输入附件。")
        if len(encode(payload).encode()) > 32 * 1024 * 1024:
            raise AgentError(422, "invalid_request", "任务输入超过 32 MiB。")
        active = [json.loads(row[0]) for row in self.db.execute(
            "SELECT data FROM external_agent_tasks WHERE state NOT IN ('succeeded','failed','cancelled','interrupted')")]
        same_agent = [t for t in active if t["connection"].get("manifest", {}).get("agentId") == manifest.get("agentId")]
        if len(same_agent) >= manifest["maxConcurrentTasks"]:
            raise AgentError(429, "capacity_exceeded", "Agent 并发已满，请等待原任务结束。", retryable=True)
        # Conservative locking across different connectors to the same machine/resources.
        resources = set(target.get("resourceIds", [])) | ({target["projectId"]} if target.get("projectId") else set())
        for task in active:
            other = task["request"].get("target", {})
            other_resources = set(other.get("resourceIds", [])) | ({other["projectId"]} if other.get("projectId") else set())
            if (target.get("machineId") and target.get("machineId") == other.get("machineId")) or resources & other_resources:
                raise AgentError(409, "resource_busy", "该资源仍有未核对结束的外部任务。", retryable=True)
        data = {"taskId": task_id, "providerId": provider_id, "fingerprint": digest,
                "connection": connection, "request": payload, "observation": "unknown", "cursor": None,
                "createdAt": now(), "cancelRequest": None, "historyGap": False}
        with self.transaction():
            self.save_task(data)
        return self.task(task_id)

    @staticmethod
    def validate_snapshot(data, snapshot):
        snapshot = {k: v for k, v in snapshot.items() if k != "serverTime"}
        try:
            TaskSnapshot.model_validate(snapshot)
        except ValidationError:
            raise AgentError(502, "invalid_response", "Agent 任务快照不符合协议。")
        if (snapshot.get("taskId") != data["taskId"] or snapshot.get("agentId") != data["connection"]["manifest"]["agentId"]
                or snapshot.get("state") not in STATES or type(snapshot.get("revision")) is not int or snapshot["revision"] < 1):
            raise AgentError(502, "invalid_response", "Agent 任务身份、版本或状态无效。")
        previous = data.get("snapshot", {})
        if previous.get("state") in TERMINAL and snapshot != previous:
            # Do not let a delayed response rewrite a sealed terminal result.
            return previous
        if previous.get("revision", 0) > snapshot["revision"]:
            return previous
        if previous.get("revision") == snapshot["revision"] and previous != snapshot:
            raise AgentError(502, "invalid_response", "Agent 在同一版本返回了不同任务快照。")
        if snapshot["state"] == "succeeded" and (not isinstance(snapshot.get("result"), dict)
                or snapshot["result"].get("outcome") != "success" or not snapshot["result"].get("summary")):
            raise AgentError(502, "invalid_result", "Agent 成功状态缺少实际交付结果。")
        if snapshot.get("result") is not None and not isinstance(snapshot["result"], dict):
            raise AgentError(502, "invalid_result", "Agent 交付结果类型无效。")
        if snapshot["state"] == "waiting_input" and not data["connection"]["manifest"]["features"].get("decisions"):
            raise AgentError(502, "invalid_response", "Agent 未声明交互能力，无法处理等待答复状态。")
        for decision in snapshot.get("pendingDecisions", []):
            schema = decision["schema"]
            properties = schema.get("properties", {})
            required = schema.get("required", [])
            if (schema.get("type") != "object" or not isinstance(properties, dict) or len(properties) > 32
                    or not isinstance(required, list) or not all(isinstance(k, str) and k in properties for k in required)):
                raise AgentError(502, "invalid_response", "Agent 问题表单不受支持。")
            for field in properties.values():
                if (not isinstance(field, dict) or field.get("type") not in {"string", "boolean"}
                        or ("enum" in field and (not isinstance(field["enum"], list) or not all(isinstance(v, str) for v in field["enum"])))):
                    raise AgentError(502, "invalid_response", "Agent 问题包含不受支持的字段。")
            if decision["kind"] == "approval":
                scope = data["request"].get("scope", {})
                target = data["request"].get("target", {})
                resources = decision.get("resourceIds")
                if (decision.get("operation") not in scope.get("operations", []) or not isinstance(resources, list)
                        or not set(resources) <= set(target.get("resourceIds", []))):
                    raise AgentError(403, "scope_denied", "Agent 审批请求越过原任务授权范围。")
        return snapshot

    async def sync(self, task_id):
        async with self.lock(task_id):
            data = self.task(task_id, private=True)
            baseline = encode(data)
            if data.get("retryAt", 0) > time.time() and not data.get("cancelRequest"):
                return self.task(task_id)
            connection = data["connection"]
            path = "/tasks/" + quote(task_id, safe="")
            try:
                if not data.get("snapshot"):
                    try:
                        snapshot = await self.request(connection, "GET", path)
                    except AgentError as error:
                        if error.status != 404 or error.code != "task_missing":
                            raise
                        # Persisted request and original ID are reused after lost receipts.
                        if data.get("cancelRequest"):
                            snapshot = await self.request(connection, "POST", path + "/cancel", data["cancelRequest"])
                        else:
                            snapshot = await self.request(connection, "PUT", path, data["request"])
                else:
                    snapshot = await self.request(connection, "GET", path)
                data["snapshot"] = self.validate_snapshot(data, snapshot)
                if data.get("cancelRequest") and data["snapshot"]["state"] not in TERMINAL:
                    snapshot = await self.request(connection, "POST", path + "/cancel", data["cancelRequest"])
                    data["snapshot"] = self.validate_snapshot(data, snapshot)
                cursor = data.get("cursor")
                events_path = path + "/events?limit=100" + ("&cursor=" + quote(cursor, safe="") if cursor else "")
                try:
                    page = await self.request(connection, "GET", events_path)
                    try:
                        EventPage.model_validate(page)
                    except ValidationError:
                        raise AgentError(502, "invalid_response", "Agent 事件页不符合协议。")
                    if len(encode(page).encode()) > 256 * 1024:
                        raise AgentError(502, "response_too_large", "Agent 事件页超过 256 KiB。")
                    if page.get("taskId") != task_id or not isinstance(page.get("events"), list):
                        raise AgentError(502, "invalid_response", "Agent 事件页无效。")
                    events = page["events"]
                    last = self.db.execute("SELECT COALESCE(MAX(sequence),0) FROM external_agent_events WHERE task_id=?", (task_id,)).fetchone()[0]
                    for event in events:
                        if (not isinstance(event, dict) or not isinstance(event.get("eventId"), str)
                                or type(event.get("sequence")) is not int or event["sequence"] <= 0):
                            raise AgentError(502, "invalid_response", "Agent 事件标识或顺序无效。")
                        saved = self.db.execute("SELECT data FROM external_agent_events WHERE task_id=? AND event_id=?", (task_id, event["eventId"])).fetchone()
                        if saved:
                            if json.loads(saved[0]) != event:
                                raise AgentError(502, "invalid_response", "Agent 改写了已保存的事件。")
                        elif event["sequence"] <= last:
                            raise AgentError(502, "invalid_response", "Agent 事件顺序发生回退。")
                        last = max(last, event["sequence"])
                    if events and (not isinstance(page.get("nextCursor"), str) or page["nextCursor"] == cursor):
                        raise AgentError(502, "invalid_response", "Agent 事件游标未前进。")
                    with self.transaction():
                        if encode(self.task(task_id, private=True)) != baseline:
                            return self.task(task_id)
                        for event in events:
                            self.db.execute("INSERT OR IGNORE INTO external_agent_events VALUES (?,?,?,?)",
                                            (task_id, event["eventId"], event["sequence"], encode(event)))
                        data["cursor"] = page.get("nextCursor", cursor)
                        data["eventsPending"] = bool(page.get("hasMore"))
                        data.update(observation="connected", checkedAt=now(), lastError=None)
                        heartbeat = data["snapshot"].get("lastHeartbeatAt")
                        if data["snapshot"]["state"] == "running":
                            try:
                                stale = (datetime.now(timezone.utc) - datetime.fromisoformat(heartbeat.replace("Z", "+00:00"))).total_seconds() > 45
                            except (AttributeError, ValueError, TypeError):
                                stale = True
                            if stale:
                                data.update(observation="unknown", lastError={"code": "heartbeat_stale", "message": "Agent 心跳超时，任务状态待核对。", "retryable": True})
                        self.save_task(data)
                except AgentError as error:
                    if error.status != 410 or error.code != "cursor_expired":
                        raise
                    data.update(historyGap=True, cursor=data["snapshot"].get("lastEventCursor"), observation="connected", checkedAt=now())
                    with self.transaction():
                        if encode(self.task(task_id, private=True)) == baseline:
                            self.save_task(data)
            except AgentError as error:
                data.update(observation="unknown", lastError={"code": error.code, "message": str(error), "retryable": error.retryable})
                if data.get("snapshot", {}).get("state") in TERMINAL and data.get("cursor") != data["snapshot"].get("lastEventCursor"):
                    data["eventsPending"] = True
                if error.retry_after:
                    data["retryAt"] = time.time() + error.retry_after
                with self.transaction():
                    if encode(self.task(task_id, private=True)) == baseline:
                        self.save_task(data)
                raise
            return self.task(task_id)

    def request_cancel(self, task_id, reason="管理员停止任务"):
        with self.transaction():
            data = self.task(task_id, private=True)
            if data.get("snapshot", {}).get("state") in TERMINAL:
                data["cancellation"] = {"status": "too_late"}
                self.save_task(data)
                return self.task(task_id)
            if not data.get("cancelRequest"):
                # Null revision is essential when cancellation overtakes an unknown submission.
                data["cancelRequest"] = {"requestId": str(uuid4()), "expectedRevision": None, "reason": reason}
                self.save_task(data)
            return self.task(task_id)

    async def cancel(self, task_id, reason="管理员停止任务"):
        async with self.lock(task_id):
            task = self.request_cancel(task_id, reason)
            if task.get("snapshot", {}).get("state") in TERMINAL:
                return task
        return await self.sync(task_id)

    def events(self, task_id, after=0, limit=100):
        self.task(task_id)
        rows = self.db.execute("SELECT data FROM external_agent_events WHERE task_id=? AND sequence>? ORDER BY sequence LIMIT ?",
                               (task_id, after, limit + 1)).fetchall()
        events = [json.loads(row[0]) for row in rows[:limit]]
        return {"taskId": task_id, "events": events, "nextSequence": events[-1]["sequence"] if events else after, "hasMore": len(rows) > limit}

    async def decide(self, task_id, decision_id, body):
        async with self.lock(task_id):
            data = self.task(task_id, private=True)
            if not data["connection"]["manifest"]["features"].get("decisions"):
                raise AgentError(422, "unsupported_capability", "该 Agent 不支持交互。")
            pending = next((d for d in data.get("snapshot", {}).get("pendingDecisions", []) if d["decisionId"] == decision_id), None)
            if pending:
                schema = pending["schema"]
                properties = schema.get("properties", {})
                answer = body["answer"]
                if (not set(schema.get("required", [])) <= set(answer) or set(answer) - set(properties)
                        or any((properties[k]["type"] == "boolean" and type(v) is not bool)
                               or (properties[k]["type"] == "string" and not isinstance(v, str))
                               or ("enum" in properties[k] and v not in properties[k]["enum"]) for k, v in answer.items())):
                    raise AgentError(422, "invalid_request", "答复与 Agent 问题表单不一致。")
            snapshot = await self.request(data["connection"], "POST", "/tasks/" + quote(task_id, safe="") + "/decisions/" + quote(decision_id, safe=""), body)
            with self.transaction():
                data = self.task(task_id, private=True)
                data["snapshot"] = self.validate_snapshot(data, snapshot)
                data["eventsPending"] = True
                self.save_task(data)
            return self.task(task_id)

    async def artifact(self, task_id, artifact_id):
        data = self.task(task_id, private=True)
        artifacts = (data.get("snapshot", {}).get("result") or {}).get("artifacts", [])
        artifact = next((a for a in artifacts if a.get("artifactId") == artifact_id), None)
        if not artifact:
            raise AgentError(404, "artifact_missing", "找不到该任务的交付文件。")
        content = await self.request(data["connection"], "GET", "/tasks/" + quote(task_id, safe="") + "/artifacts/" + quote(artifact_id, safe=""), binary=True)
        if len(content) != artifact.get("bytes") or (artifact.get("sha256") and hashlib.sha256(content).hexdigest() != artifact["sha256"]):
            raise AgentError(502, "artifact_changed", "交付文件与任务记录不一致。")
        return content, artifact
