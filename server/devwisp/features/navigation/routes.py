"""Read-only router. Existing authentication must supply an explicit Access grant."""
from __future__ import annotations

import asyncio
import inspect
import threading
from typing import Awaitable, Callable, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from .index import Access, IndexErrorBase, MessageIndex, QueryCancelled, Source


def create_router(index: MessageIndex, authorize: Callable[[Request], Access | Awaitable[Access]]) -> APIRouter:
    router = APIRouter(prefix="/api/v1/navigation/messages", tags=["message-search"])

    async def grant(request: Request) -> Access:
        result = authorize(request)
        result = await result if inspect.isawaitable(result) else result
        if not isinstance(result, Access) or not result.machine_id:
            raise HTTPException(403, "Message search access is not configured")
        return result

    async def query(request: Request, operation):
        cancelled = threading.Event()
        task = asyncio.create_task(asyncio.to_thread(operation, cancelled))
        try:
            while not task.done():
                done, _ = await asyncio.wait({task}, timeout=0.05)
                if done:
                    break
                if await request.is_disconnected():
                    cancelled.set()
                    raise QueryCancelled("Client disconnected")
            return await task
        except IndexErrorBase as error:
            raise HTTPException(error.status, str(error)) from None
        except ValueError as error:
            raise HTTPException(400, str(error)) from None
        finally:
            cancelled.set()
            # SQLite has a bounded busy timeout and a cancellation progress
            # handler. Observe the worker instead of abandoning its exception.
            if not task.done():
                await asyncio.gather(task, return_exceptions=True)

    @router.get("/search")
    async def search(request: Request, q: str = Query(min_length=1, max_length=500), project: Literal["current", "all"] = "current",
                     cwd: str | None = Query(default=None, max_length=4096), limit: int = Query(default=20, ge=1, le=50),
                     cursor: str | None = Query(default=None, max_length=4096), access: Access = Depends(grant)):
        return await query(request, lambda cancelled: index.search(access, q, project=project, cwd=cwd, limit=limit, cursor=cursor, cancelled=cancelled))

    @router.get("/locate")
    async def locate(request: Request, source_id: str = Query(min_length=1, max_length=512), thread_id: str = Query(min_length=1, max_length=512),
                     message_id: str = Query(min_length=1, max_length=512), revision: str = Query(min_length=1, max_length=128),
                     branch_id: str | None = Query(default=None, max_length=512), variant: Literal["original", "translation"] = "original", access: Access = Depends(grant)):
        source = Source(access.machine_id, source_id, thread_id, branch_id)
        return await query(request, lambda _cancelled: index.locate(access, source, message_id, revision, variant))

    return router
