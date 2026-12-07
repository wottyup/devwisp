from __future__ import annotations

import ipaddress
import secrets
import socket
import time
import threading
from functools import wraps
from dataclasses import dataclass
from typing import Callable
from urllib.parse import quote, urlsplit, urlunsplit


class PreviewError(Exception):
    def __init__(self, code: str, status: int = 400):
        self.code = code
        self.status = status
        super().__init__(code)


def _synchronized(method):
    @wraps(method)
    def wrapped(self, *args, **kwargs):
        with self._lock:
            return method(self, *args, **kwargs)
    return wrapped


@dataclass(frozen=True)
class PreviewSession:
    id: str
    capability: str
    bridge_token: str
    owner: str
    connection_id: str
    target_revision: str
    address: str
    origin: str
    upstream_origin: str
    expires_at: float
    prefix: str

    @property
    def base_path(self) -> str:
        return f"{self.prefix}/content/{self.capability}"

    def resource_path(self, path: str, query: str = "") -> str:
        return self.base_path + "/" + path.lstrip("/") + ("?" + query if query else "")

    def public(self) -> dict:
        address = urlsplit(self.address)
        return {
            "id": self.id, "connectionId": self.connection_id, "targetRevision": self.target_revision,
            "address": self.address, "resourcePath": self.resource_path(address.path, address.query),
            "bridgeToken": self.bridge_token, "expiresAt": int(self.expires_at * 1000),
            # Element support still requires the actual document bridge handshake.
            # Screenshots are supplied by a separately verified client/host bridge.
            "capabilities": {"http": True, "websocket": True, "elements": True, "screenshot": False},
        }


class PreviewService:
    """In-memory, expiring grants to explicitly selected local development servers.

    owner_active MUST consult the existing pairing authority. It receives an
    opaque owner ID, never a credential to forward to the development service.
    """

    def __init__(self, *, owner_active: Callable[[str], bool], prefix: str = "/api/v1/preview",
                 allowed_hosts: frozenset[str] = frozenset({"localhost", "127.0.0.1", "::1"}),
                 blocked_ports: frozenset[int] = frozenset({18766, 26546}),
                 ttl: int = 1800, now: Callable[[], float] = time.time):
        if not prefix.startswith("/") or "?" in prefix or "#" in prefix or not 30 <= ttl <= 3600:
            raise ValueError("Invalid preview configuration")
        self.prefix = prefix.rstrip("/")
        self.owner_active = owner_active
        self.allowed_hosts = allowed_hosts
        self.blocked_ports = blocked_ports
        self.ttl = ttl
        self.now = now
        self._lock = threading.RLock()
        self.sessions: dict[str, PreviewSession] = {}
        self.requests: dict[tuple[str, str], tuple[str, str, str, str]] = {}

    def _target(self, address: str) -> tuple[str, str, str]:
        if len(address) > 4096 or any(ord(char) < 32 for char in address) or "\\" in address:
            raise PreviewError("invalid-address")
        try:
            url = urlsplit(address)
            host, port = url.hostname, url.port
        except ValueError:
            raise PreviewError("invalid-address") from None
        if url.scheme not in {"http", "https"} or not host or not port or url.username is not None or url.password is not None or url.fragment:
            raise PreviewError("invalid-address")
        if port < 1024 or port in self.blocked_ports:
            raise PreviewError("port-not-allowed")
        host = host.lower()
        if host not in self.allowed_hosts:
            raise PreviewError("host-not-allowed")
        # Resolve once and connect to the numeric address; no request-time DNS rebinding.
        try:
            addresses = [item[4][0] for item in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)]
        except OSError:
            raise PreviewError("host-unavailable", 502) from None
        for value in addresses:
            ip = ipaddress.ip_address(value)
            effective = ip.ipv4_mapped if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped else ip
            if effective.is_unspecified or effective.is_multicast or effective.is_link_local or not (effective.is_loopback or effective.is_private):
                raise PreviewError("host-not-allowed")
        # localhost normally serves IPv4; explicit ::1 remains available for IPv6-only servers.
        selected = next((value for value in addresses if ":" not in value), addresses[0])
        bracketed = f"[{selected}]" if ":" in selected else selected
        original_host = f"[{host}]" if ":" in host else host
        origin = f"{url.scheme}://{original_host}:{port}"
        pinned = f"{url.scheme}://{bracketed}:{port}"
        path = quote(url.path or "/", safe="/%:@!$&'()*+,;=-._~")
        return urlunsplit((url.scheme, f"{original_host}:{port}", path, url.query, "")), origin, pinned

    def _prune(self) -> None:
        for capability, session in list(self.sessions.items()):
            if session.expires_at <= self.now() or not self.owner_active(session.owner):
                del self.sessions[capability]
        live_ids = {session.id for session in self.sessions.values()}
        self.requests = {key: value for key, value in self.requests.items() if value[0] in live_ids}

    @_synchronized
    def create(self, *, owner: str, connection_id: str, target_revision: str, address: str, request_id: str) -> PreviewSession:
        if not owner or not self.owner_active(owner):
            raise PreviewError("unauthorized", 401)
        if not connection_id or not target_revision or not request_id or max(map(len, [connection_id, target_revision, request_id])) > 256:
            raise PreviewError("invalid-target")
        self._prune()
        previous = self.requests.get((owner, request_id))
        if previous:
            identity, old_address, old_connection, old_revision = previous
            if (address.strip(), connection_id, target_revision) != (old_address, old_connection, old_revision):
                raise PreviewError("request-conflict", 409)
            return next(session for session in self.sessions.values() if session.id == identity)
        if len(self.sessions) >= 64 or sum(session.owner == owner for session in self.sessions.values()) >= 8:
            raise PreviewError("session-limit", 429)
        submitted = address.strip()
        address, origin, upstream = self._target(submitted)
        capability = secrets.token_urlsafe(32)
        session = PreviewSession(secrets.token_urlsafe(16), capability, secrets.token_urlsafe(24), owner,
                                 connection_id, target_revision, address, origin, upstream, self.now() + self.ttl, self.prefix)
        self.sessions[capability] = session
        self.requests[(owner, request_id)] = (session.id, submitted, connection_id, target_revision)
        return session

    @_synchronized
    def resolve(self, capability: str) -> PreviewSession:
        self._prune()
        session = self.sessions.get(capability)
        if not session:
            raise PreviewError("session-expired", 410)
        return session

    @_synchronized
    def owned(self, owner: str, identity: str) -> PreviewSession:
        self._prune()
        session = next((item for item in self.sessions.values() if item.id == identity and item.owner == owner), None)
        if not session:
            raise PreviewError("session-not-found", 404)
        return session

    @_synchronized
    def revoke(self, owner: str, identity: str) -> None:
        session = self.owned(owner, identity)
        del self.sessions[session.capability]

    @_synchronized
    def revoke_owner(self, owner: str) -> None:
        for key, session in list(self.sessions.items()):
            if session.owner == owner:
                del self.sessions[key]
