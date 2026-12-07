"""Explicit simulated history for the real-HTTP module browser test only.

Never imported or mounted by the production application. The runner binds this
fixture to loopback and supplies a disposable database path.
"""
import asyncio
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request

from devwisp.features.navigation.index import Access, Message, MessageIndex, Source
from devwisp.features.navigation.routes import create_router

app = FastAPI()
index = MessageIndex(Path(os.environ["S2_FIXTURE_DB"]))
history: dict[Source, list[Message]] = {}
versions: dict[Source, int] = {}
events: list[dict] = []


def seed(source, messages, cwd="/project", kind="native"):
    version = index.declare(source, cwd=cwd, title="Simulated history", kind=kind)
    token = index.begin(source, "fixture-source-1", expected_version=version, expected_count=len(messages))
    for page in range(max(1, (len(messages) + 127) // 128)):
        index.append(token, page, messages[page * 128:(page + 1) * 128])
    versions[source] = index.finish(token, last_page=max(0, (len(messages) - 1) // 128))
    history[source] = messages


native = Source("machine-a", "codex", "same-thread")
seed(native, [Message(f"message-{i}", f"turn-{i}", "assistant", f"分页中文排查 exact phrase src/history.ts 内容 {i}", ordinal=i) for i in range(65)] + [
    Message("long", "turn-long", "assistant", "x" * 300_000 + "长历史唯一命中" + "y" * 300_000, ordinal=65),
    Message("translated", "turn-translated", "assistant", "原文唯一", "译文定位 translation-only", 66),
    Message("old", "turn-old", "user", "old query 旧请求", ordinal=67),
    Message("new", "turn-new", "assistant", "new query 新请求", ordinal=68),
])
seed(Source("machine-a", "archive:fixture", "same-thread"), [Message("archived", "turn-archive", "user", "归档全文")], kind="archive")
seed(Source("machine-a", "codex", "other-project"), [Message("other", "turn-other", "user", "跨项目唯一")], cwd="/other")
seed(Source("machine-b", "codex", "same-thread"), [Message("message-64", "turn-64", "assistant", "分页中文排查 机器乙 old query")])
seed(Source("machine-a", "codex", "mutable"), [Message("mutable", "turn-mutable", "user", "可变来源")])
seed(Source("machine-a", "codex", "deleted"), [Message("deleted", "turn-deleted", "user", "删除来源")])
for machine in ("machine-a", "machine-b"):
    index.set_catalog_complete(machine, True)


async def authorize(request: Request):
    if request.headers.get("authorization") != "Bearer simulated-only":
        raise HTTPException(401, "Unauthorized (simulated fixture)")
    machine = request.headers.get("x-fixture-machine")
    if machine not in ("machine-a", "machine-b", "machine-empty"):
        raise HTTPException(403, "Select a fixture machine")
    return Access(machine)


@app.middleware("http")
async def observe(request, call_next):
    if request.url.path.startswith("/api/"):
        event = {"path": request.url.path, "query": dict(request.query_params), "machine": request.headers.get("x-fixture-machine")}
        events.append(event)
        if request.query_params.get("q") == "old query":
            await asyncio.sleep(0.8)
        response = await call_next(request)
        event["status"] = response.status_code
        return response
    return await call_next(request)


app.include_router(create_router(index, authorize))


@app.get("/fixture/events")
async def observed():
    return events


@app.post("/fixture/change/{change}")
async def change(change: str):
    if change == "revision":
        source = Source("machine-a", "codex", "mutable")
        messages = [Message("mutable", "turn-mutable", "user", "可变来源已更新")]
        versions[source] = index.delta(source, "fixture-source-2", expected_version=versions[source], upserts=messages)
        history[source] = messages
    elif change == "delete":
        source = Source("machine-a", "codex", "deleted")
        index.remove(source)
        history.pop(source)
    elif change in ("partial", "complete"):
        index.set_catalog_complete("machine-a", change == "complete")
    elif change == "stale":
        index.mark_stale(Source("machine-a", "archive:fixture", "same-thread"))
    else:
        raise HTTPException(400, "Unknown fixture mutation")
    return {"ok": True}


@app.get("/api/fixture/window")
async def window(request: Request):
    access = await authorize(request)
    params = request.query_params
    source = Source(access.machine_id, params["source"], params["thread"], params.get("branch"))
    messages = history.get(source, [])
    position = next((i for i, message in enumerate(messages) if message.message_id == params["message"]), None)
    if position is None:
        raise HTTPException(404, "Source deleted (simulated fixture)")
    await asyncio.sleep(0.1)
    return {"machineId": source.machine_id, "sourceId": source.source_id, "threadId": source.thread_id, "branchId": source.branch_id,
            "messages": [{"id": message.message_id, "revision": message.revision(), "original": message.original, "translation": message.translation}
                         for message in messages[max(0, position - 2):position + 3]]}
