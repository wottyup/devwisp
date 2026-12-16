"""External executor adapter; never routes external work through a native turn."""
from __future__ import annotations

import asyncio
import copy
from urllib.parse import quote

from ..agent_providers.service import AgentError, TERMINAL, encode
from . import workflow
from .store import now


async def execute(service, run, item, member):
    agents = service.agent_providers
    key = workflow.member_key(member)
    try:
        if item["stage"] not in ("work", "chat"):
            raise ValueError("外部 Agent 当前只支持执行任务。")
        try:
            recovered = agents.task(item["id"], private=True)
        except AgentError as error:
            if error.code != "task_missing":
                raise
            recovered = None
        while item["status"] == "pending" and run["status"] == "active":
            if run.get("paused"):
                return
            limit = service.store.group(run["groupId"]).get("executionConcurrency", 4)
            phase = service.store.claim_session(key, run, item["id"], global_limit=service.max_concurrency, group_limit=limit)
            if phase:
                await service._phase(run, item, phase)
                await asyncio.sleep(.5)
                continue
            if recovered:
                origin = recovered["request"].get("origin", {})
                if recovered["providerId"] != member["providerId"] or origin.get("jobId") != item["id"] or origin.get("roundId") != run["id"]:
                    raise ValueError("外部任务与群分支的持久绑定不一致。")
                item.update(status="running", externalTaskId=item["id"], startedAt=item.get("startedAt") or recovered["createdAt"], phase="starting")
                service.sessions[key] = item["id"]
                service.slots[item["id"]] = run["groupId"]
                await service._save(run, progress_only=True)
                break
            connection = agents.provider(member["providerId"], private=True)
            target = {"resourceIds": member.get("resourceIds", [])}
            if connection.get("manifest", {}).get("machineId"):
                target["machineId"] = connection["manifest"]["machineId"]
            if member.get("defaultProjectId"):
                target["projectId"] = member["defaultProjectId"]
                project = await agents.request(connection, "GET", "/projects/" + quote(target["projectId"], safe=""))
                if project.get("projectId") != target["projectId"] or not project.get("revision"):
                    raise ValueError("Agent 项目身份或版本无效。")
                target["expectedRevision"] = project["revision"]
            capabilities = member["capabilities"]
            # Chat discussion receives only capabilities that cannot write.
            if item["stage"] == "chat":
                capabilities = [c for c in capabilities if c.endswith((".read", ".inspect", ".logs", ".query", ".chat"))]
                if not capabilities:
                    raise ValueError("该外部 Agent 未提供已授权的只读讨论能力，请使用派任务。")
            attachments = run.get("attachments", {})
            if any(d.get("sourceFileId") for d in attachments.get("documents", [])):
                raise ValueError("当前外部任务支持文本和内嵌图片附件；请将原始文件转换为文本后再派发。")
            inputs = [{"kind": "image", **image} for image in attachments.get("images", [])]
            inputs += [{"kind": "document", **document} for document in attachments.get("documents", [])]
            if inputs and not connection.get("manifest", {}).get("features", {}).get("inlineInputs"):
                raise ValueError("该 Agent 未声明支持输入附件。")
            payload = {"protocolVersion": "1.0", "origin": {"instanceId": agents.instance_id(), "groupId": run["groupId"],
                       "roundId": run["id"], "jobId": item["id"], "attempt": item["attempt"]},
                       "instruction": item.get("instruction") or run["text"], "requiredCapabilities": capabilities,
                       "target": target, "scope": {"operations": capabilities, "writePaths": []},
                       "context": {"summary": run.get("context", []), "request": run["text"], "feedback": item.get("reason", "")},
                       "inputs": inputs, "completionCriteria": [], "deadlineAt": None}
            try:
                agents.prepare(member["providerId"], item["id"], payload)
            except AgentError as error:
                if error.code not in {"capacity_exceeded", "resource_busy"}:
                    raise
                service.store.release_session(item["id"])
                await service._phase(run, item, "waitingResources")
                await asyncio.sleep(2)
                continue
            item.update(status="running", externalTaskId=item["id"], startedAt=item.get("startedAt") or now(), phase="starting")
            service.sessions[key] = item["id"]
            service.slots[item["id"]] = run["groupId"]
            await service._save(run, progress_only=True)
        if item["status"] == "pending":
            item["status"] = "stopped"
            return
        while item["status"] == "running":
            try:
                if run["status"] in ("stopping", "stopped"):
                    task = await agents.cancel(item["externalTaskId"])
                else:
                    task = await agents.sync(item["externalTaskId"])
                snapshot = task.get("snapshot", {})
                item.update(externalState=snapshot.get("state"), externalObservation=task["observation"], phase=snapshot.get("phase") or "reasoning")
                item["externalTask"] = task
                if snapshot.get("state") in TERMINAL:
                    result = snapshot.get("result") or {}
                    item["externalResult"] = copy.deepcopy(result)
                    item["brief"] = workflow.brief(result.get("summary") or (snapshot.get("error") or {}).get("message") or "外部任务已结束。", 140)
                    item["evidence"] = encode(result)
                    if snapshot["state"] == "succeeded":
                        item["status"] = "done"
                        if item["stage"] == "work":
                            service.workspaces.create_review_snapshot(run, item["id"], attempt=item["attempt"])
                            workflow.seal_delivery(run, item)
                    elif snapshot["state"] == "cancelled":
                        item["status"] = "stopped"
                    else:
                        item["status"] = "blocked"
                    break
            except AgentError as error:
                item.update(externalObservation="unknown", phase="unknown", brief=str(error))
                # Network/auth failures never imply execution stopped. Keep reservations.
            await service._save(run, progress_only=True)
            await asyncio.sleep(2)
    except Exception as error:
        if item.get("externalTaskId"):
            item.update(status="unknown", externalObservation="unknown", brief=str(error))
        else:
            item.update(status="blocked", brief=str(error))
    finally:
        if item["status"] in ("done", "blocked", "stopped"):
            item.setdefault("finishedAt", now())
            service.store.release_session(item["id"])
            service.sessions.pop(key, None)
            service.slots.pop(item["id"], None)
        await service._save(run, progress_only=True)
