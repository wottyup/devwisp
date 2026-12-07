"""Short-lived, single-use browser pairing links issued by a paired device."""
from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time
from dataclasses import dataclass
from typing import Protocol

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field

from .pairing_addresses import pairing_addresses

PAIRING_LINK_TTL_SECONDS = 120


class PairingAuthority(Protocol):
    token_hashes: set[str]
    def accepts(self, token: str | None) -> bool: ...
    def issue_token(self) -> str: ...


class TicketRequest(BaseModel):
    ticket: str = Field(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]+$")


@dataclass
class Ticket:
    owner: str
    expires: float
    used: bool = False


class PairingLinks:
    def __init__(self, authority: PairingAuthority):
        self.authority = authority
        self.tickets: dict[str, Ticket] = {}
        self.lock = threading.Lock()

    @staticmethod
    def digest(value: str) -> str:
        return hashlib.sha256(value.encode()).hexdigest()

    def owner(self, token: str) -> str:
        if not self.authority.accepts(token):
            raise HTTPException(401, "需要配对码")
        return self.digest(token)

    def create(self, token: str) -> dict:
        owner = self.owner(token)
        with self.lock:
            now = time.monotonic()
            self.tickets = {key: value for key, value in self.tickets.items()
                            if value.expires > now and value.owner != owner}
            if len(self.tickets) >= 128:
                raise HTTPException(429, "当前配对请求过多，请稍后重试。")
            ticket = secrets.token_urlsafe(32)
            self.tickets[self.digest(ticket)] = Ticket(owner, now + PAIRING_LINK_TTL_SECONDS)
        return {"ticket": ticket, "expiresInSeconds": PAIRING_LINK_TTL_SECONDS}

    def status(self, ticket: str, token: str) -> str:
        owner = self.owner(token)
        with self.lock:
            record = self.tickets.get(self.digest(ticket))
            if not record or record.expires <= time.monotonic() or not hmac.compare_digest(record.owner, owner):
                return "expired"
            return "used" if record.used else "active"

    def revoke(self, ticket: str, token: str) -> None:
        owner = self.owner(token)
        with self.lock:
            key = self.digest(ticket)
            record = self.tickets.get(key)
            if record and hmac.compare_digest(record.owner, owner):
                self.tickets.pop(key)

    def redeem(self, ticket: str) -> str:
        with self.lock:
            record = self.tickets.get(self.digest(ticket))
            if (not record or record.used or record.expires <= time.monotonic()
                    or record.owner not in self.authority.token_hashes):
                raise HTTPException(410, "二维码已过期或已使用，请在电脑上重新生成。")
            # Mark consumed only after durable authorization succeeds. A failed
            # disk write must not turn an unpaired phone into a trusted device.
            token = self.authority.issue_token()
            record.used = True
            return token


def install_pairing_links(app: FastAPI, authority: PairingAuthority) -> PairingLinks:
    links = PairingLinks(authority)

    def owner_token(request: Request) -> str:
        return request.headers.get("authorization", "").removeprefix("Bearer ").strip()

    @app.get("/api/v1/pairing-links/addresses")
    def addresses(request: Request):
        links.owner(owner_token(request))
        return {"addresses": pairing_addresses()}

    @app.post("/api/v1/pairing-links")
    async def create(request: Request):
        return links.create(owner_token(request))

    @app.post("/api/v1/pairing-links/status")
    async def status(body: TicketRequest, request: Request):
        return {"status": links.status(body.ticket, owner_token(request))}

    @app.delete("/api/v1/pairing-links")
    async def revoke(body: TicketRequest, request: Request):
        links.revoke(body.ticket, owner_token(request))
        return {"revoked": True}

    @app.post("/api/v1/pair/qr")
    async def redeem(body: TicketRequest):
        return {"token": links.redeem(body.ticket)}

    return links
